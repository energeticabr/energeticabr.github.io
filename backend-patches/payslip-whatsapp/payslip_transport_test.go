package main

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

func TestPayslipIntroductionConfirmsOnlyItsOwnSendAndIsRetriedWithStableID(t *testing.T) {
	store, err := openGatewayStore(filepath.Join(t.TempDir(), "gateway.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.db.Close()
	const documentID = "3EB0123456789000000001"
	const completionID = "payslip-12-test"
	const expectedIntroduction = "Olá! Esta é uma mensagem automática. Sua via assinada do holerite segue em PDF.\n\nAtenciosamente"
	if _, err = store.db.Exec("INSERT INTO payslip_whatsapp_message_ids VALUES (?, ?)", documentID, completionID); err != nil {
		t.Fatal(err)
	}
	destination := types.NewJID("5531999999999", types.DefaultUserServer)
	at := time.Now()
	transient := errors.New("network timeout")
	var introductionID types.MessageID
	calls := 0
	send := func(_ context.Context, to types.JID, payload *waE2E.Message, opts ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		calls++
		if to != destination || payload.GetConversation() != expectedIntroduction || len(opts) != 1 || opts[0].ID == documentID {
			t.Fatalf("unexpected introduction message: %v, %v, %v", to, payload, opts)
		}
		if calls == 1 {
			introductionID = opts[0].ID
			return whatsmeow.SendResponse{}, transient
		}
		if opts[0].ID != introductionID {
			t.Fatal("changed introduction ID on retry")
		}
		return whatsmeow.SendResponse{ID: introductionID, Timestamp: at}, nil
	}
	if err = store.sendPayslipIntroduction(context.Background(), destination, documentID, send); !errors.Is(err, transient) {
		t.Fatalf("expected transport error before PDF send, got %v", err)
	}
	for range 2 {
		if err = store.sendPayslipIntroduction(context.Background(), destination, documentID, send); err != nil {
			t.Fatal(err)
		}
	}
	if calls != 2 {
		t.Fatalf("sent an already confirmed introduction again: %d calls", calls)
	}
	g := &gateway{store: store}
	g.capturePayslipReceipt(&events.Receipt{MessageIDs: []types.MessageID{introductionID}, Type: types.ReceiptTypeDelivered, Timestamp: at})
	var event string
	err = store.db.QueryRow("SELECT event FROM payslip_whatsapp_transport WHERE completion_id=?", completionID).Scan(&event)
	if err != nil || event != "introduction_sent" {
		t.Fatalf("introduction must not confirm the PDF: event=%q err=%v", event, err)
	}
}

func TestPayslipTransportOnlyRecordsKnownDocument(t *testing.T) {
	store, err := openGatewayStore(filepath.Join(t.TempDir(), "gateway.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.db.Close()
	if _, err = store.db.Exec("INSERT INTO payslip_whatsapp_message_ids VALUES (?, ?)", "message", "payslip-12-test"); err != nil {
		t.Fatal(err)
	}
	g := &gateway{store: store}
	at := time.Now()
	g.capturePayslipReceipt(&events.Receipt{
		MessageIDs: []types.MessageID{"unknown", "message"}, Type: types.ReceiptTypeRead, Timestamp: at,
	})
	g.capturePayslipReceipt(&events.Receipt{
		MessageIDs: []types.MessageID{"message"}, Type: types.ReceiptTypeRead, Timestamp: at.Add(time.Second),
	})
	g.capturePayslipReceipt(&events.Receipt{
		MessageIDs: []types.MessageID{"message"}, Type: types.ReceiptTypeReadSelf, Timestamp: at,
	})
	var count int
	var timestamp int64
	err = store.db.QueryRow("SELECT COUNT(*), MIN(happened_at) FROM payslip_whatsapp_transport").Scan(&count, &timestamp)
	if err != nil || count != 1 || timestamp != at.Unix() {
		t.Fatalf("unexpected transport history: count=%d timestamp=%d err=%v", count, timestamp, err)
	}
}

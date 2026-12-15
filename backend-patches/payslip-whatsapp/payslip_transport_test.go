package main

import (
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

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

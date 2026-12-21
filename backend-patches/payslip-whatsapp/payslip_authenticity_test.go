package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func TestPayslipAuthenticityPollsAndReturn(t *testing.T) {
	store, err := openGatewayStore(filepath.Join(t.TempDir(), "gateway.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.db.Close()
	const chat = "5511999999999@s.whatsapp.net"
	first, err := newAuthenticityMessage(nil, "document1", "document1", chat, "Holerite-1-assinado.pdf", "initial")
	if err != nil {
		t.Fatal(err)
	}
	second, err := newAuthenticityMessage(nil, "document2", "document2", chat, "Holerite-2-assinado.pdf", "initial")
	if err != nil {
		t.Fatal(err)
	}
	for _, message := range []authenticityMessage{first, second} {
		if err = insertAuthenticityMessage(store.db, message); err != nil {
			t.Fatal(err)
		}
	}
	at := time.Now()
	var sends int
	var firstSecret []byte
	send := func(_ context.Context, _ types.JID, payload *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		sends++
		if extra[0].ID != first.id || payload.GetPollCreationMessage().GetName() != authenticityQuestion ||
			payload.GetPollCreationMessage().GetSelectableOptionsCount() != 1 {
			t.Fatalf("unexpected poll: %v", payload)
		}
		secret := payload.GetMessageContextInfo().GetMessageSecret()
		if sends == 1 {
			firstSecret = append([]byte(nil), secret...)
			return whatsmeow.SendResponse{}, errors.New("temporary failure")
		}
		if string(firstSecret) != string(secret) {
			t.Fatal("poll secret changed during retry")
		}
		return whatsmeow.SendResponse{ID: first.id, Timestamp: at}, nil
	}
	if err = store.sendAuthenticityMessage(context.Background(), first.id, send); err == nil {
		t.Fatal("expected send failure")
	}
	for i := 0; i < 2; i++ {
		if err = store.sendAuthenticityMessage(context.Background(), first.id, send); err != nil {
			t.Fatal(err)
		}
	}
	if sends != 2 {
		t.Fatalf("sent %d times", sends)
	}

	hash := sha256.Sum256([]byte("Não"))
	answer, kind := authenticityAnswer(first.kind, [][]byte{hash[:]})
	if answer != "Não" || kind != "refused" {
		t.Fatalf("unexpected answer %q, next %q", answer, kind)
	}
	refused, err := newAuthenticityMessage(nil, first.id, first.documentID, chat, first.fileName, kind)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		accepted, err := store.acceptAuthenticityVote(first, refused, answer, "vote1", at)
		if err != nil || accepted != (i == 0) {
			t.Fatalf("accept: %v %v", accepted, err)
		}
	}
	var count int
	if err = store.db.QueryRow("SELECT COUNT(*) FROM gateway_outbox").Scan(&count); err != nil || count != 1 {
		t.Fatalf("outbound count: %d, %v", count, err)
	}
	saved, err := store.authenticityMessage(second.id)
	if err != nil || saved.answer != "" {
		t.Fatal("vote affected another document")
	}
	saved, err = store.authenticityMessage(refused.id)
	if err != nil {
		t.Fatal(err)
	}
	payload := &waE2E.Message{}
	if err = proto.Unmarshal(saved.payload, payload); err != nil {
		t.Fatal(err)
	}
	if payload.GetPollCreationMessage().GetOptions()[0].GetOptionName() != "Retornar" {
		t.Fatal("missing return option")
	}
	hash = sha256.Sum256([]byte("Retornar"))
	answer, kind = authenticityAnswer(saved.kind, [][]byte{hash[:]})
	reopened, err := newAuthenticityMessage(nil, saved.id, saved.documentID, chat, saved.fileName, kind)
	if err != nil || answer != "Retornar" || kind != "question" || reopened.documentID != first.documentID || reopened.id == first.id {
		t.Fatalf("invalid return: %q %q %v", answer, kind, err)
	}
	if accepted, err := store.acceptAuthenticityVote(saved, reopened, answer, "vote2", at); err != nil || !accepted {
		t.Fatalf("return: %v %v", accepted, err)
	}
	hash = sha256.Sum256([]byte("Sim"))
	answer, kind = authenticityAnswer(reopened.kind, [][]byte{hash[:]})
	confirmed, err := newAuthenticityMessage(nil, reopened.id, reopened.documentID, chat, reopened.fileName, kind)
	if err != nil || answer != "Sim" || kind != "confirmed" {
		t.Fatalf("invalid confirmation: %q %q %v", answer, kind, err)
	}
	if accepted, err := store.acceptAuthenticityVote(reopened, confirmed, answer, "vote3", at); err != nil || !accepted {
		t.Fatalf("confirmation: %v %v", accepted, err)
	}
	if err = proto.Unmarshal(confirmed.payload, payload); err != nil || payload.GetConversation() != authenticityConfirmed+"\nDocumento: "+first.fileName {
		t.Fatalf("invalid confirmation message: %v %v", payload, err)
	}
}

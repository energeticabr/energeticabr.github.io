package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func TestPayslipAuthenticityPollsAndReturn(t *testing.T) {
	store, err := openGatewayStore(filepath.Join(t.TempDir(), "gateway.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.db.Close()
	chat := types.NewJID("5511999999999", types.DefaultUserServer)
	first, err := newAuthenticityMessage(nil, "document1", "document1", chat.String(), "Holerite-1-assinado.pdf", "initial", time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	second, err := newAuthenticityMessage(nil, "document2", "document2", chat.String(), "Holerite-2-assinado.pdf", "initial", time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	for _, message := range []authenticityMessage{first, second} {
		if err = insertAuthenticityMessage(store.db, message); err != nil {
			t.Fatal(err)
		}
	}
	// UTC is already the next day, while in Brasília it is still the previous day.
	at := time.Date(2026, time.December, 22, 1, 37, 0, 0, time.UTC)
	var sends int
	send := func(_ context.Context, _ types.JID, payload *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
		sends++
		flow := payload.GetInteractiveMessage().GetNativeFlowMessage()
		if extra[0].ID != first.id || extra[0].AdditionalNodes == nil || len(flow.GetButtons()) != 2 {
			t.Fatalf("unexpected quick reply: %v", payload)
		}
		for i, label := range []string{"Sim", "Não"} {
			var params map[string]string
			button := flow.GetButtons()[i]
			if err := json.Unmarshal([]byte(button.GetButtonParamsJSON()), &params); err != nil || button.GetName() != "quick_reply" || params["display_text"] != label || params["id"] != authenticityButtonPrefix+first.id+":"+label {
				t.Fatalf("invalid button: %v %v", button, err)
			}
		}
		if sends == 1 {
			return whatsmeow.SendResponse{}, errors.New("temporary failure")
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
	g := &gateway{store: store, revokeMessage: func(context.Context, types.JID, types.MessageID) error {
		t.Fatal("a payslip question must never be revoked")
		return nil
	}}
	tap := func(questionID, label, responseID string, sender types.JID) {
		t.Helper()
		params, _ := json.Marshal(map[string]string{"id": authenticityButtonPrefix + questionID + ":" + label})
		event := &events.Message{Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: sender, Sender: sender}, ID: responseID, Timestamp: at,
		}, Message: &waE2E.Message{InteractiveResponseMessage: &waE2E.InteractiveResponseMessage{
			Body:        &waE2E.InteractiveResponseMessage_Body{Text: proto.String(label)},
			ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String(questionID)},
			InteractiveResponseMessage: &waE2E.InteractiveResponseMessage_NativeFlowResponseMessage_{
				NativeFlowResponseMessage: &waE2E.InteractiveResponseMessage_NativeFlowResponseMessage{Name: proto.String("quick_reply"), ParamsJSON: proto.String(string(params))},
			},
		}}}
		if err := g.captureEvent(context.Background(), event); err != nil {
			t.Fatal(err)
		}
	}
	tap(first.id, "Sim", "wrong-contact", types.NewJID("5511888888888", types.DefaultUserServer))
	tap(first.id, "Não", "response1", chat)
	tap(first.id, "Não", "response1", chat)
	tap(first.id, "Sim", "changed", chat)
	saved, err := store.authenticityMessage(first.id)
	if err != nil || saved.answer != "Não" {
		t.Fatalf("original decision changed: %v %v", saved, err)
	}
	var count int
	if err = store.db.QueryRow("SELECT COUNT(*) FROM gateway_outbox").Scan(&count); err != nil || count != 1 {
		t.Fatalf("outbound count: %d, %v", count, err)
	}
	var accepted, rejected int
	if err = store.db.QueryRow("SELECT SUM(accepted), COUNT(*)-SUM(accepted) FROM payslip_authenticity_response_events WHERE question_id=?", first.id).Scan(&accepted, &rejected); err != nil || accepted != 1 || rejected != 1 {
		t.Fatalf("evidence: %d %d %v", accepted, rejected, err)
	}
	saved, err = store.authenticityMessage(second.id)
	if err != nil || saved.answer != "" {
		t.Fatal("response affected another document")
	}
	refusedID := authenticityID(first.id, "refused")
	refused, err := store.authenticityMessage(refusedID)
	if err != nil {
		t.Fatal(err)
	}
	refusedPayload := &waE2E.Message{}
	if err = proto.Unmarshal(refused.payload, refusedPayload); err != nil || refusedPayload.GetInteractiveMessage().GetBody().GetText() != "Autenticação Reprovada em 21/12/2026 às 22:37\nDocumento: "+first.fileName+"\nSelecione Retornar para responder a uma nova pergunta." {
		t.Fatalf("invalid refusal: %v %v", refusedPayload, err)
	}
	tap(refusedID, "Retornar", "response2", chat)
	reopenedID := authenticityID(refusedID, "question")
	tap(reopenedID, "Sim", "response3", chat)
	confirmed, err := store.authenticityMessage(authenticityID(reopenedID, "confirmed"))
	if err != nil {
		t.Fatal(err)
	}
	payload := &waE2E.Message{}
	if err = proto.Unmarshal(confirmed.payload, payload); err != nil || payload.GetConversation() != "Assinatura confirmada pelo usuário às 22:37 do dia 21/12/2026\nDocumento: "+first.fileName+"\n"+authenticityVoteNotice {
		t.Fatalf("invalid confirmation: %v %v", payload, err)
	}
	saved, err = store.authenticityMessage(first.id)
	if err != nil || saved.answer != "Não" {
		t.Fatal("return overwrote the original response")
	}
}

func TestPayslipAuthenticityResponsesFromDifferentClients(t *testing.T) {
	store, err := openGatewayStore(filepath.Join(t.TempDir(), "gateway.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.db.Close()
	chat := types.NewJID("5511999999999", types.DefaultUserServer)
	g := &gateway{store: store, revokeMessage: func(context.Context, types.JID, types.MessageID) error {
		t.Fatal("a payslip question must remain visible")
		return nil
	}}
	at := time.Date(2026, time.December, 21, 20, 25, 0, 0, time.UTC)
	for _, kind := range []string{"native-alternate", "native-quoted", "legacy-button", "template", "quoted-text"} {
		t.Run(kind, func(t *testing.T) {
			question, err := newAuthenticityMessage(nil, kind, kind, chat.String(), "Holerite-80-assinado.pdf", "initial", time.Time{})
			if err != nil {
				t.Fatal(err)
			}
			if err := insertAuthenticityMessage(store.db, question); err != nil {
				t.Fatal(err)
			}
			quote := &waE2E.ContextInfo{StanzaID: proto.String(question.id)}
			buttonID := authenticityButtonPrefix + question.id + ":Sim"
			var message *waE2E.Message
			switch kind {
			case "native-alternate":
				params, _ := json.Marshal(map[string]string{"id": buttonID})
				message = &waE2E.Message{InteractiveResponseMessage: &waE2E.InteractiveResponseMessage{
					ContextInfo: quote,
					InteractiveResponseMessage: &waE2E.InteractiveResponseMessage_NativeFlowResponseMessage_{
						NativeFlowResponseMessage: &waE2E.InteractiveResponseMessage_NativeFlowResponseMessage{Name: proto.String("button_reply"), ParamsJSON: proto.String(string(params))},
					},
				}}
			case "native-quoted":
				message = &waE2E.Message{InteractiveResponseMessage: &waE2E.InteractiveResponseMessage{
					ContextInfo: quote, Body: &waE2E.InteractiveResponseMessage_Body{Text: proto.String("Sim")},
				}}
			case "legacy-button":
				message = &waE2E.Message{ButtonsResponseMessage: &waE2E.ButtonsResponseMessage{SelectedButtonID: proto.String(buttonID), ContextInfo: quote}}
			case "template":
				message = &waE2E.Message{TemplateButtonReplyMessage: &waE2E.TemplateButtonReplyMessage{SelectedID: proto.String(buttonID), ContextInfo: quote}}
			case "quoted-text":
				message = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("Sim"), ContextInfo: quote}}
			}
			event := &events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat}, ID: kind + "-yes", Timestamp: at}, Message: message}
			if err := g.captureEvent(context.Background(), event); err != nil {
				t.Fatal(err)
			}
			event.Info.ID = kind + "-no"
			event.Message = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("Não"), ContextInfo: quote}}
			if err := g.captureEvent(context.Background(), event); err != nil {
				t.Fatal(err)
			}
			saved, err := store.authenticityMessage(question.id)
			if err != nil || saved.answer != "Sim" {
				t.Fatalf("unexpected first answer: %v, %v", saved.answer, err)
			}
			confirmation, err := store.authenticityMessage(authenticityID(question.id, "confirmed"))
			if err != nil {
				t.Fatal(err)
			}
			payload := &waE2E.Message{}
			if err := proto.Unmarshal(confirmation.payload, payload); err != nil || payload.GetConversation() != "Assinatura confirmada pelo usuário às 17:25 do dia 21/12/2026\nDocumento: Holerite-80-assinado.pdf\n"+authenticityVoteNotice {
				t.Fatalf("confirmation: %v %v", payload, err)
			}
			var accepted, rejected int
			if err := store.db.QueryRow("SELECT SUM(accepted), COUNT(*)-SUM(accepted) FROM payslip_authenticity_response_events WHERE question_id=?", question.id).Scan(&accepted, &rejected); err != nil || accepted != 1 || rejected != 1 {
				t.Fatalf("evidence: %d %d %v", accepted, rejected, err)
			}
		})
	}
}

func TestPayslipLegacyPollPreserved(t *testing.T) {
	store, err := openGatewayStore(filepath.Join(t.TempDir(), "legacy.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.db.Close()
	chat := types.NewJID("5511999999999", types.DefaultUserServer)
	client := (*whatsmeow.Client)(nil)
	raw, err := proto.Marshal(client.BuildPollCreation(authenticityQuestion, []string{"Sim", "Não"}, 1))
	if err != nil {
		t.Fatal(err)
	}
	old := authenticityMessage{id: "legacy-poll", documentID: "old-document", chatID: chat.String(), fileName: "old.pdf", kind: "initial", payload: raw}
	if err = insertAuthenticityMessage(store.db, old); err != nil {
		t.Fatal(err)
	}
	g := &gateway{store: store, revokeMessage: func(context.Context, types.JID, types.MessageID) error { t.Fatal("legacy poll deleted"); return nil }}
	event := &events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat}, ID: "vote-one", Timestamp: time.Now()}}
	yes := sha256.Sum256([]byte("Sim"))
	no := sha256.Sum256([]byte("Não"))
	for i, hashes := range [][][]byte{{yes[:]}, {no[:]}, nil} {
		event.Info.ID = []string{"vote-one", "vote-changed", "vote-withdrawn"}[i]
		if handled, err := g.captureAuthenticityVote(context.Background(), event, old.id, hashes); err != nil || !handled {
			t.Fatalf("legacy capture: %v %v", handled, err)
		}
	}
	saved, err := store.authenticityMessage(old.id)
	if err != nil || saved.answer != "Sim" {
		t.Fatalf("legacy vote mutated: %v %v", saved, err)
	}
	var count int
	if err = store.db.QueryRow("SELECT COUNT(*) FROM payslip_authenticity_response_events WHERE accepted=0").Scan(&count); err != nil || count != 2 {
		t.Fatalf("legacy attempts: %d %v", count, err)
	}
}

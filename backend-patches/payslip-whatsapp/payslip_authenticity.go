package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"
	_ "time/tzdata"

	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

const authenticityQuestion = "Você confirma a autenticidade da sua assinatura e declara ter compreendido as informações do documento acima?"
const authenticityConfirmed = "Assinatura confirmada pelo usuário"
const authenticityRefused = "Autenticação Reprovada"
const authenticityVoteNotice = "A primeira resposta desta pergunta fica registrada definitivamente."
const authenticityButtonPrefix = "payslip-authenticity:"

// Each poll belongs to a single document, independent of the workflow polls.
const payslipAuthenticitySchema = `CREATE TABLE IF NOT EXISTS payslip_authenticity_messages (
	message_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, chat_id TEXT NOT NULL,
	file_name TEXT NOT NULL, kind TEXT NOT NULL, payload BLOB NOT NULL,
	sent_at INTEGER NOT NULL DEFAULT 0, answer TEXT NOT NULL DEFAULT '',
	vote_id TEXT NOT NULL DEFAULT '', voted_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS payslip_authenticity_response_events (
	question_id TEXT NOT NULL REFERENCES payslip_authenticity_messages(message_id),
	response_id TEXT NOT NULL, sender_id TEXT NOT NULL, answer TEXT NOT NULL,
	payload BLOB, responded_at INTEGER NOT NULL, accepted INTEGER NOT NULL,
	PRIMARY KEY(question_id, response_id))`

type authenticityMessage struct {
	id, documentID, chatID, fileName, kind string
	payload                                []byte
	sentAt                                 int64
	answer                                 string
}

func authenticityID(parentID, kind string) string {
	hash := sha256.Sum256([]byte("payslip-authenticity:" + parentID + ":" + kind))
	return fmt.Sprintf("3EB0%X", hash[:9])
}

func newAuthenticityMessage(_ *whatsmeow.Client, parentID, documentID, chatID, fileName, kind string, respondedAt time.Time) (authenticityMessage, error) {
	message := authenticityMessage{
		id: authenticityID(parentID, kind), documentID: documentID,
		chatID: chatID, fileName: fileName, kind: kind,
	}
	reference := "\nDocumento: " + fileName
	var payload *waE2E.Message
	var decisionTime string
	if kind == "confirmed" || kind == "refused" {
		location, err := time.LoadLocation("America/Sao_Paulo")
		if err != nil {
			return message, err
		}
		if kind == "confirmed" {
			decisionTime = " às " + respondedAt.In(location).Format("15:04 do dia 02/01/2006")
		} else {
			decisionTime = " em " + respondedAt.In(location).Format("02/01/2006 às 15:04")
		}
	}
	switch kind {
	case "initial":
		payload = authenticityButtons(message.id, authenticityQuestion+reference, "Sim", "Não")
	case "question":
		payload = authenticityButtons(message.id, "Você confirma a autenticidade da sua assinatura e declara ter compreendido as informações deste documento?"+reference, "Sim", "Não")
	case "refused":
		payload = authenticityButtons(message.id, authenticityRefused+decisionTime+reference+"\nSelecione Retornar para responder a uma nova pergunta.", "Retornar", "Manter resposta")
	case "confirmed":
		payload = &waE2E.Message{Conversation: proto.String(authenticityConfirmed + decisionTime + reference + "\n" + authenticityVoteNotice)}
	case "maintained":
		payload = &waE2E.Message{Conversation: proto.String("Resposta mantida." + reference + "\n" + authenticityVoteNotice)}
	default:
		return message, fmt.Errorf("tipo de confirmação desconhecido: %s", kind)
	}
	var err error
	message.payload, err = proto.Marshal(payload)
	return message, err
}

func authenticityButtons(questionID, body string, labels ...string) *waE2E.Message {
	buttons := make([]*waE2E.InteractiveMessage_NativeFlowMessage_NativeFlowButton, 0, len(labels))
	for _, label := range labels {
		params, _ := json.Marshal(map[string]string{"display_text": label, "id": authenticityButtonPrefix + questionID + ":" + label})
		buttons = append(buttons, &waE2E.InteractiveMessage_NativeFlowMessage_NativeFlowButton{
			Name: proto.String("quick_reply"), ButtonParamsJSON: proto.String(string(params)),
		})
	}
	return &waE2E.Message{InteractiveMessage: &waE2E.InteractiveMessage{
		Body:   &waE2E.InteractiveMessage_Body{Text: proto.String(body)},
		Footer: &waE2E.InteractiveMessage_Footer{Text: proto.String(authenticityVoteNotice)},
		InteractiveMessage: &waE2E.InteractiveMessage_NativeFlowMessage_{NativeFlowMessage: &waE2E.InteractiveMessage_NativeFlowMessage{
			Buttons: buttons, MessageVersion: proto.Int32(3),
		}},
	}}
}

// The installed whatsmeow version does not attach this metadata to outgoing native flows.
func authenticitySendExtra(id string, payload *waE2E.Message) whatsmeow.SendRequestExtra {
	extra := whatsmeow.SendRequestExtra{ID: id}
	if payload.GetInteractiveMessage().GetNativeFlowMessage() != nil {
		nodes := []waBinary.Node{{Tag: "biz", Content: []waBinary.Node{{
			Tag: "interactive", Attrs: waBinary.Attrs{"type": "native_flow", "v": "1"},
			Content: []waBinary.Node{{Tag: "native_flow", Attrs: waBinary.Attrs{"v": "9", "name": "mixed"}}},
		}}}}
		extra.AdditionalNodes = &nodes
	}
	return extra
}

type authenticityExecutor interface {
	Exec(string, ...any) (sql.Result, error)
}

func insertAuthenticityMessage(db authenticityExecutor, message authenticityMessage) error {
	_, err := db.Exec(`INSERT INTO payslip_authenticity_messages
		(message_id,document_id,chat_id,file_name,kind,payload)
		VALUES (?,?,?,?,?,?) ON CONFLICT(message_id) DO NOTHING`,
		message.id, message.documentID, message.chatID, message.fileName, message.kind, message.payload)
	return err
}

func (store *gatewayStore) authenticityMessage(id string) (authenticityMessage, error) {
	message := authenticityMessage{id: id}
	err := store.db.QueryRow(`SELECT document_id,chat_id,file_name,kind,payload,sent_at,answer
		FROM payslip_authenticity_messages WHERE message_id=?`, id).Scan(
		&message.documentID, &message.chatID, &message.fileName, &message.kind,
		&message.payload, &message.sentAt, &message.answer)
	return message, err
}

func (store *gatewayStore) sendAuthenticityMessage(ctx context.Context, id string,
	send func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error)) error {
	message, err := store.authenticityMessage(id)
	if err != nil || message.sentAt != 0 {
		return err
	}
	destination, err := types.ParseJID(message.chatID)
	if err != nil {
		return err
	}
	payload := &waE2E.Message{}
	if err = proto.Unmarshal(message.payload, payload); err != nil {
		return err
	}
	response, err := send(ctx, destination, payload, authenticitySendExtra(id, payload))
	if err != nil {
		return err
	}
	at := response.Timestamp
	if at.IsZero() {
		at = time.Now()
	}
	_, err = store.db.Exec("UPDATE payslip_authenticity_messages SET sent_at=? WHERE message_id=?", at.Unix(), id)
	return err
}

func (g *gateway) sendInitialAuthenticityPoll(ctx context.Context, destination types.JID, message outboundMessage) error {
	id := message.PayslipMessageID
	poll, err := newAuthenticityMessage(g.client, id, id, destination.ToNonAD().String(), safeFilename(message.FileName), "initial", time.Time{})
	if err != nil {
		return err
	}
	if err = insertAuthenticityMessage(g.store.db, poll); err != nil {
		return err
	}
	return g.store.sendAuthenticityMessage(ctx, poll.id, g.client.SendMessage)
}

func (store *gatewayStore) payslipDocumentSent(id string) (bool, error) {
	var sent bool
	err := store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM payslip_whatsapp_transport
		JOIN payslip_whatsapp_message_ids USING(completion_id)
		WHERE message_id=? AND event='sent')`, id).Scan(&sent)
	return sent, err
}

func authenticityAnswer(kind string, hashes [][]byte) (string, string) {
	if len(hashes) != 1 {
		return "", ""
	}
	options := map[string]string{}
	switch kind {
	case "initial", "question":
		options = map[string]string{"Sim": "confirmed", "Não": "refused"}
	case "refused":
		options = map[string]string{"Retornar": "question", "Manter resposta": "maintained"}
	}
	for label, next := range options {
		hash := sha256.Sum256([]byte(label))
		if bytes.Equal(hashes[0], hash[:]) {
			return label, next
		}
	}
	return "", ""
}

// Persist the vote and the next message atomically so retries cannot lose a response.
func (store *gatewayStore) acceptAuthenticityVote(message, next authenticityMessage, answer string, event *events.Message) (bool, error) {
	tx, err := store.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`UPDATE payslip_authenticity_messages SET answer=?,vote_id=?,voted_at=?
		WHERE message_id=? AND answer=''`, answer, event.Info.ID, event.Info.Timestamp.Unix(), message.id)
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	if err != nil || count == 0 {
		return false, err
	}
	if err = recordAuthenticityResponse(tx, message.id, answer, event, true); err != nil {
		return false, err
	}
	if err = insertAuthenticityMessage(tx, next); err != nil {
		return false, err
	}
	queued := outboundMessage{Type: "payslip_authenticity", ConversationID: next.chatID, PayslipAuthenticityID: next.id}
	data, err := json.Marshal(queued)
	if err != nil {
		return false, err
	}
	if _, err = tx.Exec("INSERT INTO gateway_outbox(message,created_at) VALUES (?,?)", data, time.Now().Unix()); err != nil {
		return false, err
	}
	return true, tx.Commit()
}

// Preserve the recipient's response message independently of later changes or retries.
func recordAuthenticityResponse(db authenticityExecutor, questionID, answer string, event *events.Message, accepted bool) error {
	payload, err := proto.Marshal(event.Message)
	if err != nil {
		return err
	}
	_, err = db.Exec(`INSERT INTO payslip_authenticity_response_events
		(question_id,response_id,sender_id,answer,payload,responded_at,accepted)
		SELECT ?,?,?,?,?,?,? WHERE ? OR NOT EXISTS (
			SELECT 1 FROM payslip_authenticity_messages WHERE message_id=? AND vote_id=?)
		ON CONFLICT(question_id,response_id) DO NOTHING`, questionID, event.Info.ID,
		event.Info.Sender.ToNonAD().String(), answer, payload, event.Info.Timestamp.Unix(), accepted,
		accepted, questionID, event.Info.ID)
	return err
}

func (g *gateway) captureAuthenticityButton(ctx context.Context, event *events.Message) (bool, error) {
	var id, label, quoted string
	switch {
	case event.Message.GetInteractiveResponseMessage() != nil:
		response := event.Message.GetInteractiveResponseMessage()
		label, quoted = response.GetBody().GetText(), response.GetContextInfo().GetStanzaID()
		var params struct {
			ID          string `json:"id"`
			DisplayText string `json:"display_text"`
		}
		if json.Unmarshal([]byte(response.GetNativeFlowResponseMessage().GetParamsJSON()), &params) == nil {
			id = params.ID
			if label == "" {
				label = params.DisplayText
			}
		}
	case event.Message.GetButtonsResponseMessage() != nil:
		response := event.Message.GetButtonsResponseMessage()
		id, label, quoted = response.GetSelectedButtonID(), response.GetSelectedDisplayText(), response.GetContextInfo().GetStanzaID()
	case event.Message.GetTemplateButtonReplyMessage() != nil:
		response := event.Message.GetTemplateButtonReplyMessage()
		id, label, quoted = response.GetSelectedID(), response.GetSelectedDisplayText(), response.GetContextInfo().GetStanzaID()
	case event.Message.GetExtendedTextMessage() != nil:
		response := event.Message.GetExtendedTextMessage()
		label, quoted = response.GetText(), response.GetContextInfo().GetStanzaID()
	default:
		return false, nil
	}
	questionID := quoted
	if reference, ok := strings.CutPrefix(id, authenticityButtonPrefix); ok {
		var valid bool
		questionID, label, valid = strings.Cut(reference, ":")
		if !valid || questionID == "" || (quoted != "" && quoted != questionID) {
			return true, nil
		}
	} else {
		// A displayed label must quote an existing interactive payslip question.
		if questionID == "" {
			return false, nil
		}
		question, err := g.store.authenticityMessage(questionID)
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		if err != nil {
			return true, err
		}
		payload := &waE2E.Message{}
		if err := proto.Unmarshal(question.payload, payload); err != nil {
			return true, err
		}
		if payload.GetInteractiveMessage().GetNativeFlowMessage() == nil {
			return false, nil
		}
	}
	hash := sha256.Sum256([]byte(strings.TrimSpace(label)))
	return g.captureAuthenticityResponse(ctx, event, questionID, [][]byte{hash[:]}, true)
}

func (g *gateway) captureAuthenticityVote(ctx context.Context, event *events.Message, pollID string, hashes [][]byte) (bool, error) {
	return g.captureAuthenticityResponse(ctx, event, pollID, hashes, false)
}

func (g *gateway) captureAuthenticityResponse(ctx context.Context, event *events.Message, pollID string, hashes [][]byte, button bool) (bool, error) {
	message, err := g.store.authenticityMessage(pollID)
	if errors.Is(err, sql.ErrNoRows) {
		return button, nil
	}
	if err != nil {
		return true, err
	}
	if event.Info.IsGroup || event.Info.IsFromMe {
		return true, nil
	}
	authorized := false
	for _, chatID := range directReplyChatIDs(event) {
		if chatID == message.chatID {
			authorized = true
			break
		}
	}
	if !authorized && g.client != nil && g.client.Store != nil {
		destination, err := types.ParseJID(message.chatID)
		if err != nil {
			return true, err
		}
		alternate, err := g.client.Store.GetAltJID(ctx, destination)
		if err != nil {
			return true, err
		}
		for _, chatID := range directReplyChatIDs(event) {
			if !alternate.IsEmpty() && chatID == alternate.ToNonAD().String() {
				authorized = true
				break
			}
		}
	}
	if !authorized {
		log.Printf("payslip_authenticity_contact_mismatch question=%s", pollID)
		return true, nil
	}
	payload := &waE2E.Message{}
	if err = proto.Unmarshal(message.payload, payload); err != nil {
		return true, err
	}
	if (button && payload.GetInteractiveMessage().GetNativeFlowMessage() == nil) || (!button && payload.GetPollCreationMessage() == nil) {
		return true, nil
	}
	answer, nextKind := authenticityAnswer(message.kind, hashes)
	if message.answer != "" {
		if answer == "" && !button && len(hashes) == 0 {
			answer = "Voto retirado"
		}
		if answer != "" {
			return true, recordAuthenticityResponse(g.store.db, message.id, answer, event, false)
		}
		return true, nil
	}
	if answer == "" {
		return true, nil
	}
	next, err := newAuthenticityMessage(g.client, message.id, message.documentID, message.chatID, message.fileName, nextKind, event.Info.Timestamp)
	if err != nil {
		return true, err
	}
	accepted, err := g.store.acceptAuthenticityVote(message, next, answer, event)
	if err != nil {
		return true, err
	}
	if !accepted {
		return true, recordAuthenticityResponse(g.store.db, message.id, answer, event, false)
	}
	return true, nil
}

func (g *gateway) completePayslipWithAuthenticity(ctx context.Context, destination types.JID, message outboundMessage) error {
	if err := g.finishOutboundSend(ctx, message, destination.ToNonAD().String(), message.PayslipMessageID); err != nil {
		return err
	}
	return g.sendInitialAuthenticityPoll(ctx, destination, message)
}

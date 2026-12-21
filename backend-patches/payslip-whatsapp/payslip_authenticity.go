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
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

const authenticityQuestion = "Você confirma a autenticidade da sua assinatura e declara ter compreendido as informações do documento acima?"
const authenticityConfirmed = "Autenticidade confirmada."
const authenticityRefused = "Autenticidade recusada. Caso deseje alterar sua resposta, selecione Retornar."

// Each poll belongs to a single document, independent of the workflow polls.
const payslipAuthenticitySchema = `CREATE TABLE IF NOT EXISTS payslip_authenticity_messages (
	message_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, chat_id TEXT NOT NULL,
	file_name TEXT NOT NULL, kind TEXT NOT NULL, payload BLOB NOT NULL,
	sent_at INTEGER NOT NULL DEFAULT 0, answer TEXT NOT NULL DEFAULT '',
	vote_id TEXT NOT NULL DEFAULT '', voted_at INTEGER NOT NULL DEFAULT 0)`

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

func newAuthenticityMessage(client *whatsmeow.Client, parentID, documentID, chatID, fileName, kind string) (authenticityMessage, error) {
	message := authenticityMessage{
		id: authenticityID(parentID, kind), documentID: documentID,
		chatID: chatID, fileName: fileName, kind: kind,
	}
	reference := "\nDocumento: " + fileName
	var payload *waE2E.Message
	switch kind {
	case "initial":
		payload = client.BuildPollCreation(authenticityQuestion, []string{"Sim", "Não"}, 1)
	case "question":
		payload = client.BuildPollCreation("Você confirma a autenticidade da sua assinatura e declara ter compreendido as informações deste documento?"+reference, []string{"Sim", "Não"}, 1)
	case "refused":
		payload = client.BuildPollCreation(authenticityRefused+reference, []string{"Retornar", "Manter resposta"}, 1)
	case "confirmed":
		payload = &waE2E.Message{Conversation: proto.String(authenticityConfirmed + reference)}
	case "maintained":
		payload = &waE2E.Message{Conversation: proto.String("Resposta mantida." + reference)}
	default:
		return message, fmt.Errorf("tipo de confirmação desconhecido: %s", kind)
	}
	var err error
	message.payload, err = proto.Marshal(payload)
	return message, err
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
	response, err := send(ctx, destination, payload, whatsmeow.SendRequestExtra{ID: id})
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
	poll, err := newAuthenticityMessage(g.client, id, id, destination.ToNonAD().String(), safeFilename(message.FileName), "initial")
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
func (store *gatewayStore) acceptAuthenticityVote(message, next authenticityMessage, answer, voteID string, at time.Time) (bool, error) {
	tx, err := store.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`UPDATE payslip_authenticity_messages SET answer=?,vote_id=?,voted_at=?
		WHERE message_id=? AND answer=''`, answer, voteID, at.Unix(), message.id)
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	if err != nil || count == 0 {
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

func (g *gateway) captureAuthenticityVote(ctx context.Context, event *events.Message, pollID string, hashes [][]byte) (bool, error) {
	message, err := g.store.authenticityMessage(pollID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return true, err
	}
	if event.Info.IsGroup || event.Info.IsFromMe || message.answer != "" {
		return true, nil
	}
	authorized := false
	for _, chatID := range directReplyChatIDs(event) {
		if chatID == message.chatID {
			authorized = true
			break
		}
	}
	if !authorized {
		return true, nil
	}
	answer, nextKind := authenticityAnswer(message.kind, hashes)
	if answer == "" {
		return true, nil
	}
	next, err := newAuthenticityMessage(g.client, message.id, message.documentID, message.chatID, message.fileName, nextKind)
	if err != nil {
		return true, err
	}
	accepted, err := g.store.acceptAuthenticityVote(message, next, answer, event.Info.ID, event.Info.Timestamp)
	if err != nil || !accepted {
		return true, err
	}
	// Retire the answered poll, as with the gateway's interactive polls.
	if g.revokeMessage != nil {
		destination, parseErr := types.ParseJID(message.chatID)
		if parseErr == nil {
			revokeContext, cancel := context.WithTimeout(ctx, 15*time.Second)
			defer cancel()
			if revokeErr := g.revokeMessage(revokeContext, destination, message.id); revokeErr != nil {
				log.Printf("payslip_authenticity_revoke_failed poll=%s error=%q", message.id, revokeErr)
			}
		}
	}
	return true, nil
}

func (g *gateway) completePayslipWithAuthenticity(ctx context.Context, destination types.JID, message outboundMessage) error {
	if err := g.finishOutboundSend(ctx, message, destination.ToNonAD().String(), message.PayslipMessageID); err != nil {
		return err
	}
	return g.sendInitialAuthenticityPoll(ctx, destination, message)
}

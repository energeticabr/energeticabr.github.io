package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"log"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

const payslipIntroduction = "Olá! Esta é uma mensagem automática da Energética. Sua via assinada do holerite segue em PDF.\n\nAtenciosamente,\nEquipe de Recursos Humanos | Energética"

const payslipMessageIDsSchema = `CREATE TABLE IF NOT EXISTS payslip_whatsapp_message_ids (
	message_id TEXT PRIMARY KEY, completion_id TEXT UNIQUE NOT NULL)`

const payslipTransportSchema = `CREATE TABLE IF NOT EXISTS payslip_whatsapp_transport (
	completion_id TEXT NOT NULL, event TEXT NOT NULL, happened_at INTEGER NOT NULL,
	PRIMARY KEY (completion_id, event))`

func payslipSendOptions(message outboundMessage) []whatsmeow.SendRequestExtra {
	if message.PayslipMessageID == "" {
		return nil
	}
	return []whatsmeow.SendRequestExtra{{ID: types.MessageID(message.PayslipMessageID)}}
}

func (store *gatewayStore) sendPayslipIntroduction(
	ctx context.Context,
	destination types.JID,
	documentID types.MessageID,
	send func(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error),
) error {
	var alreadySent bool
	err := store.db.QueryRowContext(ctx, `SELECT EXISTS (
		SELECT 1 FROM payslip_whatsapp_transport JOIN payslip_whatsapp_message_ids USING (completion_id)
		WHERE message_id=? AND event IN ('introduction_sent', 'sent', 'delivered', 'read'))`, documentID).Scan(&alreadySent)
	if err != nil || alreadySent {
		return err
	}
	// Keep the ID stable if WhatsApp accepted the message before a local retry.
	hash := sha256.Sum256([]byte("payslip-introduction:" + documentID))
	id := types.MessageID(fmt.Sprintf("3EB0%X", hash[:9]))
	response, err := send(ctx, destination, &waE2E.Message{Conversation: proto.String(payslipIntroduction)},
		whatsmeow.SendRequestExtra{ID: id})
	if err != nil {
		return err
	}
	at := response.Timestamp
	if at.IsZero() {
		at = time.Now()
	}
	return store.savePayslipTransport(documentID, "introduction_sent", at)
}

func (store *gatewayStore) savePayslipTransport(id types.MessageID, event string, at time.Time) error {
	if id == "" || at.IsZero() {
		return nil
	}
	_, err := store.db.Exec(`INSERT INTO payslip_whatsapp_transport(completion_id,event,happened_at)
		SELECT completion_id, ?, ? FROM payslip_whatsapp_message_ids WHERE message_id=?
		ON CONFLICT(completion_id,event) DO NOTHING`, event, at.Unix(), string(id))
	return err
}

func (g *gateway) capturePayslipReceipt(receipt *events.Receipt) {
	if g.store == nil || receipt.IsGroup {
		return
	}
	var stage string
	switch receipt.Type {
	case types.ReceiptTypeDelivered:
		stage = "delivered"
	case types.ReceiptTypeRead:
		stage = "read"
	default:
		return
	}
	for _, id := range receipt.MessageIDs {
		if err := g.store.savePayslipTransport(id, stage, receipt.Timestamp); err != nil {
			log.Printf("payslip_receipt_store_failed stage=%s error=%q", stage, err)
		}
	}
}

package main

import (
	"log"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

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

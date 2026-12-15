"""Apply only the tracked-payslip changes to the verified gateway source."""

from pathlib import Path
import sys


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise ValueError(f'Unexpected gateway source near {before[:80]!r}')
    return source.replace(before, after, 1)


def patch_preflight(source):
    failure = '\t\t\tif errors.Is(err, errPermanentOutbound) {\n\t\t\t\tif item.Message.PayslipMessageID != "" {'
    source = replace_once(source, failure,
        '\t\t\tif errors.Is(err, errPermanentOutbound) ||\n'
        '\t\t\t\t(item.Message.PayslipMessageID != "" && errors.Is(err, whatsmeow.ErrRecipientNotOnWhatsApp)) {\n'
        '\t\t\t\tif item.Message.PayslipMessageID != "" {')
    startup = '\tdefer client.Disconnect()\n\tgo gateway.run(ctx)\n'
    return replace_once(source, startup,
        '\tdefer client.Disconnect()\n'
        '\tif err = startPayslipLookup(ctx, cfg.gatewayDB, client); err != nil {\n'
        '\t\tlog.Printf("payslip_lookup_start_failed error=%q", err)\n'
        '\t}\n'
        '\tgo gateway.run(ctx)\n')


def patch_introduction(source):
    prefix, document = source.split('\tcase "document":\n', 1)
    document = replace_once(document, '\t\tresponse, sendErr := g.client.SendMessage(ctx, destination, &waE2E.Message{\n'
                            '\t\t\tDocumentMessage: &waE2E.DocumentMessage{',
        '\t\tcaption := proto.String(truncateRunes(message.Caption, 1024))\n'
        '\t\tif message.PayslipMessageID != "" {\n'
        '\t\t\tif err := g.store.sendPayslipIntroduction(ctx, destination, types.MessageID(message.PayslipMessageID), g.client.SendMessage); err != nil {\n'
        '\t\t\t\treturn err\n'
        '\t\t\t}\n'
        '\t\t\tcaption = nil\n'
        '\t\t}\n'
        '\t\tresponse, sendErr := g.client.SendMessage(ctx, destination, &waE2E.Message{\n'
        '\t\t\tDocumentMessage: &waE2E.DocumentMessage{')
    document = replace_once(document, 'Caption:           proto.String(truncateRunes(message.Caption, 1024)),',
                            'Caption:           caption,')
    return prefix + '\tcase "document":\n' + document


def patch(source):
    source = replace_once(source, '\tTrackCompletionSuccess bool', '\tPayslipMessageID string `json:"payslipMessageId,omitempty"`\n\tTrackCompletionSuccess bool')
    source = replace_once(source, 'statements := []string{\n', 'statements := []string{\n\t\tpayslipMessageIDsSchema,\n\t\tpayslipTransportSchema,\n')
    source = replace_once(source, 'switch event := raw.(type) {\n\tcase *events.Message:', 'switch event := raw.(type) {\n\tcase *events.Receipt:\n\t\tg.capturePayslipReceipt(event)\n\tcase *events.Message:')
    prefix, document = source.split('\tcase "document":\n\t\tpath, pathErr := g.allowedOutboundDocumentPath(message.Path)', 1)
    document = replace_once(document, '\n\t\t})\n\t\tif sendErr != nil {', '\n\t\t}, payslipSendOptions(message)...)\n\t\tif sendErr != nil {')
    document = replace_once(document, '\t\treturn g.finishOutboundSend(\n',
        '\t\tif message.PayslipMessageID != "" {\n'
        '\t\t\tif err := g.store.savePayslipTransport(response.ID, "sent", response.Timestamp); err != nil {\n'
        '\t\t\t\treturn err\n\t\t\t}\n\t\t}\n'
        '\t\treturn g.finishOutboundSend(\n')
    source = prefix + '\tcase "document":\n\t\tpath, pathErr := g.allowedOutboundDocumentPath(message.Path)' + document
    failure = '\t\t\tif errors.Is(err, errPermanentOutbound) {\n'
    source = replace_once(source, failure, failure +
        '\t\t\t\tif item.Message.PayslipMessageID != "" {\n'
        '\t\t\t\t\tif auditErr := g.store.savePayslipTransport(types.MessageID(item.Message.PayslipMessageID), "failed", time.Now()); auditErr != nil {\n'
        '\t\t\t\t\t\tlog.Printf("payslip_failure_store_failed outbox_id=%d error=%q", item.ID, auditErr)\n'
        '\t\t\t\t\t\tbreak\n\t\t\t\t\t}\n\t\t\t\t}\n')
    notice = '\t\t\t\tnotice := outboundMessage{\n'
    source = replace_once(source, notice,
        '\t\t\t\tif item.Message.PayslipMessageID != "" {\n'
        '\t\t\t\t\tif cleanupErr := g.removeOutboundDocument(item.Message); cleanupErr != nil {\n'
        '\t\t\t\t\t\tlog.Printf("payslip_failed_document_cleanup outbox_id=%d error=%q", item.ID, cleanupErr)\n'
        '\t\t\t\t\t}\n\t\t\t\t\tcontinue\n\t\t\t\t}\n' + notice)
    return patch_introduction(patch_preflight(source))


if __name__ == '__main__':
    path = Path(sys.argv[1])
    apply = patch_introduction if sys.argv[2:] == ['--introduction'] else patch
    path.write_bytes(apply(path.read_text(encoding='utf-8')).encode('utf-8'))

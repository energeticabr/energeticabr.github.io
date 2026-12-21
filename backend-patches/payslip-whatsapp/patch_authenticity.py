"""Apply the authenticity poll hooks to the tracked-payslip gateway."""

from pathlib import Path
import sys

from patch_gateway import replace_once


def patch_buttons(source):
    hook = ('\tif handled, err := g.captureAuthenticityButton(ctx, event); handled || err != nil {\n'
            '\t\treturn err\n\t}\n')
    if hook in source:
        return source
    return replace_once(source,
                        '\tif pollUpdate := event.Message.GetPollUpdateMessage(); pollUpdate != nil {',
                        hook + '\tif pollUpdate := event.Message.GetPollUpdateMessage(); pollUpdate != nil {')


def patch(source):
    source = replace_once(
        source, '\tPayslipMessageID',
        '\tPayslipAuthenticityID string `json:"payslipAuthenticityId,omitempty"`\n\tPayslipMessageID')
    source = replace_once(source, '\t\tpayslipTransportSchema,\n',
                          '\t\tpayslipTransportSchema,\n\t\tpayslipAuthenticitySchema,\n')
    source = replace_once(
        source, '\t\treply, pollChatID, err := g.store.resolvePoll(chatID, pollID, vote.GetSelectedOptions())',
        '\t\tif handled, err := g.captureAuthenticityVote(ctx, event, pollID, vote.GetSelectedOptions()); handled || err != nil {\n'
        '\t\t\treturn err\n\t\t}\n'
        '\t\treply, pollChatID, err := g.store.resolvePoll(chatID, pollID, vote.GetSelectedOptions())')
    start = source.index('func (g *gateway) sendOutbound(')
    prefix, outbound = source[:start], source[start:]
    outbound = replace_once(
        outbound, '\tswitch message.Type {\n\tcase "text":',
        '\tswitch message.Type {\n'
        '\tcase "payslip_authenticity":\n'
        '\t\treturn g.store.sendAuthenticityMessage(ctx, message.PayslipAuthenticityID, g.client.SendMessage)\n'
        '\tcase "text":')
    outbound = replace_once(
        outbound, '\tcase "document":\n\t\tpath, pathErr := g.allowedOutboundDocumentPath(message.Path)',
        '\tcase "document":\n'
        '\t\tif message.PayslipMessageID != "" {\n'
        '\t\t\tsent, err := g.store.payslipDocumentSent(message.PayslipMessageID)\n'
        '\t\t\tif err != nil { return err }\n'
        '\t\t\tif sent {\n'
        '\t\t\t\treturn g.completePayslipWithAuthenticity(ctx, destination, message)\n'
        '\t\t\t}\n\t\t}\n'
        '\t\tpath, pathErr := g.allowedOutboundDocumentPath(message.Path)')
    outbound = replace_once(
        outbound, '\t\t\tif err := g.store.savePayslipTransport(response.ID, "sent", response.Timestamp); err != nil {\n'
        '\t\t\t\treturn err\n\t\t\t}\n\t\t}\n',
        '\t\t\tif err := g.store.savePayslipTransport(response.ID, "sent", response.Timestamp); err != nil {\n'
        '\t\t\t\treturn err\n\t\t\t}\n'
        '\t\t\treturn g.completePayslipWithAuthenticity(ctx, destination, message)\n'
        '\t\t}\n')
    return patch_buttons(prefix + outbound)


if __name__ == '__main__':
    path = Path(sys.argv[1])
    operation = patch_buttons if '--buttons-only' in sys.argv[2:] else patch
    path.write_text(operation(path.read_text(encoding='utf-8')), encoding='utf-8')

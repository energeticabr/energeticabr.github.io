import json
import tempfile
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

from whatsapp_dda import direct_dda_plan, lookup_messages
from whatsapp_mcp import direct_plan, direct_task_plan, route_whatsapp, dda_lookup_response, encode_reply, decode_reply

TODAY = date(2026, 12, 22)


class DdaLookupTests(unittest.TestCase):
    def source(self):
        rows = [
            {'CNPJ_PAGADOR': '123', 'VENCIMENTO': '2026-12-23', 'id': 10, 'supplier': 'ALFA',
             'due': '2026-12-23', 'amount': Decimal('50'), 'status': 'Pendente pgto'},
            {'CNPJ_PAGADOR': '123', 'VENCIMENTO': '2026-12-25', 'id': 11, 'supplier': 'BETA',
             'due': '2026-12-25', 'amount': Decimal('100'), 'status': 'Agendado'},
            {'CNPJ_PAGADOR': '999', 'VENCIMENTO': '2026-12-23', 'id': 12, 'supplier': 'OUTRO',
             'due': '2026-12-23', 'amount': Decimal('1000'), 'status': 'Pendente pgto'},
        ]
        calls = []
        def attachments(identifier, target):
            calls.append((identifier, target))
            return [{'filename': 'boleto.pdf', 'mime_type': 'application/pdf', 'size': 5, 'content': b'%PDF-'},
                    *([{'filename': 'nota.xml', 'mime_type': 'application/xml', 'size': 6, 'content': b'<nota>'}]
                      if identifier == 11 else [])]
        client = SimpleNamespace(get_item_attachments=attachments)
        def select(rows, when, payer):
            return [row for row in rows if row['due'] == when.date().isoformat() and row['CNPJ_PAGADOR'] == payer]
        return (client, rows, '123', select, lambda data: self.assertTrue(data.startswith(b'%PDF'))), calls

    def test_week_and_followup_are_direct(self):
        plan = direct_dda_plan('Quais DDAs vencem essa semana?', today=TODAY)
        self.assertEqual((plan['date_start'], plan['date_end']), ('2026-12-21', '2026-12-27'))
        self.assertFalse(plan['include_documents'])
        followup = direct_dda_plan('Me envie os anexos', [{'role': 'user', 'content': 'Quais DDAs vencem essa semana?'}], TODAY)
        self.assertTrue(followup['include_documents'])
        self.assertEqual(followup['date_end'], plan['date_end'])
        explicit = direct_dda_plan('Me envie os anexos dos ddas que vencem essa semana', today=TODAY)
        self.assertTrue(explicit['include_documents'])
        self.assertEqual(direct_dda_plan('Quais DDAs vencem amanhã?', today=TODAY)['date_start'], '2026-12-23')
        self.assertIsNone(direct_dda_plan('Qual o status da rotina de DDA?', today=TODAY))

    def test_dda_query_precedes_task_selection(self):
        tasks = [{'id': 'server:dda', 'title': 'DDA vencimento hoje', 'aliases': []}]
        self.assertEqual(direct_plan('Quais DDAs vencem hoje?', [], tasks)['kind'], 'dda_lookup')
        self.assertIsNone(direct_task_plan('Quais DDAs vencem hoje?', tasks))

    def test_documents_are_sent_for_each_matching_item(self):
        database, calls = self.source()
        plan = direct_dda_plan('Me envie os anexos dos DDAs que vencem essa semana', today=TODAY)
        with tempfile.TemporaryDirectory() as tmp:
            messages = lookup_messages(plan, {'sender': 'authorized', 'message_id': '1'},
                                       source=lambda: database, root=Path(tmp))
            self.assertEqual(len(messages), 4)
            self.assertIn('R$ 150,00', messages[0]['text'])
            self.assertNotIn('OUTRO', messages[0]['text'])
            self.assertEqual([m['type'] for m in messages[1:]], ['document'] * 3)
            self.assertEqual(Path(messages[1]['path']).read_bytes(), b'%PDF-')
            self.assertEqual(Path(messages[3]['path']).read_bytes(), b'<nota>')
        self.assertEqual(calls, [(10, 'DDAS SICOOB'), (11, 'DDAS SICOOB')])

    def test_private_route_returns_actual_document_and_reuses_cached_plan(self):
        database, _ = self.source()
        plan = direct_dda_plan('Me envie os anexos dos DDAs que vencem essa semana', today=TODAY)
        self.assertEqual(decode_reply(encode_reply(plan)), plan)
        bridge = SimpleNamespace(engine=SimpleNamespace(_event_allowed=lambda _: True))
        event = {'sender': 'authorized', 'message_id': '1', 'conversation_id': 'private',
                 'kind': 'text', 'text': 'Me envie os anexos dos DDAs que vencem essa semana'}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            config = root / 'config.json'
            config.write_text(json.dumps({'sender_ids': ['authorized']}))
            response = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [event],
                       config_path=config, reply=lambda *_: plan,
                       catalog_control=lambda _: None, control_for=lambda _: None,
                       continue_launch=lambda *_: self.fail('DDA query cannot enter a financial form'),
                       dda_lookup=lambda ev, answer: dda_lookup_response(
                           ev, answer, journal=root / 'journal.sqlite',
                           lookup=lambda p, e: lookup_messages(p, e, source=lambda: database, root=root)))
            self.assertEqual(len(response['messages']), 4)
            self.assertTrue(all(m['sender'] == 'authorized' and m['group_id'] is None for m in response['messages']))
            event['sender'] = 'unauthorized'
            response = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [event],
                       config_path=config, reply=lambda *_: self.fail('Unauthorized read'))
            self.assertEqual(response['messages'], [])


if __name__ == '__main__':
    unittest.main()

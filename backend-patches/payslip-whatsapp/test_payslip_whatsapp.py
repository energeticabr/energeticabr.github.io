from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from http.client import HTTPMessage
from io import BytesIO
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import payslip_whatsapp as service


class PayslipWhatsAppTests(unittest.TestCase):
    def setUp(self):
        self.pdf = b'%PDF-1.7\nVia assinada'
        self.digest = sha256(self.pdf).hexdigest()
        self.phone = '5531999999999'
        self.record_id = 'a' * 32
        self.request = {'recordId': self.record_id, 'payslipId': '12'}
        self.sharepoint = Mock()
        self.bridge = Mock(engine=SimpleNamespace(sharepoint=self.sharepoint))
        self.bridge.portal_authorize.return_value = None
        self.confirmation = {'finalSha256': self.digest}
        self.file_name = f'Holerite-2026-12-14-40-digital-assinado-{self.digest}.pdf'
        self.row = {'CHAVE': '2026-12-14-40', 'IDFORNECEDOR': 40,
                    'HOLERITE_REVISAO': json.dumps({'digitalDocument': {'signed': self.file_name}})}
        self.contact = {'TELEFONECONTATO': '(31) 99999-9999', 'TELEFONE': '31 98888-8888'}
        self.sharepoint.get_item_fields.side_effect = lambda item, fields, title: (
            self.row if (item, title) == ('12', 'HOLERITE') else self.contact
        )
        self.store = Mock()
        self.store._load.return_value = ('unused', {'documentReference': 'weekly-payslip:12'})
        self.store._confirmation.return_value = self.confirmation

    def test_missing_or_ambiguous_phones(self):
        for value in ['', '31 99999-9999/31988888888', '31 99999-9999 ramal 4', '99999-9999']:
            self.assertEqual(service.phone_number(value), (None, ''))
        self.assertEqual(service.phone_number('+55 (31) 99999-9999'), (self.phone, '+55 (31) 99999-9999'))
        self.assertEqual(service.phone_number('+1 212 555 0123'), ('12125550123', '+12125550123'))

    def call_api(self, options, operation, origin_allowed=True):
        body = json.dumps(options).encode()
        headers = HTTPMessage()
        headers['Content-Type'] = 'application/json'
        headers['Content-Length'] = str(len(body))
        headers['Origin'] = 'https://www.energeticabr.com'
        handler = SimpleNamespace(
            headers=headers, rfile=BytesIO(body), portal_origins={headers['Origin']},
            bridge=self.bridge, portal_authenticator=SimpleNamespace(allowed_emails=set()),
            _portal_identity=lambda: {'oid': 'signing-account'},
            _send_json=lambda status, result, **kw: (status, result),
        )
        with patch.object(service, 'store_for', return_value=self.store):
            return service.process_payslip_whatsapp(handler, lambda *_: origin_allowed, operation)

    def test_contact_and_send_require_matching_signed_receipt_and_current_contact(self):
        with patch.object(service, 'read_signed_attachment', return_value=self.pdf) as read, \
             patch.object(service, 'enqueue', return_value='queued') as queue:
            status, contact = self.call_api(self.request, 'payslip-whatsapp-contact')
            self.assertEqual((status, contact['phone']), (200, self.phone))
            self.sharepoint.get_item_fields.assert_called_with(40, ('TELEFONECONTATO', 'TELEFONE'), 'FORNECEDORES')
            queue.assert_not_called()
            self.assertEqual(self.call_api({**self.request, 'phone': self.phone}, 'payslip-whatsapp-send'),
                             (200, {'status': 'queued'}))
            self.store._load.assert_called_with(self.record_id, 'signing-account')
            read.assert_called_once_with(self.sharepoint, '12', self.file_name, self.digest)
            queue.assert_called_once_with(service.GATEWAY_DIRECTORY, '12', self.digest, self.phone, self.pdf)
            self.contact['TELEFONECONTATO'] = '31 98888-8888'
            self.assertEqual(self.call_api({**self.request, 'phone': self.phone}, 'payslip-whatsapp-send')[0], 409)
            self.assertEqual(self.call_api({**self.request, 'payslipId': '13'}, 'payslip-whatsapp-contact')[0], 409)
            self.row['HOLERITE_REVISAO'] = '{}'
            self.assertEqual(self.call_api(self.request, 'payslip-whatsapp-contact')[0], 409)
            self.assertEqual(self.call_api(self.request, 'payslip-whatsapp-contact', origin_allowed=False)[0], 403)
            self.store._load.side_effect = PermissionError
            self.assertEqual(self.call_api(self.request, 'payslip-whatsapp-contact')[0], 401)
            self.assertEqual(queue.call_count, 1)

    def test_concurrent_sends_stage_exactly_one_copy_and_use_gateway_confirmation(self):
        with TemporaryDirectory() as temp:
            directory = Path(temp)
            with closing(sqlite3.connect(directory / 'gateway.db')) as db:
                db.executescript(
                    'CREATE TABLE gateway_outbox (id INTEGER PRIMARY KEY, message BLOB, created_at INTEGER);'
                    'CREATE TABLE gateway_completion_messages (completion_id TEXT, message_id TEXT);'
                )
                with ThreadPoolExecutor(max_workers=4) as pool:
                    results = list(pool.map(lambda _: service.enqueue(directory, '12', self.digest, self.phone, self.pdf), range(4)))
                self.assertEqual(results, ['queued'] * 4)
                messages = [json.loads(row[0]) for row in db.execute('SELECT message FROM gateway_outbox')]
                self.assertEqual(len(messages), 1)
                message = messages[0]
                self.assertEqual(message['conversation_id'], self.phone)
                self.assertEqual(message['mimeType'], 'application/pdf')
                self.assertTrue(message['trackCompletionSuccess'])
                self.assertEqual(Path(message['path']).read_bytes(), self.pdf)
                with db:
                    db.execute('DELETE FROM gateway_outbox')
                    db.execute('INSERT INTO gateway_completion_messages VALUES (?, ?)', (message['completionId'], 'fake-ack'))
                self.assertEqual(service.enqueue(directory, '12', self.digest, self.phone, self.pdf), 'sent')
                self.assertEqual(db.execute('SELECT count(*) FROM gateway_outbox').fetchone()[0], 0)


if __name__ == '__main__':
    unittest.main()

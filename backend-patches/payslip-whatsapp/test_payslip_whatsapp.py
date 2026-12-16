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
import payslip_whatsapp_receipt as receipt


class PayslipWhatsAppTests(unittest.TestCase):
    def setUp(self):
        self.pdf = b'%PDF-1.7\nVia assinada'
        self.digest = sha256(self.pdf).hexdigest()
        self.phone = '5531999999999'
        self.destination = '123456789123@lid'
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
             patch.object(service, 'whatsapp_destination', return_value=self.destination) as lookup, \
             patch.object(service, 'enqueue', return_value='queued') as queue:
            status, contact = self.call_api(self.request, 'payslip-whatsapp-contact')
            self.assertEqual((status, contact['phone']), (200, self.phone))
            self.assertEqual(contact['registeredContact'], self.contact['TELEFONECONTATO'])
            self.sharepoint.get_item_fields.assert_called_with(40, ('TELEFONECONTATO', 'TELEFONE'), 'FORNECEDORES')
            queue.assert_not_called()
            self.assertEqual(self.call_api({**self.request, 'phone': self.phone}, 'payslip-whatsapp-send'),
                             (200, {'status': 'queued'}))
            self.store._load.assert_called_with(self.record_id, 'signing-account')
            read.assert_called_once_with(self.sharepoint, '12', self.file_name, self.digest)
            queue.assert_called_once_with(service.GATEWAY_DIRECTORY, '12', self.digest, self.phone,
                                          self.destination, self.pdf, self.record_id, 'signing-account')
            self.assertEqual(lookup.call_count, 2)
            lookup.return_value = None
            self.assertEqual(self.call_api(self.request, 'payslip-whatsapp-contact'), (200, {
                'phone': None, 'displayPhone': '+55 (31) 99999-9999', 'reason': service.UNREGISTERED,
                'registeredContact': self.contact['TELEFONECONTATO'],
            }))
            self.assertEqual(self.call_api({**self.request, 'phone': self.phone}, 'payslip-whatsapp-send'),
                             (409, {'error': service.UNREGISTERED}))
            read.assert_called_once()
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
                    'CREATE TABLE gateway_outbox (id INTEGER PRIMARY KEY, message BLOB, created_at INTEGER, attempts INTEGER DEFAULT 0);'
                    'CREATE TABLE gateway_completion_messages (completion_id TEXT, message_id TEXT, updated_at INTEGER);'
                )
                with ThreadPoolExecutor(max_workers=4) as pool:
                    results = list(pool.map(lambda _: service.enqueue(directory, '12', self.digest, self.phone,
                                                                      self.destination, self.pdf, self.record_id,
                                                                      'signing-account'), range(4)))
                self.assertEqual(results, ['queued'] * 4)
                messages = [json.loads(row[0]) for row in db.execute('SELECT message FROM gateway_outbox')]
                self.assertEqual(len(messages), 1)
                message = messages[0]
                self.assertEqual(message['conversation_id'], self.destination)
                self.assertEqual(message['mimeType'], 'application/pdf')
                self.assertTrue(message['trackCompletionSuccess'])
                self.assertNotIn('caption', message)
                self.assertEqual(Path(message['path']).read_bytes(), self.pdf)
                self.assertEqual(receipt.dispatch_status(directory, message['completionId'], 'signing-account')['status'],
                                 'queued')
                with db:
                    db.execute('DELETE FROM gateway_outbox')
                    db.execute('INSERT INTO gateway_completion_messages VALUES (?, ?, ?)',
                               (message['completionId'], message['payslipMessageId'], 100))
                self.assertEqual(service.enqueue(directory, '12', self.digest, self.phone, self.destination, self.pdf,
                                                 self.record_id, 'signing-account'), 'sent')
                self.assertEqual(db.execute('SELECT count(*) FROM gateway_outbox').fetchone()[0], 0)
                self.assertEqual(receipt.dispatch_status(directory, message['completionId'], 'another-account'),
                                 {'status': 'untracked'})
                self.assertEqual(receipt.dispatch_status(directory, message['completionId'], 'signing-account')['sentAt'], 100)
                with patch.object(service, 'GATEWAY_DIRECTORY', directory):
                    code, status = self.call_api({'payslipId': '12', 'sha256': self.digest}, 'payslip-whatsapp-status')
                    self.assertEqual(code, 200)
                    self.assertEqual(status['displayPhone'], '+55 (31) 99999-9999')
                    self.assertNotIn('emailDelivery', status)

    def test_email_uses_only_form_field_and_requires_current_address_and_matching_pdf(self):
        self.contact.update(EMAIL='', field_4='old@example.test')
        status, result = self.call_api(self.request, 'payslip-email-contact')
        self.assertEqual((status, result['email']), (200, None))
        self.sharepoint.get_item_fields.assert_called_with(40, ('EMAIL',), 'FORNECEDORES')
        self.contact['EMAIL'] = 'one@example.test;other@example.test'
        self.assertIsNone(self.call_api(self.request, 'payslip-email-contact')[1]['email'])
        self.contact['EMAIL'] = ' employee+pay@EXAMPLE.TEST '
        address = 'employee+pay@example.test'
        self.assertEqual(self.call_api(self.request, 'payslip-email-contact')[1]['email'], address)
        with patch.object(service, 'read_signed_attachment', return_value=self.pdf) as read, \
             patch.object(service, 'send_email', return_value='sent') as send:
            self.assertEqual(self.call_api({**self.request, 'email': 'old@example.test'}, 'payslip-email-send')[0], 409)
            read.assert_not_called()
            self.assertEqual(self.call_api({**self.request, 'email': address}, 'payslip-email-send'),
                             (200, {'status': 'sent'}))
            read.assert_called_once_with(self.sharepoint, '12', self.file_name, self.digest)
            send.assert_called_once_with(service.GATEWAY_DIRECTORY, '12', self.digest, address, self.pdf,
                                         self.record_id)
            self.store._load.side_effect = PermissionError
            self.assertEqual(self.call_api({**self.request, 'email': address}, 'payslip-email-send')[0], 401)
            send.assert_called_once()

    def test_manual_contacts_send_without_saving_or_save_only_the_selected_field(self):
        self.contact.update(TELEFONECONTATO='', TELEFONE='', EMAIL='')
        self.sharepoint.get_item_fields_with_etag.return_value = (self.contact, '"1"')
        scenarios = (
            ('whatsapp', 'phone', '(31) 99999-9999', 'TELEFONECONTATO', self.phone, 'enqueue', 'queued'),
            ('email', 'email', 'ada@EXAMPLE.TEST', 'EMAIL', 'ada@example.test', 'send_email', 'sent'),
        )
        with patch.object(service, 'read_signed_attachment', return_value=self.pdf), \
             patch.object(service, 'whatsapp_destination', return_value=self.destination):
            for channel, key, value, field, destination, method, result in scenarios:
                with self.subTest(channel=channel), patch.object(service, method, return_value=result) as dispatch:
                    request = {**self.request, key: value}
                    operation = f'payslip-{channel}-send'
                    self.sharepoint.update_item_with_etag.reset_mock()
                    self.assertEqual(self.call_api({**request, 'saveContact': 'false'}, operation)[0], 422)
                    dispatch.assert_not_called()
                    self.assertEqual(self.call_api({**request, 'saveContact': False}, operation), (200, {'status': result}))
                    self.sharepoint.update_item_with_etag.assert_not_called()
                    self.assertEqual(dispatch.call_args.args[3], destination)
                    self.assertEqual(self.call_api({**request, 'saveContact': True}, operation), (200, {'status': result}))
                    self.sharepoint.update_item_with_etag.assert_called_once_with(40, {field: destination}, '"1"', 'FORNECEDORES')
                    self.assertEqual(dispatch.call_count, 2)

    def test_concurrent_supplier_contact_is_preserved_and_receipt_is_not_dispatched(self):
        self.contact['EMAIL'] = 'original@example.test'
        self.sharepoint.get_item_fields_with_etag.side_effect = [
            ({'EMAIL': self.contact['EMAIL']}, '"1"'), ({'EMAIL': 'other@example.test'}, '"2"'),
        ]
        conflict = service.requests.Response()
        conflict.status_code = 412
        self.sharepoint.update_item_with_etag.side_effect = service.requests.HTTPError(response=conflict)
        with patch.object(service, 'read_signed_attachment', return_value=self.pdf), \
             patch.object(service, 'send_email') as send:
            request = {**self.request, 'email': 'ada@example.test', 'saveContact': True,
                       'previousContact': self.contact['EMAIL']}
            self.assertEqual(self.call_api(request, 'payslip-email-send')[0], 409)
            self.sharepoint.update_item_with_etag.assert_called_once_with(40, {'EMAIL': 'ada@example.test'}, '"1"', 'FORNECEDORES')
            send.assert_not_called()

    def test_registered_contacts_can_be_replaced_or_used_once_after_confirmation(self):
        self.contact['EMAIL'] = 'original@EXAMPLE.TEST'
        self.sharepoint.get_item_fields_with_etag.side_effect = [(self.contact, '"1"'), (self.contact, '"2"')]
        scenarios = (
            ('whatsapp', 'phone', '(31) 98888-8888', 'TELEFONECONTATO', '5531988888888', 'enqueue', 'queued'),
            ('email', 'email', 'ada@EXAMPLE.TEST', 'EMAIL', 'ada@example.test', 'send_email', 'sent'),
        )
        with patch.object(service, 'read_signed_attachment', return_value=self.pdf), \
             patch.object(service, 'whatsapp_destination', return_value=self.destination):
            for index, (channel, key, value, field, destination, method, result) in enumerate(scenarios, 1):
                with self.subTest(channel=channel), patch.object(service, method, return_value=result) as dispatch:
                    operation = f'payslip-{channel}-send'
                    request = {**self.request, key: value, 'saveContact': False}
                    self.sharepoint.update_item_with_etag.reset_mock()
                    self.assertEqual(self.call_api(request, operation)[0], 409)
                    self.assertEqual(self.call_api({**request, 'previousContact': ''}, operation)[0], 409)
                    dispatch.assert_not_called()
                    request['previousContact'] = self.contact[field]
                    self.assertEqual(self.call_api(request, operation), (200, {'status': result}))
                    self.sharepoint.update_item_with_etag.assert_not_called()
                    self.assertEqual(dispatch.call_args.args[3], destination)
                    self.assertEqual(self.call_api({**request, 'saveContact': True}, operation),
                                     (200, {'status': result}))
                    self.sharepoint.update_item_with_etag.assert_called_once_with(
                        40, {field: destination}, f'"{index}"', 'FORNECEDORES')
                    self.assertEqual(dispatch.call_count, 2)

    def test_email_dispatch_does_not_repeat_accepted_or_uncertain_requests(self):
        with TemporaryDirectory() as temp, \
             patch.object(service, 'email_flow_config', return_value=('https://test.invalid', 'fixture-key')), \
             patch.object(service.requests, 'post') as post, \
             patch.object(service.time, 'time', return_value=1797371287):
            directory = Path(temp)
            with closing(sqlite3.connect(directory / 'gateway.db')):
                pass
            reply = post.return_value.__enter__.return_value
            reply.status_code = 200
            reply.json.return_value = {'service': 'holerite-email-v1', 'status': 'sent'}

            def send(payslip_id='12'):
                return service.send_email(directory, payslip_id, self.digest, 'employee@example.test', self.pdf,
                                          self.record_id if payslip_id == '12' else 'b' * 32)

            with ThreadPoolExecutor(max_workers=4) as pool:
                results = list(pool.map(lambda _: send(), range(4)))
            self.assertTrue(set(results) <= {'sent', 'unknown'})
            self.assertEqual(send(), 'sent')
            post.assert_called_once()
            with self.assertRaises(service.EvidenceConflict):
                service.send_email(directory, '12', self.digest, 'other@example.test', self.pdf, self.record_id,
                                   manual=True)
            post.assert_called_once()
            self.assertEqual(post.call_args.kwargs['json'], {
                'operation': 'send', 'to': 'employee@example.test', 'fileName': 'Holerite-12-assinado.pdf',
                'content': service.b64encode(self.pdf).decode('ascii'),
            })
            post.side_effect = service.requests.Timeout
            self.assertEqual(send('13'), 'unknown')
            self.assertEqual(send('13'), 'unknown')
            self.assertEqual(post.call_count, 2)
            self.assertEqual(receipt.confirmed_dispatches(directory, self.record_id, self.digest),
                             [('E-mail', 'employee@example.test', 1797371287)])
            self.assertEqual(receipt.confirmed_dispatches(directory, 'b' * 32, self.digest), [])
            lookup = {'payslipId': '12', 'sha256': self.digest}
            with patch.object(service, 'GATEWAY_DIRECTORY', directory):
                self.assertEqual(self.call_api(lookup, 'payslip-whatsapp-status'), (200, {
                    'status': 'untracked',
                    'emailDelivery': {'recipient': 'employee@example.test', 'sentAt': 1797371287},
                }))
                self.assertEqual(self.call_api({**lookup, 'payslipId': '13'}, 'payslip-whatsapp-status'),
                                 (200, {'status': 'untracked'}))
                self.assertEqual(self.call_api({**lookup, 'sha256': 'b' * 64}, 'payslip-whatsapp-status'),
                                 (200, {'status': 'untracked'}))
                self.store._load.side_effect = PermissionError
                self.assertEqual(self.call_api(lookup, 'payslip-whatsapp-status'), (200, {'status': 'untracked'}))
                self.assertEqual(post.call_count, 2)

    def test_legacy_receipt_uses_registered_whatsapp_and_seals_exact_pdf_once(self):
        with closing(sqlite3.connect(':memory:')) as db:
            db.execute('CREATE TABLE gateway_outbox (message BLOB, created_at INTEGER)')
            completion = f'payslip-12-{self.digest}'
            receipt.queue_audit(db, completion, self.phone, self.record_id, 'operator', 100,
                                destination=self.destination)
            message_id = receipt.track_message(db, completion)
            token = 'A' * 43
            seal = Mock(return_value={'signature': 'seal-fixture'})
            self.assertEqual(receipt.apply_action(db, token, 'view', '', None, seal, 100), 'unavailable')
            db.execute('UPDATE payslip_whatsapp_audit SET token_hash=?', (receipt.digest(token),))
            self.assertEqual(receipt.apply_action(db, token, 'view', '', None, seal, 100), 'ready')
            self.assertEqual(receipt.apply_action(db, token, 'request', '', None, seal, 101), 'code')
            self.assertEqual(receipt.apply_action(db, token, 'request', '', None, seal, 102), 'code')
            encoded, = db.execute('SELECT message FROM gateway_outbox').fetchone()
            otp_message = json.loads(encoded)
            self.assertEqual(otp_message['conversation_id'], self.destination)
            code = otp_message['text'].split(': ')[1].split('.')[0]
            bad = '123456' if code != '123456' else '654321'
            self.assertEqual(receipt.apply_action(db, token, 'confirm', bad, '192.0.2.10', seal, 103), 'invalid')
            self.assertEqual(receipt.apply_action(db, token, 'confirm', code, '192.0.2.10', seal, 104), 'confirmed')
            self.assertEqual(receipt.apply_action(db, token, 'confirm', code, '192.0.2.11', seal, 105), 'confirmed')
            self.assertEqual(receipt.apply_action(db, token, 'view', '', None, seal, 100 + receipt.LINK_LIFETIME), 'unavailable')
            seal.assert_called_once_with({'recordId': self.record_id, 'pdfSha256': self.digest, 'phone': self.phone,
                                         'messageId': message_id, 'confirmedAt': 104, 'text': receipt.CONFIRMATION,
                                         'method': 'whatsapp-otp', 'ip': '192.0.2.10'})
            saved, otp_digest = db.execute('SELECT acknowledgment, otp_digest FROM payslip_whatsapp_audit').fetchone()
            self.assertEqual(json.loads(saved)['signature'], 'seal-fixture')
            self.assertIsNone(otp_digest)


if __name__ == '__main__':
    unittest.main()

import copy
import hashlib
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from test_whatsapp_attachment_actions import FakeClient, file
from whatsapp_database import CACHE, SCHEMAS
from whatsapp_document_creation import direct_document_plan, execute_document
from whatsapp_mcp import (cached_answer, document_creation_response, ensure_attachment_table,
                          ensure_reply_table, explicit_document_context, route_whatsapp)


REFERENCE = {'PESSOARELACIONADA': 'RAYNER CORREIA DE CASTRO', 'NUMCONTRATO': '31 - RAYNER CORREIA DE CASTRO',
             'FILIAL': '002 - OURO PRETO', 'IMOVEL': '720A', 'TIPODOCUMENTO': 'SEGURO RCPM'}


class DocumentClient(FakeClient):
    def __init__(self):
        super().__init__()
        self.records = [{'Id': 190, **REFERENCE, 'STATUS': 'SUBMETIDO', 'Title': 'prior', 'Attachments': True}]
        self.files = {190: [file('old.pdf', b'older RCPM')]}
        self.created = []

    def _request(self, method, endpoint, params=None):
        if endpoint.endswith('/fields'):
            return {'value': [{'Title': label, 'InternalName': label, 'TypeAsString': 'Text', 'Hidden': False}
                              for label in (*REFERENCE, 'STATUS', 'DATASUBMETIDO', 'Title')]}
        return super()._request(method, endpoint, params)

    def _find_item(self, token, target_list, field):
        return next((row for row in self.records if row.get(field) == token), None)

    def ensure_item(self, token, fields, target_list, idempotency_field, merge_existing=False):
        current = self._find_item(token, target_list, idempotency_field)
        if current:
            return current['Id']
        identifier = 380 + len(self.created)
        self.created.append(identifier)
        self.records.append({'Id': identifier, **fields, 'Title': token, 'Attachments': False})
        return identifier

    def ensure_attachment(self, identifier, filename, content, mime_type, target_list):
        super().ensure_attachment(identifier, filename, content, mime_type, target_list)
        next(row for row in self.records if row['Id'] == identifier)['Attachments'] = True

    def get_item_fields(self, identifier, fields, target_list):
        row = next(row for row in self.records if row['Id'] == identifier)
        return {name: row.get(name) for name in fields}

    def update_item(self, identifier, fields, target_list):
        next(row for row in self.records if row['Id'] == identifier).update(fields)

    def verify_item(self, identifier, fields, filenames, target_list):
        if self.get_item_fields(identifier, list(fields), target_list) != fields:
            raise ValueError('Field verification failed')
        if not set(filenames) <= self.get_attachment_names(identifier, target_list):
            raise ValueError('File verification failed')


class DocumentCreationTests(unittest.TestCase):
    def setUp(self):
        CACHE.clear()
        SCHEMAS.clear()
        self.client = DocumentClient()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.journal = self.root / 'replies.sqlite'
        self.db = sqlite3.connect(self.journal)
        self.addCleanup(self.db.close)
        ensure_reply_table(self.db)
        ensure_attachment_table(self.db)
        payload = b'%PDF-test seguro novo'
        (self.root / 'insurance.pdf').write_bytes(payload)
        self.attachment = {'original_name': 'RCPM RAYNER.pdf', 'mime_type': 'application/pdf',
                           'object_name': 'insurance.pdf', 'size': len(payload),
                           'sha256': hashlib.sha256(payload).hexdigest()}
        with self.db:
            self.db.execute('INSERT INTO received_attachments VALUES (?,?,?)',
                            ('private', 'receipt', json.dumps([self.attachment])))

    def execute(self, plan):
        return execute_document(self.client, plan, self.db, 'private', self.root)

    def test_confirmed_new_document_is_created_once(self):
        draft = direct_document_plan('Adicione isso em documentos relacionado a rayner')
        pending = self.execute(draft)
        self.assertEqual(pending['document_state'], 'awaiting_operation')
        pending = self.execute(direct_document_plan('Uma nova linha', previous=pending))
        self.assertEqual(pending['missing_field'], 'TIPODOCUMENTO')
        pending = self.execute(direct_document_plan('Seguro rcpm', previous=pending))
        self.assertEqual(pending['document_state'], 'awaiting_confirmation')
        self.assertEqual(pending['resolved_fields'], REFERENCE)
        self.assertEqual(self.client.created, [])
        repeated = self.execute(direct_document_plan('8/:9', previous=pending))
        self.assertEqual(repeated['document_state'], 'awaiting_confirmation')
        confirmation = direct_document_plan('Isso', previous=repeated)
        completed = self.execute(confirmation)
        self.assertEqual(completed['document_state'], 'completed')
        self.assertEqual(completed['document_id'], 380)
        self.assertEqual(self.client.created, [380])
        self.assertEqual(self.client.get_item_fields(380, ['STATUS'], 'DOCUMENTOS')['STATUS'], 'SUBMETIDO')
        self.assertEqual(self.client.files[380][0]['filename'], 'RCPM RAYNER.pdf')
        retry = self.execute(confirmation)
        self.assertEqual(retry['document_id'], 380)
        self.assertEqual(self.client.created, [380])
        self.assertEqual(len(self.client.files[380]), 1)

    def test_confirmation_after_invalid_reply_and_quote_uses_normal_route(self):
        config = self.root / 'config.json'
        config.write_text('{"sender_ids":["private"]}')
        bridge = SimpleNamespace(engine=SimpleNamespace(_event_allowed=lambda _: True, sharepoint=self.client,
                                 media_repository=SimpleNamespace(directory=self.root)), lock=threading.Lock())
        classify = lambda event, cfg: cached_answer(event, cfg, journal=self.journal, media_root=self.root,
                                                     database_client=self.client, database_lock=bridge.lock)
        sent = []
        with patch('whatsapp_mcp.scheduled_inventory', return_value=[]), patch(
                'whatsapp_mcp.explicit_document_context', side_effect=lambda event, quoted=False: explicit_document_context(
                    event, quoted=quoted, journal=self.journal)):
            for index, question in enumerate(['Adicione isso em documentos relacionado a rayner', 'Uma nova linha',
                                               'Seguro rcpm', '8/:9', 'Isso'], 1):
                event = {'sender': 'private', 'conversation_id': 'c', 'message_id': str(index),
                         'kind': 'text', 'text': question}
                payload = {'channelId': 'whatsmeow-whatsapp'}
                if question == 'Isso':
                    payload['replyId'] = 'quoted-proposal'
                    event['reply_id'] = 'quoted-proposal'
                result = route_whatsapp(bridge, payload, lambda _: [event], config_path=config, reply=classify,
                    catalog_control=lambda _: self.fail('unexpected catalog control'),
                    control_for=lambda _: self.fail('unexpected confirmation control'),
                    continue_launch=lambda *_: self.fail('unexpected native form'),
                    document_creation=lambda b, e, a: document_creation_response(b, e, a, journal=self.journal))
                sent.append(result['messages'])
        self.assertTrue(any(msg['type'] == 'image' for msg in sent[2]))
        self.assertIn('Responda SIM ou NÃO', sent[3][-1]['text'])
        self.assertIn('ID 380', sent[4][-1]['text'])
        self.assertEqual(self.client.created, [380])


if __name__ == '__main__':
    unittest.main()

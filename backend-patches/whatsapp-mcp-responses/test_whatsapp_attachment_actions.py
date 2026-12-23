import copy
import hashlib
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

from whatsapp_attachment_actions import (action_plan, copy_verified, direct_attachment_plan, execute_attachment_action)
from whatsapp_database import CACHE, SCHEMAS
from whatsapp_mcp import (attachment_action_response, ensure_attachment_table, ensure_reply_table, encode_reply,
                          decode_reply, route_whatsapp)


GUID = '00000000-0000-0000-0000-000000000094'
QUESTION = 'Adicione o contrato de Israel no ID 214 de documentos'


def file(name, content):
    return {'filename': name, 'content': content, 'size': len(content), 'mime_type': 'application/pdf'}


class FakeClient:
    site_url = 'https://test.example/attachment-actions'

    def __init__(self):
        self.records = [
            {'Id': 214, 'TIPODOCUMENTO': 'CONTRATO ASSINADO', 'PESSOARELACIONADA': 'ISRAEL', 'Attachments': True},
            {'Id': 298, 'TIPODOCUMENTO': 'CONTRATO PRESTAÇÃO DE SERVIÇO', 'PESSOARELACIONADA': 'ISRAEL', 'Attachments': True},
        ]
        self.files = {214: [file('anexo-anterior.pdf', b'original anterior')], 298: [file('contrato.pdf', b'contrato original')]}
        self.uploads = []
        self.interrupted = False

    @staticmethod
    def _values(payload):
        return payload['value']

    def _request(self, method, endpoint, params=None):
        if endpoint == 'web/lists':
            return {'value': [{'Id': GUID, 'Title': 'DOCUMENTOS', 'Hidden': False, 'BaseType': 0, 'BaseTemplate': 100,
                               'ItemCount': len(self.records), 'EnableAttachments': True}]}
        if endpoint.endswith("')"):
            return {'Id': GUID, 'Title': 'DOCUMENTOS'}
        if endpoint.endswith('/fields'):
            return {'value': [{'Title': label, 'InternalName': label, 'TypeAsString': 'Text', 'Hidden': False}
                              for label in ('TIPODOCUMENTO', 'PESSOARELACIONADA')]}
        if '/items(' in endpoint:
            identifier = int(endpoint.rsplit('(', 1)[1][:-1])
            return copy.deepcopy(next(row for row in self.records if row['Id'] == identifier))
        after = int(params['$filter'].split()[-1])
        return {'value': [copy.deepcopy(row) for row in self.records if row['Id'] > after]}

    def get_attachment_names(self, identifier, base):
        return {value['filename'] for value in self.files.get(identifier, [])}

    def get_item_attachments(self, identifier, base):
        return copy.deepcopy(self.files.get(identifier, []))

    def ensure_attachment(self, identifier, filename, content, mime_type, target_list):
        self.uploads.append((identifier, filename))
        self.files.setdefault(identifier, []).append(file(filename, content))
        if self.interrupted:
            raise RuntimeError('Connection interrupted after acceptance')


class AttachmentActionTests(unittest.TestCase):
    def setUp(self):
        CACHE.clear()
        SCHEMAS.clear()
        self.client = FakeClient()
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        ensure_attachment_table(self.db)
        self.event = {'sender': 'private', 'conversation_id': 'private', 'message_id': '1',
                      'kind': 'text', 'text': QUESTION}

    def test_direct_order_preserves_existing_files_and_is_idempotent(self):
        plan = direct_attachment_plan(QUESTION)
        self.assertEqual((plan['target_base'], plan['target_id'], plan['source_query']),
                         ('documentos', 214, 'contrato de Israel'))
        result = execute_attachment_action(self.client, plan, self.db, 'private', None)
        self.assertEqual(result['action_state'], 'completed')
        self.assertEqual(self.client.uploads, [(214, 'contrato.pdf')])
        self.assertEqual([value['content'] for value in self.client.files[214]], [b'original anterior', b'contrato original'])
        repeat = execute_attachment_action(self.client, plan, self.db, 'private', None)
        self.assertTrue(repeat['attachment_receipts'][0]['already'])
        status = direct_attachment_plan('Fez?', last_action=result)
        self.assertTrue(status['status_only'])
        self.assertIn('Conferi novamente', execute_attachment_action(self.client, status, self.db, 'private', None)['rendered'])
        self.assertEqual(len(self.client.uploads), 1)

    def test_same_filename_with_distinct_content_is_preserved(self):
        self.client.files[214].append(file('contrato.pdf', b'contrato diferente'))
        receipts = copy_verified(self.client, {'name': 'DOCUMENTOS'}, 214, self.client.files[298])
        self.assertNotEqual(receipts[0]['filename'], 'contrato.pdf')
        self.assertEqual(len(self.client.files[214]), 3)
        self.assertEqual(self.client.files[214][1]['content'], b'contrato diferente')

    def test_explicit_status_question_is_read_only(self):
        plan = direct_attachment_plan('Você já adicionou o contrato de Israel no ID 214 de documentos?')
        self.assertTrue(plan['status_only'])
        result = execute_attachment_action(self.client, plan, self.db, 'private', None)
        self.assertIn('Não encontrei', result['rendered'])
        self.assertEqual(self.client.uploads, [])
        follow = direct_attachment_plan('Fez?', last_action=result)
        self.assertTrue(follow['status_only'])
        self.assertEqual(execute_attachment_action(self.client, follow, self.db, 'private', None)['action_state'], 'failed')
        self.assertEqual(self.client.uploads, [])

    def test_information_questions_and_negative_orders_are_not_mutations(self):
        self.assertIsNone(direct_attachment_plan('Como adicionar o contrato de Israel no ID 214 de documentos?'))
        self.assertIsNone(direct_attachment_plan('Você consegue adicionar o contrato de Israel no ID 214 de documentos?'))
        self.assertIsNone(direct_attachment_plan('Não adicione o contrato de Israel no ID 214 de documentos'))

    def test_uncertain_upload_readback_confirms_original_content(self):
        self.client.interrupted = True
        result = execute_attachment_action(self.client, direct_attachment_plan(QUESTION), self.db, 'private', None)
        self.assertEqual(result['action_state'], 'completed')
        self.assertEqual(result['attachment_receipts'][0]['sha256'], hashlib.sha256(b'contrato original').hexdigest())

    def test_ambiguous_source_requires_choice_then_executes(self):
        self.client.records.append({'Id': 299, 'TIPODOCUMENTO': 'CONTRATO', 'PESSOARELACIONADA': 'ISRAEL', 'Attachments': True})
        self.client.files[299] = [file('outro-contrato.pdf', b'outro')]
        result = execute_attachment_action(self.client, direct_attachment_plan(QUESTION), self.db, 'private', None)
        self.assertEqual(result['action_state'], 'awaiting_source')
        self.assertEqual(self.client.uploads, [])
        chosen = direct_attachment_plan('2', last_action=result)
        result = execute_attachment_action(self.client, chosen, self.db, 'private', None)
        self.assertEqual(result['action_state'], 'completed')
        self.assertEqual(self.client.uploads, [(214, 'outro-contrato.pdf')])

    def test_received_file_and_legacy_order_followup(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            payload = b'pdf recebido'
            (root / 'original.bin').write_bytes(payload)
            receipt = {'original_name': 'nota.pdf', 'object_name': 'original.bin', 'size': len(payload),
                       'sha256': hashlib.sha256(payload).hexdigest(), 'mime_type': 'application/pdf'}
            self.db.execute('INSERT INTO received_attachments(sender,event_id,attachments) VALUES(?,?,?)',
                            ('private', 'rx', json.dumps([receipt])))
            plan = direct_attachment_plan('Adicione no ID 214 de documentos')
            self.assertEqual(plan['source_origin'], 'received')
            result = execute_attachment_action(self.client, plan, self.db, 'private', root)
            self.assertEqual(result['action_state'], 'completed')
            self.assertEqual(self.client.files[214][-1]['content'], payload)
        previous = direct_attachment_plan('Manter e adicionar', [{'role': 'user', 'content': QUESTION},
                                                                    {'role': 'assistant', 'content': 'Confirma?'}])
        self.assertEqual(previous['target_id'], 214)

    def test_private_route_commits_and_persists_verified_receipt(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            config = root / 'config.json'
            journal = root / 'replies.sqlite'
            config.write_text('{"sender_ids":["private"]}')
            plan = direct_attachment_plan(QUESTION)
            with sqlite3.connect(journal) as db:
                ensure_reply_table(db)
                db.execute('INSERT INTO replies VALUES (?,?,?,?,?)', ('private', '1', QUESTION, encode_reply(plan), 1))
            bridge = SimpleNamespace(engine=SimpleNamespace(_event_allowed=lambda _: True, sharepoint=self.client),
                                     lock=threading.Lock())
            result = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [self.event],
                                    config_path=config, reply=lambda *_: plan,
                                    continue_launch=lambda *_: self.fail('entered native form'),
                                    control_for=lambda *_: self.fail('asked redundant confirmation'),
                                    catalog_control=lambda *_: self.fail('asked redundant confirmation'),
                                    attachment_action=lambda b, e, a: attachment_action_response(b, e, a, journal=journal))
            self.assertIn('Adicionei 1 anexo', result['messages'][0]['text'])
            with sqlite3.connect(journal) as db:
                saved = decode_reply(db.execute('SELECT answer FROM replies').fetchone()[0])
            self.assertEqual(saved['action_state'], 'completed')


if __name__ == '__main__':
    unittest.main()

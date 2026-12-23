import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from whatsapp_database import (CACHE, SCHEMAS, direct_database_plan, catalog, catalog_text,
                                database_messages, plan_from_fields)
from whatsapp_mcp import direct_plan, route_whatsapp, database_lookup_response, encode_reply, decode_reply

DOC_GUID = '00000000-0000-0000-0000-000000000001'
OTHER_GUID = '00000000-0000-0000-0000-000000000002'


class FakeClient:
    site_url = 'https://local.example/site'
    def __init__(self):
        self.calls = []
        self.documents = [
            {'Id': 1, 'TIPODOCUMENTO': 'CONTRATO ASSINADO', 'PESSOARELACIONADA': 'EMPRESA ALFA', 'STATUS': 'PENDENTE', 'Attachments': False},
            {'Id': 2, 'TIPODOCUMENTO': 'ESTIMATIVA', 'PESSOARELACIONADA': 'EMPRESA ALFA', 'STATUS': 'SUBMETIDO', 'Attachments': True},
            {'Id': 3, 'TIPODOCUMENTO': 'CONTRATO PRESTAÇÃO DE SERVIÇO', 'PESSOARELACIONADA': 'EMPRESA ALFA', 'STATUS': 'SUBMETIDO', 'Attachments': True},
            {'Id': 4, 'TIPODOCUMENTO': 'CONTRATO', 'PESSOARELACIONADA': 'OUTRO', 'STATUS': 'SUBMETIDO', 'Attachments': True},
        ]
        self.other = [{'Id': 10, 'Title': 'A', 'VALOR': '10,50', 'STATUS': 'ATIVO', 'Attachments': False},
                      {'Id': 11, 'Title': 'B', 'VALOR': '20', 'STATUS': 'ATIVO', 'Attachments': False}]
    @staticmethod
    def _values(payload):
        return payload['value']
    def _request(self, method, endpoint, **kwargs):
        assert method == 'GET'
        self.calls.append(endpoint)
        if endpoint == 'web/lists':
            return {'value': [
                {'Id': DOC_GUID, 'Title': 'DOCUMENTOS', 'Hidden': False, 'BaseType': 0, 'BaseTemplate': 100, 'ItemCount': 4},
                {'Id': OTHER_GUID, 'Title': 'BASE EXEMPLO', 'Hidden': False, 'BaseType': 0, 'BaseTemplate': 100, 'ItemCount': 2}]}
        document = DOC_GUID in endpoint
        if endpoint.endswith('/fields'):
            names = ('TIPODOCUMENTO', 'PESSOARELACIONADA', 'STATUS') if document else ('Title', 'VALOR', 'STATUS')
            return {'value': [{'Title': name, 'InternalName': name, 'TypeAsString': 'Text', 'Hidden': False} for name in names]}
        if '/items(' in endpoint:
            identifier = int(endpoint.rsplit('(', 1)[1][:-1])
            return next(row for row in (self.documents if document else self.other) if row['Id'] == identifier)
        after = int(kwargs['params']['$filter'].split()[-1])
        return {'value': [row for row in (self.documents if document else self.other) if row['Id'] > after]}
    def get_item_attachments(self, identifier, base):
        self.calls.append(('attachment', identifier, base))
        return [{'filename': 'contrato.pdf', 'size': 5, 'content': b'%PDF-', 'mime_type': 'application/pdf'}]


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        CACHE.clear()
        SCHEMAS.clear()
        self.client = FakeClient()
        self.event = {'sender': 'private', 'message_id': '1'}

    def test_discovery_and_dynamic_query_of_unknown_database(self):
        self.assertIn('BASE EXEMPLO', catalog_text(self.client))
        plan = plan_from_fields([{'field': 'BASE', 'value': 'BASE EXEMPLO'}, {'field': 'OPERACAO', 'value': 'somar'},
                                 {'field': 'CAMPO_VALOR', 'value': 'VALOR'}, {'field': 'FILTRO_EQ:STATUS', 'value': 'ATIVO'}])
        text = database_messages(self.client, plan, self.event)[0]['text']
        self.assertIn('30,50', text)
        self.assertIn('2 registro(s)', text)
        self.assertEqual(decode_reply(encode_reply(plan)), plan)

    def test_contract_search_selects_only_the_matching_attachment(self):
        plan = direct_database_plan('Envie o contrato Alfa')
        self.assertEqual(plan['database'], 'DOCUMENTOS')
        self.assertEqual(plan['query'], 'Alfa')
        with tempfile.TemporaryDirectory() as tmp:
            messages = database_messages(self.client, plan, self.event, root=Path(tmp))
            self.assertEqual(len(messages), 2)
            self.assertIn('ID 3', messages[0]['text'])
            self.assertNotIn('ID 2', messages[0]['text'])
            self.assertEqual(messages[1]['type'], 'document')
            self.assertEqual(Path(messages[1]['path']).read_bytes(), b'%PDF-')
        self.assertEqual([call for call in self.client.calls if isinstance(call, tuple)], [('attachment', 3, 'DOCUMENTOS')])

    def test_database_clarification_reuses_prior_request(self):
        history = [{'role': 'user', 'content': 'Envie o contrato Alfa'}]
        plan = direct_database_plan('Base de dados documentos', history)
        self.assertEqual(plan['database'], 'documentos')
        self.assertEqual(plan['query'], 'Alfa')
        self.assertEqual(plan['operation'], 'anexos')
        self.assertIsNone(direct_plan('O que é uma base de dados?', [], []))

    def test_private_route_returns_database_file(self):
        plan = direct_database_plan('Envie o contrato Alfa')
        bridge = SimpleNamespace(engine=SimpleNamespace(_event_allowed=lambda _: True, sharepoint=self.client),
                                 lock=__import__('threading').Lock())
        event = {**self.event, 'conversation_id': 'c', 'kind': 'text', 'text': 'Envie o contrato Alfa'}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            config = root / 'config.json'
            config.write_text('{"sender_ids":["private"]}')
            result = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [event],
                      config_path=config, reply=lambda *_: plan, catalog_control=lambda _: None,
                      control_for=lambda _: None, continue_launch=lambda *_: self.fail('Private query entered a write flow'),
                      database_lookup=lambda b, e, a: database_lookup_response(
                          b, e, a, journal=root/'journal.sqlite',
                          lookup=lambda c, p, ev: database_messages(c, p, ev, root=root)))
            self.assertEqual(result['messages'][1]['type'], 'document')
            self.assertEqual(result['messages'][1]['sender'], 'private')


if __name__ == '__main__':
    unittest.main()

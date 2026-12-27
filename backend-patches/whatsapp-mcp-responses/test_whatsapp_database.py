import tempfile
import io
import unittest
import sqlite3
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from whatsapp_database import (CACHE, SCHEMAS, direct_database_plan, catalog, catalog_text,
                                database_messages, plan_from_fields, rows, explicit_sum_reply, confirm_aggregate_scope,
                                candidate_messages, schema)
from whatsapp_mcp import direct_plan, route_whatsapp, database_lookup_response, encode_reply, decode_reply
from whatsapp_database_index import initialize, replace_base, search_index
from whatsapp_tables import formatted_messages, table_sections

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
        if endpoint.endswith("')"):
            return {'ItemCount': len(self.documents if document else self.other),
                    'LastItemModifiedDate': '2026-12-22T22:00:00Z', 'LastItemDeletedDate': None}
        if endpoint.endswith('/fields'):
            names = ('TIPODOCUMENTO', 'PESSOARELACIONADA', 'STATUS') if document else tuple(name for name in self.other[0] if name not in {'Id', 'Attachments'})
            return {'value': [{'Title': name, 'InternalName': name, 'TypeAsString': 'DateTime' if name == 'DATA' else 'Text', 'Hidden': False} for name in names]}
        if '/items(' in endpoint:
            identifier = int(endpoint.rsplit('(', 1)[1][:-1])
            return next(row for row in (self.documents if document else self.other) if row['Id'] == identifier)
        after = int(kwargs['params']['$filter'].split()[-1])
        return {'value': [row for row in (self.documents if document else self.other) if row['Id'] > after]}
    def get_item_attachments(self, identifier, base):
        self.calls.append(('attachment', identifier, base))
        return [{'filename': name, 'size': 5, 'content': b'%PDF-', 'mime_type': 'application/pdf'}
                for name in sorted(self.get_attachment_names(identifier, base))]

    def get_attachment_names(self, identifier, base):
        return {'estimativa.pdf'} if identifier == 2 else {'contrato.pdf'}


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

    def test_report_followup_reuses_verified_scope(self):
        prior = plan_from_fields([{'field': 'BASE', 'value': 'LANCAMENTOS'}, {'field': 'OPERACAO', 'value': 'somar'},
                                  {'field': 'CAMPO_VALOR', 'value': 'TOTAL LANCAMENTO'},
                                  {'field': 'FILTRO:FORNECEDOR', 'value': 'ML COMERCIO CIMENTO'},
                                  {'field': 'FILTRO_EQ:FILIAL', 'value': '004 - EDIFÍCIO XAVANTE'}])
        plan = direct_plan('Liste as compras em uma foto', [], [], last_database=prior)
        self.assertEqual(plan['filters'], prior['filters'])
        self.assertTrue(plan['include_records'])
        history = [{'role': 'user', 'content': 'Quanto já comprei de ml cimentos'},
                   {'role': 'assistant', 'content': 'Compras da ML COMERCIO CIMENTO.'}]
        plan = direct_plan('Liste as compras em uma foto', history, [])
        self.assertEqual(plan['filters'], [{'field': 'FORNECEDOR', 'operator': 'supplier_words', 'value': 'ml cimentos'}])
        self.assertTrue(plan['include_records'])
        history.extend([{'role': 'user', 'content': 'Liste as compras em uma foto'},
                        {'role': 'assistant', 'content': 'Não consigo gerar uma foto.'}])
        plan = direct_plan('Consegue colocar isso em um PDF?', history, [])
        self.assertEqual(plan['filters'], [{'field': 'FORNECEDOR', 'operator': 'supplier_words', 'value': 'ml cimentos'}])
        self.assertTrue(plan['include_records'])
        plan = direct_plan('Consegue colocar isso em um PDF?', history, [], last_database={**prior, 'include_records': True})
        self.assertEqual(plan['filters'], prior['filters'])
        self.assertTrue(plan['include_records'])


    def test_documents_are_presented_in_semantic_columns_and_keep_selection(self):
        self.client.documents[0]['TIPODOCUMENTO'] = None
        plan = plan_from_fields([{'field': 'BASE', 'value': 'DOCUMENTOS'}, {'field': 'BUSCA', 'value': 'Alfa'}])
        event = {**self.event, 'text': 'O que você tem de Alfa em documentos'}
        result = database_messages(self.client, plan, event)
        text = '\n'.join(message['text'] for message in result)
        table = next(value for kind, value in table_sections(text) if kind == 'table')
        columns, rows = table
        self.assertIn('Tipo de documento', columns)
        self.assertIn('Pessoa relacionada', columns)
        self.assertIn('Anexo', columns)
        self.assertEqual([row[columns.index('ID')] for row in rows], ['1', '2', '3'])
        self.assertEqual(rows[0][columns.index('Tipo de documento')], 'Sem informação')
        self.assertEqual(rows[0][columns.index('Anexo')], 'Não')
        self.assertEqual(rows[1][columns.index('Anexo')], 'Sim')
        followup = direct_database_plan('Envie o segundo', last_database={**plan, 'lookup_candidates': result[0]['_lookup_candidates']})
        self.assertEqual((followup['database'], followup['record_id']), ('DOCUMENTOS', 2))
        with tempfile.TemporaryDirectory() as tmp:
            rendered = formatted_messages(result, event, root=Path(tmp))
            self.assertIn('Encontrei 3', rendered[0]['text'])
            self.assertTrue(any(message['type'] == 'image' and Path(message['path']).is_file() for message in rendered))

    def test_user_named_database_is_not_replaced_by_launch_search(self):
        plan = direct_plan('O que você tem de rayner em documentos', [], [])
        self.assertEqual(plan['database'].upper(), 'DOCUMENTOS')
        self.assertEqual(plan['query'], 'rayner')
        self.assertEqual(plan['operation'], 'buscar')
        dynamic = direct_database_plan('O que existe de alfa em Base Exemplo', database_names=['BASE EXEMPLO'])
        self.assertEqual(dynamic['database'], 'BASE EXEMPLO')
        self.assertIsNone(direct_database_plan('O que você tem de ideias em mente'))

    def test_explicit_text_preference_keeps_document_list(self):
        plan = plan_from_fields([{'field': 'BASE', 'value': 'DOCUMENTOS'}, {'field': 'BUSCA', 'value': 'Alfa'}])
        result = database_messages(self.client, plan, {**self.event, 'text': 'Liste em texto simples'})
        self.assertIn('ID 1', result[0]['text'])
        self.assertNotIn('| ---', result[0]['text'])
        self.assertEqual(len(result[0]['_lookup_candidates']), 3)

    def test_complete_table_preserves_all_matching_records_beyond_preview(self):
        self.client.other = [{'Id': identifier, 'FORNECEDOR': 'EMPRESA ALFA', 'VALOR': '10,50'}
                             for identifier in range(1, 38)]
        self.client.other.append({'Id': 38, 'FORNECEDOR': 'OUTRO', 'VALOR': '123,45'})
        plan = plan_from_fields([{'field': 'BASE', 'value': 'BASE EXEMPLO'},
                                 {'field': 'FILTRO_EQ:FORNECEDOR', 'value': 'EMPRESA ALFA'},
                                 {'field': 'LIMITE', 'value': 5}])
        event = {**self.event, 'text': 'Monte uma tabela com todos os pagamentos para Alfa'}
        messages = database_messages(self.client, plan, {**event, 'report_all_records': True})
        text = '\n'.join(message['text'] for message in messages)
        columns, records = next(value for kind, value in table_sections(text) if kind == 'table')
        self.assertEqual([record[columns.index('ID')] for record in records], list(map(str, range(1, 38))))
        self.assertNotIn('Exibindo', text)
        preview = '\n'.join(message['text'] for message in database_messages(self.client, plan, event))
        self.assertIn('Exibindo 5 de 37 registros', preview)

    def test_cross_database_candidates_keep_base_and_id_in_table(self):
        items = catalog(self.client)
        docs = next(item for item in items if item['name'] == 'DOCUMENTOS')
        other = next(item for item in items if item['name'] == 'BASE EXEMPLO')
        result = candidate_messages([(docs, self.client.documents[1], schema(self.client, docs), ['contrato.pdf']),
                                     (other, self.client.other[0], schema(self.client, other), []),
                                     (docs, self.client.documents[2], schema(self.client, docs), ['estimativa.pdf'])],
                                    {'bases': 2, 'indexed_bases': 2, 'errors': 0}, True, operation='buscar',
                                    event={**self.event, 'text': 'Busque documentos'})
        table = next(value for kind, value in table_sections(result[0]['text']) if kind == 'table')
        self.assertEqual(table[0], ['Opção', 'Base', 'ID', 'Dados do registro', 'Arquivos'])
        self.assertEqual(table[1][1][:3], ['2', 'BASE EXEMPLO', '10'])
        self.assertEqual(result[0]['_lookup_candidates'][1], {'database': 'BASE EXEMPLO', 'id': 10})

    def test_grouped_quantities_include_all_units_and_reconcile_total(self):
        self.client.other = [
            {'Id': 1, 'PRODUTO': 'AÇO 10 MM', 'FORNECEDOR': 'ARCELOR MITTAL', 'QUANTIDADE': '3236,40', 'UN': None},
            {'Id': 2, 'PRODUTO': 'AÇO 10 MM', 'FORNECEDOR': 'ARCELOR MITTAL', 'QUANTIDADE': '2529,60', 'UN': 'KG'},
            {'Id': 3, 'PRODUTO': 'AÇO 12,5 MM', 'FORNECEDOR': 'ARCELOR MITTAL', 'QUANTIDADE': 2340, 'UN': 'KG'},
            {'Id': 4, 'PRODUTO': 'AÇO 12,5 MM', 'FORNECEDOR': 'ARCELOR MITTAL', 'QUANTIDADE': 585, 'UN': 'UN'},
        ]
        plan = plan_from_fields([{'field': 'BASE', 'value': 'BASE EXEMPLO'}, {'field': 'OPERACAO', 'value': 'somar'},
                                 {'field': 'CAMPO_VALOR', 'value': 'QUANTIDADE'}, {'field': 'AGRUPAR_POR', 'value': 'PRODUTO'},
                                 {'field': 'FILTRO_EQ:FORNECEDOR', 'value': 'ARCELOR MITTAL'}])
        text = database_messages(self.client, plan, self.event)[0]['text']
        self.assertIn('5.766,00', text)
        self.assertIn('2.925,00', text)
        self.assertIn('8.691,00', text)
        self.assertIn('unidades diferentes ou ausentes', text)
        self.assertLess(text.index('Atenção'), text.index('5.766,00'))
        followup = direct_database_plan('Kg total', last_database=plan)
        self.assertEqual(followup['group_fields'], [])
        total = database_messages(self.client, followup, self.event)[0]['text']
        self.assertIn('8.691,00', total)
        self.assertIn('4.869,60', total)
        assume = direct_database_plan('Considere que é tudo kg', last_database=followup)
        self.assertEqual(assume['assume_missing_unit'], 'kg')
        self.assertIn('por sua orientação', database_messages(self.client, assume, self.event)[0]['text'])

    def test_missing_value_is_reported_before_partial_total(self):
        self.client.other[0]['VALOR'] = None
        plan = plan_from_fields([{'field': 'BASE', 'value': 'BASE EXEMPLO'}, {'field': 'OPERACAO', 'value': 'somar'},
                                 {'field': 'CAMPO_VALOR', 'value': 'VALOR'}])
        text = database_messages(self.client, plan, self.event)[0]['text']
        self.assertIn('cálculo parcial', text)
        self.assertIn('valor numérico ausente', text)
        self.assertIn('20,00', text)

    def test_explicit_sum_ignores_unit_differences_but_discloses_them(self):
        response = explicit_sum_reply('Some 10 kg + 2 un + 3,50')
        self.assertIn('15,50', response)
        self.assertIn('unidades diferentes ou ausentes', response)
        self.assertEqual(explicit_sum_reply('Some R$ 1.000,00 e R$ 50,50'), '*Soma: R$ 1.050,50*')
        self.assertIsNone(explicit_sum_reply('Some as compras de cimento'))

    def test_supplier_switch_preserves_period_without_carrying_old_product(self):
        prior = plan_from_fields([{'field': 'BASE', 'value': 'LANCAMENTOS'}, {'field': 'OPERACAO', 'value': 'contar'},
                                  {'field': 'FILTRO:PRODUTO', 'value': 'cimento'},
                                  {'field': 'FILTRO_GTE:DATA', 'value': '2026-09-22'},
                                  {'field': 'FILTRO_LTE:DATA', 'value': '2026-12-22'}])
        question = 'Quanto foi comprado da Arcelor nesse mesmo período'
        expected = [{'field': 'DATA', 'operator': 'gte', 'value': '2026-09-22'},
                    {'field': 'DATA', 'operator': 'lte', 'value': '2026-12-22'},
                    {'field': 'FORNECEDOR', 'operator': 'contains', 'value': 'arcelor'}]
        direct = direct_database_plan(question, last_database=prior)
        self.assertEqual(direct['amount_field'], 'TOTAL LANCAMENTO')
        self.assertCountEqual(direct['filters'], expected)
        omitted_scope = {**plan_from_fields([]), 'database': 'LANCAMENTOS', 'operation': 'somar',
                         'amount_field': 'TOTAL LANCAMENTO'}
        repaired = confirm_aggregate_scope(omitted_scope, question, prior)
        self.assertCountEqual(repaired['filters'], expected)

    def test_scope_guard_rejects_unfiltered_explicit_period_from_unknown_base(self):
        plan = {**plan_from_fields([]), 'database': 'BASE EXEMPLO', 'operation': 'somar', 'amount_field': 'VALOR'}
        with self.assertRaisesRegex(ValueError, 'filtros da consulta'):
            confirm_aggregate_scope(plan, 'Some os valores dos últimos 3 meses')

    def test_incomplete_source_refuses_to_confirm_total(self):
        plan = plan_from_fields([{'field': 'BASE', 'value': 'BASE EXEMPLO'}, {'field': 'OPERACAO', 'value': 'somar'},
                                 {'field': 'CAMPO_VALOR', 'value': 'VALOR'}])
        with patch('whatsapp_database.source_snapshot', return_value=(99, 'changed', None)):
            with self.assertRaisesRegex(ValueError, 'leitura ficou incompleta'):
                database_messages(self.client, plan, self.event)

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

    def test_rcpm_contract_query_sends_all_three_related_records(self):
        self.client.documents = [
            {'Id': identifier, 'TIPODOCUMENTO': 'SEGURO RCPM', 'PESSOARELACIONADA': 'RAYNER CORREIA DE CASTRO',
             'STATUS': 'SUBMETIDO', 'Attachments': True, 'AttachmentFiles': [{'FileName': f'seguro-{identifier}.pdf'}]}
            for identifier in (190, 376, 380)]
        self.client.get_attachment_names = lambda identifier, base: {f'seguro-{identifier}.pdf', 'adicional.pdf'} if identifier == 380 else {f'seguro-{identifier}.pdf'}
        plan = direct_database_plan('Me envie o contrato rcpm rayner')
        self.assertEqual(plan['filters'], [])
        self.assertEqual(plan['preferred_document_type'], 'CONTRATO')
        with tempfile.TemporaryDirectory() as tmp:
            messages = database_messages(self.client, plan, self.event, root=Path(tmp))
            files = [message for message in messages if message['type'] == 'document']
            self.assertEqual(len(files), 4)
            self.assertEqual({candidate['id'] for candidate in messages[0]['_lookup_candidates']}, {190, 376, 380})
            self.assertTrue(all(Path(message['path']).read_bytes() == b'%PDF-' for message in files))
            self.assertFalse(any('Responda com o número' in message.get('text', '') for message in messages))
            self.client.documents.append({**self.client.documents[0], 'Id': 381})
            self.client.calls.clear()
            messages = database_messages(self.client, plan, self.event, root=Path(tmp))
            self.assertEqual(len(messages[0]['_lookup_candidates']), 4)
            self.assertFalse(any(message['type'] == 'document' for message in messages))
            self.assertFalse(any(isinstance(call, tuple) for call in self.client.calls))
        refined = direct_database_plan('Rcpm rayner', history=[{'role': 'user', 'content': 'Me envie o contrato rcpm rayner'}], last_database=plan)
        self.assertEqual((refined['operation'], refined['query']), ('anexos', 'Rcpm rayner'))

    def test_attachment_search_reads_pdf_title_and_content_when_metadata_is_incomplete(self):
        from reportlab.pdfgen.canvas import Canvas
        buffer = io.BytesIO()
        pdf = Canvas(buffer)
        pdf.setTitle('Apólice de seguro RCPM')
        pdf.drawString(60, 730, 'Seguro para o contrato de Rayner')
        pdf.save()
        data = buffer.getvalue()
        self.client.documents = [
            {'Id': 20, 'TIPODOCUMENTO': 'OUTROS', 'PESSOARELACIONADA': 'RAYNER', 'STATUS': 'SUBMETIDO',
             'Attachments': True, 'AttachmentFiles': [{'FileName': 'digitalizado.pdf'}]},
            {'Id': 21, 'TIPODOCUMENTO': 'RECIBO', 'PESSOARELACIONADA': 'EMPRESA ALFA', 'STATUS': 'SUBMETIDO',
             'Attachments': True, 'AttachmentFiles': [{'FileName': 'recibo.pdf'}]}]
        self.client.get_item_attachments = lambda identifier, base: [{'filename': 'digitalizado.pdf', 'content': data,
            'size': len(data), 'mime_type': 'application/pdf'}] if identifier == 20 else []
        plan = direct_database_plan('Me envie o contrato rcpm rayner')
        with tempfile.TemporaryDirectory() as tmp:
            messages = database_messages(self.client, plan, self.event, root=Path(tmp))
            self.assertIn('Referências no conteúdo: rcpm', messages[0]['text'])
            self.assertEqual(messages[0]['_resolved_record']['id'], 20)
            self.assertEqual(Path(messages[1]['path']).read_bytes(), data)

    def test_cross_base_search_inspects_partial_index_hit_and_delivers_multiple(self):
        self.client.documents = [
            {'Id': identifier, 'TIPODOCUMENTO': 'OUTROS', 'PESSOARELACIONADA': 'RAYNER', 'STATUS': 'SUBMETIDO',
             'Attachments': True, 'AttachmentFiles': [{'FileName': 'digitalizado.pdf'}]} for identifier in (20, 21)]
        self.client.get_attachment_names = lambda *_: {'digitalizado.pdf'}
        self.client.get_item_attachments = lambda *_: [{'filename': 'digitalizado.pdf', 'content': b'%PDF-', 'size': 5, 'mime_type': 'application/pdf'}]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / 'index.sqlite'
            with sqlite3.connect(path) as db:
                initialize(db)
                db.execute("INSERT INTO meta VALUES('site',?)", (self.client.site_url,))
                for item in catalog(self.client):
                    db.execute('INSERT INTO bases(base_id,title,library,expected_count) VALUES(?,?,?,?)',
                               (item['id'], item['name'], 0, item['count']))
                    records = [(DOC_GUID, i, 'Rayner', 'rayner outros', 'digitalizado pdf', None, 1) for i in (20, 21)] if item['id'] == DOC_GUID else []
                    replace_base(db, item, records)
            with patch('whatsapp_database.search_index', side_effect=lambda *args, **kwargs: search_index(*args, path=path, **kwargs)), \
                    patch('whatsapp_database.attachment_content_text', return_value='Apólice RCPM'):
                result = database_messages(self.client, direct_database_plan('Envie o anexo RCPM Rayner'), self.event, root=root)
            self.assertEqual({candidate['id'] for candidate in result[0]['_lookup_candidates']}, {20, 21})
            self.assertEqual(len([message for message in result if message['type'] == 'document']), 2)

    def test_attachment_search_uses_file_name_even_when_record_title_is_generic(self):
        self.client.documents = [{'Id': 20, 'TIPODOCUMENTO': 'OUTROS', 'PESSOARELACIONADA': 'SEM DADOS',
                                  'STATUS': 'SUBMETIDO', 'Attachments': True,
                                  'AttachmentFiles': [{'FileName': 'RCPM RAYNER.pdf'}]}]
        self.client.get_attachment_names = lambda *_: {'RCPM RAYNER.pdf'}
        plan = direct_database_plan('Procure o anexo RCPM Rayner em documentos')
        self.assertEqual((plan['operation'], plan['database']), ('anexos', 'DOCUMENTOS'))
        with tempfile.TemporaryDirectory() as tmp:
            messages = database_messages(self.client, plan, self.event, root=Path(tmp))
            self.assertEqual(messages[1]['fileName'], 'RCPM RAYNER.pdf')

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

    def test_index_search_fuzzy_attachment_and_live_selection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / 'search.sqlite'
            items = catalog(self.client)
            with sqlite3.connect(path) as db:
                initialize(db)
                db.execute("INSERT INTO meta VALUES('site', ?)", (self.client.site_url,))
                for item in items:
                    db.execute('INSERT INTO bases(base_id,title,library) VALUES(?,?,0)', (item['id'], item['name']))
                    records = [(DOC_GUID, 3, 'Contrato Alfa', 'contrato empresa alfa', 'contrato pdf', None, 1)] if item['id'] == DOC_GUID else [
                        (OTHER_GUID, 10, 'A', 'empresa alfa', '', None, 0)]
                    replace_base(db, item, records)
            hits, exact, coverage = search_index(self.client, 'Alfa', path=path)
            self.assertTrue(exact)
            self.assertEqual(len(hits), 2)
            self.assertEqual(coverage['indexed_bases'], 2)
            hits, exact, _ = search_index(self.client, 'contrto', path=path, require_files=True)
            self.assertFalse(exact)
            self.assertEqual(hits[0]['item_id'], 3)
            with patch('whatsapp_database.search_index', side_effect=lambda *a, **kw: search_index(*a, path=path, **kw)):
                plan = direct_database_plan('Envie o arquivo contrato.pdf')
                messages = database_messages(self.client, plan, self.event, root=root)
            self.assertEqual(messages[1]['type'], 'document')
            selection = messages[0]['_resolved_record']
            followup = direct_database_plan('O que diz esse documento?', last_database={**plan, 'resolved_record': selection})
            self.assertEqual(followup['operation'], 'analisar')
            self.assertEqual(followup['record_id'], 3)

    def test_choice_preserves_base_and_id(self):
        prior = {**plan_from_fields([]), 'lookup_candidates': [
            {'database': 'DOCUMENTOS', 'id': 3}, {'database': 'BASE EXEMPLO', 'id': 10}]}
        answer = direct_database_plan('Envie o segundo', last_database=prior)
        self.assertEqual((answer['database'], answer['record_id'], answer['operation']), ('BASE EXEMPLO', 10, 'anexos'))

    def test_library_id_lookup_recovers_when_custom_projection_fails(self):
        calls = []
        def request(method, endpoint, params=None):
            calls.append(params)
            if 'CustomField' in params['$select']:
                error = RuntimeError('Unsupported field')
                error.response = SimpleNamespace(status_code=400)
                raise error
            return {'Id': 3, 'FileLeafRef': 'logo.png', 'FSObjType': 0}
        client = SimpleNamespace(_request=request)
        columns = {'ID': {'internal': 'Id'}, 'Extra': {'internal': 'CustomField'}}
        item = {'id': DOC_GUID, 'library': True, 'count': 100000}
        result = rows(client, item, columns, {'record_id': 3})
        self.assertEqual(result[0]['FileLeafRef'], 'logo.png')
        self.assertEqual(len(calls), 2)


if __name__ == '__main__':
    unittest.main()

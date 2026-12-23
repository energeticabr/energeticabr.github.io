import base64
import hashlib
import io
import json
import sqlite3
import sys
import threading
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from whatsapp_mcp import (ATTACHMENT_QUESTION, UNAVAILABLE, cached_answer, parse_model_reply,
                          record_attachment_receipt, route_whatsapp, proposal_response,
                          confirmation_command, confirm_proposal, automatic_launch_reply,
                          has_attachment_context, transcribe_upload, answering_attachment_question,
                          catalog_confirmation_command, confirm_catalog_request,
                          find_provisions, provision_lookup_text, provision_lookup_response,
                          direct_task_plan, direct_provision_plan, direct_plan, last_task_selection, encode_reply, task_evidence,
                          model_answer, aggregate_requested)
from whatsapp_catalog_recommendations import CatalogSnapshot


def fixture_snapshot(engine=None, with_history=True):
    class Service:
        def _rows(self, name, labels):
            data = {
                'CADASTROPRODUTO': [
                    {'ID': 1, 'PRODUTO': 'CIMENTO', 'UNIDADE': 'SACO', 'SATUS': 'ATIVO', 'TIPO': 'DESPESA'},
                    {'ID': 2, 'PRODUTO': 'AREIA', 'UNIDADE': 'm³', 'SATUS': 'ATIVO', 'TIPO': 'DESPESA'}],
                'FORNECEDORES': [{'ID': 3, 'CADASTRO': 'Exemplo', 'FILIAL': '004', 'STATUS': 'ATIVO'}],
                'FILIAIS': [{'ID': 4, 'FILIAL': '004', 'STATUS': 'ATIVO'}],
                'LANCAMENTOOBRA': [{'ID': 5, 'ETAPA': 'FUNDAÇÃO', 'FILIAL': '004', 'STATUS': 'INICIADO'}],
                'CADASTROUNIDADEMEDIDA': [{'ID': 6, 'UNIDADE MEDIDA': 'SACO', 'STATUS': 'ATIVO'},
                                          {'ID': 7, 'UNIDADE MEDIDA': 'm³', 'STATUS': 'ATIVO'}],
                'CADASTROCONTA': [{'ID': 8, 'CONTA': 'CAIXA', 'STATUS': 'ATIVO'}],
                'IMOVEL CADASTRADO': [],
                'LANCAMENTOS': [{'ID': 30 + i, 'PRODUTO': product, 'FORNECEDOR': 'Exemplo', 'FILIAL': '004',
                                  'ETAPA': 'FUNDAÇÃO', 'CONTA': 'CAIXA', 'DATA': '2026-12-20',
                                  'UN': unit, 'VALOR UNITÁRIO': price}
                                for i, (product, unit, price) in enumerate([
                                    ('CIMENTO', 'SACO', 10), ('AREIA', 'm³', 4)])],
            }
            return data[name]
    return CatalogSnapshot(Service(), with_history=with_history)


class ModelReplyTests(unittest.TestCase):
    def test_aggregate_cannot_be_answered_by_model_arithmetic(self):
        response = self.response('answer', 'Total de R$ 22,00', {'type': 'mcp_call', 'output': 'uma página'})
        with self.assertRaisesRegex(RuntimeError, 'Unverified aggregate'):
            parse_model_reply(response, require_aggregate=True)
        result = {'status': 'completed', 'output': [{'type': 'message', 'content': [
            {'type': 'output_text', 'text': json.dumps({'kind': 'database_lookup', 'text': 'Calculando', 'fields': [
                {'field': 'BASE', 'value': 'LANCAMENTOS'}, {'field': 'OPERACAO', 'value': 'somar'},
                {'field': 'CAMPO_VALOR', 'value': 'QUANTIDADE'}, {'field': 'AGRUPAR_POR', 'value': 'PRODUTO'}]})}]}]}
        plan = parse_model_reply(result, require_aggregate=True)
        self.assertEqual(plan['group_fields'], ['PRODUTO'])
        history = [{'role': 'user', 'content': 'Quanto comprei da Arcelor nesse período?'}]
        self.assertTrue(aggregate_requested('Quantidade por produto', history))
        self.assertFalse(aggregate_requested('Quantos habitantes tem Paris?', history))

    def test_partial_mcp_result_is_disclosed_before_answer(self):
        result = self.response('answer', 'Foram encontrados 3 registros.',
                               {'type': 'mcp_call', 'name': 'list', 'output': json.dumps({'pagination': {'hasMore': True}})})
        self.assertTrue(parse_model_reply(result).startswith('*Atenção:'))
        failed = self.response('answer', 'Foram encontrados 3 registros.',
                               {'type': 'mcp_call', 'output': json.dumps({'success': False, 'error': 'falha'})})
        with self.assertRaisesRegex(RuntimeError, 'MCP tool call not confirmed'):
            parse_model_reply(failed)

    def test_verified_document_uses_focused_read_only_response(self):
        with tempfile.TemporaryDirectory() as directory:
            key = Path(directory) / 'api'
            key.write_text('test')
            requests = []
            def request(call, timeout):
                requests.append(json.loads(call.data))
                return io.StringIO(json.dumps({'status': 'completed', 'output': [
                    {'type': 'message', 'content': [{'type': 'output_text', 'text': 'Objeto: serviço contratado.'}]}]}))
            with patch.dict(sys.modules, {'codex_agents': SimpleNamespace(free_credit_cents=lambda: 100)}), \
                    patch('whatsapp_mcp.API_KEY', key):
                result = model_answer({'site_token': 'test', 'mcp_token': 'test'}, [
                    {'role': 'user', 'content': [{'type': 'input_file', 'filename': 'contrato.pdf', 'file_data': 'data:application/pdf;base64,AAAA'}]}],
                    'Qual o objeto deste contrato?', request=request, tasks=[], verified_document=True)
            self.assertEqual(result, 'Objeto: serviço contratado.')
            self.assertNotIn('tools', requests[0])
            self.assertNotIn('text', requests[0])
            self.assertEqual(requests[0]['input'][0]['content'][0]['filename'], 'contrato.pdf')

    @staticmethod
    def response(kind, text, *calls):
        return {'status': 'completed', 'output': [*calls, {
            'type': 'message', 'content': [{'type': 'output_text',
                                            'text': json.dumps({'kind': kind, 'text': text})}],
        }]}

    def test_clarification_without_mcp_call(self):
        question = 'De qual produto você quer saber o preço?'
        self.assertEqual(parse_model_reply(self.response('clarification', question)), question)

    def test_clarification_after_mcp_query(self):
        question = 'Você se refere ao Edifício Xavante ou à outra obra?'
        result = self.response('clarification', question, {'type': 'mcp_call', 'output': 'dois registros'})
        self.assertEqual(parse_model_reply(result), question)

    def test_launch_proposal_is_structured_and_edit_requires_lookup(self):
        def response(kind, launch_id, fields, calls=()):
            return {'status': 'completed', 'output': [*calls, {
                'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps({
                    'kind': kind, 'text': 'Proposta', 'launch_id': launch_id, 'fields': fields
                })}]
            }]}
        fields = [{'field': 'QUANTIDADE', 'value': 3}]
        create = parse_model_reply(response('launch_create', None, fields))
        self.assertEqual(create['fields'], {'QUANTIDADE': 3})
        with self.assertRaisesRegex(RuntimeError, 'MCP tool call not confirmed'):
            parse_model_reply(response('launch_edit', 42, fields))
        edit = parse_model_reply(response('launch_edit', 42, fields, [
            {'type': 'mcp_call', 'output': 'dados consultados'}]))
        self.assertEqual(edit['launch_id'], 42)

    def test_attachment_answer_requires_attachment_content(self):
        response = self.response('attachment_answer', 'O documento informa R$ 42,00.')
        with self.assertRaisesRegex(RuntimeError, 'No attachment content available'):
            parse_model_reply(response)
        self.assertEqual(parse_model_reply(response, attachment_context=True), 'O documento informa R$ 42,00.')

    def test_provision_plan_includes_document_items_and_source(self):
        result = {'status': 'completed', 'output': [{'type': 'message', 'content': [
            {'type': 'output_text', 'text': json.dumps({'kind': 'provision_create', 'text': 'Proposta',
              'launch_id': None, 'fields': [{'field': 'FORNECEDOR', 'value': 'A'}],
              'lines': [{'product': 'CIMENTO', 'unit': 'SACO', 'quantity': 2, 'unit_price': 10}],
              'source_files': ['pedido.pdf']})}]}]}
        proposal = parse_model_reply(result, attachment_context=True)
        self.assertEqual(proposal['kind'], 'provision_create')
        self.assertEqual(proposal['lines'][0]['quantity'], 2)
        self.assertEqual(proposal['source_files'], ['pedido.pdf'])

    def test_clarification_requires_an_actual_question(self):
        with self.assertRaisesRegex(RuntimeError, 'Clarification question missing'):
            parse_model_reply(self.response('clarification', 'O valor é R$ 915,00.'))

    def test_factual_answer_still_requires_successful_mcp_call(self):
        text = 'R$ 915,00'
        for calls in ((), ({'type': 'mcp_call', 'error': 'erro', 'output': 'falha'},)):
            with self.assertRaisesRegex(RuntimeError, 'MCP tool call not confirmed'):
                parse_model_reply(self.response('answer', text, *calls))
        self.assertEqual(parse_model_reply(self.response('answer', text, {'type': 'mcp_call', 'output': 'dados'})), text)


class ProvisionSearchTests(unittest.TestCase):
    @staticmethod
    def group(identifier, supplier, amount, due='2027-02-10'):
        return {'Id': identifier, 'FORNECEDOR': supplier, 'FILIAL': '004',
                'DATA PREVISTO PGTO': due, 'VALOR TOTAL DESCRITIVO': str(amount),
                'totalDisplay': f'R$ {amount},00', 'CHILDREN': [{'PRODUTO': 'TRANSPORTE'}],
                'PENDING CHILD IDS': [str(identifier + 100)]}

    def test_inexact_supplier_and_exact_amount_find_future_pending(self):
        groups = [self.group(20, 'TRANSPORTE PIO LTDA', 1080),
                  self.group(21, 'PEREIRA TRANSPORTES', 1050),
                  self.group(22, 'EMPRESA SEM RELACAO', 8000)]
        fields = {'FORNECEDOR': 'Transpio', 'VALOR TOTAL': 1050}
        matches = find_provisions(groups, fields)
        self.assertEqual([group['Id'] for group, _, _ in matches], [21, 20])
        text = provision_lookup_text(groups, fields)
        self.assertIn('ID 21', text)
        self.assertIn('ID 20', text)
        self.assertNotIn('ID 22', text)
        self.assertIn('Nome cadastrado diferente', text)
        self.assertIn('R$ 30,00', text)
        self.assertIn('10/02/2027', text)

    def test_paid_supplier_and_prior_amount_are_found_before_unrelated_pending(self):
        paid = self.group(41, 'ALFA TRANSPORTES SERVICOS LTDA', '999.99998', '2027-02-28')
        paid.update({'PENDING CHILD IDS': [], 'DATA PGTO EFETUADO': '2027-02-15',
                     'totalDisplay': 'R$ 1.000,00', 'previousAmount': '1050.00',
                     'previousAmountDate': '2027-02-16T00:47:30Z'})
        paid['CHILDREN'][0]['STATUS'] = 'PAGAMENTO EFETUADO'
        unrelated = self.group(66, 'OUTRO FORNECEDOR', 1080)
        fields = {'FORNECEDOR': 'Alfa', 'VALOR TOTAL': 1050}
        options = find_provisions([unrelated, paid], fields)
        self.assertEqual(options[0][0]['Id'], 41)
        self.assertEqual(options[0][2], 50)
        text = provision_lookup_text([paid, unrelated], fields)
        self.assertIn('PAGAMENTO EFETUADO', text)
        self.assertIn('Valor atual: R$ 1.000,00', text)
        self.assertIn('Valor anterior confirmado no histórico: R$ 1.050,00', text)
        self.assertNotIn('OUTRO FORNECEDOR', text)
        self.assertIn('já está baixada', text)
        self.assertIn('15/02/2027 às 21:47', text)
        self.assertIn('Data do pagamento: 15/02/2027', text)

    def test_explicit_provision_status_is_concise(self):
        group = self.group(99, 'EMPRESA', 1050)
        group['PENDING CHILD IDS'] = []
        group['CHILDREN'][0]['STATUS'] = 'PAGAMENTO EFETUADO'
        group['DATA PGTO EFETUADO'] = '2026-12-22'
        text = provision_lookup_text([group], {'ID': 99}, question='Qual o status da provisão ID 99?')
        self.assertIn('Id 99'.casefold(), text.casefold())
        self.assertIn('baixada', text)
        self.assertIn('22/12/2026', text)
        self.assertNotIn('Produto:', text)
        self.assertNotIn('Qual ID', text)

    def test_financial_matching_uses_cents_not_subcent_precision(self):
        options = find_provisions([self.group(1, 'EMPRESA', '1049.99998')], {'VALOR TOTAL': 1050})
        self.assertEqual(options[0][2], 0)
        self.assertTrue(options[0][1])

    def test_exact_id_and_other_clues_for_wrong_id(self):
        groups = [self.group(42, 'EMPRESA', 1050), self.group(43, 'EMPRESA', 1080)]
        self.assertEqual([group['Id'] for group, _, _ in find_provisions(groups, {'ID': 42})], [42])
        self.assertIn('ID 42', provision_lookup_text(groups, {'ID': 999, 'VALOR TOTAL': 1050}))
        self.assertNotIn('ID 42', provision_lookup_text(groups, {'ID': 999}))

    def test_status_lookup_is_read_only_and_uses_complete_reader(self):
        group = self.group(99, 'TRANSPORTE', 1050)
        plan = {'kind': 'provision_lookup', 'text': 'Consultando', 'fields': [{'field': 'VALOR TOTAL', 'value': 1050}]}
        reply = parse_model_reply({'status': 'completed', 'output': [{'type': 'message',
              'content': [{'type': 'output_text', 'text': json.dumps(plan)}]}]})
        calls = []
        reader = SimpleNamespace(get_pending_provision_descriptions=lambda: calls.append('read') or [group])
        engine = SimpleNamespace(sharepoint=reader, _event_allowed=lambda event: True)
        bridge = SimpleNamespace(engine=engine, lock=threading.Lock())
        with tempfile.TemporaryDirectory() as temp:
            config = Path(temp) / 'config.json'
            config.write_text(json.dumps({'sender_ids': ['123']}))
            journal = Path(temp) / 'journal.sqlite'
            event = {'message_id': '1', 'sender': '123', 'conversation_id': 'c',
                     'kind': 'text', 'text': 'A provisão de 1050'}
            result = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [event],
                                    config_path=config, reply=lambda *_: reply,
                                    catalog_control=lambda _: None, control_for=lambda _: None,
                                    media_followup=lambda _: False,
                                    provision_lookup=lambda b, ev, answer: provision_lookup_response(
                                        b, ev, answer, journal=journal, reader=lambda sp, _: sp.get_pending_provision_descriptions()))
        self.assertEqual(calls, ['read'])
        self.assertIn('ID 99', result['messages'][0]['text'])


class FastPathTests(unittest.TestCase):
    def test_named_task_is_resolved_without_model(self):
        tasks = [{'id': 'local:1', 'title': 'Acompanhar processo Betha', 'aliases': []},
                 {'id': 'local:2', 'title': 'Acompanhar reclamação Fairfax', 'aliases': []}]
        result = direct_task_plan('Veja o meu processo no Betha', tasks)
        self.assertEqual(result['task_ids'], ['local:1'])
        self.assertTrue(direct_task_plan('Qual status de todas as tarefas agendadas?', tasks)['all_tasks'])
        self.assertIsNone(direct_task_plan('Cancele a tarefa Betha', tasks))
        self.assertIsNone(direct_task_plan('Qual o lançamento da Betha?', tasks))

    def test_provision_amount_supplier_and_continuation(self):
        history = [{'role': 'user', 'content': 'Baixe a provisão da Transpio'},
                   {'role': 'assistant', 'content': 'Qual o valor?'}]
        result = direct_provision_plan('O valor é 1.050', history)
        self.assertEqual(result['fields'], {'FORNECEDOR': 'Transpio', 'VALOR TOTAL': 1050.0})
        result = direct_provision_plan('Achou? Essa provisão cujo valor é 1050? O nome do fornecedor não é exatamente esse', history)
        self.assertEqual(result['fields'], {'FORNECEDOR': 'Transpio', 'VALOR TOTAL': 1050.0})
        self.assertIsNone(direct_provision_plan('Crie a provisão de R$ 1.050,00', []))
        self.assertIsNone(direct_provision_plan('Baixe a provisão indicada no comprovante', history))

class ConversationTopicsTests(unittest.TestCase):
    tasks = [{'id': 'local:betha', 'title': 'Acompanhar processo Betha', 'aliases': ['000123/2026'],
              'result': 'Em análise', 'result_at': '2026-12-22T20:00:00+00:00'}]

    def test_previous_history_is_followup_and_new_topics_are_independent(self):
        plan = direct_task_plan('E o histórico anterior?', self.tasks, ['local:betha'])
        self.assertEqual(plan['task_ids'], ['local:betha'])
        self.assertIsNone(direct_plan('Qual a capital da França?', [], self.tasks, ['local:betha']))
        self.assertIsNone(direct_plan('Me fale sobre o histórico da Segunda Guerra Mundial', [], self.tasks, ['local:betha']))
        self.assertIsNone(direct_task_plan('Qual o número do processo?', self.tasks, ['local:betha']))
        self.assertEqual(task_evidence('Qual o número do processo?', self.tasks, ['local:betha'])[0]['aliases'], ['000123/2026'])

    def test_all_movements_follows_the_subject_and_does_not_confuse_financial_data(self):
        plan = direct_task_plan('Quero todas as movimentações do processo', self.tasks, ['local:betha'])
        self.assertEqual(plan['task_ids'], ['local:betha'])
        self.assertIsNone(direct_task_plan('Quero todas as movimentações financeiras', self.tasks, ['local:betha']))
        self.assertIsNone(direct_task_plan('O que falta no processo?', self.tasks, ['local:betha']))
        self.assertEqual(task_evidence('O que falta', self.tasks, ['local:betha'])[0]['id'], 'local:betha')

    def test_open_topic_answer_does_not_require_mcp_and_company_still_does(self):
        result = ModelReplyTests.response('general_answer', 'A capital da França é Paris.')
        self.assertEqual(parse_model_reply(result), 'A capital da França é Paris.')
        with self.assertRaisesRegex(RuntimeError, 'Company data'):
            parse_model_reply(result, company_required=True)
        task_result = ModelReplyTests.response('task_answer', 'O número é 000123/2026.')
        reply = parse_model_reply(task_result, task_evidence_ids=['local:betha'])
        self.assertEqual(reply['task_ids'], ['local:betha'])
        with self.assertRaisesRegex(RuntimeError, 'Task evidence'):
            parse_model_reply(task_result)

    def test_previous_selection_is_saved_as_context(self):
        with sqlite3.connect(':memory:') as db:
            db.execute('CREATE TABLE replies(sender TEXT, event_id TEXT, question TEXT, answer TEXT, created_at INTEGER)')
            previous = {'kind': 'scheduled_status', 'task_ids': ['local:betha'], 'rendered': 'Em análise.'}
            db.execute('INSERT INTO replies VALUES(?,?,?,?,?)', ('s', '1', 'Betha', encode_reply(previous), 1))
            self.assertEqual(last_task_selection(db, 's'), ['local:betha'])
            db.execute('INSERT INTO replies VALUES(?,?,?,?,?)', ('s', '2', 'Capital da França', 'Paris', 2))
            self.assertEqual(last_task_selection(db, 's'), [])

class RouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.config = Path(self.tmp.name) / 'config.json'
        self.config.write_text(json.dumps({'sender_ids': ['5512345']}))
        self.event = {'message_id': 'abc', 'sender': '5512345', 'conversation_id': 'example@lid',
                      'kind': 'text', 'text': 'Quanto custou a última compra de cimento?'}
        self.payload = {'channelId': 'whatsmeow-whatsapp', 'content': self.event['text']}
        self.bridge = SimpleNamespace(engine=SimpleNamespace(_event_allowed=lambda event: True))
        self.calls = []

    def route(self, payload=None, event=None):
        return route_whatsapp(self.bridge, payload or self.payload, lambda _: [event or self.event],
                              config_path=self.config,
                              reply=lambda ev, cfg: self.calls.append(ev) or 'R$ 915,00')

    def test_question_returns_one_text(self):
        result = self.route()
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(result['messages'], [{'type': 'text', 'text': 'R$ 915,00', 'sender': '5512345',
                                              'conversation_id': 'example@lid', 'group_id': None}])

    def test_other_channels_and_explicit_buttons_are_not_intercepted(self):
        for changed in ({'channelId': 'portal-admin'}, {'trustedPortal': True}, {'isGroup': True},
                        {'replyId': 'confirm_yes'}):
            self.assertIsNone(self.route({**self.payload, **changed}))
        self.assertEqual(self.calls, [])

    def test_attachments_are_saved_and_receive_one_question(self):
        journal = Path(self.tmp.name) / 'journal.db'
        files = []
        for name, mime, event_id in (('foto.jpg', 'image/jpeg', 'photo'), ('pedido.pdf', 'application/pdf', 'pdf')):
            source = Path(self.tmp.name) / name
            source.write_bytes(name.encode())
            files.append({**self.event, 'kind': 'attachment', 'message_id': event_id,
                          'original_filename': name, 'mime_type': mime, 'local_path': str(source)})
        staged = []

        def stage(event, batch, state_key):
            target = Path(self.tmp.name) / (event['message_id'] + '.stored')
            target.write_bytes(Path(event['local_path']).read_bytes())
            staged.append(target)
            return {'original_name': event['original_filename'], 'mime_type': event['mime_type'],
                    'message_id': event['message_id'], 'object_name': target.name}

        self.bridge.engine.media_repository = SimpleNamespace(stage=stage)
        payload = {**self.payload, 'media': [{'path': item['local_path']} for item in files]}

        def route():
            return route_whatsapp(self.bridge, payload, lambda _: files, config_path=self.config,
                                  reply=lambda *_: self.fail('Model must not be called'),
                                  receive_attachments=lambda bridge, events: record_attachment_receipt(
                                      bridge, events, journal=journal))

        result = route()
        self.assertEqual(result['messages'], [{'type': 'text', 'text': 'O que deseja fazer com essa foto?',
                                                'sender': '5512345', 'conversation_id': 'example@lid',
                                                'group_id': None}])
        self.assertEqual(len(result['results']), 2)
        self.assertEqual(route(), result)
        self.assertEqual([path.read_bytes() for path in staged], [b'foto.jpg', b'pedido.pdf'])
        with closing(sqlite3.connect(journal)) as db:
            self.assertEqual(len(json.loads(db.execute('SELECT attachments FROM received_attachments').fetchone()[0])), 2)

        def answer(config, history, question):
            self.assertIn('foto.jpg', history[-2]['content'])
            self.assertIn('pedido.pdf', history[-2]['content'])
            self.assertEqual(history[-1], {'role': 'assistant', 'content': ATTACHMENT_QUESTION})
            return 'Resposta'
        self.assertEqual(cached_answer({**self.event, 'message_id': 'next', 'text': 'Consultar pedido'},
                                       {}, answer=answer, journal=journal), 'Resposta')

    def test_single_pdf_receives_same_question(self):
        event = {**self.event, 'kind': 'attachment', 'mime_type': 'application/pdf'}
        result = route_whatsapp(self.bridge, {**self.payload, 'media': [{}]}, lambda _: [event],
                                config_path=self.config,
                                receive_attachments=lambda *_: ATTACHMENT_QUESTION,
                                reply=lambda *_: self.fail('Model must not be called'))
        self.assertEqual([item['text'] for item in result['messages']], [ATTACHMENT_QUESTION])

    def test_attachment_persistence_failure_reaches_gateway(self):
        event = {**self.event, 'kind': 'attachment'}
        def fail(*_):
            raise OSError('staging failed')
        with self.assertRaises(OSError):
            route_whatsapp(self.bridge, {**self.payload, 'media': [{}]}, lambda _: [event],
                           config_path=self.config, receive_attachments=fail)

    def test_attachment_from_unlinked_sender_stays_in_original_route(self):
        event = {**self.event, 'kind': 'attachment', 'sender': '5519999'}
        self.assertIsNone(route_whatsapp(self.bridge, {**self.payload, 'media': [{}]}, lambda _: [event],
                                         config_path=self.config,
                                         receive_attachments=lambda *_: self.fail('Unlinked sender')))

    def test_unlinked_sender_cannot_query(self):
        result = self.route(event={**self.event, 'sender': '5519999'})
        self.assertEqual(result['messages'], [])
        self.assertFalse(self.calls)

    def test_config_error_never_falls_back_to_menu(self):
        self.config.unlink()
        self.assertEqual(self.route()['messages'][0]['text'], UNAVAILABLE)
        self.assertFalse(self.calls)

    def test_duplicate_and_followup(self):
        journal = Path(self.tmp.name) / 'journal.db'
        def answer(config, history, question):
            self.calls.append(history)
            return 'Resposta MCP'
        self.assertEqual(cached_answer(self.event, {}, answer=answer, journal=journal), 'Resposta MCP')
        self.assertEqual(cached_answer(self.event, {}, answer=answer, journal=journal), 'Resposta MCP')
        self.assertEqual(len(self.calls), 1)
        cached_answer({**self.event, 'message_id': 'def', 'text': 'E a anterior?'}, {}, answer=answer, journal=journal)
        self.assertEqual(self.calls[-1], [{'role': 'user', 'content': self.event['text']},
                                          {'role': 'assistant', 'content': 'Resposta MCP'}])

    def test_report_followup_recovers_content_after_previous_format_refusal(self):
        journal = Path(self.tmp.name) / 'journal.db'
        summary = 'Processo em análise desde 18/12. Aguardando parecer.'
        cached_answer({**self.event, 'text': 'Qual o estado do processo?'}, {}, answer=lambda *_: summary, journal=journal)
        with closing(sqlite3.connect(journal)) as db, db:
            timestamp = db.execute('SELECT created_at FROM replies').fetchone()[0]
            db.execute('INSERT INTO replies VALUES (?, ?, ?, ?, ?)',
                       (self.event['sender'], 'previous-refusal', 'Consegue colocar isso em um PDF?',
                        'Não consigo gerar um arquivo PDF diretamente aqui.', timestamp))
        result = cached_answer({**self.event, 'message_id': 'report-retry', 'text': 'Pode fazer isso em PDF?'}, {},
                               answer=lambda *_: self.fail('A resposta já está disponível no histórico'), journal=journal)
        self.assertEqual(result, summary)

    def test_table_followup_reuses_attachment_options_and_keeps_selection(self):
        from whatsapp_database import direct_database_plan
        from whatsapp_mcp import database_lookup_response
        from whatsapp_tables import table_sections, formatted_messages
        journal = Path(self.tmp.name) / 'journal.db'
        options = [{'database': 'Documents', 'id': 1391}, {'database': 'LANCAMENTOS', 'id': 1342}]
        summary = ('Encontrei estes registros:\n'
                   '1. *Documents* · ID 1391 — Nome do arquivo FOTO AMAEL.jpg · Modified 2024-05-16\n'
                   '   Arquivos: FOTO AMAEL.jpg\n'
                   '2. *LANCAMENTOS* · ID 1342 — FORNECEDOR PLANALTO TINTAS · com anexo\n'
                   '   Arquivos: AMAEL 2933.pdf, AMAEL 2934.pdf\n'
                   'Responda com o número da opção desejada.')
        plan = {'kind': 'database_lookup', 'operation': 'anexos', 'database': '', 'query': 'Amael',
                'lookup_candidates': options, 'rendered': summary, 'rendered_messages': [{'type': 'text', 'text': summary}]}
        cached_answer({**self.event, 'text': 'Me consiga todos os anexos de Amael'}, {}, answer=lambda *_: plan, journal=journal)
        with closing(sqlite3.connect(journal)) as db, db:
            timestamp = db.execute('SELECT created_at FROM replies').fetchone()[0]
            db.execute('INSERT INTO replies VALUES (?, ?, ?, ?, ?)',
                       (self.event['sender'], 'table-refusal', 'Me envie isso em tabela', UNAVAILABLE, timestamp))
        event = {**self.event, 'message_id': 'table-retry', 'text': 'Me envie isso em tabela'}
        result = cached_answer(event, {}, answer=lambda *_: self.fail('Não deve haver nova consulta'), journal=journal)
        self.assertEqual(result['lookup_candidates'], options)
        columns, table = next(value for kind, value in table_sections(result['rendered']) if kind == 'table')
        self.assertEqual(columns, ['Opção', 'Base', 'ID', 'Dados do registro', 'Arquivos'])
        self.assertEqual(table[0][:3], ['1', 'Documents', '1391'])
        self.assertEqual(table[1][:3], ['2', 'LANCAMENTOS', '1342'])
        self.assertEqual(table[1][-1], 'AMAEL 2933.pdf\nAMAEL 2934.pdf')
        self.assertIn('Responda com o número', result['rendered'])
        saved_messages = database_lookup_response(SimpleNamespace(), event, result, journal=journal,
                                                  lookup=lambda *_: self.fail('Não deve consultar novamente'))
        with tempfile.TemporaryDirectory() as tmp:
            output = formatted_messages(saved_messages, event, root=Path(tmp))
            self.assertTrue(any(message['type'] == 'image' for message in output))
        chosen = direct_database_plan('2', last_database=result)
        self.assertEqual((chosen['database'], chosen['record_id'], chosen['operation']), ('LANCAMENTOS', 1342, 'anexos'))

    def test_clarification_keeps_original_request_for_next_turn(self):
        journal = Path(self.tmp.name) / 'journal.db'
        question = 'De qual produto você quer saber o preço?'
        original = {**self.event, 'text': 'Quanto custou a última compra?'}
        self.assertEqual(cached_answer(original, {}, answer=lambda *_: question, journal=journal), question)
        def answer(config, history, user_reply):
            self.assertEqual(history, [{'role': 'user', 'content': original['text']},
                                       {'role': 'assistant', 'content': question}])
            self.assertEqual(user_reply, 'Cimento')
            return 'R$ 915,00'
        self.assertEqual(cached_answer({**original, 'message_id': 'def', 'text': 'Cimento'}, {},
                                       answer=answer, journal=journal), 'R$ 915,00')


class ProposalTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.journal = Path(self.tmp.name) / 'journal.db'
        self.event = {'sender': '5512345', 'conversation_id': '5512345', 'message_id': 'proposal',
                      'text': 'Editar lançamento 42', 'kind': 'text'}
        self.cards = []
        self.current = {'ID': '42', 'FORNECEDOR': 'Exemplo', 'FILIAL': '004', 'PRODUTO': 'Cimento',
                        'QUANTIDADE': 2, 'VALOR UNITÁRIO': 10, 'FRETE': 0, 'Modificado': '2026-12-22T12:00:00Z'}
        self.writes = []
        self.etag = '"1"'
        owner = self
        class Gallery:
            def __init__(self, engine): pass
            def _get(self, *_): return dict(owner.current)
            def _validate(self, name, fields, allowed, current):
                if not fields or set(fields) - set(allowed):
                    raise ValueError('invalid field')
                return fields
            def _check_measurement_pair(self, *_): pass
            def _row(self, current): return {'expectedModified': current['Modificado']}
            def _etag(self, current): return owner.etag
            def _amount(self, fields): return fields['QUANTIDADE'] * fields['VALOR UNITÁRIO'] + fields['FRETE']
            def handle(self, operation, payload):
                owner.writes.append((operation, payload))
                return {'ok': True}
        gallery = SimpleNamespace(LaunchGalleryService=Gallery, LAUNCHES='LANCAMENTOS',
                                  EDIT_FIELDS={'QUANTIDADE', 'VALOR UNITÁRIO', 'FRETE', 'DESCRIÇÃO'}, READ_FIELDS={})
        patcher = patch.dict(sys.modules, {'launch_gallery': gallery})
        patcher.start()
        self.addCleanup(patcher.stop)
        def build(**kwargs):
            self.cards.append(kwargs)
            return {'path': 'preview.png', 'filename': 'preview.png'}
        self.bridge = SimpleNamespace(lock=threading.Lock(),
                                      engine=SimpleNamespace(summary_builder=SimpleNamespace(build=build)))

    def propose(self, plan, event=None):
        event = event or self.event
        cached = cached_answer(event, {}, answer=lambda *_: plan, journal=self.journal)
        self.assertEqual(cached, plan)
        message = proposal_response(self.bridge, event, cached, journal=self.journal, snapshot_factory=fixture_snapshot)[0]
        self.assertEqual(message['type'], 'image')
        code = message['caption'].split()[-1].rstrip('.')
        return code

    def confirm(self, code, message_id='yes', command='confirmar'):
        return confirm_proposal(self.bridge, {**self.event, 'message_id': message_id}, command, code,
                                journal=self.journal, snapshot_factory=fixture_snapshot)

    def test_edit_image_contains_current_and_proposed_and_requires_confirmation(self):
        plan = {'kind': 'launch_edit', 'launch_id': 42, 'fields': {'QUANTIDADE': 3}, 'text': 'Proposta'}
        code = self.propose(plan)
        rows = {row['label']: row['value'] for row in self.cards[-1]['rows']}
        self.assertEqual(rows['QUANTIDADE — ATUAL'], '2')
        self.assertEqual(rows['QUANTIDADE — PROPOSTO'], '3')
        self.assertEqual(rows['TOTAL PROPOSTO'], 'R$ 30,00')
        self.assertEqual(self.writes, [])
        confirmation = {**self.event, 'message_id': 'yes', 'text': 'Sim'}
        self.assertEqual(confirmation_command(confirmation, journal=self.journal), ('confirmar', code))
        self.assertEqual(self.confirm(code)[0]['text'], 'Lançamento 42 editado.')
        self.assertEqual(self.writes[0][1]['fields'], {'QUANTIDADE': 3})
        self.assertTrue(self.writes[0][1]['confirm'])
        self.assertEqual(confirmation_command(confirmation, journal=self.journal), ('confirmar', code))
        self.confirm(code)
        self.assertEqual(len(self.writes), 1)

    def test_cancel_and_conflicting_edit_never_write(self):
        plan = {'kind': 'launch_edit', 'launch_id': 42, 'fields': {'QUANTIDADE': 3}, 'text': 'Proposta'}
        code = self.propose(plan)
        self.confirm(code, command='cancelar')
        self.confirm(code)
        event = {**self.event, 'message_id': 'proposal-2'}
        code = self.propose(plan, event)
        self.etag = '"2"'
        self.assertIn('mudou', self.confirm(code, message_id='conflict')[0]['text'])
        self.assertFalse(self.writes)

    def test_new_proposal_supersedes_old_and_confirmation_is_sender_bound(self):
        plan = {'kind': 'launch_edit', 'launch_id': 42, 'fields': {'QUANTIDADE': 3}, 'text': 'Proposta'}
        first = self.propose(plan)
        new_event = {**self.event, 'message_id': 'new'}
        second = self.propose({**plan, 'fields': {'QUANTIDADE': 4}}, new_event)
        self.assertNotEqual(first, second)
        self.confirm(first)
        confirm_proposal(self.bridge, {**self.event, 'sender': 'other'}, 'confirmar', second, journal=self.journal)
        self.assertFalse(self.writes)
        self.confirm(second, message_id='yes-new')
        self.assertEqual(self.writes[-1][1]['fields'], {'QUANTIDADE': 4})

    def test_creation_proposal_starts_only_after_confirmation(self):
        plan = {'kind': 'launch_create', 'launch_id': None, 'text': 'Proposta', 'fields': {
            'FORNECEDOR': 'Exemplo', 'PRODUTO': 'Cimento', 'QUANTIDADE': 2, 'VALOR UNITÁRIO': 10, 'FRETE': 0}}
        code = self.propose(plan)
        self.assertIn({'label': 'VALOR TOTAL PROPOSTO', 'value': 'R$ 20,00'}, self.cards[-1]['rows'])
        with patch('whatsapp_mcp.start_native_launch', return_value={'status': 'processed',
                'results': [{'status': 'waiting'}], 'messages': [{'type': 'text', 'text': 'Qual filial?'}]}) as start:
            start.assert_not_called()
            self.assertEqual(self.confirm(code)[0]['text'], 'Qual filial?')
            start.assert_called_once()
            self.confirm(code)
            start.assert_called_once()
        self.assertFalse(self.writes)

    def test_invalid_suggested_date_is_left_to_the_official_form(self):
        step = {'kind': 'date', 'key': 'data_pgto_efetuado_lancamento', 'target_field': 'DATA PGTO EFETUADO'}
        with patch.dict(sys.modules, {'logic': SimpleNamespace(normalize_text=lambda value: value.casefold())}):
            self.assertIsNone(automatic_launch_reply(step, {}, {'DATA PGTO EFETUADO': '2026-02-31'}))
            self.assertEqual(automatic_launch_reply(step, {}, {'DATA PGTO EFETUADO': '2026-12-22'})['text'],
                             '22/12/2026')

    def test_missing_item_requests_explicit_catalog_consent(self):
        plan = {'kind': 'launch_create', 'launch_id': None, 'text': 'Proposta', 'fields': {
            'FORNECEDOR':'Exemplo', 'PRODUTO':'PARAFUSO XYZ', 'QUANTIDADE':2, 'VALOR UNITÁRIO':10}}
        cached_answer(self.event, {}, answer=lambda *_: plan, journal=self.journal)
        result=proposal_response(self.bridge,self.event,plan,journal=self.journal,snapshot_factory=fixture_snapshot)
        self.assertEqual(result[0]['type'],'text')
        self.assertIn('Deseja cadastrar',result[0]['text'])
        self.assertFalse(self.writes)
        yes={**self.event,'message_id':'catalog-yes','text':'SIM'}
        code, command = catalog_confirmation_command(yes,journal=self.journal)
        with patch('whatsapp_mcp.start_native_catalog', return_value=([{'type':'text','text':'Formulário'}], True)) as start:
            start.assert_not_called()
            confirm_catalog_request(self.bridge,yes,code,command,journal=self.journal)
            start.assert_called_once()
            self.assertEqual(start.call_args.args[2]['name'],'PARAFUSO XYZ')
            confirm_catalog_request(self.bridge,yes,code,command,journal=self.journal)
            start.assert_called_once()

    def test_unqualified_confirmation_after_intervening_question_is_not_applied(self):
        plan = {'kind': 'launch_edit', 'launch_id': 42, 'fields': {'QUANTIDADE': 3}, 'text': 'Proposta'}
        self.propose(plan)
        cached_answer({**self.event, 'message_id': 'other', 'text': 'Outra pergunta?'}, {},
                      answer=lambda *_: 'Outra resposta', journal=self.journal)
        self.assertIsNone(confirmation_command({**self.event, 'message_id': 'yes', 'text': 'Sim'},
                                               journal=self.journal))


class MediaAnalysisTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.journal = self.root / 'journal.db'
        self.media = self.root / 'media'
        self.media.mkdir()
        self.event = {'sender': 'authorized', 'conversation_id': 'authorized', 'kind': 'text'}
        self.attachment_index = 0
        self.bridge = SimpleNamespace(engine=SimpleNamespace(media_repository=SimpleNamespace(stage=self.stage)))

    def stage(self, event, batch, state_key):
        filename = event['original_filename']
        path = self.media / (event['message_id'] + '-' + filename)
        data = Path(event['local_path']).read_bytes()
        path.write_bytes(data)
        return {'original_name': filename, 'mime_type': event['mime_type'],
                'message_id': event['message_id'], 'object_name': path.name,
                'size': len(data), 'sha256': hashlib.sha256(data).hexdigest()}

    def receipt(self, name, mime, data, *, sender='authorized'):
        self.attachment_index += 1
        event_id = f'attachment-{self.attachment_index}'
        source = self.root / name
        source.write_bytes(data)
        event = {**self.event, 'sender': sender, 'kind': 'attachment',
                 'message_id': event_id, 'original_filename': name,
                 'mime_type': mime, 'local_path': str(source)}
        text = record_attachment_receipt(self.bridge, [event], journal=self.journal)
        self.assertEqual(text, ATTACHMENT_QUESTION)
        source.unlink()
        return self.media / (event_id + '-' + name)

    def query(self, message_id, question, answer, *, sender='authorized', transcribe=None):
        kwargs = {'transcribe': transcribe} if transcribe else {}
        return cached_answer({**self.event, 'sender': sender, 'message_id': message_id, 'text': question},
                             {}, answer=answer, journal=self.journal, media_root=self.media, **kwargs)

    def test_attachment_followup_bypasses_active_native_form(self):
        self.receipt('pedido.pdf', 'application/pdf', b'%PDF-test')
        event = {**self.event, 'message_id': 'followup', 'kind': 'text', 'text': 'Analise o PDF.'}
        self.assertTrue(answering_attachment_question(event, journal=self.journal))
        config = self.root / 'config.json'
        config.write_text(json.dumps({'sender_ids': ['authorized']}))
        self.bridge.engine._event_allowed = lambda _: True
        result = route_whatsapp(self.bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [event],
                               config_path=config, control_for=lambda _: None,
                               media_followup=lambda ev: answering_attachment_question(ev, journal=self.journal),
                               continue_launch=lambda *_: self.fail('Native form must stay paused for media analysis'),
                               reply=lambda *_: 'Análise')
        self.assertEqual(result['messages'][0]['text'], 'Análise')

    def test_provision_image_uses_verified_source_and_all_items(self):
        self.receipt('pedido.pdf', 'application/pdf', b'%PDF-test')
        cards = []
        self.bridge.lock = threading.Lock()
        self.bridge.engine.media_repository.directory = self.media
        self.bridge.engine.summary_builder = SimpleNamespace(build=lambda **kw: cards.append(kw) or
                                                             {'path':'preview.png', 'filename':'preview.png'})
        plan = {'kind':'provision_create', 'text':'Proposta', 'fields':{'FRETE':0},
                'lines':[{'product':'CIMENTO','unit':'SACO','quantity':2,'unit_price':10},
                         {'product':'AREIA','unit':'M3','quantity':3,'unit_price':4}],
                'source_files':['pedido.pdf']}
        event = {**self.event, 'message_id':'proposal','text':'Crie a provisão'}
        cached_answer(event, {}, answer=lambda *_: plan, journal=self.journal)
        image = proposal_response(self.bridge,event,plan,journal=self.journal,snapshot_factory=fixture_snapshot)[0]
        self.assertEqual(image['type'],'image')
        self.assertEqual(cards[-1]['title'],'PROPOSTA DE PROVISÃO')
        self.assertIn({'label':'TOTAL PROPOSTO','value':'R$ 32,00'},cards[-1]['rows'])
        self.assertEqual(cards[-1]['attachments'][0]['name'],'pedido.pdf')
        code = image['caption'].split()[-1].rstrip('.')
        with patch('whatsapp_mcp.start_native_launch', return_value={'results':[{'status':'waiting'}], 'messages':[]}) as start:
            self.assertFalse(start.called)
            confirm_proposal(self.bridge, {**event,'message_id':'yes'}, 'confirmar', code, journal=self.journal, snapshot_factory=fixture_snapshot)
            self.assertEqual(start.call_args.args[2]['source_attachments'][0]['sha256'], hashlib.sha256(b'%PDF-test').hexdigest())

    def test_pdf_and_image_bytes_follow_receipt_and_failed_question_is_preserved(self):
        from PIL import Image
        buffer = io.BytesIO()
        Image.new('RGB', (12, 12), 'white').save(buffer, format='PNG')
        pdf = b'%PDF-1.7 test document'
        self.receipt('pedido.pdf', 'application/pdf', pdf)
        self.receipt('foto.png', 'image/png', buffer.getvalue())
        self.query('failed', 'Os produtos estão baratos?', lambda *_: UNAVAILABLE)

        def answer(config, history, question):
            self.assertEqual(question, 'Tente novamente')
            self.assertIn('Os produtos estão baratos?', [item['content'] for item in history if item['role'] == 'user'])
            parts = [part for item in history if isinstance(item['content'], list) for part in item['content']]
            file_part = next(part for part in parts if part['type'] == 'input_file')
            image_part = next(part for part in parts if part['type'] == 'input_image')
            self.assertEqual(file_part['filename'], 'pedido.pdf')
            self.assertEqual(base64.b64decode(file_part['file_data'].split(',', 1)[1]), pdf)
            self.assertEqual(base64.b64decode(image_part['image_url'].split(',', 1)[1]), buffer.getvalue())
            self.assertTrue(has_attachment_context(history))
            return 'Comparação efetuada'
        self.assertEqual(self.query('retry', 'Tente novamente', answer), 'Comparação efetuada')

    def test_audio_transcription_is_cached_by_sender_and_hash(self):
        self.receipt('audio.ogg', 'audio/ogg; codecs=opus', b'OggS synthetic')
        calls = []
        def transcribe(path, name, mime):
            self.assertEqual(path.read_bytes(), b'OggS synthetic')
            self.assertEqual(mime, 'audio/ogg')
            calls.append(name)
            return 'Compare o preço de cimento.'
        def answer(config, history, question):
            self.assertTrue(has_attachment_context(history))
            self.assertTrue(any('Compare o preço de cimento.' in part.get('text', '') for item in history
                                if isinstance(item['content'], list) for part in item['content']))
            return 'Resultado'
        self.query('first', 'Transcreva', answer, transcribe=transcribe)
        self.query('second', 'Repita', answer, transcribe=transcribe)
        self.assertEqual(calls, ['audio.ogg'])
        def other(config, history, question):
            self.assertFalse(has_attachment_context(history))
            return 'Sem anexo'
        self.query('other', 'O que está no áudio?', other, sender='other', transcribe=transcribe)

    def test_tampered_attachment_is_not_sent(self):
        path = self.receipt('original.pdf', 'application/pdf', b'%PDF-original')
        path.write_bytes(b'%PDF-tampered')
        def answer(config, history, question):
            self.assertFalse(has_attachment_context(history))
            self.assertTrue(any('Não foi possível disponibilizar' in part.get('text', '') for item in history
                                if isinstance(item['content'], list) for part in item['content']))
            return 'Reenvie o arquivo'
        self.assertEqual(self.query('next', 'Leia o PDF', answer), 'Reenvie o arquivo')

    def test_old_media_is_lazy_and_reloaded_only_when_requested(self):
        self.receipt('original.pdf', 'application/pdf', b'%PDF-test')
        self.query('read', 'Leia o PDF', lambda *_: 'Li o documento.')
        calls = []
        def answer(config, history, question):
            calls.append(has_attachment_context(history))
            if len(calls) == 1:
                return {'kind': 'media_required', 'text': 'Preciso do documento.'}
            return 'Análise concluída'
        self.query('unrelated', 'Qual a previsão do tempo?', lambda c, h, q: self.assertFalse(has_attachment_context(h)) or 'Resposta')
        self.assertEqual(self.query('related', 'Calcule a quantidade', answer), 'Análise concluída')
        self.assertEqual(calls, [False, True])

    def test_latest_upload_remains_available_after_more_than_twelve_turns(self):
        self.receipt('original.pdf', 'application/pdf', b'%PDF-test')
        for index in range(15):
            self.query(f'other-{index}', 'Pergunta', lambda *_: 'Resposta')
        def answer(config, history, question):
            self.assertTrue(has_attachment_context(history))
            return 'Lido'
        self.assertEqual(self.query('last', 'Leia o documento novamente', answer), 'Lido')


if __name__ == '__main__':
    unittest.main()

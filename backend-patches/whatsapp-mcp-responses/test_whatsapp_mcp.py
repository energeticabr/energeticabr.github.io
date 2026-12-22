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
                          confirmation_command, confirm_proposal, automatic_launch_reply)


class ModelReplyTests(unittest.TestCase):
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

    def test_clarification_requires_an_actual_question(self):
        with self.assertRaisesRegex(RuntimeError, 'Clarification question missing'):
            parse_model_reply(self.response('clarification', 'O valor é R$ 915,00.'))

    def test_factual_answer_still_requires_successful_mcp_call(self):
        text = 'R$ 915,00'
        for calls in ((), ({'type': 'mcp_call', 'error': 'erro', 'output': 'falha'},)):
            with self.assertRaisesRegex(RuntimeError, 'MCP tool call not confirmed'):
                parse_model_reply(self.response('answer', text, *calls))
        self.assertEqual(parse_model_reply(self.response('answer', text, {'type': 'mcp_call', 'output': 'dados'})), text)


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
        message = proposal_response(self.bridge, event, cached, journal=self.journal)[0]
        self.assertEqual(message['type'], 'image')
        code = message['caption'].split()[-1].rstrip('.')
        return code

    def confirm(self, code, message_id='yes', command='confirmar'):
        return confirm_proposal(self.bridge, {**self.event, 'message_id': message_id}, command, code,
                                journal=self.journal)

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

    def test_unqualified_confirmation_after_intervening_question_is_not_applied(self):
        plan = {'kind': 'launch_edit', 'launch_id': 42, 'fields': {'QUANTIDADE': 3}, 'text': 'Proposta'}
        self.propose(plan)
        cached_answer({**self.event, 'message_id': 'other', 'text': 'Outra pergunta?'}, {},
                      answer=lambda *_: 'Outra resposta', journal=self.journal)
        self.assertIsNone(confirmation_command({**self.event, 'message_id': 'yes', 'text': 'Sim'},
                                               journal=self.journal))


if __name__ == '__main__':
    unittest.main()

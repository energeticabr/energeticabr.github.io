import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from whatsapp_mcp import UNAVAILABLE, cached_answer, parse_model_reply, route_whatsapp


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
                        {'replyId': 'confirm_yes'}, {'media': [{'path': 'example.pdf'}]}):
            self.assertIsNone(self.route({**self.payload, **changed}))
        self.assertEqual(self.calls, [])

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


if __name__ == '__main__':
    unittest.main()

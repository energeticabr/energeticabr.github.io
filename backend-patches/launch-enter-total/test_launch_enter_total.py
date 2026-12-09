"""Exercise launch price entry using the shared workflow and in-memory services."""
from decimal import Decimal, ROUND_HALF_UP
import os
from pathlib import Path
import sys
import unittest

runtime = Path(os.environ['LAUNCH_TOTAL_RUNTIME'])
sys.path[:0] = [str(runtime / 'worker'), str(runtime / 'tests')]
import test_workflow as fixtures
from workflow import NAVIGATION_BACK_ID


class LaunchEnterTotalTests(unittest.TestCase):
    def setUp(self):
        self.case = fixtures.WorkflowTests()
        self.case.setUp()
        self.addCleanup(self.case.doCleanups)
        event = fixtures.event('seed', 'text')
        self.key = fixtures.conversation_key(event)
        state = self.case.engine._new_state(event, self.key)
        state.update(flow='launch', stage='selecting_fields')
        state['fields']['TIPO DESPESA'] = 'MATERIAL'
        steps = self.case.engine._flow_config(state)['steps']
        state['step_index'] = next(i for i, step in enumerate(steps)
                                   if step['key'] == 'quantidade_lancamento')
        self.case.engine._prompt_next_or_summary(state, None)

    def open_price(self, quantity='2,5'):
        self.assertEqual(self.case.reply(quantity)['field'], 'valor_unitario_lancamento')
        button = next((item for item in self.last_message.get('actions', [])
                       if item['title'] == 'INDICAR VALOR TOTAL'), None)
        self.assertIsNotNone(button)
        return button['reply']

    @property
    def last_message(self):
        return self.case.messenger.sent[-1]

    @property
    def state(self):
        return self.case.state.load(self.key)[0]

    def test_total_excludes_freight_and_stores_the_regular_unit_price(self):
        button = self.open_price()
        self.case.reply('INDICAR VALOR TOTAL', reply_id=button)
        self.assertIn('VALOR TOTAL SEM FRETE', self.last_message['body'])
        self.assertNotIn('VALOR UNITÁRIO', self.state['fields'])
        result = self.case.reply('R$ 1.234,50')
        self.assertEqual(result['field'], 'tem_frete_lancamento')
        self.assertIn('ESSE LANÇAMENTO TEM FRETE?', self.last_message['prompt'])
        self.assertEqual(self.state['answers']['valor_unitario_lancamento'], '493,8')
        self.assertEqual(self.state['fields']['VALOR UNITÁRIO'], '493,8')
        self.assertNotIn('FRETE', self.state['fields'])
        self.assertEqual(self.case.reply(reply_id='choice:tem_frete_lancamento:1')['field'],
                         'frete_lancamento')
        self.case.reply('25,50')
        self.assertEqual(self.state['fields']['FRETE'], '25,5')
        self.assertEqual(self.state['fields']['VALOR UNITÁRIO'], '493,8')

    def test_repeating_quotient_keeps_enough_precision_for_the_total_in_cents(self):
        self.case.reply(reply_id=self.open_price('3'))
        self.assertEqual(self.case.reply('100')['field'], 'tem_frete_lancamento')
        unit = Decimal(self.state['fields']['VALOR UNITÁRIO'].replace(',', '.'))
        self.assertEqual((unit * 3).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP),
                         Decimal('100.00'))
        result = self.case.reply(reply_id='choice:tem_frete_lancamento:2')
        self.assertNotEqual(result.get('field'), 'frete_lancamento')
        self.assertEqual(self.state['fields']['FRETE'], '0')

    def test_returning_from_freight_opens_the_regular_unit_prompt(self):
        self.case.reply(reply_id=self.open_price('2'))
        self.assertEqual(self.case.reply('50')['field'], 'tem_frete_lancamento')
        self.case.reply(reply_id=NAVIGATION_BACK_ID)
        self.assertIn('QUAL É O VALOR UNITÁRIO?', self.last_message['body'])
        self.assertEqual(self.case.reply('20')['field'], 'tem_frete_lancamento')
        self.assertEqual(self.state['fields']['VALOR UNITÁRIO'], '20')

    def test_total_prompt_validates_input_and_back_returns_to_direct_unit_entry(self):
        button = self.open_price('5')
        self.case.reply(reply_id=button)
        for invalid in ('0', 'R$ -10,00', 'cinquenta'):
            self.assertEqual(self.case.reply(invalid)['status'], 'invalid_number')
            self.assertIn('VALOR TOTAL SEM FRETE', self.last_message['body'])
            self.assertNotIn('VALOR UNITÁRIO', self.state['fields'])
        self.case.reply(reply_id=NAVIGATION_BACK_ID)
        self.assertIn('QUAL É O VALOR UNITÁRIO?', self.last_message['body'])
        self.assertEqual(self.case.reply('12,50')['field'], 'tem_frete_lancamento')
        self.assertEqual(self.state['fields']['VALOR UNITÁRIO'], '12,5')

    def test_manual_unit_entry_follows_the_same_freight_flow(self):
        self.case.reply('4')
        self.assertEqual(self.case.reply('valor inválido')['status'], 'invalid_number')
        self.assertTrue(any(item['title'] == 'INDICAR VALOR TOTAL'
                            for item in self.last_message['actions']))
        self.assertEqual(self.case.reply('25')['field'], 'tem_frete_lancamento')
        self.assertEqual(self.state['fields']['VALOR UNITÁRIO'], '25')


if __name__ == '__main__':
    unittest.main()

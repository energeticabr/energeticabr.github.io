"""Exercise the complete grouped settlement with synthetic provisions."""
import unittest

import test_batch_review as fixtures


class GroupStageScopeTests(unittest.TestCase):
    def setUp(self):
        self.group = fixtures.BatchReviewTests()
        self.group.setUp()
        self.addCleanup(self.group.doCleanups)
        self.sp = self.group.h.sharepoint
        self.sp.options_by_key['etapa_baixa'].extend([
            {'id': 480, 'title': 'ESTRUTURA', 'value': 'ESTRUTURA'},
            {'id': 481, 'title': 'ACABAMENTO', 'value': 'ACABAMENTO'},
        ])

    def start(self, stages, selected=None):
        for item_id, stage in zip((11, 12, 13), stages):
            self.sp.items[item_id]['fields']['ETAPA'] = stage
        self.assertEqual(self.group.open().get('field'), 'description_review')
        submit = 'description_review_submit'
        if selected:
            submit += ':' + ','.join(str(item_id) for item_id in selected)
        self.assertEqual(self.group.h.reply(reply_id=submit).get('field'),
                         'data_pgto_efetuado_baixa')
        self.group.h.reply(reply_id='date_today')
        self.group.choose_value('ENERGÉTICA - CAIXA')
        return self.group.h.reply(reply_id='description_observation_blank')

    def choose(self, value):
        return self.group.choose_value(value)

    def finish(self, result, stages, launch=False):
        self.assertEqual(result.get('field'), 'submeter_lancamentos', result)
        self.group.no_writes()
        result = self.choose('SIM' if launch else 'NÃO')
        if result.get('status') == 'awaiting_attachment_decision':
            result = self.group.h.reply('NÃO')
        self.assertEqual(result.get('status'), 'awaiting_confirmation', result)
        self.assertEqual(self.group.h.reply('SIM').get('status'), 'completed')
        self.assertEqual([self.sp.items[i]['fields']['ETAPA'] for i in (11, 12, 13)], stages)
        self.assertNotIn('ETAPA', self.sp.items[14]['fields'])
        launches = [item['fields']['ETAPA'] for item in self.sp.items.values()
                    if item['target_list'] == 'LANCAMENTOS']
        self.assertCountEqual(launches, stages if launch else [])

    def test_shared_stage_for_all_blank_rows(self):
        result = self.start((None, '', '  '))
        self.assertEqual(result.get('field'), 'description_stage_scope')
        self.assertEqual(self.choose('all').get('field'), 'etapa_baixa')
        self.finish(self.choose('FUNDAÇÃO'), ['FUNDAÇÃO'] * 3)

    def test_shared_stage_preserves_already_populated_rows(self):
        result = self.start(('ACABAMENTO', None, ''))
        self.assertEqual(result.get('field'), 'description_stage_scope')
        self.assertEqual(self.group.state()['fields']['ID PROVISÃO'], '12')
        self.assertEqual(self.choose('all').get('field'), 'etapa_baixa')
        self.finish(self.choose('FUNDAÇÃO'), ['ACABAMENTO', 'FUNDAÇÃO', 'FUNDAÇÃO'], launch=True)

    def test_individual_stage_prompts_once_per_blank_row(self):
        result = self.start((None, 'ESTRUTURA', None))
        self.assertEqual(result.get('field'), 'description_stage_scope')
        self.assertEqual(self.choose('individual').get('field'), 'etapa_baixa')
        self.assertEqual(self.group.state()['fields']['ID PROVISÃO'], '11')
        self.assertEqual(self.choose('FUNDAÇÃO').get('field'), 'etapa_baixa')
        self.assertEqual(self.group.state()['fields']['ID PROVISÃO'], '13')
        self.finish(self.choose('ACABAMENTO'), ['FUNDAÇÃO', 'ESTRUTURA', 'ACABAMENTO'], launch=True)

    def test_single_missing_stage_skips_scope_question(self):
        result = self.start(('ESTRUTURA', None, 'ACABAMENTO'))
        self.assertEqual(result.get('field'), 'etapa_baixa')
        self.finish(self.choose('FUNDAÇÃO'), ['ESTRUTURA', 'FUNDAÇÃO', 'ACABAMENTO'])

    def test_all_populated_skips_both_questions(self):
        stages = ['ESTRUTURA', 'ACABAMENTO', 'FUNDAÇÃO']
        self.finish(self.start(stages), stages)

    def test_individual_three_blank_rows(self):
        result = self.start((None, None, None))
        self.assertEqual(result.get('field'), 'description_stage_scope')
        result = self.choose('individual')
        for item_id, stage in ((11, 'ESTRUTURA'), (12, 'FUNDAÇÃO'), (13, 'ACABAMENTO')):
            self.assertEqual(result.get('field'), 'etapa_baixa')
            self.assertEqual(self.group.state()['fields']['ID PROVISÃO'], str(item_id))
            result = self.choose(stage)
        self.finish(result, ['ESTRUTURA', 'FUNDAÇÃO', 'ACABAMENTO'])

    def test_only_selected_pending_rows_receive_shared_stage(self):
        result = self.start((None, None, None), selected=(11, 13))
        self.assertEqual(result.get('field'), 'description_stage_scope')
        self.assertEqual(self.choose('all').get('field'), 'etapa_baixa')
        result = self.choose('FUNDAÇÃO')
        self.assertEqual(result.get('field'), 'submeter_lancamentos')
        result = self.choose('NÃO')
        if result.get('status') == 'awaiting_attachment_decision':
            result = self.group.h.reply('NÃO')
        self.assertEqual(result.get('status'), 'awaiting_confirmation')
        self.assertEqual(self.group.h.reply('SIM').get('status'), 'completed')
        self.assertEqual([self.sp.items[i]['fields']['ETAPA'] for i in (11, 12, 13)],
                         ['FUNDAÇÃO', None, 'FUNDAÇÃO'])
        self.assertIsNone(self.sp.items[12]['fields']['DATA PGTO EFETUADO'])


if __name__ == '__main__':
    unittest.main()

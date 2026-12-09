"""Exercise the shared asset workflow against in-memory SharePoint and chat."""
import copy
import os
from pathlib import Path
import sys
import unittest

runtime = Path(os.environ['ASSET_ITEM_RUNTIME'])
sys.path[:0] = [str(runtime / 'worker'), str(runtime), str(runtime / 'tests')]
import test_workflow as fixtures

PARENT = 'fixed_asset_registration'
CHILD = 'fixed_asset_product_registration'
ITEM = 'item_imobilizado'
CREATE = 'register_fixed_asset_item'
TITLE = '➕ CADASTRAR ITEM IMOBILIZADO'


class AssetItemTests(unittest.TestCase):
    def setUp(self):
        case = fixtures.WorkflowTests()
        case.setUp()
        self.addCleanup(case.doCleanups)
        self.engine, self.sp, self.store, self.messenger = (
            case.engine, case.sharepoint, case.state, case.messenger)
        case.config['limits']['inactivity_expiration_enabled'] = False
        case.config['limits']['attachment_restart_on_inactivity_enabled'] = False
        self.state = self.engine._new_state({
            'sender': 'qa', 'conversation_id': 'qa', 'message_id': 'seed',
            'phone_number_id': 'portal-admin',
        }, 'asset-item-qa')
        self.count = 0
        self.sp.options_by_key.update({
            ITEM: [{'id': i, 'title': f'{i} - ITEM FICTÍCIO {i}', 'value': f'ITEM FICTÍCIO {i}'}
                   for i in range(1, 31)],
            'grupo_produto_imobilizado': [{'id': 8, 'title': 'FERRAMENTAS', 'value': 'FERRAMENTAS'}],
            'funcao_produto_imobilizado': [{'id': 9, 'title': 'COMPRESSÃO', 'value': 'COMPRESSÃO'}],
            'grupo_imobilizado_lancamento': [{'id': 8, 'title': 'FERRAMENTAS', 'value': 'FERRAMENTAS'}],
        })
        self.state.update(flow=PARENT, stage='selecting_fields', step_index=0,
                          idempotency_token='parent-token',
                          attachments=[{'object_name': 'qa/photo.jpg', 'sharepoint_name': 'foto.jpg'}])

    def open(self):
        return self.engine._prompt_next_or_summary(self.state, None)

    def etag(self):
        return self.store.load(self.state['key'])[1]

    def reply(self, reply='', text=''):
        self.count += 1
        return self.engine._handle_text({
            'kind': 'text', 'message_id': f'qa-{self.count}', 'reply_id': reply, 'text': text,
        }, self.state, self.etag())

    def assert_create_first(self):
        options = next(message['options'] for message in reversed(self.messenger.sent)
                       if 'options' in message)
        self.assertEqual((options[0]['id'], options[0]['title']), (CREATE, TITLE))
        self.assertEqual(sum(option['id'] == CREATE for option in options), 1)

    def start_child(self):
        self.reply(CREATE)
        self.assertEqual(self.state['flow'], CHILD)
        self.assertEqual(self.engine._current_step(self.state)['key'], 'grupo_produto_imobilizado')

    def test_first_option_with_filter_clear_refresh_and_more(self):
        self.open()
        self.assert_create_first()
        self.engine._send_next_option_page(self.state, self.etag())
        self.assert_create_first()
        for reply, query in [('filter_query', 'FICTÍCIO 3'), ('filter_query', 'SEM RESULTADO'),
                             ('filter_clear', ''), ('refresh_options', '')]:
            with self.subTest(reply=reply, query=query):
                self.reply(reply, query)
                self.assert_create_first()

    def test_empty_catalog_can_open_registration(self):
        self.sp.options_by_key[ITEM] = []
        self.open()
        self.assert_create_first()
        self.start_child()

    def test_preexisting_poll_keeps_create_on_next_page(self):
        self.open()
        pagination = self.state['option_pagination']
        for key in ('terminal_options_first', 'terminal_options'):
            pagination['step'].pop(key, None)
        self.state['options'] = [option for option in self.state['options'] if option['id'] != CREATE]
        pagination['options'] = [option for option in pagination['options'] if option['id'] != CREATE]
        self.engine._send_next_option_page(self.state, self.etag())
        self.assert_create_first()
        self.start_child()

    def test_existing_item_selects_without_creating_anything(self):
        self.open()
        self.reply(f'choice:{ITEM}:2')
        self.assertEqual(self.state['fields']['ITEM'], 'ITEM FICTÍCIO 2')
        self.assertEqual(self.sp.items, {})

    def test_back_restores_parent_without_saving(self):
        self.open()
        attachments = copy.deepcopy(self.state['attachments'])
        self.start_child()
        self.engine._navigate_back(self.state, self.etag())
        self.assertEqual(self.state['flow'], PARENT)
        self.assertEqual(self.state['attachments'], attachments)
        self.assertNotIn('ITEM', self.state['fields'])
        self.assert_create_first()
        self.assertEqual(self.sp.items, {})

    def test_confirmation_selects_new_item_and_preserves_parent(self):
        self.open()
        attachments = copy.deepcopy(self.state['attachments'])
        self.start_child()
        self.reply(CREATE)
        self.assertEqual(self.state['flow'], CHILD)
        self.reply('choice:grupo_produto_imobilizado:8')
        self.reply(CREATE, TITLE)
        self.reply(f'choice:{ITEM}:2', 'ITEM FICTÍCIO 2')
        self.reply('option_next')
        self.reply('refresh_options')
        self.reply('filter_clear')
        self.reply('filter_query', 'BUSCA ANTIGA')
        self.assertNotIn('IMOBILIZADO', self.state['fields'])
        self.reply(text='ITEM NOVO FICTÍCIO')
        response = self.reply('choice:funcao_produto_imobilizado:9')
        if response['status'] == 'awaiting_attachment_decision':
            self.reply('finish_attachments')
        self.assertEqual(self.state['stage'], 'awaiting_confirmation')
        self.assertEqual(self.sp.items, {})
        result = self.reply('confirm_yes')
        self.assertTrue(result['financial_catalog_registered'])
        self.assertEqual(self.state['flow'], PARENT)
        self.assertEqual(self.state['fields']['ITEM'], 'ITEM NOVO FICTÍCIO')
        self.assertEqual(self.state['selections'][ITEM]['source_values']['GRUPOIMOBILIZADO'], 'FERRAMENTAS')
        self.assertEqual(self.state['selections'][ITEM]['source_values']['FUNCAO'], 'COMPRESSÃO')
        self.assertEqual(self.state['attachments'], attachments)
        self.assertEqual(self.state['idempotency_token'], 'parent-token')
        self.assertEqual(result['field'], 'grupo_imobilizado_lancamento')
        self.assertEqual(len(self.sp.items), 1)
        self.assertEqual(next(iter(self.sp.items.values()))['target_list'], 'CADASTROIMOBILIZADO')

    def test_nested_group_returns_through_product_to_original_item_question(self):
        self.open()
        self.start_child()
        self.reply('financial_catalog_create')
        self.assertEqual(self.state['flow'], 'fixed_asset_group_registration')
        response = self.reply(text='GRUPO NOVO FICTÍCIO')
        if response['status'] == 'awaiting_attachment_decision':
            self.reply('finish_attachments')
        self.assertTrue(self.reply('confirm_yes')['financial_catalog_registered'])
        self.assertEqual(self.state['flow'], CHILD)
        self.assertEqual(self.state['fields']['GRUPOIMOBILIZADO'], 'GRUPO NOVO FICTÍCIO')
        self.assertEqual(self.state['embedded_return']['state']['flow'], PARENT)


if __name__ == '__main__':
    unittest.main()

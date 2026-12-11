"""Trancid settlement keeps the operator on the order and employees on the lines."""
import copy
import os
import unittest

if not os.getenv('ENERGETICA_BACKEND_TEST_ROOT'):
    raise unittest.SkipTest('Requires an isolated backend source snapshot')

import test_swile
import test_parent_fanout as files
from test_scoped_fanout import ScopedFanoutTests
from payroll_row_attachments import propagate


class TrancidSettlementTests(unittest.TestCase):
    def ready(self, supplier='TRANCID'):
        fixture = test_swile.SwileSettlementTests().ready()
        fixture.client.items['DESCRITIVOPROVISAO', 7]['FORNECEDOR'] = supplier
        fixture.state['provision_description']['parent']['FORNECEDOR'] = supplier
        client = fixture.client
        ensure_item = client.ensure_item

        def ensure(token, fields, target_list=None, **options):
            key_field = options.get('idempotency_field')
            return ensure_item(token, {**fields, key_field: token}, target_list=target_list, **options)

        def find(token, target_list, idempotency_field):
            item_id = client.tokens.get((target_list, token))
            if item_id is not None:
                return {'Id': item_id, idempotency_field: token}
            return None

        client.ensure_item = ensure
        client._find_item = find
        return fixture

    def test_retry_keeps_one_trancid_order_and_individual_launches(self):
        fixture = self.ready()
        fixture.client.fail_before_child = 12
        self.assertEqual(fixture.commit()['status'], 'submission_failed')
        result = fixture.commit()
        self.assertEqual(result['status'], 'completed', result)
        [(order_id, order)] = fixture.created('NOTASPENDENTES')
        self.assertEqual(order['FORNECEDOR'], 'TRANCID')
        launches = fixture.created('LANCAMENTOS')
        self.assertEqual(len(launches), 4)
        for launch_id, launch in launches:
            child = fixture.client.items['PROVISÃO PGTOS', int(launch['IDPGTOAGENDADO'])]
            self.assertEqual(launch['FORNECEDOR'], child['FORNECEDOR'])
            self.assertEqual(int(launch['AGRUPAR']), order_id)
            self.assertEqual(int(child['IDLANCAMENTOS']), launch_id)

    def test_new_homogeneous_order_uses_trancid_and_frozen_order_is_preserved(self):
        fixture = self.ready()
        group = fixture.state['provision_description']
        for row in group['original_children']:
            row['FORNECEDOR'] = 'Employee'
        for entry in group['entries']:
            entry['fields']['FORNECEDOR'] = 'Employee'
        fixture.engine._description_existing_order = lambda group, token: None
        [new_plan] = fixture.engine._description_order_plan(group)
        self.assertEqual(new_plan['fields']['FORNECEDOR'], 'TRANCID')
        old_plan = copy.deepcopy(new_plan)
        old_plan['fields']['FORNECEDOR'] = 'Employee'
        group['journal'] = {'order_plan': [old_plan]}
        self.assertEqual(fixture.engine._description_order_plan(group), [old_plan])
        group.pop('journal')
        fixture.engine._description_existing_order = lambda group, token: {
            'item_id': 50, 'fields': old_plan['fields'], 'etag': 'version',
        }
        self.assertEqual(fixture.engine._description_order_plan(group), [old_plan])

    def test_unrecognized_mixed_owner_is_still_rejected(self):
        fixture = self.ready('Other supplier')
        self.assertEqual(fixture.commit()['status'], 'submission_failed')
        self.assertFalse(fixture.created('NOTASPENDENTES'))
        self.assertFalse(fixture.created('LANCAMENTOS'))


class TrancidAttachmentTests(ScopedFanoutTests):
    def set_up_trancid_order(self):
        self.client.items[files.PARENT, 7]['FORNECEDOR'] = 'TRANCID'
        self.client.items[files.ORDER, 50]['FORNECEDOR'] = 'TRANCID'
        self.parent_owner = copy.deepcopy(self.client.items[files.PARENT, 7])
        self.client.items[files.CHILD, 12]['IDPEDIDO'] = '50'
        self.client.items[files.LAUNCH, 61]['AGRUPAR'] = '50'

    def test_parent_receipt_reaches_shared_trancid_order(self):
        self.set_up_trancid_order()
        self.sync(expected_owners=self.owners)
        self.assertIn(b'parent proof', self.client.files[files.ORDER, 50].values())
        self.assertIn(b'parent proof', self.client.files[files.LAUNCH, 60].values())

    def test_row_receipt_reaches_trancid_order_after_verifying_parent(self):
        self.set_up_trancid_order()
        self.client.verify_item = lambda ident, fields, names, target_list=None: {
            'fields': all(str(self.client.items[target_list, ident].get(key)) == str(value)
                          for key, value in fields.items()),
            'attachments': set(names) <= set(self.client.files[target_list, ident]),
        }
        child = copy.deepcopy(self.client.items[files.CHILD, 11])
        self.client.files[files.CHILD, 11]['receipt.pdf'] = b'row proof'
        propagate(self.client, 11, child, {}, parent=7)
        self.assertIn(b'row proof', self.client.files[files.ORDER, 50].values())

    def test_trancid_order_with_incompatible_parent_is_rejected(self):
        self.client.items[files.ORDER, 50]['FORNECEDOR'] = 'TRANCID'
        with self.assertRaises(RuntimeError):
            self.sync(expected_owners=self.owners)
        self.assertFalse(self.client.uploads)

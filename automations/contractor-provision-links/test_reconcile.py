import copy
import unittest

from run import *


class FakeStore:
    def __init__(self):
        self.data = {
            PARENT: {'7': {'Id':'7','FILIAL':'Xavante',CONTRACT:'237',PARTIAL:'98'}},
            CONTRACTS: {'237': {'Id':'237','FILIAL':'Xavante'}},
            PARTIALS: {'98': {'Id':'98','NUMEROCONTRATO':'237'}},
            CHILD: {
                '11': {'Id':'11','DESCRITIVOPROVISAO':'7','STATUS':'PAGAMENTO EFETUADO','PGTOAGENDADO':'PAGO',
                       'DATAPGTOEFETUADO':'2026-12-17','IDPEDIDO':'625','IDLANCAMENTOS':'3959'},
                '12': {'Id':'12','DESCRITIVOPROVISAO':'7','STATUS':'PAGAMENTO PREVISTO'},
            },
            ORDER: {'625': {'Id':'625','FILIAL':'Xavante'}},
            LAUNCH: {'3959': {'Id':'3959','Title':'Xavante','AGRUPAR':'625','IDPGTOAGENDADO':'11'}},
        }
        self.writes = []
        self.fail = False
        self.legacy = {}

    def collection(self, title, fields, filter_field=None, value=None):
        return [copy.deepcopy(row) for row in self.data[title].values() if not filter_field or row.get(filter_field)==value]

    def read(self, title, item_id, fields):
        return copy.deepcopy(self.data[title][str(item_id)]), '"1"'

    def patch(self, title, item_id, current, etag, fields):
        if same(current,fields):
            return
        if self.fail and title == LAUNCH:
            raise RuntimeError('offline')
        self.data[title][str(item_id)].update(fields)
        self.writes.append((title,str(item_id),fields))

    def legacy_links(self):
        return self.legacy

    def settle_second(self):
        self.data[CHILD]['12'].update(STATUS='PAGAMENTO EFETUADO',PGTOAGENDADO='PAGO',DATAPGTOEFETUADO='2026-12-17',
                                      IDPEDIDO='626',IDLANCAMENTOS='3960')
        self.data[ORDER]['626']={'Id':'626','FILIAL':'Xavante'}
        self.data[LAUNCH]['3960']={'Id':'3960','Title':'Xavante','AGRUPAR':'626','IDPGTOAGENDADO':'12'}


class ReconciliationTest(unittest.TestCase):
    def test_partial_then_full_and_no_duplicate(self):
        store = FakeStore()
        self.assertEqual(reconcile(store)['transferredOrders'],1)
        self.assertEqual(store.data[PARENT]['7'][CONTRACT],'237')
        self.assertEqual(store.data[ORDER]['625'][CONTRACT],'237')
        self.assertEqual(store.data[LAUNCH]['3959'][PARTIAL],'98')
        store.settle_second()
        self.assertEqual(reconcile(store)['clearedDescriptives'],1)
        self.assertEqual(store.data[PARENT]['7'][CONTRACT],'')
        self.assertEqual(store.data[ORDER]['626'][PARTIAL],'98')
        count=len(store.writes)
        self.assertEqual(reconcile(store)['linkedDescriptives'],0)
        self.assertEqual(len(store.writes),count)

    def test_interrupted_write_retries(self):
        store=FakeStore()
        store.settle_second()
        store.fail=True
        self.assertTrue(reconcile(store)['errors'])
        self.assertEqual(store.data[PARENT]['7'][CONTRACT],'237')
        store.fail=False
        self.assertEqual(reconcile(store)['clearedDescriptives'],1)

    def test_wrong_reverse_reference_and_legacy_contract_block_transfer(self):
        for conflict in ('reverse','legacy'):
            store=FakeStore()
            if conflict=='reverse':
                store.data[LAUNCH]['3959']['IDPGTOAGENDADO']='99'
            else:
                store.legacy={'3959':{'999'}}
            self.assertTrue(reconcile(store)['conflicts'])
            self.assertFalse(store.writes)

    def test_read_only(self):
        store=FakeStore()
        reconcile(store,False)
        self.assertFalse(store.writes)


if __name__ == '__main__':
    unittest.main()

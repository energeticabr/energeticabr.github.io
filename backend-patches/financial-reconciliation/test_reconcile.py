import unittest

from reconcile import Planner, FIELDS, PROVISION, unique_subset, cents


class ReconciliationTests(unittest.TestCase):
    def setUp(self):
        self.data = {name: [] for name in FIELDS}
        self.data['FORNECEDORES'] = [{'Id': 1, 'Title': 'UEL AREIAS'}]
        self.data['NOTASPENDENTES'] = [{'Id': 581, 'FORNECEDOR': 'UEL AREIAS', 'VALORTOTAL': '820', 'DATAPEDIDO': '2026-11-23', 'FORMAPGTO': 'ENERGÉTICA SICOOB'}]
        self.data['LANCAMENTOS'] = [{'Id': 3879, 'AGRUPAR': '581', 'field_5': 'UEL AREIAS', 'field_8': 8, 'field_9': 45, 'field_10': 460, 'field_2': '2026-11-20', 'field_3': '2026-11-20', 'field_4': '2026-11-23', 'field_14': 'ENERGÉTICA SICOOB'}]
        self.data['DDAS SICOOB'] = [
            {'Id': 12, 'Title': 'UEL AREIAS TRANSPORTES E SERVICOS LTDA', 'VALOR_PAGAMENTO': 360, 'VENCIMENTO': '2026-11-20', 'EMISSAO': '2026-10-21', 'STATUS_DDA': 'Pago'},
            {'Id': 13, 'Title': 'UEL TRANSPORTES LTDA', 'VALOR_PAGAMENTO': 460, 'VENCIMENTO': '2026-11-20', 'EMISSAO': '2026-10-21', 'STATUS_DDA': 'Pago'},
        ]
        self.data['MOVIMENTACOESFINANCEIRAS'] = [
            {'Id': 78, 'ORIGEMMOVIMENTACAO': 'SICOOB', 'OPERACAO': 'DÉBITO', 'VALOR': '360,00', 'DATAPAGAMENTO': '2026-11-23', 'RAZAOSOCIALRECEBEDOR': 'UEL AREIAS', 'CONTAPAGADORA': '628395'},
            {'Id': 79, 'ORIGEMMOVIMENTACAO': 'SICOOB', 'OPERACAO': 'DÉBITO', 'VALOR': '460,00', 'DATAPAGAMENTO': '2026-11-23', 'RAZAOSOCIALRECEBEDOR': 'UEL TRANSPORTES', 'CONTAPAGADORA': '628395'},
        ]

    def test_exact_group_and_no_arbitrary_subset(self):
        self.assertEqual(unique_subset([360, 460], 820, lambda v: v), (360, 460))
        self.assertIsNone(unique_subset([360, 460, 820], 820, lambda v: v))
        self.assertEqual(cents('1.200,05'), 120005)

    def test_dda_and_bank_groups(self):
        plans = Planner(self.data, []).plan()
        self.assertEqual({(p['kind'], p['source']['Id'], p['target']) for p in plans}, {('DDA/pedido', 12, 581), ('DDA/pedido', 13, 581), ('Sicoob/pedido', 78, 581), ('Sicoob/pedido', 79, 581)})

    def test_preserve_provision_link_and_report_underprovision(self):
        self.data['DESCRITIVOPROVISAO'] = [{'Id': 44, 'FORNECEDOR': 'UEL AREIAS', 'VALORTOTAL': '720', 'DATAPREVISTOPGTO': '2026-11-20', 'FORMAPGTO': 'ENERGÉTICA SICOOB'}]
        self.data['PROVISÃO PGTOS'] = [{'Id': 370, 'DESCRITIVOPROVISAO': '44', 'QTD': '8', 'VALORTOTAL': '45', 'FRETE': '360'}]
        for d in self.data['DDAS SICOOB']:
            d[PROVISION] = '44'
        planner = Planner(self.data, [])
        self.assertFalse(any(p['kind'].startswith('DDA') for p in planner.plan()))
        self.assertEqual(planner.issues[0]['amount'], 82000)

    def test_pending_dda_group_links_to_provision(self):
        self.data['NOTASPENDENTES'] = []
        self.data['LANCAMENTOS'] = []
        self.data['DESCRITIVOPROVISAO'] = [{'Id': 44, 'FORNECEDOR': 'UEL AREIAS', 'VALORTOTAL': '820', 'DATAPREVISTOPGTO': '2026-11-20', 'FORMAPGTO': 'ENERGÉTICA SICOOB'}]
        self.data['PROVISÃO PGTOS'] = [{'Id': 370, 'DESCRITIVOPROVISAO': '44', 'QTD': '8', 'VALORTOTAL': '45', 'FRETE': '460'}]
        for dda in self.data['DDAS SICOOB']:
            dda['STATUS_DDA'] = 'Agendado'
        result = Planner(self.data, []).plan()
        self.assertEqual({(p['kind'], p['source']['Id'], p['target']) for p in result}, {('DDA/provisão', 12, 44), ('DDA/provisão', 13, 44)})

    def test_fiscal_matching_exact_identity_date_and_total(self):
        self.data['FORNECEDORES'][0]['DOCUMENTOFORNECEDOR'] = '07.604.323/0001-33'
        note = {'Id': 10, 'Title': 'UEL AREIAS', 'DIRECAO': 'ENTRADA', 'SITUACAO': 'AUTORIZADA', 'STATUS_IMPORTACAO': 'XML_COMPLETO', 'CNPJ_FORNECEDOR': '07604323000133', 'DATA_EMISSAO': '2026-11-20', 'VALOR_TOTAL_NOTA': 820}
        plan = Planner(self.data, [note]).plan()
        self.assertEqual([(p['source']['Id'], p['target']) for p in plan if p['kind'] == 'NF/pedido'], [(10, 581)])
        self.assertFalse(any(p['kind'] == 'NF/pedido' for p in Planner(self.data, [note, {**note, 'Id': 11}]).plan()))


if __name__ == '__main__':
    unittest.main()

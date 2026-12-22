import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import reconcile
from reconcile import Planner, FIELDS, PROVISION, unique_subset, cents, event_key, render_email, notify, movement_issues, movement_outbox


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

    def test_bank_receiver_cnpj_matches_invoice_key_with_different_supplier_name(self):
        self.data['NOTASPENDENTES'][0]['FORNECEDOR'] = 'ML COMERCIO CIMENTO'
        self.data['LANCAMENTOS'][0].update(field_5='ML COMERCIO CIMENTO', field_16='NF-e nº 18030 · Chave 31261239276203000140550010000180301779081144')
        self.data['MOVIMENTACOESFINANCEIRAS'] = [dict(self.data['MOVIMENTACOESFINANCEIRAS'][0], VALOR='820,00', RAZAOSOCIALRECEBEDOR='BARRETO CIMENTOS', DOCUMENTORECEBEDOR='39276203000140')]
        plans = Planner(self.data, []).plan()
        self.assertEqual([(p['source']['Id'], p['target']) for p in plans if p['kind'] == 'Sicoob/pedido'], [(78, 581)])
        self.data['MOVIMENTACOESFINANCEIRAS'][0]['DOCUMENTORECEBEDOR'] = '39276203000221'
        self.assertFalse(any(p['kind'] == 'Sicoob/pedido' for p in Planner(self.data, []).plan()))

    def test_unmatched_movements_are_reported_and_existing_links_removed_from_outbox(self):
        first, second = self.data['MOVIMENTACOESFINANCEIRAS']
        third = {**second, 'Id': 80, 'SICOOB_PEDIDOS_ADICIONAIS': '581,582'}
        fourth = {**second, 'Id': 81, 'SICOOB_SEM_VINCULACAO_REGULAR': True}
        fifth = {**second, 'Id': 82, 'IDPEDIDO': 581}
        rows = [first, second, third, fourth, fifth]
        issues = movement_issues(rows, {78})
        self.assertEqual([e['source'] for e in issues], [79])
        self.assertIn('Movimento 79', render_email(issues))
        self.assertIn('Pedido sem vínculo', render_email(issues))
        initial = movement_outbox({}, rows)
        self.assertEqual({e['source'] for e in initial.values()}, {78, 79})
        first['IDPEDIDO'] = 581
        second['SICOOB_SEM_VINCULACAO_REGULAR'] = True
        self.assertEqual(movement_outbox(initial, rows), {})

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


class EmailTests(unittest.TestCase):
    def setUp(self):
        self.dda = {'kind': 'DDA/provisão', 'source': 148, 'target': [90, 91], 'supplier': 'UEL AREIAS', 'amount': 82000,
                    'detail': 'Vencimento 2027-01-15; provisão 720.00; DDAs vinculados 820.00. Conferir diferença.'}
        self.sicoob = {'kind': 'Sicoob/pedido', 'source': 6, 'target': 463, 'supplier': 'RAFAEL & CIA', 'amount': 75000,
                       'date': '2026-10-27', 'detail': 'Pagamento 2026-10-27; conta, favorecido e soma exata', 'status': 'pendente (RuntimeError)'}
        self.invoice = {'kind': 'NF/pedido', 'source': 138, 'target': 161, 'supplier': '<Fornecedor>', 'amount': 423800,
                        'date': '2026-07-23', 'detail': 'Emissor, data/documento e soma fiscal exata', 'status': 'pendente (RuntimeError)'}

    def test_three_separate_tables_with_local_dates_currency_and_status(self):
        body = render_email([self.dda, self.sicoob, self.invoice])
        self.assertEqual(body.count('<table '), 3)
        dda, sicoob, invoice = body.split('<h3')[1:]
        self.assertIn('Discrepâncias DDA (1)', dda)
        self.assertIn('DDA 90, 91', dda)
        self.assertIn('Provisão 148', dda)
        self.assertIn('15/01/2027', dda)
        self.assertIn('DDA: R$ 820,00', dda)
        self.assertIn('Provisão: R$ 720,00', dda)
        self.assertIn('Dif.: R$ 100,00', dda)
        self.assertIn('Pendente de revisão', dda)
        self.assertNotIn('RAFAEL', dda)
        self.assertIn('Discrepâncias SICOOB (1)', sicoob)
        self.assertIn('Movimento 6', sicoob)
        self.assertIn('Pedido 463', sicoob)
        self.assertIn('RAFAEL &amp; CIA', sicoob)
        self.assertIn('27/10/2026', sicoob)
        self.assertIn('R$ 750,00', sicoob)
        self.assertIn('pendente (RuntimeError)', sicoob)
        self.assertNotIn('Nota fiscal 138', sicoob)
        self.assertIn('Discrepâncias NF-e (1)', invoice)
        self.assertIn('Nota fiscal 138', invoice)
        self.assertIn('&lt;Fornecedor&gt;', invoice)
        self.assertIn('R$ 4.238,00', invoice)
        self.assertNotIn('<Fornecedor>', body)

    def test_empty_tables_and_technical_failure_remain_visible(self):
        technical = {'kind': 'Falha técnica da conciliação', 'source': 'inventário', 'target': 'SharePoint',
                     'amount': 0, 'detail': 'HTTPError', 'status': 'execução interrompida antes da gravação'}
        body = render_email([technical])
        self.assertEqual(body.count('<table '), 3)
        self.assertEqual(body.count('Nenhuma nova discrepância nesta execução.'), 3)
        self.assertIn('Falhas técnicas', body)
        self.assertIn('HTTPError', body)

    def test_notify_uses_tables_without_resending_confirmed_discrepancies(self):
        class Bridge:
            calls = []

            def call(self, request):
                self.calls.append(request)
                return {'status': 'sent'}

        new_dda = {**self.dda, 'expected_amount': 72000, 'date': '2027-01-15'}
        self.assertEqual(event_key(self.dda), event_key(new_dda))
        journal = {event_key(self.dda): 'sent'}
        with TemporaryDirectory() as temp, patch.object(reconcile, 'STATE', Path(temp)):
            bridge = Bridge()
            self.assertEqual(notify(bridge, [new_dda, self.sicoob, self.invoice], journal), 2)
            self.assertEqual(len(bridge.calls), 1)
            body = bridge.calls[0]['html']
            self.assertEqual(body.count('<table '), 3)
            self.assertNotIn('UEL AREIAS', body)
            self.assertIn('RAFAEL &amp; CIA', body)
            self.assertIn('Nota fiscal 138', body)
            self.assertEqual(notify(bridge, [new_dda, self.sicoob, self.invoice], journal), 0)
            self.assertEqual(len(bridge.calls), 1)

    def test_successful_links_do_not_trigger_or_appear_in_alerts(self):
        class Bridge:
            def __init__(self):
                self.calls = []

            def call(self, request):
                self.calls.append(request)
                return {'status': 'sent'}

        resolved = [{**self.sicoob, 'status': 'linked'},
                    {**self.invoice, 'status': 'already_linked'},
                    {**self.dda, 'status': 'linked'}]
        with TemporaryDirectory() as temp, patch.object(reconcile, 'STATE', Path(temp)):
            bridge, journal = Bridge(), {}
            self.assertEqual(notify(bridge, resolved, journal), 0)
            self.assertEqual(bridge.calls, [])
            self.assertEqual(journal, {})
            self.assertFalse((Path(temp) / 'notifications.json').exists())

            self.assertEqual(notify(bridge, [*resolved, self.dda], journal), 1)
            self.assertEqual(len(bridge.calls), 1)
            body = bridge.calls[0]['html']
            self.assertIn('Discrepâncias DDA (1)', body)
            self.assertIn('Discrepâncias SICOOB (0)', body)
            self.assertIn('Discrepâncias NF-e (0)', body)
            self.assertNotIn('Movimento 6', body)
            self.assertNotIn('Nota fiscal 138', body)
            self.assertEqual(journal, {event_key(self.dda): 'sent'})


if __name__ == '__main__':
    unittest.main()

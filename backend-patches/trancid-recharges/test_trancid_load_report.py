from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import call, patch
from urllib.parse import urlencode

import trancid_portal_adapter as adapter
from trancid_recharges import Service, handle_portal


HEAD = 'DATA: 03/12/2026\nEXTRATO DE CARGA\nHORA: 12:38:54\nTITULAR: ENERGETICA'
EMPTY = 'NÃO EXISTEM DADOS PARA SEREM IMPRESSOS'


class LoadReportTests(unittest.TestCase):
    def test_uses_only_carried_out_credit_and_keeps_distinct_orders_on_same_date(self):
        first = 'PEDIDO: 787201                  DATA: 06/11/2026'
        second = 'PEDIDO : 787202                 DATA : 06/11/2026'
        report = f'''{HEAD}
{first}
CARTÕES CARREGADOS
{HEAD}
{first}
CARTÕES CARREGADOS
Nº DE CARTÕES CARREGADOS: 2
VALOR TOTAL CARREGADO: R$1.220,50
CARTÕES NÃO CARREGADOS
VALOR TOTAL NÃO CARREGADO: R$104,25
{second}
CARTÕES CARREGADOS
VALOR TOTAL CARREGADO: R$50,00
CARTÕES NÃO CARREGADOS
{EMPTY}
PEDIDO: 787300                   DATA: 10/11/2026
CARTÕES CARREGADOS
{EMPTY}
CARTÕES NÃO CARREGADOS
VALOR TOTAL NÃO CARREGADO: R$110,00
'''
        self.assertEqual(adapter.parse_load_report(report, '2026-11'), [
            {'date': '2026-11-06', 'amountCents': 5000},
            {'date': '2026-11-06', 'amountCents': 122050},
        ])

    def test_rejects_incomplete_or_out_of_period_reports(self):
        partial = f'{HEAD}\nPEDIDO: 787201  DATA: 06/11/2026\nCARTÕES CARREGADOS\n'
        for report, month in [
            (HEAD, '2026-11'),
            (partial.replace('787201', 'INDEFINIDO') + EMPTY, '2026-11'),
            (partial, '2026-11'),
            (partial + 'VALOR TOTAL CARREGADO: R$220,00', '2026-12'),
            (partial.replace('ENERGETICA', 'OUTRA EMPRESA') + 'VALOR TOTAL CARREGADO: R$220,00', '2026-11'),
        ]:
            with self.subTest(report=report, month=month), self.assertRaises(adapter.PortalError):
                adapter.parse_load_report(report, month)
        self.assertEqual(adapter.parse_load_report('*Não existem dados para serem exibidos.', '2026-11'), [])

    def test_reads_bounded_calendar_month_from_the_read_only_extract(self):
        portal = adapter.Portal()
        portal.origin = 'https://provider.example'
        filter_url = portal.origin + '/frmSelRelExtratoCarga.aspx'
        link = 'frmRelExtratoCargaBordo.aspx?' + urlencode({'PeriodoDe': '01/02/2024', 'PeriodoAte': '29/02/2024'})
        report_url = portal.origin + '/' + link
        selector = '''Titular: ENERGETICA Código: 14660
          <input name="txtPedidoCI"><input name="txtPeriodoDe"><input name="txtPeriodoAte">
          <input id="btnGerarRel" name="btnGerarRel" type="submit" value="Gerar">'''
        report = '*Não existem dados para serem exibidos.'
        with patch.object(portal, '_read', side_effect=[
            (filter_url, selector), (filter_url, f"""window.open('{link}')"""),
            (report_url, '{"ExportUrlBase":"/extract?format="}'),
        ]) as read, patch.object(portal, '_pdf_text', return_value=report) as extract:
            self.assertEqual(portal.confirmed_loads(date(2024, 2, 1)), [])
            self.assertEqual(read.call_args_list[1], call(filter_url, {
                'txtPedidoCI': '', 'txtPeriodoDe': '01/02/2024', 'txtPeriodoAte': '29/02/2024',
                '__EVENTTARGET': 'btnGerarRel', '__EVENTARGUMENT': '',
            }))
            extract.assert_called_once_with(portal.origin + '/extract?format=PDF')

    def test_rejects_export_for_another_period_even_when_it_might_be_empty(self):
        portal = adapter.Portal()
        portal.origin = 'https://provider.example'
        url = portal.origin + '/frmSelRelExtratoCarga.aspx'
        link = 'frmRelExtratoCargaBordo.aspx?' + urlencode({'PeriodoDe': '01/12/2026', 'PeriodoAte': '31/12/2026'})
        selector = (
            'Titular: ENERGETICA Código: 14660'
            '<input name="txtPedidoCI"><input name="txtPeriodoDe"><input name="txtPeriodoAte">'
            '<input id="btnGerarRel" type="submit">'
        )
        with patch.object(portal, '_read', side_effect=[(url, selector), (url, f"window.open('{link}')")]):
            with self.assertRaisesRegex(adapter.PortalError, 'período'):
                portal.confirmed_loads(date(2026, 11, 1))

    def test_invalid_report_export_is_a_handled_portal_failure(self):
        portal = adapter.Portal()
        portal.origin = 'https://provider.example'
        url = portal.origin + '/frmSelRelExtratoCarga.aspx'
        report_path = 'frmRelExtratoCargaBordo.aspx?' + urlencode({'PeriodoDe': '01/11/2026', 'PeriodoAte': '30/11/2026'})
        selector = (
            'Titular: ENERGETICA Código: 14660'
            '<input name="txtPedidoCI"><input name="txtPeriodoDe"><input name="txtPeriodoAte">'
            '<input id="btnGerarRel" type="submit">'
        )
        with patch.object(portal, '_read', side_effect=[
            (url, selector), (url, f"window.open('{report_path}')"),
            (portal.origin + '/' + report_path, r'{"ExportUrlBase":"/bad\escape"}'),
        ]):
            with self.assertRaises(adapter.PortalError):
                portal.confirmed_loads(date(2026, 11, 1))

    def test_endpoint_authorization_cache_and_explicit_refresh(self):
        with TemporaryDirectory() as directory:
            now = 1796328000
            rows = [{'date': '2026-11-06', 'amountCents': 22000}]
            with patch('trancid_recharges.Portal') as portal, \
                    patch('trancid_recharges.read_config', return_value=(['authorized@example.test'], b'key')):
                reader = portal.return_value.__enter__.return_value.confirmed_loads
                reader.return_value = rows
                service = Service(portal, Path(directory) / 'orders.sqlite', b'key', clock=lambda: now)
                identity = {'email': 'authorized@example.test', 'oid': 'employee'}
                request = {'action': 'trancid_recharge_loads', 'month': '2026-11'}
                with patch('trancid_recharges.Service', return_value=service):
                    self.assertEqual(handle_portal({**identity, 'email': 'other@example.test'}, request)[0], 403)
                    self.assertEqual(handle_portal(identity, {**request, 'month': '2026-13'})[0], 422)
                    reader.assert_not_called()
                    status, response = handle_portal(identity, request)
                    self.assertEqual(status, 200)
                    self.assertEqual(response['trancid']['rows'], rows)
                    self.assertEqual(response['trancid']['years'], [2026])
                    self.assertFalse(response['trancid']['stale'])
                    self.assertEqual(response, handle_portal(identity, request)[1])
                    reader.assert_called_once_with(date(2026, 11, 1))
                    reader.side_effect = adapter.PortalError('portal fora')
                    status, fallback = handle_portal(identity, {**request, 'refresh': True})
                    self.assertEqual(status, 200)
                    self.assertEqual(fallback['trancid']['rows'], rows)
                    self.assertTrue(fallback['trancid']['stale'])
                    self.assertEqual(fallback['trancid']['checkedAt'], response['trancid']['checkedAt'])
                    other_month = {**request, 'month': '2026-12'}
                    self.assertEqual(handle_portal(identity, other_month)[0], 502)
                    reader.side_effect = adapter.PortalBusy('portal ocupado')
                    status, busy = handle_portal(identity, other_month)
                    self.assertEqual(status, 409)
                    self.assertEqual(busy['code'], 'TRANCID_PORTAL_BUSY')
                    status, fallback = handle_portal(identity, {**request, 'refresh': True})
                    self.assertEqual(status, 200)
                    self.assertTrue(fallback['trancid']['stale'])

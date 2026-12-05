from datetime import date, datetime, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import call, patch
from urllib.parse import urlencode

import trancid_portal_adapter as adapter
from trancid_recharges import Service, handle_portal


HEAD = 'DATA: 03/12/2026\nEXTRATO DE CARGA\nHORA: 12:38:54\nTITULAR: ENERGETICA'
EMPTY = 'NÃO EXISTEM DADOS PARA SEREM IMPRESSOS'
NOVEMBER = ('2026-11-01', '2026-11-30')
CARD_A = '00000000004216'
CARD_B = '00000000004217'
CARD_C = '00000000004218'


class LoadReportTests(unittest.TestCase):
    def test_uses_only_carried_out_credit_and_keeps_distinct_orders_on_same_date(self):
        first = 'PEDIDO: 787201                  DATA: 06/11/2026'
        second = 'PEDIDO : 787202                 DATA : 06/11/2026'
        report = f'''{HEAD}
{first}
CARTÕES CARREGADOS
{CARD_A} TITULAR A        R$1.000,00
{HEAD}
{first}
CARTÕES CARREGADOS
{CARD_B} TITULAR B        R$220,50
Nº DE CARTÕES CARREGADOS: 2
VALOR TOTAL CARREGADO: R$1.220,50
CARTÕES NÃO CARREGADOS
{CARD_C} TITULAR C        R$104,25
VALOR TOTAL NÃO CARREGADO: R$104,25
{second}
CARTÕES CARREGADOS
{CARD_A} TITULAR A  91234567890123   R$50,00
VALOR TOTAL CARREGADO: R$50,00
CARTÕES NÃO CARREGADOS
{EMPTY}
PEDIDO: 787300                   DATA: 10/11/2026
CARTÕES CARREGADOS
{EMPTY}
CARTÕES NÃO CARREGADOS
VALOR TOTAL NÃO CARREGADO: R$110,00
'''
        self.assertEqual(adapter.parse_load_report(report, *NOVEMBER), [
            {'orderCode': '787202', 'date': '2026-11-06', 'amountCents': 5000, 'cards': {CARD_A: 5000}},
            {'orderCode': '787201', 'date': '2026-11-06', 'amountCents': 122050, 'cards': {CARD_A: 100000, CARD_B: 22050}},
        ])
        with self.assertRaises(adapter.PortalError):
            adapter.parse_load_report(report.replace('R$220,50', 'R$220,51'), *NOVEMBER)

    def test_rejects_incomplete_or_out_of_period_reports(self):
        partial = f'{HEAD}\nPEDIDO: 787201  DATA: 06/11/2026\nCARTÕES CARREGADOS\n'
        for report, bounds in [
            (HEAD, NOVEMBER),
            (partial.replace('787201', 'INDEFINIDO') + EMPTY, NOVEMBER),
            (partial, NOVEMBER),
            (partial + 'VALOR TOTAL CARREGADO: R$220,00', NOVEMBER),
            (partial + 'VALOR TOTAL CARREGADO: R$220,00', ('2026-12-01', '2026-12-31')),
            (partial.replace('ENERGETICA', 'OUTRA EMPRESA') + 'VALOR TOTAL CARREGADO: R$220,00', NOVEMBER),
        ]:
            with self.subTest(report=report, bounds=bounds), self.assertRaises(adapter.PortalError):
                adapter.parse_load_report(report, *bounds)
        self.assertEqual(adapter.parse_load_report('*Não existem dados para serem exibidos.', *NOVEMBER), [])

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
            self.assertEqual(portal.confirmed_loads(date(2024, 2, 1), date(2024, 2, 29)), [])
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
                portal.confirmed_loads(date(2026, 11, 1), date(2026, 11, 30))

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
                portal.confirmed_loads(date(2026, 11, 1), date(2026, 11, 30))

    def test_endpoint_authorization_cache_and_explicit_refresh(self):
        with TemporaryDirectory() as directory:
            now = datetime(2026, 12, 3, 15, tzinfo=timezone.utc).timestamp()
            summary = {'date': '2026-11-06', 'amountCents': 22000}
            with patch('trancid_recharges.Portal') as portal, patch(
                'trancid_recharges.read_config', return_value=(['authorized@example.test'], b'key')
            ):
                connection = portal.return_value.__enter__.return_value
                reader = connection.confirmed_loads
                reader.return_value = [
                    {**summary, 'orderCode': '787201', 'cards': {CARD_A: 7700, CARD_B: 14300}},
                    {'orderCode': '787200', 'date': '2026-10-01', 'amountCents': 9000, 'cards': {CARD_A: 9000}},
                ]
                connection.all_history.return_value = [
                    {'orderCode': '787201', 'status': 'Finalizado'},
                    {'orderCode': '787200', 'status': 'Pago'},
                ]
                connection.directory.return_value = [
                    {'id': card, 'name': name, 'cardLast4': card[-4:]}
                    for card, name in [(CARD_A, 'Titular A'), (CARD_B, 'Titular B'), (CARD_C, 'Titular C')]
                ]
                service = Service(portal, Path(directory) / 'orders.sqlite', b'key', clock=lambda: now)
                identity = {'email': 'authorized@example.test', 'oid': 'employee'}
                request = {'action': 'trancid_recharge_loads', 'month': '2026-11'}
                other_month = {**request, 'month': '2026-12'}
                with patch('trancid_recharges.Service', return_value=service):
                    self.assertEqual(handle_portal({**identity, 'email': 'other@example.test'}, request)[0], 403)
                    self.assertEqual(handle_portal(identity, {**request, 'month': '2026-13'})[0], 422)
                    reader.assert_not_called()
                    reader.side_effect = adapter.PortalBusy('portal ocupado')
                    status, busy = handle_portal(identity, request)
                    self.assertEqual((status, busy['code']), (409, 'TRANCID_PORTAL_BUSY'))
                    reader.reset_mock()
                    reader.side_effect = None

                    status, response = handle_portal(identity, request)
                    self.assertEqual(status, 200)
                    report = response['trancid']
                    self.assertEqual(report['basis'], 'paid-credit-v1')
                    self.assertEqual(report['rows'], [summary])
                    self.assertEqual(report['years'], [2026])
                    self.assertFalse(report['stale'])
                    cards = {card['cardLast4']: card for card in report['cards']}
                    self.assertEqual(cards['4216']['latest'], {'date': '2026-11-06', 'amountCents': 7700})
                    self.assertEqual(cards['4217']['rows'], [
                        {'date': '2026-11-06', 'amountCents': 14300,
                         'baseStart': '2026-11-09', 'baseEnd': '2026-11-15'},
                    ])
                    self.assertIsNone(cards['4218']['latest'])
                    self.assertNotIn(CARD_A, str(report))

                    status, outside = handle_portal(identity, other_month)
                    self.assertEqual(status, 200)
                    self.assertEqual(outside['trancid']['rows'], [])
                    self.assertEqual(outside['trancid']['cards'][0]['latest'], cards['4216']['latest'])
                    self.assertEqual(outside['trancid']['cards'][0]['rows'], [])
                    reader.assert_called_once_with(date(2000, 1, 1), date(2026, 12, 3))

                    reader.side_effect = adapter.PortalError('portal fora')
                    status, fallback = handle_portal(identity, {**request, 'refresh': True})
                    self.assertEqual(status, 200)
                    self.assertEqual(fallback['trancid']['cards'], report['cards'])
                    self.assertTrue(fallback['trancid']['stale'])
                    self.assertEqual(fallback['trancid']['checkedAt'], report['checkedAt'])

                    reader.side_effect = None
                    connection.directory.side_effect = adapter.PortalError('cadastro fora')
                    status, directory_stale = handle_portal(identity, {**request, 'refresh': True})
                    self.assertEqual(status, 200)
                    self.assertEqual(directory_stale['trancid']['cards'], report['cards'])
                    self.assertEqual(directory_stale['trancid']['rows'], [summary])
                    self.assertFalse(directory_stale['trancid']['stale'])
                    self.assertTrue(directory_stale['trancid']['cardsStale'])

                    new_service = Service(portal, Path(directory) / 'empty.sqlite', b'key', clock=lambda: now)
                    first_report = new_service.confirmed_loads(request['month'])
                    self.assertEqual(first_report['rows'], [summary])
                    self.assertEqual({c['cardLast4'] for c in first_report['cards']}, {'4216', '4217'})
                    self.assertTrue(first_report['cardsStale'])

    def test_only_paid_credited_orders_contribute_and_historical_cards_remain(self):
        with TemporaryDirectory() as directory, patch('trancid_recharges.Portal') as portal:
            now = datetime(2026, 12, 3, 15, tzinfo=timezone.utc).timestamp()
            connection = portal.return_value.__enter__.return_value
            connection.confirmed_loads.return_value = [
                {'orderCode': code, 'date': '2026-11-06', 'amountCents': total, 'cards': cards}
                for code, total, cards in [
                    ('787207', 99, {CARD_A: 99}),
                    ('787206', 99, {CARD_A: 99}),
                    ('787205', 99, {CARD_A: 99}),
                    ('787204', 5000, {CARD_B: 5000}),
                    ('787203', 22000, {CARD_A: 9000, CARD_B: 13000}),
                ]
            ]
            connection.all_history.return_value = [
                {'orderCode': code, 'status': status} for code, status in [
                    ('787208', 'Pago'), ('787206', 'Em Andamento'), ('787205', 'Cancelado'),
                    ('787204', 'Pago'), ('787203', 'Finalizado'),
                ]
            ]
            connection.directory.return_value = [{'id': CARD_A, 'name': 'Titular A', 'cardLast4': '4216'}]
            service = Service(portal, Path(directory) / 'orders.sqlite', b'key', clock=lambda: now)
            result = service.confirmed_loads('2026-11')
            self.assertEqual([row['amountCents'] for row in result['rows']], [5000, 22000])
            cards = {card['cardLast4']: card for card in result['cards']}
            self.assertEqual([row['amountCents'] for row in cards['4216']['rows']], [9000])
            self.assertEqual([row['amountCents'] for row in cards['4217']['rows']], [5000, 13000])
            self.assertNotIn(CARD_B, str(result))
            self.assertNotIn('787203', str(result))

    def test_assigns_consecutive_weeks_before_filtering_and_uses_only_the_previous_month_as_fallback(self):
        with TemporaryDirectory() as directory, patch('trancid_recharges.Portal') as portal:
            now = datetime(2027, 1, 9, 15, tzinfo=timezone.utc).timestamp()
            service = Service(portal, Path(directory) / 'orders.sqlite', b'key', clock=lambda: now)
            history = [
                {'date': day, 'amountCents': 5500}
                for day in ('2027-01-07', '2026-11-26', '2026-11-19', '2026-11-13',
                            '2026-11-12', '2026-11-07', '2026-11-06', '2026-10-27')
            ]
            report = {'basis': 'paid-credit-v1', 'rows': history, 'cardsStale': False, 'cards': [
                {'id': 'card-a', 'name': 'Titular A', 'cardLast4': '4216', 'rows': history},
                {'id': 'card-b', 'name': 'Titular B', 'cardLast4': '4217', 'rows': history[1:3]},
            ]}
            with service.connect() as db:
                db.execute('INSERT INTO load_history (id, checked, report_json) VALUES (1, ?, ?)',
                           (now, json.dumps(report)))

            november = service.confirmed_loads('2026-11')['cards']
            self.assertEqual(
                [(row['date'], row['baseStart'], row['baseEnd']) for row in november[0]['rows']],
                [('2026-11-26', '2026-12-14', '2026-12-20'),
                 ('2026-11-19', '2026-12-07', '2026-12-13'),
                 ('2026-11-13', '2026-11-30', '2026-12-06'),
                 ('2026-11-12', '2026-11-23', '2026-11-29'),
                 ('2026-11-07', '2026-11-16', '2026-11-22'),
                 ('2026-11-06', '2026-11-09', '2026-11-15')],
            )
            self.assertEqual(november[1]['rows'][1]['baseStart'], '2026-11-23')
            self.assertIsNone(november[0]['previousMonthLast'])

            december = service.confirmed_loads('2026-12')['cards']
            self.assertEqual(december[0]['rows'], [])
            self.assertEqual(december[0]['previousMonthLast'], november[0]['rows'][0])
            january = service.confirmed_loads('2027-01')['cards']
            self.assertEqual(january[0]['rows'][0]['baseStart'], '2026-12-21')
            self.assertIsNone(january[1]['previousMonthLast'])
            february = service.confirmed_loads('2027-02')['cards']
            self.assertEqual(february[0]['previousMonthLast'], january[0]['rows'][0])
            self.assertIsNone(february[1]['previousMonthLast'])
            october = service.confirmed_loads('2026-10')['cards']
            self.assertNotIn('baseStart', october[0]['rows'][0])
            portal.assert_not_called()

    def test_legacy_cache_without_payment_verification_is_never_reused(self):
        with TemporaryDirectory() as directory, patch('trancid_recharges.Portal') as portal:
            now = datetime(2026, 12, 3, 15, tzinfo=timezone.utc).timestamp()
            service = Service(portal, Path(directory) / 'orders.sqlite', b'key', clock=lambda: now)
            old = {'rows': [{'date': '2026-11-06', 'amountCents': 8000}], 'cards': [], 'cardsStale': False}
            with service.connect() as db:
                db.execute('INSERT INTO load_history (id, checked, report_json) VALUES (1, ?, ?)', (now, json.dumps(old)))
                db.execute('INSERT INTO load_reports (month, checked, rows_json) VALUES (?, ?, ?)',
                           ('2026-11', now, json.dumps(old['rows'])))
            portal.return_value.__enter__.return_value.all_history.side_effect = adapter.PortalError('histórico fora')
            with self.assertRaisesRegex(adapter.PortalError, 'histórico fora'):
                service.confirmed_loads('2026-11')

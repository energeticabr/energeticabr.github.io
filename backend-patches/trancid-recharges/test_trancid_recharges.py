from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from trancid_recharges import GatewayError, Service, handle_portal
from trancid_portal_adapter import PortalError, PortalUncertain


class FakePortal:
    def __init__(self):
        self.submissions = []
        self.failure = None
        self.history_orders = []
        self.history_reads = 0
        self.history_error = None
        self.boleto_totals = {}
        self.boleto_reads = []

    @contextmanager
    def connect(self):
        yield self

    def directory(self):
        return [{'id': 'portal-1234', 'name': 'Colaborador', 'cardLast4': '1234'},
                {'id': 'portal-5678', 'name': 'Outra Pessoa', 'cardLast4': '5678'}]

    def history(self, page):
        return {'orders': self.history_orders, 'page': page, 'hasMore': page == 1}

    def all_history(self):
        self.history_reads += 1
        if self.history_error:
            raise self.history_error
        return self.history_orders.copy()

    def order_boleto_terms(self, code):
        self.boleto_reads.append(code)
        if code not in self.boleto_totals:
            raise PortalError('Boleto indisponível')
        return '2026-12-20', self.boleto_totals[code]

    def submit(self, items, payment_method, *, on_draft):
        self.submissions.append((items, payment_method))
        if self.failure:
            raise self.failure
        on_draft('789805')
        credits = sum(item['amountCents'] for item in items)
        self.boleto_totals['789805'] = credits + (credits + 50) // 100
        return {'orderCode': '789805', 'creditCents': credits, 'status': 'Enviado',
                'paymentMethod': 'BOLETO'}


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.database = Path(self.folder.name) / 'orders.sqlite'
        self.portal = FakePortal()
        self.now = 1000
        self.service = self.new_service()
        self.public_id = self.service.directory()[0]['id']
        self.body = {'items': [{'id': self.public_id, 'amountCents': 5500}], 'paymentMethod': 'BOLETO'}

    def new_service(self):
        return Service(self.portal.connect, self.database, b'test key', clock=lambda: self.now)

    def test_saved_directory_opens_without_portal_and_preserves_legacy_response(self):
        identity = {'oid': 'owner', 'email': 'test@example.test'}
        request = {'action': 'trancid_recharge_directory'}
        with patch('trancid_recharges.configured_service', return_value=self.new_service()), \
                patch.object(self.portal, 'directory', side_effect=PortalError('Portal indisponível')) as live:
            status, response = handle_portal(identity, request)
            self.assertEqual(200, status)
            self.assertEqual(self.public_id, response['trancid'][0]['id'])
            live.assert_not_called()
            status, response = handle_portal(identity, {**request, 'withStatus': True, 'refresh': True})
            self.assertEqual(200, status)
            self.assertTrue(response['trancid']['stale'])
            self.assertEqual(self.public_id, response['trancid']['cards'][0]['id'])
            with self.assertRaises(PortalError):
                self.service.preview('owner', self.body)

    def test_official_monitor_pdf_bootstraps_directory(self):
        pdf = Path(self.folder.name) / 'last-balance.pdf'
        pdf.write_bytes(b'%PDF-test')
        text = 'ENERGETICA 06850000084216 Colaborador 1 Ativo 55,00 Total de Cartões: 1'
        with patch('trancid_recharges.DIRECTORY_PDF', pdf), \
                patch('trancid_recharges.extract_pdf_text', return_value=text), \
                patch.object(self.portal, 'directory', side_effect=PortalError('Portal indisponível')) as live:
            response = self.new_service().directory_result()
            self.assertTrue(response['cached'])
            self.assertEqual([{'id': self.service.public_id('06850000084216'), 'name': 'Colaborador',
                               'cardLast4': '4216'}], response['cards'])
            live.assert_not_called()

    def test_owner_bound_confirmation_and_durable_receipt(self):
        preview = self.service.preview('owner', self.body)
        self.assertNotEqual(self.public_id, 'portal-1234')
        self.assertEqual(preview['items'], [{'id': self.public_id, 'name': 'Colaborador', 'cardLast4': '1234', 'amountCents': 5500}])
        self.assertEqual((preview['creditCents'], preview['feeCents'], preview['totalCents']), (5500, 55, 5555))
        with self.assertRaises(GatewayError):
            self.service.confirm('other', preview['id'])
        self.assertEqual(self.portal.submissions, [])
        receipt = self.service.confirm('owner', preview['id'])
        self.assertEqual(receipt['orderCode'], '789805')
        self.assertEqual(receipt['status'], 'SUBMITTED')
        self.assertEqual(self.new_service().confirm('owner', preview['id']), receipt)
        self.assertEqual(self.portal.submissions, [([{'id': 'portal-1234', 'amountCents': 5500}], 'BOLETO')])

    def test_weekly_submission_waits_for_payment_and_carries_open_orders_across_weeks(self):
        self.now = datetime(2026, 11, 30, 2, 59, tzinfo=timezone.utc).timestamp()
        sunday = self.service.preview('owner', self.body)
        self.service.confirm('owner', sunday['id'])
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        self.portal.history_orders = [
            {'orderCode': '789805', 'requestDate': '2026-11-29', 'status': 'Enviado'},
        ]
        self.service.refresh_history()
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        self.now += 60
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())
        self.portal.history_orders.append({'orderCode': '789806', 'requestDate': '2026-11-30', 'status': 'Pago'})
        self.service.refresh_history()
        self.assertEqual({'visible': True, 'gallery': True}, self.new_service().weekly_submission())
        self.portal.history_orders[0]['status'] = 'Finalizado'
        self.service.refresh_history()
        self.assertEqual({'visible': False, 'gallery': True}, self.new_service().weekly_submission())
        self.assertEqual(3, self.portal.history_reads)

    def test_weekly_submission_requires_all_current_portal_orders_to_be_paid(self):
        self.now = datetime(2026, 11, 30, 16, tzinfo=timezone.utc).timestamp()
        self.portal.history_orders = [
            {'orderCode': '1', 'requestDate': '2026-11-29', 'status': 'Enviado'},
            {'orderCode': '2', 'requestDate': '2026-11-30', 'status': 'Em andamento'},
            {'orderCode': '3', 'requestDate': '2026-11-30', 'status': 'Cancelado'},
        ]
        self.service.refresh_history()
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())
        self.portal.history_orders.extend([
            {'orderCode': '4', 'requestDate': '2026-11-30', 'status': 'Aguardando pagamento'},
            {'orderCode': '5', 'requestDate': '2026-11-30', 'status': 'Pago'},
        ])
        self.service.refresh_history()
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        self.portal.history_orders[-2]['status'] = 'Finalizado'
        self.service.refresh_history()
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        self.portal.history_orders[0]['status'] = 'Finalizado'
        self.service.refresh_history()
        self.assertEqual({'visible': False, 'gallery': True}, self.service.weekly_submission())
        self.now += 7 * 86400
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())
        self.assertEqual(4, self.portal.history_reads)

    def test_weekly_submission_uses_trancid_date_when_confirmation_crosses_midnight(self):
        self.now = datetime(2026, 11, 30, 2, 59, tzinfo=timezone.utc).timestamp()
        preview = self.service.preview('owner', self.body)
        submit = self.portal.submit

        def confirm_on_monday(*args, **kwargs):
            result = submit(*args, **kwargs)
            self.now += 120
            return {**result, 'status': 'Aguardando pagamento', 'requestDate': '2026-11-29'}

        with patch.object(self.portal, 'submit', side_effect=confirm_on_monday):
            receipt = self.service.confirm('owner', preview['id'])
        self.assertEqual('SUBMITTED', receipt['status'])
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())
        self.assertEqual(0, self.portal.history_reads)

    def test_details_route_requires_corporate_access_and_only_reads_the_requested_order(self):
        identity = {'email': 'authorized@example.test', 'oid': 'employee'}
        request = {'action': 'trancid_recharge_details', 'orderCode': '789805'}
        with patch('trancid_recharges.read_config', return_value=(['authorized@example.test'], b'key')), \
                patch('trancid_recharges.Service', return_value=self.service):
            items = [{'name': 'Colaborador', 'cardLast4': '1234', 'amountCents': 5500}]
            with patch.object(self.portal, 'order_details', create=True, return_value=items) as read:
                self.assertEqual(handle_portal({**identity, 'email': 'other@example.test'}, request)[0], 403)
                self.assertEqual(handle_portal(identity, {**request, 'orderCode': '../other'})[0], 422)
                read.assert_not_called()
                status, response = handle_portal(identity, request)
                self.assertEqual(status, 200)
                self.assertEqual(response['trancid'], {'orderCode': '789805', 'items': items})
                read.assert_called_once_with('789805')
        self.assertEqual(self.portal.submissions, [])

    def test_boleto_route_returns_pdf_only_to_an_authorized_corporate_user(self):
        identity = {'email': 'authorized@example.test', 'oid': 'employee'}
        request = {'action': 'trancid_recharge_boleto', 'orderCode': '789805'}
        with patch('trancid_recharges.read_config', return_value=(['authorized@example.test'], b'key')), \
                patch('trancid_recharges.Service', return_value=self.service), \
                patch.object(self.portal, 'order_boleto', create=True, return_value=b'%PDF-1.7') as read:
            self.assertEqual(handle_portal({**identity, 'email': 'other@example.test'}, request)[0], 403)
            self.assertEqual(handle_portal(identity, {**request, 'orderCode': '../other'})[0], 422)
            read.assert_not_called()
            status, response = handle_portal(identity, request)
            self.assertEqual(status, 200)
            self.assertEqual(response['trancid'], {'orderCode': '789805', 'base64': 'JVBERi0xLjc='})
            read.assert_called_once_with('789805')
            self.assertEqual(self.portal.submissions, [])

    def test_mixed_amounts_preserve_card_mapping_and_deduplicate_reordered_requests(self):
        second = self.service.directory()[1]['id']
        items = [{'id': second, 'amountCents': 5750}, self.body['items'][0]]
        preview = self.service.preview('owner', {**self.body, 'items': items})
        self.assertEqual([(second, 5750), (self.public_id, 5500)],
                         [(item['id'], item['amountCents']) for item in preview['items']])
        self.assertEqual((11250, 113, 11363), (preview['creditCents'], preview['feeCents'], preview['totalCents']))
        receipt = self.service.confirm('owner', preview['id'])
        self.assertEqual('SUBMITTED', receipt['status'])
        self.assertEqual([([{'id': 'portal-1234', 'amountCents': 5500},
                            {'id': 'portal-5678', 'amountCents': 5750}], 'BOLETO')], self.portal.submissions)
        duplicate = self.service.preview('other', {**self.body, 'items': list(reversed(items))})
        with self.assertRaises(GatewayError):
            self.service.confirm('other', duplicate['id'])
        self.assertEqual(len(self.portal.submissions), 1)

    def test_confirmed_portal_order_does_not_require_a_final_total(self):
        preview = self.service.preview('owner', self.body)
        self.portal.submit = lambda *_, **__: {'orderCode': '789805', 'creditCents': 5500, 'status': 'Enviado', 'paymentMethod': 'BOLETO'}
        receipt = self.service.confirm('owner', preview['id'])
        self.assertEqual(receipt['status'], 'SUBMITTED')
        self.assertIsNone(receipt['totalCents'])

    def test_identical_cross_session_confirmation_does_not_resend(self):
        first = self.service.preview('owner', self.body)
        second = self.service.preview('other', self.body)
        self.service.confirm('owner', first['id'])
        with self.assertRaises(GatewayError):
            self.new_service().confirm('other', second['id'])
        self.assertEqual(len(self.portal.submissions), 1)

    def test_uncertain_receipt_keeps_provider_reference_and_blocks_resend(self):
        preview = self.service.preview('owner', self.body)
        self.portal.failure = PortalUncertain('unverified', order_code='789806')
        receipt = self.service.confirm('owner', preview['id'])
        self.assertEqual((receipt['status'], receipt['orderCode']), ('UNCONFIRMED', '789806'))
        self.now += 3600
        self.assertEqual(self.new_service().confirm('owner', preview['id']), receipt)
        with self.assertRaises(GatewayError):
            self.service.confirm('owner', self.service.preview('owner', self.body)['id'])
        self.assertEqual(len(self.portal.submissions), 1)

    def test_history_reconciles_only_exact_provider_order_and_matching_credits(self):
        preview = self.service.preview('owner', self.body)
        self.portal.failure = PortalUncertain('unverified', order_code='789806')
        self.service.confirm('owner', preview['id'])
        self.now += 3600
        self.portal.history_orders = [{'orderCode': '789806', 'creditCents': 5500, 'paymentMethod': 'BOLETO', 'requestDate': '2026-11-13', 'status': 'Gravado'}]
        self.service.history(1, refresh=True)
        self.assertEqual(self.service.confirm('owner', preview['id'])['status'], 'UNCONFIRMED')
        self.portal.history_orders[0].update(status='Enviado', creditCents=6600)
        self.service.history(1, refresh=True)
        self.assertEqual(self.service.confirm('owner', preview['id'])['status'], 'UNCONFIRMED')
        self.portal.history_orders[0]['creditCents'] = 5500
        self.service.history(1, refresh=True)
        self.assertEqual(self.service.confirm('owner', preview['id'])['status'], 'SUBMITTED')
        self.assertEqual(len(self.portal.submissions), 1)

    def test_gallery_recovers_receipt_when_process_exits_after_provider_send(self):
        preview = self.service.preview('owner', self.body)

        def send_then_exit(items, payment_method, *, on_draft):
            on_draft('789807')
            raise SystemExit()

        self.portal.submit = send_then_exit
        with self.assertRaises(SystemExit):
            self.service.confirm('owner', preview['id'])
        restarted = self.new_service()
        self.assertEqual(restarted.confirm('owner', preview['id'])['orderCode'], '789807')
        self.portal.history_orders = [{'orderCode': '789807', 'creditCents': 5500, 'paymentMethod': 'BOLETO', 'requestDate': '2026-11-13', 'status': 'Enviado'}]
        restarted.history(1, refresh=True)
        self.assertEqual(restarted.confirm('owner', preview['id'])['status'], 'SUBMITTED')

    def test_prewrite_failure_allows_explicit_retry(self):
        preview = self.service.preview('owner', self.body)
        self.portal.failure = PortalError('Portal indisponível.')
        with self.assertRaises(PortalError):
            self.service.confirm('owner', preview['id'])
        self.portal.failure = None
        self.assertEqual(self.service.confirm('owner', preview['id'])['status'], 'SUBMITTED')

    def test_directory_and_amount_validation_before_submission(self):
        second = self.service.directory()[1]['id']
        for items in ([], [self.body['items'][0]] * 2,
                      [{'id': 'fake', 'amountCents': 5500}],
                      [{'id': self.public_id, 'amountCents': True}],
                      [self.body['items'][0], {'id': second, 'amountCents': 0}]):
            with self.subTest(items=items), self.assertRaises(GatewayError):
                self.service.preview('owner', {**self.body, 'items': items})
        self.assertEqual(self.portal.submissions, [])
        self.assertEqual(self.service.history(2)['orders'], [])

    def test_daily_snapshot_sorts_before_paging_and_labels_payment_without_guessing(self):
        def entry(code, date, status):
            return {'orderCode': code, 'requestDate': date, 'status': status, 'paymentMethod': 'BOLETO'}

        self.portal.history_orders = [
            entry('780001', '2026-10-01', 'Em andamento'),
            entry('790001', '2026-11-13', 'Enviado'),
            entry('790002', '2026-11-13', 'Finalizado'),
            entry('789000', '2026-11-10', 'Cancelado'),
            entry('780002', '2026-10-02', 'Desconhecido'),
            entry('780003', '2026-10-03', 'Finalizado'),
            entry('780004', '2026-10-04', 'Finalizado'),
            entry('790003', '2026-11-14', 'Enviado'),
        ]
        self.service.refresh_history()
        first = self.new_service().history(1)
        second = self.new_service().history(2)
        self.assertEqual([('790003', 'Pendente pgto'), ('790002', 'Pago'), ('790001', 'Pendente pgto'),
                          ('789000', 'Cancelado'), ('780004', 'Pago'), ('780003', 'Pago'),
                          ('780002', 'Pagamento não confirmado')],
                         [(row['orderCode'], row['paymentStatus']) for row in first['orders']])
        self.assertEqual('Rascunho', second['orders'][0]['paymentStatus'])
        self.assertTrue(first['hasMore'])
        self.assertEqual(1, self.portal.history_reads)
        self.portal.history_orders[-1]['status'] = 'Finalizado'
        result = self.service.history(1, refresh=True)
        self.assertEqual('Pago', result['orders'][0]['paymentStatus'])
        self.now += 1
        self.portal.history_error = PortalError('Portal indisponível')
        with self.assertRaises(PortalError):
            self.service.refresh_history()
        stale = self.service.history(1, refresh=True)
        self.assertTrue(stale['stale'])
        self.assertEqual('Pago', stale['orders'][0]['paymentStatus'])
        self.assertTrue(self.new_service().history(2)['stale'])
        self.assertEqual(2, self.service.history(3)['page'])
        self.portal.history_error = None
        self.service.refresh_history()
        self.assertFalse(self.new_service().history(2)['stale'])

    def test_history_uses_verified_boleto_totals_and_repairs_submitted_receipts(self):
        preview = self.service.preview('owner', self.body)
        self.service.confirm('owner', preview['id'])
        self.portal.boleto_totals = {'789805': 5599, '789806': 22220, '789807': 16499}
        self.portal.history_orders = [
            {'orderCode': code, 'requestDate': '2026-12-10', 'status': status,
             'paymentMethod': 'BOLETO', 'creditCents': credit}
            for code, status, credit in [('789805', 'Enviado', 5500), ('789806', 'Finalizado', 22000),
                                         ('789807', 'Enviado', 16500), ('789808', 'Em andamento', 5500),
                                         ('789809', 'Enviado', 16500)]
        ]
        result = {order['orderCode']: order for order in self.service.history(1, refresh=True)['orders']}
        self.assertEqual((5500, 5599, 99), tuple(result['789805'][key] for key in ('creditCents', 'totalCents', 'feeCents')))
        self.assertEqual((22220, 220), (result['789806']['totalCents'], result['789806']['feeCents']))
        for code in ('789807', '789808', '789809'):
            self.assertNotIn('totalCents', result[code])
        self.assertEqual(5599, self.service.confirm('owner', preview['id'])['totalCents'])
        self.portal.boleto_reads.clear()
        self.service.history(1, refresh=True)
        self.assertNotIn('789806', self.portal.boleto_reads)
        self.assertNotIn('789808', self.portal.boleto_reads)
        del self.portal.boleto_totals['789805']
        self.portal.history_orders[1]['creditCents'] = 21900
        refreshed = {order['orderCode']: order for order in self.service.history(1, refresh=True)['orders']}
        self.assertEqual(5599, refreshed['789805']['totalCents'])
        self.assertIn('789806', self.portal.boleto_reads)

    def test_expired_preview_never_calls_provider(self):
        preview = self.service.preview('owner', self.body)
        self.now += 1801
        with self.assertRaises(GatewayError):
            self.service.confirm('owner', preview['id'])
        self.assertEqual(self.portal.submissions, [])


if __name__ == '__main__':
    unittest.main()

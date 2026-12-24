import json
import tempfile
from datetime import datetime, timezone
from email.message import Message
import unittest
from pathlib import Path
from urllib.error import HTTPError

from unittest.mock import patch

from swile_recharges import SP, Service, SwileError, document_url, download_document, handle_portal, provider_dates, request_dates


class Gateway:
    def __init__(self):
        self.calls = []
        self.uncertain = False
        self.external_id = None
        self.status = 'WAITING_PAYMENT'
        self.summary_orders = []

    def request(self, path, *, data=None, query=None):
        self.calls.append((path, data, query))
        if path == 'workgroup':
            return {'last': True, 'workgroups': [
                {'idWorkGroup': 1, 'cardTypes': ['v13'], 'branchName': 'Matriz'},
                {'idWorkGroup': 2, 'cardTypes': ['v131']},
            ]}
        if path == 'employee':
            page = query['page']
            return {'last': page == 1, 'employees': [
                {'idEmployee': 10 + page, 'name': f'Pessoa {page}',
                 'status': 'KEEP_ACTIVE', 'hasActiveCard': page == 0,
                 'idWorkGroup': 1, 'document': f'1234567890{page}', 'kycStatus': 'APPROVED'},
                {'idEmployee': 30, 'name': 'Outro produto', 'idWorkGroup': 2,
                 'status': 'ACTIVE', 'document': '33333333333'},
                {'idEmployee': 40, 'name': 'Cadastro inativo', 'idWorkGroup': 1,
                 'status': 'INACTIVE', 'document': '44444444444'},
            ]}
        if path == 'order/summary':
            credit = round(sum(employee['cardValues'][0]['value'] for employee in data['data']), 2)
            return {'summaryId': f'SUM{len(self.calls)}', 'valueCredit': credit, 'valuePayment': round(credit + 1, 2),
                    'totalEmployees': len(data['data']), 'payerName': 'Matriz', 'payerDocument': '12345678000190',
                    'orders': self.summary_orders}
        if path == 'order/create':
            self.external_id = data['externalId']
            if self.uncertain:
                raise SwileError('Resultado incerto.', 502)
            return {'orderGroupCode': 'SWO123', 'status': 'CREATED'}
        if path == 'order/group':
            return {'last': True, 'orderGroups': [
                {'groupCode': 'OTHER', 'valueCredit': 225.05, 'totalEmployees': 1},
                {'groupCode': 'SWO123', 'valueCredit': 225.05, 'totalEmployees': 1},
            ]}
        if path == 'order/group/status/OTHER':
            return {'orderGroupCode': 'OTHER', 'status': 'WAITING_PAYMENT', 'externalId': 'unrelated'}
        if path == 'order/group/status/SWO123':
            return {'orderGroupCode': 'SWO123', 'status': self.status, 'externalId': self.external_id}
        raise AssertionError(path)


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.gateway = Gateway()
        self.database = Path(self.temp.name) / 'journal.sqlite'
        self.now = 1794500000
        self.service = Service(self.gateway, self.database, clock=lambda: self.now)
        self.data = {'items': [{'employeeId': 10, 'amountCents': 22505}],
                     'creditDate': '2026-12-01', 'paymentMethod': 'PIX'}

    def test_swile_due_dates_are_relative_to_credit(self):
        self.assertEqual('2026-11-29', request_dates({**self.data, 'paymentMethod':'BANK_SLIP', 'dueDate':'2026-11-30'}, self.now)['dueDate'])
        self.assertEqual('2026-11-30', request_dates(self.data, self.now)['dueDate'])

    def test_pix_tomorrow_preserves_selected_day_and_exceeds_24_hours(self):
        self.now = datetime(2026, 11, 18, 15, 53, tzinfo=timezone.utc).timestamp()
        preview = self.service.preview('user-a', {**self.data, 'creditDate': '2026-11-19'})
        self.service.confirm('user-a', preview['id'])
        payload = next(data for path, data, _ in self.gateway.calls if path == 'order/create')
        credit = datetime.fromisoformat(payload['creditDate']).replace(tzinfo=timezone.utc)
        self.assertEqual(24 * 3600 + 30 * 60, credit.timestamp() - self.now)
        self.assertEqual('2026-11-19', credit.astimezone(SP).date().isoformat())
        self.assertNotIn('dueDate', payload)

    def test_default_and_edited_credit_times_are_sent_in_utc(self):
        for payment, credit_day, hour, utc, expected_due in (
            ('PIX', '2026-11-30', {}, '2026-11-30T12:00:00', None),
            ('BANK_SLIP', '2026-12-01', {'creditTime': '22:15'}, '2026-12-02T01:15:00', '2026-11-29T03:00:00'),
        ):
            with self.subTest(payment=payment):
                self.now = datetime(2026, 11, 28, 11, 52, tzinfo=timezone.utc).timestamp()
                preview = self.service.preview('user-a', {**self.data, 'paymentMethod': payment, 'creditDate': credit_day, **hour})
                self.assertEqual(hour.get('creditTime', '09:00'), preview['creditTime'])
                self.now = datetime(2026, 11, 28, 11, 53, tzinfo=timezone.utc).timestamp()
                receipt = self.service.confirm('user-a', preview['id'])
                self.assertEqual(preview['creditTime'], receipt['creditTime'])
                payload = [data for path, data, _ in self.gateway.calls if path == 'order/create'][-1]
                self.assertEqual(utc, payload['creditDate'])
                self.assertNotIn('creditTime', payload)
                self.assertEqual(expected_due, payload.get('dueDate'))

    def test_legacy_saved_preview_without_time_keeps_its_confirmation_rule(self):
        self.now = datetime(2026, 11, 27, 23, 45, tzinfo=SP).timestamp()
        payload = provider_dates({**self.data, 'creditDate': '2026-11-30'}, self.now)
        self.assertEqual('2026-11-30T03:15:00', payload['creditDate'])

    def test_edited_time_gets_a_new_preview_but_does_not_bypass_duplicate_protection(self):
        original = self.service.preview('user-a', {**self.data, 'creditTime': '09:00'})
        edited = self.service.preview('user-a', {**self.data, 'creditTime': '08:10'})
        self.assertNotEqual(original['id'], edited['id'])
        self.assertEqual(edited, self.service.preview('user-a', {**self.data, 'creditTime': '08:10'}))
        self.service.confirm('user-a', original['id'])
        duplicate = self.service.preview('user-a', {**self.data, 'creditTime': '08:10'})
        self.assertEqual(original['id'], duplicate['id'])
        self.assertEqual('09:00', duplicate['receipt']['creditTime'])
        with self.assertRaisesRegex(SwileError, 'envio idêntico'):
            self.service.confirm('user-a', edited['id'])
        self.assertEqual(1, sum(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_pix_rejects_invalid_or_stale_time_before_sending(self):
        self.now = datetime(2026, 11, 18, 11, 55, tzinfo=timezone.utc).timestamp()
        data = {**self.data, 'creditDate': '2026-11-19'}
        for time in ('', '9:00', '24:00', '09:99', 900, None):
            with self.subTest(time=time), self.assertRaisesRegex(SwileError, 'horário de crédito'):
                self.service.preview('user-a', {**data, 'creditTime': time})
        with self.assertRaisesRegex(SwileError, '24 horas'):
            self.service.preview('user-a', {**data, 'creditTime': '08:50'})
        preview = self.service.preview('user-a', data)
        self.assertEqual('09:00', preview['creditTime'])
        self.now += 6 * 60
        with self.assertRaisesRegex(SwileError, '24 horas'):
            self.service.confirm('user-a', preview['id'])
        self.assertFalse(any(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_directory_paginates_and_returns_only_eligible_public_fields(self):
        records = self.service.directory(public=True)
        self.assertEqual([10, 11], [row['id'] for row in records])
        self.assertEqual([True, False], [row['hasActiveCard'] for row in records])
        self.assertNotIn('document', records[0])
        self.assertTrue(self.gateway.calls[1][2]['withActiveCard'])

    def test_summary_fixes_wallet_and_confirmation_is_durable_and_owner_bound(self):
        preview = self.service.preview('user-a', self.data)
        request = next(data for path, data, _ in self.gateway.calls if path == 'order/summary')
        self.assertEqual({'document': '12345678900', 'cardValues': [{'card': 'v13', 'value': 225.05}]},
                         request['data'][0])
        self.assertEqual(22605, preview['paymentCents'])
        with self.assertRaises(SwileError):
            self.service.confirm('user-b', preview['id'])
        receipt = self.service.confirm('user-a', preview['id'])
        again = Service(self.gateway, self.database, clock=lambda: self.now)
        self.assertEqual(receipt, again.confirm('user-a', preview['id']))
        self.assertEqual('WAITING_PAYMENT', again.orders('user-a')[0]['status'])
        self.assertEqual(1, sum(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_split_boleto_keeps_identical_lines_in_distinct_orders_and_reuses_receipts(self):
        body = {**self.data, 'paymentMethod': 'BANK_SLIP', 'additionalItems': self.data['items']}
        with patch('swile_recharges.configured_service', return_value=self.service):
            status, response = handle_portal({'oid': 'user-a'}, {**body, 'action': 'swile_preview'})
        self.assertEqual(200, status)
        first, second = response['swile']['orders']
        self.assertNotEqual(first['id'], second['id'])
        with self.assertRaisesRegex(SwileError, 'primeiro pedido'):
            self.service.confirm('user-a', second['id'])
        with patch.object(self.gateway, 'request', side_effect=lambda path, *, data: {
                'orderGroupCode': 'G' + data['externalId'], 'status': 'WAITING_PAYMENT',
        }) as request:
            one = self.service.confirm('user-a', first['id'], 'Nota 1')
            two = self.service.confirm('user-a', second['id'], 'Nota 2')
            self.assertEqual(one, self.service.confirm('user-a', first['id'], 'Nota 1'))
            self.assertEqual(two, self.service.confirm('user-a', second['id'], 'Nota 2'))
        self.assertNotEqual(one['orderCode'], two['orderCode'])
        self.assertEqual(['Nota 1', 'Nota 2'], [
            call.kwargs['data']['benefitPaymentInfo'][0]['invoiceText'] for call in request.call_args_list
        ])
        self.assertTrue(all('dueDate' in call.kwargs['data'] for call in request.call_args_list))
        recovered = self.service.preview_split('user-a', body)
        self.assertEqual([one, two], [order['receipt'] for order in recovered['orders']])
        with self.assertRaisesRegex(SwileError, 'envio idêntico'):
            self.service.preview_split('user-b', body)

    def test_confirming_first_line_reserves_second_line_against_an_independent_sender(self):
        second_items = [{'employeeId': 11, 'amountCents': 10005}]
        body = {**self.data, 'paymentMethod': 'BANK_SLIP', 'additionalItems': second_items}
        standalone = self.service.preview('user-b', {**body, 'items': second_items})
        first, second = self.service.preview_split('user-a', body)['orders']
        self.service.confirm('user-a', first['id'])
        with self.assertRaisesRegex(SwileError, 'envio idêntico'):
            self.service.confirm('user-b', standalone['id'])
        self.service.confirm('user-a', second['id'])
        self.assertEqual([first['id'], second['id']], [data['externalId']
                         for path, data, _ in self.gateway.calls if path == 'order/create'])

    def test_first_line_is_not_sent_if_second_line_was_confirmed_independently_after_review(self):
        second_items = [{'employeeId': 11, 'amountCents': 10005}]
        body = {**self.data, 'paymentMethod': 'BANK_SLIP', 'additionalItems': second_items}
        first, _ = self.service.preview_split('user-a', body)['orders']
        standalone = self.service.preview('user-b', {**body, 'items': second_items})
        self.service.confirm('user-b', standalone['id'])
        with self.assertRaisesRegex(SwileError, 'envio idêntico'):
            self.service.confirm('user-a', first['id'])
        self.assertEqual([standalone['id']], [data['externalId']
                         for path, data, _ in self.gateway.calls if path == 'order/create'])

    def test_same_provider_group_code_does_not_confirm_the_second_line(self):
        body = {**self.data, 'paymentMethod': 'BANK_SLIP', 'additionalItems': self.data['items']}
        first, second = self.service.preview_split('user-a', body)['orders']
        self.assertEqual('SWO123', self.service.confirm('user-a', first['id'])['orderCode'])
        receipt = self.service.confirm('user-a', second['id'])
        self.assertIsNone(receipt['orderCode'])
        self.assertEqual('UNCONFIRMED', receipt['status'])
        self.assertIsNone(self.service.orders('user-a', second['id'])[0]['orderCode'])
        self.assertEqual(receipt, self.service.confirm('user-a', second['id']))
        self.assertEqual(2, sum(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_weekly_reminder_waits_for_full_provider_approval_and_reopens_next_monday(self):
        self.now = datetime(2026, 11, 16, 13, tzinfo=timezone.utc).timestamp()
        self.assertEqual({'visible': True}, self.service.weekly_reminder())
        preview = self.service.preview('user-a', self.data)
        self.service.confirm('user-a', preview['id'])
        group = {'code': 'SWO123', 'creationDate': '2026-11-16T13:00:00', 'totalEmployees': 1,
                 'orderList': [{'statusCode': 'APPROVED', 'totalValue': 225.05}], 'statusCode': 'CREATED'}
        with patch.object(self.gateway, 'request', return_value=group) as request:
            for status in ('CREATED', 'WAITING_PAYMENT', 'PROCESSING', 'APPROVED_PARTIALLY', 'CANCELED'):
                group['statusCode'] = status
                self.assertEqual({'visible': True}, self.service.weekly_reminder())
            group.update(statusCode='APPROVED', totalEmployees=0)
            self.assertEqual({'visible': True}, self.service.weekly_reminder())
            group.update(totalEmployees=1)
            group['orderList'][0]['totalValue'] = 100
            self.assertEqual({'visible': True}, self.service.weekly_reminder())
            group['orderList'][0]['totalValue'] = 225.05
            with patch('swile_recharges.configured_service', return_value=self.service):
                status, result = handle_portal({'oid': 'another-user'}, {'action': 'swile_orders', 'weeklyReminder': True})
            self.assertEqual((200, {'visible': False}), (status, result['swile']))
            request.assert_called_with('order/group/SWO123')
            self.now = datetime(2026, 11, 23, 2, 59, tzinfo=timezone.utc).timestamp()
            self.assertEqual({'visible': False}, self.service.weekly_reminder())
            self.now += 60
            self.assertEqual({'visible': True}, self.service.weekly_reminder())

    def test_weekly_submission_waits_for_payment_and_carries_open_orders_across_weeks(self):
        self.now = datetime(2026, 11, 29, 23, 59, tzinfo=SP).timestamp()
        preview = self.service.preview('user-a', self.data)
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())
        self.now += 120
        self.service.confirm('user-a', preview['id'])
        calls = self.gateway.calls.copy()
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        orders = [
            {'orderCode': 'SWO123', 'requestDate': '2026-11-30', 'status': 'WAITING_PAYMENT'},
            {'orderCode': 'OTHER', 'requestDate': '2026-11-30', 'status': 'APPROVED'},
        ]
        def save():
            with self.service.gallery_db() as db:
                db.execute("INSERT OR REPLACE INTO gallery_snapshot VALUES (1, ?, '[]', ?)",
                           (self.now, json.dumps(orders)))

        save()
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        self.now += 7 * 86400
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())
        orders.append({'orderCode': 'NEXT', 'requestDate': '2026-12-07', 'status': 'PAID'})
        save()
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        orders[0]['status'] = 'PROCESSING'
        save()
        self.assertEqual({'visible': False, 'gallery': True}, self.service.weekly_submission())
        self.assertEqual(calls, self.gateway.calls)

    def test_weekly_submission_uses_existing_gallery_without_calling_the_provider(self):
        self.now = datetime(2026, 11, 30, 12, tzinfo=SP).timestamp()
        orders = [
            {'requestDate': '2026-11-29', 'status': 'APPROVED'},
            {'requestDate': '2026-11-30', 'status': 'DRAFT'},
            {'requestDate': '2026-11-30', 'status': 'CANCELED'},
            {'requestDate': '2026-12-01', 'status': 'WAITING_PAYMENT'},
        ]
        with self.service.gallery_db() as db:
            db.execute("INSERT INTO gallery_snapshot VALUES (1, ?, '[]', ?)", (self.now, json.dumps(orders)))
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())
        self.now += 86400
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        unpaid_statuses = ('CREATED', 'FINANCIALLY_INTEGRATED', 'WAITING_PAYMENT',
                           'SENT_TO_ACCOUNTING', 'BILLED_FROM_ACCOUNTING', 'PROCESSING_CANCEL')
        for status in unpaid_statuses:
            orders[-1]['status'] = status
            with self.service.gallery_db() as db:
                db.execute('UPDATE gallery_snapshot SET history=?', (json.dumps(orders),))
            with self.subTest(status=status):
                self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        for status in ('PAID', 'ON_QUEUE', 'PROCESSING', 'APPROVED', 'APPROVED_PARTIALLY', 'PROCESSED_ERROR'):
            orders[-1]['status'] = status
            with self.service.gallery_db() as db:
                db.execute('UPDATE gallery_snapshot SET history=?', (json.dumps(orders),))
            self.assertEqual({'visible': False, 'gallery': True}, self.service.weekly_submission())
        self.now += 7 * 86400
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())
        self.assertEqual([], self.gateway.calls)

    def test_weekly_submission_uses_confirmed_app_receipt_until_gallery_sync(self):
        self.now = datetime(2026, 11, 30, 12, tzinfo=SP).timestamp()
        preview = self.service.preview('user-a', self.data)
        self.service.confirm('user-a', preview['id'])
        with self.service.gallery_db() as db:
            db.execute("UPDATE orders SET status='DRAFT' WHERE id=?", (preview['id'],))
        # Swile can return DRAFT while asynchronous creation is finishing.
        self.assertEqual({'visible': True, 'gallery': True}, self.service.weekly_submission())
        with self.service.gallery_db() as db:
            db.execute("INSERT INTO gallery_snapshot VALUES (1, ?, '[]', ?)",
                       (self.now, json.dumps([{'orderCode': 'SWO123', 'requestDate': '2026-11-30',
                                               'status': 'CANCELED'}])))
        self.assertEqual({'visible': True, 'gallery': False}, self.service.weekly_submission())

    def test_weekly_reminder_does_not_report_a_verified_state_on_provider_error(self):
        self.now = datetime(2026, 11, 16, 13, tzinfo=timezone.utc).timestamp()
        preview = self.service.preview('user-a', self.data)
        self.service.confirm('user-a', preview['id'])
        with patch.object(self.gateway, 'request', side_effect=SwileError('Indisponível', 429)), \
                patch('swile_recharges.configured_service', return_value=self.service):
            status, result = handle_portal({'oid': 'user-a'}, {'action': 'swile_orders', 'weeklyReminder': True})
        self.assertEqual(429, status)
        self.assertNotIn('swile', result)

    def test_uncertain_weekly_reminder_requires_exact_confirmation(self):
        self.now = datetime(2026, 11, 16, 13, tzinfo=timezone.utc).timestamp()
        self.gateway.uncertain = True
        preview = self.service.preview('user-a', self.data)
        self.service.confirm('user-a', preview['id'])
        group = {'code': 'SWO123', 'statusCode': 'APPROVED', 'creationDate': '2026-11-16T13:00:00',
                 'totalEmployees': 1, 'orderList': [{'statusCode': 'APPROVED', 'totalValue': 225.05}]}
        self.gateway.external_id = 'unrelated'
        original = self.gateway.request
        with patch.object(self.gateway, 'request', side_effect=lambda path, **kwargs:
                          group if path == 'order/group/SWO123' else original(path, **kwargs)):
            self.assertEqual({'visible': True}, self.service.weekly_reminder())
            self.gateway.external_id = preview['id']
            self.assertEqual({'visible': False}, self.service.weekly_reminder())

    def test_unknown_create_is_not_retried_even_after_new_preview(self):
        self.gateway.uncertain = True
        preview = self.service.preview('user-a', self.data)
        self.assertEqual('UNCONFIRMED', self.service.confirm('user-a', preview['id'])['status'])
        self.assertEqual('UNCONFIRMED', self.service.preview('user-a', self.data)['receipt']['status'])
        self.assertEqual('UNCONFIRMED', self.service.confirm('user-a', preview['id'])['status'])
        self.assertEqual(1, sum(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_invoice_text_uses_the_summary_payer_without_using_swile_credit(self):
        preview = self.service.preview('user-a', self.data)
        text = 'CNO :90.025.44060/72 RUA ANTÔNIO TORRES DOS SANTOS NÚMERO 134'
        restarted = Service(self.gateway, self.database, clock=lambda: self.now)
        with patch('swile_recharges.configured_service', return_value=restarted):
            status, result = handle_portal({'oid': 'user-a'}, {
                'action': 'swile_confirm', 'id': preview['id'], 'invoiceText': text,
            })
        self.assertEqual(200, status)
        self.assertEqual('SWO123', result['swile']['orderCode'])
        payload = next(data for path, data, _ in self.gateway.calls if path == 'order/create')
        self.assertEqual([{'document': '12345678000190', 'invoiceText': text, 'swileCreditToUse': 0}],
                         payload['benefitPaymentInfo'])
        self.assertNotIn('benefitPayerDocument', payload)
        self.assertNotIn('campaignPaymentInfo', payload)
        restarted.confirm('user-a', preview['id'], 'Outro texto')
        self.assertEqual(1, sum(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_invoice_text_too_long_does_not_claim_or_create_order(self):
        preview = self.service.preview('user-a', self.data)
        with self.assertRaisesRegex(SwileError, '255'):
            self.service.confirm('user-a', preview['id'], 'á' * 256)
        self.assertFalse(any(path == 'order/create' for path, _, _ in self.gateway.calls))
        self.service.confirm('user-a', preview['id'], '')
        payload = next(data for path, data, _ in self.gateway.calls if path == 'order/create')
        self.assertNotIn('benefitPaymentInfo', payload)

    def test_legacy_unsent_preview_can_be_replaced_without_sending_an_invoice_to_a_guessed_payer(self):
        preview = self.service.preview('user-a', self.data)
        with self.service.db() as db:
            db.execute("UPDATE orders SET payload=json_remove(payload, '$.payerDocument') WHERE id=?", (preview['id'],))
        with self.assertRaisesRegex(SwileError, 'novo resumo'):
            self.service.confirm('user-a', preview['id'], 'CNO da obra')
        self.assertNotEqual(preview['id'], self.service.preview('user-a', self.data)['id'])
        self.assertFalse(any(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_rejects_duplicate_people_and_ineligible_wallet(self):
        for items in [[*self.data['items']] * 2, [{'employeeId': 30, 'amountCents': 22505}]]:
            with self.assertRaises(SwileError):
                self.service.preview('user-a', {**self.data, 'items': items})
        self.assertFalse(any(path == 'order/summary' for path, _, _ in self.gateway.calls))

    def test_two_operators_cannot_send_identical_orders(self):
        first = self.service.preview('user-a', self.data)
        second = self.service.preview('user-b', self.data)
        self.service.confirm('user-a', first['id'])
        with self.assertRaisesRegex(SwileError, 'idêntico'):
            self.service.confirm('user-b', second['id'])
        self.assertEqual([], self.service.orders('user-b'))
        self.assertEqual(1, sum(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_exact_external_reference_recovers_a_lost_create_response(self):
        self.gateway.uncertain = True
        preview = self.service.preview('user-a', self.data)
        self.service.confirm('user-a', preview['id'])
        receipts = self.service.orders('user-a', preview['id'])
        self.assertEqual('SWO123', receipts[0]['orderCode'])
        self.assertEqual('WAITING_PAYMENT', receipts[0]['status'])
        self.assertEqual('SWO123', self.service.confirm('user-a', preview['id'])['orderCode'])
        self.assertEqual(1, sum(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_confirmed_creation_error_allows_new_preview(self):
        preview = self.service.preview('user-a', self.data)
        self.service.confirm('user-a', preview['id'])
        self.gateway.status = 'CREATION_ERROR'
        self.service.orders('user-a')
        next_preview = self.service.preview('user-a', self.data)
        self.assertNotEqual(preview['id'], next_preview['id'])
        self.assertNotIn('receipt', next_preview)

    def test_summary_rejects_a_wrong_wallet_even_when_totals_match(self):
        self.gateway.summary_orders = [{'employees': [
            {'document': '12345678900', 'cardValue': {'v131': 225.05}},
        ]}]
        with self.assertRaisesRegex(SwileError, 'diverge'):
            self.service.preview('user-a', self.data)

    def test_scheduled_gallery_refresh_updates_both_tabs_and_preserves_snapshot_on_failure(self):
        payload = {'last': True, 'orderGroups': [
            {'groupCode': 'PENDING', 'statusCode': 'WAITING_PAYMENT', 'valueCredit': 50,
             'requestDate': '2026-11-14', 'orders': [{'orderCode': 'A'}]},
        ]}
        with patch.object(self.gateway, 'request', return_value=payload) as upstream:
            pending, history = self.service.refresh_gallery()
            self.assertEqual([], pending[0]['documents'])
            self.assertEqual('2026-11-14', history[0]['requestDate'])
            upstream.assert_called_once()

        payload['orderGroups'][0]['statusCode'] = 'APPROVED'
        payload['orderGroups'][0]['orders'][0]['slipLink'] = 'https://dash-rh.swile.com.br/boleto/ORDER-A'
        self.now += 10
        reader = Service(self.gateway, self.database, clock=lambda: self.now)
        identity = {'oid': 'operator'}
        request = {'action': 'swile_orders', 'gallery': 'history'}
        with patch('swile_recharges.configured_service', return_value=reader), \
                patch.object(self.gateway, 'request', return_value=payload) as upstream:
            self.assertEqual(history, handle_portal(identity, {**request, 'snapshot': True})[1]['swile'])
            upstream.assert_not_called()
            status, result = handle_portal(identity, {**request, 'refresh': True})
            self.assertEqual(200, status)
            self.assertEqual([{'orderCode': 'A', 'kind': 'boleto'}], result['swile'][0]['documents'])
            self.assertEqual([], reader.gallery_orders(history=False))
            upstream.assert_called_once()
            upstream.side_effect = SwileError('Indisponível', 429)
            self.assertEqual(429, handle_portal(identity, {**request, 'refresh': True})[0])
            self.assertEqual(result['swile'], reader.gallery_orders(history=True))
            for malformed in ({'last': True}, {'last': True, 'orderGroups': {}}):
                upstream.side_effect = [dict(payload, last=False), malformed]
                self.assertEqual(502, handle_portal(identity, {**request, 'refresh': True})[0])
                self.assertEqual(result['swile'], reader.gallery_orders(history=True))

    def test_confirm_signals_gallery_after_saving_the_order(self):
        preview = self.service.preview('user-a', self.data)
        marker = self.database.parent / 'journal-gallery-request'
        marker.write_bytes(b'previous signal')
        receipt = self.service.confirm('user-a', preview['id'])
        self.assertEqual('SWO123', receipt['orderCode'])
        self.assertEqual(b'\n', marker.read_bytes())

    def test_app_order_refreshes_gallery_now_and_fetches_documents_after_one_hour(self):
        preview = self.service.preview('user-a', self.data)
        order = {'groupCode': 'SWO123', 'valueCredit': 225.05, 'statusCode': 'WAITING_PAYMENT',
                 'orders': [{'orderCode': 'A'}]}
        payload = {'last': True, 'orderGroups': []}
        self.service.confirm('user-a', preview['id'])
        with patch.object(self.gateway, 'request', return_value=payload) as upstream:
            self.assertEqual(0, self.service.refresh_queued_orders())
            payload['orderGroups'] = [order]
            self.assertEqual(1, self.service.refresh_queued_orders())
            self.assertEqual('SWO123', self.service.gallery_orders(history=False)[0]['orderCode'])

            self.now += 3599
            restarted = Service(self.gateway, self.database, clock=lambda: self.now)
            upstream.reset_mock()
            self.assertEqual(0, restarted.refresh_queued_orders())
            upstream.assert_not_called()

            self.now += 1
            order['orders'][0].update(
                slipLink='https://dash-rh.swile.com.br/boleto/ORDER-A',
                invoiceLink='https://nfe.prefeitura.sp.gov.br/contribuinte/notaprint.aspx?inscricao=1&nf=2&verificacao=X',
            )
            upstream.side_effect = SwileError('Indisponível', 429)
            with self.assertRaises(SwileError):
                restarted.refresh_queued_orders()
            self.assertEqual([], restarted.gallery_orders(history=False)[0]['documents'])
            upstream.side_effect = None
            self.assertEqual(1, restarted.refresh_queued_orders())
            self.assertEqual([{'orderCode': 'A', 'kind': 'boleto'}, {'orderCode': 'A', 'kind': 'invoice'}],
                             restarted.gallery_orders(history=False)[0]['documents'])
        restarted.confirm('user-a', preview['id'])
        with patch.object(self.gateway, 'request') as upstream:
            self.assertEqual(0, restarted.refresh_queued_orders())
            upstream.assert_not_called()

    def test_regular_gallery_refresh_does_not_schedule_orders_from_the_swile_portal(self):
        order = {'groupCode': 'PORTAL', 'valueCredit': 50, 'statusCode': 'WAITING_PAYMENT'}
        with patch.object(self.gateway, 'request', return_value={'last': True, 'orderGroups': [order]}) as upstream:
            self.assertEqual('PORTAL', self.service.refresh_gallery()[0][0]['orderCode'])
            self.now += 3600
            self.assertEqual(0, self.service.refresh_queued_orders())
            upstream.assert_called_once()

    def test_gallery_recovers_lost_create_response_without_user_reopening_the_app(self):
        self.gateway.uncertain = True
        preview = self.service.preview('user-a', self.data)
        self.assertEqual('UNCONFIRMED', self.service.confirm('user-a', preview['id'])['status'])
        order = {'groupCode': 'SWO123', 'valueCredit': 225.05, 'statusCode': 'WAITING_PAYMENT',
                 'totalEmployees': 1}
        fetch = self.gateway.request

        def request(path, **kwargs):
            if path == 'order/group':
                return {'last': True, 'orderGroups': [order]}
            return fetch(path, **kwargs)

        with patch.object(self.gateway, 'request', side_effect=request):
            self.assertEqual(1, self.service.refresh_queued_orders())
            self.assertEqual('SWO123', self.service.gallery_orders(history=False)[0]['orderCode'])
            self.assertEqual('SWO123', self.service.confirm('user-a', preview['id'])['orderCode'])
        self.assertEqual(1, sum(path == 'order/create' for path, _, _ in self.gateway.calls))

    def test_gallery_stops_retrying_a_missing_order_after_the_followup_window(self):
        preview = self.service.preview('user-a', self.data)
        self.service.confirm('user-a', preview['id'])
        with patch.object(self.gateway, 'request', return_value={'last': True, 'orderGroups': []}) as upstream:
            self.assertEqual(0, self.service.refresh_queued_orders())
            self.now += 3600 + 15 * 60
            with self.assertLogs(level='WARNING'):
                self.assertEqual(0, self.service.refresh_queued_orders())
            upstream.reset_mock()
            self.assertEqual(0, self.service.refresh_queued_orders())
            upstream.assert_not_called()

    def test_pending_gallery_paginates_corporate_orders_and_omits_closed_groups(self):
        slip = 'https://dash-rh.swile.com.br/boleto/A?token=k1.1800673199.example_token'
        nota = 'https://nfe.prefeitura.sp.gov.br/contribuinte/notaprint.aspx?inscricao=1&nf=2&verificacao=X'
        groups = [
            {'orderGroups': [
                {'groupCode': 'CLOSED', 'statusCode': 'APPROVED'},
                {'groupCode': 'CANCELED', 'statusCode': 'CANCELED'},
            ], 'last': False},
            {'orderGroups': [
                {'groupCode': 'PENDING', 'statusCode': 'WAITING_PAYMENT', 'valueCredit': 225.05,
                 'orders': [{'creditDate': '2026-12-02T02:00:00', 'orderCode': 'A', 'slipLink': slip, 'invoiceLink': nota},
                            {'creditDate': '2026-12-02T02:00:00', 'orderCode': 'B', 'slipLink': 'https://other.test/file.pdf'}]},
                {'groupCode': 'FAILED_CREATE', 'statusCode': 'CREATION_ERROR'},
            ], 'last': True},
        ]
        with patch.object(self.gateway, 'request', side_effect=groups) as request:
            self.assertEqual([{
                'orderCode': 'PENDING', 'status': 'WAITING_PAYMENT', 'creditCents': 22505, 'creditDate': '2026-12-01',
                'documents': [{'orderCode': 'A', 'kind': 'boleto'}, {'orderCode': 'A', 'kind': 'invoice'}],
            }], self.service.pending_orders())
        self.assertEqual([0, 1], [call.kwargs['query']['page'] for call in request.call_args_list])

    def test_pending_gallery_projects_details_without_guessing_card_or_credit_date(self):
        details = {'code': 'PARTIAL', 'statusCode': 'APPROVED_PARTIALLY', 'creditDate': '2026-12-01T03:00:00',
                   'orderList': [
                       {'statusCode': 'APPROVED', 'creditDate': '2026-12-01T03:00:00', 'totalValue': 125.05,
                        'employeeList': [{'name': 'Pessoa A', 'document': '12345678900', 'status': 'ACTIVE',
                                          'items': {'v13': 120.05, 'v5': 5}}]},
                       {'statusCode': 'APPROVED_PARTIALLY', 'creditDate': '2026-12-02T03:00:00', 'totalValue': 100,
                        'employeeList': [{'name': 'Pessoa B', 'status': 'INACTIVE', 'items': {'v13': 100}}]},
                   ]}
        with patch.object(self.gateway, 'request', return_value=details) as request, \
                patch('swile_recharges.configured_service', return_value=self.service):
            status, result = handle_portal({'oid': 'user-a'}, {
                'action': 'swile_orders', 'gallery': 'pending', 'orderCode': 'PARTIAL',
            })
        self.assertEqual(200, status)
        request.assert_called_once_with('order/group/PARTIAL')
        self.assertEqual({
            'orderCode': 'PARTIAL', 'status': 'APPROVED_PARTIALLY', 'creditCents': 22505, 'creditDate': '2026-12-01',
            'documents': [],
            'items': [
                {'name': 'Pessoa A', 'amountCents': 12505, 'status': 'APPROVED', 'creditDate': '2026-12-01'},
                {'name': 'Pessoa B', 'amountCents': 10000, 'status': None, 'orderStatus': 'APPROVED_PARTIALLY',
                 'creditDate': '2026-12-02'},
            ],
        }, result['swile'])

    def test_boleto_download_uses_a_browser_user_agent_for_the_swile_link(self):
        boleto = 'https://dash-rh.swile.com.br/boleto/ORDER-A'
        with patch('swile_recharges.build_opener') as opener:
            open_document = opener.return_value.open
            response = open_document.return_value.__enter__.return_value
            response.headers = Message()
            response.headers['Content-Type'] = 'application/pdf'
            response.read.return_value = b'%PDF-verified'

            def serve_boleto(request, *, timeout):
                self.assertEqual(boleto, request.full_url)
                self.assertEqual('application/pdf', request.get_header('Accept'))
                self.assertIsNone(request.get_header('Authorization'))
                if not request.get_header('User-agent', '').startswith('Mozilla/5.0 '):
                    raise HTTPError(boleto, 403, 'Request blocked', Message(), None)
                return open_document.return_value

            open_document.side_effect = serve_boleto
            self.assertEqual(b'%PDF-verified', download_document('boleto', boleto))
            self.assertEqual(1, open_document.call_count)

    def test_shared_boleto_download_uses_the_order_code_and_token(self):
        boleto = 'https://dash-rh.swile.com.br/boleto/ORDER-A?token=k1.1800673199.example_token'
        self.assertEqual(boleto, document_url('boleto', boleto))
        for bad in (boleto + '&token=another', boleto + '&redirect=elsewhere',
                    boleto.replace('token=', 'unknown='), boleto.replace('dash-rh.swile.com.br', 'external.test'),
                    boleto.replace('/boleto/', '/api/')):
            self.assertIsNone(document_url('boleto', bad))
        self.assertIsNone(document_url('boleto', boleto.split('=')[0] + '='))
        with patch('swile_recharges.build_opener') as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.headers = Message()
            response.headers['Content-Type'] = 'application/pdf'
            response.read.return_value = b'%PDF-verified'
            self.assertEqual(b'%PDF-verified', download_document('boleto', boleto))
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual('https://dash-rh.swile.com.br/api/v2/bank-slip/ORDER-A/shared', request.full_url)
            self.assertEqual('POST', request.get_method())
            self.assertEqual({'token': 'k1.1800673199.example_token'}, json.loads(request.data))
            self.assertEqual('application/json', request.get_header('Content-type'))
            self.assertIsNone(request.get_header('Authorization'))

    def test_document_download_only_accepts_verified_pdf_sources(self):
        municipal = 'https://nfe.prefeitura.sp.gov.br/contribuinte/notaprint.aspx?inscricao=1&nf=2&verificacao=X'
        expected = municipal.replace('notaprint.aspx', 'notaprintpdf.aspx')
        self.assertEqual(expected, document_url('invoice', municipal))
        for bad in (municipal.replace('https:', 'http:'), municipal + '&nf=4', municipal + '#ref',
                    municipal.replace('nfe.prefeitura.sp.gov.br', 'nfe.prefeitura.sp.gov.br.example.test'),
                    municipal.replace('/contribuinte/notaprint.aspx', '/redirect')):
            self.assertIsNone(document_url('invoice', bad))
        with patch('swile_recharges.build_opener') as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.headers.get_content_type.return_value = 'application/pdf'
            response.read.return_value = b'%PDF-verified'
            self.assertEqual(b'%PDF-verified', download_document('invoice', municipal))
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(expected, request.full_url)
            self.assertIsNone(request.get_header('Authorization'))
            self.assertIsNone(request.get_header('User-agent'))
            response.read.return_value = b'<html>PDF unavailable</html>'
            with self.assertRaises(SwileError):
                download_document('invoice', municipal)

    def test_documents_follow_their_provider_order_and_appear_when_issued(self):
        boleto = 'https://dash-rh.swile.com.br/boleto/ORDER-A'
        nota = 'https://nfe.prefeitura.sp.gov.br/contribuinte/notaprint.aspx?inscricao=1&nf=2&verificacao=X'
        group = {'code': 'GROUP', 'statusCode': 'WAITING_PAYMENT', 'orderList': [
            {'code': 'A', 'statusCode': 'CREATED', 'totalValue': 20, 'slipLink': boleto},
            {'code': 'B', 'statusCode': 'CREATED', 'totalValue': 30},
        ]}
        with patch.object(self.gateway, 'request', return_value=group):
            before = self.service.corporate_order_details('GROUP', pending_only=True)
            self.assertEqual([{'orderCode': 'A', 'kind': 'boleto'}], before['documents'])
            group['orderList'][1]['invoiceLink'] = nota
            group['orderList'][1]['slipLink'] = 'https://dash-rh.swile.com.br@external.test/boleto/test'
            after = self.service.corporate_order_details('GROUP', pending_only=False)
            self.assertEqual([{'orderCode': 'A', 'kind': 'boleto'}, {'orderCode': 'B', 'kind': 'invoice'}], after['documents'])
            self.assertNotIn('https://', str(after['documents']))
            with self.assertRaises(SwileError):
                self.service.corporate_document('GROUP', 'B', 'boleto')
            with patch('swile_recharges.download_document', return_value=b'%PDF-verified') as download:
                result = self.service.corporate_document('GROUP', 'B', 'invoice')
                download.assert_called_once_with('invoice', nota)
                self.assertEqual('Nota fiscal Swile B.pdf', result['fileName'])
                self.assertEqual('JVBERi12ZXJpZmllZA==', result['base64'])

    def test_pending_gallery_cannot_open_a_completed_order_by_code(self):
        with patch.object(self.gateway, 'request', return_value={
            'code': 'CLOSED', 'statusCode': 'APPROVED', 'orderList': [],
        }), patch('swile_recharges.configured_service', return_value=self.service):
            status, result = handle_portal({'oid': 'user-a'}, {
                'action': 'swile_orders', 'gallery': 'pending', 'orderCode': 'CLOSED',
            })
        self.assertEqual(404, status)
        self.assertNotIn('swile', result)

    def test_history_lists_and_opens_corporate_orders_missing_from_the_local_journal(self):
        groups = [
            {'orderGroups': [{'groupCode': 'OLD', 'statusCode': 'APPROVED', 'valueCredit': 50,
                              'requestDate': '2026-03-16T12:53:49', 'orders': []}], 'last': False},
            {'orderGroups': [{'groupCode': 'CANCEL', 'statusCode': 'CANCELED', 'valueCredit': 60,
                              'requestDate': '2026-11-10T01:12:32', 'orders': []}], 'last': True},
        ]
        detail = {'code': 'OLD', 'statusCode': 'APPROVED', 'orderList': [{'statusCode': 'APPROVED',
                  'totalValue': 50, 'employeeList': [{'name': 'Pessoa A', 'document': '12345678900',
                  'email': 'private@example.test', 'items': {'v13': 50}}]}]}
        with patch.object(self.gateway, 'request', side_effect=[*groups, detail]) as gateway, \
                patch('swile_recharges.configured_service', return_value=self.service):
            body = {'action': 'swile_orders', 'gallery': 'history'}
            status, response = handle_portal({'oid': 'user-a'}, body)
            self.assertEqual(200, status)
            self.assertEqual(['CANCEL', 'OLD'], [o['orderCode'] for o in response['swile']])
            self.assertEqual('2026-11-09', response['swile'][0]['requestDate'])
            status, response = handle_portal({'oid': 'user-a'}, {**body, 'orderCode': 'OLD'})
            self.assertEqual(200, status)
            self.assertEqual('APPROVED', response['swile']['status'])
            self.assertEqual({'name': 'Pessoa A', 'amountCents': 5000, 'status': 'APPROVED', 'creditDate': None},
                             response['swile']['items'][0])
            self.assertEqual([0, 1], [call.kwargs['query']['page'] for call in gateway.call_args_list[:2]])
        self.assertFalse(self.database.exists())


if __name__ == '__main__':
    unittest.main()

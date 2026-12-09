from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from hashlib import sha256
from pathlib import Path
from subprocess import TimeoutExpired
from tempfile import TemporaryDirectory
from threading import Event
import sys
import time
from types import SimpleNamespace
import unittest
from unittest.mock import call, patch

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

import dda_payment_scheduling
from dda_payment_scheduling import Scheduling, call_bank, handle_portal

KEY = 'a' * 64
BARCODE = '1' * 44
COMPANY = '2' * 14
IDENTITY = {'oid': 'finance-operator'}
DATE = '2026-12-04'


class Repository:
    company = COMPANY
    situation = 'Em aberto'
    provision = '93'
    existing_provisions = {93, 95}

    def read(self, item_id):
        return {'Id': item_id, 'CHAVE_DDA': KEY, 'CNPJ_PAGADOR': COMPANY,
                'CODIGO_BARRAS': BARCODE, 'VENCIMENTO': '2026-12-05', 'STATUS_DDA': 'Em aberto',
                'SITUACAO': self.situation, 'IDPEDIDO': '999',
                'DESCRITIVOPROVIS_x00c3_O': self.provision}

    def has_provision(self, item_id):
        return item_id in self.existing_provisions


class Bank:
    def __init__(self):
        self.calls = []
        self.release = None
        self.started = Event()
        self.outcome = {'status': 'scheduled', 'paymentId': 27}
        self.lookup_result = {'status': 'pending'}
        self.cancel_result = {'status': 'cancelled', 'paymentId': 27}
        self.can_confirm = True

    def __call__(self, operation, payload):
        self.calls.append((operation, payload.copy()))
        if operation == 'quote':
            return {'status': 'quoted', 'date': DATE, 'amountCents': 53042,
                    'beneficiary': 'Beneficiário de teste', 'canConfirm': self.can_confirm,
                    'bankQuote': {'identifier': 'verified'}, 'configuration': 'same'}
        if operation == 'dispatch':
            self.started.set()
            if self.release:
                self.release.wait(4)
            return self.outcome
        if operation == 'cancel':
            self.started.set()
            if self.release:
                self.release.wait(4)
            return self.cancel_result
        if operation == 'lookup':
            return self.lookup_result
        raise AssertionError(operation)


class SchedulingTests(unittest.TestCase):
    def setUp(self):
        storage = TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.bank = Bank()
        self.service = Scheduling(Path(storage.name) / 'state.db', bank=self.bank,
                                  today=lambda: date(2026, 11, 27))
        self.repository = Repository()

    def call(self, operation, *, identity=IDENTITY, authorize=lambda identity: identity['oid'], **body):
        return handle_portal(identity, {'action': 'dda_schedule_' + operation, **body},
                             self.repository, service=self.service, authorize=authorize)['ddaSchedule']

    def quote(self, day=DATE, *, identity=IDENTITY):
        proof = self.call('challenge', identity=identity, itemId=12, key=KEY)
        with patch.object(self.service, 'verify_microsoft', return_value=None):
            self.call('authenticate', identity=identity, authorization=proof['authorization'], idToken='proof')
        return self.call('quote', identity=identity, itemId=12, key=KEY, date=day, authorization=proof['authorization'])

    def cancel_request(self, quote, *, key=KEY):
        order_id = quote['quoteId']
        proof = self.call('challenge', itemId=12, key=key, orderId=order_id)
        with patch.object(self.service, 'verify_microsoft', return_value=None):
            self.call('authenticate', authorization=proof['authorization'], idToken='proof')
        return dict(itemId=12, key=key, orderId=order_id, authorization=proof['authorization'])

    def enrollment_request(self, private=None, code='d' * 64):
        private = private or ec.generate_private_key(ec.SECP256R1())
        public = private.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
        proof = private.sign(f'energetico-dda-enroll:v1:{code}'.encode(), ec.ECDSA(hashes.SHA256()))
        return private, {'code': code, 'publicKey': b64encode(public).decode(), 'signature': b64encode(proof).decode()}

    @staticmethod
    def device_signature(private, quote_id):
        proof = private.sign(f'energetico-dda-schedule:v1:{quote_id}'.encode(), ec.ECDSA(hashes.SHA256()))
        return b64encode(proof).decode()

    def stage_enrollment(self, request, *, owner=IDENTITY['oid'], email=None, ttl=600):
        selector = {'email': email} if email is not None else {'owner': owner}
        config = {**selector, 'expires': int(self.service.clock() + ttl),
                  'codeHash': sha256(request['code'].encode()).hexdigest()}
        provision = patch.object(self.service, 'read_device_enrollment', return_value=config)
        provision.start()
        self.addCleanup(provision.stop)

    def add_fixture_device(self):
        private, request = self.enrollment_request()
        self.stage_enrollment(request)
        self.call('device_enroll', **request)
        return private

    def confirm(self, *, quoteId, identity=IDENTITY):
        if not hasattr(self, 'fixture_private'):
            self.fixture_private = self.add_fixture_device()
        signature = self.device_signature(self.fixture_private, quoteId)
        return self.call('confirm', quoteId=quoteId, signature=signature, identity=identity)

    def test_legacy_confirm_cannot_dispatch_without_the_pinned_device(self):
        quote = self.quote()
        with self.assertRaises(PermissionError):
            self.call('confirm', quoteId=quote['quoteId'])
        self.assertEqual([op for op, _ in self.bank.calls], ['quote'])

    def test_device_enrollment_is_private_owner_only_and_cannot_be_replaced(self):
        _, request = self.enrollment_request()
        _, other = self.enrollment_request()
        self.stage_enrollment(request)
        self.assertEqual(self.call('device_status')['status'], 'device_enrollment_available')
        other_identity = {'oid': 'different-operator'}
        self.assertEqual(self.call('device_status', identity=other_identity)['status'], 'device_unavailable')
        with self.assertRaises(PermissionError):
            self.call('device_enroll', identity=other_identity, **request)
        with self.assertRaises(PermissionError):
            self.call('device_enroll', **{**request, 'signature': other['signature']})
        self.assertEqual(self.call('device_enroll', **request)['status'], 'device_authorized')
        self.assertEqual(self.call('device_status', publicKey=request['publicKey'])['status'], 'device_authorized')
        self.assertEqual(self.call('device_status', publicKey=other['publicKey'])['status'], 'device_unavailable')
        with self.assertRaises(PermissionError):
            self.call('device_enroll', **other)
        with self.assertRaises(PermissionError):
            self.call('device_enroll', **request)

    def test_expired_device_enrollment_cannot_be_used(self):
        _, request = self.enrollment_request()
        self.stage_enrollment(request, ttl=-5)
        self.assertEqual(self.call('device_status')['status'], 'device_unavailable')
        with self.assertRaises(PermissionError):
            self.call('device_enroll', **request)

    def test_email_enrollment_requires_verified_exact_email_and_pins_oid(self):
        _, request = self.enrollment_request()
        self.stage_enrollment(request, email='owner@example.com')
        signed_in = {**IDENTITY, 'preferred_username': 'Owner@Example.Com'}
        different_operator = {'oid': 'another-id', 'email': 'other@example.com'}
        self.assertEqual(self.call('device_status', identity=signed_in)['status'], 'device_enrollment_available')
        self.assertEqual(self.call('device_status', identity=different_operator)['status'], 'device_unavailable')
        with self.assertRaises(PermissionError):
            self.call('device_enroll', identity=different_operator, **request)
        with self.assertRaises(ValueError):
            self.call('device_enroll', identity=different_operator, email='owner@example.com', **request)
        self.assertEqual(self.call('device_enroll', identity=signed_in, **request)['status'], 'device_authorized')
        alias = {'oid': 'another-id', 'email': 'owner@example.com'}
        self.assertEqual(self.call('device_status', identity=alias, publicKey=request['publicKey'])['status'], 'device_unavailable')

    def test_confirmation_binds_the_pinned_device_to_each_reviewed_quote(self):
        private, request = self.enrollment_request()
        other, _ = self.enrollment_request()
        self.stage_enrollment(request)
        self.call('device_enroll', **request)
        quote = self.quote()
        quote_id = quote['quoteId']
        other_quote = self.quote()['quoteId']
        for signature in (self.device_signature(other, quote_id), self.device_signature(private, other_quote), '%%%'):
            with self.assertRaises(PermissionError):
                self.call('confirm', quoteId=quote_id, signature=signature)
        signature = self.device_signature(private, quote_id)
        self.assertEqual([op for op, _ in self.bank.calls], ['quote', 'quote'])
        self.assertEqual(self.call('confirm', quoteId=quote_id, signature=signature)['status'], 'scheduled')
        self.assertEqual(self.call('confirm', quoteId=quote_id, signature=signature)['status'], 'scheduled')
        self.assertEqual([op for op, _ in self.bank.calls].count('dispatch'), 1)
        self.assertEqual(self.call('pending_quote', itemId=12, key=KEY), {'status': 'none'})

    def test_enrolled_key_does_not_authorize_a_different_operator(self):
        private = self.add_fixture_device()
        identity = {'oid': 'different-operator'}
        quote = self.quote(identity=identity)
        with self.assertRaises(PermissionError):
            self.call('confirm', identity=identity, quoteId=quote['quoteId'],
                      signature=self.device_signature(private, quote['quoteId']))
        self.assertEqual([op for op, _ in self.bank.calls], ['quote'])

    def test_legacy_review_is_neither_returned_nor_sent(self):
        private = self.add_fixture_device()
        quote = self.quote()
        with self.service.database(write=True) as database:
            database.execute('DELETE FROM quote_device_review WHERE quote=?', (quote['quoteId'],))
        self.assertEqual(self.call('pending_quote', itemId=12, key=KEY), {'status': 'none'})
        with self.assertRaisesRegex(ValueError, 'expirou'):
            self.call('confirm', quoteId=quote['quoteId'], signature=self.device_signature(private, quote['quoteId']))
        self.assertEqual([op for op, _ in self.bank.calls], ['quote'])

    def test_revocation_burns_used_enrollment_code_and_blocks_the_former_phone(self):
        private, request = self.enrollment_request()
        self.stage_enrollment(request)
        self.call('device_enroll', **request)
        quote = self.quote()
        with self.service.database(write=True) as database:
            database.execute('DELETE FROM payment_device WHERE slot=1')
        self.assertEqual(self.call('device_status')['status'], 'device_unavailable')
        with self.assertRaises(PermissionError):
            self.call('device_enroll', **request)
        with self.assertRaises(PermissionError):
            self.call('confirm', quoteId=quote['quoteId'], signature=self.device_signature(private, quote['quoteId']))
        self.assertEqual([op for op, _ in self.bank.calls], ['quote'])

    def test_pending_review_is_latest_valid_exact_and_hides_banking_data(self):
        self.quote()
        latest = self.quote()
        self.assertEqual(self.call('pending_quote', itemId=12, key=KEY), latest)
        self.assertEqual(self.call('pending_quote', itemId=13, key=KEY), {'status': 'none'})
        self.assertEqual(self.call('pending_quote', itemId=12, key='b' * 64), {'status': 'none'})
        self.assertEqual(self.call('pending_quote', identity={'oid': 'another'}, itemId=12, key=KEY), {'status': 'none'})
        current_time = self.service.clock()
        self.service.clock = lambda: current_time + 310
        self.assertEqual(self.call('pending_quote', itemId=12, key=KEY), {'status': 'none'})

    def test_cancellation_targets_the_exact_owned_order_once(self):
        quote = self.quote()
        receipt = self.confirm(quoteId=quote['quoteId'])
        self.assertEqual(receipt['orderId'], quote['quoteId'])
        self.assertEqual(self.call('list')['entries'][0]['orderId'], quote['quoteId'])
        request = self.cancel_request(quote)
        with self.assertRaises(PermissionError):
            self.call('cancel', identity={'oid': 'different-operator'}, **request)
        with self.assertRaises(PermissionError):
            self.call('cancel', **{**request, 'orderId': '1' * 32})
        self.assertEqual(self.call('cancel', **request)['status'], 'cancelled')
        self.assertEqual(self.call('cancel', **request)['status'], 'cancelled')
        self.assertEqual(self.call('list')['entries'], [])
        tombstone = self.call('list', includeCancellations=True)['entries'][0]
        self.assertEqual(tombstone['status'], 'cancelled')
        self.assertIn('observedAt', tombstone)
        self.assertEqual([operation for operation, _ in self.bank.calls], ['quote', 'dispatch', 'cancel'])
        self.assertEqual(self.bank.calls[-1][1]['paymentId'], 27)

    def test_cancellation_authentication_does_not_authorize_scheduling(self):
        quote = self.quote()
        self.confirm(quoteId=quote['quoteId'])
        request = self.cancel_request(quote)
        with self.assertRaises(PermissionError):
            self.call('quote', itemId=12, key=KEY, date=DATE, authorization=request['authorization'])
        regular = self.call('challenge', itemId=12, key=KEY)
        with patch.object(self.service, 'verify_microsoft', return_value=None):
            self.call('authenticate', authorization=regular['authorization'], idToken='proof')
        with self.assertRaises(PermissionError):
            self.call('cancel', **{**request, 'authorization': regular['authorization']})
        self.assertEqual([operation for operation, _ in self.bank.calls], ['quote', 'dispatch'])

    def test_pending_cancellation_reconciles_without_resubmitting(self):
        quote = self.quote()
        self.confirm(quoteId=quote['quoteId'])
        self.bank.cancel_result = {'status': 'pending'}
        request = self.cancel_request(quote)
        self.bank.started.clear()
        self.bank.release = Event()
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(self.call, 'cancel', **request)
            self.assertTrue(self.bank.started.wait(2))
            try:
                self.assertEqual(self.call('cancel', **request)['status'], 'cancel_pending')
                self.assertEqual(self.call('status', itemId=12, key=KEY, orderId=quote['quoteId'])['status'], 'cancel_pending')
            finally:
                self.bank.release.set()
            self.assertEqual(pending.result()['status'], 'cancel_pending')
        for outcome in ({'status': 'scheduled', 'paymentId': 27},
                        {'status': 'cancelled', 'paymentId': 99}):
            self.bank.lookup_result = outcome
            self.assertEqual(self.call('status', itemId=12, key=KEY, orderId=quote['quoteId'])['status'], 'cancel_pending')
        self.bank.lookup_result = {'status': 'cancelled', 'paymentId': 27}
        self.assertEqual(self.call('status', itemId=12, key=KEY, orderId=quote['quoteId'])['status'], 'cancelled')
        self.assertEqual([op for op, _ in self.bank.calls].count('cancel'), 1)

    def test_unavailable_permission_leaves_schedule_and_requires_fresh_proof(self):
        quote = self.quote()
        self.confirm(quoteId=quote['quoteId'])
        self.bank.cancel_result = {'status': 'cancel_scope_unavailable'}
        request = self.cancel_request(quote)
        receipt = self.call('cancel', **request)
        self.assertEqual(receipt['status'], 'scheduled')
        self.assertIn('permissão', receipt['message'])
        self.assertEqual(self.call('list')['entries'][0]['status'], 'scheduled')
        with self.assertRaises(PermissionError):
            self.call('cancel', **request)

    def test_bank_error_detail_is_stored_without_exposing_it_to_the_client(self):
        self.bank.outcome = {'status': 'pending', 'httpStatus': 422, 'traceId': 'abcdef0123456789',
                             'errorCodes': ['0001'], 'errorDetails': ['Motivo detalhado do banco']}
        quote = self.quote()
        result = self.confirm(quoteId=quote['quoteId'])
        self.assertEqual(result['status'], 'pending')
        self.assertNotIn('errorDetails', result)
        with self.service.database() as database:
            row = database.execute('SELECT item, operation, http_status, trace_id, details FROM bank_error_diagnostics').fetchone()
        self.assertEqual((row['item'], row['operation'], row['http_status'], row['trace_id']),
                         (12, 'dispatch', 422, 'abcdef0123456789'))
        self.assertIn('Motivo detalhado do banco', row['details'])

    def test_quote_uses_the_authoritative_barcode_and_omits_private_banking_data(self):
        quote = self.quote()
        self.assertEqual(self.bank.calls, [('quote', {
            'barcode': BARCODE, 'company': COMPANY, 'date': DATE, 'due': '2026-12-05'})])
        self.assertEqual(quote['amountCents'], 53042)
        self.assertTrue(quote['canConfirm'])
        self.assertNotIn('bankQuote', quote)
        self.assertNotIn('configuration', quote)

    def test_today_and_past_days_never_call_the_bank(self):
        for day in ('2026-11-27', '2026-11-26', '2025-12-31'):
            with self.subTest(day=day), self.assertRaisesRegex(ValueError, 'data futura'):
                self.call('quote', itemId=12, key=KEY, date=day, authorization='a' * 32)
        self.assertEqual(self.bank.calls, [])

    def test_invalid_or_deleted_provision_blocks_quote_even_when_order_is_linked(self):
        for provision in (None, '', '0', 'N/A', '999', True):
            self.repository.provision = provision
            with self.subTest(provision=provision), self.assertRaisesRegex(ValueError, 'descritivo de provisão'):
                self.quote()
        self.assertEqual(self.bank.calls, [])

    def test_confirm_rereads_provision_and_requires_the_same_link_as_quote(self):
        quote = self.quote()
        for provision in (None, '95'):
            self.repository.provision = provision
            with self.subTest(provision=provision), self.assertRaisesRegex(ValueError, 'descritivo de provisão'):
                self.confirm(quoteId=quote['quoteId'])
        self.assertEqual([operation for operation, _ in self.bank.calls], ['quote'])
        self.repository.provision = '93'
        self.assertEqual(self.confirm(quoteId=quote['quoteId'])['status'], 'scheduled')
        self.repository.provision = None
        self.assertEqual(self.confirm(quoteId=quote['quoteId'])['status'], 'scheduled')
        self.assertEqual([operation for operation, _ in self.bank.calls], ['quote', 'dispatch'])

    def test_a_graph_session_alone_cannot_quote_or_dispatch(self):
        with self.assertRaises(PermissionError):
            self.call('quote', itemId=12, key=KEY, date=DATE)
        self.assertEqual(self.bank.calls, [])

    def test_microsoft_challenge_is_bound_to_boleto_identity_and_one_dispatch(self):
        challenge = self.call('challenge', itemId=12, key=KEY)
        auth_id = challenge['authorization']
        with self.assertRaises(PermissionError):
            self.call('quote', itemId=12, key=KEY, date=DATE, authorization=auth_id)
        with patch.object(self.service, 'verify_microsoft', return_value=None) as verify:
            with self.assertRaises(PermissionError):
                self.call('authenticate', identity={'oid': 'other'}, authorization=auth_id, idToken='proof')
            self.assertEqual(self.call('authenticate', authorization=auth_id, idToken='proof')['status'], 'authorized')
            with self.assertRaises(PermissionError):
                self.call('authenticate', authorization=auth_id, idToken='proof')
            verify.assert_called_once()
        with self.assertRaises(PermissionError):
            self.call('quote', itemId=13, key=KEY, date=DATE, authorization=auth_id)
        quote = self.call('quote', itemId=12, key=KEY, date=DATE, authorization=auth_id)
        self.assertEqual(self.confirm(quoteId=quote['quoteId'])['status'], 'scheduled')
        self.assertEqual(self.confirm(quoteId=quote['quoteId'])['status'], 'scheduled')
        with self.assertRaises(PermissionError):
            self.call('quote', itemId=12, key=KEY, date=DATE, authorization=auth_id)
        self.assertEqual([operation for operation, _ in self.bank.calls], ['quote', 'dispatch'])

    def test_signed_microsoft_proof_requires_fresh_authentication_and_correct_claims(self):
        import jwt
        from cryptography.hazmat.primitives.asymmetric import rsa

        private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        owner, nonce, now = IDENTITY['oid'], 'test-challenge', int(time.time())
        signer = SimpleNamespace(get_signing_key_from_jwt=lambda _: SimpleNamespace(key=private.public_key()))
        self.service.microsoft_keys = signer
        base_claims = {
            'oid': owner, 'tid': dda_payment_scheduling.MICROSOFT_TENANT, 'nonce': nonce,
            'aud': dda_payment_scheduling.MICROSOFT_APP, 'iss': dda_payment_scheduling.MICROSOFT_LOGIN + '/v2.0',
            'auth_time': now, 'iat': now, 'nbf': now, 'exp': now + 300,
        }
        challenge = {'nonce': nonce, 'issued': now}
        self.service.verify_microsoft(jwt.encode(base_claims, private, algorithm='RS256'), owner, challenge)
        for changes in ({'oid': 'other'}, {'tid': 'other'}, {'nonce': 'other'}, {'aud': 'other'}, {'iss': 'other'},
                        {'auth_time': now - 30}, {'auth_time': None}, {'auth_time': str(now)}, {'exp': now - 60}):
            with self.subTest(changes=changes), self.assertRaises(PermissionError):
                self.service.verify_microsoft(jwt.encode(base_claims | changes, private, algorithm='RS256'), owner, challenge)
        stale = {key: value for key, value in base_claims.items() if key != 'auth_time'}
        with self.assertRaises(PermissionError):
            self.service.verify_microsoft(jwt.encode(stale, private, algorithm='RS256'), owner, challenge)

    def test_midnight_between_quote_and_confirm_prevents_dispatch(self):
        days = iter((date(2026, 11, 27), date(2026, 11, 27), date.fromisoformat(DATE)))
        self.service.today = lambda: next(days)
        quote = self.quote()
        with self.assertRaises(ValueError):
            self.confirm(quoteId=quote['quoteId'])
        self.assertEqual([operation for operation, _ in self.bank.calls], ['quote'])

    def test_read_only_quote_cannot_be_used_to_send_order(self):
        self.bank.can_confirm = False
        quote = self.quote()
        self.assertFalse(quote['canConfirm'])
        self.assertNotIn('quoteId', quote)
        self.assertEqual([operation for operation, _ in self.bank.calls], ['quote'])

    def test_confirmation_reuses_the_session_held_by_its_quote(self):
        worker = """
import json, sys
first = json.loads(sys.stdin.readline())
print(json.dumps({'status': 'quoted', 'date': first['date'], 'beneficiary': 'Fornecedor',
                  'amountCents': 53042, 'canConfirm': True, 'configuration': 'same', 'bankQuote': {}}), flush=True)
second = json.loads(sys.stdin.readline())
assert first['barcode'] == second['barcode'] and first['date'] == second['date']
print('DDA_DISPATCH_PREFLIGHT_V1', flush=True)
print('DDA_DISPATCH_STARTED_V1', flush=True)
print(json.dumps({'status': 'scheduled', 'paymentId': 27}), flush=True)
"""
        self.service.bank = dda_payment_scheduling.BankSessions()
        with patch.object(dda_payment_scheduling, 'bank_command', return_value=[sys.executable, '-c', worker]) as command:
            result = self.quote()
            self.assertNotIn('bankSession', result)
            self.assertEqual(self.confirm(quoteId=result['quoteId'])['status'], 'scheduled')
            self.assertEqual(command.call_count, 1)

    def test_warm_dispatch_checks_the_submission_marker_on_disconnect(self):
        worker = """
import json, sys
sys.stdin.readline()
print(json.dumps({'status': 'quoted', 'canConfirm': True}), flush=True)
sys.stdin.readline()
if sys.argv[1] in ('preflight', 'submitted'):
    print('DDA_DISPATCH_PREFLIGHT_V1', flush=True)
if sys.argv[1] == 'submitted':
    print('DDA_DISPATCH_STARTED_V1', flush=True)
"""
        for stage, status in (('idle', 'not_sent'), ('preflight', 'not_sent'), ('submitted', 'pending')):
            with self.subTest(stage=stage):
                sessions = dda_payment_scheduling.BankSessions()
                with patch.object(dda_payment_scheduling, 'bank_command',
                                  return_value=[sys.executable, '-c', worker, stage]) as command:
                    quote = sessions('quote', {})
                    self.assertEqual(sessions('dispatch', {'bankSession': quote['bankSession']}), {'status': status})
                    self.assertEqual(command.call_count, 1)

    def test_quotes_without_a_retained_session_use_the_existing_transport(self):
        sessions = dda_payment_scheduling.BankSessions()
        payload = {'barcode': BARCODE}
        with patch.object(dda_payment_scheduling, 'call_bank', return_value={'status': 'pending'}) as fallback:
            self.assertEqual(sessions('dispatch', payload), {'status': 'pending'})
            fallback.assert_called_once_with('dispatch', payload)

    def test_uncertain_dispatch_reconciles_by_the_same_key_without_sending_again(self):
        self.bank.outcome = {'status': 'pending'}
        quote_id = self.quote()['quoteId']
        self.assertEqual(self.confirm(quoteId=quote_id)['status'], 'pending')
        self.bank.lookup_result = {'status': 'scheduled', 'paymentId': 27}
        self.assertEqual(self.confirm(quoteId=quote_id)['status'], 'scheduled')
        dispatch, lookup = self.bank.calls[1:]
        self.assertEqual((dispatch[0], lookup[0]), ('dispatch', 'lookup'))
        self.assertEqual(dispatch[1]['orderKey'], lookup[1]['orderKey'])
        self.assertEqual(self.call('list')['entries'][0]['date'], DATE)
        self.assertEqual([op for op, _ in self.bank.calls].count('dispatch'), 1)

    def test_acknowledged_dispatch_without_receipt_cannot_be_sent_twice(self):
        self.bank.outcome = {'status': 'scheduled', 'bankAcknowledged': True,
                             'httpStatus': 204, 'traceId': 'abcdef0123456789'}
        quote_id = self.quote()['quoteId']
        with self.assertLogs('dda_payment_scheduling', level='INFO') as events:
            receipt = self.confirm(quoteId=quote_id)
        self.assertEqual(receipt['status'], 'scheduled')
        self.assertNotIn('traceId', receipt)
        self.assertIn('http=204', events.output[0])
        self.assertEqual(self.call('status', itemId=12, key=KEY)['status'], 'scheduled')
        self.assertEqual(self.confirm(quoteId=quote_id)['status'], 'scheduled')
        self.assertEqual([op for op, _ in self.bank.calls].count('dispatch'), 1)

    def test_non_acknowledged_success_without_bank_id_stays_pending(self):
        self.bank.outcome = {'status': 'scheduled'}
        quote_id = self.quote()['quoteId']
        self.assertEqual(self.confirm(quoteId=quote_id)['status'], 'pending')

    def test_preflight_timeout_keeps_the_boleto_eligible_for_a_new_quote(self):
        quote_id = self.quote()['quoteId']

        def bank(operation, payload):
            return call_bank(operation, payload) if operation == 'dispatch' else self.bank(operation, payload)

        self.service.bank = bank
        with patch('dda_payment_scheduling.subprocess.Popen') as popen:
            process = popen.return_value.__enter__.return_value
            process.communicate.side_effect = [
                TimeoutExpired('pwsh', 35), ('', 'DDA_DISPATCH_PREFLIGHT_V1\n'),
            ]
            self.assertEqual(self.confirm(quoteId=quote_id)['status'], 'not_sent')
            process.kill.assert_called_once()
        self.assertEqual(self.call('status', itemId=12, key=KEY)['status'], 'not_sent')
        self.assertNotEqual(self.quote()['quoteId'], quote_id)

    def test_timeout_checks_drained_output_for_submission_and_supports_older_readers(self):
        for output in ('DDA_DISPATCH_PREFLIGHT_V1\nDDA_DISPATCH_STARTED_V1\n', ''):
            with self.subTest(output=output), patch('dda_payment_scheduling.subprocess.Popen') as popen:
                process = popen.return_value.__enter__.return_value
                process.communicate.side_effect = [
                    TimeoutExpired('pwsh', 35, stderr=b'DDA_DISPATCH_PREFLIGHT_V1\n'), ('', output),
                ]
                self.assertEqual(call_bank('dispatch', {}), {'status': 'pending'})
                self.assertEqual(process.communicate.call_args_list, [call('{}', timeout=35), call()])

    def test_concurrent_confirmation_claims_the_boleto_once(self):
        self.bank.release = Event()
        quote_a = self.quote()['quoteId']
        quote_b = self.quote()['quoteId']
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(self.confirm, quoteId=quote_a)
            try:
                self.assertTrue(self.bank.started.wait(4))
                self.assertEqual(self.confirm(quoteId=quote_b)['status'], 'pending')
            finally:
                self.bank.release.set()
            self.assertEqual(first.result()['status'], 'scheduled')
        self.assertEqual([op for op, _ in self.bank.calls].count('dispatch'), 1)

    def test_another_identity_cannot_reuse_the_quote(self):
        quote_id = self.quote()['quoteId']
        with self.assertRaises(PermissionError):
            self.confirm(identity={'oid': 'other-operator'}, quoteId=quote_id)
        self.assertEqual([op for op, _ in self.bank.calls], ['quote'])

    def test_a_confirmed_cancellation_allows_a_new_quote_without_an_automatic_dispatch(self):
        quote_id = self.quote()['quoteId']
        self.assertEqual(self.confirm(quoteId=quote_id)['status'], 'scheduled')
        self.bank.lookup_result = {'status': 'cancelled', 'paymentId': 27}
        self.assertEqual(self.call('status', itemId=12, key=KEY)['status'], 'cancelled')
        new_quote = self.quote()['quoteId']
        self.assertNotEqual(new_quote, quote_id)
        self.assertEqual([op for op, _ in self.bank.calls], ['quote', 'dispatch', 'lookup', 'quote'])

    def test_an_already_paid_row_blocks_confirmation_even_with_an_old_open_bank_status(self):
        quote_id = self.quote()['quoteId']
        self.repository.situation = 'Pago (liquidado)'
        with self.assertRaises(ValueError):
            self.confirm(quoteId=quote_id)
        self.assertEqual([op for op, _ in self.bank.calls], ['quote'])

    def test_expiry_and_cleanup_during_sharepoint_read_cannot_leave_an_orphan_order(self):
        self.service.clock = lambda: self.clock
        self.clock = 1000
        quote_id = self.quote()['quoteId']
        original_read = self.repository.read

        def read_after_expiry(item_id):
            self.repository.read = original_read
            self.clock += 301
            self.quote()
            return original_read(item_id)

        self.repository.read = read_after_expiry
        with self.assertRaises(ValueError):
            self.confirm(quoteId=quote_id)
        self.assertEqual([op for op, _ in self.bank.calls], ['quote', 'quote'])


if __name__ == '__main__':
    unittest.main()

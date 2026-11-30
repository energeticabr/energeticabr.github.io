import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from pix_transfer import TransferService, authorized_owner, handle_portal

ID = 'E00000000202611301200ABCDEFGHIJK'
ACCOUNT = 'test-config'


class FakeBank:
    def __init__(self):
        self.calls = []
        self.allowed = True
        self.state = 'paid'
        self.block = None
        self.quotes = 0

    def __call__(self, operation, payload):
        self.calls.append((operation, payload))
        if operation == 'probe':
            return {'status': 'available' if self.allowed else 'unavailable'}
        if operation == 'quote':
            self.quotes += 1
            identifier = ID if self.quotes == 1 else ID[:-2] + f'{self.quotes:02}'
            return {'status': 'review', 'endToEndId': identifier, 'beneficiary': 'Empresa Exemplo',
                    'document': '12345678000199', 'configuration': ACCOUNT}
        if operation == 'dispatch' and self.block:
            self.block[0].set()
            self.block[1].wait(4)
        if operation == 'dispatch' and self.state == 'timeout':
            raise TimeoutError
        return {'status': self.state, 'endToEndId': payload['endToEndId']}


class PixTransferTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.bank = FakeBank()
        self.now = 1000
        self.service = TransferService(Path(temp.name) / 'state.sqlite3', bank=self.bank, clock=lambda: self.now)

    def quote(self):
        return self.service.quote('operator', 'loja@example.test', 1599)

    def test_unavailable_app_is_visible_without_creating_bank_order(self):
        self.bank.allowed = False
        self.assertEqual(self.service.list('operator'), {'status': 'unavailable', 'entries': [], 'favorites': []})
        self.assertEqual([name for name, _ in self.bank.calls], ['probe'])

    def test_confirmation_is_owned_and_reuses_the_transaction_after_retry(self):
        quote = self.quote()
        self.assertEqual(quote['document'], '••••••••••0199')
        self.assertNotIn('endToEndId', quote)
        self.assertEqual(self.service.confirm('other', quote['id'])['status'], 'expired')
        self.assertEqual(self.service.confirm('operator', quote['id'])['status'], 'paid')
        self.assertEqual(self.service.confirm('operator', quote['id'])['status'], 'paid')
        sends = [payload for operation, payload in self.bank.calls if operation == 'dispatch']
        self.assertEqual(len(sends), 1)
        self.assertEqual((sends[0]['endToEndId'], sends[0]['amountCents']), (ID, 1599))

    def test_unanswered_confirmation_survives_reload_and_is_only_reconciled(self):
        quote = self.quote()
        self.bank.state = 'timeout'
        self.assertEqual(self.service.confirm('operator', quote['id'])['status'], 'pending')
        replay = TransferService(self.service.path, bank=self.bank, clock=lambda: self.now)
        self.assertEqual(replay.list('operator')['entries'][0]['id'], quote['id'])
        self.assertEqual(replay.quote('operator', 'loja@example.test', 1599)['status'], 'pending')
        self.bank.state = 'paid'
        self.assertEqual(replay.status('operator', quote['id'])['status'], 'paid')
        self.assertEqual([name for name, _ in self.bank.calls].count('dispatch'), 1)
        self.assertEqual([name for name, _ in self.bank.calls].count('lookup'), 1)

    def test_concurrent_confirmation_is_claimed_once(self):
        quote = self.quote()
        started, release = threading.Event(), threading.Event()
        self.bank.block = (started, release)
        result = []
        thread = threading.Thread(target=lambda: result.append(self.service.confirm('operator', quote['id'])))
        thread.start()
        try:
            self.assertTrue(started.wait(3))
            self.assertEqual(self.service.confirm('operator', quote['id'])['status'], 'pending')
        finally:
            release.set()
            thread.join(4)
        self.assertEqual(result[0]['status'], 'paid')
        self.assertEqual([name for name, _ in self.bank.calls].count('dispatch'), 1)

    def test_expired_review_cannot_send(self):
        quote = self.quote()
        self.now += 301
        self.assertEqual(self.service.confirm('operator', quote['id'])['status'], 'expired')
        self.assertNotIn('dispatch', [name for name, _ in self.bank.calls])

    def test_other_operator_cannot_confirm_a_second_payment_while_the_first_is_uncertain(self):
        first = self.quote()
        self.bank.state = 'timeout'
        self.assertEqual(self.service.confirm('operator', first['id'])['status'], 'pending')
        other = self.service.quote('other', 'loja@example.test', 1599)
        self.assertEqual(other['status'], 'duplicate_pending')
        self.assertEqual([name for name, _ in self.bank.calls].count('dispatch'), 1)

    def test_other_amount_can_proceed_while_previous_result_is_uncertain(self):
        original = self.quote()
        self.bank.state = 'timeout'
        self.service.confirm('operator', original['id'])
        new = self.service.quote('operator', 'loja@example.test', 1600)
        self.assertEqual(new['status'], 'review')
        self.bank.state = 'paid'
        self.assertEqual(self.service.confirm('operator', new['id'])['status'], 'paid')
        self.assertEqual([entry['id'] for entry in self.service.list('operator')['entries']],
                         [original['id'], new['id']])

    def test_a_parallel_review_cannot_repeat_a_payment_just_finalized(self):
        first = self.quote()
        duplicate = self.service.quote('other', 'loja@example.test', 1599)
        self.assertEqual(self.service.confirm('operator', first['id'])['status'], 'paid')
        self.assertEqual(self.service.confirm('other', duplicate['id'])['status'], 'duplicate_pending')
        self.assertEqual([name for name, _ in self.bank.calls].count('dispatch'), 1)


    def test_reassigned_email_does_not_inherit_pix_permission(self):
        oid = '5ab86061-73f8-4a3e-8025-8019b193119f'
        path = self.service.path.with_name('access.json')
        path.write_text(json.dumps({'objectIds': [oid]}), encoding='utf-8')
        with patch('pix_transfer.ACCESS', path):
            self.assertIsNone(authorized_owner({'oid': '5ab86061-73f8-4a3e-8025-8019b193119a',
                                                'email': 'operador@example.test'}))
            self.assertEqual(authorized_owner({'oid': oid, 'email': 'alterado@example.test'}), oid)

    def test_unauthorized_identity_cannot_initiate_bank_lookup(self):
        result = handle_portal({'oid': 'other'}, {'action': 'pix_transfer_quote',
            'pixKey': 'cliente@example.test', 'amountCents': 1599},
            service=self.service, authorize=lambda _: None)
        self.assertEqual(result['pixTransfer']['status'], 'unauthorized')
        self.assertEqual(self.bank.calls, [])


if __name__ == '__main__':
    unittest.main()

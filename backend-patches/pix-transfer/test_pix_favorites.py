import tempfile
import unittest
from pathlib import Path

from pix_transfer import TransferService, handle_portal


class FavoritesTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / 'orders.sqlite3'
        self.bank_calls = []
        self.service = TransferService(self.path, bank=self.bank)
        self.key = 'fornecedor@example.test'

    def bank(self, operation, payload):
        self.bank_calls.append((operation, payload))
        return {'status': 'unavailable'}

    def portal(self, owner, operation, **payload):
        return handle_portal({'oid': owner}, {'action': f'pix_transfer_{operation}', **payload},
                             service=self.service, authorize=lambda identity: identity['oid'])['pixTransfer']

    def test_save_is_idempotent_private_and_available_from_another_session(self):
        first = self.portal('alice', 'favorite_save', name='Aluguel', pixKey=self.key)
        second = self.portal('alice', 'favorite_save', name='  Matriz  ', pixKey=self.key)
        self.assertEqual(self.bank_calls, [])
        favorite_id = first['favorites'][0]['id']
        self.assertEqual(second['favorites'], [{'id': favorite_id, 'name': 'Matriz', 'pixKey': self.key}])
        self.service = TransferService(self.path, bank=self.bank)
        self.assertEqual(self.portal('bob', 'list')['favorites'], [])
        reopened = self.portal('alice', 'list')
        self.assertEqual(reopened['status'], 'unavailable')
        self.assertEqual(reopened['favorites'], second['favorites'])

    def test_removal_is_owner_scoped_and_idempotent(self):
        saved = self.portal('alice', 'favorite_save', name='Aluguel', pixKey=self.key)
        favorite_id = saved['favorites'][0]['id']
        self.portal('bob', 'favorite_remove', id=favorite_id)
        self.assertEqual(self.portal('alice', 'list')['favorites'], saved['favorites'])
        self.assertEqual(self.portal('alice', 'favorite_remove', id=favorite_id)['favorites'], [])
        self.assertEqual(self.portal('alice', 'favorite_remove', id=favorite_id)['favorites'], [])

    def test_invalid_or_unauthorized_data_is_not_saved(self):
        self.assertEqual(self.portal('alice', 'favorite_save', name=' ', pixKey=self.key)['status'], 'invalid_input')
        self.assertEqual(self.portal('alice', 'favorite_save', name='Válido', pixKey='uma chave')['status'], 'invalid_input')
        denied = self.portal('', 'favorite_save', name='Válido', pixKey=self.key)
        self.assertEqual(denied['status'], 'unauthorized')
        self.assertEqual(self.portal('alice', 'list')['favorites'], [])


if __name__ == '__main__':
    unittest.main()

import unittest
from unittest.mock import patch

from product_lookup import intent, lookup


class ProductLookupTest(unittest.TestCase):
    def test_follow_up(self):
        history = [('Quais produtos já foram lançados para Israel\nResponda diretamente em texto simples', '')]
        self.assertEqual(intent(history[0][0], []), ('israel', False))
        history.insert(0, ('Qual o valor em cada', ''))
        self.assertIsNone(intent(history[0][0], history[1:]))
        for question in ['Qual a subfamília de cada um desses produtos', 'Dos produtos de Israel',
                         'Isso', 'Isso não é subfamília', 'Isso']:
            self.assertEqual(intent(question, history), ('israel', True))
            history.insert(0, (question, ''))
        self.assertIsNone(intent('Isso', []))
        self.assertIsNone(intent('Qual a subfamília de Pedreiro?', history))
        self.assertIsNone(intent('Quais produtos de Israel com valores?', history))

    @patch('product_lookup.records')
    def test_registered_value_only(self, records):
        records.side_effect = [
            [('Israel Obras', 'Armador'), ('Israel Obras', 'Armador'), ('Israel Obras', 'Sem cadastro'),
             ('Israel Obras', 'Outro'), ('Israelina', 'Caçamba')],
            [('ARMADOR', 'PEDREIRO'), ('Outro', 'A'), ('Outro', 'B'), ('Caçamba', 'LIMPEZA')],
        ]
        self.assertEqual(lookup(None, 'israel', True).splitlines(), [
            'Armador — PEDREIRO', 'Outro — Cadastros divergentes: A, B',
            'Sem cadastro — Subfamília não localizada'])

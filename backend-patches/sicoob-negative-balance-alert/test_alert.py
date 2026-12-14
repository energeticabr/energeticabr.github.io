from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import unittest

from alert import identify_debit, message, reconcile, run


DAY = date(2026, 12, 14)
TIME = datetime(2026, 12, 14, 12, 5, tzinfo=timezone(timedelta(hours=-3)))


def row(index, kind, amount, title, day=DAY):
    return {
        'transactionId': str(index), 'tipo': kind, 'valor': amount,
        'descricao': title, 'data': day.isoformat(),
    }


def statement(opening, closing, entries):
    return {'resultado': {'saldoAnterior': opening, 'saldoAtual': closing, 'transacoes': entries}}


def receiver(entry):
    return '', entry.get('receiver', '')


def snapshot(balance):
    return {'balanceCents': balance, 'asOf': TIME.isoformat()}


class StatementTests(unittest.TestCase):
    def test_names_the_crossing_only_and_uses_the_live_final_balance(self):
        payload = statement('200.00', '-24.75', [
            row(1, 'DEBITO', '40', 'Primeiro débito'),
            row(2, 'DEBITO', '171.25', 'Pagamento <exemplo>'),
            row(3, 'DEBITO', '13.50', 'Débito posterior'),
        ])
        cause, opening = reconcile(payload, DAY, DAY, -2475, date.fromisoformat, receiver)
        self.assertEqual(opening, 20000)
        self.assertEqual((cause['amount'], cause['before'], cause['after']), (17125, 16000, -1125))
        email = message(-2475, cause, '14/12/2026')
        self.assertEqual(email['subject'],
                         'URGENTE : CONTA SICOOB NEGATIVA | Pagamento <exemplo> de R$ 171,25 | Saldo -R$ 24,75')
        self.assertIn('Pagamento &lt;exemplo&gt;', email['html'])

    def test_reconciles_across_month_boundary_and_rejects_mismatched_balance(self):
        nov = date(2026, 11, 30)
        payloads = {
            11: statement('42', '-10', [row(1, 'DÉBITO', 52, 'Tarifa bancária', day=nov)]),
            12: statement('-10', '-16', [row(2, 'DEBITO', Decimal('6.00'), 'Segundo débito')]),
        }

        def read(first, last):
            return 'test', {(first, last): payloads[first.month]}

        self.assertEqual(identify_debit(DAY, -1600, read, date.fromisoformat, receiver)['date'], nov.isoformat())
        with self.assertRaisesRegex(ValueError, 'differ'):
            identify_debit(DAY, -1700, read, date.fromisoformat, receiver)

    def test_zero_does_not_clear_a_crossing_and_positive_does(self):
        payload = statement('10', '-2', [
            row(1, 'DEBITO', 30, 'Original'), row(2, 'CREDITO', 20, 'Zerou'),
            row(3, 'DEBITO', 1, 'Ainda negativo'), row(4, 'CREDITO', 2, 'Regularizou'),
            row(5, 'DEBITO', 3, 'Novo episódio'),
        ])
        cause, _ = reconcile(payload, DAY, DAY, -200, date.fromisoformat, receiver)
        self.assertEqual(cause['description'], 'Novo episódio')

    def test_rejects_an_incomplete_statement(self):
        payload = statement('30', '-20', [row(1, 'DEBITO', 40, 'Debitou')])
        with self.assertRaisesRegex(ValueError, 'do not reconcile'):
            reconcile(payload, DAY, DAY, -2000, date.fromisoformat, receiver)


class ScheduleTests(unittest.TestCase):
    def setUp(self):
        self.state = {}
        self.sent = []
        self.delivery = 200

    def save(self, state):
        self.state = state

    def send(self, email):
        self.assertTrue(self.state['retry_after'])
        self.sent.append(email)
        return self.delivery

    def tick(self, balance, minutes=0):
        observed = None if balance is None else snapshot(balance)
        return run(observed, TIME + timedelta(minutes=minutes), self.state, self.save,
                   lambda day, amount: None, self.send)

    def test_sends_only_for_negative_balance_and_keeps_hourly_spacing(self):
        self.assertEqual(self.tick(0), 'zero')
        self.assertEqual(self.tick(-10), 'email_sent')
        self.assertEqual(self.tick(-20, 59), 'waiting_next_hour')
        self.assertEqual(self.tick(None, 60), 'balance_unavailable')
        self.assertEqual(self.tick(-20, 60), 'email_sent')
        self.assertEqual(self.tick(0, 120), 'zero')
        self.assertEqual(self.tick(1, 180), 'positive')
        self.assertEqual(self.tick(-50, 240), 'email_sent')
        self.assertEqual(len(self.sent), 3)

    def test_reserves_rejected_and_uncertain_delivery_until_next_hour(self):
        self.delivery = 429
        self.assertEqual(self.tick(-1), 'email_unconfirmed_429')
        self.assertEqual(self.tick(-1, 59), 'waiting_next_hour')
        self.delivery = 'transport'
        self.assertEqual(self.tick(-1, 60), 'email_unconfirmed_transport')
        self.assertEqual(self.tick(-1, 119), 'waiting_next_hour')
        self.assertIn('ainda não identificado', self.sent[-1]['subject'])


if __name__ == '__main__':
    unittest.main()

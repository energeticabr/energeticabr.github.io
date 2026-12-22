from datetime import datetime, timedelta
import unittest

from notify import ZONE, evaluate, run, summarize

NOW = datetime(2026, 12, 21, 23, 10, tzinfo=ZONE)
PAYER = '12345678901234'


def bill(item, offset, amount, **values):
    row = {'Id': item, 'CHAVE_DDA': str(item), 'CNPJ_PAGADOR': PAYER,
           'VENCIMENTO': (NOW.date() + timedelta(days=offset)).isoformat(),
           'VALOR': amount, 'SITUACAO': 'Em aberto', 'STATUS_DDA': 'Em aberto'}
    row.update(values)
    return row


def snapshot(amount):
    return {'balanceCents': amount, 'asOf': NOW.isoformat()}


class AlertTests(unittest.TestCase):
    def test_accumulated_today_tomorrow_only(self):
        rows = [bill(1, 0, 600), bill(2, 1, 500, SITUACAO='Agendado', STATUS_DDA='Agendado'),
                bill(3, 2, 10000), bill(4, -1, 20000)]
        email = evaluate(snapshot(100000), rows, PAYER, NOW)
        self.assertIn('R$ 100,00', email['subject'])
        self.assertIn('R$ 1.100,00', email['html'])
        self.assertIsNone(evaluate(snapshot(110000), rows, PAYER, NOW))

    def test_excludes_paid_refused_other_payer_and_duplicate(self):
        rows = [bill(1, 0, 10, VALOR_PAGAMENTO=12), bill(1, 0, 10, VALOR_PAGAMENTO=12),
                bill(2, 0, 100, STATUS_DDA='Pago'), bill(3, 1, 100, PGTO_CONFIRMADO=True),
                bill(4, 1, 100, DDA_CICLO_AGENDAMENTO='PAGO_AGENDADO'),
                bill(5, 1, 100, DDA_RECUSADO=True), bill(6, 1, 100, CNPJ_PAGADOR='other')]
        totals, counts = summarize(rows, PAYER, NOW.date())
        self.assertEqual(sum(totals.values()), 1200)
        self.assertEqual(sum(counts.values()), 1)
        self.assertIsNone(evaluate(snapshot(-100), rows[2:], PAYER, NOW))

    def test_negative_balance_with_open_payment(self):
        email = evaluate(snapshot(-100), [bill(1, 0, 10)], PAYER, NOW)
        self.assertIn('R$ 11,00', email['subject'])

    def test_unavailable_balance(self):
        with self.assertRaises(ValueError):
            evaluate(None, [], PAYER, NOW)

    def test_hourly_delivery_and_no_shortage(self):
        state, deliveries = {}, []
        def save(value):
            state.update(value)
        def send(email):
            deliveries.append(email)
            return 200
        email = {'subject': 'test'}
        self.assertEqual(run(email, NOW, state, save, send), 'email_sent')
        self.assertEqual(run(email, NOW + timedelta(minutes=40), state, save, send), 'already_attempted_this_hour')
        self.assertEqual(run(email, NOW + timedelta(hours=1), state, save, send), 'email_sent')
        self.assertEqual(run(None, NOW + timedelta(hours=2), state, save, send), 'no_shortage')
        self.assertEqual(len(deliveries), 2)


if __name__ == '__main__':
    unittest.main()

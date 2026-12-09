from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest

from notify import check, collect, install_capture, message_for

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'dda-payment-scheduling'))
from dda_payment_scheduling import Scheduling


class SchedulingNoticeTests(unittest.TestCase):
    def setUp(self):
        storage = TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.orders = Path(storage.name) / 'orders.sqlite3'
        self.gateway = Path(storage.name) / 'gateway.db'
        self.group = '123456789@g.us'
        self.scheduling = Scheduling(self.orders)
        self.quote = {'id': 'a' * 32, 'owner': 'operator', 'item': 52, 'item_key': 'a' * 64,
                      'barcode': '1' * 44, 'day': '2026-12-15'}
        payload = {'amountCents': 198268, 'bankQuote': {'beneficiary': '*TOKIO*\nMARINE'}}
        with self.scheduling.database(write=True) as db:
            db.execute("""INSERT INTO quotes VALUES
                (:id,:owner,:item,:item_key,:barcode,:day,0,:payload)""",
                {**self.quote, 'payload': json.dumps(payload)})
        with closing(sqlite3.connect(self.gateway)) as db, db:
            db.execute('CREATE TABLE gateway_outbox(id INTEGER PRIMARY KEY, message BLOB, created_at INTEGER)')
            db.execute('CREATE TABLE gateway_completion_messages(completion_id TEXT, chat_id TEXT, message_id TEXT)')

    def set_status(self, status):
        with self.scheduling.database(write=True) as db:
            db.execute('INSERT OR REPLACE INTO orders VALUES (?,?,?,?,NULL)',
                       (self.quote['barcode'], self.quote['id'], status, 0))

    def finish(self, previous, status, **details):
        return self.scheduling.finish(self.quote, {'status': status, **details}, previous=previous)

    def outgoing(self):
        with closing(sqlite3.connect(self.gateway)) as db:
            return [json.loads(row[0]) for row in db.execute('SELECT message FROM gateway_outbox')]

    def test_confirmed_api_schedule_is_captured_once_even_if_cancelled_before_delivery(self):
        install_capture(self.orders)
        self.set_status('submitting')
        self.finish('submitting', 'scheduled', httpStatus=204, bankAcknowledged=True)
        self.finish('submitting', 'scheduled', paymentId=27)
        self.finish('scheduled', 'scheduled', paymentId=27)
        self.finish('scheduled', 'cancelled', paymentId=27)
        self.assertEqual(collect(self.orders, self.gateway, self.group), {'new': 1, 'invalid': 0})
        self.assertEqual(collect(self.orders, self.gateway, self.group), {'new': 0, 'invalid': 0})
        self.assertEqual(self.outgoing(), [{
            'type': 'text', 'conversation_id': self.group, 'group_id': self.group,
            'completionId': 'dda-scheduling-confirmation-' + self.quote['id'],
            'trackCompletionSuccess': True,
            'text': '*AGENDAMENTO DE BOLETO CONFIRMADO*\n'
                    'DDA 52 FORNECEDOR TOKIO MARINE\n'
                    'COM DATA PAGAMENTO 15/12/2026\nValor: R$ 1.982,68',
        }])

    def test_history_rejections_and_unverified_responses_do_not_create_notices(self):
        self.set_status('submitting')
        self.finish('submitting', 'scheduled', paymentId=27)
        install_capture(self.orders)
        self.finish('scheduled', 'scheduled', paymentId=27)
        self.set_status('submitting')
        self.finish('submitting', 'scheduled')
        self.finish('pending', 'rejected', paymentId=27)
        self.assertEqual(collect(self.orders, self.gateway, self.group)['new'], 0)
        self.assertEqual(self.outgoing(), [])

    def test_later_bank_confirmation_survives_queue_failure_and_transfer_retry(self):
        install_capture(self.orders)
        self.set_status('submitting')
        self.finish('submitting', 'approval')
        self.assertEqual(collect(self.orders, self.gateway, self.group)['new'], 0)
        self.finish('approval', 'scheduled', paymentId=27)
        with closing(sqlite3.connect(self.gateway)) as db, db:
            db.execute('ALTER TABLE gateway_outbox RENAME TO unavailable')
        with self.assertRaises(sqlite3.OperationalError):
            collect(self.orders, self.gateway, self.group)
        with closing(sqlite3.connect(self.gateway)) as db, db:
            db.execute('ALTER TABLE unavailable RENAME TO gateway_outbox')
        # Interrupt acknowledgment after the gateway commit to exercise a retry.
        with closing(sqlite3.connect(self.orders)) as db, db:
            db.execute("""CREATE TRIGGER interrupt_ack BEFORE DELETE ON dda_scheduling_events
                BEGIN SELECT RAISE(ABORT, 'interrupted'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            collect(self.orders, self.gateway, self.group)
        with closing(sqlite3.connect(self.orders)) as db, db:
            db.execute('DROP TRIGGER interrupt_ack')
        self.assertEqual(collect(self.orders, self.gateway, self.group)['new'], 0)
        self.assertEqual(len(self.outgoing()), 1)

    def test_formats_centavos_exactly(self):
        self.assertTrue(message_for(52, 'Fornecedor', '2027-01-04', 1).endswith('04/01/2027\nValor: R$ 0,01'))

    def test_receipt_requires_gateway_confirmation_for_the_configured_group(self):
        self.assertFalse(check(self.orders, self.gateway)['captureInstalled'])
        install_capture(self.orders)
        self.set_status('pending')
        self.finish('pending', 'scheduled', paymentId=27)
        self.assertEqual(check(self.orders, self.gateway)['pending'], 1)
        collect(self.orders, self.gateway, self.group)
        self.assertEqual(check(self.orders, self.gateway)['queued'], 1)
        completion = self.outgoing()[0]['completionId']
        with closing(sqlite3.connect(self.gateway)) as db, db:
            db.execute('UPDATE gateway_outbox SET message=?', (json.dumps({'type': 'text'}),))
            db.execute('INSERT INTO gateway_completion_messages VALUES (?,?,?)',
                       (completion, '000@g.us', 'wrong-group'))
        self.assertEqual(check(self.orders, self.gateway)['unconfirmed'], 1)
        with closing(sqlite3.connect(self.gateway)) as db, db:
            db.execute('UPDATE gateway_completion_messages SET chat_id=?,message_id=?',
                       (self.group, 'whatsapp-message-id'))
        self.assertEqual(check(self.orders, self.gateway),
                         dict(captureInstalled=True, pending=0, queued=0, sent=1, unconfirmed=0))

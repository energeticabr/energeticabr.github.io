"""Publish WhatsApp notices for bank-confirmed DDA schedules created in the app."""

import argparse
from contextlib import closing
from datetime import date
import json
from pathlib import Path
import re
import sqlite3
import time

STATE = Path('/var/lib/energetica-whatsapp')
ORDERS = STATE / 'dda-payment-scheduling/orders.sqlite3'
GATEWAY = STATE / 'whatsmeow/gateway.db'
CONFIG = STATE / 'dda-notifications/config.json'
COMPLETION_PREFIX = 'dda-scheduling-confirmation-'

CAPTURE = """
CREATE TRIGGER IF NOT EXISTS dda_capture_scheduling_confirmation AFTER UPDATE OF status ON orders
WHEN NEW.status = 'scheduled' AND OLD.status IN ('submitting', 'pending', 'approval')
     AND NEW.quote = OLD.quote
BEGIN
    INSERT OR IGNORE INTO dda_scheduling_events (quote, item, day, supplier, amount_cents)
    SELECT id, item, day,
           CASE WHEN json_valid(payload) THEN json_extract(payload, '$.bankQuote.beneficiary') END,
           CASE WHEN json_valid(payload) THEN json_extract(payload, '$.amountCents') END
    FROM quotes WHERE id = NEW.quote;
END
"""


def connect(path, *, readonly=False):
    mode = 'ro' if readonly else 'rw'
    return sqlite3.connect(f'{path.resolve().as_uri()}?mode={mode}', uri=True, timeout=8)


def capture_installed(db):
    return db.execute("""SELECT 1 FROM sqlite_master
        WHERE type='trigger' AND name='dda_capture_scheduling_confirmation'""").fetchone() is not None


def install_capture(orders):
    with closing(connect(orders)) as db, db:
        if not capture_installed(db):
            db.execute('BEGIN IMMEDIATE')
            db.execute("""CREATE TABLE IF NOT EXISTS dda_scheduling_events (
                quote TEXT NOT NULL PRIMARY KEY, item INTEGER NOT NULL, day TEXT NOT NULL,
                supplier TEXT, amount_cents INTEGER)""")
            db.execute(CAPTURE)


def destination(config_path):
    config = json.loads(config_path.read_text(encoding='utf-8'))
    group = config.get('groupId', '')
    if (config.get('enabled') is not True or config.get('groupName') != 'NOVO DDA'
            or not isinstance(group, str) or not re.fullmatch(r'\d+(?:-\d+)?@g\.us', group)):
        raise ValueError('DDA_NOTICE_DESTINATION_NOT_CONFIGURED')
    return group


def message_for(item, supplier, day, amount_cents):
    supplier = ' '.join(re.sub(r'[*_~`]', '', supplier).split()) if isinstance(supplier, str) else ''
    if (not supplier or type(item) is not int or item <= 0
            or type(amount_cents) is not int or not 0 < amount_cents < 10 ** 14):
        raise ValueError('INVALID_DDA_SCHEDULE_NOTICE')
    payment_day = date.fromisoformat(day).strftime('%d/%m/%Y')
    reais, centavos = divmod(amount_cents, 100)
    amount = f'{reais:,}'.replace(',', '.') + f',{centavos:02d}'
    return (f'*AGENDAMENTO DE BOLETO CONFIRMADO*\nDDA {item} FORNECEDOR {supplier}\n'
            f'COM DATA PAGAMENTO {payment_day}\nValor: R$ {amount}')


def collect(orders, gateway, group):
    result = {'new': 0, 'invalid': 0}
    with closing(connect(orders)) as source:
        events = source.execute('SELECT quote,item,supplier,day,amount_cents FROM dda_scheduling_events').fetchall()
        if not events:
            return result
        handed_off = []
        with closing(connect(gateway)) as target, target:
            target.execute('BEGIN IMMEDIATE')
            target.execute("""CREATE TABLE IF NOT EXISTS dda_scheduling_notice_delivery (
                completion_id TEXT NOT NULL PRIMARY KEY, chat_id TEXT NOT NULL, outbox_id INTEGER NOT NULL)""")
            for quote, *fields in events:
                try:
                    text = message_for(*fields)
                except ValueError:
                    result['invalid'] += 1
                    continue
                completion = COMPLETION_PREFIX + quote
                prior = target.execute('SELECT 1 FROM dda_scheduling_notice_delivery WHERE completion_id=?',
                                       (completion,)).fetchone()
                if prior is None:
                    message = {'type': 'text', 'text': text, 'conversation_id': group, 'group_id': group,
                               'completionId': completion, 'trackCompletionSuccess': True}
                    outbox_id = target.execute('INSERT INTO gateway_outbox(message,created_at) VALUES(?,?)',
                        (json.dumps(message, ensure_ascii=False).encode('utf-8'), int(time.time()))).lastrowid
                    target.execute('INSERT INTO dda_scheduling_notice_delivery VALUES(?,?,?)',
                                   (completion, group, outbox_id))
                    result['new'] += 1
                handed_off.append((quote,))
        # The gateway commits first. Its delivery record makes an interrupted handoff safe to retry.
        with source:
            source.executemany('DELETE FROM dda_scheduling_events WHERE quote=?', handed_off)
    return result


def check(orders, gateway):
    result = dict(captureInstalled=False, pending=0, queued=0, sent=0, unconfirmed=0)
    with closing(connect(orders, readonly=True)) as source:
        result['captureInstalled'] = capture_installed(source)
        if result['captureInstalled']:
            result['pending'] = source.execute('SELECT count(*) FROM dda_scheduling_events').fetchone()[0]
    with closing(connect(gateway, readonly=True)) as target:
        target.execute('SELECT id, message, created_at FROM gateway_outbox LIMIT 0')
        target.execute('SELECT completion_id, chat_id, message_id FROM gateway_completion_messages LIMIT 0')
        if target.execute("""SELECT 1 FROM sqlite_master WHERE type='table'
                AND name='dda_scheduling_notice_delivery'""").fetchone():
            counts = target.execute("""SELECT
                CASE WHEN c.message_id<>'' THEN 'sent' WHEN o.id IS NOT NULL THEN 'queued' ELSE 'unconfirmed' END,
                count(*)
                FROM dda_scheduling_notice_delivery d
                LEFT JOIN gateway_outbox o ON o.id=d.outbox_id AND CASE
                    WHEN json_valid(CAST(o.message AS TEXT)) THEN
                        json_extract(CAST(o.message AS TEXT), '$.completionId')=d.completion_id
                        AND json_extract(CAST(o.message AS TEXT), '$.conversation_id')=d.chat_id
                        AND json_extract(CAST(o.message AS TEXT), '$.group_id')=d.chat_id
                    ELSE 0 END
                LEFT JOIN gateway_completion_messages c ON c.completion_id=d.completion_id AND c.chat_id=d.chat_id
                GROUP BY 1""")
            result.update(counts)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true', help='Inspect capture and WhatsApp delivery without writing.')
    options = parser.parse_args()
    if not options.check:
        install_capture(ORDERS)
    group = destination(CONFIG)
    result = check(ORDERS, GATEWAY) if options.check else collect(ORDERS, GATEWAY, group)
    print(json.dumps(result))
    return int(bool(result.get('invalid') or result.get('unconfirmed')))


if __name__ == '__main__':
    raise SystemExit(main())

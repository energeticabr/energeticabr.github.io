"""Notify the finance mailbox about a confirmed negative Sicoob balance."""
import argparse
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from html import escape
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import parse_qs, urlsplit

ROOT = Path('/opt/energetica-whatsapp')
SUBJECT = 'URGENTE : CONTA SICOOB NEGATIVA'
INTERVAL = 60 * 60


def cents(value):
    amount = Decimal(str(value).replace(',', '.')) * 100
    if not amount.is_finite() or amount != amount.to_integral_value():
        raise ValueError('Invalid statement amount')
    return int(amount)


def brl(amount):
    whole, fraction = divmod(abs(amount), 100)
    reais = f'{whole:,}'.replace(',', '.')
    sign = '-' if amount < 0 else ''
    return f'{sign}R$ {reais},{fraction:02d}'


def line(value, length):
    return ' '.join(str(value or '').split())[:length]


def reconcile(statement, first, last, closing, statement_date, receiver):
    result = statement['resultado']
    running = cents(result['saldoAnterior'])
    if cents(result['saldoAtual']) != closing:
        raise ValueError('Statement and live balance differ')
    active = running < 0
    cause = None
    previous_date = first
    seen = set()
    if not isinstance(result['transacoes'], list):
        raise ValueError('Invalid statement transactions')
    for row in result['transacoes']:
        posted = statement_date(row.get('data') or row.get('dataLote'))
        transaction_id = row['transactionId']
        if not previous_date <= posted <= last or not transaction_id or transaction_id in seen:
            raise ValueError('Unexpected transaction sequence')
        previous_date = posted
        seen.add(transaction_id)
        kind = row['tipo'].upper()
        amount = abs(cents(row['valor']))
        previous = running
        if kind in {'C', 'CREDITO', 'CRÉDITO'}:
            running += amount
        elif kind in {'D', 'DEBITO', 'DÉBITO'}:
            running -= amount
        else:
            raise ValueError('Unexpected transaction type')

        if running > 0:
            active = False
            cause = None
        elif running < 0 and not active:
            active = True
            title = line(row['descricao'], 85) or 'Débito no extrato Sicoob'
            _, name = receiver(row)
            if name:
                title = line(f'{title} — {name}', 132)
            cause = {
                'description': title, 'amount': amount, 'date': posted.isoformat(),
                'before': previous, 'after': running,
            }
    if running != closing:
        raise ValueError('Transactions do not reconcile with the balance')
    return cause, cents(result['saldoAnterior'])


def identify_debit(today, live, read_bank, statement_date, receiver):
    last = today
    closing = live
    account = None
    for _ in range(3):
        first = last.replace(day=1)
        verified_account, statements = read_bank(first, last)
        if account is not None and account != verified_account:
            raise ValueError('The statement account changed')
        account = verified_account
        cause, opening = reconcile(statements[(first, last)], first, last, closing, statement_date, receiver)
        if cause or opening >= 0:
            return cause
        last = first - timedelta(days=1)
        closing = opening
    return None


def message(balance, cause, as_of):
    if cause:
        debit = f"{cause['description']} de {brl(cause['amount'])}"
        posted = date.fromisoformat(cause['date']).strftime('%d/%m/%Y')
        details = (
            f"Débito que levou a conta ao negativo em {posted}: {debit}. "
            f"O saldo passou de {brl(cause['before'])} para {brl(cause['after'])} nesse lançamento."
        )
    else:
        debit = 'Débito ainda não identificado no extrato'
        details = 'O saldo foi confirmado pelo Sicoob. O extrato ainda não permitiu confirmar qual lançamento causou a negativação.'
    current = f'Saldo da conta corrente consultado em {as_of}: {brl(balance)}.'
    follow_up = 'Este aviso será repetido a cada hora até o saldo voltar a ficar positivo.'
    return {
        'subject': f'{SUBJECT} | {line(debit, 150)} | Saldo {brl(balance)}',
        'html': ''.join(f'<p>{escape(paragraph)}</p>' for paragraph in (current, details, follow_up)),
    }


def run(snapshot, now, state, save, identify, send):
    if snapshot is None:
        return 'balance_unavailable'
    balance = snapshot['balanceCents']
    if balance > 0:
        if state:
            save({})
        return 'positive'
    if balance == 0 and not state:
        return 'zero'

    minute = int(now.timestamp()) // 60 * 60
    if state and minute < state['retry_after']:
        return 'waiting_next_hour'

    cause = state.get('cause')
    try:
        verified = identify(now.date(), balance)
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError, InvalidOperation):
        verified = None
    if verified:
        cause = verified
    observed = datetime.fromisoformat(snapshot['asOf'].replace('Z', '+00:00'))
    timestamp = observed.astimezone(now.tzinfo).strftime('%d/%m/%Y às %H:%M (Brasília)')
    email = message(balance, cause, timestamp)
    # Reserve before dispatch so crashes and ambiguous network results cannot resend the same alert.
    save({'cause': cause, 'retry_after': minute + INTERVAL})
    status = send(email)
    if status == 200:
        return 'email_sent'
    if status in (400, 401, 403, 404, 410, 429):
        # These responses reject the trigger before Outlook can send the email.
        save({'cause': cause, 'retry_after': minute + 300})
    return f'email_unconfirmed_{status}'


def write_state(path, state):
    temporary = path.with_suffix('.tmp')
    with temporary.open('w', encoding='utf-8') as output:
        json.dump(state, output, ensure_ascii=False)
        output.flush()
        os.fsync(output.fileno())
    temporary.replace(path)
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def send_email(email):
    import requests

    callback = os.environ['SICOOB_ALERT_FLOW_URL']
    url = urlsplit(callback)
    if (url.scheme != 'https' or not url.hostname or url.username or url.password
            or not url.hostname.endswith(('.api.powerplatform.com', '.logic.azure.com'))
            or not parse_qs(url.query).get('sig')):
        return 'invalid_configuration'
    try:
        response = requests.post(callback, json=email, timeout=60, allow_redirects=False)
    except requests.RequestException:
        return 'transport'
    return response.status_code


def main():
    import fcntl
    from functools import partial

    sys.path[:0] = [str(ROOT), str(ROOT / 'sicoob-movements')]
    from sicoob_balance import SicoobBalance
    from sync_movements import ZONE, bank_receiver, civil_date, read_bank

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='verify live data without publishing an alert')
    args = parser.parse_args()
    identify = partial(identify_debit, read_bank=read_bank, statement_date=civil_date, receiver=bank_receiver)
    if args.check:
        snapshot = SicoobBalance.fetch()
        if snapshot is None:
            print('balance_unavailable')
            return 1
        if snapshot['balanceCents'] >= 0:
            print('nonnegative')
            return 0
        cause = identify(datetime.now(ZONE).date(), snapshot['balanceCents'])
        print('negative_debit_verified' if cause else 'negative_debit_unidentified')
        return 0

    state_path = Path(os.environ['STATE_DIRECTORY']) / 'state.json'
    with state_path.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(state_path.read_text(encoding='utf-8')) if state_path.exists() else {}
        snapshot = SicoobBalance.fetch()
        result = run(snapshot, datetime.now(ZONE), state, partial(write_state, state_path), identify, send_email)
    print(result)
    return 1 if result == 'balance_unavailable' or result.startswith('email_unconfirmed') else 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        # Bank data and callback URLs must stay out of the system journal.
        print(f'alert_failed_{type(error).__name__}', file=sys.stderr)
        sys.exit(1)

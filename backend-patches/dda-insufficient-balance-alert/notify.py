"""Alert on the accumulated amount of still-open DDA maturities today and tomorrow."""
import argparse
from datetime import datetime, time, timedelta, timezone
from html import escape
import json
import os
from pathlib import Path
import sys
from functools import partial
from zoneinfo import ZoneInfo

ROOT = Path('/opt/energetica-whatsapp')
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'sicoob-negative-balance-alert'))
from alert import brl, cents, send_email, write_state

ZONE = ZoneInfo('America/Sao_Paulo')
SUBJECT = 'URGENTE : SALDO SICOOB INSUFICIENTE PARA DDA'
SELECT = ('Id,CHAVE_DDA,CNPJ_PAGADOR,VENCIMENTO,VALOR,VALOR_PAGAMENTO,SITUACAO,'
          'STATUS_DDA,PGTO_CONFIRMADO,DDA_CICLO_AGENDAMENTO,DDA_RECUSADO')
OPEN = {'em aberto', 'agendado'}


def local_date(value):
    stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
    return stamp.astimezone(ZONE).date() if stamp.tzinfo else stamp.date()


def fetch_rows(request, list_id, today):
    start = datetime.combine(today, time.min, ZONE).astimezone(timezone.utc)
    end = start + timedelta(days=2)
    date_filter = (f"VENCIMENTO ge datetime'{start:%Y-%m-%dT%H:%M:%SZ}' and "
                   f"VENCIMENTO lt datetime'{end:%Y-%m-%dT%H:%M:%SZ}'")
    rows, after = [], 0
    while True:
        payload = request('GET', f"web/lists(guid'{list_id}')/items", params={
            '$select': SELECT, '$orderby': 'Id asc', '$top': 5000,
            '$filter': f'Id gt {after} and {date_filter}',
        })
        page = payload['value']
        if not isinstance(page, list) or len(page) > 5000:
            raise ValueError('Invalid DDA page')
        if not page:
            return rows
        for row in page:
            item_id = row['Id']
            if type(item_id) is not int or item_id <= after:
                raise ValueError('Invalid DDA page ordering')
            rows.append(row)
            after = item_id
        if len(rows) > 10000:
            raise ValueError('DDA inventory limit')


def flagged(value):
    return str(value).strip().lower() in {'true', '1'}


def summarize(rows, payer, today):
    # These labels match the DDA report: scheduled titles remain open until paid.
    tomorrow = today + timedelta(days=1)
    totals = {today: 0, tomorrow: 0}
    counts = {today: 0, tomorrow: 0}
    seen = {}
    for row in rows:
        if row.get('CNPJ_PAGADOR') != payer:
            continue
        if (flagged(row.get('PGTO_CONFIRMADO')) or flagged(row.get('DDA_RECUSADO'))
                or row.get('DDA_CICLO_AGENDAMENTO') == 'PAGO_AGENDADO'):
            continue
        status = str(row.get('SITUACAO') or row.get('STATUS_DDA') or '').strip().lower()
        bank_status = str(row.get('STATUS_DDA') or '').strip().lower()
        if status not in OPEN or (bank_status and bank_status not in OPEN):
            continue
        due = local_date(row['VENCIMENTO'])
        if due not in totals:
            continue
        amount = cents(row['VALOR'])
        payable = row.get('VALOR_PAGAMENTO')
        if payable is not None and cents(payable) > 0:
            amount = cents(payable)
        if amount < 0:
            raise ValueError('Invalid DDA value')
        key = row.get('CHAVE_DDA') or str(row['Id'])
        if key in seen:
            if seen[key] != (due, amount):
                raise ValueError('Conflicting DDA records')
            continue
        seen[key] = (due, amount)
        totals[due] += amount
        counts[due] += 1
    return totals, counts


def evaluate(snapshot, rows, payer, now):
    if snapshot is None:
        raise ValueError('Balance unavailable')
    observed = datetime.fromisoformat(snapshot['asOf'].replace('Z', '+00:00'))
    if observed.astimezone(ZONE).date() != now.date():
        raise ValueError('Balance date changed')
    totals, counts = summarize(rows, payer, now.date())
    total = sum(totals.values())
    balance = snapshot['balanceCents']
    shortage = total - balance
    if not sum(counts.values()) or total <= 0 or shortage <= 0:
        return None
    today, tomorrow = totals
    subject = f'{SUBJECT} | Faltam {brl(shortage)}'
    lines = (
        'O saldo da conta corrente da Energética no Sicoob é insuficiente para os DDAs em aberto com vencimento hoje e amanhã, incluindo os agendados.',
        f'Hoje ({today:%d/%m/%Y}): {counts[today]} DDA(s) — {brl(totals[today])}',
        f'Amanhã ({tomorrow:%d/%m/%Y}): {counts[tomorrow]} DDA(s) — {brl(totals[tomorrow])}',
        f'Total acumulado: {brl(total)}',
        f'Saldo consultado no Sicoob: {brl(balance)}',
        f'Valor que falta: {brl(shortage)}',
        f'Consulta de saldo realizada em {observed.astimezone(ZONE):%d/%m/%Y às %H:%M} (Brasília). Vencimentos e situações conforme o último registro da consulta DDA.',
        'Verificações automáticas às 7h20, 12h20, 17h20 e 22h20 (Brasília).',
    )
    return {'subject': subject, 'html': ''.join(f'<p>{escape(line)}</p>' for line in lines)}


def run(email, now, state, save, send):
    if email is None:
        return 'no_shortage'
    slot = int(now.timestamp()) // 3600
    if state.get('slot') == slot:
        return 'already_attempted_this_hour'
    save({'slot': slot})
    result = send(email)
    return 'email_sent' if result == 200 else f'email_unconfirmed_{result}'


def source(today):
    sys.path[:0] = [str(ROOT), str(ROOT / 'worker')]
    from clients import SharePointClient
    from dda_manual_payment import load_scope
    from local_app import load_env
    load_env(Path('/etc/energetica-whatsapp.env'))
    scope = load_scope()
    client = SharePointClient(scope['siteHost'], scope['sitePath'], os.environ['ENTRA_TENANT_ID'],
                              os.environ['ENTRA_CLIENT_ID'], Path(os.environ['ENTRA_PRIVATE_KEY_FILE']).read_text(),
                              Path(os.environ['ENTRA_CERTIFICATE_FILE']).read_text(), 'DDAS SICOOB')
    return fetch_rows(client._request, scope['listId'], today), scope['company']


def main():
    import fcntl
    sys.path.insert(0, str(ROOT))
    from sicoob_balance import SicoobBalance
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Read current data without sending an email')
    args = parser.parse_args()

    def read_email():
        now = datetime.now(ZONE)
        rows, payer = source(now.date())
        snapshot = SicoobBalance.fetch()
        if datetime.now(ZONE).date() != now.date():
            raise ValueError('Date changed during collection')
        return evaluate(snapshot, rows, payer, now)

    if args.check:
        email = read_email()
        print(json.dumps(email or {'status': 'no_shortage'}, ensure_ascii=False))
        return 0
    state_path = Path(os.environ['STATE_DIRECTORY']) / 'state.json'
    with state_path.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(state_path.read_text()) if state_path.exists() else {}
        email = read_email()
        result = run(email, datetime.now(ZONE), state, partial(write_state, state_path), send_email)
    print(result)
    return int(result.startswith('email_unconfirmed'))


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as exc:
        print(f'alert_failed_{type(exc).__name__}', file=sys.stderr)
        sys.exit(1)

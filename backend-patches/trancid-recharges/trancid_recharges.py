"""Authenticated corporate Trancid recharges and durable submission receipts."""

from base64 import b64encode
from contextlib import closing, contextmanager
from datetime import date, datetime, timedelta, timezone
import hashlib
import hmac
from html import escape
import json
import logging
from pathlib import Path
import re
import secrets
import sqlite3
import time

from trancid_portal_adapter import (BRT, ORDER_CODE, SENT_STATUSES, Portal, PortalBusy, PortalError,
                                   PortalUncertain, extract_pdf_text, normalize, parse_cards)

CONFIG = Path('/etc/energetica-trancid-recharges.json')
DATABASE = Path('/var/lib/energetica-whatsapp/trancid-recharges/orders.sqlite')
DIRECTORY_PDF = Path('/var/lib/energetica-whatsapp/trancid-monitor/last-balance.pdf')
PREVIEW_SECONDS = 30 * 60
PAYMENT_METHOD = 'BOLETO'
HISTORY_PAGE_SIZE = 7
HISTORY_TTL = 86400
LOAD_REPORT_TTL = 300
LOAD_REPORT_START = date(2000, 1, 1)
LOAD_REPORT_BASIS = 'paid-credit-v1'
BASE_PERIOD_FIRST_ORDER_DATE = '2026-11-06'
WEEK = timedelta(days=7)
PAID_ORDER_STATUSES = {'PAGO', 'FINALIZADO'}
PAYMENT_STATUSES = {
    'enviado': 'Pendente pgto', 'aguardando pagamento': 'Pendente pgto',
    'pago': 'Pago', 'finalizado': 'Pago', 'em andamento': 'Rascunho', 'cancelado': 'Cancelado',
}
LOGGER = logging.getLogger(__name__)


def boleto_amounts(portal, order):
    credit = order.get('creditCents')
    if (order.get('paymentMethod') != PAYMENT_METHOD or type(credit) is not int or credit <= 0
            or normalize(order['status'].strip()) not in SENT_STATUSES):
        return order
    try:
        _, total = portal.order_boleto_terms(order['orderCode'])
        if type(total) is not int or total < credit:
            raise PortalError('O valor do boleto não confere com os créditos do pedido.')
    except PortalError:
        LOGGER.warning('Não foi possível confirmar o total do boleto Trancid %s.', order['orderCode'])
        return order
    return {**order, 'totalCents': total, 'feeCents': total - credit}


class GatewayError(Exception):
    def __init__(self, message, status=422):
        super().__init__(message)
        self.status = status


def card_loads_with_base_periods(rows):
    # Snapshots store orders newest first, with newer order numbers first on a tie.
    # Assign weeks starting with the first order covered by the November 2026 rule.
    chronological = []
    next_monday = None
    for row in reversed(rows):
        if row['date'] >= BASE_PERIOD_FIRST_ORDER_DATE:
            if next_monday is None:
                order_date = date.fromisoformat(row['date'])
                next_monday = order_date + timedelta(days=7 - order_date.weekday())
            sunday = next_monday + timedelta(days=6)
            row = {**row, 'baseStart': next_monday.isoformat(), 'baseEnd': sunday.isoformat()}
            next_monday += WEEK
        chronological.append(row)
    return list(reversed(chronological))


class Service:
    def __init__(self, portal, database, key, clock=time.time):
        self.portal, self.database, self.key, self.clock = portal, database, key, clock

    @contextmanager
    def connect(self):
        with closing(sqlite3.connect(self.database, timeout=8)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("""CREATE TABLE IF NOT EXISTS orders (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, fingerprint TEXT NOT NULL,
                created REAL NOT NULL, attempted REAL, state TEXT NOT NULL,
                items TEXT NOT NULL, credit INTEGER NOT NULL, total INTEGER NOT NULL,
                receipt TEXT
            )""")
            db.execute('CREATE INDEX IF NOT EXISTS orders_fingerprint ON orders(fingerprint, state)')
            db.execute('''CREATE TABLE IF NOT EXISTS directory_snapshot (
                id INTEGER PRIMARY KEY CHECK (id=1), checked REAL NOT NULL, cards_json TEXT NOT NULL
            )''')
            db.execute('''CREATE TABLE IF NOT EXISTS history_snapshot (
                id INTEGER PRIMARY KEY CHECK (id=1), collected REAL NOT NULL,
                stale INTEGER NOT NULL DEFAULT 0, orders_json TEXT NOT NULL
            )''')
            db.execute('''CREATE TABLE IF NOT EXISTS trancid_provisions (
                order_code TEXT PRIMARY KEY, source TEXT NOT NULL, plan TEXT, parent_id INTEGER
            )''')
            db.execute('''CREATE TABLE IF NOT EXISTS trancid_provision_supplier_links (
                card_id TEXT PRIMARY KEY NOT NULL, card_name TEXT NOT NULL,
                supplier_id INTEGER NOT NULL CHECK (supplier_id > 0), supplier_name TEXT NOT NULL
            )''')
            db.execute("""CREATE TABLE IF NOT EXISTS load_reports (
                month TEXT PRIMARY KEY, checked REAL NOT NULL,
                stale INTEGER NOT NULL DEFAULT 0, rows_json TEXT NOT NULL
            )""")
            db.execute("""CREATE TABLE IF NOT EXISTS load_history (
                id INTEGER PRIMARY KEY CHECK (id=1), checked REAL NOT NULL,
                stale INTEGER NOT NULL DEFAULT 0, report_json TEXT NOT NULL
            )""")
            yield db

    def public_id(self, provider_id):
        return hmac.new(self.key, provider_id.encode(), hashlib.sha256).hexdigest()

    @staticmethod
    def public_card(card, identifier):
        return {'id': identifier, 'name': card['name'], 'cardLast4': card['cardLast4']}

    def remember_directory(self, cards, checked):
        public = [self.public_card(card, self.public_id(card['id'])) for card in cards]
        with self.connect() as db:
            db.execute('''INSERT INTO directory_snapshot (id, checked, cards_json) VALUES (1, ?, ?)
                          ON CONFLICT(id) DO UPDATE SET checked=excluded.checked, cards_json=excluded.cards_json
                          WHERE excluded.checked >= directory_snapshot.checked''',
                       (checked, json.dumps(public)))
        return public

    def directory(self):
        with self.portal() as portal:
            return self.remember_directory(portal.directory(), self.clock())

    def saved_directory(self):
        with self.connect() as db:
            snapshot = db.execute('SELECT checked, cards_json FROM directory_snapshot WHERE id=1').fetchone()
        # The monitor's original PDF is the same official active-card directory used
        # by the live portal adapter. Validate it before exposing or persisting it.
        try:
            checked = DIRECTORY_PDF.stat().st_mtime
            if not snapshot or checked > snapshot['checked']:
                cards = parse_cards('<div>' + escape(extract_pdf_text(DIRECTORY_PDF.read_bytes())) + '</div>')
                self.remember_directory(cards, checked)
                with self.connect() as db:
                    snapshot = db.execute('SELECT checked, cards_json FROM directory_snapshot WHERE id=1').fetchone()
        except (OSError, PortalError):
            pass
        if snapshot:
            return {'cards': json.loads(snapshot['cards_json']),
                    'checkedAt': datetime.fromtimestamp(snapshot['checked'], timezone.utc).isoformat(),
                    'cached': True}

    def directory_result(self, *, refresh=False):
        saved = self.saved_directory()
        if saved is not None and not refresh:
            return saved
        try:
            self.directory()
        except PortalError:
            if saved is None:
                raise
            return {**saved, 'stale': True}
        return {**self.saved_directory(), 'cached': False}

    def preview(self, owner, body):
        items = body.get('items')
        if body.get('paymentMethod') != PAYMENT_METHOD:
            raise GatewayError('Escolha boleto para a recarga Trancid.')
        if not isinstance(items, list) or not items or any(not isinstance(item, dict) for item in items):
            raise GatewayError('Selecione os cartões que devem receber a recarga.')
        amounts = [item.get('amountCents') for item in items]
        if any(type(amount) is not int or not 0 < amount <= 999999999 for amount in amounts):
            raise GatewayError('Informe um valor válido para cada cartão selecionado.')
        identifiers = [item.get('id') for item in items]
        if any(not isinstance(identifier, str) or not re.fullmatch(r'[a-f0-9]{64}', identifier)
               for identifier in identifiers) or len(set(identifiers)) != len(identifiers):
            raise GatewayError('Confira os cartões selecionados.')
        with self.portal() as portal:
            directory = portal.directory()
            self.remember_directory(directory, self.clock())
            cards = {self.public_id(card['id']): card for card in directory}
        if not all(identifier in cards for identifier in identifiers):
            raise GatewayError('A lista de cartões mudou. Abra a recarga novamente.')
        selected = [(identifier, cards[identifier], amount) for identifier, amount in zip(identifiers, amounts)]
        order_items = sorted(({'id': card['id'], 'amountCents': amount} for _, card, amount in selected), key=lambda item: item['id'])
        serial = json.dumps(order_items, separators=(',', ':'))
        fingerprint = hashlib.sha256(serial.encode()).hexdigest()
        credit = sum(amounts)
        # The provider contract quotes a 1% service fee. The final total comes from the portal.
        fee = (credit + 50) // 100
        identifier = secrets.token_urlsafe(24)
        with self.connect() as db:
            db.execute("DELETE FROM orders WHERE state='preview' AND created<?", (self.clock() - 86400,))
            db.execute("""INSERT INTO orders (id, owner, fingerprint, created, state, items, credit, total)
                          VALUES (?, ?, ?, ?, 'preview', ?, ?, ?)""",
                       (identifier, owner, fingerprint, self.clock(), serial, credit, credit + fee))
        return {'id': identifier, 'items': [{**self.public_card(card, public_id), 'amountCents': amount}
                                           for public_id, card, amount in selected], 'creditCents': credit, 'feeCents': fee,
                'totalCents': credit + fee, 'paymentMethod': PAYMENT_METHOD}

    @staticmethod
    def receipt(row, status, result=None):
        receipt = {'id': row['id'], 'status': status, 'paymentMethod': PAYMENT_METHOD,
                   'creditCents': row['credit'], 'totalCents': None}
        if result:
            if code := result.get('orderCode'):
                receipt['orderCode'] = code
            if status == 'SUBMITTED':
                if result.get('requestDate'):
                    receipt['requestDate'] = result['requestDate']
                if type(result.get('totalCents')) is int and result['totalCents'] >= row['credit']:
                    receipt['totalCents'] = result['totalCents']
        return receipt

    def claim(self, owner, identifier):
        if not isinstance(identifier, str) or not re.fullmatch(r'[A-Za-z0-9_-]{32}', identifier):
            raise GatewayError('Abra uma nova conferência da recarga.')
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT * FROM orders WHERE id=? AND owner=?', (identifier, owner)).fetchone()
            if row is None:
                raise GatewayError('Conferência da recarga não encontrada.', 404)
            if row['state'] != 'preview':
                return row, False
            now = self.clock()
            if row['created'] + PREVIEW_SECONDS < now:
                raise GatewayError('A conferência expirou. Revise os valores e tente novamente.', 409)
            previous = db.execute("""SELECT 1 FROM orders WHERE fingerprint=? AND
                                      (state IN ('sending', 'uncertain') OR (state='submitted' AND attempted>=?))
                                      LIMIT 1""", (row['fingerprint'], now - PREVIEW_SECONDS)).fetchone()
            if previous:
                raise GatewayError('Já existe uma recarga igual enviada ou em conferência. Consulte a Galeria Trancid.', 409)
            db.execute("UPDATE orders SET state='sending', attempted=? WHERE id=?", (now, identifier))
        return row, True

    def confirm(self, owner, identifier):
        row, claimed = self.claim(owner, identifier)
        if not claimed:
            return json.loads(row['receipt']) if row['receipt'] else self.receipt(row, 'UNCONFIRMED')
        submitted = None
        order_code = None

        def record_draft(code):
            nonlocal order_code
            if not isinstance(code, str) or not re.fullmatch(r'[0-9]+', code):
                raise GatewayError('A Trancid retornou um número de pedido inválido.')
            order_code = code
            pending = self.receipt(row, 'UNCONFIRMED', {'orderCode': code})
            with self.connect() as db:
                db.execute("UPDATE orders SET receipt=? WHERE id=? AND state='sending'",
                           (json.dumps(pending), identifier))
        try:
            with self.portal() as portal:
                submitted = portal.submit(json.loads(row['items']), PAYMENT_METHOD, on_draft=record_draft)
                if submitted:
                    submitted = boleto_amounts(portal, submitted)
        except PortalUncertain as error:
            order_code = error.order_code or order_code
        except PortalError:
            if submitted is None and order_code is None:
                with self.connect() as db:
                    db.execute("UPDATE orders SET state='preview', attempted=NULL, receipt=NULL WHERE id=?", (identifier,))
                raise
        except Exception:
            LOGGER.error('Unexpected failure while verifying a Trancid submission.')
        if submitted:
            order_code = submitted.get('orderCode') or order_code
        verified = (submitted and isinstance(order_code, str) and order_code.isdecimal()
                    and submitted.get('creditCents') == row['credit']
                    and submitted.get('paymentMethod') == PAYMENT_METHOD
                    and normalize(str(submitted.get('status', '')).strip()) in SENT_STATUSES)
        if verified:
            state, receipt = 'submitted', self.receipt(row, 'SUBMITTED', submitted)
        else:
            state, receipt = 'uncertain', self.receipt(row, 'UNCONFIRMED', {'orderCode': order_code})
        with self.connect() as db:
            updated = db.execute("UPDATE orders SET state=?, attempted=?, receipt=?, total=? WHERE id=? AND state='sending'",
                                 (state, self.clock(), json.dumps(receipt), receipt['totalCents'] or row['total'], identifier))
            if not updated.rowcount:
                current = db.execute('SELECT receipt FROM orders WHERE id=?', (identifier,)).fetchone()
                return json.loads(current['receipt'])
        return receipt

    def weekly_submission(self):
        now = self.clock()
        today = datetime.fromtimestamp(now, BRT).date()
        monday = today - timedelta(days=today.weekday())
        first_day, last_day = monday.isoformat(), today.isoformat()
        with self.connect() as db:
            receipts = db.execute("""SELECT json_extract(receipt, '$.orderCode') AS code,
                json_extract(receipt, '$.requestDate') AS request_date, attempted, state
                FROM orders WHERE state IN ('submitted', 'sending', 'uncertain')""").fetchall()
            snapshot = db.execute('SELECT orders_json FROM history_snapshot WHERE id=1').fetchone()
        orders = json.loads(snapshot['orders_json']) if snapshot else []
        by_code = {order['orderCode']: normalize(order['status'].strip()) for order in orders}
        sent = [order for order in orders if by_code[order['orderCode']] in SENT_STATUSES
                and order['requestDate'] <= last_day]
        current_week_submitted = any(first_day <= order['requestDate'] for order in sent)
        pending = any(by_code[order['orderCode']] not in PAID_ORDER_STATUSES for order in sent)
        for receipt in receipts:
            status = by_code.get(receipt['code'])
            if status in SENT_STATUSES or status == 'CANCELADO':
                # The portal is authoritative for known orders, including their date.
                continue
            request_date = receipt['request_date']
            if not request_date and receipt['attempted'] is not None:
                request_date = datetime.fromtimestamp(receipt['attempted'], BRT).date().isoformat()
            this_week = bool(request_date and first_day <= request_date <= last_day)
            if receipt['state'] == 'submitted' or this_week:
                # A local confirmation can precede the portal snapshot. Avoid offering
                # another order while the current week's submission is unresolved.
                pending = True
                current_week_submitted = current_week_submitted or this_week
        return {'visible': not current_week_submitted or pending, 'gallery': current_week_submitted}

    def refresh_history(self):
        started = self.clock()
        try:
            with self.portal() as portal:
                return self.collect_history(portal)
        except PortalError:
            with self.connect() as db:
                db.execute('UPDATE history_snapshot SET stale=1 WHERE collected<?', (started,))
            raise

    def collect_history(self, portal):
        collected = self.clock()
        orders = portal.all_history()
        orders.sort(key=lambda order: (order['requestDate'], int(order['orderCode'])), reverse=True)
        with self.connect() as db:
            previous = db.execute('SELECT orders_json FROM history_snapshot WHERE id=1').fetchone()
        known = {order['orderCode']: order for order in json.loads(previous['orders_json'])} if previous else {}
        for index, order in enumerate(orders):
            cached = known.get(order['orderCode'], {})
            # Reuse confirmed document amounts only for the same exact order and credits.
            same_boleto = (order.get('paymentMethod') == cached.get('paymentMethod') == PAYMENT_METHOD
                    and order.get('requestDate') == cached.get('requestDate')
                    and order.get('creditCents') == cached.get('creditCents')
                    and normalize(order['status'].strip()) in SENT_STATUSES
                    and normalize(cached['status'].strip()) in SENT_STATUSES
                    and type(cached.get('totalCents')) is int and cached['totalCents'] >= order['creditCents'])
            if same_boleto and normalize(cached['status'].strip()) in PAID_ORDER_STATUSES:
                # A paid document's principal is fixed.
                total = cached['totalCents']
                orders[index] = {**order, 'totalCents': total, 'feeCents': total - order['creditCents']}
            else:
                verified = boleto_amounts(portal, order)
                if same_boleto and 'totalCents' not in verified:
                    total = cached['totalCents']
                    verified = {**order, 'totalCents': total, 'feeCents': total - order['creditCents']}
                orders[index] = verified
        snapshot = [
            {**order, 'paymentStatus': PAYMENT_STATUSES.get(order['status'].strip().casefold(),
                                                            'Pagamento não confirmado')}
            for order in orders
        ]
        with self.connect() as db:
            self.reconcile_history(db, orders)
            db.execute('''INSERT INTO history_snapshot (id, collected, orders_json) VALUES (1, ?, ?)
                          ON CONFLICT(id) DO UPDATE SET collected=excluded.collected,
                                                       orders_json=excluded.orders_json, stale=0''',
                       (collected, json.dumps(snapshot)))
        return collected, snapshot

    def history(self, page, *, refresh=False, owner=None):
        if type(page) is not int or page < 1:
            raise GatewayError('Página inválida do histórico Trancid.')
        with self.connect() as db:
            snapshot = db.execute('SELECT collected, stale, orders_json FROM history_snapshot WHERE id=1').fetchone()
            attempted = db.execute("SELECT max(attempted) FROM orders WHERE state IN ('submitted', 'uncertain', 'sending')").fetchone()[0]
        collected, orders = (snapshot['collected'], json.loads(snapshot['orders_json'])) if snapshot else (None, [])
        stale = bool(snapshot and snapshot['stale'])
        if (refresh or not snapshot or snapshot['collected'] + HISTORY_TTL <= self.clock()
                or (attempted is not None and attempted > snapshot['collected'])):
            try:
                collected, orders = self.refresh_history()
                stale = False
            except PortalError:
                if not snapshot:
                    raise
                stale = True
        page = min(page, max(1, (len(orders) + HISTORY_PAGE_SIZE - 1) // HISTORY_PAGE_SIZE))
        start = (page - 1) * HISTORY_PAGE_SIZE
        entries = orders[start:start + HISTORY_PAGE_SIZE]
        if owner:
            with self.connect() as db:
                references = {json.loads(row['receipt']).get('orderCode'): row['id']
                              for row in db.execute("SELECT id,receipt FROM orders WHERE owner=? AND state='submitted' AND receipt IS NOT NULL",
                                                    (owner,))}
            entries = [{**entry, 'provisionRequestId': references[entry['orderCode']]}
                       if entry['orderCode'] in references and entry.get('paymentMethod') == PAYMENT_METHOD
                       and entry.get('paymentStatus') in ('Pendente pgto', 'Pago') else entry for entry in entries]
        return {'orders': entries, 'hasMore': start + HISTORY_PAGE_SIZE < len(orders),
                'page': page, 'stale': stale, 'checkedAt': datetime.fromtimestamp(collected, timezone.utc).isoformat()}

    def collect_load_history(self, end):
        with self.portal() as portal:
            orders = portal.confirmed_loads(LOAD_REPORT_START, end)
            payment_statuses = {}
            for order in portal.all_history():
                code = order['orderCode']
                paid = normalize(order['status']) in PAID_ORDER_STATUSES
                payment_statuses[code] = payment_statuses.get(code, True) and paid
            cards_stale = False
            try:
                directory = self.remember_directory(portal.directory(), self.clock())
            except PortalError:
                cards_stale = True
                with self.connect() as db:
                    previous = db.execute('SELECT report_json FROM load_history WHERE id=1').fetchone()
                directory = json.loads(previous['report_json']).get('cards', []) if previous else []

            cards = {card['id']: {**card, 'rows': []} for card in directory}
            rows = []
            for order in orders:
                if not payment_statuses.get(order['orderCode']):
                    continue
                day = order['date']
                rows.append({'date': day, 'amountCents': order['amountCents']})
                for card_id, amount in order['cards'].items():
                    if amount <= 0:
                        continue
                    identifier = self.public_id(card_id)
                    card = cards.setdefault(identifier, {'id': identifier, 'name': '', 'cardLast4': card_id[-4:], 'rows': []})
                    card['rows'].append({'date': day, 'amountCents': amount})

            report_json = json.dumps({'basis': LOAD_REPORT_BASIS, 'rows': rows,
                                      'cards': list(cards.values()), 'cardsStale': cards_stale})
            checked = self.clock()
            with self.connect() as db:
                db.execute("""INSERT INTO load_history (id, checked, report_json) VALUES (1, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET checked=excluded.checked, report_json=excluded.report_json, stale=0""",
                           (checked, report_json))
            return {'checked': checked, 'report_json': report_json, 'stale': 0}

    @staticmethod
    def verified_load_snapshot(db):
        snapshot = db.execute('SELECT * FROM load_history WHERE id=1').fetchone()
        if snapshot and json.loads(snapshot['report_json']).get('basis') == LOAD_REPORT_BASIS:
            return snapshot
        return None

    def confirmed_loads(self, month, *, refresh=False):
        if not isinstance(month, str) or not re.fullmatch(r"20\d{2}-(0[1-9]|1[0-2])", month):
            raise GatewayError("Mês inválido para o extrato de carga Trancid.")
        now = self.clock()
        today = datetime.fromtimestamp(now, BRT).date()
        with self.connect() as db:
            snapshot = self.verified_load_snapshot(db)

        if refresh or not snapshot or snapshot['checked'] + LOAD_REPORT_TTL <= now:
            try:
                snapshot = self.collect_load_history(today)
            except PortalError:
                with self.connect() as db:
                    db.execute('UPDATE load_history SET stale=1 WHERE id=1 AND checked<=?', (now,))
                    snapshot = self.verified_load_snapshot(db)
                if not snapshot:
                    raise

        report = json.loads(snapshot['report_json'])
        years = {int(month[:4]), today.year, *(int(row['date'][:4]) for row in report['rows'])}
        def in_period(rows):
            return [row for row in rows if row['date'][:7] == month]

        response = {
            'basis': LOAD_REPORT_BASIS, 'month': month, 'years': sorted(years, reverse=True), 'rows': in_period(report['rows']),
            'stale': bool(snapshot['stale']), 'checkedAt': datetime.fromtimestamp(snapshot['checked'], timezone.utc).isoformat(),
        }
        if 'cards' in report:
            response['cardsStale'] = report['cardsStale']
            prior_month = (date.fromisoformat(month + '-01') - timedelta(days=1)).isoformat()[:7]
            response['cards'] = []
            for card in report['cards']:
                history = card_loads_with_base_periods(card['rows'])
                monthly = in_period(history)
                previous = None if monthly else next((row for row in history if row['date'][:7] == prior_month), None)
                response['cards'].append({**card, 'latest': next(iter(card['rows']), None),
                                          'rows': monthly, 'previousMonthLast': previous})
        return response

    def reconcile_history(self, db, orders):
        confirmed = {order['orderCode']: order for order in orders
                     if order.get('orderCode') and order.get('paymentMethod') == PAYMENT_METHOD
                     and normalize(str(order.get('status', '')).strip()) in SENT_STATUSES}
        if not confirmed:
            return
        for row in db.execute("SELECT * FROM orders WHERE state IN ('sending', 'uncertain', 'submitted') AND receipt IS NOT NULL"):
            code = json.loads(row['receipt']).get('orderCode')
            order = confirmed.get(code)
            if order and order.get('creditCents') == row['credit']:
                receipt = self.receipt(row, 'SUBMITTED', order)
                if row['state'] == 'submitted' and receipt['totalCents'] is None:
                    continue
                db.execute("UPDATE orders SET state='submitted', receipt=?, total=? WHERE id=? AND state=?",
                           (json.dumps(receipt), receipt['totalCents'] or row['total'], row['id'], row['state']))

    def order_details(self, order_code):
        if not isinstance(order_code, str) or not re.fullmatch(ORDER_CODE, order_code):
            raise GatewayError('Código de pedido da Trancid inválido.')
        with self.portal() as portal:
            return {'orderCode': order_code, 'items': portal.order_details(order_code)}

    def order_boleto(self, order_code):
        if not isinstance(order_code, str) or not re.fullmatch(ORDER_CODE, order_code):
            raise GatewayError('Código de pedido da Trancid inválido.')
        with self.portal() as portal:
            pdf = portal.order_boleto(order_code)
        return {'orderCode': order_code, 'base64': b64encode(pdf).decode('ascii')}


def read_config():
    try:
        config = json.loads(CONFIG.read_text(encoding='utf-8'))
        allowed = config['allowedEmails']
        key = bytes.fromhex(config['cardIdKey'])
        if len(key) != 32 or not isinstance(allowed, list) or not all(isinstance(entry, str) for entry in allowed):
            raise ValueError()
    except (OSError, ValueError, KeyError, TypeError):
        raise GatewayError('A integração Trancid está temporariamente indisponível.', 503) from None
    return allowed, key


def configured_service(identity):
    email = str(identity.get('email') or identity.get('preferred_username') or '').strip().casefold()
    allowed, key = read_config()
    if not identity.get('oid') or email not in allowed:
        raise GatewayError('Seu usuário não tem acesso à integração Trancid.', 403)
    return Service(Portal, DATABASE, key)


def handle_portal(identity, body):
    try:
        service = configured_service(identity)
        owner = str(identity['oid'])
        action = body.get('action')
        if action == 'trancid_recharge_directory':
            result = service.directory_result(refresh=body.get('refresh') is True)
            value = result if body.get('withStatus') is True else result['cards']
        elif action == 'trancid_recharge_preview':
            value = service.preview(owner, body)
        elif action == 'trancid_recharge_confirm':
            value = service.confirm(owner, body.get('id'))
        elif action == 'trancid_recharge_history':
            value = (service.weekly_submission() if body.get('weeklySubmission') is True
                     else service.history(body.get('page', 1), refresh=body.get('refresh') is True, owner=owner))
        elif action == 'trancid_recharge_loads':
            value = service.confirmed_loads(body.get('month'), refresh=body.get('refresh') is True)
        elif action == 'trancid_recharge_details':
            value = service.order_details(body.get('orderCode'))
        elif action == 'trancid_recharge_boleto':
            value = service.order_boleto(body.get('orderCode'))
        elif action == 'trancid_recharge_provision_preview':
            from trancid_provisions import prepare
            value = prepare(service, owner, body.get('id'))
        elif action == 'trancid_recharge_provision':
            from trancid_provisions import register
            value = register(service, owner, body.get('id'), body.get('dueDate'), body.get('suppliers'),
                             assignment=body.get('assignment'))
        else:
            raise GatewayError('Operação Trancid inválida.')
        return 200, {'status': 'processed', 'messages': [], 'trancid': value}
    except GatewayError as error:
        return error.status, {'error': str(error)}
    except PortalError as error:
        if body.get('action') == 'trancid_recharge_loads' and isinstance(error, PortalBusy):
            return 409, {'code': 'TRANCID_PORTAL_BUSY', 'error': str(error)}
        if body.get('action') == 'trancid_recharge_confirm':
            return 409, {'code': 'TRANCID_NOT_SUBMITTED', 'error': str(error)}
        return 502, {'error': str(error)}
    except (OSError, sqlite3.Error, RuntimeError):
        if body.get('action') in ('trancid_recharge_provision_preview', 'trancid_recharge_provision'):
            LOGGER.exception('Falha ao conferir ou registrar a provisão Trancid.')
            return 503, {'error': 'Não foi possível confirmar a provisão. Abra a conferência novamente para retomar.'}
        return 503, {'error': 'O registro de recargas Trancid está temporariamente indisponível.'}


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO)
    try:
        _, key = read_config()
        _, orders = Service(Portal, DATABASE, key).refresh_history()
        LOGGER.info('Histórico Trancid atualizado: %d pedidos.', len(orders))
    except (GatewayError, PortalError, sqlite3.Error, OSError):
        LOGGER.error('Não foi possível atualizar o histórico Trancid.')
        raise SystemExit(1)

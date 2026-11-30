"""Server-side Pix review, confirmation and reconciliation for the company account."""
from contextlib import contextmanager
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import time
import uuid

ROOT = Path('/var/lib/energetica-whatsapp/pix-transfer')
ACCESS = Path('/etc/energetica-whatsapp/pix-transfer-access.json')
BANK_SCRIPT = Path(__file__).with_name('Invoke-SicoobPixTransfer.ps1')
END_TO_END = re.compile(r'E[0-9]{20}[a-zA-Z0-9]{11}')
TRANSFER_ID = re.compile(r'[a-f0-9]{32}')
OBJECT_ID = re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}')
TERMINAL = ('paid', 'rejected', 'not_sent')
PIX_KEY = re.compile(r'[^\s\x00-\x1f\x7f]{3,77}')
FAVORITE_NAME = re.compile(r'[^\x00-\x1f\x7f]{1,100}')
OPERATIONS = {
    'pix_transfer_list': frozenset(('action',)),
    'pix_transfer_quote': frozenset(('action', 'pixKey', 'amountCents')),
    'pix_transfer_confirm': frozenset(('action', 'id')),
    'pix_transfer_status': frozenset(('action', 'id')),
    'pix_transfer_favorite_save': frozenset(('action', 'name', 'pixKey')),
    'pix_transfer_favorite_remove': frozenset(('action', 'id')),
}


def call_bank(operation, payload):
    try:
        process = subprocess.run(
            ['pwsh', '-NoLogo', '-NoProfile', '-NonInteractive', '-File', str(BANK_SCRIPT), operation],
            input=json.dumps(payload), capture_output=True, encoding='utf-8', timeout=23, check=True)
        result = json.loads(process.stdout)
        if isinstance(result, dict):
            return result
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return {'status': 'pending' if operation in ('dispatch', 'lookup') else 'temporary'}


class TransferService:
    def __init__(self, path=ROOT / 'orders.sqlite3', *, bank=call_bank, clock=time.time):
        self.path, self.bank, self.clock = path, bank, clock

    @contextmanager
    def database(self, *, write=False):
        connection = sqlite3.connect(self.path, timeout=8)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("""
                CREATE TABLE IF NOT EXISTS transfers (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, expires REAL NOT NULL,
                    changed REAL NOT NULL, amount INTEGER NOT NULL, beneficiary TEXT NOT NULL,
                    document TEXT NOT NULL, end_to_end TEXT NOT NULL UNIQUE,
                    configuration TEXT NOT NULL, state TEXT NOT NULL)
            """)
            connection.execute('CREATE INDEX IF NOT EXISTS pix_owner_state ON transfers(owner, state)')
            connection.execute("""
                CREATE TABLE IF NOT EXISTS pix_favorites (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, pix_key TEXT NOT NULL,
                    UNIQUE(owner, pix_key))
            """)
            if write:
                connection.execute('BEGIN IMMEDIATE')
            with connection:
                yield connection
        finally:
            connection.close()

    @staticmethod
    def public(row):
        state = 'pending' if row['state'] == 'dispatching' else row['state']
        result = {'id': row['id'], 'status': state, 'amountCents': row['amount'],
                  'beneficiary': row['beneficiary'],
                  'document': '•' * (len(row['document']) - 4) + row['document'][-4:]}
        if state != 'review':
            result['endToEndId'] = row['end_to_end']
        return result

    @staticmethod
    def same_pending(db, document, amount):
        return db.execute("""
            SELECT * FROM transfers WHERE document=? AND amount=? AND state IN ('dispatching','pending')
            ORDER BY changed DESC LIMIT 1""", (document, amount)).fetchone()

    @staticmethod
    def owned(db, owner, transfer_id):
        return db.execute('SELECT * FROM transfers WHERE id=? AND owner=?', (transfer_id, owner)).fetchone()

    @staticmethod
    def favorites(db, owner):
        rows = db.execute("""
            SELECT id, name, pix_key AS pixKey FROM pix_favorites
            WHERE owner=? ORDER BY name COLLATE NOCASE, id
        """, (owner,))
        return [dict(row) for row in rows]

    def save_favorite(self, owner, name, key):
        with self.database(write=True) as db:
            db.execute("""
                INSERT INTO pix_favorites (id, owner, name, pix_key) VALUES (?, ?, ?, ?)
                ON CONFLICT(owner, pix_key) DO UPDATE SET name=excluded.name
            """, (uuid.uuid4().hex, owner, name, key))
            return {'status': 'saved', 'favorites': self.favorites(db, owner)}

    def remove_favorite(self, owner, favorite_id):
        with self.database(write=True) as db:
            db.execute('DELETE FROM pix_favorites WHERE owner=? AND id=?', (owner, favorite_id))
            return {'status': 'removed', 'favorites': self.favorites(db, owner)}

    def list(self, owner):
        with self.database() as db:
            pending = db.execute("""
                SELECT * FROM transfers WHERE owner=? AND state IN ('dispatching','pending')
                ORDER BY changed DESC""", (owner,)).fetchall()
            last = db.execute("""
                SELECT * FROM transfers WHERE owner=? AND state IN ('paid','rejected','not_sent')
                ORDER BY changed DESC LIMIT 1""", (owner,)).fetchone()
            favorites = self.favorites(db, owner)
        status = self.bank('probe', {}).get('status')
        if status not in ('available', 'unavailable', 'temporary'):
            status = 'temporary'
        return {'status': status, 'favorites': favorites,
                'entries': [self.public(row) for row in pending + ([last] if last else [])]}

    def quote(self, owner, key, amount):
        request_time = self.clock()
        result = self.bank('quote', {'pixKey': key})
        if result.get('status') in ('unavailable', 'temporary', 'invalid'):
            return {'status': result['status']}
        end_to_end, beneficiary, document, config = (result.get(name) for name in
            ('endToEndId', 'beneficiary', 'document', 'configuration'))
        if (result.get('status') != 'review' or not isinstance(end_to_end, str) or not END_TO_END.fullmatch(end_to_end)
                or not isinstance(beneficiary, str) or not beneficiary.strip() or len(beneficiary) > 150
                or not isinstance(document, str) or not re.fullmatch(r'[0-9]{11}|[0-9A-Z]{12}[0-9]{2}', document)
                or not isinstance(config, str) or not config):
            return {'status': 'temporary'}

        transfer_id = uuid.uuid4().hex
        with self.database(write=True) as db:
            active = self.same_pending(db, document, amount)
            if active:
                return self.public(active) if active['owner'] == owner else {'status': 'duplicate_pending'}
            db.execute("DELETE FROM transfers WHERE state='review' AND (owner=? OR expires<=?)",
                       (owner, self.clock()))
            try:
                db.execute("INSERT INTO transfers VALUES (?,?,?,?,?,?,?,?,?,'review')",
                           (transfer_id, owner, request_time + 120, self.clock(), amount, beneficiary.strip(),
                            document, end_to_end, config))
            except sqlite3.IntegrityError:
                return {'status': 'temporary'}
            return self.public(self.owned(db, owner, transfer_id))

    def confirm(self, owner, transfer_id):
        with self.database(write=True) as db:
            row = self.owned(db, owner, transfer_id)
            if row is None:
                return {'status': 'expired'}
            if row['state'] != 'review':
                return self.public(row)
            if row['expires'] <= self.clock():
                return {'status': 'expired'}
            overlapping = db.execute("""
                SELECT 1 FROM transfers WHERE document=? AND amount=? AND changed>=?
                AND state IN ('dispatching','pending','paid') LIMIT 1
                """, (row['document'], row['amount'], row['expires'] - 120)).fetchone()
            if self.same_pending(db, row['document'], row['amount']) or overlapping:
                return {'status': 'duplicate_pending'}
            db.execute("UPDATE transfers SET state='dispatching', changed=? WHERE id=?",
                       (self.clock(), transfer_id))

        # Commit before calling the bank. Replay and crash recovery can only query the same EndToEndId.
        return self.finish(row, 'dispatch')

    def status(self, owner, transfer_id):
        with self.database() as db:
            row = self.owned(db, owner, transfer_id)
        if row is None or row['state'] == 'review':
            return {'status': 'expired'}
        if row['state'] == 'pending' or (row['state'] == 'dispatching' and self.clock() - row['changed'] >= 28):
            return self.finish(row, 'lookup')
        return self.public(row)

    def finish(self, row, operation):
        payload = {'endToEndId': row['end_to_end'], 'amountCents': row['amount'],
                   'document': row['document'], 'configuration': row['configuration']}
        try:
            result = self.bank(operation, payload)
        except (TimeoutError, OSError):
            result = {'status': 'pending'}
        state = result.get('status')
        if (state not in TERMINAL or result.get('endToEndId') != row['end_to_end']
                or (state == 'not_sent' and operation != 'dispatch')):
            state = 'pending'
        with self.database(write=True) as db:
            if operation == 'dispatch' or state != 'pending':
                db.execute("""
                    UPDATE transfers SET state=?, changed=? WHERE id=? AND state IN ('dispatching','pending')
                    """, (state, self.clock(), row['id']))
            return self.public(self.owned(db, row['owner'], row['id']))


def authorized_owner(identity):
    try:
        operators = json.loads(ACCESS.read_text(encoding='utf-8'))['objectIds']
    except (FileNotFoundError, KeyError, ValueError):
        return None
    # The portal authenticates this ID with Microsoft Graph /me before routing the request.
    oid = str(identity.get('oid') or '').strip().casefold()
    if OBJECT_ID.fullmatch(oid) and isinstance(operators, list) and oid in operators:
        return oid
    return None


SERVICE = TransferService()


def handle_portal(identity, body, *, service=SERVICE, authorize=authorized_owner):
    action = body.get('action')
    if not isinstance(action, str) or action not in OPERATIONS or set(body) != OPERATIONS[action]:
        raise ValueError('Operação Pix inválida.')
    owner = authorize(identity)
    if not owner:
        result = {'status': 'unauthorized', 'entries': []}
    elif action == 'pix_transfer_list':
        result = service.list(owner)
    elif action == 'pix_transfer_favorite_save':
        name = body['name'].strip() if isinstance(body['name'], str) else ''
        key = body['pixKey'].strip() if isinstance(body['pixKey'], str) else ''
        if FAVORITE_NAME.fullmatch(name) and PIX_KEY.fullmatch(key):
            result = service.save_favorite(owner, name, key)
        else:
            result = {'status': 'invalid_input'}
    elif action == 'pix_transfer_quote':
        key, amount = body['pixKey'], body['amountCents']
        if (not isinstance(key, str) or not PIX_KEY.fullmatch(key)
                or type(amount) is not int or not 0 < amount < 10 ** 15):
            result = {'status': 'invalid_input'}
        else:
            result = service.quote(owner, key, amount)
    else:
        transfer_id = body['id']
        if not isinstance(transfer_id, str) or not TRANSFER_ID.fullmatch(transfer_id):
            raise ValueError('Identificador Pix inválido.')
        operation = {'pix_transfer_confirm': service.confirm, 'pix_transfer_status': service.status,
                     'pix_transfer_favorite_remove': service.remove_favorite}[action]
        result = operation(owner, transfer_id)
    return {'status': 'processed', 'messages': [], 'pixTransfer': result}

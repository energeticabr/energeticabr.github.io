"""Authenticated boleto scheduling for the company account."""
from base64 import b64decode
from contextlib import contextmanager, suppress
from datetime import date, datetime, timezone
from hashlib import sha256
from hmac import compare_digest
import json
import logging
import os
from pathlib import Path
from queue import Empty, Queue
import re
import sqlite3
import stat
import subprocess
from threading import Lock, Thread, Timer
import time
import uuid
from zoneinfo import ZoneInfo

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

ROOT = Path('/var/lib/energetica-whatsapp/dda-payment-scheduling')
DEVICE_ENROLLMENT = Path('/etc/energetica-dda-device-enrollment.json')
READER = Path(__file__).with_name('Invoke-DdaPaymentScheduling.ps1')
KEY = re.compile('[a-f0-9]{64}')
QUOTE = re.compile('[a-f0-9]{32}')
BARCODE = re.compile('[0-9]{44}')
PROVISION_FIELD = 'DESCRITIVOPROVIS_x00c3_O'
FIELDS = ('Id', 'CHAVE_DDA', 'CNPJ_PAGADOR', 'CODIGO_BARRAS', 'VENCIMENTO', 'STATUS_DDA',
          'SITUACAO', 'PGTO_CONFIRMADO', 'DDA_RECUSADO', 'BLOQUEADO', 'DDA_CICLO_AGENDAMENTO', PROVISION_FIELD)
RETRYABLE = ('rejected', 'cancelled', 'not_sent')
CANCELLATION_IN_PROGRESS = ('cancelling', 'cancel_pending')
CANCELLATION_AUTH_REQUIRED = 'Autentique-se novamente com a Microsoft para cancelar este agendamento.'
CANCELLATION_FAILURES = {
    'cancel_scope_unavailable': 'A credencial do Energético ainda precisa da permissão de cancelamento no Sicoob.',
    'cancel_id_unavailable': 'O Sicoob não informou o identificador deste agendamento para cancelar.',
    'cancel_not_sent': 'O pedido de cancelamento não foi enviado. Confira o agendamento e tente novamente.',
}
BANK_TIMEOUT = 35
QUOTE_TTL = 300
AUTH_TTL = 300
MICROSOFT_TENANT = '0c10f511-7ede-4702-a2d9-bedb26937e0e'
MICROSOFT_APP = '94018e25-f756-4aa6-974e-27b8b43d7fe9'
MICROSOFT_LOGIN = 'https://login.microsoftonline.com/' + MICROSOFT_TENANT
AUTH_REQUIRED = 'Autentique-se novamente com a Microsoft para agendar este boleto.'
DEVICE_REQUIRED = 'Confirme o agendamento no celular autorizado.'
ENROLLMENT_UNAVAILABLE = 'O cadastro do celular não está disponível para este código e esta conta.'
PREFLIGHT_MARKER = 'DDA_DISPATCH_PREFLIGHT_V1'
SUBMISSION_MARKER = 'DDA_DISPATCH_STARTED_V1'
BANK_READ_ERROR = 'Não foi possível consultar o boleto no Sicoob. Tente novamente.'
LOG = logging.getLogger(__name__)


def today_in_brasilia():
    return datetime.now(ZoneInfo('America/Sao_Paulo')).date()


def valid_public_key_input(value):
    return isinstance(value, str) and re.fullmatch('[A-Za-z0-9+/]{122}==', value) is not None


def verify_device_signature(public_key, signature, message):
    if not isinstance(signature, str) or not 12 <= len(signature) <= 96:
        return False
    try:
        public_der = b64decode(public_key, validate=True)
        key = serialization.load_der_public_key(public_der)
        if (not isinstance(key, ec.EllipticCurvePublicKey) or not isinstance(key.curve, ec.SECP256R1)
                or key.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo) != public_der):
            return False
        key.verify(b64decode(signature, validate=True), message.encode('ascii'), ec.ECDSA(hashes.SHA256()))
        return True
    except (InvalidSignature, UnsupportedAlgorithm, ValueError):
        return False


def bank_command(operation):
    return ['pwsh', '-NoLogo', '-NoProfile', '-NonInteractive', '-File', str(READER), operation]


def call_bank(operation, payload):
    try:
        with subprocess.Popen(
            bank_command(operation),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8',
        ) as process:
            try:
                stdout, _ = process.communicate(json.dumps(payload), timeout=BANK_TIMEOUT)
            except subprocess.TimeoutExpired:
                process.kill()
                # Drain the pipe after termination in case the submission marker arrived at the deadline.
                _, stderr = process.communicate()
                markers = stderr.splitlines()
                if PREFLIGHT_MARKER in markers and SUBMISSION_MARKER not in markers:
                    if operation == 'dispatch':
                        return {'status': 'not_sent'}
                    if operation == 'cancel':
                        return {'status': 'cancel_not_sent'}
                raise
            if process.returncode:
                raise RuntimeError()
        response = json.loads(stdout)
        if not isinstance(response, dict):
            raise ValueError()
        return response
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired):
        if operation in ('dispatch', 'lookup', 'cancel'):
            return {'status': 'pending'}
        raise RuntimeError(BANK_READ_ERROR) from None


class BankQuoteSession:
    """Keep a successful bank connection available for the confirmation of one quote."""

    def __init__(self):
        self.process = subprocess.Popen(
            [*bank_command('quote'), '-KeepSession'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, encoding='utf-8',
        )
        self.output = Queue()
        self.drained = False
        self.reader = Thread(target=self.read_output, daemon=True)
        self.reader.start()

    def read_output(self):
        try:
            for line in self.process.stdout:
                self.output.put(line.rstrip('\r\n'))
            self.drained = True
        except (OSError, ValueError):
            pass
        finally:
            self.output.put(None)

    def close(self):
        if not self.process.stdin.closed:
            with suppress(OSError):
                self.process.kill()
            with suppress(subprocess.TimeoutExpired):
                self.process.wait(timeout=2)
            self.reader.join(timeout=2)
            with suppress(OSError):
                self.process.stdin.close()
            if not self.reader.is_alive():
                self.process.stdout.close()
        return self.process.poll() is not None and not self.reader.is_alive() and self.drained

    def request(self, operation, payload):
        deadline = time.monotonic() + BANK_TIMEOUT
        markers = set()
        try:
            self.process.stdin.write(json.dumps(payload) + '\n')
            self.process.stdin.flush()
            while True:
                line = self.output.get(timeout=max(0, deadline - time.monotonic()))
                if line in (PREFLIGHT_MARKER, SUBMISSION_MARKER):
                    markers.add(line)
                    continue
                if line is None:
                    raise EOFError()
                result = json.loads(line)
                if not isinstance(result, dict):
                    raise ValueError()
                return result
        except (OSError, ValueError, EOFError, Empty):
            # Confirm that the child stopped before deciding whether the bank could have received the order.
            stopped = self.close()
            while stopped and not self.output.empty():
                markers.add(self.output.get_nowait())
            if operation == 'dispatch':
                return {'status': 'not_sent' if stopped and SUBMISSION_MARKER not in markers else 'pending'}
            raise RuntimeError(BANK_READ_ERROR) from None


class BankSessions:
    def __init__(self):
        self.sessions = {}
        self.lock = Lock()

    def take(self, session_id):
        with self.lock:
            entry = self.sessions.pop(session_id, None)
        if entry:
            session, timer = entry
            timer.cancel()
            return session

    def expire(self, session_id):
        session = self.take(session_id)
        if session:
            session.close()

    def retain(self, session):
        session_id = uuid.uuid4().hex
        timer = Timer(QUOTE_TTL, self.expire, args=(session_id,))
        timer.daemon = True
        with self.lock:
            evicted = self.sessions.pop(next(iter(self.sessions))) if len(self.sessions) >= 4 else None
            self.sessions[session_id] = (session, timer)
            timer.start()
        if evicted:
            old_session, old_timer = evicted
            old_timer.cancel()
            old_session.close()
        return session_id

    def __call__(self, operation, payload):
        if operation == 'quote':
            try:
                session = BankQuoteSession()
            except OSError:
                raise RuntimeError(BANK_READ_ERROR) from None
            retained = False
            try:
                result = session.request(operation, payload)
                if result.get('status') == 'quoted' and result.get('canConfirm') is True:
                    result['bankSession'] = self.retain(session)
                    retained = True
                return result
            finally:
                if not retained:
                    session.close()
        if operation == 'dispatch':
            session = self.take(payload.get('bankSession'))
            if session:
                try:
                    if session.process.poll() is None:
                        return session.request(operation, payload)
                finally:
                    session.close()
        return call_bank(operation, payload)


def read_row(repository, item_id, key):
    row = repository.read(item_id)
    if (row.get('Id') != item_id or row.get('CHAVE_DDA') != key
            or row.get('CNPJ_PAGADOR') != repository.company):
        raise PermissionError('DDA indisponível para agendamento.')
    return row


def open_barcode(row):
    barcode = str(row.get('CODIGO_BARRAS') or '').strip()
    truthy = ('sim', 's', '1', 'true')
    situation = str(row.get('SITUACAO') or '').strip().casefold()
    bank_situation = str(row.get('STATUS_DDA') or '').strip().casefold()
    if (not BARCODE.fullmatch(barcode) or row.get('DDA_CICLO_AGENDAMENTO') in ('AGENDADO', 'PAGO_AGENDADO')
            or situation in ('agendado', 'pago', 'pago (liquidado)', 'liquidado', 'baixado', 'recusado')
            or (bank_situation or situation) != 'em aberto'
            or any(str(row.get(field) or '').strip().casefold() in truthy
                   for field in ('PGTO_CONFIRMADO', 'DDA_RECUSADO', 'BLOQUEADO'))):
        raise ValueError('O boleto precisa estar em aberto e disponível para pagamento.')
    return barcode


def valid_day(value):
    if not isinstance(value, str) or not re.fullmatch('[0-9]{4}-[0-9]{2}-[0-9]{2}', value):
        raise ValueError('Data de agendamento inválida.')
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValueError('Data de agendamento inválida.') from None


def require_provision(repository, row):
    value = row.get(PROVISION_FIELD)
    link = str(value).strip() if type(value) in (str, int) else ''
    if not re.fullmatch('[1-9][0-9]{0,9}', link) or int(link) > 2147483647:
        raise ValueError('Vincule um descritivo de provisão para agendar este boleto.')
    provision = int(link)
    if not repository.has_provision(provision):
        raise ValueError('Vincule um descritivo de provisão existente para agendar este boleto.')
    return provision


def sharepoint_repository(bridge_client):
    from dda_manual_payment import SharePointRepository

    class Repository(SharePointRepository):
        def read(self, item_id):
            result = self.client._request('GET', f"web/lists(guid'{self.list_id}')/items({item_id})",
                params={'$select': ','.join(FIELDS)}, headers={'Accept': 'application/json;odata=verbose'})
            return result.get('d', result)

        def has_provision(self, item_id):
            try:
                result = self.client._request('GET', f"web/lists/getbytitle('DESCRITIVOPROVISAO')/items({item_id})",
                    params={'$select': 'Id'}, headers={'Accept': 'application/json;odata=verbose'})
            except Exception as exc:
                if getattr(getattr(exc, 'response', None), 'status_code', None) == 404:
                    return False
                raise
            return result.get('d', result).get('Id') == item_id

    return Repository.from_bridge(bridge_client)


class Scheduling:
    def __init__(self, path=ROOT / 'orders.sqlite3', *, bank=call_bank, today=today_in_brasilia, clock=time.time):
        self.path = Path(path)
        self.bank, self.today, self.clock = bank, today, clock
        self.microsoft_keys = None

    @contextmanager
    def database(self, *, write=False):
        self.path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        database = sqlite3.connect(self.path, timeout=8)
        database.row_factory = sqlite3.Row
        try:
            database.execute('PRAGMA foreign_keys=ON')
            database.execute("""
                CREATE TABLE IF NOT EXISTS quotes (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, item INTEGER NOT NULL,
                    item_key TEXT NOT NULL, barcode TEXT NOT NULL, day TEXT NOT NULL,
                    expires REAL NOT NULL, payload TEXT NOT NULL)""")
            database.execute("""
                CREATE TABLE IF NOT EXISTS orders (
                    barcode TEXT PRIMARY KEY, quote TEXT NOT NULL, status TEXT NOT NULL,
                    changed REAL NOT NULL, bank_id INTEGER,
                    FOREIGN KEY (quote) REFERENCES quotes(id))""")
            database.execute("""
                CREATE TABLE IF NOT EXISTS schedule_auth (
                    id TEXT PRIMARY KEY, nonce TEXT NOT NULL, owner TEXT NOT NULL,
                    item INTEGER NOT NULL, item_key TEXT NOT NULL, issued REAL NOT NULL,
                    expires REAL NOT NULL, verified INTEGER NOT NULL DEFAULT 0,
                    used INTEGER NOT NULL DEFAULT 0)""")
            database.execute("""
                CREATE TABLE IF NOT EXISTS quote_auth (
                    quote TEXT PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
                    authorization TEXT NOT NULL)""")
            database.execute("""
                CREATE TABLE IF NOT EXISTS quote_device_review (
                    quote TEXT PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
                    beneficiary TEXT NOT NULL)""")
            database.execute("""
                CREATE TABLE IF NOT EXISTS payment_device (
                    slot INTEGER PRIMARY KEY CHECK (slot=1), owner TEXT NOT NULL,
                    public_key TEXT NOT NULL)""")
            database.execute("""
                CREATE TABLE IF NOT EXISTS payment_device_enrollment_used (
                    code_hash TEXT PRIMARY KEY, consumed REAL NOT NULL)""")
            if write:
                database.execute('BEGIN IMMEDIATE')
            with database:
                yield database
        finally:
            database.close()

    @staticmethod
    def public(quote, status, *, observed_at=None):
        receipt = {'status': 'cancel_pending' if status == 'cancelling' else status,
                   'itemId': quote['item'], 'key': quote['item_key'], 'date': quote['day'], 'orderId': quote['id']}
        if status == 'cancelled' and observed_at is not None:
            receipt['observedAt'] = datetime.fromtimestamp(observed_at, timezone.utc).isoformat()
        return receipt

    @staticmethod
    def order(database, barcode):
        return database.execute('SELECT * FROM orders WHERE barcode=?', (barcode,)).fetchone()

    def list(self, owner, *, include_cancellations=False):
        with self.database() as database:
            rows = database.execute("""
                SELECT q.*,o.status,o.changed FROM orders o JOIN quotes q ON q.id=o.quote
                WHERE q.owner=? AND (o.status IN ('submitting','pending','approval','cancelling','cancel_pending')
                  OR (o.status IN ('scheduled','cancelled') AND q.day>=?)) ORDER BY o.changed DESC""",
                (owner, self.today().isoformat())).fetchall()
        entries = []
        for row in rows:
            status = row['status']
            if status == 'cancelled' and not include_cancellations:
                continue
            if status == 'submitting':
                status = 'pending'
            elif status in CANCELLATION_IN_PROGRESS and not include_cancellations:
                status = 'scheduled'
            entries.append(self.public(row, status, observed_at=row['changed']))
        return {'status': 'available', 'entries': entries}

    @staticmethod
    def cancellation_order(database, owner, item, key, order_id):
        order = database.execute("""SELECT q.*,o.status,o.bank_id,o.changed
            FROM orders o JOIN quotes q ON q.id=o.quote
            WHERE q.id=? AND q.owner=? AND q.item=? AND q.item_key=?""", (order_id, owner, item, key)).fetchone()
        if order is None:
            raise PermissionError('Agendamento indisponível para cancelamento nesta sessão.')
        return order

    @staticmethod
    def cancellation_auth_key(key, order_id):
        return sha256(f'cancel:{key}:{order_id}'.encode()).hexdigest()

    def challenge(self, owner, item, key, order_id=None):
        auth_id, nonce = uuid.uuid4().hex, uuid.uuid4().hex
        now = self.clock()
        with self.database(write=True) as database:
            if order_id is not None:
                order = self.cancellation_order(database, owner, item, key, order_id)
                if order['status'] != 'scheduled' or valid_day(order['day']) < self.today():
                    raise ValueError('O agendamento mudou. Consulte a situação do boleto.')
                key = self.cancellation_auth_key(key, order_id)
            database.execute('DELETE FROM schedule_auth WHERE expires<=?', (now,))
            database.execute("""INSERT INTO schedule_auth (id,nonce,owner,item,item_key,issued,expires)
                VALUES (?,?,?,?,?,?,?)""", (auth_id, nonce, owner, item, key, now, now + AUTH_TTL))
        return {'status': 'challenge', 'authorization': auth_id, 'nonce': nonce}

    def verify_microsoft(self, token, owner, challenge):
        import jwt

        if self.microsoft_keys is None:
            self.microsoft_keys = jwt.PyJWKClient(MICROSOFT_LOGIN + '/discovery/v2.0/keys', timeout=8)
        try:
            key = self.microsoft_keys.get_signing_key_from_jwt(token).key
            claims = jwt.decode(token, key, algorithms=['RS256'], audience=MICROSOFT_APP,
                                issuer=MICROSOFT_LOGIN + '/v2.0', leeway=5, options={
                                    'require': ['exp', 'iat', 'nbf', 'auth_time', 'oid', 'tid', 'nonce'],
                                    'strict_aud': True,
                                })
        except jwt.PyJWKClientConnectionError:
            raise RuntimeError('A validação Microsoft está temporariamente indisponível.') from None
        except (jwt.PyJWTError, ValueError, TypeError):
            raise PermissionError(AUTH_REQUIRED) from None
        auth_time = claims['auth_time']
        if (claims['tid'] != MICROSOFT_TENANT or claims['oid'] != owner or claims['nonce'] != challenge['nonce']
                or type(auth_time) is not int or not int(challenge['issued']) <= auth_time <= self.clock() + 5):
            raise PermissionError(AUTH_REQUIRED)

    def authenticate(self, owner, auth_id, token):
        with self.database() as database:
            challenge = database.execute("""SELECT * FROM schedule_auth
                WHERE id=? AND owner=? AND expires>? AND verified=0""", (auth_id, owner, self.clock())).fetchone()
        if challenge is None:
            raise PermissionError(AUTH_REQUIRED)
        self.verify_microsoft(token, owner, challenge)
        with self.database(write=True) as database:
            updated = database.execute("""UPDATE schedule_auth SET verified=1
                WHERE id=? AND owner=? AND expires>? AND verified=0""", (auth_id, owner, self.clock()))
            if updated.rowcount != 1:
                raise PermissionError(AUTH_REQUIRED)
        return {'status': 'authorized', 'authorization': auth_id}

    def require_authorization(self, database, auth_id, owner, item, key):
        approval = database.execute("""SELECT expires FROM schedule_auth
            WHERE id=? AND owner=? AND item=? AND item_key=? AND expires>? AND verified=1 AND used=0""",
            (auth_id, owner, item, key, self.clock())).fetchone()
        if approval is None:
            raise PermissionError(AUTH_REQUIRED)
        return approval['expires']

    @staticmethod
    def read_device_enrollment():
        try:
            flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
            with os.fdopen(os.open(DEVICE_ENROLLMENT, flags), 'rb') as source:
                metadata = os.fstat(source.fileno())
                if (not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != 0
                        or stat.S_IMODE(metadata.st_mode) & ~0o640 or metadata.st_size > 1024):
                    return None
                settings = json.loads(source.read(1025).decode('utf-8'))
        except (OSError, ValueError):
            return None
        if not isinstance(settings, dict):
            return None
        selector = 'owner' if 'owner' in settings else 'email'
        if (set(settings) != {selector, 'codeHash', 'expires'}
                or not isinstance(settings[selector], str) or not settings[selector].strip()
                or type(settings['expires']) is not int or not isinstance(settings['codeHash'], str)
                or not KEY.fullmatch(settings['codeHash'])):
            return None
        return settings

    def available_device_enrollment(self, database, owner, email):
        settings = self.read_device_enrollment()
        if settings is None:
            return None
        matches = (settings['owner'] == owner if 'owner' in settings
                   else bool(email) and settings['email'].strip().lower() == email)
        if (not matches or settings['expires'] <= self.clock()
                or database.execute('SELECT 1 FROM payment_device_enrollment_used WHERE code_hash=?',
                                    (settings['codeHash'],)).fetchone()):
            return None
        return settings['codeHash']

    def device_status(self, owner, email, public_key):
        with self.database() as database:
            device = database.execute('SELECT owner, public_key FROM payment_device WHERE slot=1').fetchone()
            if device is not None:
                if public_key is not None and device['owner'] == owner and compare_digest(device['public_key'], public_key):
                    return {'status': 'device_authorized'}
            elif self.available_device_enrollment(database, owner, email) is not None:
                return {'status': 'device_enrollment_available'}
        return {'status': 'device_unavailable'}

    def enroll_device(self, owner, email, code, public_key, signature):
        with self.database(write=True) as database:
            expected = self.available_device_enrollment(database, owner, email)
            if (expected is None or not compare_digest(expected, sha256(code.encode('ascii')).hexdigest())
                    or database.execute('SELECT 1 FROM payment_device WHERE slot=1').fetchone()
                    or not verify_device_signature(public_key, signature, f'energetico-dda-enroll:v1:{code}')):
                raise PermissionError(ENROLLMENT_UNAVAILABLE)
            database.execute('INSERT INTO payment_device (slot, owner, public_key) VALUES (1,?,?)', (owner, public_key))
            database.execute('INSERT INTO payment_device_enrollment_used (code_hash, consumed) VALUES (?,?)',
                             (expected, self.clock()))
        return {'status': 'device_authorized'}

    @staticmethod
    def require_device_approval(database, owner, quote_id, signature):
        device = database.execute('SELECT public_key FROM payment_device WHERE slot=1 AND owner=?', (owner,)).fetchone()
        if device is None or not verify_device_signature(device['public_key'], signature, f'energetico-dda-schedule:v1:{quote_id}'):
            raise PermissionError(DEVICE_REQUIRED)

    def pending_quote(self, owner, item, key):
        with self.database() as database:
            now = self.clock()
            quote = database.execute('''SELECT q.*, r.beneficiary FROM quotes q
                JOIN quote_device_review r ON r.quote=q.id
                JOIN quote_auth qa ON qa.quote=q.id
                JOIN schedule_auth a ON a.id=qa.authorization AND a.owner=q.owner AND a.item=q.item AND a.item_key=q.item_key
                LEFT JOIN orders o ON o.barcode=q.barcode
                WHERE q.owner=? AND q.item=? AND q.item_key=? AND q.expires>? AND q.day>?
                  AND a.verified=1 AND a.used=0 AND a.expires>?
                  AND (o.barcode IS NULL OR (o.quote<>q.id AND o.status IN (?,?,?)))
                ORDER BY q.rowid DESC LIMIT 1''',
                (owner, item, key, now, self.today().isoformat(), now, *RETRYABLE)).fetchone()
        if quote is None:
            return {'status': 'none'}
        return {'status': 'quoted', 'quoteId': quote['id'], 'date': quote['day'],
                'amountCents': json.loads(quote['payload'])['amountCents'],
                'beneficiary': quote['beneficiary'], 'canConfirm': True}

    def quote(self, owner, repository, item, key, day, auth_id):
        if valid_day(day) <= self.today():
            raise ValueError('Escolha uma data futura para agendar.')
        with self.database() as database:
            self.require_authorization(database, auth_id, owner, item, key)
        row = read_row(repository, item, key)
        barcode = open_barcode(row)
        provision = require_provision(repository, row)
        with self.database() as database:
            order = self.order(database, barcode)
        if order and order['status'] not in RETRYABLE:
            if order['status'] != 'scheduled' or self.resume(owner, key, order, refresh_scheduled=True)['status'] not in RETRYABLE:
                raise ValueError('Já existe uma ordem para este boleto. Atualize a galeria para consultar.')
        due = str(row.get('VENCIMENTO') or '')[:10]
        valid_day(due)
        result = self.bank('quote', {'barcode': barcode, 'company': repository.company, 'date': day, 'due': due})
        if result.get('status') != 'quoted':
            messages = {
                'already_scheduled': 'O Sicoob já tem um agendamento para este boleto.',
                'unavailable': 'O Sicoob não disponibilizou este boleto para a data escolhida.',
                'rate_limited': 'O Sicoob limitou as consultas temporariamente. Aguarde e confira o boleto novamente.',
            }
            raise ValueError(messages.get(result.get('status'), 'O Sicoob não confirmou a consulta do boleto.'))
        if (result.get('date') != day or type(result.get('amountCents')) is not int
                or not 0 < result['amountCents'] < 10 ** 14 or not isinstance(result.get('beneficiary'), str)
                or not result['beneficiary'].strip()):
            raise RuntimeError('O Sicoob retornou uma conferência incompleta.')
        public = {key: result[key] for key in ('status', 'date', 'amountCents', 'beneficiary')}
        public['canConfirm'] = result.get('canConfirm') is True
        if public['canConfirm']:
            if not isinstance(result.get('bankQuote'), dict) or not isinstance(result.get('configuration'), str):
                raise RuntimeError('O Sicoob retornou uma conferência incompleta.')
            quote_id = uuid.uuid4().hex
            payload = {name: result[name] for name in ('bankQuote', 'configuration', 'amountCents')}
            if isinstance(result.get('bankSession'), str) and QUOTE.fullmatch(result['bankSession']):
                payload['bankSession'] = result['bankSession']
            payload.update(barcode=barcode, company=repository.company, date=day, due=due,
                           provisionId=provision, orderKey=str(uuid.uuid4()))
            with self.database(write=True) as database:
                expires = self.require_authorization(database, auth_id, owner, item, key)
                if valid_day(day) <= self.today():
                    raise ValueError('Escolha uma data futura para agendar.')
                database.execute('DELETE FROM quotes WHERE expires<? AND id NOT IN (SELECT quote FROM orders)', (self.clock(),))
                database.execute('INSERT INTO quotes VALUES (?,?,?,?,?,?,?,?)',
                    (quote_id, owner, item, key, barcode, day, min(expires, self.clock() + QUOTE_TTL), json.dumps(payload)))
                database.execute('INSERT INTO quote_auth VALUES (?,?)', (quote_id, auth_id))
                database.execute('INSERT INTO quote_device_review VALUES (?,?)', (quote_id, public['beneficiary']))
            public['quoteId'] = quote_id
        return public

    def confirm(self, owner, repository, quote_id, signature):
        with self.database() as database:
            quote = database.execute("""SELECT q.*,a.authorization FROM quotes q JOIN quote_auth a ON a.quote=q.id
                WHERE q.id=? AND q.owner=?""", (quote_id, owner)).fetchone()
            if quote is None:
                raise PermissionError('Conferência DDA indisponível para esta sessão.')
            order = self.order(database, quote['barcode'])
        if order and (order['status'] not in RETRYABLE or order['quote'] == quote_id):
            with self.database() as database:
                self.require_device_approval(database, owner, quote_id, signature)
            return self.resume(owner, quote['item_key'], order)
        if quote['expires'] <= self.clock() or valid_day(quote['day']) <= self.today():
            raise ValueError('A conferência expirou. Consulte o boleto novamente.')
        row = read_row(repository, quote['item'], quote['item_key'])
        payload = json.loads(quote['payload'])
        if open_barcode(row) != quote['barcode'] or str(row.get('VENCIMENTO') or '')[:10] != payload['due']:
            raise ValueError('O boleto mudou. Consulte novamente antes de agendar.')
        if require_provision(repository, row) != payload.get('provisionId'):
            raise ValueError('Confira o boleto novamente para validar o vínculo com o descritivo de provisão.')
        with self.database(write=True) as database:
            self.require_device_approval(database, owner, quote_id, signature)
            order = self.order(database, quote['barcode'])
            claimed = not order or (order['status'] in RETRYABLE and order['quote'] != quote_id)
            if claimed:
                current = database.execute('''SELECT q.expires FROM quotes q JOIN quote_device_review r ON r.quote=q.id
                    WHERE q.id=? AND q.owner=?''', (quote_id, owner)).fetchone()
                if current is None or current['expires'] <= self.clock() or valid_day(quote['day']) <= self.today():
                    raise ValueError('A conferência expirou. Consulte o boleto novamente.')
                self.require_authorization(database, quote['authorization'], owner, quote['item'], quote['item_key'])
                database.execute('UPDATE schedule_auth SET used=1 WHERE id=?', (quote['authorization'],))
                database.execute('INSERT OR REPLACE INTO orders VALUES (?,?,?,?,NULL)',
                                 (quote['barcode'], quote_id, 'submitting', self.clock()))
        if not claimed:
            return self.resume(owner, quote['item_key'], order)
        result = self.bank('dispatch', payload)
        self.log_bank_response('dispatch', quote, result)
        return self.finish(quote, result, previous='submitting')

    def cancel(self, owner, item, key, order_id, auth_id):
        with self.database(write=True) as database:
            order = self.cancellation_order(database, owner, item, key, order_id)
            if order['status'] in (*CANCELLATION_IN_PROGRESS, 'cancelled', 'effective'):
                return self.public(order, order['status'], observed_at=order['changed'])
            if order['status'] != 'scheduled' or valid_day(order['day']) < self.today():
                raise ValueError('O agendamento mudou. Consulte a situação do boleto.')
            try:
                self.require_authorization(database, auth_id, owner, item, self.cancellation_auth_key(key, order_id))
            except PermissionError:
                raise PermissionError(CANCELLATION_AUTH_REQUIRED) from None
            database.execute('UPDATE schedule_auth SET used=1 WHERE id=?', (auth_id,))
            claimed_at = self.clock()
            database.execute("UPDATE orders SET status='cancelling',changed=? WHERE quote=?", (claimed_at, order_id))
        payload = {**json.loads(order['payload']), 'paymentId': order['bank_id']}
        result = self.bank('cancel', payload)
        self.log_bank_response('cancel', order, result)
        return self.finish_cancellation({**dict(order), 'changed': claimed_at}, result, previous='cancelling')

    def finish_cancellation(self, order, result, *, previous):
        status = result.get('status')
        bank_id = result.get('paymentId')
        message = CANCELLATION_FAILURES.get(status) if previous == 'cancelling' else None
        if (status in ('cancelled', 'effective', 'rejected')
                and type(bank_id) is int and bank_id > 0 and order['bank_id'] in (None, bank_id)):
            remaining = status
        elif message:
            remaining = 'scheduled'
        else:
            remaining = 'cancel_pending'
        with self.database(write=True) as database:
            updated = database.execute("""UPDATE orders
                SET status=?,changed=?,bank_id=COALESCE(?,bank_id) WHERE quote=? AND status=? AND changed=?""",
                (remaining, self.clock(), bank_id if remaining == status else None, order['id'], previous, order['changed']))
            current = self.order(database, order['barcode'])
        if current['quote'] != order['id']:
            return self.public(order, remaining, observed_at=self.clock())
        receipt = self.public(order, current['status'], observed_at=current['changed'])
        if message and updated.rowcount == 1:
            receipt['message'] = message
        return receipt

    def status(self, owner, item, key, order_id=None):
        with self.database() as database:
            if order_id is not None:
                quote = self.cancellation_order(database, owner, item, key, order_id)
                order = {**dict(quote), 'quote': quote['id']}
            else:
                quote = database.execute("""
                    SELECT q.* FROM orders o JOIN quotes q ON q.id=o.quote
                    WHERE q.owner=? AND q.item=? AND q.item_key=? ORDER BY o.changed DESC LIMIT 1""",
                    (owner, item, key)).fetchone()
                if quote is None:
                    return {'status': 'none', 'itemId': item, 'key': key}
                order = self.order(database, quote['barcode'])
        receipt = self.resume(owner, quote['item_key'], order, refresh_scheduled=True)
        if order_id is None and receipt['status'] == 'cancel_pending':
            receipt['status'] = 'scheduled'
        return receipt

    def resume(self, owner, key, order, *, refresh_scheduled=False):
        with self.database() as database:
            prior = database.execute('SELECT * FROM quotes WHERE id=?', (order['quote'],)).fetchone()
        if prior is None or prior['owner'] != owner or prior['item_key'] != key:
            raise ValueError('Já existe uma ordem para este boleto.')
        state = order['status']
        if state in CANCELLATION_IN_PROGRESS:
            if state == 'cancelling' and self.clock() - order['changed'] < BANK_TIMEOUT + 10:
                return self.public(prior, state)
            if not refresh_scheduled:
                return self.public(prior, state)
            payload = {**json.loads(prior['payload']), 'paymentId': order['bank_id']}
            result = self.bank('lookup', payload)
            self.log_bank_response('lookup', prior, result)
            return self.finish_cancellation(
                {**dict(prior), 'bank_id': order['bank_id'], 'changed': order['changed']}, result, previous=state)
        if state == 'submitting' and self.clock() - order['changed'] < 45:
            return self.public(prior, 'pending')
        if state in ('pending', 'approval', 'submitting') or (refresh_scheduled and state == 'scheduled'):
            payload = json.loads(prior['payload'])
            result = self.bank('lookup', payload)
            self.log_bank_response('lookup', prior, result)
            if result.get('status') == 'pending':
                with self.database() as database:
                    latest = self.order(database, prior['barcode'])
                known = latest['status'] if latest['quote'] == prior['id'] else 'pending'
                return self.public(prior, 'pending' if known == 'submitting' else known)
            return self.finish(prior, result, previous=state)
        return self.public(prior, state, observed_at=order['changed'])

    def log_bank_response(self, operation, quote, result):
        http = result.get('httpStatus')
        trace = result.get('traceId')
        codes = result.get('errorCodes')
        if type(http) is not int or not 100 <= http <= 599:
            return
        trace = trace if isinstance(trace, str) and re.fullmatch('[0-9A-Fa-f-]{8,64}', trace) else '-'
        safe_codes = [code for code in (codes[:8] if isinstance(codes, list) else [])
                      if isinstance(code, str) and re.fullmatch('[0-9]{1,6}', code)]
        details = result.get('errorDetails')
        details = [value[:2048] for value in details[:9] if isinstance(value, str) and value.strip()] if isinstance(details, list) else []
        if http >= 400 and details:
            try:
                with self.database(write=True) as database:
                    database.execute('''CREATE TABLE IF NOT EXISTS bank_error_diagnostics (
                        created REAL NOT NULL, item INTEGER NOT NULL, quote TEXT NOT NULL,
                        operation TEXT NOT NULL, http_status INTEGER NOT NULL,
                        trace_id TEXT NOT NULL, codes TEXT NOT NULL, details TEXT NOT NULL)''')
                    database.execute('INSERT INTO bank_error_diagnostics VALUES (?,?,?,?,?,?,?,?)',
                        (self.clock(), quote['item'], quote['id'], operation, http, trace,
                         json.dumps(safe_codes), json.dumps(details, ensure_ascii=False)))
            except Exception:
                LOG.exception('Failed to store DDA bank error diagnostics')
        log = LOG.info if http in (200, 202, 204) and result.get('status') != 'pending' else LOG.warning
        log('DDA bank response operation=%s item=%s http=%s trace=%s codes=%s',
            operation, quote['item'], http, trace, ','.join(safe_codes) or '-')

    def finish(self, quote, result, *, previous):
        status, bank_id = result.get('status'), result.get('paymentId')
        if status not in ('scheduled', 'approval', *RETRYABLE, 'pending', 'effective'):
            status = 'pending'
        acknowledged = (status == 'scheduled' and previous == 'submitting'
                        and result.get('bankAcknowledged') is True and result.get('httpStatus') == 204)
        if status in ('scheduled', 'effective', 'rejected', 'cancelled') and (type(bank_id) is not int or bank_id <= 0) and not acknowledged:
            status = 'pending'
        with self.database(write=True) as database:
            database.execute("""
                UPDATE orders SET status=?,changed=?,bank_id=? WHERE barcode=? AND quote=? AND status=?""",
                (status, self.clock(), bank_id, quote['barcode'], quote['id'], previous))
            current = self.order(database, quote['barcode'])
        if current['quote'] != quote['id']:
            return self.public(quote, status)
        return self.public(quote, 'pending' if current['status'] == 'submitting' else current['status'],
                           observed_at=current['changed'])


SERVICE = Scheduling(bank=BankSessions())


def handle_portal(identity, body, repository=None, *, bridge_client=None, service=SERVICE, authorize=None):
    if authorize is None:
        from dda_sync import Queue
        authorize = Queue().authorize
    owner = authorize(identity)
    action = body.get('action')
    email = identity.get('email') or identity.get('preferred_username')
    email = email.strip().lower() if isinstance(email, str) else None
    if action == 'dda_schedule_list' and set(body) <= {'action', 'includeCancellations'} and type(body.get('includeCancellations', False)) is bool:
        result = service.list(owner, include_cancellations=body.get('includeCancellations', False))
    elif action == 'dda_schedule_device_status' and set(body) <= {'action', 'publicKey'}:
        public_key = body.get('publicKey')
        if public_key is not None and not valid_public_key_input(public_key):
            raise ValueError('Chave do celular inválida.')
        result = service.device_status(owner, email, public_key)
    elif (action == 'dda_schedule_device_enroll' and set(body) == {'action', 'code', 'publicKey', 'signature'}
          and isinstance(body['code'], str) and KEY.fullmatch(body['code']) and valid_public_key_input(body['publicKey'])):
        result = service.enroll_device(owner, email, body['code'], body['publicKey'], body['signature'])
    elif (action == 'dda_schedule_pending_quote' and set(body) == {'action', 'itemId', 'key'}
          and type(body['itemId']) is int and 1 <= body['itemId'] <= 2147483647
          and isinstance(body['key'], str) and KEY.fullmatch(body['key'])):
        result = service.pending_quote(owner, body['itemId'], body['key'])
    elif (action == 'dda_schedule_authenticate' and set(body) == {'action', 'authorization', 'idToken'}
          and isinstance(body['authorization'], str) and QUOTE.fullmatch(body['authorization'])
          and isinstance(body['idToken'], str) and 1 <= len(body['idToken']) <= 16384):
        result = service.authenticate(owner, body['authorization'], body['idToken'])
    elif (action == 'dda_schedule_confirm' and set(body) <= {'action', 'quoteId', 'signature'}
          and 'quoteId' in body
          and isinstance(body['quoteId'], str) and QUOTE.fullmatch(body['quoteId'])):
        signature = body.get('signature')
        if not isinstance(signature, str) or not 12 <= len(signature) <= 96:
            raise PermissionError(DEVICE_REQUIRED)
        result = service.confirm(owner, repository or sharepoint_repository(bridge_client), body['quoteId'], signature)
    elif (action in ('dda_schedule_challenge', 'dda_schedule_cancel', 'dda_schedule_status')
          and set(body) == ({'action', 'itemId', 'key', 'orderId', 'authorization'} if action == 'dda_schedule_cancel'
                            else {'action', 'itemId', 'key', 'orderId'})
          and type(body['itemId']) is int and 1 <= body['itemId'] <= 2147483647
          and isinstance(body['key'], str) and KEY.fullmatch(body['key'])
          and isinstance(body['orderId'], str) and QUOTE.fullmatch(body['orderId'])):
        if action == 'dda_schedule_cancel':
            if not isinstance(body['authorization'], str) or not QUOTE.fullmatch(body['authorization']):
                raise PermissionError(CANCELLATION_AUTH_REQUIRED)
            result = service.cancel(owner, body['itemId'], body['key'], body['orderId'], body['authorization'])
        elif action == 'dda_schedule_challenge':
            result = service.challenge(owner, body['itemId'], body['key'], body['orderId'])
        else:
            result = service.status(owner, body['itemId'], body['key'], body['orderId'])
    elif (action in ('dda_schedule_quote', 'dda_schedule_status', 'dda_schedule_challenge')
          and set(body) == ({'action', 'itemId', 'key', 'date', 'authorization'} if action == 'dda_schedule_quote'
                            else {'action', 'itemId', 'key'})
          and type(body['itemId']) is int and 1 <= body['itemId'] <= 2147483647
          and isinstance(body['key'], str) and KEY.fullmatch(body['key'])):
        if action == 'dda_schedule_quote':
            if not isinstance(body['authorization'], str) or not QUOTE.fullmatch(body['authorization']):
                raise PermissionError(AUTH_REQUIRED)
            result = service.quote(owner, repository or sharepoint_repository(bridge_client),
                                   body['itemId'], body['key'], body['date'], body['authorization'])
        elif action == 'dda_schedule_challenge':
            result = service.challenge(owner, body['itemId'], body['key'])
        else:
            result = service.status(owner, body['itemId'], body['key'])
    elif action == 'dda_schedule_quote' and 'authorization' not in body:
        raise PermissionError(AUTH_REQUIRED)
    else:
        raise ValueError('Pedido de agendamento DDA inválido.')
    return {'status': 'processed', 'messages': [], 'ddaSchedule': result}

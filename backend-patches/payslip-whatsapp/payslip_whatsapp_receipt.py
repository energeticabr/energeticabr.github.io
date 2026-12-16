"""Private delivery audit and one-time receipt confirmation for payslips."""

from contextlib import closing
from hashlib import sha256
from hmac import compare_digest
import html
import ipaddress
import json
import logging
from pathlib import Path
import re
import secrets
import sqlite3
import time
from urllib.parse import parse_qs, urlsplit

from signature_public import store_for

DIRECTORY = Path('/var/lib/energetica-whatsapp/whatsmeow')
ORIGIN = 'https://vps74777.publiccloud.com.br'
PREFIX = '/assinaturas/recebimento/'
CONFIRMATION = 'Confirmo o recebimento deste holerite'
LINK_LIFETIME = 30 * 24 * 60 * 60
CODE_LIFETIME = 10 * 60


def connect(directory):
    return sqlite3.connect((directory / 'gateway.db').as_uri() + '?mode=rw', uri=True, timeout=10)


def ensure_schema(db):
    db.execute('''CREATE TABLE IF NOT EXISTS payslip_whatsapp_audit (
        completion_id TEXT PRIMARY KEY,
        record_id TEXT NOT NULL,
        phone TEXT NOT NULL,
        operator_id TEXT NOT NULL,
        queued_at INTEGER NOT NULL,
        token_hash TEXT UNIQUE NOT NULL,
        otp_digest TEXT,
        otp_request_count INTEGER NOT NULL DEFAULT 0,
        otp_requested_at INTEGER,
        otp_attempts INTEGER NOT NULL DEFAULT 0,
        acknowledgment TEXT,
        destination TEXT
    )''')
    if 'destination' not in {column[1] for column in db.execute('PRAGMA table_info(payslip_whatsapp_audit)')}:
        db.execute('ALTER TABLE payslip_whatsapp_audit ADD COLUMN destination TEXT')


def queue_audit(db, completion, phone, record_id, operator_id, now, *, destination=None):
    ensure_schema(db)
    db.execute('''INSERT INTO payslip_whatsapp_audit
        (completion_id, record_id, phone, operator_id, queued_at, token_hash, destination)
        VALUES (?, ?, ?, ?, ?, ?, ?)''',
        (completion, record_id, phone, operator_id, now, 'transport:' + completion, destination))


def track_message(db, completion):
    db.execute('''CREATE TABLE IF NOT EXISTS payslip_whatsapp_message_ids (
        message_id TEXT PRIMARY KEY, completion_id TEXT UNIQUE NOT NULL)''')
    message_id = '3EB0' + secrets.token_hex(9).upper()
    db.execute('INSERT INTO payslip_whatsapp_message_ids VALUES (?, ?)', (message_id, completion))
    return message_id


def digest(value):
    return sha256(value.encode('ascii')).hexdigest()


def dispatch_status(directory, completion, operator_id):
    with closing(connect(directory)) as db:
        tables = {name for name, in db.execute('SELECT name FROM sqlite_master WHERE type = ?', ('table',))}
        if 'payslip_whatsapp_audit' not in tables:
            return {'status': 'untracked'}
        audit = db.execute('''SELECT phone, queued_at, acknowledgment FROM payslip_whatsapp_audit
            WHERE completion_id=? AND operator_id=?''', (completion, operator_id)).fetchone()
        if not audit:
            return {'status': 'untracked'}
        dispatch = db.execute('SELECT outbox_id FROM payslip_whatsapp_dispatch WHERE completion_id=?',
                              (completion,)).fetchone()
        if not dispatch:
            return {'status': 'untracked'}
        message = db.execute('''SELECT message_id, updated_at FROM gateway_completion_messages
            WHERE completion_id=? AND message_id<>?''', (completion, '')).fetchone()
        pending = db.execute('SELECT attempts FROM gateway_outbox WHERE id=?', dispatch).fetchone()
        result = {'status': 'sent' if message else 'queued' if pending else 'unknown'}
        if pending and pending[0]:
            result.update(status='retrying', attempts=pending[0])
        if message:
            result.update(messageId=message[0], sentAt=message[1])
        if 'payslip_whatsapp_transport' in tables:
            for stage, timestamp in db.execute('''SELECT event, happened_at FROM payslip_whatsapp_transport
                    WHERE completion_id=? AND event IN ('sent', 'delivered', 'read', 'failed')''', (completion,)):
                result[stage + 'At'] = timestamp
        if 'messageId' not in result and any(stage + 'At' in result for stage in ('sent', 'delivered', 'read')):
            transport_message = db.execute('SELECT message_id FROM payslip_whatsapp_message_ids WHERE completion_id=?',
                                           (completion,)).fetchone()
            if transport_message:
                result['messageId'] = transport_message[0]
        for stage in ('read', 'delivered', 'failed', 'sent'):
            if stage + 'At' in result:
                result['status'] = stage
                break
        result.update(phone=audit[0], phoneSuffix=audit[0][-4:], queuedAt=audit[1])
        if audit[2]:
            result['confirmedAt'] = json.loads(audit[2])['payload']['confirmedAt']
        return result


def email_delivery(directory, completion):
    with closing(connect(directory)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='payslip_email_delivery'").fetchone():
            return None
        return db.execute('''SELECT record_id, recipient, sent_at FROM payslip_email_delivery
            WHERE completion_id=?''', (completion,)).fetchone()


def confirmed_dispatches(directory, record_id, pdf_digest):
    completion_pattern = f'payslip-*-{pdf_digest}'
    entries = []
    try:
        with closing(sqlite3.connect((directory / 'gateway.db').as_uri() + '?mode=ro',
                                     uri=True, timeout=1)) as db:
            db.execute('BEGIN')
            tables = {name for name, in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if {'payslip_whatsapp_audit', 'payslip_whatsapp_transport'} <= tables:
                entries.extend(('WhatsApp', '+' + phone, timestamp) for phone, timestamp in db.execute(
                    '''SELECT phone, happened_at FROM payslip_whatsapp_audit
                    JOIN payslip_whatsapp_transport USING (completion_id)
                    WHERE record_id=? AND completion_id GLOB ? AND event='sent'
                    ORDER BY happened_at''',
                    (record_id, completion_pattern)))
            if 'payslip_email_delivery' in tables:
                entries.extend(('E-mail', address, timestamp) for address, timestamp in db.execute(
                    '''SELECT recipient, sent_at FROM payslip_email_delivery
                    WHERE record_id=? AND completion_id GLOB ? ORDER BY sent_at''',
                    (record_id, completion_pattern)))
    except sqlite3.Error as error:
        logging.getLogger(__name__).warning('payslip_dispatch_evidence_unavailable error=%s', type(error).__name__)
    return entries


def request_ip(handler):
    try:
        remote = ipaddress.ip_address(handler.client_address[0])
        if remote.is_loopback:
            forwarded = handler.headers.get('X-Forwarded-For', '').split(',')
            return str(ipaddress.ip_address(forwarded[-1].strip())) if forwarded[-1].strip() else None
        return str(remote)
    except (ValueError, AttributeError, IndexError):
        return None


def apply_action(db, token, action, code, ip, seal, now):
    row = db.execute('''SELECT completion_id, record_id, phone, queued_at, otp_digest,
        otp_request_count, otp_requested_at, otp_attempts, acknowledgment
        FROM payslip_whatsapp_audit WHERE token_hash=?''', (digest(token),)).fetchone()
    if row is None or now - row[3] >= LINK_LIFETIME:
        return 'unavailable'
    completion, record, phone, _, expected, count, requested, attempts, accepted = row
    if accepted:
        return 'confirmed'
    if action == 'view':
        if requested is not None and attempts < 5 and now - requested < CODE_LIFETIME:
            return 'code'
        return 'ready'
    if action == 'request':
        if count >= 5:
            return 'limit'
        if requested is not None and now - requested < 60:
            return 'code'
        secret = f'{secrets.randbelow(1_000_000):06d}'
        db.execute('''UPDATE payslip_whatsapp_audit SET otp_digest=?, otp_request_count=otp_request_count+1,
            otp_attempts=0, otp_requested_at=? WHERE completion_id=?''', (digest(token + secret), now, completion))
        text = f'Energética · Código para confirmar o recebimento do holerite: {secret}. Válido por 10 minutos.'
        ensure_schema(db)
        destination, = db.execute('SELECT destination FROM payslip_whatsapp_audit WHERE completion_id=?',
                                  (completion,)).fetchone()
        db.execute('INSERT INTO gateway_outbox(message, created_at) VALUES (?, ?)',
                   (json.dumps({'type': 'text', 'conversation_id': destination or phone, 'text': text}).encode('utf-8'),
                    now))
        return 'code'
    if expected is None or requested is None or now - requested >= CODE_LIFETIME or attempts >= 5:
        return 'expired'
    if not re.fullmatch(r'[0-9]{6}', code) or not compare_digest(expected, digest(token + code)):
        db.execute('UPDATE payslip_whatsapp_audit SET otp_attempts=otp_attempts+1 WHERE completion_id=?',
                   (completion,))
        return 'invalid' if attempts < 4 else 'expired'
    message = db.execute('''SELECT message_id FROM payslip_whatsapp_message_ids WHERE completion_id=?''',
                         (completion,)).fetchone()
    payload = {'recordId': record, 'pdfSha256': completion.rsplit('-', 1)[1], 'phone': phone,
               'messageId': message[0] if message and message[0] else None,
               'confirmedAt': now, 'text': CONFIRMATION, 'method': 'whatsapp-otp', 'ip': ip}
    db.execute('''UPDATE payslip_whatsapp_audit SET acknowledgment=?, otp_digest=NULL WHERE completion_id=?''',
               (json.dumps({'payload': payload, **seal(payload)}, ensure_ascii=False), completion))
    return 'confirmed'


def respond(handler, state):
    instructions = {
        'ready': 'Envie um código para o WhatsApp que recebeu o holerite.',
        'code': 'Digite o código de seis dígitos enviado ao WhatsApp que recebeu o holerite.',
        'invalid': 'Código inválido. Confira o código mais recente.',
        'expired': 'O código expirou ou atingiu o limite de tentativas. Solicite outro código.',
        'limit': 'Limite de códigos atingido. Entre em contato com a Energética.',
        'confirmed': 'Recebimento confirmado.',
        'unavailable': 'Este link expirou ou está indisponível.',
        'error': 'A confirmação está temporariamente indisponível. Tente novamente.',
    }
    form = ''
    if state in ('code', 'invalid'):
        form += ('<form method="post"><label for="code">Código</label>'
                 '<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" '
                 'required pattern="[0-9]{6}" maxlength="6">'
                 f'<button name="action" value="confirm">{html.escape(CONFIRMATION)}</button></form>')
    if state in ('ready', 'expired', 'code', 'invalid'):
        label = 'Enviar código' if state == 'ready' else 'Solicitar novo código'
        form += f'<form method="post"><button name="action" value="request">{label}</button></form>'
    content = ('<!doctype html><html lang="pt-BR"><meta charset="utf-8">'
               '<meta name="viewport" content="width=device-width, initial-scale=1">'
               '<title>Recebimento do holerite | Energética</title>'
               '<style>body{margin:32px auto;padding:0 18px;max-width:480px;font:17px system-ui;color:#173b47}'
               'form{display:grid;gap:10px;margin:18px 0}input,button{padding:12px;font:inherit}'
               'button{background:#085669;color:white;border:0;border-radius:8px;cursor:pointer}</style>'
               f'<main><h1>Recebimento do holerite</h1><p>{instructions[state]}</p>{form}</main></html>').encode('utf-8')
    handler.send_response({'unavailable': 404, 'error': 503}.get(state, 200))
    for name, value in {
        'Content-Type': 'text/html; charset=utf-8', 'Content-Length': str(len(content)),
        'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    }.items():
        handler.send_header(name, value)
    handler.end_headers()
    handler.wfile.write(content)


def process_receipt(handler):
    token = urlsplit(handler.path).path.removeprefix(PREFIX)
    if not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
        return respond(handler, 'unavailable')
    action, code = 'view', ''
    if handler.command == 'POST':
        try:
            length = int(handler.headers.get('Content-Length', '0'))
            if (handler.headers.get('Origin') != ORIGIN or not 0 < length <= 256
                    or handler.headers.get('Transfer-Encoding')
                    or handler.headers.get_content_type() != 'application/x-www-form-urlencoded'):
                return respond(handler, 'unavailable')
            form = parse_qs(handler.rfile.read(length).decode('ascii'), max_num_fields=2, strict_parsing=True)
            action, = form.get('action', [])
            code, = form.get('code', [''])
            if action not in ('request', 'confirm'):
                return respond(handler, 'unavailable')
        except (ValueError, UnicodeError):
            return respond(handler, 'unavailable')
    try:
        with closing(connect(DIRECTORY)) as db, db:
            if action != 'view':
                db.execute('BEGIN IMMEDIATE')
            if not db.execute('SELECT 1 FROM sqlite_master WHERE name=?', ('payslip_whatsapp_audit',)).fetchone():
                state = 'unavailable'
            else:
                state = apply_action(db, token, action, code, request_ip(handler),
                                     lambda payload: store_for(handler)._seal(payload), int(time.time()))
    except (OSError, RuntimeError, sqlite3.Error):
        state = 'error'
    return respond(handler, state)

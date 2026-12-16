"""Send the SharePoint-confirmed weekly receipt through WhatsApp or Outlook."""
from base64 import b64encode
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import tempfile
import time
import unicodedata
from urllib.parse import parse_qs, urlsplit

import requests

from clients import HTTP_TIMEOUT
from local_app import log
from signature_evidence import EvidenceConflict
from signature_public import store_for
from payslip_whatsapp_receipt import dispatch_status, email_delivery, ensure_schema, queue_audit, track_message

GATEWAY_DIRECTORY = Path('/var/lib/energetica-whatsapp/whatsmeow')
EMAIL_FLOW_FILE = Path('/etc/energetica-whatsapp/payslip-email-flow.json')
OPERATIONS = {'payslip-whatsapp-contact', 'payslip-whatsapp-send', 'payslip-whatsapp-status',
              'payslip-email-contact', 'payslip-email-send'}
UNREGISTERED = 'O WhatsApp não reconheceu o telefone cadastrado. Confira o cadastro do fornecedor.'
EMAIL_UNCONFIRMED = 'O Outlook ainda não confirmou o envio do recibo por e-mail.'
EMAIL_PDF_LIMIT = 10 * 1024 * 1024
PHONE_FIELDS = ('TELEFONECONTATO', 'TELEFONE')
EMAIL_FIELDS = ('EMAIL',)


def phone_number(value):
    value = unicodedata.normalize('NFKC', str(value or '')).strip()
    if not re.fullmatch(r'\+?[0-9 ().-]+', value):
        return None, ''
    number = re.sub(r'[^0-9]', '', value)
    if not value.startswith('+') and len(number) in (10, 11):
        number = '55' + number
    if number.startswith('55'):
        if not re.fullmatch(r'55[1-9][1-9](?:9[0-9]{8}|[2-9][0-9]{7})', number):
            return None, ''
        return number, f'+55 ({number[2:4]}) {number[4:-4]}-{number[-4:]}'
    if value.startswith('+') and re.fullmatch(r'[1-9][0-9]{7,14}', number):
        return number, f'+{number}'
    return None, ''


def whatsapp_destination(directory, phone):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(10)
        connection.connect(str(directory / 'payslip-lookup.sock'))
        connection.sendall(phone.encode('ascii') + b'\n')
        with connection.makefile('rb') as response:
            answer = response.readline(128)
    if answer == b'not_registered\n':
        return None
    if not re.fullmatch(rb'[1-9][0-9]{7,19}@(s\.whatsapp\.net|lid)\n', answer):
        raise OSError('WhatsApp lookup unavailable')
    return answer.strip().decode('ascii')


class WhatsAppLookupUnavailable(Exception):
    pass


def resolve_whatsapp(phone):
    try:
        return whatsapp_destination(GATEWAY_DIRECTORY, phone) if phone else None
    except OSError as error:
        raise WhatsAppLookupUnavailable from error


def signed_document(sharepoint, payslip_id, confirmation):
    fields = sharepoint.get_item_fields(payslip_id, ('CHAVE', 'IDFORNECEDOR', 'HOLERITE_REVISAO'), 'HOLERITE')
    supplier_id = int(fields['IDFORNECEDOR'] or 0)
    key = str(fields['CHAVE'] or '')
    if (supplier_id <= 0 or fields['IDFORNECEDOR'] != supplier_id
            or not re.fullmatch(rf'(?:manual-)?[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}-{supplier_id}', key)):
        raise EvidenceConflict('O vínculo do holerite com o cadastro do fornecedor não foi confirmado.')
    file_name = f'Holerite-{key}-digital-assinado-{confirmation["finalSha256"]}.pdf'
    revision = json.loads(fields['HOLERITE_REVISAO'] or 'null')
    draft = revision.get('digitalDocument') if isinstance(revision, dict) else None
    if not isinstance(draft, dict) or draft.get('signed') != file_name:
        raise EvidenceConflict('A via assinada não está publicada no holerite selecionado.')
    return file_name, supplier_id


def registered_contact(supplier, email=False):
    if email:
        return str(supplier['EMAIL'] or '').strip()
    return str(supplier['TELEFONECONTATO'] or '').strip() or str(supplier['TELEFONE'] or '').strip()


def email_address(value):
    address = str(value or '').strip()
    if not address:
        return None, 'O fornecedor não tem e-mail cadastrado.'
    local, _, domain = address.rpartition('@')
    if (len(address) > 254 or not 0 < len(local) <= 64
            or not re.fullmatch(r"[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*", local)
            or not re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', domain.lower())):
        return None, 'Confira o e-mail cadastrado do fornecedor.'
    return f'{local}@{domain.lower()}', ''


def manual_recipient(sharepoint, supplier_id, value, save_contact, previous_contact, *, email=False):
    fields = EMAIL_FIELDS if email else PHONE_FIELDS
    kind = 'e-mail' if email else 'telefone'
    if email:
        address, _ = email_address(value)
        destination = address
    else:
        address, display = phone_number(value)
        destination = resolve_whatsapp(address)
    if not address:
        raise EvidenceConflict(f'Informe um {kind} válido para enviar o recibo.')
    if not destination:
        raise EvidenceConflict('O WhatsApp não reconheceu o telefone informado. Confira o número.')

    for attempt in range(3):
        if save_contact:
            supplier, etag = sharepoint.get_item_fields_with_etag(supplier_id, fields, 'FORNECEDORES')
        else:
            supplier = sharepoint.get_item_fields(supplier_id, fields, 'FORNECEDORES')
        current = registered_contact(supplier, email)
        registered, _ = email_address(current) if email else phone_number(current)
        if registered == address:
            return address, destination
        if previous_contact is not None:
            if current != previous_contact:
                raise EvidenceConflict(f'O cadastro mudou. Confira o {kind} atual antes de enviar.')
        elif registered and (email or resolve_whatsapp(registered)):
            raise EvidenceConflict(f'O cadastro já tem um {kind} disponível. Confira o contato atual antes de enviar.')
        if not save_contact:
            return address, destination
        # Use the canonical supplier field and retain the legacy TELEFONE value.
        stored = address if email or address.startswith('55') else display
        try:
            sharepoint.update_item_with_etag(supplier_id, {fields[0]: stored}, etag, 'FORNECEDORES')
            return address, destination
        except requests.HTTPError as error:
            if error.response is None or error.response.status_code != 412:
                raise
            if attempt == 2:
                raise EvidenceConflict(f'O cadastro mudou durante a atualização do {kind}. Confira o contato e tente novamente.') from error


def email_flow_config():
    config = json.loads(EMAIL_FLOW_FILE.read_text(encoding='utf-8'))
    url, key = config['url'], config['key']
    parts = urlsplit(url)
    if (parts.scheme != 'https' or not parts.hostname or parts.username or parts.password
            or parts.port not in (None, 443) or not parts.hostname.endswith(('.api.powerplatform.com', '.logic.azure.com'))
            or not parts.path.endswith('/triggers/manual/paths/invoke') or parts.fragment
            or not parse_qs(parts.query).get('sig') or not re.fullmatch(r'[a-f0-9]{64}', key)):
        raise RuntimeError('Invalid payslip email flow configuration')
    return url, key


def send_email(directory, payslip_id, digest, address, pdf, record_id, *, manual=False):
    if len(pdf) > EMAIL_PDF_LIMIT:
        raise EvidenceConflict('O PDF ultrapassa o limite de 10 MB para envio por e-mail.')
    url, key = email_flow_config()
    completion = f'payslip-{payslip_id}-{digest}'
    recipient_hash = sha256(address.encode('ascii')).hexdigest()
    with closing(sqlite3.connect((directory / 'gateway.db').as_uri() + '?mode=rw', uri=True, timeout=10)) as db:
        with db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('CREATE TABLE IF NOT EXISTS payslip_email_dispatch '
                       '(completion_id TEXT PRIMARY KEY, status TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS payslip_email_recipients '
                       '(completion_id TEXT PRIMARY KEY, recipient_hash TEXT NOT NULL)')
            db.execute('''CREATE TABLE IF NOT EXISTS payslip_email_delivery (
                completion_id TEXT PRIMARY KEY, record_id TEXT NOT NULL,
                recipient TEXT NOT NULL, sent_at INTEGER NOT NULL
            )''')
            existing = db.execute('SELECT status, recipient_hash FROM payslip_email_dispatch '
                                  'LEFT JOIN payslip_email_recipients USING (completion_id) WHERE completion_id=?',
                                  (completion,)).fetchone()
            if existing:
                if (existing[1] or manual) and existing[1] != recipient_hash:
                    raise EvidenceConflict('Já existe uma tentativa de envio deste recibo por e-mail com outro destinatário ou sem destinatário verificável.')
                return existing[0]
            db.execute('INSERT INTO payslip_email_dispatch VALUES (?, ?)', (completion, 'unknown'))
            db.execute('INSERT OR REPLACE INTO payslip_email_recipients VALUES (?, ?)', (completion, recipient_hash))
        # Commit before contacting Outlook. After a timeout the connector could
        # still accept the message, so a repeated request must not send again.
        try:
            with requests.post(url, headers={'X-Energetico-Payslip-Key': key}, json={
                'operation': 'send', 'to': address, 'fileName': f'Holerite-{payslip_id}-assinado.pdf',
                'content': b64encode(pdf).decode('ascii'),
            }, timeout=(5, 35), allow_redirects=False) as reply:
                result = reply.json()
                if reply.status_code == 200 and result == {'service': 'holerite-email-v1', 'status': 'sent'}:
                    with db:
                        db.execute('UPDATE payslip_email_dispatch SET status=? WHERE completion_id=?',
                                   ('sent', completion))
                        db.execute('INSERT INTO payslip_email_delivery VALUES (?, ?, ?, ?)',
                                   (completion, record_id, address, int(time.time())))
                    return 'sent'
                if reply.status_code == 400 and result == {'service': 'holerite-email-v1', 'status': 'ready'}:
                    with db:
                        db.execute('DELETE FROM payslip_email_dispatch WHERE completion_id=?', (completion,))
                        db.execute('DELETE FROM payslip_email_recipients WHERE completion_id=?', (completion,))
                    raise EvidenceConflict('O Outlook recusou o PDF do recibo.')
        except (requests.RequestException, ValueError) as error:
            log('payslip_email_failed', error=type(error).__name__)
        return 'unknown'


def read_signed_attachment(sharepoint, payslip_id, file_name, expected_hash):
    endpoint = sharepoint._list_endpoint('HOLERITE')
    url = f"{sharepoint.site_url}/_api/{endpoint}/items({payslip_id})/AttachmentFiles/getByFileName('{file_name}')/$value"
    for refresh in (False, True):
        headers = {'Authorization': f'Bearer {sharepoint._token(refresh=refresh)}', 'Accept': 'application/pdf'}
        with sharepoint.session.get(url, headers=headers, timeout=HTTP_TIMEOUT, stream=True) as response:
            if response.status_code == 401 and not refresh:
                continue
            if response.status_code == 404:
                raise EvidenceConflict('A via assinada não está mais anexada ao holerite.')
            response.raise_for_status()
            data = response.raw.read(50 * 1024 * 1024 + 1, decode_content=True)
        if len(data) > 50 * 1024 * 1024 or sha256(data).hexdigest() != expected_hash:
            raise EvidenceConflict('O PDF anexado não corresponde à via assinada confirmada.')
        return data


def enqueue(directory, payslip_id, digest, phone, destination, pdf, record_id, operator_id, *, manual=False):
    completion = f'payslip-{payslip_id}-{digest}'
    # The dispatch receipt and the gateway message commit together. The gateway
    # may consume and delete the outbox item before the app receives its response.
    with closing(sqlite3.connect((directory / 'gateway.db').as_uri() + '?mode=rw', uri=True, timeout=10)) as db, db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS payslip_whatsapp_dispatch '
                   '(completion_id TEXT PRIMARY KEY, outbox_id INTEGER NOT NULL)')
        dispatch = db.execute('SELECT outbox_id FROM payslip_whatsapp_dispatch WHERE completion_id=?',
                              (completion,)).fetchone()
        if dispatch:
            ensure_schema(db)
            audited = db.execute('SELECT phone FROM payslip_whatsapp_audit WHERE completion_id=?', (completion,)).fetchone()
            if (audited and audited[0] != phone) or (manual and not audited):
                raise EvidenceConflict('Já existe uma tentativa de envio deste recibo pelo WhatsApp para outro telefone ou sem telefone verificável.')
            if db.execute('SELECT 1 FROM gateway_completion_messages WHERE completion_id=? AND message_id<>?',
                          (completion, '')).fetchone():
                return 'sent'
            if db.execute('SELECT 1 FROM gateway_outbox WHERE id=?', dispatch).fetchone():
                return 'queued'
            raise EvidenceConflict('O primeiro envio não foi confirmado pelo WhatsApp.')
        outbound = directory / 'payslip-outbound'
        outbound.mkdir(mode=0o700, exist_ok=True)
        path = None
        try:
            with tempfile.NamedTemporaryFile(dir=outbound, suffix='.pdf', delete=False) as attachment:
                path = Path(attachment.name)
                attachment.write(pdf)
                attachment.flush()
                os.fsync(attachment.fileno())
            message = {
                'type': 'document', 'conversation_id': destination, 'path': str(path),
                'fileName': f'Holerite-{payslip_id}-assinado.pdf', 'mimeType': 'application/pdf',
                'completionId': completion, 'trackCompletionSuccess': True,
            }
            now = int(time.time())
            queue_audit(db, completion, phone, record_id, operator_id, now, destination=destination)
            message['payslipMessageId'] = track_message(db, completion)
            outbox = db.execute('INSERT INTO gateway_outbox(message, created_at) VALUES (?, ?)',
                                (json.dumps(message).encode('utf-8'), now))
            db.execute('INSERT INTO payslip_whatsapp_dispatch VALUES (?, ?)', (completion, outbox.lastrowid))
            db.commit()
        except Exception:
            if path:
                path.unlink(missing_ok=True)
            raise
    return 'queued'


def process_payslip_whatsapp(handler, origin_allowed, operation):
    origin = handler.headers.get('Origin', '')
    if not origin_allowed(origin, handler.portal_origins):
        return handler._send_json(403, {'error': 'Origem não autorizada'})

    def respond(status, body):
        return handler._send_json(status, body, cors_origin=origin)

    try:
        identity = handler._portal_identity()
        if identity.get('portalApp'):
            raise PermissionError
        handler.bridge.portal_authorize(identity, allowed_emails=handler.portal_authenticator.allowed_emails)
        length = int(handler.headers.get('Content-Length', '0'))
        if not 0 < length <= 2048 or handler.headers.get('Transfer-Encoding'):
            raise ValueError
        if handler.headers.get_content_type() != 'application/json':
            raise ValueError
        request = json.loads(handler.rfile.read(length))
        sending = operation == 'payslip-whatsapp-send'
        tracking = operation == 'payslip-whatsapp-status'
        email_sending = operation == 'payslip-email-send'
        email_contact = operation == 'payslip-email-contact'
        keys = {'payslipId', 'sha256'} if tracking else {'payslipId', 'recordId'}
        if sending:
            keys.add('phone')
        if email_sending:
            keys.add('email')
        if not isinstance(request, dict):
            raise ValueError
        save_contact = None
        previous_contact = None
        if (sending or email_sending) and 'saveContact' in request:
            save_contact = request.pop('saveContact')
            if not isinstance(save_contact, bool):
                raise ValueError
            if 'previousContact' in request:
                previous_contact = request.pop('previousContact')
                if not isinstance(previous_contact, str):
                    raise ValueError
        if set(request) != keys or not all(isinstance(value, str) for value in request.values()):
            raise ValueError
        if tracking:
            payslip_id, digest = request['payslipId'], request['sha256']
            if not re.fullmatch(r'[1-9][0-9]{0,9}', payslip_id) or not re.fullmatch(r'[a-f0-9]{64}', digest):
                raise ValueError
            completion = f'payslip-{payslip_id}-{digest}'
            result = dispatch_status(GATEWAY_DIRECTORY, completion, identity['oid'])
            phone = result.pop('phone', None)
            if phone:
                _, result['displayPhone'] = phone_number('+' + phone)
            delivery = email_delivery(GATEWAY_DIRECTORY, completion)
            if delivery:
                record_id, address, sent_at = delivery
                try:
                    _, metadata = store_for(handler)._load(record_id, identity['oid'])
                except (FileNotFoundError, PermissionError):
                    pass
                else:
                    if metadata.get('documentReference') == f'weekly-payslip:{payslip_id}':
                        result['emailDelivery'] = {'recipient': address, 'sentAt': sent_at}
            return respond(200, result)
        payslip_id, record_id = request['payslipId'], request['recordId']
        if not re.fullmatch(r'[1-9][0-9]{0,9}', payslip_id) or not re.fullmatch(r'[0-9a-f]{32}', record_id):
            raise ValueError
        store = store_for(handler)
        path, metadata = store._load(record_id, identity.get('oid', ''))
        if metadata.get('documentReference') != f'weekly-payslip:{payslip_id}':
            raise EvidenceConflict('A assinatura não pertence ao holerite selecionado.')
        confirmed = store._confirmation(path, metadata)
        digest = confirmed['finalSha256']
        sharepoint = handler.bridge.engine.sharepoint
        file_name, supplier_id = signed_document(sharepoint, payslip_id, confirmed)
        manual = {'manual': True} if save_contact is not None else {}
        if email_contact or email_sending:
            if not manual:
                current = registered_contact(sharepoint.get_item_fields(supplier_id, EMAIL_FIELDS, 'FORNECEDORES'), email=True)
                address, reason = email_address(current)
                if email_contact:
                    return respond(200, {'email': address, 'reason': reason, 'registeredContact': current})
                if not address or address != request['email']:
                    raise EvidenceConflict(reason or 'Confirme o e-mail atual do fornecedor para enviar.')
            pdf = read_signed_attachment(sharepoint, payslip_id, file_name, digest)
            if manual:
                if len(pdf) > EMAIL_PDF_LIMIT:
                    raise EvidenceConflict('O PDF ultrapassa o limite de 10 MB para envio por e-mail.')
                address, _ = manual_recipient(sharepoint, supplier_id, request['email'], save_contact, previous_contact, email=True)
            status = send_email(GATEWAY_DIRECTORY, payslip_id, digest, address, pdf, record_id, **manual)
            return respond(200, {'status': status, **({'reason': EMAIL_UNCONFIRMED} if status == 'unknown' else {})})
        if manual:
            pdf = read_signed_attachment(sharepoint, payslip_id, file_name, digest)
            phone, destination = manual_recipient(sharepoint, supplier_id, request['phone'], save_contact, previous_contact)
        else:
            current = registered_contact(sharepoint.get_item_fields(supplier_id, PHONE_FIELDS, 'FORNECEDORES'))
            phone, display = phone_number(current)
            if sending and (not phone or phone != request['phone']):
                raise EvidenceConflict('Confirme o telefone atual do fornecedor para enviar.')
            destination = resolve_whatsapp(phone)
            if not sending:
                return respond(200, {'phone': phone if destination else None, 'displayPhone': display, 'registeredContact': current,
                                     **({'reason': UNREGISTERED} if phone and not destination else {})})
            if not destination:
                raise EvidenceConflict(UNREGISTERED)
            pdf = read_signed_attachment(sharepoint, payslip_id, file_name, digest)
        return respond(200, {'status': enqueue(GATEWAY_DIRECTORY, payslip_id, digest, phone, destination, pdf,
                                               record_id, identity['oid'], **manual)})
    except PermissionError:
        return respond(401, {'error': 'Conta não autorizada'})
    except FileNotFoundError:
        return respond(404, {'error': 'Registro de assinatura não encontrado.'})
    except EvidenceConflict as error:
        return respond(409, {'error': str(error)})
    except WhatsAppLookupUnavailable:
        return respond(503, {'error': 'Não foi possível validar o telefone no WhatsApp. Tente novamente.'})
    except (ValueError, TypeError):
        return respond(422, {'error': 'Dados do recibo inválidos.'})
    except Exception as error:
        log('payslip_whatsapp_failed', error=type(error).__name__)
        return respond(503, {'error': 'O serviço de envio do recibo está indisponível.'})

"""Archive each accepted WhatsApp payslip answer with signed evidence in SharePoint."""
from __future__ import annotations

import base64
from contextlib import closing
from datetime import datetime
from hashlib import sha256
from io import BytesIO
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
import tempfile
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer


ROOT = Path('/var/lib/energetica-whatsapp')
QUESTION = 'Você confirma a autenticidade da sua assinatura e declara ter compreendido as informações do documento acima?'
REPEATED_QUESTION = 'Você confirma a autenticidade da sua assinatura e declara ter compreendido as informações deste documento?'
NOTICE = 'A primeira resposta desta pergunta fica registrada definitivamente.'
LOG = logging.getLogger(__name__)


def sha(content):
    return sha256(content).hexdigest()


def encoded(content):
    return base64.b64encode(content).decode('ascii') if content is not None else None


def candidates(database):
    with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=10)) as db:
        db.row_factory = sqlite3.Row
        rows = db.execute('''SELECT q.message_id AS question_id, q.document_id, q.chat_id,
            q.file_name, q.kind, q.payload AS question_payload, q.sent_at, q.answer,
            q.vote_id, q.voted_at, r.sender_id, r.payload AS response_payload,
            r.responded_at, a.record_id, a.operator_id, a.phone, a.destination,
            m.completion_id
            FROM payslip_authenticity_messages q
            JOIN payslip_whatsapp_message_ids m ON m.message_id=q.document_id
            JOIN payslip_whatsapp_audit a ON a.completion_id=m.completion_id
            LEFT JOIN payslip_authenticity_response_events r ON r.question_id=q.message_id
                AND r.response_id=q.vote_id AND r.accepted=1
            WHERE q.kind IN ('initial','question') AND q.answer IN ('Sim','Não')
                AND q.sent_at>0 AND q.voted_at>0 AND q.vote_id<>''
            ORDER BY q.voted_at, q.message_id''').fetchall()
        result = []
        for row in rows:
            decision = 'confirmed' if row['answer'] == 'Sim' else 'refused'
            digest = sha256(f'payslip-authenticity:{row["question_id"]}:{decision}'.encode()).digest()
            acknowledgment_id = '3EB0' + digest[:9].hex().upper()
            acknowledgment = db.execute('''SELECT message_id, sent_at, payload
                FROM payslip_authenticity_messages WHERE message_id=? AND document_id=? AND kind=?''',
                (acknowledgment_id, row['document_id'], decision)).fetchone()
            result.append({**dict(row), 'acknowledgment': dict(acknowledgment) if acknowledgment else None})
        return result


def claims_for(row, store, sharepoint):
    from payslip_whatsapp import read_signed_attachment

    match = re.fullmatch(r'payslip-([1-9][0-9]{0,9})-([0-9a-f]{64})', row['completion_id'])
    if not match or not re.fullmatch(r'[0-9A-Za-z]{1,100}', row['question_id']):
        raise ValueError('Referência do envio inválida')
    record_id, digest = match.groups()
    if row['file_name'] != f'Holerite-{record_id}-assinado.pdf':
        raise ValueError('Nome do documento enviado divergente')
    if row['destination'] and row['chat_id'] != row['destination']:
        raise ValueError('Destino da pergunta divergente')
    if row['responded_at'] is not None and row['responded_at'] != row['voted_at']:
        raise ValueError('Horário da resposta original divergente')
    path, metadata = store._load(row['record_id'], row['operator_id'])
    confirmation = store._confirmation(path, metadata)
    if metadata.get('documentReference') != f'weekly-payslip:{record_id}' or confirmation['finalSha256'] != digest:
        raise ValueError('Vínculo com a assinatura original divergente')
    fields = sharepoint.get_item_fields(record_id, ('CHAVE', 'IDFORNECEDOR', 'HOLERITE_REVISAO'), 'HOLERITE')
    supplier_id = int(fields['IDFORNECEDOR'] or 0)
    key = str(fields['CHAVE'] or '')
    if supplier_id <= 0 or not re.fullmatch(rf'(?:manual-)?[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}-{supplier_id}', key):
        raise ValueError('Vínculo do item do holerite inválido')
    file_name = f'Holerite-{key}-digital-assinado-{digest}.pdf'
    revision = json.loads(fields['HOLERITE_REVISAO'] or 'null')
    draft = revision.get('digitalDocument') if isinstance(revision, dict) else None
    current_copy = isinstance(draft, dict) and draft.get('signed') == file_name
    if current_copy:
        read_signed_attachment(sharepoint, record_id, file_name, digest)
    # _confirmation independently checked the immutable original PDF snapshot.
    # A later signature on the same item must not prevent archiving an earlier response.
    acknowledgment = row.get('acknowledgment')
    return {
        'version': 1, 'type': 'energetica-whatsapp-payslip-authenticity',
        'payslipId': record_id, 'signatureRecordId': row['record_id'],
        'signerName': str(metadata.get('signerName') or ''), 'recipientPhone': '+' + row['phone'],
        'chatId': row['chat_id'], 'originalFileName': confirmation['fileName'], 'sentFileName': row['file_name'],
        'currentSharePointCopy': current_copy, 'sharePointFileName': file_name if current_copy else None,
        'payslipSha256': digest, 'documentMessageId': row['document_id'],
        'question': {'id': row['question_id'], 'text': (QUESTION if row['kind'] == 'initial' else REPEATED_QUESTION),
                     'notice': NOTICE, 'sentAt': row['sent_at'], 'payloadBase64': encoded(row['question_payload'])},
        'response': {'id': row['vote_id'], 'text': row['answer'], 'at': row['voted_at'],
                     'senderId': row['sender_id'], 'payloadBase64': encoded(row['response_payload']),
                     'originalPayloadAvailable': row['response_payload'] is not None},
        'acknowledgment': {'id': acknowledgment['message_id'], 'sentAt': acknowledgment['sent_at'],
                           'payloadBase64': encoded(acknowledgment['payload'])} if acknowledgment else None,
    }


def local_time(timestamp):
    return datetime.fromtimestamp(timestamp, ZoneInfo('America/Sao_Paulo')).strftime('%d/%m/%Y às %H:%M:%S (Brasília)')


def render_pdf(claims, seal):
    buffer = BytesIO()
    document = SimpleDocTemplate(buffer, pagesize=A4, leftMargin=42, rightMargin=42,
                                 topMargin=38, bottomMargin=38, title='Comprovante de autenticação do holerite',
                                 author='Energética', invariant=1)
    navy, green, gray = colors.HexColor('#183955'), colors.HexColor('#08775b'), colors.HexColor('#526477')
    title = ParagraphStyle('Title', fontName='Helvetica-Bold', fontSize=20, leading=24, textColor=navy, spaceAfter=14)
    section = ParagraphStyle('Section', fontName='Helvetica-Bold', fontSize=11, leading=15, textColor=navy, spaceBefore=12, spaceAfter=5)
    body = ParagraphStyle('Body', fontName='Helvetica', fontSize=10, leading=15, textColor=colors.HexColor('#213547'), spaceAfter=5, alignment=TA_LEFT)
    tiny = ParagraphStyle('Tiny', parent=body, fontSize=8, leading=11, textColor=gray, splitLongWords=1)
    answer_style = ParagraphStyle('Answer', parent=body, fontName='Helvetica-Bold', fontSize=14, leading=19,
                                  textColor=green if claims['response']['text'] == 'Sim' else colors.HexColor('#a02932'))
    story = []
    def add(value, style=body):
        story.append(Paragraph(escape(str(value)), style))
    add('ENERGÉTICA', section)
    add('Comprovante de autenticação do holerite', title)
    add('Registro de confirmação recebido pelo WhatsApp da Energética.', body)
    add(f'Holerite nº {claims["payslipId"]}  |  {claims["signerName"]}')
    add(f'Destinatário: {claims["recipientPhone"]}')
    add(f'Documento enviado: {claims["sentFileName"]}')
    if claims.get('currentSharePointCopy') is False:
        add('Via histórica: o PDF originalmente enviado foi conferido no arquivo de assinatura do servidor. O item do SharePoint contém outra revisão.', tiny)
    add('Pergunta enviada', section)
    add(local_time(claims['question']['sentAt']), tiny)
    add(claims['question']['text'])
    add(claims['question']['notice'], tiny)
    add('Resposta registrada', section)
    add(claims['response']['text'], answer_style)
    add(local_time(claims['response']['at']))
    acknowledgment = claims.get('acknowledgment')
    if acknowledgment and acknowledgment['sentAt']:
        message = 'Assinatura confirmada pelo usuário' if claims['response']['text'] == 'Sim' else 'Autenticação Reprovada'
        add(f'Retorno enviado pela Energética: {message} · {local_time(acknowledgment["sentAt"])}', tiny)
    if not claims['response']['originalPayloadAvailable']:
        add('Registro histórico: os dados originais da resposta não estão disponíveis; o identificador, a decisão e o horário foram preservados no banco de dados.', tiny)
    add('Identificadores e integridade', section)
    add(f'Mensagem do documento: {claims["documentMessageId"]}', tiny)
    add(f'Mensagem da pergunta: {claims["question"]["id"]}', tiny)
    add(f'Mensagem da resposta: {claims["response"]["id"]}', tiny)
    add(f'SHA-256 do holerite assinado: {claims["payslipSha256"]}', tiny)
    add('Selo criptográfico Ed25519 da Energética', section)
    add(f'Identificador da chave: {seal["keyId"]}', tiny)
    add(f'Assinatura do registro: {seal["signature"]}', tiny)
    story.append(Spacer(1, 5))
    add('O arquivo JSON anexo preserva a evidência original disponível e sela também o SHA-256 deste comprovante PDF. A validação usa a chave pública da Energética e o conteúdo exato dos arquivos.', tiny)
    add('Gerado a partir dos registros do servidor. Horário da mensagem recebido pelo serviço; selo da aplicação.', tiny)
    document.build(story)
    return buffer.getvalue()


def prepare_proof(claims, store):
    record_seal = store._seal(claims)
    pdf = render_pdf(claims, record_seal)
    signed = store._signed({'evidence': claims, 'evidenceSeal': record_seal, 'proofPdfSha256': sha(pdf)})
    return pdf, json.dumps(signed, ensure_ascii=False, sort_keys=True, indent=2).encode('utf-8')


def validate_proof(pdf, json_bytes, store, question_id):
    sealed = json.loads(json_bytes)
    store._check_seal(sealed)
    claims = sealed['evidence']
    store._check_seal({**claims, 'seal': sealed['evidenceSeal']})
    if claims['question']['id'] != question_id or sha(pdf) != sealed['proofPdfSha256']:
        raise ValueError('Comprovante local divergente')
    return claims


def archive(row, state_root, store, sharepoint):
    question_id = row['question_id']
    if not re.fullmatch(r'[0-9A-Za-z]{1,100}', question_id):
        raise ValueError('Identificador de pergunta inválido')
    directory = state_root / question_id
    if (directory / 'complete').is_file():
        return False
    if not directory.exists():
        claims = claims_for(row, store, sharepoint)
        pdf, sealed = prepare_proof(claims, store)
        with tempfile.TemporaryDirectory(dir=state_root) as temporary:
            staged = Path(temporary) / 'proof'
            staged.mkdir(mode=0o700)
            for name, content in [('proof.pdf', pdf), ('proof.json', sealed)]:
                with (staged / name).open('wb') as file:
                    file.write(content)
                    file.flush()
                    os.fsync(file.fileno())
            staged.rename(directory)
    pdf, sealed = (directory / 'proof.pdf').read_bytes(), (directory / 'proof.json').read_bytes()
    claims = validate_proof(pdf, sealed, store, question_id)
    record_id = claims['payslipId']
    if row['completion_id'] != f'payslip-{record_id}-{claims["payslipSha256"]}' or row['vote_id'] != claims['response']['id']:
        raise ValueError('Vínculo do comprovante alterado')
    prefix = f'Holerite-{record_id}-WhatsApp-{question_id}'
    expected = {prefix + '.pdf': pdf, prefix + '.json': sealed}
    # Existing attachments are never overwritten, and each write is checked by content.
    for name, content in expected.items():
        sharepoint.ensure_attachment(record_id, name, content, 'application/pdf' if name.endswith('.pdf') else 'application/json', 'HOLERITE')
    actual = {file['filename']: file['content'] for file in sharepoint.get_item_attachments(record_id, 'HOLERITE')}
    if any(actual.get(name) != content for name, content in expected.items()):
        raise ValueError('Conteúdo dos anexos no SharePoint divergente')
    (directory / 'complete').touch(mode=0o600)
    return True


def main():
    from clients import SharePointClient
    from signature_audit import AuditedSignatureEvidenceStore

    logging.basicConfig(level=logging.INFO, format='%(levelname)s %(message)s')
    state_root = ROOT / 'payslip-authenticity-proofs'
    state_root.mkdir(mode=0o700, exist_ok=True)
    store = AuditedSignatureEvidenceStore(data_root=ROOT)
    sharepoint = SharePointClient(os.environ['SHAREPOINT_HOST'], os.environ['SHAREPOINT_SITE_PATH'],
        os.environ['ENTRA_TENANT_ID'], os.environ['ENTRA_CLIENT_ID'],
        Path(os.environ['ENTRA_PRIVATE_KEY_FILE']).read_text(), Path(os.environ['ENTRA_CERTIFICATE_FILE']).read_text(), 'HOLERITE')
    failures = 0
    for row in candidates(ROOT / 'whatsmeow' / 'gateway.db'):
        try:
            if archive(row, state_root, store, sharepoint):
                LOG.info('Comprovante de autenticação arquivado: %s', row['question_id'])
        except Exception as error:
            failures += 1
            LOG.error('Comprovante pendente: %s (%s)', row['question_id'], type(error).__name__)
    if failures:
        raise SystemExit(1)


if __name__ == '__main__':
    main()

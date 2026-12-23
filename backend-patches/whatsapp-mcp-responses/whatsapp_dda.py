"""Read-only DDA date lookup and attachment delivery for the private WhatsApp."""
from __future__ import annotations

import calendar
import hashlib
import importlib.util
import json
import logging
import mimetypes
import os
import re
import tempfile
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

from whatsapp_catalog_recommendations import normalize


TZ = ZoneInfo('America/Sao_Paulo')
REMINDER_MODULE = Path('/opt/energetica-whatsapp/dda-due-reminders/dda_due_reminders.py')
OUTBOUND_ROOT = Path('/var/lib/energetica-whatsapp/outbound-documents/whatsapp-dda')


def money(value):
    return 'R$ ' + format(Decimal(str(value)), ',.2f').translate(str.maketrans(',.', '.,'))


def date_window(question, today):
    query = normalize(question)
    dates = []
    for match in re.finditer(r'(?<!\d)(\d{1,2})/(\d{1,2})(?:/(\d{4}|\d{2}))?(?!\d)', question):
        day, month, year = match.groups()
        try:
            number = int(year or today.year)
            if number < 100:
                number += 2000
            dates.append(date(number, int(month), int(day)))
        except ValueError:
            return None
    if dates:
        return min(dates), max(dates)
    if 'depois de amanha' in query:
        return today + timedelta(days=2), today + timedelta(days=2)
    if 'amanha' in query:
        return today + timedelta(days=1), today + timedelta(days=1)
    if 'anteontem' in query:
        return today - timedelta(days=2), today - timedelta(days=2)
    if 'ontem' in query:
        return today - timedelta(days=1), today - timedelta(days=1)
    if 'hoje' in query:
        return today, today
    week = today - timedelta(days=today.weekday())
    if re.search(r'proxima semana|semana que vem', query):
        return week + timedelta(days=7), week + timedelta(days=13)
    if re.search(r'essa semana|esta semana|nessa semana|nesta semana|desta semana|da semana|semana atual', query):
        return week, week + timedelta(days=6)
    if re.search(r'semana passada|semana anterior', query):
        return week - timedelta(days=7), week - timedelta(days=1)
    if re.search(r'esse mes|este mes|neste mes|nesse mes|do mes|mes atual', query):
        return today.replace(day=1), today.replace(day=calendar.monthrange(today.year, today.month)[1])
    if re.search(r'mes passado|mes anterior', query):
        last = today.replace(day=1) - timedelta(days=1)
        return last.replace(day=1), last
    if re.search(r'proximo mes|mes que vem', query):
        first = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
        return first, first.replace(day=calendar.monthrange(first.year, first.month)[1])
    span = re.search(r'proximos? (\d{1,3}) dias', query)
    if span and int(span.group(1)) > 0:
        return today, today + timedelta(days=int(span.group(1)) - 1)
    if re.search(r'\bvencidos?\b|\batrasados?\b', query):
        return None, today - timedelta(days=1)
    if re.search(r'\b(todos|todas)\b.*\b(pendentes|aberto|agendados)\b', query):
        return None, None
    return today, today + timedelta(days=6)


def direct_dda_plan(question, history=(), today=None):
    query = normalize(question)
    today = today or datetime.now(TZ).date()
    if re.match(r'^(?:por favor |quero que )?(?:pague|agende|estorne|cancele|exclua|crie|cadastre)\b', query) or re.search(
            r'\b(baixe o pagamento|baixe o dda|dar baixa|quero pagar|quero agendar)\b', query):
        return None
    explicit = bool(re.search(r'\bddas?\b', query))
    documents = bool(re.search(r'\b(anexos?|arquivos?|pdfs?|documentos?)\b', query) or
                     re.search(r'\b(envie|manda|mande|enviar|mostre|passe|baixe|baixar)\b.*\bboletos?\b', query))
    retry = bool(re.search(r'^(?:tente novamente|repita|tente de novo)$', query))
    if not explicit and (documents or retry):
        previous = next((item['content'] for item in reversed(history)
                         if item.get('role') == 'user' and isinstance(item.get('content'), str)), None)
        if previous and re.search(r'\bddas?\b', normalize(previous)):
            prior = direct_dda_plan(previous, today=today)
            if prior:
                return {**prior, 'include_documents': documents or prior['include_documents']}
    if not explicit:
        return None
    if re.search(r'\b(rotina|tarefa|timer|lembrete|aviso|automacao)\b', query) and re.search(
            r'\b(status|situacao|execucao|proxima|horario|frequencia|agendamento)\b', query):
        return None
    if not (documents or re.search(r'\b(vencem?|vence|vencimento|vencimentos|vencidos?|'
                                   r'pendentes?|agendados?|boletos?|pagar|valor|total|quais|liste|consulte|'
                                   r'status|situacao|quantos|quantas|veja|verifique)\b', query)):
        return None
    explicit_id = re.search(r'\b(?:id|dda)\s*#?\s*(\d+)\b', question, re.I)
    window = date_window(question, today)
    if window is None:
        return {'kind': 'dda_lookup', 'text': 'Consultando DDAs.', 'invalid_dates': True}
    start, end = window
    supplier = re.search(r'\b(?:ddas?\s+(?:da|do|de)\s+|fornecedor\s+|boletos?\s+(?:da|do|de)\s+)'
                         r'([a-zÀ-ÿ][a-zÀ-ÿ0-9 .&-]*?)(?=\s+(?:que\s+venc|vencem?|vence|vencimento|'
                         r'essa semana|esta semana|hoje|amanh[aã]|valor|no valor|de R\$)|[?!,]|$)',
                         question, re.I)
    supplier_name = supplier.group(1).strip() if supplier else ''
    if re.search(r'\b(semana|mes|hoje|amanha|ontem|vencimento|agendados|pendentes|sicoob)\b', normalize(supplier_name)):
        supplier_name = ''
    if explicit_id and not re.search(r'\b(hoje|amanha|semana|mes|vencidos)\b', query) and '/' not in question:
        start, end = None, None
    return {'kind': 'dda_lookup', 'text': 'Consultando DDAs.',
            'date_start': start.isoformat() if start else None, 'date_end': end.isoformat() if end else None,
            'include_documents': documents, 'dda_id': int(explicit_id.group(1)) if explicit_id else None,
            'supplier': supplier_name or None,
            'only_scheduled': bool(re.search(r'\bddas? agendados?\b|\bja agendados?\b', query))}


@lru_cache(maxsize=1)
def reminders():
    spec = importlib.util.spec_from_file_location('whatsapp_dda_due_reminders', REMINDER_MODULE)
    if spec is None or spec.loader is None:
        raise RuntimeError('DDA source unavailable')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_source():
    module = reminders()
    client, list_id = module.source_client()
    config = json.loads(module.CONFIG.read_text(encoding='utf-8'))
    payer = str(config.get('payerId') or '')
    if not re.fullmatch(r'\d{14}', payer):
        raise ValueError('Invalid DDA payer')
    rows = module.fetch_rows(client._request, list_id)
    return client, rows, payer, module.select_due, module.validate_pdf


def select_rows(rows, payer, selector, plan):
    start = date.fromisoformat(plan['date_start']) if plan.get('date_start') else None
    end = date.fromisoformat(plan['date_end']) if plan.get('date_end') else None
    dates = set()
    for row in rows:
        if str(row.get('CNPJ_PAGADOR') or '') != payer:
            continue
        try:
            due = date.fromisoformat(str(row.get('VENCIMENTO') or '')[:10])
        except ValueError:
            continue
        if (start is None or due >= start) and (end is None or due <= end):
            dates.add(due)
    selected = [row for due in sorted(dates) for row in selector(rows, datetime.combine(due, time.min, TZ), payer)]
    if plan.get('dda_id') is not None:
        selected = [row for row in selected if row['id'] == plan['dda_id']]
    if plan.get('only_scheduled'):
        selected = [row for row in selected if row['status'] == 'Agendado']
    if plan.get('supplier'):
        selected = [row for row in selected if normalize(plan['supplier']) in normalize(row['supplier'])]
    return selected


def period_label(plan):
    start = date.fromisoformat(plan['date_start']) if plan.get('date_start') else None
    end = date.fromisoformat(plan['date_end']) if plan.get('date_end') else None
    if start and start == end:
        return f'em {start:%d/%m/%Y}'
    if start and end:
        return f'de {start:%d/%m/%Y} a {end:%d/%m/%Y}'
    if end:
        return f'até {end:%d/%m/%Y}'
    if start:
        return f'a partir de {start:%d/%m/%Y}'
    return 'em todas as datas'


def stage_attachment(attachment, row_id, directory, validate_pdf):
    name = Path(str(attachment.get('filename') or 'anexo').replace(chr(92), '/')).name[:200]
    if name in {'', '.', '..'}:
        raise ValueError('Invalid attachment name')
    data = attachment.get('content')
    if not isinstance(data, bytes) or not data or (attachment.get('size') is not None and attachment['size'] != len(data)):
        raise ValueError('Invalid attachment bytes')
    mime = attachment.get('mime_type') or mimetypes.guess_type(name)[0] or 'application/octet-stream'
    if name.lower().endswith('.pdf') or mime == 'application/pdf':
        validate_pdf(data)
        mime = 'application/pdf'
    digest = hashlib.sha256(data).hexdigest()
    suffix = Path(name).suffix.lower()
    if not re.fullmatch(r'\.[a-z0-9]{1,12}', suffix):
        suffix = ''
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    target = directory / f'dda-{row_id}-{digest}{suffix}'
    if target.is_symlink():
        raise ValueError('Unsafe DDA attachment path')
    if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest() != digest:
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(dir=directory, delete=False) as stream:
                temporary = Path(stream.name)
                os.chmod(temporary, 0o600)
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, target)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
    return {'type': 'document', 'path': str(target), 'fileName': name, 'mimeType': mime}


def lookup_messages(plan, event, *, source=read_source, root=OUTBOUND_ROOT):
    if plan.get('invalid_dates'):
        return [{'type': 'text', 'text': 'Qual período de vencimento você deseja consultar? Informe uma data válida.'}]
    client, rows, payer, selector, validate_pdf = source()
    selected = select_rows(rows, payer, selector, plan)
    period = period_label(plan)
    if not selected:
        supplier_label = f" para {plan['supplier']}" if plan.get('supplier') else ''
        return [{'type': 'text', 'text': f'Não encontrei DDAs pendentes ou agendados{supplier_label} com vencimento {period}.'}]
    title = f'*DDAs com vencimento {period}*'
    summary = [title]
    for row in selected:
        due = date.fromisoformat(row['due']).strftime('%d/%m')
        summary.append(f"• {due} — {row['supplier']} — *{money(row['amount'])}* ({row['status']})")
    total = sum((Decimal(str(row['amount'])) for row in selected), Decimal(0))
    summary.append(f'Total de {len(selected)} DDA(s): *{money(total)}*.')
    if not plan.get('include_documents'):
        return [{'type': 'text', 'text': '\n'.join(summary)}]
    files = []
    missing = []
    key = hashlib.sha256(f"{event['sender']}:{event['message_id']}".encode()).hexdigest()
    directory = Path(root) / key
    for row in selected:
        row_id = row['id']
        try:
            attachments = client.get_item_attachments(row_id, 'DDAS SICOOB')
        except Exception as exc:
            logging.getLogger(__name__).warning('whatsapp_dda_attachment_read_failed type=%s', type(exc).__name__)
            missing.append(f"{row['supplier']} (ID {row_id})")
            continue
        if not attachments:
            missing.append(f"{row['supplier']} (ID {row_id})")
        for attachment in attachments:
            try:
                message = stage_attachment(attachment, row_id, directory, validate_pdf)
                message['caption'] = f"{row['supplier']} · Vence {date.fromisoformat(row['due']):%d/%m/%Y} · {money(row['amount'])}"
                files.append(message)
            except (OSError, ValueError, TypeError) as exc:
                logging.getLogger(__name__).warning('whatsapp_dda_attachment_invalid type=%s', type(exc).__name__)
                missing.append(f"{row['supplier']} (ID {row_id})")
    if files:
        summary.append(f'{len(files)} anexo(s) localizado(s).')
    if missing:
        summary.append('Anexos indisponíveis em: ' + ', '.join(dict.fromkeys(missing)) + '.')
    return [{'type': 'text', 'text': '\n'.join(summary)}, *files]

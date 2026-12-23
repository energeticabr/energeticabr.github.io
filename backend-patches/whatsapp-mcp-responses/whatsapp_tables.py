"""Render tabular WhatsApp answers as readable, paginated PNG images."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import tempfile
import unicodedata
from pathlib import Path

ROOT = Path('/var/lib/energetica-whatsapp/outbound-documents/whatsapp-tables')
ITEM = re.compile(r'^\s*(?:(\d+)[.)]|[•*\-])\s+(.+)$')
SEPARATOR = re.compile(r'\s+[—–·]\s+')
WIDTH = 1440
PADDING = 28
MAX_HEIGHT = 1550
MAX_COLUMNS = 7
FORMAT_NAMES = r'(?:pdfs?|fotos?|image(?:m|ns)|png|jpe?g|tabelas?)'
FORMAT_PREFIX = r'(?:em|como|para|no formato de|formato de|formato)\s+(?:(?:um|uma|arquivo)\s+)*'
REPORT_ACTIONS = (r'(?:liste|listar|mostre|mostrar|envie|envia|enviar|mande|manda|mandar|gere|gerar|crie|criar|'
                  r'monte|montar|produza|produzir|faca|fazer|transforme|transformar|converta|converter|'
                  r'coloque|coloca|colocar|ponha|por|passe|passar|salve|salvar|exporte|exportar|'
                  r'formate|formatar|organize|organizar|prepare|preparar|ser)')
REPORT_REFERENCES = (r'(?:(?:(?:essa|esta|esse|este|essas|estas|esses|estes|dessa|desta|desse|deste|'
                     r'dessas|destas|desses|destes|da|do|das|dos)\s+)?(?:compras|registros|lancamentos|dados|'
                     r'resultado|resultados|lista|relatorio|resumo|texto|resposta|tabela)|'
                     r'isso|isto|aquilo|disso|disto|tudo|que voce acabou de mostrar|que voce acabou de enviar)')


def normalized_report_text(question):
    return ' '.join(re.findall(r'[a-z0-9]+', ''.join(c for c in unicodedata.normalize('NFKD', str(question).casefold())
                                                   if not unicodedata.combining(c))))


def requested_formats(question):
    """Identify output formats rather than references to incoming attachments."""
    query = normalized_report_text(question)
    if re.search(r'\b(?:em texto(?: simples)?|sem (?:imagem|imagens|foto|fotos|tabela)|para copiar)\b', query):
        return set()
    format_phrase = rf'\b{FORMAT_PREFIX}({FORMAT_NAMES})\b'
    create_phrase = rf'\b(?:gere|gerar|crie|criar|monte|montar|produza|produzir|faca|fazer|transforme|transformar|converta|converter|exporte|exportar|prepare|preparar|ser)\s+(?:(?:um|uma|arquivo)\s+)*({FORMAT_NAMES})\b'
    matches = re.findall(format_phrase + '|' + create_phrase, query)
    values = [value for pair in matches for value in pair if value]
    values.extend(re.findall(rf'\b(?:envie|enviar|mande|manda|mandar|quero|mostre|mostrar)\s+(?:um|uma)\s+({FORMAT_NAMES})\b', query))
    if re.match(rf'^(?:me\s+)?(?:envie|enviar|mande|manda|mandar|quero|mostre|mostrar|{FORMAT_NAMES})\b', query):
        values.extend(re.findall(rf'\b({FORMAT_NAMES})\s+(?:de|com)?\s*{REPORT_REFERENCES}\b', query))
    if values:
        values.extend(re.findall(rf'\b(?:e|tambem)\s+(?:(?:em|um|uma)\s+)*({FORMAT_NAMES})\b', query))
    return {'pdf' if value.startswith('pdf') else 'image' for value in values}


def report_followup(question):
    """True only for a request to present the immediately preceding subject."""
    if not requested_formats(question):
        return False
    query = normalized_report_text(question)
    query = re.sub(rf'\b{FORMAT_PREFIX}{FORMAT_NAMES}\b', ' ', query)
    # A table can also be the subject, e.g. "gere um PDF dessa tabela".
    query = re.sub(rf'\b(?:(essa|esta|dessa|desta|da|das)\s+)?({FORMAT_NAMES})\b',
                   lambda match: match.group(0) if match.group(1) else ' ', query)
    query = ' '.join(query.split())
    # Polite modal questions are orders for an output format in conversational
    # Portuguese. Remove only known request words; retain any new subject.
    prefix = (r'^(?:(?:e possivel|seria possivel|gostaria de|por favor|por gentileza|da para|tem como|'
              r'e|tambem|agora|me|voce|vc|consegue|conseguiria|pode|poderia|quero)\b\s*)*')
    query = re.sub(prefix, '', query)
    query = re.sub(rf'^{REPORT_ACTIONS}\b\s*', '', query)
    query = re.sub(r'^(?:(?:me|os|as|o|a|um|uma|arquivo|todas|todos|com|de)\b\s*)*', '', query)
    query = re.sub(r'(?:(?:\s+|^)(?:e|tambem|por favor|por gentileza|um|uma))*$', '', query).strip()
    return not query or bool(re.fullmatch(rf'{REPORT_REFERENCES}(?:\s+(?:anterior(?:es)?|acima|abaixo|que voce enviou|que voce mostrou))?', query))


def report_failure(text):
    query = normalized_report_text(text)
    return bool(re.match(r'^nao (?:consigo|consegui|posso) (?:gerar|criar|enviar|disponibilizar|consultar|preparar|'
                         r'produzir|montar|acessar|localizar|transformar|converter|fazer)\b', query))


def saved_options_table(text, options):
    """Reformat previously displayed numbered records without changing their IDs."""
    if not options:
        return text
    # Older answers carried the record and filenames as numbered prose.
    # Match each row against the persisted, authoritative option mapping.
    pattern = re.compile(r'^([0-9]+)[.)][ \t]+(?:\*([^*\n]+)\*[ \t]*[·—–][ \t]*)?'
                         r'ID[ \t]+([0-9]+)[ \t]*(?:[—–-][ \t]*)?([^\n]*)$', re.M)
    matches = list(pattern.finditer(text))
    if len(matches) != len(options):
        return text
    rows = []
    footer = ''
    for index, (match, option) in enumerate(zip(matches, options)):
        position, base, identifier, details = match.groups()
        if not isinstance(option, dict) or int(position) != index + 1 or identifier != str(option.get('id')) or not option.get('database') or (base and base.casefold() != str(option['database']).casefold()):
            return text
        end = matches[index + 1].start() if index + 1 < len(matches) else len(text)
        continuation = text[match.end():end].splitlines()
        description = [plain(field) for field in SEPARATOR.split(details) if field.strip()]
        files = []
        after = []
        for line in continuation:
            if not line.strip():
                continue
            if not line.startswith((' ', '\t')):
                after.append(line)
                continue
            if line.strip().startswith('Arquivos:'):
                names = line.strip().partition(':')[2].strip()
                files.append(re.sub(r'(?i)(\.[a-z0-9]{1,8}),\s+', r'\1\n', names))
            else:
                description.append(plain(line))
        if after and index + 1 < len(matches):
            # Never discard text interleaved between records.
            return text
        if after:
            footer = '\n'.join(after)
        file_list = '\n'.join(files)
        # The file name already has its own column in the report. Retain it in
        # the description only if it differs from the actual file list.
        description = [field for field in description if not (
            field.startswith('Nome do arquivo ') and field[len('Nome do arquivo '):] in file_list.splitlines())]
        description = [field.replace('Modified ', 'Modificado em ', 1) if field.startswith('Modified ') else
                       field.replace('Created ', 'Criado em ', 1) if field.startswith('Created ') else field
                       for field in description]
        rows.append([position, str(option['database']), identifier, '\n'.join(description), file_list or '—'])
    from whatsapp_database import markdown_table
    return '\n\n'.join(part for part in (text[:matches[0].start()].strip(),
        markdown_table(['Opção', 'Base', 'ID', 'Dados do registro', 'Arquivos'], rows), footer.strip()) if part)


def plain(value):
    value = re.sub(r'\*\*([^*\n]+)\*\*', r'\1', value)
    return re.sub(r'(?<!\w)\*([^*\n]+)\*(?!\w)', r'\1', value).strip()


def markdown_cells(line):
    line = line.strip()
    if '|' not in line:
        return []
    if line.startswith('|'):
        line = line[1:]
    if line.endswith('|') and not line.endswith(r'\|'):
        line = line[:-1]
    return [plain(cell.replace(r'\|', '|').replace('<br/>', '\n').replace('<br>', '\n'))
            for cell in re.split(r'(?<!\\)\|', line)]


def column_label(values, position):
    if all(re.match(r'^\d{1,2}/\d{1,2}(?:/\d{2,4})?$', value) for value in values):
        return 'Data'
    if all(re.match(r'^ID\s*#?\s*\d+$', value, re.I) for value in values):
        return 'ID'
    if all(re.match(r'^total\s+R\$', value, re.I) for value in values):
        return 'Total'
    if all(re.match(r'^R\$.*[/]', value) for value in values):
        return 'Valor unitário'
    if all(re.match(r'^R\$', value) for value in values):
        return 'Valor'
    if all(re.match(r'^\d[\d.,]*\s+\w+', value) for value in values):
        return 'Quantidade'
    return ('Descrição' if position == 0 else f'Informação {position + 1}')


def list_table(entries):
    """Preserve the original cells when a model used a delimited record list."""
    if len(entries) < 3:
        return None
    contents = [plain(content) for _, content in entries]
    base_counts = [re.fullmatch(r'(.+)\s+\(([\d.,]+) registros?\)', value, re.I) for value in contents]
    if all(base_counts):
        return ['Base de dados', 'Registros'], [[match.group(1), match.group(2)] for match in base_counts]
    fields = [SEPARATOR.split(value) for value in contents]
    if not all(len(row) >= 2 for row in fields) or sum(map(len, contents)) < 280:
        return None
    if not any('\n' in value for value in contents) and len({len(row) for row in fields}) == 1 and 2 <= len(fields[0]) <= 12:
        columns = [column_label(values, position) for position, values in enumerate(zip(*fields))]
        if columns == ['Data', 'ID', 'Informação 3', 'Informação 4', 'Quantidade', 'Valor unitário', 'Total']:
            columns[2:4] = ['Fornecedor', 'Produto']
        if all(number for number, _ in entries):
            if 'ID' in columns:
                identifier = columns.index('ID')
                columns[identifier] = 'Opção / ID'
                for (number, _), row in zip(entries, fields):
                    row[identifier] = number + ' · ' + row[identifier]
            else:
                columns.insert(0, 'Opção')
                fields = [[number, *row] for (number, _), row in zip(entries, fields)]
        return columns, fields
    return ['Registro', 'Dados'], [[entry[0] or str(position), '\n'.join(row)]
                                  for position, (entry, row) in enumerate(zip(entries, fields), 1)]


def table_sections(text):
    """Yield text and tables in their original order; never infer missing cells."""
    lines = text.splitlines()
    position = 0
    pending = []
    fenced = False
    while position < len(lines):
        line = lines[position]
        if line.lstrip().startswith('```'):
            fenced = not fenced
        header = markdown_cells(line) if not fenced else []
        delimiter = markdown_cells(lines[position + 1]) if position + 1 < len(lines) else []
        if len(header) >= 2 and len(header) == len(delimiter) and all(re.fullmatch(r':?-{3,}:?', cell) for cell in delimiter):
            end = position + 2
            rows = []
            while end < len(lines):
                cells = markdown_cells(lines[end])
                if len(cells) != len(header):
                    break
                rows.append(cells)
                end += 1
            if rows:
                if pending:
                    yield 'text', '\n'.join(pending).strip()
                    pending.clear()
                yield 'table', (header, rows)
                position = end
                continue
        # Some answers use pipe-delimited text without a Markdown divider.
        # The first line is a header only when at least two following rows
        # have the same number of cells.
        if len(header) >= 2 and not any(re.fullmatch(r':?-{3,}:?', cell) for cell in header):
            end = position + 1
            rows = []
            while end < len(lines):
                cells = markdown_cells(lines[end])
                if len(cells) != len(header):
                    break
                rows.append(cells)
                end += 1
            if len(rows) >= 2 and not any(re.match(r'^\d', label) for label in header):
                if pending:
                    yield 'text', '\n'.join(pending).strip()
                    pending.clear()
                yield 'table', (header, rows)
                position = end
                continue
        entry = ITEM.match(line) if not fenced else None
        if entry:
            end = position
            entries = []
            while end < len(lines) and (match := ITEM.match(lines[end])):
                parts = [match.group(2)]
                end += 1
                while end < len(lines) and lines[end].strip() and not ITEM.match(lines[end]) and (
                        lines[end].startswith((' ', '\t')) or re.match(
                            r'^(?:Valor atual|Vencimento|Filial|Situação|Produto|Observação|Data do pagamento|'
                            r'Valor anterior|Diferença do valor|Nome cadastrado|Total não validado|Valor exato)', lines[end])):
                    parts.append(lines[end].strip())
                    end += 1
                entries.append((match.group(1), '\n'.join(parts)))
                next_entry = end
                while next_entry < len(lines) and not lines[next_entry].strip():
                    next_entry += 1
                if next_entry < len(lines) and ITEM.match(lines[next_entry]):
                    end = next_entry
            table = list_table(entries)
            if table:
                if pending:
                    yield 'text', '\n'.join(pending).strip()
                    pending.clear()
                yield 'table', table
                position = end
                continue
            pending.extend(lines[position:end])
            position = end
            continue
        pending.append(line)
        position += 1
    if pending:
        yield 'text', '\n'.join(pending).strip()


def wrap_cell(value, font, width):
    result = []
    for paragraph in str(value).split('\n'):
        line = ''
        for word in paragraph.split():
            combined = f'{line} {word}' if line else word
            if font.getlength(combined) <= width:
                line = combined
                continue
            if line:
                result.append(line)
            line = word
            while font.getlength(line) > width:
                split = 1
                while split < len(line) and font.getlength(line[:split + 1]) <= width:
                    split += 1
                result.append(line[:split])
                line = line[split:]
        result.append(line)
    return result or ['']


def column_widths(columns, rows, font, bold):
    available = WIDTH - 2 * PADDING
    minimums = []
    preferred = []
    for index, column in enumerate(columns):
        values = [row[index] for row in rows]
        longest_heading_word = max((bold.getlength(word) for word in column.split()), default=0)
        # Dates, identifiers, quantities and currency values are most useful
        # on one line. Reserve their full width before allocating descriptions.
        compact_values = [font.getlength(value) for value in values
                          if re.fullmatch(r'(?:ID\s+|R\$\s*|total\s+R\$\s*)?\d[\d.,/\-]*(?:\s*[/\w%]+)?', value, re.I)]
        if column.casefold() in {'status', 'situação', 'anexo', 'id', 'opção'}:
            compact_values.extend(font.getlength(value) for value in values if '\n' not in value and len(value) <= 20)
        minimum = max(96, min(290, int(max([longest_heading_word, *compact_values]) + 26)))
        longest = max([bold.getlength(column), *(font.getlength(line) for value in values
                       for line in value.split('\n'))])
        minimums.append(minimum)
        preferred.append(max(1, min(460, int(longest + 26)) - minimum))
    if sum(minimums) > available:
        widths = [int(available * width / sum(minimums)) for width in minimums]
    else:
        remaining = available - sum(minimums)
        widths = [minimum + int(remaining * weight / sum(preferred)) for minimum, weight in zip(minimums, preferred)]
    widths[-1] += available - sum(widths)
    return widths


def stage_image(image, directory, filename):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = directory / filename
    if target.is_symlink():
        raise ValueError('Unsafe table image path')
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as stream:
            temporary = Path(stream.name)
            os.chmod(temporary, 0o600)
            image.save(stream, format='PNG', compress_level=4)
        os.replace(temporary, target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return target


def compact_table(columns, rows, highlights=(), title='Resultados da consulta'):
    highlights = set(highlights)
    common = []
    context_fields = {'base', 'pessoa relacionada', 'contrato', 'filial', 'status', 'anexo',
                      'fornecedor', 'produto', 'tipo de documento', 'unidade', 'título'}
    compact_records = len(rows) >= 3 and len(columns) >= 5 and not highlights and title == 'Resultados da consulta'
    if (len(columns) > MAX_COLUMNS or compact_records) and len(rows) > 1:
        repeated = [index for index, label in enumerate(columns)
                    if label.casefold() not in {'id', 'opção', '#'} and not any(col == index for _, col in highlights) and rows[0][index] and
                    (len(columns) > MAX_COLUMNS or label.casefold() in context_fields) and
                    all(row[index] == rows[0][index] for row in rows)]
        repeated = repeated[:max(0, len(columns) - 2)]
        common = [f'{columns[index]}: {rows[0][index]}' for index in repeated]
        retained = [index for index in range(len(columns)) if index not in repeated]
        highlights = {(row, retained.index(column)) for row, column in highlights if column in retained}
        columns = [columns[index] for index in retained]
        rows = [[row[index] for index in retained] for row in rows]
    return columns, rows, highlights, common


def render_table(columns, rows, event, root=ROOT, *, title='Resultados da consulta', context=(), highlights=()):
    from PIL import Image, ImageDraw, ImageFont

    font = ImageFont.truetype('DejaVuSans.ttf', 29)
    bold = ImageFont.truetype('DejaVuSans-Bold.ttf', 29)
    title_font = ImageFont.truetype('DejaVuSans-Bold.ttf', 38)
    small = ImageFont.truetype('DejaVuSans.ttf', 24)
    highlights = set(highlights)
    digest = hashlib.sha256(json.dumps([event['sender'], event['message_id'], columns, rows, title, list(context), sorted(highlights)],
                                      ensure_ascii=False).encode()).hexdigest()
    directory = Path(root) / digest[:32]
    columns, rows, highlights, common = compact_table(columns, rows, highlights, title)
    context_lines = []
    for value in [*context, *common]:
        context_lines.extend(wrap_cell(str(value), small, WIDTH - 2 * PADDING))
    context_height = len(context_lines) * 32 + 12 if context_lines else 0
    bands = [list(range(len(columns)))] if len(columns) <= MAX_COLUMNS else [
        [0, *range(start, min(len(columns), start + MAX_COLUMNS - 1))]
        for start in range(1, len(columns), MAX_COLUMNS - 1)]
    messages = []
    for band_number, indices in enumerate(bands, 1):
        labels = [columns[index] for index in indices]
        values = [[row[index] for index in indices] for row in rows]
        widths = column_widths(labels, values, font, bold)
        headings = [wrap_cell(label, bold, width - 24) for label, width in zip(labels, widths)]
        header_height = max(map(len, headings)) * 36 + 28
        prepared = []
        for row_index, row in enumerate(values):
            cells = []
            for cell, width, column in zip(row, widths, indices):
                highlighted = (row_index, column) in highlights
                lines = wrap_cell(cell, bold if highlighted else font, width - 24)
                if highlighted:
                    lines.append('MENOR')
                cells.append(lines)
            height = max(map(len, cells)) * 36 + 26
            if height + header_height + 155 + context_height > 2800:
                raise ValueError('Table row too tall to render legibly')
            prepared.append((cells, height))
        pages = []
        page = []
        height = 155 + header_height + context_height
        for row in prepared:
            if page and (height + row[1] > MAX_HEIGHT or len(page) >= 14):
                pages.append(page)
                page, height = [], 155 + header_height + context_height
            page.append(row)
            height += row[1]
        if page:
            pages.append(page)
        first = 1
        for page_number, page in enumerate(pages, 1):
            last = first + len(page) - 1
            height = 155 + header_height + context_height + sum(row[1] for row in page)
            image = Image.new('RGB', (WIDTH, height), '#f5f8fa')
            draw = ImageDraw.Draw(image)
            draw.rectangle((0, 0, WIDTH, 98), fill='#12334a')
            draw.text((PADDING, 18), title, font=title_font, fill='white')
            counter = f'Registros {first}–{last} de {len(rows)}'
            if len(bands) > 1:
                counter += f'  •  Parte {band_number}/{len(bands)}'
            draw.text((PADDING, 64), counter, font=small, fill='#d7e4eb')
            y = 115
            for line in context_lines:
                draw.text((PADDING, y), line, font=small, fill='#18384a')
                y += 32
            if context_lines:
                y += 12
            x = PADDING
            for cells, width in zip(headings, widths):
                draw.rectangle((x, y, x + width - 1, y + header_height - 1), fill='#176d70')
                for line_number, line in enumerate(cells):
                    draw.text((x + 12, y + 12 + line_number * 36), line, font=bold, fill='white')
                x += width
            y += header_height
            for offset, (cells, row_height) in enumerate(page):
                x = PADDING
                background = '#ffffff' if (first + offset) % 2 else '#e7f0f5'
                for lines, width, column in zip(cells, widths, indices):
                    highlighted = (first + offset - 1, column) in highlights
                    fill = '#d1f4df' if highlighted else background
                    draw.rectangle((x, y, x + width - 1, y + row_height - 1), fill=fill, outline='#d5e1e8')
                    for line_number, line in enumerate(lines):
                        draw.text((x + 12, y + 12 + line_number * 36), line,
                                  font=bold if highlighted else font, fill='#17633d' if highlighted else '#18384a')
                    x += width
                y += row_height
            draw.text((PADDING, y + 10), f'Página {page_number}/{len(pages)}', font=small, fill='#456373')
            filename = f'tabela-{band_number}-{page_number}.png'
            path = stage_image(image, directory, filename)
            messages.append({'type': 'image', 'path': str(path), 'fileName': filename, 'mimeType': 'image/png',
                             'caption': counter + f' · Página {page_number}/{len(pages)}'})
            first = last + 1
    return messages


def report_parts(messages):
    """Join adjacent text messages so a paginated answer remains one report."""
    pending = []
    for message in messages:
        if message.get('type') == 'text':
            pending.append(message.get('text', ''))
            continue
        if pending:
            yield from table_sections('\n'.join(pending))
            pending.clear()
        yield 'media', message
    if pending:
        yield from table_sections('\n'.join(pending))


def render_prose(text, event, root):
    from PIL import Image, ImageDraw, ImageFont

    font = ImageFont.truetype('DejaVuSans.ttf', 33)
    heading = ImageFont.truetype('DejaVuSans-Bold.ttf', 40)
    small = ImageFont.truetype('DejaVuSans.ttf', 24)
    lines = wrap_cell(plain(text), font, WIDTH - 2 * PADDING - 32)
    pages = [lines[start:start + 29] for start in range(0, len(lines), 29)]
    digest = hashlib.sha256(json.dumps([event['sender'], event['message_id'], text], ensure_ascii=False).encode()).hexdigest()
    result = []
    for index, page in enumerate(pages, 1):
        image = Image.new('RGB', (WIDTH, 160 + len(page) * 43), '#f5f8fa')
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 0, WIDTH, 88), fill='#12334a')
        draw.text((PADDING, 19), 'Relatório', font=heading, fill='white')
        for line_number, line in enumerate(page):
            draw.text((PADDING + 16, 110 + line_number * 43), line, font=font, fill='#18384a')
        draw.text((PADDING, 118 + len(page) * 43), f'Página {index}/{len(pages)}', font=small, fill='#456373')
        filename = f'relatorio-{index}.png'
        path = stage_image(image, Path(root) / digest[:32], filename)
        result.append({'type': 'image', 'path': str(path), 'fileName': filename, 'mimeType': 'image/png',
                       'caption': f'Relatório · Página {index}/{len(pages)}'})
    return result


def render_pdf(parts, event, root):
    from xml.sax.saxutils import escape
    from PIL import ImageFont
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Image, LongTable, Paragraph, SimpleDocTemplate, Spacer, TableStyle

    normal_font = ImageFont.truetype('DejaVuSans.ttf', 29)
    bold_font = ImageFont.truetype('DejaVuSans-Bold.ttf', 29)
    for name, font in [('ReportSans', normal_font), ('ReportSansBold', bold_font)]:
        if name not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont(name, font.path))
    page_width, page_height = landscape(A4)
    available = page_width - 82
    body = ParagraphStyle('ReportBody', fontName='ReportSans', fontSize=10, leading=14,
                          textColor=colors.HexColor('#18384a'), alignment=TA_LEFT, spaceAfter=5)
    cell = ParagraphStyle('ReportCell', parent=body, fontSize=9, leading=12, spaceAfter=0)
    head = ParagraphStyle('ReportHead', parent=cell, fontName='ReportSansBold', textColor=colors.white)
    title = ParagraphStyle('ReportTitle', parent=body, fontName='ReportSansBold', fontSize=19, leading=24, spaceAfter=12)

    def paragraph(value, style=body):
        return Paragraph(escape(plain(str(value))).replace('\n', '<br/>'), style)

    story = [paragraph('Relatório', title)]
    for kind, value in parts:
        if kind == 'text':
            for line in value.splitlines():
                story.append(paragraph(line) if line.strip() else Spacer(1, 5))
        elif kind == 'media' and value.get('type') == 'image':
            if value.get('caption'):
                story.append(paragraph(value['caption']))
            drawing = Image(value['path'])
            factor = min((available - 10) / drawing.imageWidth, (page_height - 100) / drawing.imageHeight)
            drawing.drawWidth, drawing.drawHeight = drawing.imageWidth * factor, drawing.imageHeight * factor
            story.extend([drawing, Spacer(1, 10)])
        elif kind == 'table':
            headers, rows, _, common = compact_table(*value)
            for field in common:
                story.append(paragraph(field))
            bands = [list(range(len(headers)))] if len(headers) <= MAX_COLUMNS else [
                [0, *range(start, min(len(headers), start + MAX_COLUMNS - 1))]
                for start in range(1, len(headers), MAX_COLUMNS - 1)]
            for band in bands:
                labels = [headers[index] for index in band]
                records = [[row[index] for index in band] for row in rows]
                widths = column_widths(labels, records, normal_font, bold_font)
                widths = [available * width / sum(widths) for width in widths]
                data = [[paragraph(label, head) for label in labels],
                        *[[paragraph(value, cell) for value in row] for row in records]]
                table = LongTable(data, colWidths=widths, repeatRows=1, splitInRow=1, hAlign='LEFT')
                table.setStyle(TableStyle([
                    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#176d70')),
                    ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#e7f0f5')]),
                    ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                    ('GRID', (0, 0), (-1, -1), .35, colors.HexColor('#d5e1e8')),
                    ('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
                ]))
                story.extend([table, Spacer(1, 12)])

    directory = Path(root) / hashlib.sha256(json.dumps([event['sender'], event['message_id']], ensure_ascii=False).encode()).hexdigest()[:32]
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = directory / 'relatorio.pdf'
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=directory, suffix='.pdf', delete=False) as stream:
            temporary = Path(stream.name)
        os.chmod(temporary, 0o600)
        def footer(canvas, doc):
            canvas.setFont('ReportSans', 8)
            canvas.setFillColor(colors.HexColor('#456373'))
            canvas.drawRightString(page_width - 35, 20, f'Página {doc.page}')
        SimpleDocTemplate(str(temporary), pagesize=(page_width, page_height), leftMargin=35, rightMargin=35,
                          topMargin=30, bottomMargin=35, title='Relatório Energético').build(story, onFirstPage=footer, onLaterPages=footer)
        if target.is_symlink():
            raise ValueError('Unsafe PDF path')
        os.replace(temporary, target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return {'type': 'document', 'path': str(target), 'fileName': target.name, 'mimeType': 'application/pdf',
            'caption': 'Relatório em PDF'}


def explicit_report_messages(messages, event, formats, root):
    parts = list(report_parts(messages))
    if len(parts) == 1 and parts[0][0] == 'text' and report_failure(parts[0][1]):
        return messages
    original_documents = [value for kind, value in parts if kind == 'media' and value.get('type') == 'document']
    has_visual = any(kind == 'table' or kind == 'media' and value.get('type') == 'image' for kind, value in parts)
    if original_documents and not has_visual and any(value.get('mimeType') == 'application/pdf' for value in original_documents):
        # A retrieved original PDF is already the requested document.
        if formats == {'pdf'}:
            return messages
    result = []
    if 'image' in formats:
        for kind, value in parts:
            if kind == 'table':
                result.extend(render_table(*value, event, root=root))
            elif kind == 'text' and value:
                if has_visual:
                    result.append({'type': 'text', 'text': value})
                else:
                    result.extend(render_prose(value, event, root))
            elif kind == 'media' and value.get('type') != 'document':
                result.append(value)
    if 'pdf' in formats and any(kind in {'text', 'table'} or kind == 'media' and value.get('type') == 'image' for kind, value in parts):
        result.append(render_pdf(parts, event, root))
    return [*result, *original_documents] or messages


def formatted_messages(messages, event, *, root=ROOT):
    question = str(event.get('text') or '')
    if re.search(r'\b(?:em texto(?: simples)?|sem (?:imagem|imagens|tabela)|para copiar)\b', question, re.I):
        return messages
    formats = requested_formats(question)
    if formats:
        try:
            return explicit_report_messages(messages, event, formats, root)
        except Exception as exc:
            logging.getLogger(__name__).warning('whatsapp_report_render_failed type=%s', type(exc).__name__)
            return [{'type': 'text', 'text': 'Não consegui gerar o arquivo solicitado. Seguem os dados disponíveis.'}, *messages]
    output = []
    position = 0
    while position < len(messages):
        if messages[position].get('type') != 'text':
            output.append(messages[position])
            position += 1
            continue
        end = position
        while end < len(messages) and messages[end].get('type') == 'text':
            end += 1
        original = messages[position:end]
        text = '\n'.join(message.get('text', '') for message in original)
        sections = list(table_sections(text))
        if not any(kind == 'table' for kind, _ in sections):
            output.extend(original)
        else:
            try:
                converted = []
                for kind, value in sections:
                    if kind == 'table':
                        converted.extend(render_table(*value, event, root=root))
                    elif value:
                        converted.append({'type': 'text', 'text': value})
                output.extend(converted)
            except Exception as exc:
                logging.getLogger(__name__).warning('whatsapp_table_render_failed type=%s', type(exc).__name__)
                output.extend(original)
        position = end
    return output

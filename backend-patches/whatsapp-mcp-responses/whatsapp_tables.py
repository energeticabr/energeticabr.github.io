"""Render tabular WhatsApp answers as readable, paginated PNG images."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import tempfile
from pathlib import Path

ROOT = Path('/var/lib/energetica-whatsapp/outbound-documents/whatsapp-tables')
ITEM = re.compile(r'^\s*(?:(\d+)[.)]|[•*\-])\s+(.+)$')
SEPARATOR = re.compile(r'\s+[—–·]\s+')
WIDTH = 1440
PADDING = 28
MAX_HEIGHT = 1550
MAX_COLUMNS = 7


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


def formatted_messages(messages, event, *, root=ROOT):
    question = str(event.get('text') or '')
    if re.search(r'\b(?:em texto(?: simples)?|sem (?:imagem|imagens|tabela)|para copiar)\b', question, re.I):
        return messages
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

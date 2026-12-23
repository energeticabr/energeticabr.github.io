"""Read-only discovery, search and attachments on the existing SharePoint site."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import logging
import mimetypes
import re
import threading
import time
from decimal import Decimal, InvalidOperation
from difflib import SequenceMatcher
from pathlib import Path
from uuid import UUID

from whatsapp_catalog_recommendations import normalize
from whatsapp_dda import stage_attachment
from whatsapp_database_index import search_index, tokens as index_tokens


ROOT = Path('/var/lib/energetica-whatsapp/outbound-documents/whatsapp-databases')
CACHE = {}
SCHEMAS = {}
CACHE_LOCK = threading.Lock()
TTL = 300
OPERATIONS = {'listar_bases', 'estrutura', 'buscar', 'contar', 'somar', 'media', 'minimo', 'maximo', 'anexos', 'analisar', 'exportar'}
SCALAR_TYPES = {'Text', 'Note', 'Number', 'Currency', 'Integer', 'Counter', 'DateTime', 'Boolean', 'Choice', 'MultiChoice', 'Calculated', 'URL'}
SYSTEM_COLUMNS = {'_ColorTag', 'ComplianceAssetId', '_UIVersionString', 'ContentType', 'Author', 'Editor',
                  'FileSystemObjectType', 'AppAuthor', 'AppEditor'}
STOP_WORDS = {'o', 'a', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'um', 'uma', 'e', 'no', 'na'}


def pages(client, endpoint, params):
    seen = set()
    while endpoint:
        marker = str(endpoint)
        if marker in seen:
            raise RuntimeError('A paginação da base não avançou.')
        seen.add(marker)
        payload = client._request('GET', endpoint, params=params)
        params = None
        rows = client._values(payload)
        if not isinstance(rows, list):
            raise RuntimeError('Resposta incompleta da base de dados.')
        yield from rows
        endpoint = payload.get('@odata.nextLink') or payload.get('odata.nextLink') or (
            payload.get('d', {}).get('__next') if isinstance(payload.get('d'), dict) else None)


def catalog(client):
    key = client.site_url
    with CACHE_LOCK:
        saved = CACHE.get(key)
        if saved and time.monotonic() - saved[0] < TTL:
            return saved[1]
    result = []
    for item in pages(client, 'web/lists', {'$select': 'Id,Title,Hidden,BaseType,BaseTemplate,ItemCount,LastItemModifiedDate,LastItemDeletedDate,EnableAttachments', '$top': '5000'}):
        if item.get('Hidden') or item.get('BaseTemplate') not in (100, 101, 700):
            continue
        try:
            identifier = str(UUID(str(item.get('Id'))))
        except (ValueError, TypeError):
            continue
        result.append({'id': identifier, 'name': str(item['Title']), 'library': item.get('BaseType') == 1,
                       'count': int(item.get('ItemCount') or 0), 'modified': item.get('LastItemModifiedDate'),
                       'deleted': item.get('LastItemDeletedDate'), 'enable_attachments': item.get('EnableAttachments')})
    result.sort(key=lambda item: normalize(item['name']))
    with CACHE_LOCK:
        CACHE[key] = (time.monotonic(), result)
    return result


def base_endpoint(item):
    return f"web/lists(guid'{item['id']}')"


def catalog_text(client):
    if client is None:
        return ''
    return ', '.join(row['name'] for row in catalog(client))


def resolve_base(items, name):
    term = normalize(name)
    exact = [item for item in items if normalize(item['name']) == term]
    if exact:
        return exact, True
    compact = term.replace(' ', '')
    compact_exact = [item for item in items if normalize(item['name']).replace(' ', '') == compact]
    if len(compact_exact) == 1:
        return compact_exact, True
    ranked = sorted(((max(SequenceMatcher(None, term, normalize(item['name'])).ratio(),
                          0.8 if term and term in normalize(item['name']) else 0), item)
                     for item in items), key=lambda pair: -pair[0])
    return [item for score, item in ranked[:5] if score >= 0.53], False


def schema(client, item):
    key = (client.site_url, item['id'])
    with CACHE_LOCK:
        saved = SCHEMAS.get(key)
        if saved and time.monotonic() - saved[0] < TTL:
            return saved[1]
    columns = {'ID': {'name': 'ID', 'internal': 'Id', 'type': 'Counter'}}
    for field in pages(client, base_endpoint(item) + '/fields',
                       {'$select': 'Title,InternalName,Hidden,TypeAsString,ReadOnlyField', '$top': '5000'}):
        internal = str(field.get('InternalName') or '')
        name = str(field.get('Title') or '')
        if not internal or not name or field.get('Hidden') or internal in SYSTEM_COLUMNS:
            continue
        if field.get('TypeAsString') not in SCALAR_TYPES or internal in {'ID', 'Id'}:
            continue
        # File links and attachments are fetched by the authoritative item API,
        # not by scanning opaque or computed system fields.
        if field.get('ReadOnlyField') and internal not in {'Created', 'Modified', 'Title'}:
            continue
        # SharePoint exposes encoded business fields prefixed with an underscore
        # under an OData_ property name in item payloads and projections.
        rest_name = 'OData_' + internal if internal.startswith('_') else internal
        columns.setdefault(name, {'name': name, 'internal': rest_name, 'type': field.get('TypeAsString')})
    columns['Anexos'] = {'name': 'Anexos', 'internal': 'Attachments', 'type': 'Boolean'}
    if item['library']:
        columns.pop('Anexos', None)
        columns.update({'Nome do arquivo': {'name': 'Nome do arquivo', 'internal': 'FileLeafRef', 'type': 'Text'},
                        'Caminho do arquivo': {'name': 'Caminho do arquivo', 'internal': 'FileRef', 'type': 'Text'},
                        'Tipo de item': {'name': 'Tipo de item', 'internal': 'FSObjType', 'type': 'Integer'}})
    with CACHE_LOCK:
        SCHEMAS[key] = (time.monotonic(), columns)
    return columns


def resolve_column(columns, value):
    key = normalize(value).replace(' ', '')
    for item in columns.values():
        if key in {normalize(item['name']).replace(' ', ''), normalize(item['internal']).replace(' ', '')}:
            return item
    matches = [item for item in columns.values() if key in normalize(item['name']).replace(' ', '')]
    return matches[0] if len(matches) == 1 else None


def number(value):
    try:
        text = str(value).strip().replace('R$', '').replace(' ', '')
        if ',' in text:
            text = text.replace('.', '').replace(',', '.')
        result = Decimal(text)
        return result if result.is_finite() else None
    except (InvalidOperation, ValueError):
        return None


def rows(client, item, columns, plan):
    endpoint = base_endpoint(item) + '/items'
    wanted = list(dict.fromkeys(column['internal'] for column in columns.values()))
    # Generic list data can be read from all current pages. Do not include
    # large signature HTML in a search unless that column was explicitly requested.
    requested_names = {normalize(name) for name in plan.get('columns', [])}
    wanted = [field for field in wanted if 'html' not in field.casefold() or any('html' in n for n in requested_names)]
    params = {'$select': ','.join(wanted), '$orderby': 'Id asc', '$top': '5000'}
    if plan.get('record_id'):
        target = endpoint + f"({int(plan['record_id'])})"
        try:
            try:
                record = client._request('GET', target, params={'$select': params['$select']})
            except Exception as exc:
                if getattr(getattr(exc, 'response', None), 'status_code', None) != 400:
                    raise
                # Libraries can contain custom fields that cannot be projected.
                # The authoritative file identity remains available separately.
                if item['library']:
                    record = client._request('GET', target, params={'$select': 'Id,Title,FileLeafRef,FileRef,FSObjType,Created,Modified'})
                else:
                    record = client._request('GET', target)
            return [record] if record.get('Id') or record.get('ID') else []
        except Exception as exc:
            if getattr(getattr(exc, 'response', None), 'status_code', None) == 404:
                return []
            raise
    if item['library'] and item['count'] > 10000:
        # Query the library in SharePoint rather than downloading its entire
        # inventory. For large libraries a precise file name or path is needed.
        term = str(plan.get('query') or '').strip()
        if not term:
            raise ValueError('Informe um nome de arquivo, caminho ou ID para consultar esta biblioteca.')
        escaped = term.replace("'", "''")
        if '/' in term:
            params['$filter'] = f"FSObjType eq 0 and FileRef eq '{escaped}'"
        elif Path(term).suffix:
            params['$filter'] = f"FSObjType eq 0 and FileLeafRef eq '{escaped}'"
        else:
            params['$filter'] = f"FSObjType eq 0 and substringof('{escaped}',FileLeafRef)"
        try:
            return list(pages(client, endpoint, params))
        except Exception as exc:
            if getattr(getattr(exc, 'response', None), 'status_code', None) in (400, 429, 500, 503):
                raise ValueError('A biblioteca exige uma pesquisa mais específica. Informe o nome completo, caminho ou ID do arquivo.') from None
            raise
    result = []
    after = 0
    while True:
        query = {**params, '$filter': f'Id gt {after}'}
        try:
            data = client._values(client._request('GET', endpoint, params=query))
        except Exception as exc:
            if after or '$select' not in params or getattr(getattr(exc, 'response', None), 'status_code', None) != 400:
                raise
            if item['library']:
                params['$select'] = 'Id,Title,FileLeafRef,FileRef,FSObjType,Created,Modified'
                if query['$select'] == params['$select']:
                    raise
            else:
                params.pop('$select')
            continue
        if not data:
            return result
        for row in data:
            identifier = row.get('Id') or row.get('ID')
            if not isinstance(identifier, int) or identifier <= after:
                raise RuntimeError('A paginação da base retornou um ID fora de ordem.')
            after = identifier
            result.append(row)
        if len(result) > 100000:
            raise ValueError('A base exige um filtro mais específico para uma leitura completa.')


def matches_filter(value, expected, operator):
    left, right = normalize(value), normalize(expected)
    if operator == 'contains':
        return right in left
    if operator == 'eq':
        return left == right
    if operator in {'gte', 'lte'}:
        x, y = number(value), number(expected)
        if x is None or y is None:
            x, y = str(value or '')[:10], str(expected or '')[:10]
        return x >= y if operator == 'gte' else x <= y
    return False


def query_records(client, item, columns, plan):
    records = rows(client, item, columns, plan)
    filters = []
    for rule in plan.get('filters', []):
        column = resolve_column(columns, rule['field'])
        if not column:
            names = ', '.join(columns.keys())
            raise ValueError(f"Não encontrei o campo {rule['field']} em {item['name']}. Campos disponíveis: {names}")
        filters.append((column['internal'], rule['operator'], rule['value']))
    records = [record for record in records if all(matches_filter(record.get(key), value, op)
                                                    for key, op, value in filters)]
    terms = [term for term in normalize(plan.get('query')).split() if term not in STOP_WORDS]
    if not terms:
        return records, True
    internal = [column['internal'] for column in columns.values() if column['internal'] != 'Attachments']
    def searchable(record):
        return normalize(' '.join(str(record.get(key) or '') for key in internal))
    exact = [record for record in records if all(term in searchable(record) for term in terms)]
    if exact:
        return exact, True
    ranked = []
    for record in records:
        words = set(searchable(record).split())
        score = sum(max((SequenceMatcher(None, term, word).ratio() for word in words), default=0)
                    for term in terms) / len(terms)
        if score >= 0.67:
            ranked.append((score, record))
    return [record for _, record in sorted(ranked, key=lambda pair: -pair[0])[:5]], False


def plan_from_fields(fields):
    values = {str(item['field']).strip(): item['value'] for item in fields if item.get('value') not in (None, '')}
    operation = str(values.get('OPERACAO') or 'buscar').lower()
    if operation not in OPERATIONS:
        raise RuntimeError('Invalid database operation')
    filters = []
    operators = {'FILTRO': 'contains', 'FILTRO_EQ': 'eq', 'FILTRO_GTE': 'gte', 'FILTRO_LTE': 'lte'}
    for name, value in values.items():
        operator, sep, label = name.partition(':')
        if sep and operator in operators and label:
            filters.append({'field': label, 'operator': operators[operator], 'value': value})
    record_id = values.get('ID')
    if record_id is not None and (not str(record_id).isdigit() or int(record_id) <= 0):
        raise RuntimeError('Invalid database record ID')
    limit = values.get('LIMITE', 10)
    try:
        limit = max(1, min(100, int(limit)))
    except (ValueError, TypeError):
        limit = 10
    return {'kind': 'database_lookup', 'text': 'Consultando a base de dados.',
            'database': str(values.get('BASE') or ''), 'operation': operation,
            'query': str(values.get('BUSCA') or ''), 'record_id': int(record_id) if record_id else None,
            'filters': filters, 'columns': [x.strip() for x in str(values.get('CAMPOS') or '').split(',') if x.strip()],
            'amount_field': str(values.get('CAMPO_VALOR') or ''), 'limit': limit,
            'all_attachments': normalize(values.get('TODOS_ANEXOS')) in {'sim', 'true', '1'}}


def direct_database_plan(question, history=(), last_database=None):
    query = normalize(question)
    if re.search(r'\b(crie|cadastre|registre|exclua|apague|edite|altere|corrija|baixe pagamento)\b', query):
        return None
    if re.search(r'\b(quais|liste|mostre|todas)\b', query) and re.search(r'\bbases de dados\b|\blistas sharepoint\b', query):
        return plan_from_fields([{'field': 'OPERACAO', 'value': 'listar_bases'}])
    named = re.search(r'\b(?:base de dados|lista)\s+(?:de\s+)?(.+?)(?=\s+(?:com|onde|que|do item|id)\b|[?.!,]|$)', question, re.I)
    base = named.group(1).strip() if named else ''
    if base and re.match(r'^(?:base de dados|lista)\b', query):
        previous = next((item['content'] for item in reversed(history)
                         if item.get('role') == 'user' and isinstance(item.get('content'), str)), None)
        prior = last_database or (direct_database_plan(previous) if previous else None)
        if prior and prior.get('operation') not in {'listar_bases', 'estrutura'}:
            return {**prior, 'database': base}
    if last_database:
        options = last_database.get('lookup_candidates') or []
        resolved = last_database.get('resolved_record')
        if resolved and re.search(r'\b(o que (?:diz|consta|tem|esta escrito)|conteudo|resuma|leia|analise|quais itens)\b', query) and re.search(r'\b(esse|essa|este|esta|dele|dela|contrato|arquivo|documento|anexo|conteudo)\b', query):
            return {**plan_from_fields([]), 'database': resolved['database'], 'record_id': resolved['id'],
                    'operation': 'analisar'}
        selection = re.fullmatch(r'(?:(?:envie|mande|mostre|abra|quero|escolho|opcao)\s+)?(?:o\s+)?(?:numero\s+)?(\d+|primeiro|segundo|terceiro)', query)
        position = 0
        if selection:
            value = selection.group(1)
            position = int(value) if value.isdigit() else {'primeiro': 1, 'segundo': 2, 'terceiro': 3}[value]
        if options and 1 <= position <= len(options):
            chosen = options[position-1]
            operation = 'anexos' if re.search(r'\b(envie|mande|abra)\b', query) else last_database['operation']
            return {**plan_from_fields([]), 'database': chosen['database'], 'operation': operation,
                    'record_id': chosen['id']}
        if re.match(r'^(?:envie|mande|me envie|me mande|mostre|abra)\s+(?:o )?id\s+\d+\b', query) and last_database.get('database'):
            identifier = re.search(r'\b\d+\b', query)
            return {**plan_from_fields([]), 'database': last_database['database'], 'operation': 'anexos',
                    'record_id': int(identifier.group())}
        if re.fullmatch(r'(?:e\s+)?(?:(?:me\s+)?(?:envie|mande|mostre|abra)\s+)?(?:os?\s+|as?\s+)?(?:anexos?|arquivos?|documentos?|pdfs?)(?:\s+(?:dele|dela|do registro))?', query):
            resolved = last_database.get('resolved_record')
            return {**plan_from_fields([]), 'database': resolved['database'] if resolved else last_database.get('database', ''),
                    'record_id': resolved['id'] if resolved else last_database.get('record_id'),
                    'query': '' if resolved else last_database.get('query', ''), 'operation': 'anexos',
                    'filters': [] if resolved else last_database.get('filters', [])}
    if not re.search(r'\b(envie|enviar|mande|manda|procure|localize|ache|mostre|cad[eê]|me passe|'
                     r'me de|abra|busque|anexos?)\b', query):
        return None
    contract = re.search(r'\bcontrato\s+(?:d[oa]\s+|de\s+)?([^?.!,]+)', question, re.I)
    if contract and not re.search(r'\b(lancamento|provisao|DDA)\b', query, re.I):
        term = re.split(r'\b(?:na|da) base de dados\b', contract.group(1), flags=re.I)[0].strip()
        if term and normalize(term) not in {'assinado', 'contrato'}:
            return {**plan_from_fields([{'field': 'BASE', 'value': base or 'DOCUMENTOS'},
                                       {'field': 'OPERACAO', 'value': 'anexos' if re.search(
                                           r'\b(envie|enviar|mande|manda|me passe|abra|anexos?)\b', query) else 'buscar'},
                                       {'field': 'BUSCA', 'value': term},
                                       {'field': 'FILTRO:TIPODOCUMENTO', 'value': 'CONTRATO'}])}
    if base and re.search(r'\b(anexos?|arquivos?|envie|mande)\b', query):
        ident = re.search(r'\bid\s*#?\s*(\d+)\b', question, re.I)
        if ident:
            return plan_from_fields([{'field': 'BASE', 'value': base}, {'field': 'OPERACAO', 'value': 'anexos'},
                                     {'field': 'ID', 'value': ident.group(1)}])
    if not base:
        file_request = re.search(r'\b(?:envie|enviar|mande|manda|abra|localize|busque|procure|ache)\s+(?:o\s+|a\s+|os\s+|as\s+)?(?:arquivos?|anexos?|documentos?|pdfs?)\s+(?:d[oaes]\s+)?(.+)', query)
        if file_request and index_tokens(file_request.group(1)):
            return {**plan_from_fields([]), 'operation': 'anexos' if re.search(r'\b(envie|enviar|mande|manda|abra)\b', query) else 'buscar',
                    'query': file_request.group(1)}
    return None


def record_text(record, columns, selected_fields):
    label = f"ID {record.get('Id') or record.get('ID')}"
    preferred = ['TIPODOCUMENTO', 'PESSOARELACIONADA', 'NUMCONTRATO', 'FORNECEDOR', 'PRODUTO',
                 'Nome do arquivo', 'STATUS', 'FILIAL', 'DATA', 'VALOR', 'Title']
    if selected_fields:
        candidates = [resolve_column(columns, name) for name in selected_fields]
        candidates = [column for column in candidates if column]
    else:
        candidates = sorted(columns.values(), key=lambda c: preferred.index(c['name']) if c['name'] in preferred else len(preferred))
    values = []
    for column in candidates:
        name = column['name']
        if name in {'ID', 'Anexos', 'Tipo de item', 'Caminho do arquivo'} or 'html' in name.casefold():
            continue
        value = record.get(column['internal'])
        if value in (None, '', []):
            continue
        value = str(value)
        if column['type'] == 'DateTime':
            value = value[:10]
        if name == 'Title' and value.startswith('WA-'):
            continue
        values.append(f'{name} {value[:150]}')
        if not selected_fields and len(values) >= 5:
            break
    if record.get('Attachments'):
        values.append('com anexo')
    return label + (' — ' + ' · '.join(values) if values else '')


def validate_document_pdf(data):
    # Sending a stored original does not require that its pages be decryptable.
    if b'%PDF-' not in data[:1024]:
        raise ValueError('Invalid PDF attachment')


def item_attachments(client, item, record):
    identifier = int(record.get('Id') or record.get('ID'))
    if not item['library']:
        return client.get_item_attachments(identifier, item['name'])
    if record.get('FSObjType') != 0:
        return []
    name = str(record.get('FileLeafRef') or 'arquivo')
    response = client._request('GET', base_endpoint(item) + f'/items({identifier})/File/$value',
                               headers={'Accept': 'application/octet-stream'}, _return_response=True)
    data = response.content
    return [{'filename': name, 'content': data, 'size': len(data),
             'mime_type': mimetypes.guess_type(name)[0] or 'application/octet-stream'}]


def text_messages(text):
    chunks = []
    while len(text) > 3500:
        boundary = text.rfind('\n', 0, 3500)
        if boundary <= 0:
            boundary = 3500
        chunks.append({'type': 'text', 'text': text[:boundary]})
        text = text[boundary:].lstrip('\n')
    if text:
        chunks.append({'type': 'text', 'text': text})
    return chunks


def candidate_messages(candidates, coverage, exact, *, operation):
    label = 'Encontrei estes registros' if exact else 'Encontrei opções semelhantes'
    lines = [label + ':']
    options = []
    for position, (item, record, columns, names) in enumerate(candidates, 1):
        identifier = int(record.get('Id') or record.get('ID'))
        options.append({'database': item['name'], 'id': identifier})
        lines.append(f"{position}. *{item['name']}* · {record_text(record, columns, [])}")
        if names:
            lines.append('   Arquivos: ' + ', '.join(names[:5]))
    if coverage['errors'] or coverage['bases'] != coverage['indexed_bases']:
        lines.append('A cobertura da pesquisa ainda está sendo atualizada.')
    if len(options) > 1 or not exact:
        lines.append('Responda com o número da opção desejada.')
    messages = text_messages('\n'.join(lines))
    messages[0]['_lookup_candidates'] = options
    if len(options) == 1 and exact:
        messages[0]['_resolved_record'] = options[0]
    return messages


def indexed_lookup(client, items, plan, event, root, *, base_ids=()):
    operation = plan['operation']
    hits, exact, coverage = search_index(client, plan.get('query'), base_ids=base_ids,
                                         limit=max(10, min(40, plan.get('limit', 10) * 2)),
                                         require_files=operation in {'anexos', 'analisar'})
    by_id = {item['id']: item for item in items}
    candidates = []
    for hit in hits:
        item = by_id.get(hit['base_id'])
        if not item:
            continue
        try:
            columns = schema(client, item)
            records, _ = query_records(client, item, columns, {**plan, 'query': '', 'record_id': hit['item_id']})
            if not records:
                continue
            record = records[0]
            names = []
            if item['library'] and record.get('FSObjType') == 0:
                names = [str(record.get('FileLeafRef') or '')]
            elif record.get('Attachments'):
                names = sorted(client.get_attachment_names(int(hit['item_id']), item['name']))
            if operation in {'anexos', 'analisar'} and not names:
                continue
            live_text = normalize(' '.join([item['name'], *(str(record.get(column['internal']) or '') for column in columns.values()), *names]))
            if exact and not all(word in live_text for word in index_tokens(plan.get('query'))):
                continue
            candidates.append((item, record, columns, names))
        except Exception as exc:
            logging.getLogger(__name__).warning('whatsapp_database_candidate_failed type=%s', type(exc).__name__)
        if len(candidates) >= plan.get('limit', 10):
            break
    if not candidates:
        return text_messages('Não encontrei registros correspondentes nas bases consultadas. Posso pesquisar por outro termo ou nome de arquivo.')
    if operation in {'anexos', 'analisar'} and exact and len(hits) == len(candidates) == 1 and coverage['bases'] == coverage['indexed_bases'] and not coverage['errors']:
        item, record, _, names = candidates[0]
        terms = index_tokens(plan.get('query'))
        matching_names = [name for name in names if all(term in normalize(name) for term in terms)]
        return database_messages(client, {**plan, 'database': item['name'], 'query': '',
                                         'attachment_names': matching_names,
                                         'record_id': int(record.get('Id') or record.get('ID'))}, event, root=root)
    return candidate_messages(candidates, coverage, exact, operation=operation)


def database_messages(client, plan, event, *, root=ROOT):
    items = catalog(client)
    operation = plan['operation']
    if operation == 'listar_bases':
        return text_messages(f'*Bases de dados disponíveis ({len(items)})*\n' + '\n'.join(
            f"• {item['name']} ({item['count']} registros)" for item in items))
    if (not plan.get('database') or normalize(plan['database']) in {'todas', 'todas as bases'}) and plan.get('query') and operation in {'buscar', 'anexos', 'analisar'}:
        return indexed_lookup(client, items, plan, event, root)
    matches, exact_base = resolve_base(items, plan.get('database'))
    if not exact_base:
        if len(matches) == 1 and plan.get('query') and operation in {'buscar', 'anexos', 'analisar'}:
            return indexed_lookup(client, items, plan, event, root, base_ids=(matches[0]['id'],))
        options = ', '.join(item['name'] for item in matches)
        return text_messages('Qual base de dados você deseja consultar?' + (f' Encontrei opções semelhantes: {options}.' if options else ''))
    item = matches[0]
    columns = schema(client, item)
    if operation == 'estrutura':
        return text_messages(f"*Campos da base {item['name']}*\n" + '\n'.join(
            f"• {field['name']} ({field['type']})" for field in columns.values()))
    if item['library'] and item['count'] > 10000 and not plan.get('record_id') and plan.get('query') and operation in {'buscar', 'anexos', 'analisar'}:
        return indexed_lookup(client, items, plan, event, root, base_ids=(item['id'],))
    records, exact = query_records(client, item, columns, plan)
    if not records:
        if plan.get('query') and operation in {'buscar', 'anexos', 'analisar'}:
            return indexed_lookup(client, items, plan, event, root, base_ids=(item['id'],))
        return text_messages(f"Não encontrei registros em {item['name']} com os dados solicitados.")
    if exact and operation == 'contar':
        return text_messages(f"Encontrei {len(records)} registro(s) na base {item['name']} com esses critérios.")
    if exact and operation in {'somar', 'media', 'minimo', 'maximo'}:
        column = resolve_column(columns, plan.get('amount_field'))
        if not column:
            return text_messages('Qual campo numérico deseja calcular? Campos disponíveis: ' + ', '.join(columns.keys()))
        values = [number(record.get(column['internal'])) for record in records]
        usable = [value for value in values if value is not None]
        if not usable:
            return text_messages(f"O campo {column['name']} não possui valores numéricos encontrados.")
        amount = {'somar': sum(usable), 'media': sum(usable) / len(usable), 'minimo': min(usable), 'maximo': max(usable)}[operation]
        formatted = format(amount, ',.2f').translate(str.maketrans(',.', '.,'))
        return text_messages(f"{item['name']} — {operation} de {column['name']}: {formatted}. "
                             f"{len(usable)} registro(s) com valor em {len(records)} encontrados.")
    key = hashlib.sha256(f"{event['sender']}:{event['message_id']}".encode()).hexdigest()
    directory = Path(root) / key
    if exact and operation == 'exportar':
        selected = [resolve_column(columns, name) for name in plan.get('columns', [])] if plan.get('columns') else list(columns.values())
        selected = [column for column in selected if column]
        buffer = io.StringIO()
        writer = csv.writer(buffer, delimiter=';')
        writer.writerow([column['name'] for column in selected])
        for record in records:
            cells = []
            for column in selected:
                cell = record.get(column['internal'], '')
                if isinstance(cell, str) and cell.startswith(('=', '+', '-', '@')) and number(cell) is None:
                    cell = "'" + cell
                cells.append(cell)
            writer.writerow(cells)
        data = buffer.getvalue().encode('utf-8-sig')
        message = stage_attachment({'filename': item['name'] + '.csv', 'content': data, 'size': len(data),
                                    'mime_type': 'text/csv'}, 0, directory, lambda _: None)
        return [{'type': 'text', 'text': f"Exportei {len(records)} registros da base {item['name']}."}, message]
    if exact and operation in {'anexos', 'analisar'}:
        downloadable = [record for record in records if record.get('Attachments') or
                        (item['library'] and record.get('FSObjType') == 0)]
        if len(downloadable) == 1 or plan.get('all_attachments'):
            documents = []
            missing = []
            for record in downloadable:
                identifier = int(record.get('Id') or record.get('ID'))
                try:
                    attachments = item_attachments(client, item, record)
                    if plan.get('attachment_names'):
                        expected_names = set(plan['attachment_names'])
                        attachments = [file for file in attachments if file.get('filename') in expected_names]
                    for attachment in attachments:
                        message = stage_attachment(attachment, identifier, directory, validate_document_pdf)
                        message['caption'] = f"{item['name']} · ID {identifier}"
                        documents.append(message)
                    if not attachments:
                        missing.append(identifier)
                except Exception as exc:
                    logging.getLogger(__name__).warning('whatsapp_database_attachment_failed type=%s', type(exc).__name__)
                    missing.append(identifier)
            if documents:
                lines = [f"Encontrei {len(documents)} anexo(s) em {item['name']}."] + [
                    record_text(record, columns, plan.get('columns', [])) for record in downloadable]
                if missing:
                    lines.append('Anexos indisponíveis nos IDs ' + ', '.join(map(str, missing)) + '.')
                response = text_messages('\n'.join(lines))
                if len(downloadable) == 1:
                    response[0]['_resolved_record'] = {'database': item['name'], 'id': int(downloadable[0].get('Id') or downloadable[0].get('ID'))}
                return [*response, *documents]
        if not downloadable:
            return text_messages(f"Encontrei {len(records)} registro(s) em {item['name']}, sem arquivos anexados.\n" +
                                 '\n'.join(record_text(record, columns, plan.get('columns', [])) for record in records[:10]))
        records = downloadable
    label = f"Encontrei {len(records)} registro(s) em {item['name']}." if exact else f"Registros semelhantes em {item['name']}:"
    shown = records[:plan.get('limit', 10)]
    lines = [label, *[f'{position}. ' + record_text(record, columns, plan.get('columns', [])) for position, record in enumerate(shown, 1)]]
    if len(records) > len(shown):
        lines.append(f'Exibindo {len(shown)} de {len(records)} registros. É possível solicitar a exportação da base filtrada.')
    if operation in {'anexos', 'analisar'} or not exact:
        lines.append('Responda com o número da opção ou informe o ID desejado.')
    messages = text_messages('\n'.join(lines))
    options = [{'database': item['name'], 'id': int(record.get('Id') or record.get('ID'))} for record in shown]
    messages[0]['_lookup_candidates'] = options
    if len(options) == 1 and exact:
        messages[0]['_resolved_record'] = options[0]
    return messages

"""Read-only discovery, search and attachments on the existing SharePoint site."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import logging
import mimetypes
import re
import subprocess
import threading
import time
import zipfile
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from datetime import date, datetime, timedelta
from calendar import monthrange
from zoneinfo import ZoneInfo
from collections import defaultdict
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
OPERATIONS = {'listar_bases', 'estrutura', 'buscar', 'contar', 'somar', 'media', 'minimo', 'maximo', 'anexos', 'analisar', 'exportar', 'historico_precos'}
AGGREGATES = {'contar', 'somar', 'media', 'minimo', 'maximo'}
SCALAR_TYPES = {'Text', 'Note', 'Number', 'Currency', 'Integer', 'Counter', 'DateTime', 'Boolean', 'Choice', 'MultiChoice', 'Calculated', 'URL'}
SYSTEM_COLUMNS = {'_ColorTag', 'ComplianceAssetId', '_UIVersionString', 'ContentType', 'Author', 'Editor',
                  'FileSystemObjectType', 'AppAuthor', 'AppEditor'}
STOP_WORDS = {'o', 'a', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'um', 'uma', 'e', 'no', 'na'}
AUTO_ATTACHMENT_OPTIONS = 3
CONTENT_RECORD_LIMIT = 8
CONTENT_TIME_LIMIT = 12
CONTENT_SIZE_LIMIT = 20 * 1024 * 1024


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
    if plan.get('include_attachment_names') and not item['library'] and item.get('enable_attachments') is not False:
        params['$select'] += ',AttachmentFiles/FileName'
        params['$expand'] = 'AttachmentFiles'
    result = []
    after = 0
    while True:
        query = {**params, '$filter': f'Id gt {after}'}
        try:
            data = client._values(client._request('GET', endpoint, params=query))
        except Exception as exc:
            if after or '$select' not in params or getattr(getattr(exc, 'response', None), 'status_code', None) != 400:
                raise
            if params.pop('$expand', None):
                params['$select'] = params['$select'].replace(',AttachmentFiles/FileName', '')
                continue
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
    if operator == 'supplier_words':
        def words(text):
            return {word[:-1] if len(word) > 4 and word.endswith('s') else word
                    for word in text.split() if word not in {'de', 'da', 'do', 'dos', 'das'}}
        return bool(words(right)) and words(right) <= words(left)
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


def filter_records(records, columns, plan):
    filters = []
    for rule in plan.get('filters', []):
        column = resolve_column(columns, rule['field'])
        if not column:
            names = ', '.join(columns.keys())
            raise ValueError(f"Não encontrei o campo {rule['field']} em {item['name']}. Campos disponíveis: {names}")
        filters.append((column['internal'], rule['operator'], rule['value']))
    return [record for record in records if all(matches_filter(record.get(key), value, op)
                                                for key, op, value in filters)]


def query_records(client, item, columns, plan):
    records = filter_records(rows(client, item, columns, plan), columns, plan)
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
            'group_fields': [value.strip() for value in str(values.get('AGRUPAR_POR') or '').split(',') if value.strip()],
            'unit_field': str(values.get('CAMPO_UNIDADE') or ''),
            'target_unit': str(values.get('UNIDADE_DESEJADA') or ''),
            'assume_missing_unit': str(values.get('ASSUMIR_UNIDADE_VAZIA') or ''),
            'include_records': normalize(values.get('LISTAR')) in {'sim', 'true', '1'},
            'preferred_document_type': str(values.get('PREFERENCIA_TIPO') or ''),
            'all_attachments': normalize(values.get('TODOS_ANEXOS')) in {'sim', 'true', '1'}}


def unit_key(value):
    key = normalize(value)
    if key in {'kg', 'quilo', 'quilos', 'quilograma', 'quilogramas', 'kilograma', 'kilogramas'}:
        return 'kg'
    return key


def explicit_unit_assumption(question, last_unit=''):
    query = normalize(question)
    if not re.search(r'\b(considere|considerar|assuma|assumir|trate|pode considerar)\b', query):
        return ''
    if not re.search(r'\b(tudo|todos|todas|sem unidade|unidade vazia|unidades vazias|em branco)\b', query):
        return ''
    if re.search(r'\b(kg|quilo|quilos|quilogramas?)\b', query):
        return 'kg'
    if last_unit and re.search(r'\b(mesma unidade|essa unidade|essa mesma unidade)\b', query):
        return last_unit
    return ''


def purchase_supplier(question):
    query = normalize(question)
    match = re.search(r'\b(?:quanto (?:foi comprado|(?:ja )?comprei|compramos|foi gasto|gastei)|'
                      r'total (?:comprado|de compras)|compras)\s+(?:do fornecedor|da fornecedora|da|do)\s+'
                      r'(.+?)(?=\s+(?:nesse|neste|no|na|nos|nas|em|entre|desde|ate|durante|por|e liste)\b|$)', query)
    if not match:
        return ''
    supplier = match.group(1).strip()
    return '' if not supplier or supplier.split()[0] in {'obra', 'filial', 'produto', 'empresa'} else supplier


def explicit_period(question, today=None):
    query = normalize(question)
    today = today or datetime.now(ZoneInfo('America/Sao_Paulo')).date()
    match = re.search(r'\bultim[oa]s?\s+(\d+|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|doze)\s+(mes(?:es)?|dias?|semanas?)\b', query)
    if match:
        word, unit = match.groups()
        amount = int(word) if word.isdigit() else {'um': 1, 'uma': 1, 'dois': 2, 'duas': 2, 'tres': 3, 'quatro': 4,
                                                 'cinco': 5, 'seis': 6, 'sete': 7, 'oito': 8, 'nove': 9, 'dez': 10, 'doze': 12}[word]
        if amount <= 0 or amount > 12000:
            return None
        if unit.startswith('mes'):
            year, month = divmod(today.year * 12 + today.month - 1 - amount, 12)
            if year < 1:
                return None
            start = date(year, month + 1, min(today.day, monthrange(year, month + 1)[1]))
        else:
            start = today - timedelta(days=amount * (7 if unit.startswith('semana') else 1))
        return start.isoformat(), today.isoformat()
    dates = re.findall(r'\b(\d{2}/\d{2}/\d{4})\b', question)
    if len(dates) == 2:
        try:
            start, end = (datetime.strptime(value, '%d/%m/%Y').date() for value in dates)
        except ValueError:
            return None
        if start <= end:
            return start.isoformat(), end.isoformat()
    return None


def confirm_aggregate_scope(plan, question, last_database=None):
    if plan['operation'] not in AGGREGATES:
        return plan
    query = normalize(question)
    filters = list(plan.get('filters', []))
    if normalize(plan.get('database')) == 'lancamentos':
        supplier = purchase_supplier(question)
        if supplier:
            filters = [rule for rule in filters if normalize(rule['field']) != 'fornecedor']
            filters.append({'field': 'FORNECEDOR', 'operator': 'contains', 'value': supplier})
        product = re.search(r'\bcompras de\s+(.+?)(?=\s+(?:foram|feitas|realizadas|nos|nas|no|na|entre|desde|'
                            r'durante|nesse|neste|em|por|e liste)\b|$)', query)
        if product and not product.group(1).startswith(('mes', 'dia', 'semana', 'dezembro', 'janeiro')):
            name = product.group(1).strip()
            if name:
                filters = [rule for rule in filters if normalize(rule['field']) != 'produto']
                filters.append({'field': 'PRODUTO', 'operator': 'contains', 'value': name})
        grouped = re.search(r'\bpor\s+(produto|fornecedor|filial|etapa)\b', query)
        if grouped and not plan.get('group_fields'):
            plan = {**plan, 'group_fields': [grouped.group(1).upper()]}
        if re.search(r'\bquantidade por produto\b', query):
            plan = {**plan, 'operation': 'somar', 'amount_field': 'QUANTIDADE', 'group_fields': ['PRODUTO']}
        period = explicit_period(question)
        if period:
            filters = [rule for rule in filters if normalize(rule['field']) != 'data']
            filters.extend({'field': 'DATA', 'operator': operator, 'value': value}
                           for operator, value in zip(('gte', 'lte'), period))
        elif re.search(r'\b(?:nesse|neste|mesmo|no mesmo) periodo\b', query):
            previous = [rule for rule in (last_database or {}).get('filters', []) if normalize(rule['field']) == 'data']
            if previous:
                filters = [rule for rule in filters if normalize(rule['field']) != 'data'] + previous
            elif not any(normalize(rule['field']) == 'data' for rule in filters):
                raise ValueError('Não consegui confirmar o período solicitado para este cálculo.')
    # Never allow an unfiltered total when the request clearly identifies a
    # subset. This catches a model plan that drops the requested scope.
    scoped = re.search(r'\b(?:nesse periodo|neste periodo|mesmo periodo|ultimos|ultimas|entre|'
                       r'compras de|comprei de|comprado d[oa]|fornecedor|filial)\b', query)
    prior_filters = (last_database or {}).get('filters', [])
    if not filters and (scoped or (prior_filters and re.search(r'\b(por produto|por fornecedor|por filial|total|quantidade)\b', query))):
        raise ValueError('Não consegui confirmar os filtros da consulta. Não posso apresentar um total sem verificar o escopo solicitado.')
    return {**plan, 'filters': filters}


def aggregate_followup(question, previous):
    if not previous:
        return None
    query = normalize(question)
    # A short, referring question can reuse the verified filters without model
    # reconstruction. Changing supplier/date/product goes through a new plan.
    common = {key: value for key, value in previous.items() if key not in {'rendered', 'rendered_messages',
                                                                          'lookup_candidates', 'resolved_record'}}
    if normalize(previous.get('database')) == 'lancamentos' and not previous.get('query'):
        supplier = purchase_supplier(question)
        if supplier and re.search(r'\b(?:nesse|neste|mesmo|no mesmo) periodo\b', query):
            period = [rule for rule in previous.get('filters', []) if normalize(rule['field']) == 'data']
            if period:
                return {**plan_from_fields([]), 'database': previous['database'], 'operation': 'somar',
                        'amount_field': 'TOTAL LANCAMENTO', 'filters': [*period, {'field': 'FORNECEDOR',
                                                                                  'operator': 'contains', 'value': supplier}]}
        grouped = re.fullmatch(r'(?:e\s+)?(?:quanto (?:foi comprado|comprei|compramos|gastei)|valor|total|quantidade)\s+por\s+(produto|fornecedor|filial|etapa)', query)
        if grouped and previous.get('filters'):
            return {**common, 'operation': 'somar', 'amount_field': 'QUANTIDADE' if 'quantidade' in query else 'TOTAL LANCAMENTO',
                    'group_fields': [grouped.group(1).upper()], 'target_unit': '', 'include_records': False}
    if previous.get('operation') not in AGGREGATES:
        return None
    assumption = explicit_unit_assumption(question, previous.get('target_unit', ''))
    if assumption and normalize(previous.get('amount_field')) in {'quantidade', 'qtd'}:
        return {**common, 'assume_missing_unit': assumption, 'target_unit': previous.get('target_unit') or assumption}
    if re.fullmatch(r'(?:e\s+)?(?:kg|quilos?|quilogramas?)\s*(?:total)?|(?:e\s+)?total\s*(?:em\s+)?(?:kg|quilos?|quilogramas?)', query):
        return {**common, 'operation': 'somar', 'amount_field': 'QUANTIDADE', 'group_fields': [],
                'target_unit': 'kg', 'include_records': False}
    if re.fullmatch(r'(?:e\s+)?(?:a\s+)?quantidade\s+(?:por|de cada)\s+produto', query):
        return {**common, 'operation': 'somar', 'amount_field': 'QUANTIDADE', 'group_fields': ['PRODUTO'],
                'include_records': False}
    if re.fullmatch(r'(?:e\s+)?(?:o\s+)?total(?:\s+geral)?', query):
        return {**common, 'group_fields': [], 'include_records': False}
    if re.fullmatch(r'(?:pode )?(?:some|somar)\s+(?:as\s+)?quantidades(?:\s+(?:todas|independentemente da unidade))?', query):
        return {**common, 'operation': 'somar', 'amount_field': 'QUANTIDADE', 'group_fields': [], 'include_records': False}
    if previous.get('operation') == 'somar' and re.fullmatch(r'(?:pode )?(?:some|somar)(?:\s+(?:tudo|todos|todas|o total|os valores))?', query):
        return {**common, 'group_fields': [], 'include_records': False}
    return None


def explicit_sum_reply(question):
    """Handle explicit numeric operands without asking the language model to add them."""
    match = re.fullmatch(r'\s*(?:some|somar|soma(?: de)?|calcule a soma de)\s*:?\s+(.+?)\s*[?]?\s*',
                         question, re.I | re.S)
    if not match:
        return None
    parts = re.split(r'\s*\+\s*|\s*;\s*|,\s+|\n+|\s+e\s+', match.group(1))
    if len(parts) < 2:
        return None
    values = []
    units = []
    grouped_thousands = False
    for part in parts:
        number_unit = re.fullmatch(r'\s*(R\$\s*)?(-?\d+(?:[.,]\d+)*)(?:\s*([\w²³%/]+))?\s*', part, re.I)
        if not number_unit:
            return None
        currency, literal, unit = number_unit.groups()
        if re.fullmatch(r'-?\d{1,3}(?:\.\d{3})+', literal):
            literal = literal.replace('.', '')
            grouped_thousands = True
        value = number(literal)
        if value is None:
            return None
        values.append(value)
        units.append('R$' if currency else unit_key(unit))
    total = sum(values, Decimal(0))
    unique = set(units)
    notation = 'Considerei o ponto como separador de milhares.\n\n' if grouped_thousands else ''
    if len(unique) > 1:
        return (notation + 'Somei todos os valores informados. Há unidades diferentes ou ausentes (' +
                ', '.join(sorted(unit or 'sem unidade' for unit in unique)) +
                f').\n\n*Soma numérica: {decimal_text(total)}*')
    unit = units[0]
    return notation + f'*Soma: {decimal_text(total, unit == "R$")}{(" " + unit) if unit and unit != "R$" else ""}*'


def direct_database_plan(question, history=(), last_database=None, database_names=()):
    query = normalize(question)
    if re.search(r'\b(crie|cadastre|registre|exclua|apague|edite|altere|corrija|baixe pagamento)\b', query):
        return None
    followed = aggregate_followup(question, last_database)
    if followed:
        return followed
    from whatsapp_tables import report_followup, requested_formats
    if report_followup(question):
        if last_database and last_database.get('operation') in AGGREGATES | {'buscar', 'historico_precos', 'listar_bases', 'estrutura'}:
            plan = {key: value for key, value in last_database.items()
                    if key not in {'rendered', 'rendered_messages', 'lookup_candidates', 'resolved_record'}}
            if plan['operation'] in AGGREGATES and re.search(r'\b(liste|compras|registros|lancamentos|lista)\b', query):
                plan['include_records'] = True
                plan['report_details'] = True
            if plan['operation'] == 'buscar' and re.search(r'\b(liste|registros|lista|todos|todas)\b', query):
                plan['limit'] = 100
            return plan
        # Older conversations stored only the prose response. Recover a simple
        # supplier-only purchase query from the user's actual previous words.
        for item in reversed(history):
            if item.get('role') != 'user' or not isinstance(item.get('content'), str):
                continue
            previous = item['content']
            if report_followup(previous):
                continue
            supplier_plan = simple_supplier_purchase(previous)
            if supplier_plan:
                return {**supplier_plan, 'include_records': True, 'report_details': True}
            break
    elif requested_formats(question):
        question = re.sub(r'\s+(?:em|como|no formato de)\s+(?:(?:um|uma|arquivo)\s+)*(?:pdf|foto|imagem|png|jpe?g|tabela)\s*[.!?]?$', '', question, flags=re.I)
        query = normalize(question)
    if re.search(r'\b(?:do fornecedor|da fornecedora)\b', query):
        supplier_plan = simple_supplier_purchase(question)
        if supplier_plan:
            return supplier_plan
    # A named database is authoritative. In particular, "em documentos"
    # must not be routed to the separate financial launch search.
    scoped = re.fullmatch(r'(?:o que (?:voce )?tem|o que existe|quais registros|quais itens|'
                          r'liste os registros|mostre os registros)\s+(?:de|do|da|sobre)\s+(.+?)\s+'
                          r'(?:em|no|na|nos|nas)\s+(.+)', query)
    if scoped:
        term, origin = scoped.groups()
        explicit = re.match(r'^(base de dados|base|lista)\s+(.+)$', origin)
        name = explicit.group(2) if explicit else origin
        known = next((base for base in database_names if normalize(base) == origin), None) or next(
            (base for base in database_names if normalize(base) == name), None)
        if known or name == 'documentos' or (explicit and (explicit.group(1) != 'base' or database_names)):
            return plan_from_fields([{'field': 'BASE', 'value': known or name},
                                     {'field': 'OPERACAO', 'value': 'buscar'},
                                     {'field': 'BUSCA', 'value': term}])
    document_subject = re.fullmatch(r'(?:quais documentos|liste os documentos|mostre os documentos)\s+(?:de|do|da|sobre)\s+(.+)', query)
    if document_subject:
        return plan_from_fields([{'field': 'BASE', 'value': 'DOCUMENTOS'}, {'field': 'OPERACAO', 'value': 'buscar'},
                                 {'field': 'BUSCA', 'value': document_subject.group(1)}])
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
                    'filters': [] if resolved else last_database.get('filters', []),
                    'preferred_document_type': last_database.get('preferred_document_type', '')}
        if last_database.get('operation') == 'anexos' and not last_database.get('record_id') and last_database.get('query'):
            terms = set(index_tokens(query))
            prior_terms = set(index_tokens(last_database['query']))
            if 1 <= len(terms) <= 8 and terms & prior_terms and not re.search(r'\b(?:quanto|quantos|qual|quais|quando|como|liste|some|compare|analise|status|historico)\b', query):
                filters = last_database.get('filters', [])
                preference = last_database.get('preferred_document_type', '')
                if not preference and any(item.get('role') == 'user' and isinstance(item.get('content'), str) and
                                          re.search(r'\bcontrato\b', normalize(item['content'])) for item in history[-4:]):
                    filters = [rule for rule in filters if not (normalize(rule['field']) == 'tipodocumento' and rule['operator'] == 'contains' and normalize(rule['value']) == 'contrato')]
                return {**plan_from_fields([]), 'database': last_database.get('database', ''), 'operation': 'anexos',
                        'query': question, 'filters': filters, 'preferred_document_type': preference}
    if not re.search(r'\b(envie|enviar|mande|manda|procure|localize|ache|mostre|cad[eê]|me passe|consiga|encontre|quero|'
                     r'me de|abra|busque|anexos?)\b', query):
        return None
    contract = re.search(r'\bcontrato\s+(?:d[oa]\s+|de\s+)?([^?.!,]+)', question, re.I)
    if contract and not re.search(r'\b(lancamento|provisao|DDA)\b', query, re.I):
        term = re.split(r'\b(?:na|da) base de dados\b', contract.group(1), flags=re.I)[0].strip()
        explicit_base = bool(base or re.search(r'\bem documentos\b', query))
        if term and normalize(term) not in {'assinado', 'contrato'}:
            return {**plan_from_fields([{'field': 'BASE', 'value': base or 'DOCUMENTOS'},
                                       {'field': 'OPERACAO', 'value': 'anexos'},
                                       {'field': 'BUSCA', 'value': term},
                                       {'field': 'PREFERENCIA_TIPO', 'value': 'CONTRATO'}]),
                    'search_other_bases': not explicit_base}
    if base and re.search(r'\b(anexos?|arquivos?|envie|mande)\b', query):
        ident = re.search(r'\bid\s*#?\s*(\d+)\b', question, re.I)
        if ident:
            return plan_from_fields([{'field': 'BASE', 'value': base}, {'field': 'OPERACAO', 'value': 'anexos'},
                                     {'field': 'ID', 'value': ident.group(1)}])
    file_request = re.search(r'\b(?:envie|enviar|mande|manda|abra|localize|busque|procure|ache|consiga|encontre|quero|me passe|mostre)\s+(?:(?:o|a|os|as|todos|todas)\s+)*(?:arquivos?|anexos?|documentos?|pdfs?)\s+(?:d[oaes]\s+)?(.+)', query)
    if file_request:
        subject = re.split(r'\s+(?:na|em|da)\s+(?:base de dados|lista)\b', file_request.group(1), maxsplit=1)[0]
        if subject.endswith(' em documentos'):
            subject, base = subject[:-len(' em documentos')], base or 'DOCUMENTOS'
        if index_tokens(subject):
            return {**plan_from_fields([]), 'database': base, 'operation': 'anexos', 'query': subject,
                    'all_attachments': bool(re.search(r'\b(?:todos|todas)\b', query))}
    return None


def simple_supplier_purchase(question):
    query = normalize(question)
    match = re.fullmatch(r'quanto (?:ja )?(?:comprei|compramos|gastei|foi comprado|foi gasto) (?:do fornecedor|da fornecedora|d[oa]|de) (.+)', query)
    if not match:
        return None
    supplier = match.group(1)
    if re.search(r'\b(?:filial|obra|produto|nos|nas|no|na|em|entre|desde|ate|durante|por|ultimos|ultimas|periodo|e liste)\b', supplier):
        return None
    return {**plan_from_fields([]), 'database': 'LANCAMENTOS', 'operation': 'somar',
            'amount_field': 'TOTAL LANCAMENTO',
            'filters': [{'field': 'FORNECEDOR', 'operator': 'supplier_words', 'value': supplier}]}


def record_fields(record, columns, selected_fields):
    """Select the same meaningful fields used in the existing record summary."""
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
        if name == 'Title' and str(value).startswith('WA-'):
            continue
        values.append((column, value))
        if not selected_fields and len(values) >= 5:
            break
    return values


def record_text(record, columns, selected_fields):
    label = f"ID {record.get('Id') or record.get('ID')}"
    values = [f"{column['name']} {str(value)[:10] if column['type'] == 'DateTime' else str(value)[:150]}"
              for column, value in record_fields(record, columns, selected_fields)]
    if record.get('Attachments'):
        values.append('com anexo')
    return label + (' — ' + ' · '.join(values) if values else '')


TABLE_LABELS = {'TIPODOCUMENTO': 'Tipo de documento', 'PESSOARELACIONADA': 'Pessoa relacionada',
                'NUMCONTRATO': 'Contrato', 'FORNECEDOR': 'Fornecedor', 'PRODUTO': 'Produto',
                'STATUS': 'Status', 'FILIAL': 'Filial', 'DATA': 'Data', 'VALOR': 'Valor', 'Title': 'Título'}


def table_label(column):
    return TABLE_LABELS.get(column['name'], column['name'])


def record_cell(column, value, selected_fields):
    if value in (None, '', []):
        return 'Sem informação'
    if not selected_fields and column['name'] == 'Title' and str(value).startswith('WA-'):
        return '—'
    text = display_field(column, value)
    if not selected_fields and len(text) > 150:
        return text[:147] + '…'
    return text


def wants_record_table(event, count, text_length=0):
    question = str(event.get('text') or '')
    if re.search(r'\b(?:em texto(?: simples)?|sem (?:imagem|imagens|tabela)|para copiar)\b', question, re.I):
        return False
    return count >= 3 or (count >= 2 and text_length >= 240) or bool(
        count and re.search(r'\b(?:tabela|em imagem|em foto)\b', question, re.I))


def record_listing(records, columns, selected_fields, event, *, numbered=True, database_name=''):
    """Render real schema columns instead of reconstructing fields from prose."""
    labels = [record_text(record, columns, selected_fields) for record in records]
    if not wants_record_table(event, len(records), sum(map(len, labels))):
        return [f'{index}. {label}' if numbered else label for index, label in enumerate(labels, 1)]

    selected = {}
    if not selected_fields and normalize(database_name) == 'documentos':
        # The document list has dedicated business fields. Technical titles
        # such as WhatsApp request IDs are not useful in its document overview.
        for name in ('TIPODOCUMENTO', 'PESSOARELACIONADA', 'NUMCONTRATO', 'STATUS', 'FILIAL'):
            if name in columns:
                column = columns[name]
                selected[column['internal']] = column
    else:
        for record in records:
            for column, _ in record_fields(record, columns, selected_fields):
                selected.setdefault(column['internal'], column)
    if selected_fields:
        # Include explicitly requested fields even if the queried rows are
        # blank, so missing data is visible in the table.
        for field in selected_fields:
            column = resolve_column(columns, field)
            if column and column['name'] not in {'ID', 'Anexos', 'Tipo de item', 'Caminho do arquivo'}:
                selected.setdefault(column['internal'], column)
    has_attachment_field = any('Attachments' in record for record in records)
    heading = (['Opção'] if numbered else []) + ['ID'] + (['Base'] if database_name else []) + [table_label(column) for column in selected.values()]
    if has_attachment_field:
        heading.append('Anexo')
    rows = []
    for index, record in enumerate(records, 1):
        row = ([index] if numbered else []) + [record.get('Id') or record.get('ID')] + ([database_name] if database_name else [])
        row.extend(record_cell(column, record.get(internal), selected_fields) for internal, column in selected.items())
        if has_attachment_field:
            row.append('Sim' if record.get('Attachments') else 'Não' if 'Attachments' in record else 'Sem informação')
        rows.append(row)
    return [markdown_table(heading, rows)]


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


def source_snapshot(client, item):
    data = client._request('GET', base_endpoint(item),
                           params={'$select': 'ItemCount,LastItemModifiedDate,LastItemDeletedDate'})
    count = data.get('ItemCount')
    if type(count) is not int or 'LastItemModifiedDate' not in data or 'LastItemDeletedDate' not in data:
        raise ValueError('Não consegui conferir a integridade da leitura da base. Não posso confirmar um total.')
    return count, data['LastItemModifiedDate'], data['LastItemDeletedDate']


def decimal_text(value, money=False):
    decimals = 2 if money else max(2, -value.normalize().as_tuple().exponent)
    formatted = format(value, f',.{decimals}f').translate(str.maketrans(',.', '.,'))
    return 'R$ ' + formatted if money else formatted


def display_field(column, value):
    if value in (None, ''):
        return 'Sem informação'
    if column['type'] == 'DateTime':
        try:
            if column['name'] in {'Created', 'Modified'}:
                timestamp = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
                if timestamp.tzinfo:
                    timestamp = timestamp.astimezone(ZoneInfo('America/Sao_Paulo'))
                return timestamp.strftime('%d/%m/%Y às %H:%M')
            return date.fromisoformat(str(value)[:10]).strftime('%d/%m/%Y')
        except ValueError:
            return str(value)
    if column['name'] != 'ID' and column['type'] in {'Number', 'Currency', 'Integer', 'Counter'}:
        amount = number(value)
        if amount is not None:
            return decimal_text(amount, column['type'] == 'Currency' or 'valor' in normalize(column['name']) or 'frete' in normalize(column['name']))
    return str(value)


def markdown_table(labels, values):
    def cell(value):
        return str(value if value is not None else '').replace('|', r'\|').replace('\n', '<br>')
    return '\n'.join(['| ' + ' | '.join(map(cell, labels)) + ' |',
                      '| ' + ' | '.join('---' for _ in labels) + ' |',
                      *['| ' + ' | '.join(map(cell, row)) + ' |' for row in values]])


def verified_aggregate(client, item, columns, plan):
    """Calculate from a complete live read, never from search previews or model arithmetic."""
    operation = plan['operation']
    if plan.get('query'):
        raise ValueError('Para confirmar o cálculo, preciso de filtros por campo da base, pois uma busca livre pode misturar registros.')
    if item['library'] and item['count'] > 10000 and not plan.get('record_id'):
        raise ValueError('A biblioteca é extensa. Não consegui verificar todos os registros para calcular um total.')

    required = {'ID': columns['ID']}
    def require(name):
        column = resolve_column(columns, name)
        if not name or not column:
            raise ValueError(f"Não encontrei o campo {name or 'numérico'} em {item['name']}.")
        required[column['name']] = column
        return column

    filters = [(require(rule['field']), rule['operator'], rule['value']) for rule in plan.get('filters', [])]
    grouping = [require(name) for name in plan.get('group_fields', [])]
    launch_total = normalize(item['name']) == 'lancamentos' and normalize(plan.get('amount_field')) in {
        'total lancamento', 'valor total', 'total'}
    amount = None
    quantity = False
    money = False
    if operation != 'contar':
        if launch_total:
            quantity_column, price_column, freight_column = [require(name) for name in ('QUANTIDADE', 'VALOR UNITÁRIO', 'FRETE')]
            money = True
        else:
            amount = require(plan.get('amount_field'))
            quantity = normalize(amount['name']) in {'quantidade', 'qtd', 'qtde'}
            money = amount['type'] == 'Currency' or 'valor' in normalize(amount['name']) or 'frete' in normalize(amount['name'])
    unit = None
    if plan.get('unit_field'):
        unit = require(plan['unit_field'])
    elif quantity:
        for name in ('UN', 'UNIDADE', 'UNIDADE MEDIDA', 'UNIDADE DE MEDIDA'):
            if any(normalize(column['name']) == normalize(name) for column in columns.values()):
                unit = require(name)
                break

    listed_columns = []
    if plan.get('include_records'):
        defaults = ['ID', 'DATA', 'FORNECEDOR', 'FILIAL', 'PRODUTO', 'QUANTIDADE', 'UN', 'VALOR UNITÁRIO', 'FRETE'] if normalize(item['name']) == 'lancamentos' else ['ID', *[name for name in columns if name != 'ID'][:5]]
        requested = plan.get('columns') or defaults
        listed_columns = [require(name) for name in requested if not (
            normalize(item['name']) == 'lancamentos' and normalize(name) in {'total lancamento', 'valor total', 'total'})]
        if normalize(item['name']) == 'lancamentos':
            quantity_column, price_column, freight_column = [require(name) for name in ('QUANTIDADE', 'VALOR UNITÁRIO', 'FRETE')]

    for attempt in range(2):
        initial = source_snapshot(client, item)
        raw = rows(client, item, required, plan)
        final = source_snapshot(client, item)
        if initial == final and (plan.get('record_id') or len(raw) == final[0]):
            break
    else:
        raise ValueError('A base mudou durante a consulta ou a leitura ficou incompleta. Não posso confirmar o total agora.')
    if any(column['internal'] not in record for record in raw for column in required.values()):
        raise ValueError('Alguns campos necessários não foram retornados pela base. Não posso confirmar o cálculo.')

    def check(record, column, operator, expected):
        actual = record.get(column['internal'])
        if actual in (None, ''):
            return None
        if column['type'] == 'DateTime':
            try:
                actual_date, expected_date = date.fromisoformat(str(actual)[:10]), date.fromisoformat(str(expected)[:10])
            except ValueError:
                return None
            return {'eq': actual_date == expected_date, 'contains': actual_date == expected_date,
                    'gte': actual_date >= expected_date, 'lte': actual_date <= expected_date}[operator]
        if operator in {'gte', 'lte'}:
            actual_value, expected_value = number(actual), number(expected)
            if actual_value is None or expected_value is None:
                return None
            return actual_value >= expected_value if operator == 'gte' else actual_value <= expected_value
        return matches_filter(actual, expected, operator)

    selected = []
    uncertain = 0
    for record in raw:
        checks = [check(record, *rule) for rule in filters]
        if False in checks:
            continue
        if None in checks:
            uncertain += 1
        else:
            selected.append(record)

    for column, operator, expected in filters:
        if normalize(column['name']) == 'fornecedor' and operator in {'contains', 'supplier_words'} and not any(group == column for group in grouping):
            names = sorted({str(record[column['internal']]) for record in selected}, key=normalize)
            if len({normalize(name) for name in names}) > 1:
                raise ValueError('Encontrei mais de um fornecedor com esse nome: ' + ', '.join(names[:10]) +
                                 '. Informe qual deseja ou solicite a soma agrupada por fornecedor.')

    def line_total(record):
        q = number(record[quantity_column['internal']])
        price = number(record[price_column['internal']])
        freight_raw = record[freight_column['internal']]
        freight = Decimal(0) if freight_raw in (None, '') else number(freight_raw)
        if q is None or price is None or freight is None:
            return None
        return (q * price + freight).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)

    values = []
    missing = 0
    used_assumption = 0
    unit_totals = defaultdict(lambda: [Decimal(0), 0])
    groups = defaultdict(list)
    for record in selected:
        value = Decimal(1) if operation == 'contar' else line_total(record) if launch_total else number(record[amount['internal']])
        if value is None:
            missing += 1
            continue
        if quantity or unit:
            actual = unit_key(record.get(unit['internal'])) if unit else ''
            if not actual and plan.get('assume_missing_unit'):
                actual = unit_key(plan['assume_missing_unit'])
                used_assumption += 1
            unit_totals[actual][0] += value
            unit_totals[actual][1] += 1
        key = tuple(str(record[column['internal']] if record[column['internal']] not in (None, '') else 'Sem informação') for column in grouping)
        groups[key].append(value)
        values.append(value)

    if (sum((sum(group, Decimal(0)) for group in groups.values()), Decimal(0)) != sum(values, Decimal(0))
            or sum(map(len, groups.values())) != len(values)):
        raise RuntimeError('Aggregate reconciliation failed')

    warnings = []
    if uncertain:
        warnings.append(f'{uncertain} registro(s) com campos de filtro ausentes ou inválidos podem afetar o resultado; o cálculo usa somente os registros confirmados.')
    if missing:
        warnings.append(f'{missing} registro(s) do conjunto filtrado têm valor numérico ausente ou inválido; o resultado é parcial.')
    if quantity or unit:
        labels = [f'{name or "sem unidade registrada"} ({decimal_text(total)}; {count} registro(s))'
                  for name, (total, count) in sorted(unit_totals.items())]
        if len(unit_totals) > 1 or '' in unit_totals or not unit:
            warnings.append('Foram somadas todas as quantidades numéricas; há unidades diferentes ou ausentes. ' +
                            ('Composição: ' + '; '.join(labels) + '.' if labels else 'Unidade de medida não confirmada.'))
        if used_assumption:
            warnings.append(f'{used_assumption} registro(s) sem unidade considerados como {plan["assume_missing_unit"]}, por sua orientação.')
    title = f'*{item["name"]} — cálculo conferido*' if not uncertain and not missing else f'*{item["name"]} — cálculo parcial*'
    criteria = '; '.join(f'{column["name"]} { {"eq": "=", "contains": "contém", "supplier_words": "corresponde a", "gte": "≥", "lte": "≤"}[operator]} {display_field(column, expected)}'
                         for column, operator, expected in filters)
    lines = [title]
    if warnings:
        lines.append('*Atenção:* ' + ' '.join(warnings))
    if criteria:
        lines.append('Filtros: ' + criteria + '.')
    if (quantity or unit) and len(unit_totals) == 1 and '' not in unit_totals:
        lines.append('Unidade considerada: ' + next(iter(unit_totals)) + '.')
    lines.append(f'{len(selected)} registro(s) encontrados; {len(values)} considerado(s) no cálculo. ' +
                 ('Registro relido na fonte.' if plan.get('record_id') else 'Fonte lida integralmente.'))
    if not values:
        lines.append('Nenhum valor confirmado para calcular.' if operation != 'contar' else 'Quantidade de registros: 0.')
        return text_messages('\n'.join(lines))

    def compute(numbers):
        if operation in {'contar', 'somar'}:
            return sum(numbers, Decimal(0))
        if operation == 'media':
            return sum(numbers, Decimal(0)) / len(numbers)
        return min(numbers) if operation == 'minimo' else max(numbers)

    def display(value):
        return str(int(value)) if operation == 'contar' else decimal_text(value, money)

    measure = 'Registros' if operation == 'contar' else 'Total do lançamento' if launch_total else amount['name']
    if grouping:
        labels = [column['name'] for column in grouping]
        entries = [[*key, display(compute(group)), len(group)] for key, group in sorted(groups.items())]
        lines.append(markdown_table([*labels, measure, 'Registros considerados'], entries))
    result_label = {'contar': 'Quantidade de registros', 'somar': f'Soma de {measure}', 'media': f'Média de {measure}',
                    'minimo': f'Mínimo de {measure}', 'maximo': f'Máximo de {measure}'}[operation]
    lines.append(f'*{result_label}: {display(compute(values))}*')
    if plan.get('target_unit') and unit_totals:
        target = unit_key(plan['target_unit'])
        if target in unit_totals:
            total, count = unit_totals[target]
            lines.append(f'Quantidade somada em {target}: {decimal_text(total)} ({count} registro(s)); o total numérico acima inclui todas as unidades.')
        else:
            lines.append(f'Nenhum registro com unidade {target} confirmada; a soma numérica inclui as unidades disponíveis.')
    if plan.get('include_records'):
        include_total = normalize(item['name']) == 'lancamentos'
        labels = [column['name'] for column in listed_columns] + (['Total do lançamento'] if include_total else [])
        details = []
        for record in selected[:100]:
            detail = [display_field(column, record[column['internal']]) for column in listed_columns]
            if include_total:
                total = line_total(record)
                detail.append(decimal_text(total, True) if total is not None else 'Não confirmado')
            details.append(detail)
        if plan.get('report_details') and not plan.get('columns') and 'QUANTIDADE' in labels and 'UN' in labels:
            quantity_index, unit_index = labels.index('QUANTIDADE'), labels.index('UN')
            labels[quantity_index] = 'Quantidade / unidade'
            labels.pop(unit_index)
            for detail in details:
                unit_value = detail[unit_index]
                detail[quantity_index] += '\n' + ('Sem unidade' if unit_value == 'Sem informação' else unit_value)
                detail.pop(unit_index)
        lines.append(markdown_table(labels, details))
        if len(selected) > len(details):
            lines.append(f'Exibindo {len(details)} de {len(selected)} registros; o cálculo usa o conjunto completo. Solicite a exportação para receber todos.')
    return text_messages('\n\n'.join(lines))


def attachment_terms(query):
    ignored = {'que', 'tiver', 'tenha', 'relacionados', 'relacionadas', 'relacionado', 'relacionada',
               'todos', 'todas', 'sobre', 'referente', 'referentes', 'pdf'}
    return [term for term in index_tokens(query) if term not in ignored]


def attachment_names(record, item):
    if item['library'] and record.get('FSObjType') == 0:
        return [str(record.get('FileLeafRef') or '')]
    files = record.get('AttachmentFiles') or []
    if isinstance(files, dict):
        files = files.get('results') or files.get('value') or []
    return sorted({str(file['FileName']) for file in files if isinstance(file, dict) and file.get('FileName')})


def attachment_metadata(candidate):
    item, record, columns, names = candidate
    values = [str(record.get(column['internal']) or '')[:1200] for column in columns.values()]
    return normalize(' '.join([item['name'], *values, *names]))[:12000]


def term_scores(terms, text):
    words = set(normalize(text).split())
    aliases = {'seguro': {'apolice', 'apolices'}, 'apolice': {'seguro', 'seguros'},
               'contrato': {'instrumento', 'contratual'}, 'comprovante': {'recibo'},
               'recibo': {'comprovante'}, 'boleto': {'cobranca'}, 'danfe': {'nfe', 'fiscal'}}
    scores = []
    for term in terms:
        if term in words:
            scores.append(1.0)
        elif len(term) >= 4 and any(word.startswith(term) for word in words):
            scores.append(0.95)
        elif aliases.get(term, set()) & words:
            scores.append(0.85)
        else:
            scores.append(max((SequenceMatcher(None, term, word).ratio() for word in words
                               if len(term) >= 4 and word[0] == term[0] and abs(len(word) - len(term)) <= 2), default=0.0))
    return scores


def attachment_content_text(attachment, deadline):
    """Inspect the original bytes locally, including PDF titles and scanned pages."""
    data = attachment.get('content')
    if not isinstance(data, bytes) or not data or len(data) > CONTENT_SIZE_LIMIT:
        return ''
    mime = str(attachment.get('mime_type') or '')
    extension = Path(str(attachment.get('filename') or '')).suffix.lower()

    def run(command, source, timeout=4):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return b''
        try:
            result = subprocess.run(command, input=source, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                    timeout=min(timeout, remaining), check=False)
            return result.stdout if result.returncode == 0 else b''
        except (OSError, subprocess.TimeoutExpired):
            return b''

    if extension == '.pdf' or mime == 'application/pdf':
        info = run(['pdfinfo', '-'], data, 2).decode('utf-8', errors='replace')
        title = '\n'.join(line.partition(':')[2].strip() for line in info.splitlines()
                          if line.startswith(('Title:', 'Subject:', 'Keywords:')))
        text = run(['pdftotext', '-f', '1', '-l', '20', '-layout', '-', '-'], data).decode('utf-8', errors='replace')
        if len(normalize(text)) < 50:
            image = run(['pdftoppm', '-f', '1', '-l', '1', '-scale-to', '1700', '-png', '-'], data, 3)
            if image:
                text += '\n' + run(['tesseract', 'stdin', 'stdout', '-l', 'por+eng'], image, 5).decode('utf-8', errors='replace')
        return (title + '\n' + text)[:40000].strip()
    if mime.startswith('image/') or extension in {'.jpg', '.jpeg', '.png', '.tif', '.tiff'}:
        return run(['tesseract', 'stdin', 'stdout', '-l', 'por+eng'], data, 5).decode('utf-8', errors='replace')[:40000]
    if extension in {'.txt', '.csv'} or mime.startswith('text/'):
        return data[:40000].decode('utf-8', errors='replace')
    if extension == '.docx':
        from xml.etree import ElementTree
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                if archive.getinfo('word/document.xml').file_size > 2 * 1024 * 1024:
                    return ''
                tree = ElementTree.fromstring(archive.read('word/document.xml'))
                return ' '.join(node.text or '' for node in tree.iter() if node.tag.endswith('}t'))[:40000]
        except (ValueError, KeyError, zipfile.BadZipFile, ElementTree.ParseError):
            return ''
    return ''


def candidate_key(candidate):
    item, record, _, _ = candidate
    return item['id'], int(record.get('Id') or record.get('ID'))


def preferred_attachment(candidate, preference, content=''):
    _, record, columns, names = candidate
    type_column = resolve_column(columns, 'TIPODOCUMENTO')
    document_type = record.get(type_column['internal']) if type_column else ''
    # A filename or extracted title can identify a contract even when the
    # record's document type was registered imprecisely.
    return all(score >= 0.85 for score in term_scores(index_tokens(preference),
                                                      ' '.join([str(document_type or ''), *names, content[:500]])))


def attachment_matches(client, candidates, plan, coverage):
    terms = attachment_terms(plan.get('query', ''))
    preference = plan.get('preferred_document_type')
    if not terms:
        return candidates, True, {}
    ranked = []
    for candidate in candidates:
        scores = term_scores(terms, attachment_metadata(candidate))
        ranked.append((scores, candidate))
    def quality(entry):
        scores, _ = entry
        return (sum(score >= 0.95 for score in scores), sum(score >= 0.8 for score in scores), sum(scores))
    ranked.sort(key=quality, reverse=True)
    downloaded = {}
    evidence = {}
    exact = [(scores, candidate) for scores, candidate in ranked if min(scores) >= 0.95]
    if not exact:
        # Search the most relevant files when metadata and file names alone
        # do not establish a match. A partial record is only a lead.
        plausible = [entry for entry in ranked if max(entry[0]) >= 0.8]
        preferred_leads = [entry for entry in ranked if preference and preferred_attachment(entry[1], preference)]
        to_inspect = plausible or preferred_leads or (ranked if len(ranked) <= CONTENT_RECORD_LIMIT else [])
        deadline = time.monotonic() + CONTENT_TIME_LIMIT
        inspected = set()
        for scores, candidate in to_inspect[:CONTENT_RECORD_LIMIT]:
            if time.monotonic() >= deadline:
                break
            item, record, _, _ = candidate
            key = candidate_key(candidate)
            try:
                files = item_attachments(client, item, record)
                downloaded[key] = files
                contents = []
                for file in files:
                    if time.monotonic() >= deadline:
                        break
                    text = attachment_content_text(file, deadline)
                    if text:
                        contents.append(text)
                if contents:
                    evidence[key] = '\n'.join(contents)
                    inspected.add(key)
            except Exception as exc:
                logging.getLogger(__name__).warning('whatsapp_attachment_content_failed type=%s', type(exc).__name__)
        coverage['content_partial'] = True
        coverage['content_examined'] = len(inspected)
        coverage['content_matches'] = {candidate_key(candidate): [term for term, before, after in zip(
            terms, scores, term_scores(terms, evidence[candidate_key(candidate)])) if before < 0.8 and after >= 0.8]
            for scores, candidate in ranked if candidate_key(candidate) in evidence}
        ranked = [(term_scores(terms, attachment_metadata(candidate) + ' ' + evidence.get(candidate_key(candidate), '')), candidate)
                  for _, candidate in ranked]
        ranked.sort(key=quality, reverse=True)
        exact = [(scores, candidate) for scores, candidate in ranked if min(scores) >= 0.95]
    selected = exact or [(scores, candidate) for scores, candidate in ranked if min(scores) >= 0.8]
    if not selected:
        # Return only materially correlated alternatives, not arbitrary files
        # sharing a single generic word with a multi-term request.
        selected = [(scores, candidate) for scores, candidate in ranked
                    if sum(score >= 0.8 for score in scores) >= max(2, (len(terms) * 2 + 2) // 3)]
    exact_match = bool(exact)
    if preference and selected:
        preferred = [entry for entry in selected if preferred_attachment(entry[1], preference, evidence.get(candidate_key(entry[1]), ''))]
        if preferred:
            # A specific document-topic term in the registered type is also
            # meaningful evidence, even when another result is a contract.
            other_topic = []
            for entry in selected:
                _, record, columns, _ = entry[1]
                type_column = resolve_column(columns, 'TIPODOCUMENTO')
                label = record.get(type_column['internal']) if type_column else ''
                if entry not in preferred and len(terms) > 1 and any(score >= 0.95 for score in term_scores(terms, label)):
                    other_topic.append(entry)
            selected = [*preferred, *other_topic]
            if other_topic:
                coverage['alternative_type'] = True
        else:
            exact_match = False
            coverage['alternative_type'] = True
    return [candidate for _, candidate in selected], exact_match, downloaded


def candidate_messages(candidates, coverage, exact, *, operation, event, automatic=False):
    label = 'Encontrei estes registros' if exact else 'Encontrei opções semelhantes'
    lines = [label + ':']
    options = []
    use_table = wants_record_table(event, len(candidates), sum(len(record_text(record, columns, [])) for _, record, columns, _ in candidates))
    entries = []
    for position, (item, record, columns, names) in enumerate(candidates, 1):
        identifier = int(record.get('Id') or record.get('ID'))
        options.append({'database': item['name'], 'id': identifier})
        found_in_content = coverage.get('content_matches', {}).get((item['id'], identifier), [])
        if use_table:
            description = '\n'.join(f'{table_label(column)}: {record_cell(column, value, [])}'
                                   for column, value in record_fields(record, columns, []))
            if found_in_content:
                description += '\nReferências no conteúdo: ' + ', '.join(found_in_content)
            file_list = '\n'.join(names[:5]) or 'Nenhum localizado'
            if len(names) > 5:
                file_list += f'\n+ {len(names) - 5} arquivo(s)'
            entries.append([position, item['name'], identifier, description, file_list])
        else:
            lines.append(f"{position}. *{item['name']}* · {record_text(record, columns, [])}")
            if names:
                lines.append('   Arquivos: ' + ', '.join(names[:5]))
            if found_in_content:
                lines.append('   Referências no conteúdo: ' + ', '.join(found_in_content))
    if use_table:
        lines.append(markdown_table(['Opção', 'Base', 'ID', 'Dados do registro', 'Arquivos'], entries))
    if coverage['errors'] or coverage['bases'] != coverage['indexed_bases']:
        lines.append('A cobertura da pesquisa ainda está sendo atualizada.')
    if coverage.get('content_partial'):
        if coverage.get('content_examined'):
            lines.append(f'Examinei o conteúdo de {coverage["content_examined"]} registro(s) mais provável(is). Outros arquivos podem conter referências semelhantes.')
        else:
            lines.append('A pesquisa de conteúdo não cobriu todos os arquivos.')
    if coverage.get('alternative_type'):
        lines.append('Os registros correspondem ao assunto, mas o tipo cadastrado ou o nome do arquivo pode ser diferente do termo solicitado.')
    if not automatic and (len(options) > 1 or not exact):
        lines.append('Responda com o número da opção desejada.')
    messages = text_messages('\n'.join(lines))
    messages[0]['_lookup_candidates'] = options
    if len(options) == 1 and (exact or automatic):
        messages[0]['_resolved_record'] = options[0]
    return messages


def deliver_attachment_options(client, candidates, coverage, exact, downloaded, plan, event, root):
    if not candidates:
        message = 'Não encontrei anexos com correspondência suficiente nos registros consultados.'
        if coverage.get('content_partial') or coverage.get('errors') or coverage.get('bases') != coverage.get('indexed_bases'):
            message += ' A pesquisa por conteúdo não foi integral. Outros arquivos podem conter o assunto.'
        return text_messages(message)
    operation = plan['operation']
    if len(candidates) > AUTO_ATTACHMENT_OPTIONS and not (plan.get('all_attachments') and exact):
        shown = candidates[:plan.get('limit', 10)]
        messages = candidate_messages(shown, coverage, exact, operation=operation, event=event)
        if len(shown) != len(candidates):
            messages.append({'type': 'text', 'text': f'Exibindo {len(shown)} de {len(candidates)} opções encontradas.'})
        return messages
    directory = Path(root) / hashlib.sha256(f"{event['sender']}:{event['message_id']}".encode()).hexdigest()
    documents = []
    missing = []
    delivered = []
    for position, candidate in enumerate(candidates, 1):
        item, record, columns, names = candidate
        identifier = candidate_key(candidate)[1]
        try:
            files = downloaded.get(candidate_key(candidate))
            if files is None:
                files = item_attachments(client, item, record)
            if plan.get('attachment_names'):
                expected = set(plan['attachment_names'])
                files = [file for file in files if file.get('filename') in expected]
            if not files:
                missing.append(f"{item['name']} · ID {identifier}")
            names = [str(file.get('filename') or 'anexo') for file in files]
            for file in files:
                try:
                    message = stage_attachment(file, identifier, directory / item['id'], validate_document_pdf)
                    message['caption'] = f"{item['name']} · ID {identifier} · Opção {position}/{len(candidates)}"
                    documents.append(message)
                except Exception as exc:
                    logging.getLogger(__name__).warning('whatsapp_database_attachment_failed type=%s', type(exc).__name__)
                    missing.append(f"{item['name']} · ID {identifier} · {file.get('filename') or 'anexo'}")
        except Exception as exc:
            logging.getLogger(__name__).warning('whatsapp_database_attachment_failed type=%s', type(exc).__name__)
            missing.append(f"{item['name']} · ID {identifier}")
        delivered.append((item, record, columns, names))
    messages = candidate_messages(delivered, coverage, exact, operation=operation, event=event, automatic=True)
    if documents:
        messages[0]['text'] = f'Encontrei {len(documents)} anexo(s) em {len(candidates)} opção(ões). Seguem os arquivos originais.\n\n' + messages[0]['text']
    else:
        messages[0]['text'] = 'Encontrei os registros, mas não consegui baixar os anexos.\n\n' + messages[0]['text']
    if missing:
        messages.append({'type': 'text', 'text': 'Anexos indisponíveis: ' + '; '.join(missing)})
    return [*messages, *documents]


def live_attachment_lookup(client, item, columns, plan, event, root):
    records = filter_records(rows(client, item, columns, {**plan, 'include_attachment_names': True}), columns, plan)
    downloadable = [record for record in records if record.get('Attachments') or
                    (item['library'] and record.get('FSObjType') == 0)]
    coverage = {'bases': 1, 'indexed_bases': 1, 'errors': 0}
    candidates = [(item, record, columns, attachment_names(record, item)) for record in downloadable]
    # When a list does not support AttachmentFiles expansion, use its index
    # and live names of the records most likely to contain the file.
    missing = [candidate for candidate in candidates if not candidate[3]]
    if missing and not item['library']:
        terms = attachment_terms(plan.get('query', ''))
        hits, _, _ = search_index(client, ' '.join(terms), base_ids=(item['id'],), limit=40,
                                  require_files=True, allow_partial=True) if terms else ([], False, {})
        indexed_ids = {hit['item_id'] for hit in hits}
        missing.sort(key=lambda candidate: (candidate_key(candidate)[1] in indexed_ids,
                                           sum(term_scores(terms, attachment_metadata(candidate)))), reverse=True)
        for candidate in missing[:40]:
            try:
                candidate[3].extend(sorted(client.get_attachment_names(candidate_key(candidate)[1], item['name'])))
            except Exception as exc:
                logging.getLogger(__name__).warning('whatsapp_database_candidate_failed type=%s', type(exc).__name__)
                coverage['errors'] += 1
        if len(missing) > 40:
            coverage['errors'] += 1
    candidates, exact, downloaded = attachment_matches(client, candidates, plan, coverage)
    if not candidates and plan.get('search_other_bases') and attachment_terms(plan.get('query', '')):
        return indexed_lookup(client, catalog(client), {**plan, 'search_other_bases': False}, event, root)
    return deliver_attachment_options(client, candidates, coverage, exact, downloaded, plan, event, root)


def indexed_lookup(client, items, plan, event, root, *, base_ids=()):
    operation = plan['operation']
    attachment_operation = operation in {'anexos', 'analisar'}
    query = ' '.join(attachment_terms(plan.get('query', ''))) if attachment_operation else plan.get('query')
    hit_limit = 40 if attachment_operation else max(10, min(40, plan.get('limit', 10) * 2))
    hits, exact, coverage = search_index(client, query, base_ids=base_ids, limit=hit_limit,
                                         require_files=attachment_operation, allow_partial=attachment_operation)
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
            if not attachment_operation and exact and not all(word in live_text for word in index_tokens(plan.get('query'))):
                continue
            candidates.append((item, record, columns, names))
        except Exception as exc:
            logging.getLogger(__name__).warning('whatsapp_database_candidate_failed type=%s', type(exc).__name__)
        if not attachment_operation and len(candidates) >= plan.get('limit', 10):
            break
    if attachment_operation:
        if len(hits) >= hit_limit:
            coverage['errors'] += 1
        candidates, exact, downloaded = attachment_matches(client, candidates, plan, coverage)
        return deliver_attachment_options(client, candidates, coverage, exact, downloaded, plan, event, root)
    if not candidates:
        return text_messages('Não encontrei registros correspondentes nas bases consultadas. Posso pesquisar por outro termo ou nome de arquivo.')
    return candidate_messages(candidates, coverage, exact, operation=operation, event=event)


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
        heading = f"*Campos da base {item['name']}*"
        if wants_record_table(event, len(columns)):
            return text_messages(heading + '\n' + markdown_table(['Campo', 'Tipo'], [
                [field['name'], field['type']] for field in columns.values()]))
        return text_messages(heading + '\n' + '\n'.join(f"• {field['name']} ({field['type']})" for field in columns.values()))
    if operation in AGGREGATES:
        return verified_aggregate(client, item, columns, plan)
    if operation == 'historico_precos':
        from whatsapp_price_history import historical_prices
        return historical_prices(client, item, columns, plan, event)
    if item['library'] and item['count'] > 10000 and not plan.get('record_id') and plan.get('query') and operation in {'buscar', 'anexos', 'analisar'}:
        return indexed_lookup(client, items, plan, event, root, base_ids=(item['id'],))
    if operation in {'anexos', 'analisar'}:
        return live_attachment_lookup(client, item, columns, plan, event, root)
    records, exact = query_records(client, item, columns, plan)
    if not records:
        if plan.get('query') and operation in {'buscar', 'anexos', 'analisar'}:
            return indexed_lookup(client, items, plan, event, root, base_ids=(item['id'],))
        return text_messages(f"Não encontrei registros em {item['name']} com os dados solicitados.")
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
    label = f"Encontrei {len(records)} registro(s) em {item['name']}." if exact else f"Registros semelhantes em {item['name']}:"
    shown = records if exact and event.get('report_all_records') else records[:plan.get('limit', 10)]
    lines = [label, *record_listing(shown, columns, plan.get('columns', []), event, database_name=item['name'])]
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

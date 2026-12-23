"""Chronological purchase-price comparisons backed by a complete SharePoint read."""
from __future__ import annotations

import logging
import re
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from difflib import SequenceMatcher
from zoneinfo import ZoneInfo

from whatsapp_catalog_recommendations import normalize, unit_key
from whatsapp_tables import render_table


def price_history_requested(question):
    query = normalize(question)
    if re.search(r'\b(crie|cadastre|registre|edite|altere|baixe|exclua|mercado|internet|web|google)\b', query):
        return False
    price = re.search(r'\b(precos?|valor unitario|cotacao|orcamento|compras?)\b', query)
    comparison = re.search(r'\b(compare|comparar|comparacao|historico|menor|mais barato|melhor preco|'
                           r'ultimas compras|compras anteriores|preco bom|precos bons|evolucao|ao longo do tempo)\b', query)
    previous_price = re.search(r'\b(prec[o]s?|valor unitario|cotacao|orcamento)\b', query) and re.search(r'\b(ja pagamos|ja comprei)\b', query)
    return bool(price and (comparison or previous_price))


def complete_price_plan(plan, lines, question, previous=None):
    from whatsapp_database import explicit_period, number

    plan = {**plan, 'database': 'LANCAMENTOS', 'operation': 'historico_precos', 'query': '', 'record_id': None}
    # Product/category clues are applied by matching each extracted item to
    # actual registered descriptions, not by invented SharePoint columns.
    filters = [rule for rule in plan.get('filters', []) if normalize(rule['field']) not in
               {'produto', 'familia', 'categoria', 'grupo', 'grupo produto', 'familia produto'}]
    query = normalize(question)
    if re.search(r'\b(?:orcamento|cotacao)\b', query) and re.search(r'\b(?:todas as compras|todo o historico)\b', query) and not re.search(r'\b(?:compras do fornecedor|compras da fornecedora)\b', query):
        filters = [rule for rule in filters if normalize(rule['field']) != 'fornecedor']
    branch = re.search(r'\bfilial\s+(\d{1,4})\b', query)
    if branch:
        filters = [rule for rule in filters if normalize(rule['field']) != 'filial']
        filters.append({'field': 'FILIAL', 'operator': 'contains', 'value': branch.group(1).zfill(3)})
    period = explicit_period(question)
    if period:
        filters = [rule for rule in filters if normalize(rule['field']) != 'data']
        filters.extend({'field': 'DATA', 'operator': operator, 'value': value}
                       for operator, value in zip(('gte', 'lte'), period))
    elif re.search(r'\b(?:mesmo|nesse|neste) periodo\b', query):
        old_dates = [rule for rule in (previous or {}).get('filters', []) if normalize(rule['field']) == 'data']
        if old_dates:
            filters = [rule for rule in filters if normalize(rule['field']) != 'data'] + old_dates
        elif not any(normalize(rule['field']) == 'data' for rule in filters):
            raise ValueError('Não consegui confirmar o período solicitado para este histórico.')
    elif re.search(r'\b(todas as compras|ate agora|desde o inicio|todo o historico)\b', query) and not re.search(r'\d{2}/\d{2}/\d{4}', question):
        # An explicit all-history request must not inherit a previous window.
        filters = [rule for rule in filters if normalize(rule['field']) != 'data']
        if 'ate agora' in query:
            filters.append({'field': 'DATA', 'operator': 'lte',
                            'value': datetime.now(ZoneInfo('America/Sao_Paulo')).date().isoformat()})
    prices = []
    for line in lines:
        product = str(line.get('product') or '').strip()
        if not product:
            continue
        quote_price = number(line.get('unit_price'))
        quantity = number(line.get('quantity'))
        prices.append({'product': product, 'unit': str(line.get('unit') or ''),
                       'unit_price': str(quote_price) if quote_price is not None and quote_price > 0 else None,
                       'quantity': str(quantity) if quantity is not None and quantity > 0 else None})
    if not prices and plan.get('price_items'):
        prices = plan['price_items']
    if not prices:
        raise ValueError('Não consegui identificar os produtos para comparar com o histórico.')
    return {**plan, 'filters': filters, 'price_items': prices}


def normalized_unit(value):
    key = unit_key(value)
    return {'quilograma': 'kg', 'quilogramas': 'kg', 'barras': 'barra', 'unidades': 'un'}.get(key, key)


def steel(value):
    return bool(re.search(r'\b(?:vergalh[a-z]*|ferro|ferragem|aco|ca\s*(?:50|60))\b', normalize(value)))


def diameter(value):
    text = str(value).casefold()
    match = re.search(r'(?<![\d.,])(\d+(?:[.,]\d+)?)\s*mm\b', text)
    if not match and steel(value):
        match = re.search(r'\bca\s*[-]?\s*(?:50|60)\s+(\d+(?:[.,]\d+)?)\b', text) or re.search(
            r'\bvergalh[aã]o\s+(\d+[.,]\d+)\b', text)
    return Decimal(match.group(1).replace(',', '.')) if match else None


def steel_properties(value):
    text = normalize(value)
    grade = re.search(r'\bca\s*(50|60)\b', text)
    form = ('cortado/dobrado' if re.search(r'\b(cort[a-z]*|dobr[a-z]*)\b', text) else
            'estribo' if 'estribo' in text else 'reto/barra' if re.search(r'\b(ret[oa]|barra)\b', text) else '')
    length = re.search(r'\b(\d+(?:[.,]\d+)?)\s*m\b', str(value).casefold())
    return grade.group(1) if grade else '', form, Decimal(length.group(1).replace(',', '.')) if length else None


def product_match(requested, registered):
    wanted, actual = normalize(requested), normalize(registered)
    if not wanted or not actual:
        return None
    if wanted == actual:
        return 'Mesmo cadastro'
    if steel(requested) and steel(registered):
        requested_diameter, registered_diameter = diameter(requested), diameter(registered)
        if requested_diameter is not None and registered_diameter != requested_diameter:
            return None
        if requested_diameter is None and wanted not in {'ferragem', 'ferro', 'vergalhao', 'aco', 'vergalhoes'}:
            return None
        a, b = steel_properties(requested), steel_properties(registered)
        if requested_diameter and all(a) and a == b:
            return 'Especificação correspondente'
        differences = []
        for label, left, right in zip(('classe', 'apresentação', 'comprimento'), a, b):
            if left and right and left != right:
                differences.append(f'{label} diferente')
            elif left and not right:
                differences.append(f"{label} não {'confirmada' if label in {'classe', 'apresentação'} else 'confirmado'}")
        return 'Referência semelhante' + (': ' + ', '.join(differences) if differences else '')
    wanted_numbers = re.findall(r'\d+(?:[.,]\d+)?', str(requested))
    actual_numbers = re.findall(r'\d+(?:[.,]\d+)?', str(registered))
    if wanted_numbers and actual_numbers and wanted_numbers != actual_numbers:
        return None
    terms = set(wanted.split()) - {'de', 'da', 'do', 'com', 'para', 'e'}
    candidate_terms = set(actual.split())
    if terms and terms <= candidate_terms:
        return 'Referência semelhante'
    if terms & candidate_terms and SequenceMatcher(None, wanted, actual).ratio() >= 0.8:
        return 'Referência semelhante'
    return None


def historical_prices(client, item, columns, plan, event):
    from whatsapp_database import (rows, source_snapshot, decimal_text, display_field,
                                  matches_filter, number, markdown_table, text_messages)

    labels = ['ID', 'DATA', 'PRODUTO', 'FORNECEDOR', 'FILIAL', 'QUANTIDADE', 'UN', 'VALOR UNITÁRIO', 'TIPO TRANSAÇÃO']
    if any(name not in columns for name in labels):
        raise ValueError('Não consegui confirmar todos os campos necessários do histórico de compras.')
    names = {name: columns[name]['internal'] for name in labels}
    required = {name: columns[name] for name in labels}
    for _ in range(2):
        before = source_snapshot(client, item)
        raw = rows(client, item, required, {'record_id': None, 'query': '', 'columns': []})
        after = source_snapshot(client, item)
        if before == after and len(raw) == after[0]:
            break
    else:
        raise ValueError('A leitura do histórico ficou incompleta ou a base mudou durante a consulta. Não posso confirmar o menor preço.')
    if any(key not in row for row in raw for key in names.values()):
        raise ValueError('A fonte não devolveu todos os campos do histórico. Não posso confirmar o menor preço.')

    filters = plan.get('filters', [])
    branch_filters = [rule for rule in filters if normalize(rule['field']) == 'filial']
    known_branches = set()
    scoped = []
    unknown_dates = []
    for row in raw:
        # Revenue entries are not historical purchases. Missing transaction
        # types remain visible with an explicit uncertainty notice.
        if normalize(row[names['TIPO TRANSAÇÃO']]) not in {'custo', 'despesa', ''}:
            continue
        if branch_filters:
            branch = normalize(row[names['FILIAL']])
            if not all((branch.split()[0] == normalize(rule['value']) if branch and normalize(rule['value']).isdigit()
                        else matches_filter(row[names['FILIAL']], rule['value'], rule['operator'])) for rule in branch_filters):
                continue
            known_branches.add(str(row[names['FILIAL']]))
        scoped.append(row)
    if branch_filters and len({normalize(name) for name in known_branches}) > 1:
        raise ValueError('A filial informada corresponde a mais de um cadastro: ' + ', '.join(sorted(known_branches)) + '. Qual deles deseja consultar?')

    other_filters = [rule for rule in filters if normalize(rule['field']) not in {'filial', 'produto'}]
    for rule in other_filters:
        if normalize(rule['field']) not in {'data', 'fornecedor', 'tipo transacao'}:
            raise ValueError(f"Não consegui confirmar o filtro {rule['field']} para o histórico de preços.")
    selected = []
    for row in scoped:
        valid = True
        unknown = False
        for rule in other_filters:
            field = next(name for name in labels if normalize(name) == normalize(rule['field']))
            actual = row[names[field]]
            if field == 'DATA':
                try:
                    actual_date = date.fromisoformat(str(actual)[:10])
                    expected_date = date.fromisoformat(str(rule['value'])[:10])
                except ValueError:
                    unknown = True
                    continue
                valid &= {'eq': actual_date == expected_date, 'contains': actual_date == expected_date,
                          'gte': actual_date >= expected_date, 'lte': actual_date <= expected_date}[rule['operator']]
            else:
                valid &= matches_filter(actual, rule['value'], rule['operator'])
        if valid and unknown:
            unknown_dates.append(row)
        elif valid:
            selected.append(row)

    prices = plan.get('price_items') or []
    if not prices:
        raise ValueError('Qual produto deseja comparar com o histórico de compras?')
    scope_parts = []
    for rule in filters:
        field = normalize(rule['field'])
        value = rule['value']
        if field == 'filial' and len(known_branches) == 1:
            scope_parts.append('Filial ' + next(iter(known_branches)))
        elif field == 'data':
            try:
                value = date.fromisoformat(str(value)[:10]).strftime('%d/%m/%Y')
            except ValueError:
                pass
            scope_parts.append(('A partir de ' if rule['operator'] == 'gte' else 'Até ' if rule['operator'] == 'lte' else 'Data ') + str(value))
        else:
            scope_parts.append(f'{rule["field"]} {value}')
    scope = ' · '.join(scope_parts) or 'Todas as filiais e datas registradas'
    output = [{'type': 'text', 'text': f'*Histórico de preços de compras*\n{scope}\nBase LANCAMENTOS conferida integralmente ({len(raw)} registros). O mínimo é calculado por produto cadastrado e unidade.'}]
    question = str(event.get('text') or '')
    only_text = re.search(r'\b(?:em texto(?: simples)?|sem (?:imagem|imagens|tabela)|para copiar)\b', question, re.I)
    def price_text(value):
        # Preserve sub-cent unit prices; the minimum uses the original Decimal.
        return 'R$ ' + decimal_text(value)

    for requested in prices:
        description = requested['product']
        quote_price = number(requested.get('unit_price'))
        quote_unit = normalized_unit(requested.get('unit'))
        quote_amount = number(requested.get('quantity'))
        candidates = [(row, product_match(description, row[names['PRODUTO']])) for row in selected]
        candidates = [(row, relation) for row, relation in candidates if relation]
        uncertain_date_count = sum(bool(product_match(description, row[names['PRODUTO']])) for row in unknown_dates)
        if not candidates:
            output.append({'type': 'text', 'text': f"*{description}*\nNenhuma compra correspondente confirmada no período e na filial solicitados." +
                           (f' {uncertain_date_count} registro(s) semelhantes sem data válida não puderam ser incluídos.' if uncertain_date_count else '')})
            continue
        candidates.sort(key=lambda value: (str(value[0][names['DATA']] or '9999'), int(value[0][names['ID']])))
        groups = defaultdict(list)
        table_rows = []
        missing_units = invalid_prices = unknown_types = 0
        for index, (row, relation) in enumerate(candidates):
            product = str(row[names['PRODUTO']])
            unit = normalized_unit(row[names['UN']])
            amount = number(row[names['VALOR UNITÁRIO']])
            if not unit:
                missing_units += 1
            if not row[names['TIPO TRANSAÇÃO']]:
                unknown_types += 1
            if amount is None or amount <= 0:
                invalid_prices += 1
            if unit and amount is not None and amount > 0 and row[names['TIPO TRANSAÇÃO']]:
                groups[(normalize(product), unit)].append((index, amount, row, relation))
            supplier = str(row[names['FORNECEDOR']] or 'Sem informação')
            if not branch_filters:
                supplier += '\n' + str(row[names['FILIAL']] or 'Filial não informada')
            table_rows.append([display_field(columns['DATA'], row[names['DATA']]),
                               str(row[names['ID']]), product, supplier,
                               str(row[names['UN']] or 'Sem unidade'),
                               display_field(columns['QUANTIDADE'], row[names['QUANTIDADE']]),
                               price_text(amount) if amount is not None else 'Não confirmado'])
        highlights = set()
        summaries = []
        for (_, unit), entries in groups.items():
            minimum = min(entry[1] for entry in entries)
            best = [entry for entry in entries if entry[1] == minimum]
            highlights.update((index, 6) for index, _, _, _ in best)
            if quote_unit and unit != quote_unit:
                continue
            index, amount, row, relation = best[0]
            label = f"{row[names['PRODUTO']]} · {price_text(amount)}/{unit} · {display_field(columns['DATA'], row[names['DATA']])} · ID {row[names['ID']]}"
            if len(best) > 1:
                label += f' e {len(best) - 1} registro(s) empatado(s)'
            if quote_price is not None and quote_price > 0 and quote_unit == unit:
                delta = ((quote_price / amount - Decimal(1)) * 100).quantize(Decimal('0.1'), rounding=ROUND_HALF_UP)
                comparison = 'mesmo valor' if delta == 0 else f'{format(abs(delta), ".1f").replace(".", ",")}% {"acima" if delta > 0 else "abaixo"}'
                label += f' · cotação {comparison}'
            summaries.append((label, relation))
        summary = [f'*{description}*']
        quote_text = ('Cotação: ' + price_text(quote_price) + ('/' + quote_unit if quote_unit else '') if quote_price is not None and quote_price > 0
                      else 'Preço unitário da cotação não confirmado.' if re.search(r'\b(cotacao|orcamento|anexo|foto)\b', normalize(question))
                      else 'Consulta do histórico de compras.')
        if quote_amount is not None and quote_amount > 0:
            quote_text += f' · {decimal_text(quote_amount)} {quote_unit or "sem unidade informada"}'
        summary.append(quote_text)
        approximate = any(relation.startswith('Referência') for _, relation in candidates)
        if approximate:
            summary.append('Há referências de especificações semelhantes. Os menores preços são separados por cadastro e unidade; diferenças de classe, comprimento, embalagem ou processamento impedem afirmar equivalência.')
        issues = []
        for count, label in [(missing_units, 'registro(s) sem unidade'), (invalid_prices, 'preço(s) inválido(s)'),
                             (unknown_types, 'lançamento(s) sem tipo confirmado'), (uncertain_date_count, 'registro(s) sem data válida no intervalo')]:
            if count:
                issues.append(f'{count} {label}')
        if issues:
            summary.append('Atenção: ' + '; '.join(issues) + '. Esses dados não são usados para confirmar mínimos comparáveis.')
        summary.append(f'{len(candidates)} registro(s) histórico(s). Menores valores confirmados' + (f' em {quote_unit}:' if quote_unit else ':'))
        summary.extend('• ' + label + ' (' + relation + ')' for label, relation in summaries)
        if not summaries:
            summary.append('Nenhum menor valor confirmado para a unidade da cotação; consulte as demais unidades registradas na tabela.')
        output.extend(text_messages('\n'.join(summary)))
        table_columns = ['Data', 'ID', 'Produto cadastrado', 'Fornecedor' if branch_filters else 'Fornecedor / Filial', 'Unidade', 'Qtd.', 'Valor unit.']
        context = [description, scope, quote_text, 'Verde / MENOR: menor preço por produto cadastrado e unidade registrada.']
        if approximate:
            context.append('Referências semelhantes: a especificação pode diferir da cotação.')
        if missing_units:
            context.append('Registros sem unidade não entram nos mínimos comparáveis.')
        if only_text:
            output.extend(text_messages(markdown_table(table_columns, table_rows)))
        else:
            try:
                output.extend(render_table(table_columns, table_rows, event, title='Histórico de preços',
                                           context=context, highlights=highlights))
            except Exception as exc:
                logging.getLogger(__name__).warning('whatsapp_price_table_failed type=%s', type(exc).__name__)
                output.extend(text_messages(markdown_table(table_columns, table_rows)))
    return output

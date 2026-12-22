"""Financial links reconciled by exact amounts, corroborated identities and dates."""
import argparse
import collections
import datetime as dt
import hashlib
import html
import itertools
import json
import re
import sys
import unicodedata
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path

ROOT = Path('/opt/energetica-whatsapp')
STATE = Path('/var/lib/energetica-whatsapp/financial-reconciliation')
RESOLVED_STATUSES = ('linked', 'already_linked')
PROVISION = 'DESCRITIVOPROVIS_x00c3_O'
DDA_REVIEW = 'DDA_x0020_sem_x0020_vincula_x00e'
FIELDS = {
    'FORNECEDORES': 'Id,Title,DOCUMENTOFORNECEDOR,CPF',
    'NOTASPENDENTES': 'Id,FORNECEDOR,VALORTOTAL,VALORRETIDO,DATAPEDIDO,DATAPGTOEFETUADO,FORMAPGTO,NF,NUMEROPEDIDO,NOTAFISCAL,STATUS,Modified',
    'LANCAMENTOS': 'Id,field_2,field_3,field_4,field_5,field_7,field_8,field_9,field_10,field_14,field_16,field_18,AGRUPAR,IDPGTOAGENDADO,Modified',
    'DESCRITIVOPROVISAO': 'Id,FORNECEDOR,VALORTOTAL,DATAPREVISTOPGTO,DATAPGTOEFETUADO,FORMAPGTO,STATUS,Modified',
    'PROVISÃO PGTOS': 'Id,FORNECEDOR,QTD,VALORTOTAL,FRETE,DATAPREVISTOPGTO,DATAPGTOEFETUADO,DESCRITIVOPROVISAO,IDLANCAMENTOS,IDPEDIDO,STATUS,Modified',
    'DDAS SICOOB': f'Id,Title,CHAVE_DDA,CNPJ_FORNECEDOR,CNPJ_PAGADOR,EMISSAO,VENCIMENTO,VALOR,VALOR_PAGAMENTO,DOCUMENTO,SITUACAO,STATUS_DDA,IDPEDIDO,{PROVISION},{DDA_REVIEW},DDA_RECUSADO,BLOQUEADO,Modified',
    'MOVIMENTACOESFINANCEIRAS': 'Id,ORIGEMMOVIMENTACAO,OPERACAO,VALOR,DATAPAGAMENTO,CONTAPAGADORA,RAZAOSOCIALRECEBEDOR,DOCUMENTORECEBEDOR,REFERENCIABANCARIA,IDPEDIDO,SICOOB_PEDIDOS_ADICIONAIS,SICOOB_SEM_VINCULACAO_REGULAR,Modified',
}
LEGAL = set('LTDA LIMITADA EIRELI SA EPP MEI ME DO DA DE DOS DAS NO NA NOS NAS EM AO AOS OS AS UM UMA S A E O'.split())
GENERIC = set('EMPRESA COMERCIO COMERCIAL COMERCIAIS INDUSTRIA INDUSTRIAL SERVICOS BRASIL FORNECEDOR ENGENHARIA CONSTRUCAO CONSTRUCOES CONCRETO CONCRETOS MATERIAL MATERIAIS TRANSPORTES PAGAMENTOS'.split())
ALIASES = {'DIVINOPOLIS IMPERMEABILIZANTES': 'IMPERMATEX', 'ABFF EQUIPAMENTOS': 'LOCAMAQUINAS', 'UEL TRANSPORTES': 'UEL AREIAS', 'NEIDE MARIA SILVA': 'WANTUKACAMBAS', 'APLIC INDUSTRIA': 'QUALIBLOCOS', 'ADRIANA MELIRA': 'MARCOS RODRIGO', 'BARRA COSTA': 'ALVOFER', 'LOJA ELETRICA GOIAS': 'ELETRICA GOIAS'}


def norm(value):
    text = unicodedata.normalize('NFKD', str(value or '')).encode('ascii', 'ignore').decode().upper()
    return ' '.join(re.findall(r'[A-Z0-9]+', text))


def name_tokens(value):
    value = norm(value)
    for prefix, alias in ALIASES.items():
        if value.startswith(prefix):
            value = alias
            break
    return set(value.split()) - LEGAL - GENERIC


def tax(value):
    digits = re.sub(r'\D', '', str(value or ''))
    return digits if len(digits) == 11 else digits[:8] if len(digits) == 14 else ''


def cents(value):
    if value is None or value == '':
        return None
    try:
        text = str(value).strip().replace('R$', '').replace(' ', '')
        if ',' in text:
            text = text.replace('.', '').replace(',', '.')
        amount = Decimal(text)
        if not amount.is_finite():
            return None
        return int((amount * 100).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError):
        return None


def line_total(row, qty, price, freight):
    try:
        def amount(value):
            text = str(value or 0)
            return Decimal(text.replace('.', '').replace(',', '.') if ',' in text else text)
        return cents(amount(row.get(qty)) * amount(row.get(price)) + amount(row.get(freight)))
    except InvalidOperation:
        return None


def day(value):
    try:
        return dt.date.fromisoformat(str(value)[:10])
    except (ValueError, TypeError):
        return None


def near(left, right, before=0, after=0):
    return bool(left and right and -before <= (right - left).days <= after)


def row_id(value):
    try:
        value = int(value)
        return value if value > 0 else None
    except (TypeError, ValueError):
        return None


def additional_orders(row):
    return {int(part) for part in str(row.get('SICOOB_PEDIDOS_ADICIONAIS') or '').split(',') if part.strip().isdigit()}


def pending_movement(row):
    return (norm(row.get('ORIGEMMOVIMENTACAO')) == 'SICOOB'
            and not row_id(row.get('IDPEDIDO')) and not additional_orders(row)
            and not row.get('SICOOB_SEM_VINCULACAO_REGULAR'))


def movement_issues(rows, exclude=()):
    return [{'kind': 'Sicoob/sem vínculo', 'source': m['Id'], 'target': None,
             'supplier': m.get('RAZAOSOCIALRECEBEDOR'), 'amount': abs(cents(m['VALOR'])) if cents(m.get('VALOR')) is not None else None,
             'date': str(day(m.get('DATAPAGAMENTO')) or ''),
             'detail': 'Transação sem vinculação a pedido. Conferir os lançamentos correspondentes.',
             'status': 'Pendente de vinculação'}
            for m in rows if pending_movement(m) and m['Id'] not in exclude]


def movement_outbox(outbox, rows):
    # Rebuild these alerts from confirmed current records, so a successful retry
    # or manual regularization cannot leave a stale missing-link email queued.
    current = {key: event for key, event in outbox.items() if not event['kind'].startswith('Sicoob/')}
    for issue in movement_issues(rows):
        current[event_key(issue)] = issue
    return current


def fiscal_document_match(lines, document):
    document = re.sub(r'\D', '', str(document or ''))
    if len(document) != 14:
        return False
    return any(key[6:20] == document and key[20:22] in ('55', '65')
               for line in lines
               for key in re.findall(r'\bchave\s*:?\s*(\d{44})(?!\d)', str(line.get('field_16') or ''), re.I))


def unique_subset(rows, amount, value):
    """Only a unique exact combination is admissible; no nearest-price guess."""
    rows = [r for r in rows if 0 < (value(r) or 0) <= amount]
    if not rows or len(rows) > 14 or amount <= 0:
        return None
    matches = []
    for n in range(1, len(rows) + 1):
        for group in itertools.combinations(rows, n):
            if sum(value(r) for r in group) == amount:
                matches.append(group)
                if len(matches) > 1:
                    return None
    return matches[0] if matches else None


class Planner:
    def __init__(self, data, notes):
        self.data = data
        self.notes = [n for n in notes if n.get('DIRECAO') == 'ENTRADA' and n.get('SITUACAO') == 'AUTORIZADA' and n.get('STATUS_IMPORTACAO') == 'XML_COMPLETO']
        self.orders = {r['Id']: r for r in data['NOTASPENDENTES'] if (cents(r.get('VALORTOTAL')) or 0) > 0}
        self.provisions = {r['Id']: r for r in data['DESCRITIVOPROVISAO'] if (cents(r.get('VALORTOTAL')) or 0) > 0}
        self.lines = collections.defaultdict(list)
        self.children = collections.defaultdict(list)
        self.suppliers = collections.defaultdict(set)
        for r in data['LANCAMENTOS']:
            self.lines[row_id(r.get('AGRUPAR'))].append(r)
        for r in data['PROVISÃO PGTOS']:
            self.children[row_id(r.get('DESCRITIVOPROVISAO'))].append(r)
        for r in data['FORNECEDORES']:
            self.suppliers[norm(r.get('Title'))].update(filter(None, (tax(r.get('DOCUMENTOFORNECEDOR')), tax(r.get('CPF')), tax(r.get('CNPJ')))))
        self.ddas = [r for r in data['DDAS SICOOB'] if not r.get('DDA_RECUSADO') and not r.get(DDA_REVIEW) and not r.get('BLOQUEADO') and norm(r.get('STATUS_DDA')) in ('PAGO', 'AGENDADO', 'EM ABERTO', 'ABERTO', 'PENDENTE', 'A VENCER', 'VENCIDO')]
        self.moves = [r for r in data['MOVIMENTACOESFINANCEIRAS'] if norm(r.get('ORIGEMMOVIMENTACAO')) == 'SICOOB' and norm(r.get('OPERACAO')) == 'DEBITO' and r.get('CONTAPAGADORA') == '628395' and not r.get('SICOOB_SEM_VINCULACAO_REGULAR')]
        self.candidates = []
        self.issues = []

    def same(self, registered, external, document=None):
        internal = self.suppliers[norm(registered)]
        doc = tax(document)
        if internal and doc:
            return doc in internal
        left, right = name_tokens(registered), name_tokens(external)
        if not left or not right:
            return False
        if left == right:
            return True
        small, large = sorted((left, right), key=len)
        return small <= large and (len(small) >= 2 or any(len(s) >= 5 for s in small))

    def order_valid(self, order):
        lines = self.lines[order['Id']]
        amounts = [line_total(r, 'field_8', 'field_9', 'field_10') for r in lines]
        return bool(lines and None not in amounts and sum(amounts) == cents(order['VALORTOTAL']))

    def order_paid(self, order):
        return bool(self.order_valid(order) and all(day(r.get('field_4')) for r in self.lines[order['Id']]))

    def order_sicoob(self, order):
        return norm(order.get('FORMAPGTO')) == 'ENERGETICA SICOOB' and all(norm(r.get('field_14')) == 'ENERGETICA SICOOB' for r in self.lines[order['Id']])

    def order_names(self, order):
        return {order.get('FORNECEDOR'), *(r.get('field_5') for r in self.lines[order['Id']])} - {None, ''}

    def paid_order_for(self, description):
        children = self.children[description]
        ids = {row_id(r.get('IDPEDIDO')) for r in children}
        if len(ids) == 1 and None not in ids and all(day(r.get('DATAPGTOEFETUADO')) for r in children):
            order = self.orders.get(next(iter(ids)))
            if order and self.order_paid(order) and cents(order['VALORTOTAL']) == cents(self.provisions[description]['VALORTOTAL']):
                return order
        return None

    def add(self, kind, field, source, target, detail, amount):
        provision = kind == 'DDA/provisão'
        target_list = 'DESCRITIVOPROVISAO' if provision else 'NOTASPENDENTES'
        related_list = 'PROVISÃO PGTOS' if provision else 'LANCAMENTOS'
        related = self.children[target['Id']] if provision else self.lines[target['Id']]
        checks = [(target_list, target), *((related_list, row) for row in related)]
        self.candidates.append({'kind': kind, 'field': field, 'source': source, 'target': target['Id'], 'supplier': target.get('FORNECEDOR'), 'amount': amount, 'detail': detail, 'checks': checks})

    def dda_value(self, dda):
        return cents(dda.get('VALOR_PAGAMENTO')) or cents(dda.get('VALOR'))

    def dda_pass(self):
        # Existing links stay authoritative. The app uses order and provision as alternatives.
        by_provision = collections.defaultdict(list)
        for d in self.ddas:
            if row_id(d.get(PROVISION)):
                by_provision[row_id(d[PROVISION])].append(d)
        for pid, group in by_provision.items():
            provision = self.provisions.get(pid)
            if not provision or not all(self.dda_value(d) for d in group):
                continue
            total = sum(self.dda_value(d) for d in group)
            value = cents(provision['VALORTOTAL'])
            if total > value and all(self.same(provision['FORNECEDOR'], d.get('Title'), d.get('CNPJ_FORNECEDOR')) for d in group):
                due = day(provision.get('DATAPREVISTOPGTO'))
                self.issues.append({
                    'kind': 'DDA/provisão', 'source': pid, 'target': [d['Id'] for d in group],
                    'supplier': provision['FORNECEDOR'], 'amount': total,
                    'expected_amount': value, 'date': str(due or ''),
                    'detail': f'Vencimento {due}; provisão {value/100:.2f}; DDAs vinculados {total/100:.2f}. Conferir diferença.',
                })
        for p in self.provisions.values():
            due = day(p.get('DATAPREVISTOPGTO'))
            value = cents(p.get('VALORTOTAL'))
            if not due or norm(p.get('FORMAPGTO')) != 'ENERGETICA SICOOB' or not self.children[p['Id']]:
                continue
            children_total = [line_total(r, 'QTD', 'VALORTOTAL', 'FRETE') for r in self.children[p['Id']]]
            if None in children_total or sum(children_total) != value:
                continue
            group = [d for d in self.ddas if day(d.get('VENCIMENTO')) == due and self.same(p['FORNECEDOR'], d.get('Title'), d.get('CNPJ_FORNECEDOR')) and not row_id(d.get('IDPEDIDO')) and (not row_id(d.get(PROVISION)) or row_id(d.get(PROVISION)) == p['Id'])]
            combination = unique_subset(group, value, self.dda_value)
            if combination and set(d['Id'] for d in by_provision[p['Id']]) <= set(d['Id'] for d in combination):
                for d in combination:
                    if not row_id(d.get(PROVISION)):
                        self.add('DDA/provisão', PROVISION, d, p, f'Vencimento {due}; soma exata dos boletos', self.dda_value(d))
        for o in self.orders.values():
            if not self.order_paid(o) or not self.order_sicoob(o):
                continue
            value = cents(o['VALORTOTAL'])
            names = self.order_names(o)
            lines = self.lines[o['Id']]
            due_dates = {day(r.get('field_3')) for r in lines} | {day(r.get('field_4')) for r in lines}
            group = [d for d in self.ddas if norm(d.get('STATUS_DDA')) == 'PAGO' and not row_id(d.get(PROVISION)) and (not row_id(d.get('IDPEDIDO')) or row_id(d.get('IDPEDIDO')) == o['Id']) and day(d.get('VENCIMENTO')) in due_dates and any(self.same(n, d.get('Title'), d.get('CNPJ_FORNECEDOR')) for n in names)]
            combination = unique_subset(group, value, self.dda_value)
            if combination:
                for d in combination:
                    if not row_id(d.get('IDPEDIDO')):
                        self.add('DDA/pedido', 'IDPEDIDO', d, o, 'Pedido pago; vencimento e soma exata', self.dda_value(d))

    def fiscal_amounts(self, note):
        return sorted({v for v in (cents(note.get(k)) for k in ('VALOR_TOTAL_NOTA', 'VALOR_LIQUIDO', 'VALOR_LIQUIDO_FATURA', 'VALOR_SERVICOS')) if v and v > 0})

    def fiscal_pass(self):
        linked = collections.defaultdict(list)
        for note in self.notes:
            if row_id(note.get('IDPEDIDO')):
                linked[row_id(note['IDPEDIDO'])].append(note)
        # Build a strong bridge from fiscal issue date, issuer and amount to a DDA already linked.
        note_order = collections.defaultdict(set)
        for n in self.notes:
            if row_id(n.get('IDPEDIDO')):
                continue
            for d in self.ddas:
                if tax(n.get('CNPJ_FORNECEDOR')) and tax(n.get('CNPJ_FORNECEDOR')) == tax(d.get('CNPJ_FORNECEDOR')) and day(n.get('DATA_EMISSAO')) == day(d.get('EMISSAO')) and self.dda_value(d) in self.fiscal_amounts(n):
                    oid = row_id(d.get('IDPEDIDO'))
                    parent = row_id(d.get(PROVISION))
                    if not oid and parent in self.provisions:
                        order = self.paid_order_for(parent)
                        oid = order['Id'] if order else None
                    if oid:
                        note_order[n['Id']].add(oid)
        for o in self.orders.values():
            if not self.order_valid(o):
                continue
            names = self.order_names(o)
            total = cents(o['VALORTOTAL'])
            existing = linked[o['Id']]
            # Count each linked invoice once, choosing its documented gross/net amount only when unique.
            existing_amounts = [self.fiscal_amounts(n) for n in existing]
            if any(not amounts for amounts in existing_amounts) or len(existing_amounts) > 10:
                continue
            remainders = {total - sum(x) for x in itertools.product(*existing_amounts)} if existing else {total}
            if 0 in remainders:
                continue
            date = min((d for d in [day(o.get('DATAPEDIDO')), *(day(r.get('field_2')) for r in self.lines[o['Id']])] if d), default=None)
            paid = max((d for d in [day(r.get('field_4')) for r in self.lines[o['Id']]] if d), default=date)
            matches = []
            for n in self.notes:
                if row_id(n.get('IDPEDIDO')) or not self.fiscal_amounts(n):
                    continue
                if note_order[n['Id']] and note_order[n['Id']] != {o['Id']}:
                    continue
                if row_id(n.get('NFEDESCRITIVO')):
                    parent = row_id(n['NFEDESCRITIVO'])
                    porder = self.paid_order_for(parent) if parent in self.provisions else None
                    if not porder or porder['Id'] != o['Id']:
                        continue
                issue = day(n.get('DATA_EMISSAO'))
                if not any(self.same(name, n.get('Title'), n.get('CNPJ_FORNECEDOR')) for name in names) and o['Id'] not in note_order[n['Id']]:
                    continue
                number = str(n.get('NUMERO_NOTA') or '').lstrip('0')
                explicit = bool(number and len(number) >= 3 and number in {str(o.get('NF') or '').lstrip('0'), str(o.get('NOTAFISCAL') or '').lstrip('0'), *(str(r.get('field_18') or '').split('.')[0].lstrip('0') for r in self.lines[o['Id']])})
                strong = o['Id'] in note_order[n['Id']] or explicit or near(issue, date, 2, 3)
                # For payment-after-invoice orders, require DDA or explicit fiscal reference.
                if strong and near(issue, paid, 3, 100):
                    matches.append(n)
            if len(matches) > 12 or not matches:
                continue
            groups = set()
            for remaining in remainders:
                if remaining <= 0:
                    continue
                for size in range(1, len(matches) + 1):
                    for subset in itertools.combinations(matches, size):
                        options = [self.fiscal_amounts(n) for n in subset]
                        if any(sum(amounts) == remaining for amounts in itertools.product(*options)):
                            groups.add(tuple(sorted(n['Id'] for n in subset)))
                            if len(groups) > 1:
                                break
                    if len(groups) > 1:
                        break
                if len(groups) > 1:
                    break
            if len(groups) == 1:
                group = next(iter(groups))
                for n in matches:
                    if n['Id'] in group:
                        self.add('NF/pedido', 'IDPEDIDO', n, o, 'Emissor, data/documento e soma fiscal exata', max(self.fiscal_amounts(n)))

    def movements_pass(self):
        for o in self.orders.values():
            if not self.order_paid(o) or not self.order_sicoob(o):
                continue
            names = self.order_names(o)
            by_day = collections.defaultdict(int)
            for line in self.lines[o['Id']]:
                by_day[day(line['field_4'])] += line_total(line, 'field_8', 'field_9', 'field_10')
            for pay_date, total in by_day.items():
                paid_lines = [line for line in self.lines[o['Id']] if day(line['field_4']) == pay_date]
                existing = [m for m in self.moves if day(m.get('DATAPAGAMENTO')) == pay_date and row_id(m.get('IDPEDIDO')) == o['Id'] and not m.get('SICOOB_PEDIDOS_ADICIONAIS')]
                if any(o['Id'] in additional_orders(m) or (row_id(m.get('IDPEDIDO')) == o['Id'] and additional_orders(m)) for m in self.moves):
                    continue
                if any(cents(m.get('VALOR')) is None for m in existing):
                    continue
                remaining = total - sum(abs(cents(m['VALOR'])) for m in existing)
                group = [m for m in self.moves if not row_id(m.get('IDPEDIDO')) and not m.get('SICOOB_PEDIDOS_ADICIONAIS') and day(m.get('DATAPAGAMENTO')) == pay_date and (cents(m.get('VALOR')) or 0) != 0
                         and (any(self.same(name, m.get('RAZAOSOCIALRECEBEDOR'), m.get('DOCUMENTORECEBEDOR')) for name in names)
                              or fiscal_document_match(paid_lines, m.get('DOCUMENTORECEBEDOR')))]
                combination = unique_subset(group, remaining, lambda m: abs(cents(m['VALOR'])))
                if combination:
                    for m in combination:
                        self.add('Sicoob/pedido', 'IDPEDIDO', m, o, f'Pagamento {pay_date}; conta, favorecido e soma exata', abs(cents(m['VALOR'])))

    def plan(self):
        self.dda_pass()
        self.fiscal_pass()
        self.movements_pass()
        groups = collections.defaultdict(list)
        for p in self.candidates:
            family = p['kind'].split('/')[0]
            groups[(family, p['source']['Id'])].append(p)
        result = []
        for proposals in groups.values():
            if len(proposals) == 1:
                result.extend(proposals)
            elif len(proposals) == 2 and {p['kind'] for p in proposals} == {'DDA/pedido', 'DDA/provisão'}:
                provision = next(p for p in proposals if p['kind'] == 'DDA/provisão')
                order = next(p for p in proposals if p['kind'] == 'DDA/pedido')
                paid = self.paid_order_for(provision['target'])
                if paid and paid['Id'] == order['target']:
                    result.append(order)
        # If a member of an exact group is ambiguous, no partial group is written.
        expected = collections.defaultdict(set)
        accepted = collections.defaultdict(set)
        for p in self.candidates:
            expected[(p['kind'], p['target'])].add(p['source']['Id'])
        for p in result:
            accepted[(p['kind'], p['target'])].add(p['source']['Id'])
        return [p for p in result if accepted[(p['kind'], p['target'])] == expected[(p['kind'], p['target'])]]


def read_inventory(client, title):
    rows, after = [], 0
    fields = FIELDS[title]
    while True:
        page = client._request('GET', client._list_endpoint(title) + '/items', params={'$select': fields, '$filter': f'Id gt {after}', '$orderby': 'Id asc', '$top': 500})
        batch = client._values(page)
        if not batch:
            return rows
        for row in batch:
            if row['Id'] <= after:
                raise RuntimeError(f'Paginação inválida: {title}')
            after = row['Id']
            rows.append(row)


def save_json(path, data):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    tmp.replace(path)


def compact(p):
    source = p['source']
    date = next((day(source.get(k)) for k in ('DATAPAGAMENTO', 'DATA_EMISSAO', 'VENCIMENTO') if day(source.get(k))), None)
    return {**{k: p[k] for k in ('kind', 'target', 'supplier', 'amount', 'detail')}, 'source': source['Id'], 'date': str(date or '')}


def apply(client, bridge, proposal):
    kind, field, source, target = (proposal[k] for k in ('kind', 'field', 'source', 'target'))
    for list_name, expected in proposal['checks']:
        current = client._request('GET', client._list_endpoint(list_name) + f"/items({expected['Id']})", params={'$select': FIELDS[list_name]})
        if any(current.get(k) != expected.get(k) for k in FIELDS[list_name].split(',')):
            raise RuntimeError('Pedido, provisão ou lançamento alterado durante a conferência')
    if kind == 'NF/pedido':
        result = bridge.call({'mode': 'link', 'itemId': source['Id'], 'orderId': target, 'key': source['CHAVE_ACESSO'], 'modified': source['Modified']})
        if result.get('status') not in ('linked', 'already_linked') or row_id(result.get('record', {}).get('IDPEDIDO')) != target:
            raise RuntimeError('Vínculo fiscal não confirmado')
        return result['status']
    title = 'DDAS SICOOB' if kind.startswith('DDA') else 'MOVIMENTACOESFINANCEIRAS'
    endpoint = client._list_endpoint(title) + f"/items({source['Id']})"
    response = client._request('GET', endpoint, params={'$select': FIELDS[title]}, _return_response=True)
    actual = response.json()
    if row_id(actual.get(field)) == target:
        return 'already_linked'
    if any(actual.get(k) != source.get(k) for k in FIELDS[title].split(',')):
        raise RuntimeError('Registro alterado durante a conferência')
    if title == 'DDAS SICOOB' and (actual.get(PROVISION) or actual.get('IDPEDIDO') or actual.get(DDA_REVIEW) or actual.get('DDA_RECUSADO')):
        raise RuntimeError('DDA já tratado')
    if title == 'MOVIMENTACOESFINANCEIRAS' and (actual.get('IDPEDIDO') or actual.get('SICOOB_PEDIDOS_ADICIONAIS') or actual.get('SICOOB_SEM_VINCULACAO_REGULAR')):
        raise RuntimeError('Movimento já tratado')
    etag = response.headers.get('ETag')
    if not etag or etag == '*':
        raise RuntimeError('Versão indisponível')
    value = str(target) if title == 'DDAS SICOOB' else target
    client._request('POST', endpoint, json={field: value}, headers={'Content-Type': 'application/json;odata=nometadata', 'X-HTTP-Method': 'MERGE', 'IF-MATCH': etag})
    result = client._request('GET', endpoint, params={'$select': f'Id,{field}'})
    if row_id(result.get(field)) != target:
        raise RuntimeError('Vínculo não confirmado')
    return 'linked'


def event_key(event):
    relevant = {k: event.get(k) for k in ('kind', 'source', 'target', 'amount', 'detail', 'status')}
    return hashlib.sha256(json.dumps(relevant, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def email_currency(amount):
    if amount is None:
        return '—'
    value = f'{Decimal(amount) / 100:,.2f}'.translate(str.maketrans({',': '.', '.': ','}))
    return f'R$ {value}'


def email_references(event):
    kind, source, target = (event[key] for key in ('kind', 'source', 'target'))
    if kind == 'DDA/provisão' and isinstance(target, list):
        return f'DDA {", ".join(map(str, target))}', f'Provisão {source}'
    if kind == 'Sicoob/sem vínculo':
        return f'Movimento {source}', 'Pedido sem vínculo'
    source_label, target_label = {
        'DDA/provisão': ('DDA', 'Provisão'),
        'DDA/pedido': ('DDA', 'Pedido'),
        'Sicoob/pedido': ('Movimento', 'Pedido'),
        'NF/pedido': ('Nota fiscal', 'Pedido'),
    }.get(kind, ('Origem', 'Destino'))
    return f'{source_label} {source}', f'{target_label} {target}'


def email_event_row(event):
    escape = lambda value: html.escape(str(value))
    origin, destination = email_references(event)
    date = day(event.get('date'))
    if date is None:
        match = re.search(r'\b\d{4}-\d{2}-\d{2}\b', event.get('detail', ''))
        date = day(match.group()) if match else None
    supplier = escape(event.get('supplier') or '—')
    supplier += '<br><span style="color:#526273">' + (date.strftime('%d/%m/%Y') if date else '—') + '</span>'
    amount = event.get('amount')
    expected = event.get('expected_amount')
    detail = str(event.get('detail') or '—')
    # The earlier outbox format recorded the expected provision amount in the detail.
    # Interpret it for display without changing the alert's deduplication key.
    if expected is None and event['kind'] == 'DDA/provisão' and isinstance(event['target'], list):
        match = re.search(r'provisão (\d+\.\d{2}); DDAs vinculados (\d+\.\d{2})', detail)
        if match:
            expected = cents(match.group(1))
    if expected is not None and amount is not None:
        amounts = (f'DDA: {email_currency(amount)}<br>Provisão: {email_currency(expected)}'
                   f'<br><strong>Dif.: {email_currency(amount - expected)}</strong>')
        detail = 'Conferir diferença entre os valores.'
    else:
        amounts = email_currency(amount)
        detail = re.sub(r'\b(\d{4})-(\d{2})-(\d{2})\b', r'\3/\2/\1', detail)
    status_text = event.get('status') or 'Pendente de revisão'
    cells = [f'<strong>{escape(origin)}</strong><br>{escape(destination)}', supplier,
             amounts, f'<strong style="color:#8a4615">{escape(status_text)}</strong><br>{escape(detail)}']
    cell_style = 'padding:8px 6px;border:1px solid #d5dfe8;vertical-align:top;text-align:left;overflow-wrap:anywhere;word-wrap:break-word;'
    return '<tr>' + ''.join(f'<td style="{cell_style}">{cell}</td>' for cell in cells) + '</tr>'


def render_email(events):
    body = ['<div style="font-family:Arial,sans-serif;font-size:14px;color:#182b3d;line-height:1.4">',
            '<p>Conciliação automática do Energético. Confira as novas discrepâncias pendentes de revisão.</p>']
    categories = (('DDA', 'DDA/'), ('SICOOB', 'Sicoob/'), ('NF-e', 'NF/'))
    for title, prefix in categories:
        rows = [event for event in events if event['kind'].startswith(prefix)]
        body.append(f'<h3 style="margin:18px 0 6px;color:#0b3764">Discrepâncias {title} ({len(rows)})</h3>')
        body.append('<table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px">')
        body.append('<thead><tr>' + ''.join(
            f'<th scope="col" width="{width}%" style="padding:8px 6px;background:#0b3764;color:#ffffff;border:1px solid #d5dfe8;text-align:left;word-wrap:break-word">{label}</th>'
            for width, label in ((22, 'Registros'), (26, 'Fornecedor / Data'), (21, 'Valor'), (31, 'Situação / Discrepância'))
        ) + '</tr></thead><tbody>')
        body.extend(email_event_row(event) for event in rows)
        if not rows:
            body.append('<tr><td colspan="4" style="padding:8px;border:1px solid #d5dfe8;color:#526273">Nenhuma nova discrepância nesta execução.</td></tr>')
        body.append('</tbody></table>')
    technical = [event for event in events if not any(event['kind'].startswith(prefix) for _, prefix in categories)]
    if technical:
        body.append('<h3 style="margin:18px 0 6px;color:#0b3764">Falhas técnicas</h3>')
        for event in technical:
            body.append('<p>' + html.escape(f'{event["kind"]} | {event["source"]} | {event["target"]} | {event["detail"]} | {event.get("status", "pendente")}') + '</p>')
    body.append('<p>Os registros apresentados precisam de revisão.</p></div>')
    return ''.join(body)


def notify(bridge, events, journal):
    fresh = []
    for event in events:
        if event.get('status') in RESOLVED_STATUSES:
            continue
        key = event_key(event)
        if key not in journal:
            fresh.append((key, event))
    if not fresh:
        return 0
    body = render_email([event for _, event in fresh])
    # Persist before sending: a timed-out response might still have delivered the email.
    for key, _ in fresh:
        journal[key] = 'sending'
    save_json(STATE / 'notifications.json', journal)
    try:
        result = bridge.call({'mode': 'email', 'subject': 'ENERGÉTICO - CONCILIAÇÃO | discrepâncias e falhas', 'html': body})
    except Exception as error:
        if str(error) == 'FISCAL_BRIDGE_HTTP_424':
            # The bridge confirmed the send action failed; retry on the next slot.
            for key, _ in fresh:
                journal.pop(key, None)
            save_json(STATE / 'notifications.json', journal)
        raise
    if result.get('status') != 'sent':
        raise RuntimeError('Envio de email não confirmado')
    for key, _ in fresh:
        journal[key] = 'sent'
    save_json(STATE / 'notifications.json', journal)
    return len(fresh)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--execute', action='store_true')
    args = parser.parse_args()
    sys.path.insert(0, str(ROOT / 'integrations/notas-fiscais-sefaz'))
    sys.path.insert(0, str(ROOT / 'dda-fiscal'))
    from sharepoint_sefaz import authenticated_client
    from dda_fiscal_worker import FiscalBridge
    client = authenticated_client(personal=True)
    config = json.loads((STATE / 'bridge.json').read_text(encoding='utf-8-sig'))
    bridge = FiscalBridge(config)
    journal_path = STATE / 'notifications.json'
    outbox_path = STATE / 'outbox.json'
    journal = json.loads(journal_path.read_text(encoding='utf-8')) if journal_path.exists() else {}
    outbox = json.loads(outbox_path.read_text(encoding='utf-8')) if outbox_path.exists() else {}
    try:
        data = {title: read_inventory(client, title) for title in FIELDS}
        notes = bridge.inventory()
    except Exception as error:
        if args.execute:
            event = {'kind': 'Falha técnica da conciliação', 'source': 'inventário', 'target': 'SharePoint', 'amount': 0, 'detail': type(error).__name__, 'status': 'execução interrompida antes da gravação'}
            notify(FiscalBridge(config), [event], journal)
        raise
    planner = Planner(data, notes)
    proposals = planner.plan()
    planned_movements = {p['source']['Id'] for p in proposals if p['kind'] == 'Sicoob/pedido'}
    result = {'at': dt.datetime.now(dt.timezone.utc).isoformat(), 'execute': args.execute, 'counts': {**{k: len(v) for k, v in data.items()}, 'NOTAS_FISCAIS_SEFAZ': len(notes)}, 'planned': [compact(p) for p in proposals], 'issues': planner.issues, 'results': []}
    if args.execute:
        for issue in planner.issues:
            outbox[event_key(issue)] = issue
        for proposal in proposals:
            entry = compact(proposal)
            intent = event_key(entry)
            outbox[intent] = {**entry, 'status': 'vínculo ausente; confirmação pendente'}
            save_json(outbox_path, outbox)
            try:
                # Fresh bridge instance keeps its deadline scoped to this operation.
                bridge = FiscalBridge(config)
                entry['status'] = apply(client, bridge, proposal)
            except Exception as problem:
                entry['status'] = f'pendente ({type(problem).__name__})'
            result['results'].append(entry)
            if entry['status'] in RESOLVED_STATUSES:
                outbox.pop(intent, None)
            else:
                outbox[intent] = entry
            save_json(outbox_path, outbox)
        # Only alert after all link attempts, using a new complete inventory.
        # Include rows already present at planning time; newly imported rows
        # will get a reconciliation attempt on the next cycle.
        initial_ids = {m['Id'] for m in data['MOVIMENTACOESFINANCEIRAS']}
        try:
            current = [m for m in read_inventory(client, 'MOVIMENTACOESFINANCEIRAS') if m['Id'] in initial_ids]
        except Exception as error:
            event = {'kind': 'Falha técnica da conciliação', 'source': 'releitura Sicoob', 'target': 'SharePoint', 'amount': 0,
                     'detail': type(error).__name__, 'status': 'não foi possível confirmar os vínculos após a gravação'}
            notify(FiscalBridge(config), [event], journal)
            raise
        result['issues'].extend(movement_issues(current))
        outbox = movement_outbox(outbox, current)
        save_json(STATE / 'last-result.json', result)
        # Drop successful links left in the notification queue by earlier versions.
        outbox = {key: event for key, event in outbox.items() if event.get('status') not in RESOLVED_STATUSES}
        save_json(outbox_path, outbox)
        if outbox:
            result['notifications'] = notify(FiscalBridge(config), list(outbox.values()), journal)
            outbox = {key: event for key, event in outbox.items() if journal.get(event_key(event)) != 'sent'}
            save_json(outbox_path, outbox)
    else:
        result['issues'].extend(movement_issues(data['MOVIMENTACOESFINANCEIRAS'], planned_movements))
    save_json(STATE / ('last-result.json' if args.execute else 'preview.json'), result)
    print(json.dumps({'counts': result['counts'], 'planned': len(proposals), 'issues': len(result['issues']), 'results': collections.Counter(r['status'] for r in result['results']), 'notifications': result.get('notifications', 0)}, ensure_ascii=False))


if __name__ == '__main__':
    main()

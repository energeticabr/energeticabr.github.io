"""Prepare and register a verified Trancid order as one payment provision."""

from datetime import date, datetime, timedelta, timezone
from difflib import get_close_matches
import json
import os
from pathlib import Path
import re
import sys

from trancid_portal_adapter import ORDER_CODE, format_amount, normalize
from trancid_recharges import GatewayError, PAYMENT_METHOD


PARENT = 'DESCRITIVOPROVISAO'
CHILD = 'PROVISÃO PGTOS'
DEFAULT_RUBRIC = 'VALE TRANSPORTE'
SUPPORTED_STATUSES = {'ENVIADO', 'AGUARDANDO PAGAMENTO', 'PAGO', 'FINALIZADO'}


def load_store():
    worker = str(Path(__file__).resolve().parent / 'worker')
    if worker not in sys.path:
        sys.path.insert(0, worker)
    from clients import SharePointClient
    from local_app import load_env
    from provision_attachment_sync import SharePointStore
    from swile_provisions import Store

    load_env(Path('/etc/energetica-whatsapp.env'))
    client = SharePointClient(
        os.environ['SHAREPOINT_HOST'], os.environ['SHAREPOINT_SITE_PATH'],
        os.environ['ENTRA_TENANT_ID'], os.environ['ENTRA_CLIENT_ID'],
        Path(os.environ['ENTRA_PRIVATE_KEY_FILE']).read_text(),
        Path(os.environ['ENTRA_CERTIFICATE_FILE']).read_text(), CHILD,
    )
    return Store(client, SharePointStore(client))


def confirmed_order(db, owner, identifier):
    if not isinstance(identifier, str) or not re.fullmatch(r'[A-Za-z0-9_-]{32}', identifier):
        raise GatewayError('Referência do pedido Trancid inválida.')
    order = db.execute("SELECT * FROM orders WHERE id=? AND owner=? AND state='submitted'",
                       (identifier, owner)).fetchone()
    receipt = json.loads(order['receipt'] or '{}') if order else {}
    code = receipt.get('orderCode')
    if receipt.get('status') != 'SUBMITTED' or not isinstance(code, str) or not re.fullmatch(ORDER_CODE, code):
        raise GatewayError('Pedido confirmado da Trancid não encontrado para este usuário.', 404)
    return order, code


def checked_order(portal, code, credit):
    live = portal.order(code)
    if (live.get('paymentMethod') != PAYMENT_METHOD or live.get('creditCents') != credit
            or normalize(live.get('status', '')) not in SUPPORTED_STATUSES):
        raise GatewayError('A situação ou o valor do pedido mudou na Trancid. Confira a galeria.', 409)
    return live


def source_from_portal(service, order, code):
    with service.portal() as portal:
        live = checked_order(portal, code, order['credit'])
        due, total = portal.order_boleto_terms(code)
        report = portal.order_details(code, include_card_ids=True)
    expected = {card['id']: card['amountCents'] for card in json.loads(order['items'])}
    if ({card['id']: card['amountCents'] for card in report} != expected
            or total < order['credit'] or len(report) != len(expected)):
        raise GatewayError('O boleto e os cartões não conferem com o pedido confirmado na Trancid.', 409)
    return {'boletoDueDate': due, 'totalCents': total, 'requestDate': live['requestDate'],
            'cards': [{**service.public_card(card, service.public_id(card['id'])), 'amountCents': card['amountCents']}
                      for card in report]}


def supplier_links(db):
    return {row['card_id']: row for row in db.execute('SELECT * FROM trancid_provision_supplier_links')}


def supplier_choices(source, store, links=None):
    def key(value):
        return ' '.join(normalize(value).split())

    suppliers = []
    name_counts = {}
    for entry in store.suppliers():
        name, branch, product = [str(entry.get(field) or '').strip() for field in ('Title', 'FILIAL', 'PROFISSAO')]
        lookup = key(name)
        name_counts[lookup] = name_counts.get(lookup, 0) + 1
        if type(entry.get('Id')) is int and entry['Id'] > 0 and all((name, branch, product)):
            suppliers.append({'id': entry['Id'], 'name': name, 'branch': branch, 'product': product})
    suppliers.sort(key=lambda supplier: (key(supplier['name']), supplier['id']))
    by_name = {}
    for supplier in suppliers:
        by_name.setdefault(key(supplier['name']), []).append(supplier['id'])
    links = links or {}
    cards = []
    for card in source['cards']:
        name = key(card['name'])
        matches = by_name.get(name, [])
        supplier_id = matches[0] if len(matches) == 1 and name_counts[name] == 1 else None
        link = links.get(card['id'])
        if link and key(link['card_name']) == name:
            supplier_id = None
            registered_name = key(link['supplier_name'])
            if name_counts.get(registered_name) == 1 and by_name.get(registered_name) == [link['supplier_id']]:
                supplier_id = link['supplier_id']
        if supplier_id is None:
            similar = get_close_matches(name, by_name, n=3, cutoff=0.68)
            cards.append({**card, 'supplierId': None,
                          'suggestedIds': [ident for candidate in similar for ident in by_name[candidate]]})
        else:
            cards.append({**card, 'supplierId': supplier_id})
    return cards, suppliers


def result(row, source, code):
    plan = json.loads(row['plan'])
    return {'orderCode': code, 'dueDate': plan['dueDate'], 'totalCents': source['totalCents'],
            'lineCount': len(plan['children']), 'parentId': row['parent_id'], 'locked': True}


def payroll_months():
    today = datetime.now(timezone(timedelta(hours=-3))).date()
    months = []
    for offset, label in ((-1, 'Anterior'), (0, 'Atual'), (1, 'Próximo')):
        year, month = divmod(today.year * 12 + today.month - 1 + offset, 12)
        months.append({'value': f'{year:04d}-{month + 1:02d}', 'label': label})
    return months


def prepare(service, owner, identifier, store=None):
    with service.connect() as db:
        order, code = confirmed_order(db, owner, identifier)
        saved = db.execute('SELECT * FROM trancid_provisions WHERE order_code=?', (code,)).fetchone()
        links = supplier_links(db)
    if not saved:
        source = source_from_portal(service, order, code)
        with service.connect() as db:
            db.execute('INSERT OR IGNORE INTO trancid_provisions(order_code, source) VALUES (?, ?)',
                       (code, json.dumps(source)))
            saved = db.execute('SELECT * FROM trancid_provisions WHERE order_code=?', (code,)).fetchone()
    source = json.loads(saved['source'])
    if saved['plan']:
        return result(saved, source, code)
    store = store or load_store()
    cards, suppliers = supplier_choices(source, store, links)
    unresolved = any(card['supplierId'] is None for card in cards)
    eligible = suppliers if unresolved else [supplier for supplier in suppliers
                                             if supplier['id'] in {card['supplierId'] for card in cards}]
    stages = {branch: store.stages(branch) for branch in sorted({supplier['branch'] for supplier in eligible})}
    return {'orderCode': code, 'dueDate': source['boletoDueDate'], 'totalCents': source['totalCents'],
            'locked': False, 'cards': cards,
            'suppliers': suppliers if unresolved else eligible,
            'stages': stages, 'payrollMonths': payroll_months(), 'rubrics': store.rubrics(),
            'defaultRubric': DEFAULT_RUBRIC}


def build_plan(source, code, due, selection, store, links=None):
    cards, suppliers = supplier_choices(source, store, links)
    available = {supplier['id']: supplier for supplier in suppliers}
    automatic = {card['id']: card['supplierId'] for card in cards}
    unresolved = {card_id for card_id, ident in automatic.items() if ident is None}
    if not unresolved.issubset(selection) or any(
        type(ident) is not int or ident not in available
        or (card_id not in unresolved and automatic.get(card_id) != ident)
        for card_id, ident in selection.items()
    ):
        raise GatewayError('Selecione um fornecedor cadastrado para cada cartão sem vínculo confirmado.')
    grouped = {}
    for card in cards:
        supplier_id = card['supplierId'] or selection[card['id']]
        grouped[supplier_id] = grouped.get(supplier_id, 0) + card['amountCents']
    credits = sum(grouped.values())
    total = source['totalCents']
    rounded = {ident: divmod(total * amount, credits) for ident, amount in grouped.items()}
    unallocated = total - sum(amount for amount, _ in rounded.values())
    # Allocate the boleto fee proportionally, giving residual cents to the largest remainders.
    extra = set(sorted(rounded, key=lambda ident: (-rounded[ident][1], ident))[:unallocated])

    marker = f'trancid:{code}'
    common = {'Title': 'VALE TRANSPORTE', 'OBS': 'VALE TRANSPORTE', 'FORMAPGTO': '',
              'STATUS': 'EM CADASTRO', 'DATAPREVISTOPGTO': due + 'T03:00:00Z'}
    branches = {available[ident]['branch'] for ident in grouped}
    children = []
    for ident in sorted(grouped):
        supplier = available[ident]
        children.append({**common, 'FOLHAOPERACAO': f'{marker}:{ident}', 'FORNECEDOR': supplier['name'],
                         'FILIAL': supplier['branch'], 'PRODUTO': supplier['product'], 'IMOVEL': 'TODOS',
                         'QTD': '1', 'VALORTOTAL': format_amount(rounded[ident][0] + (ident in extra)),
                         'DATA': source['requestDate'] + 'T03:00:00Z'})
    return {'dueDate': due, 'parent': {**common, 'FOLHAOPERACAO': marker, 'FORNECEDOR': 'TRANCID',
            'FILIAL': next(iter(branches)) if len(branches) == 1 else 'DIVERSOS', 'VALORTOTAL': format_amount(total)},
            'children': children}


def apply_payroll(plan, store, assignment):
    if not isinstance(assignment, dict):
        raise GatewayError('Informe a etapa e a competência da folha antes de cadastrar a provisão.')
    stages, month, rubric = (assignment.get(key) for key in ('stages', 'month', 'rubric'))
    if not isinstance(stages, dict) or month not in {option['value'] for option in payroll_months()}:
        raise GatewayError('Selecione a etapa e a competência da folha (anterior, atual ou próxima).')
    if rubric not in store.rubrics():
        raise GatewayError('Selecione uma rubrica cadastrada.')
    branches = {child['FILIAL'] for child in plan['children']}
    for branch in branches:
        stage = stages.get(branch)
        if not stage or stage not in store.stages(branch):
            raise GatewayError(f'Selecione uma etapa da filial {branch}.')
    for child in plan['children']:
        child.update(ETAPA=stages[child['FILIAL']], TIPOPGTO=rubric,
                     FOLHAPROGRAMADA=f'month:{month}')


def register(service, owner, identifier, due, selection, store=None, assignment=None):
    try:
        if not isinstance(due, str) or date.fromisoformat(due).isoformat() != due:
            raise ValueError()
    except ValueError:
        raise GatewayError('Informe uma data de vencimento válida.') from None
    if not isinstance(selection, dict):
        raise GatewayError('Confira os fornecedores da provisão.')
    with service.connect() as db:
        order, code = confirmed_order(db, owner, identifier)
        saved = db.execute('SELECT * FROM trancid_provisions WHERE order_code=?', (code,)).fetchone()
        links = supplier_links(db) if saved and not saved['plan'] else None
    if not saved:
        raise GatewayError('Abra a conferência do descritivo antes de cadastrar.', 409)
    source = json.loads(saved['source'])
    if saved['parent_id']:
        return result(saved, source, code)
    store = store or load_store()
    store.verify_keys()
    if not saved['plan']:
        candidate = build_plan(source, code, due, selection, store, links)
        apply_payroll(candidate, store, assignment)
        with service.portal() as portal:
            checked_order(portal, code, order['credit'])
        with service.connect() as db:
            db.execute('UPDATE trancid_provisions SET plan=? WHERE order_code=? AND plan IS NULL',
                       (json.dumps(candidate), code))
            saved = db.execute('SELECT * FROM trancid_provisions WHERE order_code=?', (code,)).fetchone()
        if saved['parent_id']:
            return result(saved, source, code)
        if json.loads(saved['plan']) != candidate:
            raise GatewayError('O cadastro já foi iniciado com outros dados. Abra a conferência novamente.', 409)
    plan = json.loads(saved['plan'])
    if plan['dueDate'] != due:
        raise GatewayError('O cadastro já foi iniciado com outro vencimento. Abra a conferência novamente.', 409)
    parent_id = store.ensure(PARENT, plan['parent'])
    children = [store.ensure(CHILD, {**child, 'DESCRITIVOPROVISAO': str(parent_id)}) for child in plan['children']]
    for child_id in children:
        store.finish(CHILD, child_id)
    store.finish(PARENT, parent_id)
    with service.connect() as db:
        db.execute('UPDATE trancid_provisions SET parent_id=? WHERE order_code=?', (parent_id, code))
        saved = db.execute('SELECT * FROM trancid_provisions WHERE order_code=?', (code,)).fetchone()
    return result(saved, source, code)

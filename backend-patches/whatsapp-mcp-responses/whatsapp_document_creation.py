"""Persistent DOCUMENTOS proposals, confirmation and idempotent submission."""
from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from datetime import datetime
from zoneinfo import ZoneInfo

from whatsapp_attachment_actions import copy_verified, received_files, received_options, verified_base
from whatsapp_catalog_recommendations import normalize
from whatsapp_database import catalog, plan_from_fields, query_records, schema
from whatsapp_tables import render_table


YES = {'sim', 'isso', 'isso mesmo', 'confirmo', 'correto', 'autorizo', 'pode criar', 'pode cadastrar',
       'pode fazer', 'faca', 'faca entao', 'execute', 'confirmado', 'pode prosseguir', 'tente novamente'}
NO = {'nao', 'cancelar', 'cancele', 'nao crie', 'nao cadastre'}
STATUS = {'fez', 'ja fez', 'concluiu', 'ja cadastrou', 'ja criou', 'foi feito', 'esta feito'}
NEW = re.compile(r'\b(?:nova linha|novo registro|nova entrada|novo documento|criar um registro|criar uma linha)\b')
FIELDS = ('PESSOARELACIONADA', 'NUMCONTRATO', 'FILIAL', 'IMOVEL', 'TIPODOCUMENTO')


def document_creation_requested(question):
    query = normalize(question)
    if re.search(r'\b(?:id\s*\d+|substitua|apague|remova|exclua)\b', query):
        return False
    if re.match(r'^(?:como|qual|quando|onde|por que|o que|e possivel|seria possivel|nao|nunca)\b', query):
        return False
    if question.rstrip().endswith('?') and re.match(r'^(?:voce\s+)?(?:pode|consegue|poderia|da para)\b', query):
        return False
    document = re.search(r'\b(documentos?|pdf|arquivo|anexo|seguro rcpm)\b', query)
    imperative = re.search(r'\b(crie|criar|cadastre|cadastrar|registre|registrar|adicione|inclua|anexe)\b', query)
    return bool(document and (imperative or NEW.search(query)))


def document_plan(fields=None, *, state='draft'):
    return {'kind': 'document_create', 'document_state': state, 'document_fields': fields or {},
            'text': 'Preparando o registro de documento.'}


def document_from_fields(fields):
    allowed = {*FIELDS, 'DATA', 'DATAVALIDADE', 'OBS', 'NOME_ARQUIVO'}
    values = {item['field'].strip().upper(): str(item['value']).strip() for item in fields
              if item.get('value') not in (None, '') and item['field'].strip().upper() in allowed}
    filename = values.pop('NOME_ARQUIVO', '')
    return {**document_plan(values), 'source_filename': filename}


def direct_document_plan(question, history=(), previous=None):
    query = normalize(question)
    if previous:
        state = previous.get('document_state')
        if query in STATUS and state in {'completed', 'failed'}:
            return {**previous, 'decision': 'status'}
        if query in STATUS and state == 'cancelled':
            return {**previous, 'decision': 'cancel'}
        if query in STATUS and state == 'awaiting_confirmation':
            return {**previous, 'decision': 'repeat'}
        if state == 'awaiting_confirmation':
            if query in YES:
                return {**previous, 'decision': 'confirm'}
            if query in NO:
                return {**previous, 'decision': 'cancel'}
            if not re.search(r'[a-z]', query):
                return {**previous, 'decision': 'repeat'}
        if state == 'failed' and query in YES:
            return {**previous, 'decision': 'confirm' if previous.get('approved') else 'repeat'}
        if state == 'awaiting_operation' and NEW.search(query):
            return {**previous, 'document_state': 'draft', 'decision': '', 'rendered': ''}
        if state == 'awaiting_details' and not question.rstrip().endswith('?') and not re.search(
                r'^(?:como|quanto|qual|quais|o que|me envie|verifique|adicione|anexe|crie)\b', query):
            missing = previous.get('missing_field')
            if missing in {*FIELDS, 'DATA', 'DATAVALIDADE', 'OBS'} and query and len(question.strip()) <= 150:
                return {**previous, 'document_fields': {**previous['document_fields'], missing: question.strip()},
                        'document_state': 'draft', 'decision': '', 'rendered': ''}
        if state == 'awaiting_file':
            if previous.get('new_received_attachment') and query in YES | {'usar este', 'esse', 'este'}:
                return {**previous, 'source_event_id': None, 'source_object': None, 'source_filename': '',
                        'document_state': 'draft', 'decision': '', 'rendered': ''}
            options = previous.get('file_candidates') or []
            choice = re.fullmatch(r'(?:opcao\s+)?(\d+)', query)
            if choice and 1 <= int(choice.group(1)) <= len(options):
                return {**previous, **options[int(choice.group(1))-1], 'document_state': 'draft',
                        'decision': '', 'rendered': ''}
    if not document_creation_requested(question):
        if NEW.search(query):
            for message in reversed(history[-6:]):
                old = message.get('content')
                if message.get('role') == 'user' and isinstance(old, str):
                    created = direct_document_plan(old)
                    if created:
                        return {**created, 'document_state': 'draft'}
                    break
        return None
    # Interpret simple natural-language document instructions locally. The
    # model can provide the same structured fields for more complex commands.
    person = re.search(r'\b(?:relacionad[oa] a|vinculad[oa] a|referente a|para|do cliente|da cliente)\s+(.+?)(?=\s+(?:contrato|tipo|filial|imovel)\b|$)', query)
    contract = re.search(r'\bcontrato\s*(?:n(?:umero)?\s*)?(\d+)\b', query)
    document_type = re.search(r'\b(?:tipo(?: de documento)?\s+)(.+?)(?=\s+(?:para|relacionad[oa]|contrato|filial|imovel)\b|$)', query)
    if not person and not contract and not document_type and not NEW.search(query):
        return None
    fields = {}
    if person:
        fields['PESSOARELACIONADA'] = person.group(1)
    if contract:
        fields['NUMCONTRATO'] = contract.group(1)
    if document_type:
        fields['TIPODOCUMENTO'] = document_type.group(1)
    explicit_new = NEW.search(query) or re.search(r'\b(crie|criar|cadastre|cadastrar|registre|registrar)\b', query)
    return document_plan(fields, state='draft' if explicit_new else 'awaiting_operation')


def document_continuation(question, previous):
    return bool(previous and direct_document_plan(question, previous=previous))


def contract_number(value):
    text = str(value or '').strip()
    match = re.match(r'^(\d+)\b', text)
    return match.group(1) if match else normalize(text)


def pending(plan, state, text, **extra):
    return {**plan, 'document_state': state, 'decision': '', 'rendered': text, **extra}


def need_field(plan, field, text):
    return pending(plan, 'awaiting_details', text, missing_field=field)


def resolve_document_fields(client, plan):
    items = catalog(client)
    base, _ = verified_base(client, items, 'DOCUMENTOS')
    if not base:
        raise ValueError('Não consegui confirmar a base DOCUMENTOS.')
    columns = schema(client, base)
    names = {name: columns[name]['internal'] for name in FIELDS}
    values = plan.get('document_fields', {})
    person = str(values.get('PESSOARELACIONADA') or '').strip()
    if not person:
        return None, need_field(plan, 'PESSOARELACIONADA', 'A quem o novo documento está relacionado?')
    records, exact = query_records(client, base, columns, plan_from_fields([
        {'field': 'BASE', 'value': 'DOCUMENTOS'}, {'field': 'FILTRO:PESSOARELACIONADA', 'value': person}]))
    candidates = {normalize(row.get(names['PESSOARELACIONADA'])): row.get(names['PESSOARELACIONADA']) for row in records
                  if row.get(names['PESSOARELACIONADA'])}
    if normalize(person) in candidates:
        canonical_person = candidates[normalize(person)]
    elif len(candidates) == 1:
        canonical_person = next(iter(candidates.values()))
    else:
        return None, need_field(plan, 'PESSOARELACIONADA', 'Qual pessoa cadastrada deseja vincular?' +
                                (' Opções: ' + ', '.join(candidates.values()) if candidates else ' Não encontrei essa pessoa em DOCUMENTOS.'))
    records = [row for row in records if normalize(row.get(names['PESSOARELACIONADA'])) == normalize(canonical_person)]
    contract = str(values.get('NUMCONTRATO') or '').strip()
    contracts = {}
    for row in records:
        raw = row.get(names['NUMCONTRATO'])
        if raw:
            contracts.setdefault(contract_number(raw), []).append(raw)
    if contract:
        key = contract_number(contract)
        if key not in contracts:
            return None, need_field(plan, 'NUMCONTRATO', 'Não encontrei esse contrato vinculado à pessoa. Contratos cadastrados: ' +
                                    ', '.join(sorted(contracts)) + '. Qual deseja utilizar?')
    elif len(contracts) == 1:
        key = next(iter(contracts))
    elif len(contracts) > 1:
        return None, need_field(plan, 'NUMCONTRATO', 'Qual contrato deseja vincular? Opções: ' + ', '.join(sorted(contracts)))
    else:
        key = ''
    canonical_contract = ''
    if key:
        labels = contracts[key]
        counts = Counter(labels)
        canonical_contract = max(counts, key=lambda label: (counts[label], len(str(label))))
        records = [row for row in records if contract_number(row.get(names['NUMCONTRATO'])) == key]
    resolved = {'PESSOARELACIONADA': canonical_person, 'NUMCONTRATO': canonical_contract}
    for label in ('FILIAL', 'IMOVEL'):
        candidates = {normalize(row.get(names[label])): row.get(names[label]) for row in records if row.get(names[label])}
        requested = normalize(values.get(label))
        if requested:
            matches = [value for name, value in candidates.items() if requested == name or requested in name.split(' ')]
            if len(matches) != 1:
                return None, need_field(plan, label, f'Qual {label.lower()} cadastrada deseja utilizar? Opções: ' + ', '.join(candidates.values()))
            resolved[label] = matches[0]
        elif len(candidates) == 1:
            resolved[label] = next(iter(candidates.values()))
        elif len(candidates) > 1:
            return None, need_field(plan, label, f'Qual {label.lower()} deseja vincular? Opções: ' + ', '.join(candidates.values()))
        elif label == 'FILIAL':
            return None, need_field(plan, label, 'Não consegui identificar a filial vinculada a esse contrato.')
        else:
            resolved[label] = ''
    doc_type = str(values.get('TIPODOCUMENTO') or '').strip()
    if not doc_type:
        return None, need_field(plan, 'TIPODOCUMENTO', 'Qual deve ser o tipo de documento?')
    type_rows, _ = query_records(client, base, columns, plan_from_fields([
        {'field': 'BASE', 'value': 'DOCUMENTOS'}, {'field': 'FILTRO:TIPODOCUMENTO', 'value': doc_type}]))
    types = {normalize(row.get(names['TIPODOCUMENTO'])): row.get(names['TIPODOCUMENTO']) for row in type_rows
             if row.get(names['TIPODOCUMENTO'])}
    if normalize(doc_type) in types:
        resolved['TIPODOCUMENTO'] = types[normalize(doc_type)]
    elif len(types) == 1:
        resolved['TIPODOCUMENTO'] = next(iter(types.values()))
    else:
        return None, need_field(plan, 'TIPODOCUMENTO', 'Não encontrei um tipo de documento único.' +
                                (' Opções: ' + ', '.join(types.values()) if types else ' Informe um tipo cadastrado.'))
    for label in ('DATA', 'DATAVALIDADE'):
        if values.get(label):
            try:
                raw = str(values[label])
                resolved[label] = datetime.strptime(raw, '%d/%m/%Y').date().isoformat() if '/' in raw else datetime.strptime(raw, '%Y-%m-%d').date().isoformat()
            except ValueError:
                return None, need_field(plan, label, f'Informe a data válida para {label}.')
    if values.get('OBS'):
        resolved['OBS'] = str(values['OBS'])
    return resolved, None


def document_files(db, sender, media_root, plan):
    options = [plan] if plan.get('source_event_id') and plan.get('source_object') else received_options(db, sender, plan)
    if not options:
        return [], pending(plan, 'awaiting_file', 'Envie o arquivo original que deseja cadastrar em DOCUMENTOS.')
    if len(options) > 1:
        return [], pending(plan, 'awaiting_file', 'Qual arquivo deve ser cadastrado?\n' +
                           '\n'.join(f'{index}. {option["source_filename"]}' for index, option in enumerate(options, 1)),
                           file_candidates=options)
    chosen = options[0]
    files = received_files(db, sender, media_root, chosen)
    if not files:
        return [], pending(plan, 'awaiting_file', 'O arquivo recebido não está disponível. Envie-o novamente.')
    plan.update({key: chosen[key] for key in ('source_event_id', 'source_object', 'source_filename')})
    return files, None


def document_token(fields, files):
    digests = sorted(hashlib.sha256(file['content']).hexdigest() for file in files)
    payload = ['DOCUMENTOS', *[fields.get(name, '') for name in FIELDS], digests]
    return 'WA-document-' + hashlib.sha256(json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()[:24]


def existing_document(client, fields, files):
    """Find a previously filed identical PDF for this exact document reference."""
    if not files:
        return None, None
    base = next(item for item in catalog(client) if item['name'] == 'DOCUMENTOS')
    columns = schema(client, base)
    rules = [{'field': 'FILTRO_EQ:' + name, 'value': fields[name]} for name in
             ('PESSOARELACIONADA', 'TIPODOCUMENTO', 'NUMCONTRATO', 'FILIAL', 'IMOVEL') if fields.get(name)]
    records, _ = query_records(client, base, columns, plan_from_fields([{'field': 'BASE', 'value': 'DOCUMENTOS'}, *rules]))
    wanted = {hashlib.sha256(file['content']).hexdigest() for file in files}
    for record in records:
        if not record.get('Attachments'):
            continue
        attachments = client.get_item_attachments(record['Id'], 'DOCUMENTOS')
        if wanted <= {hashlib.sha256(file['content']).hexdigest() for file in attachments}:
            return record['Id'], record.get(columns['STATUS']['internal'])
    return None, None


def execute_document(client, plan, db, sender, media_root):
    from whatsapp_attachment_actions import copy_verified

    if plan.get('decision') == 'cancel':
        return pending(plan, 'cancelled', 'Cadastro cancelado.')
    if plan.get('document_state') == 'awaiting_operation':
        return pending(plan, 'awaiting_operation', 'Deseja criar uma nova linha em DOCUMENTOS ou anexar o arquivo a um ID existente?')
    if plan.get('document_state') == 'completed' and plan.get('decision') == 'status':
        item_id = plan.get('document_id')
        recorded = client.get_item_attachments(item_id, 'DOCUMENTOS')
        wanted = set(plan.get('document_hashes', []))
        if wanted and wanted <= {hashlib.sha256(file['content']).hexdigest() for file in recorded}:
            status = client.get_item_fields(item_id, ['STATUS'], 'DOCUMENTOS').get('STATUS')
            return pending(plan, 'completed', f'Sim. Conferi novamente o documento e o anexo no ID {item_id} de DOCUMENTOS. Situação: {status or "não informada"}.')
        return pending(plan, 'failed', f'Não consegui confirmar o anexo no ID {item_id} de DOCUMENTOS.')

    if plan.get('decision') == 'repeat' and plan.get('resolved_fields'):
        return pending(plan, 'awaiting_confirmation', 'Confirma a criação do registro mostrado? Responda SIM ou NÃO.')
    if plan.get('decision') == 'status' and plan.get('document_state') == 'failed':
        files, _ = document_files(db, sender, media_root, plan) if plan.get('resolved_fields') else ([], None)
        item_id, status = existing_document(client, plan.get('resolved_fields') or {}, files)
        if item_id:
            return pending(plan, 'completed' if status == 'SUBMETIDO' else 'failed',
                           f'Conferi o PDF no ID {item_id} de DOCUMENTOS. Situação: {status}.', document_id=item_id)
        return pending(plan, 'failed', 'Ainda não consegui confirmar o cadastro. Responda TENTE NOVAMENTE para retomar.')
    files, waiting = document_files(db, sender, media_root, plan)
    if waiting:
        return waiting
    fields = plan.get('resolved_fields')
    if not fields:
        fields, waiting = resolve_document_fields(client, plan)
        if waiting:
            return waiting
    hashes = [hashlib.sha256(file['content']).hexdigest() for file in files]
    if plan.get('document_hashes') and plan['document_hashes'] != hashes:
        raise ValueError('O arquivo da proposta mudou. Não é possível confirmar o documento anterior.')
    plan.update({'resolved_fields': fields, 'document_hashes': hashes})
    token = document_token(fields, files)
    existing, status = existing_document(client, fields, files)
    own_record = client._find_item(token, 'DOCUMENTOS', 'Title') if existing and status == 'PENDENTE' else None
    if existing and not (plan.get('decision') == 'confirm' and own_record and own_record['Id'] == existing):
        return pending(plan, 'completed', f'O PDF já está cadastrado no ID {existing} de DOCUMENTOS ({status}). Conferi o conteúdo; não foi criada uma duplicidade.',
                       document_id=existing)
    if plan.get('decision') != 'confirm':
        return pending(plan, 'awaiting_confirmation', 'Confirma a criação deste registro em DOCUMENTOS? Responda SIM ou NÃO.')

    # A confirmation always applies to the frozen, resolved proposal. Submit
    # the status only after the original bytes have been verified.
    plan['approved'] = True
    date_submitted = datetime.now(ZoneInfo('America/Sao_Paulo')).date().isoformat()
    item_id = client.ensure_item(token, {**fields, 'STATUS': 'PENDENTE'}, 'DOCUMENTOS', 'Title', merge_existing=False)
    client.verify_item(item_id, fields, [], target_list='DOCUMENTOS')
    actual_files = client.get_item_attachments(item_id, 'DOCUMENTOS')
    if any(hashlib.sha256(file['content']).hexdigest() not in hashes for file in actual_files):
        raise ValueError('O registro de retomada contém outro arquivo. Não posso alterá-lo automaticamente.')
    receipts = copy_verified(client, {'name': 'DOCUMENTOS'}, item_id, files)
    client.update_item(item_id, {'STATUS': 'SUBMETIDO', 'DATASUBMETIDO': date_submitted}, target_list='DOCUMENTOS')
    client.verify_item(item_id, {**fields, 'STATUS': 'SUBMETIDO', 'DATASUBMETIDO': date_submitted},
                       [file['filename'] for file in receipts], target_list='DOCUMENTOS')
    return pending(plan, 'completed', f'Cadastro concluído no ID {item_id} de DOCUMENTOS.\n'
                   f'{fields["TIPODOCUMENTO"]} · {fields["PESSOARELACIONADA"]} · Contrato {fields["NUMCONTRATO"]}\n'
                   'PDF original conferido e situação SUBMETIDO.', document_id=item_id, approved=True)


def proposal_images(plan, event):
    fields = plan.get('resolved_fields') or {}
    labels = {'PESSOARELACIONADA': 'Pessoa relacionada', 'NUMCONTRATO': 'Contrato', 'FILIAL': 'Filial',
              'IMOVEL': 'Imóvel', 'TIPODOCUMENTO': 'Tipo de documento', 'DATA': 'Data',
              'DATAVALIDADE': 'Validade', 'OBS': 'Observação'}
    rows = [[labels.get(key, key), str(value)] for key, value in fields.items() if value]
    rows.append(['Anexo', str(plan.get('source_filename') or 'PDF recebido')])
    rows.append(['Situação após inclusão', 'SUBMETIDO'])
    return render_table(['Campo', 'Valor proposto'], rows, event, title='Novo documento',
                        context=['Base DOCUMENTOS', 'Confirme se os dados estão corretos.'])

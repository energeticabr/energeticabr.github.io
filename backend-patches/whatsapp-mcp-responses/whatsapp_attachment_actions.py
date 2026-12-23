"""Explicit, additive attachment actions with source resolution and hash readback."""
from __future__ import annotations

import hashlib
import logging
import re
from pathlib import Path

from whatsapp_catalog_recommendations import normalize
from whatsapp_database import (base_endpoint, catalog, direct_database_plan, item_attachments,
                               plan_from_fields, query_records, record_text, resolve_base, schema)
from whatsapp_database_index import search_index, tokens


ADD = re.compile(r'\b(?:adicione|adiciona|adicionar|anexe|anexa|anexar|inclua|inclui|incluir|junte|junta|vincule|vincula|copie|copia|coloque|coloca|acrescente)\b', re.I)
OBJECT = re.compile(r'\b(?:anexos?|arquivos?|contratos?|documentos?|pdfs?|fotos?|imagens?|comprovantes?|boletos?|notas? fiscais?)\b', re.I)
STATUS = re.compile(r'^(?:ja\s+)?(?:fez|concluiu|adicionou|anexou|funcionou|foi feito|esta feito)(?:\s+isso)?$')
YES = {'sim', 'adicionar', 'manter e adicionar', 'pode adicionar', 'pode anexar', 'confirmo',
       'faca entao', 'faca', 'execute', 'pode fazer', 'pode prosseguir', 'tente novamente'}


def attachment_add_requested(question):
    q = normalize(question)
    if re.match(r'^(?:como|qual|quais|quando|onde|por que|o que|e possivel|seria possivel|'
                r'posso|consigo|voce sabe|voce quer|se eu|e se|nao|nunca)\b', q):
        return False
    if question.rstrip().endswith('?') and re.match(r'^(?:voce\s+)?(?:pode|consegue|da para|poderia)\b', q):
        return False
    destination = re.search(r'\b(?:no|na|ao|em|para o|para a)\s+(?:registro\s+|item\s+)?id\s*\d+\b', q)
    return bool(ADD.search(q) and (OBJECT.search(q) or destination) and not re.search(
        r'\b(substitua|substituir|remova|remover|exclua|apague|delete|troque)\b', q))


def action_plan(target_base='', target_id=None, source_query='', source_base='', source_id=None,
                source_filename='', source_origin='search', all_files=False):
    return {'kind': 'attachment_add', 'target_base': target_base, 'target_id': target_id,
            'source_query': source_query, 'source_base': source_base, 'source_id': source_id,
            'source_filename': source_filename, 'source_origin': source_origin, 'all_files': all_files,
            'text': 'Adicionando o anexo solicitado.'}


def action_from_fields(fields):
    data = {item['field'].strip().upper(): item['value'] for item in fields if item.get('value') not in (None, '')}
    def identifier(value):
        if value is None:
            return None
        if not str(value).isdigit() or int(value) <= 0:
            raise ValueError('Informe um ID válido para o registro de origem ou destino.')
        return int(value)
    source_id = identifier(data.get('ID_ORIGEM'))
    origin = normalize(data.get('ORIGEM'))
    return action_plan(str(data.get('BASE_DESTINO') or ''), identifier(data.get('ID_DESTINO')),
                       str(data.get('BUSCA_ORIGEM') or ''), str(data.get('BASE_ORIGEM') or ''), source_id,
                       str(data.get('NOME_ARQUIVO') or ''), 'received' if origin in {'recebido', 'anexo recebido'} else
                       'record' if source_id else 'search', normalize(data.get('TODOS_ANEXOS')) in {'sim', 'true', '1'})


def direct_attachment_plan(question, history=(), last_database=None, last_action=None):
    q = normalize(question)
    past = re.fullmatch(r'\s*(?:você\s+|voce\s+)?(?:já\s+|ja\s+)?(?:adicionou|anexou|vinculou|copiou|incluiu)\s+(.+?)\s*\??\s*', question, re.I)
    if past:
        status = direct_attachment_plan('Adicione ' + past.group(1).rstrip('?!'), last_database=last_database)
        if status:
            return {**status, 'status_only': True}
    if last_action:
        state = last_action.get('action_state')
        if STATUS.fullmatch(q):
            if state == 'completed':
                return {**last_action, 'status_only': True}
            if state in {'awaiting_source', 'awaiting_target'}:
                return {**last_action, 'show_pending': True}
            if state == 'failed':
                return {**last_action, 'retry': True}
        if state == 'awaiting_source':
            options = last_action.get('action_candidates', [])
            if last_action.get('new_received_attachment') and q in YES:
                return {**last_action, 'source_origin': 'received', 'source_event_id': None, 'source_object': None,
                        'source_filename': '', 'action_state': 'pending', 'rendered': '', 'action_candidates': []}
            choice = re.fullmatch(r'(?:(?:opcao|numero|escolho|adicione|anexe)\s+)?(\d+|primeiro|segundo|terceiro)', q)
            index = 0
            if choice:
                value = choice.group(1)
                index = int(value) if value.isdigit() else {'primeiro': 1, 'segundo': 2, 'terceiro': 3}[value]
            elif q in YES and len(options) == 1:
                index = 1
            if 1 <= index <= len(options):
                selected = options[index - 1]
                return {**last_action, **selected, 'action_state': 'pending', 'action_candidates': [],
                        'rendered': '', 'show_pending': False, 'all_files': False}
            if q in YES:
                return {**last_action, 'show_pending': True}
            named = [option for option in options if normalize(option.get('source_filename')) == q]
            if len(named) == 1:
                return {**last_action, **named[0], 'action_state': 'pending', 'rendered': '', 'action_candidates': []}
            if not options and OBJECT.search(q) and not question.rstrip().endswith('?'):
                return {**last_action, 'source_origin': 'search', 'source_query': question.strip(),
                        'source_id': None, 'source_base': '', 'source_filename': '',
                        'action_state': 'pending', 'rendered': ''}
        if state == 'awaiting_target':
            if q in YES:
                return {**last_action, 'show_pending': True}
            base = re.fullmatch(r'(?:base de dados |base |lista )([\w ]+)|(\w+)', q)
            identifier = re.fullmatch(r'(?:(?:id|registro|item)\s*)?(\d+)', q)
            if identifier and not last_action.get('target_id'):
                return {**last_action, 'target_id': int(identifier.group(1)), 'action_state': 'pending', 'rendered': ''}
            if base and not last_action.get('target_base'):
                return {**last_action, 'target_base': base.group(1) or base.group(2), 'action_state': 'pending', 'rendered': ''}
        if state == 'failed' and (q in YES or re.fullmatch(r'(?:tente novamente|refaca|execute|faca novamente)', q)):
            perform = q in {'faca entao', 'faca', 'execute', 'pode fazer', 'adicionar', 'manter e adicionar', 'pode anexar', 'pode adicionar'}
            return {**last_action, 'retry': True, 'rendered': '',
                    'status_only': bool(last_action.get('status_only') and not perform)}

    if not attachment_add_requested(question):
        # Recover an earlier explicit order if the former assistant merely
        # confirmed the intent and the user is asking whether it was done.
        if q in (YES - {'sim', 'confirmo'}) or STATUS.fullmatch(q):
            for message in reversed(history[-10:]):
                old = message.get('content')
                if message.get('role') != 'user' or not isinstance(old, str):
                    continue
                if attachment_add_requested(old):
                    return direct_attachment_plan(old, last_database=last_database)
                if normalize(old) not in YES and not STATUS.fullmatch(normalize(old)):
                    break
        return None

    # The destination is a record ID and its named data base. The left side
    # is the source document or attachment, never a replacement instruction.
    command = re.search(ADD.pattern + r'\s+(.+?)'
                        r'\s+(?:ao|no|na|em|para o|para a|a)\s+(?:(?:registro|item|lançamento)\s+)?(?:de\s+)?'
                        r'ID\s*#?\s*(\d+)(?:\s+(?:d[aeo]|em|na)\s+(?:(?:base de dados|base|lista)\s+)?(.+?))?\s*[.!?]?$',
                        question, re.I)
    if not command:
        command = re.search(ADD.pattern + r'\s+(.+?)'
                            r'\s+(?:na|em|para a)\s+(?:base de dados |base |lista )?(.+?)\s*[, ]+\s*(?:no\s+)?ID\s*#?\s*(\d+)\s*[.!?]?$',
                            question, re.I)
        if not command:
            attached = re.search(ADD.pattern + r'\s+(?:ao|no|na|em|para o|para a)\s+(?:(?:registro|item)\s+)?'
                                 r'ID\s*#?\s*(\d+)(?:\s+(?:d[aeo]|em|na)\s+(?:(?:base de dados|base|lista)\s+)?(.+?))?\s*[.!?]?$',
                                 question, re.I)
            if not attached:
                return None
            identifier, base = attached.groups()
            return action_plan((base or (last_database or {}).get('database') or '').strip(), int(identifier),
                               source_origin='received')
        source, target_base, target_id = command.groups()
    else:
        source, target_id, target_base = command.groups()
    source = re.sub(r'^(?:o|a|os|as|um|uma)\s+', '', source.strip(), flags=re.I)
    target_base = (target_base or (last_database or {}).get('database') or '').strip().rstrip('.,!')
    target_id = int(target_id)
    all_files = bool(re.search(r'\b(todos|todas|os anexos|os arquivos)\b', normalize(source)))
    previous_record = (last_database or {}).get('resolved_record')
    if re.search(r'\b(esse|essa|este|esta|deste|desta|enviado|enviei|mandei|recebido)\b', normalize(source)):
        if previous_record and not re.search(r'\b(enviei|mandei|recebido|enviado)\b', normalize(source)):
            return action_plan(target_base, target_id, source_base=previous_record['database'],
                               source_id=previous_record['id'], source_origin='record', all_files=all_files)
        return action_plan(target_base, target_id, source_origin='received', all_files=all_files)
    explicit = re.search(r'\bID\s*#?\s*(\d+)(?:\s+(?:d[aeo]|em|na)\s+(?:base |lista )?(.+))?$', source, re.I)
    if explicit:
        return action_plan(target_base, target_id, source_base=explicit.group(2) or target_base,
                           source_id=int(explicit.group(1)), source_origin='record', all_files=all_files)
    return action_plan(target_base, target_id, source_query=source, all_files=all_files)


def attachment_continuation(question, previous):
    if not previous:
        return False
    q = normalize(question)
    if STATUS.fullmatch(q):
        return True
    if previous.get('action_state') in {'awaiting_source', 'awaiting_target', 'failed'}:
        return bool(direct_attachment_plan(question, last_action=previous))
    return False


def verified_base(client, items, name):
    matches, exact = resolve_base(items, name)
    if not exact:
        return None, [item['name'] for item in matches]
    item = matches[0]
    live = client._request('GET', base_endpoint(item), params={'$select': 'Id,Title'})
    if str(live.get('Id', '')).lower() != item['id'].lower() or live.get('Title') != item['name']:
        raise ValueError('A identificação da base mudou durante a consulta. Tente novamente.')
    return item, []


def source_options(client, items, plan):
    """Return actual files and whether the source was unambiguous and exact."""
    source_id = plan.get('source_id')
    source_base = plan.get('source_base')
    needle = plan.get('source_query') or ''
    explicit_name = plan.get('source_filename') or ''
    found = []

    def append_record(item, record, columns, require_query=False):
        identifier = int(record.get('Id') or record.get('ID'))
        if item['library']:
            names = [str(record['FileLeafRef'])] if record.get('FSObjType') == 0 and record.get('FileLeafRef') else []
        else:
            names = sorted(client.get_attachment_names(identifier, item['name'])) if record.get('Attachments') else []
        if explicit_name:
            names = [name for name in names if normalize(name) == normalize(explicit_name)]
        if require_query:
            valid = normalize(' '.join([item['name'], *(str(record.get(column['internal']) or '') for column in columns.values()), *names]))
            if not all(word in valid for word in tokens(needle)):
                return
            matching_names = [name for name in names if all(word in normalize(name) for word in tokens(needle))]
            if matching_names:
                names = matching_names
        if item['name'] == plan.get('target_base') and identifier == plan.get('target_id') and not source_id:
            return
        found.extend({'source_origin': 'record', 'source_base': item['name'], 'source_id': identifier,
                      'source_filename': name, 'label': record_text(record, columns, [])} for name in names)

    if source_id:
        item, choices = verified_base(client, items, source_base)
        if not item:
            raise ValueError('Qual é a base do registro de origem?' + (' Opções: ' + ', '.join(choices) if choices else ''))
        columns = schema(client, item)
        records, _ = query_records(client, item, columns, {**plan_from_fields([]), 'record_id': source_id})
        for record in records:
            append_record(item, record, columns)
        return found, True

    inferred = direct_database_plan('Envie o ' + needle) if needle else None
    if source_base or (inferred and inferred.get('database')):
        item, choices = verified_base(client, items, source_base or inferred['database'])
        if source_base and not item:
            raise ValueError('Não consegui identificar a base de origem.' + (' Opções: ' + ', '.join(choices) if choices else ''))
        if item and (not item['library'] or item['count'] <= 10000):
            columns = schema(client, item)
            lookup = inferred or {**plan_from_fields([]), 'query': needle}
            records, exact = query_records(client, item, columns, lookup)
            for record in records:
                append_record(item, record, columns)
            if found:
                return found, exact
    if not needle:
        return [], False
    base_ids = [item['id'] for item in items if source_base and normalize(item['name']) == normalize(source_base)]
    hits, exact, coverage = search_index(client, needle, base_ids=base_ids, require_files=True, limit=40)
    by_id = {item['id']: item for item in items}
    truncated = False
    for position, hit in enumerate(hits):
        item = by_id.get(hit['base_id'])
        if not item:
            continue
        columns = schema(client, item)
        records, _ = query_records(client, item, columns, {**plan_from_fields([]), 'record_id': hit['item_id']})
        for record in records:
            append_record(item, record, columns, require_query=exact)
        if len(found) >= 12:
            truncated = position + 1 < len(hits)
            break
    return found, exact and not truncated and coverage['bases'] == coverage['indexed_bases'] and not coverage['errors'] and len(hits) < 40


def safe_filename(filename):
    name = Path(str(filename).replace('\\', '/')).name.strip()
    if not name or name in {'.', '..'} or any(ord(char) < 32 for char in name):
        raise ValueError('Nome do anexo inválido.')
    if len(name) > 220:
        suffix = Path(name).suffix
        name = Path(name).stem[:220 - len(suffix)] + suffix
    return name


def copy_verified(client, target, target_id, attachments):
    """Add verified bytes; existing files are retained, including name collisions."""
    def digest(file):
        return hashlib.sha256(file['content']).hexdigest()

    base = target['name']
    before = client.get_item_attachments(target_id, base)
    if set(client.get_attachment_names(target_id, base)) != {file['filename'] for file in before}:
        raise ValueError('Não consegui conferir todos os anexos existentes no destino. Tente novamente.')
    current = before
    receipts = []
    for attachment in attachments:
        name = safe_filename(attachment['filename'])
        content = attachment['content']
        if not isinstance(content, bytes) or not content:
            raise ValueError('O conteúdo original do anexo não está disponível.')
        checksum = digest(attachment)
        if attachment.get('size') is not None and int(attachment['size']) != len(content):
            raise ValueError('O tamanho do arquivo original divergiu; o anexo não foi copiado.')
        duplicate = next((file for file in current if digest(file) == checksum), None)
        if duplicate:
            receipts.append({'filename': duplicate['filename'], 'sha256': checksum, 'size': len(content), 'already': True})
            continue
        occupied = {file['filename'].casefold() for file in current}
        if name.casefold() in occupied:
            original = Path(name)
            name = f'{original.stem[:175]} ({checksum[:12]}){original.suffix}'
            if name.casefold() in occupied:
                raise ValueError('Há um anexo com o mesmo nome e conteúdo diferente; não foi possível adicionar uma cópia sem conflito.')
        try:
            client.ensure_attachment(target_id, name, content, attachment.get('mime_type'), target_list=base)
        except Exception:
            # An interrupted upload may have succeeded. Only the readback of
            # the exact bytes establishes completion.
            logging.getLogger(__name__).warning('whatsapp_attachment_upload_interrupted')
        current = client.get_item_attachments(target_id, base)
        verified = next((file for file in current if file['filename'].casefold() == name.casefold() and digest(file) == checksum), None)
        if not verified:
            partial = f' Já confirmei {len(receipts)} dos {len(attachments)} arquivos solicitados.' if receipts else ''
            raise ValueError(f'Não consegui confirmar a gravação do anexo {name}.{partial} Nenhum arquivo existente foi substituído.')
        receipts.append({'filename': verified['filename'], 'sha256': checksum, 'size': len(content), 'already': False})
    retained = all(any(file['filename'] == old['filename'] and digest(file) == digest(old) for file in current) for old in before)
    if not retained:
        raise ValueError('O arquivo solicitado foi confirmado, mas a coleção de anexos mudou durante a operação. Confira o registro antes de repetir.')
    return receipts


def stored_files(client, items, chosen):
    item, _ = verified_base(client, items, chosen['source_base'])
    if not item:
        raise ValueError('A base de origem não está mais disponível.')
    columns = schema(client, item)
    records, _ = query_records(client, item, columns, {**plan_from_fields([]), 'record_id': chosen['source_id']})
    if not records:
        raise ValueError('O registro de origem não existe mais.')
    files = item_attachments(client, item, records[0])
    return [file for file in files if not chosen.get('source_filename') or
            file['filename'].casefold() == chosen['source_filename'].casefold()]


def received_options(db, sender, plan):
    from json import loads
    row = db.execute('SELECT event_id, attachments FROM received_attachments WHERE sender=? ORDER BY rowid DESC LIMIT 1',
                     (sender,)).fetchone()
    if not row:
        return []
    event_id, raw = row
    filename = plan.get('source_filename')
    return [{'source_origin': 'received', 'source_event_id': event_id, 'source_filename': attachment['original_name'],
             'source_object': attachment['object_name'], 'label': 'Arquivo recebido no WhatsApp'}
            for attachment in loads(raw) if not filename or normalize(attachment['original_name']) == normalize(filename)]


def received_files(db, sender, root, chosen):
    from json import loads
    from whatsapp_mcp import attachment_path, attachment_mime, attachment_name
    row = db.execute('SELECT attachments FROM received_attachments WHERE sender=? AND event_id=?',
                     (sender, chosen['source_event_id'])).fetchone()
    if not row:
        raise ValueError('O anexo recebido não está mais disponível.')
    files = []
    for attachment in loads(row[0]):
        if attachment['object_name'] != chosen.get('source_object'):
            continue
        name = attachment_name(attachment)
        path = attachment_path(root, attachment)
        files.append({'filename': name, 'content': path.read_bytes(), 'mime_type': attachment_mime(attachment, name),
                      'size': int(attachment['size'])})
    return files


def pending_result(plan, state, text, **metadata):
    return {**plan, 'action_state': state, 'rendered': text, **metadata}


def execute_attachment_action(client, plan, db, sender, media_root):
    if plan.get('show_pending'):
        return pending_result(plan, plan['action_state'], plan['rendered'])
    items = catalog(client)
    if not plan.get('target_base') or not plan.get('target_id'):
        question = 'Qual é a base de dados do registro de destino?' if not plan.get('target_base') else 'Qual é o ID do registro de destino?'
        return pending_result(plan, 'awaiting_target', question)
    target, options = verified_base(client, items, plan['target_base'])
    if not target:
        return pending_result(plan, 'awaiting_target', 'Qual é a base de destino?' + (' Opções semelhantes: ' + ', '.join(options) if options else ''),
                              target_base='')
    if target['library'] or target.get('enable_attachments') is False:
        raise ValueError(f'A base {target["name"]} não aceita anexos em registros.')
    target_id = int(plan['target_id'])
    columns = schema(client, target)
    records, _ = query_records(client, target, columns, {**plan_from_fields([]), 'record_id': target_id})
    if not records:
        raise ValueError(f'O registro ID {target_id} não existe na base {target["name"]}.')
    plan = {**plan, 'target_base': target['name']}
    if plan.get('status_only') and plan.get('attachment_receipts'):
        receipts = plan.get('attachment_receipts', [])
        current = client.get_item_attachments(target_id, target['name'])
        if receipts and all(any(hashlib.sha256(file['content']).hexdigest() == receipt['sha256'] for file in current) for receipt in receipts):
            return pending_result(plan, 'completed', f'Sim. Conferi novamente: o(s) anexo(s) está(ão) no ID {target_id} de {target["name"]}.')
        return pending_result(plan, 'failed', f'Não consegui confirmar todos os anexos no ID {target_id} de {target["name"]}.')
    if plan.get('source_origin') == 'received':
        options = [plan] if plan.get('source_event_id') and plan.get('source_object') else received_options(db, sender, plan)
        exact = True
    else:
        options, exact = source_options(client, items, plan)
    if not options:
        return pending_result(plan, 'awaiting_source', 'Não encontrei o arquivo de origem. Informe o ID, o nome do arquivo ou envie o anexo.')
    source_records = {(option.get('source_origin'), option.get('source_base'), option.get('source_id'),
                       option.get('source_event_id')) for option in options}
    if not exact or (len(options) > 1 and (not plan.get('all_files') or len(source_records) > 1)):
        text = 'Encontrei estes arquivos de origem. Qual devo adicionar ao registro?'
        for position, option in enumerate(options[:12], 1):
            text += f'\n{position}. {option.get("source_base", "Anexo recebido")} {option.get("source_id") or ""} — {option["source_filename"]}'
            if option.get('label'):
                text += '\n   ' + option['label']
        if len(options) > 12:
            text += '\nExibindo as primeiras 12 opções. Informe o ID da origem para pesquisar outras.'
        return pending_result(plan, 'awaiting_source', text, action_candidates=options[:12])
    chosen = options if plan.get('all_files') else options[:1]
    files = []
    if len(chosen) > 1 and all(option['source_origin'] == 'record' for option in chosen):
        names = {option['source_filename'].casefold() for option in chosen}
        files = [file for file in stored_files(client, items, {**chosen[0], 'source_filename': ''})
                 if file['filename'].casefold() in names]
        if {file['filename'].casefold() for file in files} != names:
            raise ValueError('A lista de arquivos da origem mudou durante a consulta. Confira os arquivos antes de adicionar.')
    else:
        for option in chosen:
            files.extend(received_files(db, sender, media_root, option) if option['source_origin'] == 'received' else
                         stored_files(client, items, option))
    if not files:
        raise ValueError('O conteúdo do anexo de origem não está disponível.')
    if plan.get('status_only'):
        current = client.get_item_attachments(target_id, target['name'])
        receipts = []
        for source in files:
            checksum = hashlib.sha256(source['content']).hexdigest()
            match = next((target_file for target_file in current if hashlib.sha256(target_file['content']).hexdigest() == checksum), None)
            if not match:
                return pending_result(plan, 'failed', f'Não encontrei o arquivo {source["filename"]} no ID {target_id} de {target["name"]}.')
            receipts.append({'filename': match['filename'], 'sha256': checksum, 'size': len(match['content']), 'already': True})
        return pending_result(plan, 'completed', f'Sim. Conferi o(s) arquivo(s) no ID {target_id} de {target["name"]}: ' +
                              ', '.join(receipt['filename'] for receipt in receipts) + '.', attachment_receipts=receipts)
    receipts = copy_verified(client, target, target_id, files)
    added = sum(not item['already'] for item in receipts)
    text = (f'Adicionei {added} anexo(s) ao ID {target_id} de {target["name"]}.' if added else
            f'O(s) arquivo(s) já está(ão) no ID {target_id} de {target["name"]}.')
    text += '\n' + '\n'.join('• ' + item['filename'] for item in receipts)
    text += '\nConferi o conteúdo gravado e os anexos que já estavam no registro.'
    return pending_result(plan, 'completed', text, attachment_receipts=receipts, action_candidates=[])

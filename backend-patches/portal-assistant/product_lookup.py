"""Consultas de produtos no portal, restritas ao histórico da conversa autorizada."""
import re
import sqlite3
import time
from collections import defaultdict
from contextlib import closing

from whatsapp_database import normalize, pages


def intent(question, history):
    text = normalize(question.split('\nResponda diretamente', 1)[0])
    confirm = text in {'isso', 'isso mesmo', 'sim', 'exato', 'correto', 'pode', 'pode consultar'}
    subfamily = r'\bsub ?familias?\b'
    if confirm:
        if not history:
            return None
        last_question, last_answer = history[0]
        if not re.search(subfamily, normalize(last_question.splitlines()[0] + ' ' + last_answer)) and not (
                normalize(last_question).startswith('dos produtos ') and len(history) > 1
                and re.search(subfamily, normalize(history[1][0]))):
            return None
    elif not re.search(subfamily, text) and not re.search(r'\bprodutos?\b', text):
        return None

    def supplier(query):
        match = re.search(
            r'\bprodutos?\s+(?:(?:ja )?(?:foram )?lancados? |comprados? )?'
            r'(?:em nome de|do|da|de|para|pro|pra)\s+(?:(?:o |a )?fornecedora? )?(.+)$', query)
        if match and not re.search(r'\b(?:em|com|por|entre|desde|na|no|e|que|ate|para)\b|\b\d{4}\b', match[1]):
            return match[1]
        return None

    name = supplier(text)
    wants_subfamily = bool(re.search(subfamily, text)) or confirm
    if name and not wants_subfamily and text.startswith(('dos produtos', 'das mercadorias', 'produtos de')):
        wants_subfamily = bool(history and re.search(subfamily, normalize(history[0][0])))
    if not wants_subfamily and not re.match(r'^(quais|liste|listar|mostre|me mostre|produtos)\b', text):
        return None
    if re.search(r'\b(valor|valores|precos?|quantidades?|datas?|ids?|quanto|quantos|total|custo|saldos?|pagos?|lance|altere|cadastre|filial|obra|ontem|hoje|mes|ano|unidades?)\b', text):
        return None
    if wants_subfamily and not name:
        if not confirm and not (re.search(r'\b(desses|destes|esses|estes|cada um|deles|isso|anterior)\b', text)
                                or text.endswith(('subfamilia', 'subfamilias'))):
            return None
        for question_before, _ in history:
            query = normalize(question_before.split('\nResponda diretamente', 1)[0])
            name = supplier(query)
            if name or not re.search(r'\b(subfamilias?|cada|isso|sim|exato|correto|deles|pode)\b', query):
                break
    return (name, wants_subfamily) if name else None


def records(client, title, fields):
    keys = [client._internal_field(title, field) for field in fields]
    endpoint = client._list_endpoint(title) + '/items'
    for row in pages(client, endpoint, {'$select': ','.join(keys), '$top': '5000'}):
        yield tuple(str(row[key] or '').strip() for key in keys)


def lookup(client, name, wants_subfamily):
    suppliers = defaultdict(dict)
    for supplier, product in records(client, 'LANCAMENTOS', ['FORNECEDOR', 'PRODUTO']):
        if product and f' {name} ' in f' {normalize(supplier)} ':
            suppliers[supplier].setdefault(normalize(product), product)
    exact = [s for s in suppliers if normalize(s) == name]
    matches = exact or list(suppliers)
    if not matches:
        return 'Não encontrei lançamentos desse fornecedor.'
    if len(matches) > 1:
        return 'Qual fornecedor?\n' + '\n'.join(sorted(matches))
    products = suppliers[matches[0]]
    if not wants_subfamily:
        return '\n'.join(sorted(products.values()))
    families = defaultdict(set)
    for product, family in records(client, 'CADASTROPRODUTO', ['PRODUTO', 'SUBFAMÍLIA']):
        key = normalize(product)
        if key in products and family:
            families[key].add(family)
    lines = []
    for key, label in sorted(products.items()):
        values = families.get(key, set())
        if len(values) > 1:
            result = 'Cadastros divergentes: ' + ', '.join(sorted(values))
        elif values:
            result = next(iter(values))
        else:
            result = 'Subfamília não localizada'
        lines.append(f'{label} — {result}')
    return '\n'.join(lines)


def product_answer(bridge, event, assistant):
    question = event['text'].split('\nResponda diretamente', 1)[0]
    if not re.search(r'\b(produtos?|sub ?familias?|isso|sim|exato|correto|pode)\b', normalize(question)):
        return None
    with closing(sqlite3.connect(assistant.JOURNAL, timeout=5)) as db:
        assistant.ensure_reply_table(db)
        history = db.execute(
            'SELECT question,answer FROM replies WHERE sender=? AND created_at>=? ORDER BY rowid DESC LIMIT 12',
            (event['sender'], int(time.time()) - assistant.MEDIA_CONTEXT_SECONDS)).fetchall()
        request = intent(question, history)
        if not request:
            return None
        with bridge.lock:
            answer = lookup(bridge.engine.sharepoint, *request)
        with db:
            db.execute('INSERT INTO replies(sender,event_id,question,answer,created_at) VALUES(?,?,?,?,?)',
                       (event['sender'], event['message_id'], question, answer, int(time.time())))
        return answer

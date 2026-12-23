"""Private, read-only discovery index for SharePoint records and file names.

The index identifies candidates; the WhatsApp query always rereads a selected
record and its attachments from the authoritative source.
"""
from __future__ import annotations

import copy
import json
import logging
import os
import sqlite3
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import closing
from datetime import datetime, timezone
from difflib import SequenceMatcher
from pathlib import Path

from whatsapp_catalog_recommendations import normalize


INDEX_PATH = Path('/var/lib/energetica-whatsapp/codex/database-search.sqlite3')
PAGE_SIZE = 5000
INDEX_VERSION = '1'
STOP = {'o', 'a', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'um', 'uma', 'e', 'no', 'na',
        'para', 'por', 'em', 'com', 'me', 'envie', 'mande', 'procure', 'busque', 'localize',
        'arquivo', 'arquivos', 'anexo', 'anexos', 'documento', 'documentos', 'base', 'bases'}


def tokens(query):
    return list(dict.fromkeys(word for word in normalize(query).split() if word not in STOP))[:16]


def initialize(db):
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA busy_timeout=10000')
    db.executescript("""
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS bases (
            base_id TEXT PRIMARY KEY, title TEXT NOT NULL, library INTEGER NOT NULL,
            source_version TEXT, expected_count INTEGER, indexed_at TEXT,
            indexed_count INTEGER, error TEXT
        );
        CREATE TABLE IF NOT EXISTS records (
            id INTEGER PRIMARY KEY, base_id TEXT NOT NULL, item_id INTEGER NOT NULL,
            label TEXT NOT NULL, text TEXT NOT NULL, attachment_names TEXT NOT NULL,
            file_ref TEXT, has_files INTEGER NOT NULL, UNIQUE(base_id, item_id)
        );
        CREATE INDEX IF NOT EXISTS records_base ON records(base_id);
        CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
            text, attachment_names, label, tokenize='unicode61 remove_diacritics 2'
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS search_vocab USING fts5vocab(search_fts, 'row');
    """)


def source_version(item):
    return json.dumps([item.get('modified'), item.get('deleted'), item.get('count')], ensure_ascii=False)


def rows_for_index(client, item):
    from whatsapp_database import base_endpoint, schema, record_text

    endpoint = base_endpoint(item) + '/items'
    columns = schema(client, item)
    library = item['library']
    if library:
        wanted = ['Id', 'FileLeafRef', 'FileRef', 'FSObjType', 'Modified']
    else:
        wanted = list(dict.fromkeys(column['internal'] for column in columns.values()
                                    if 'html' not in column['internal'].casefold()))
    expanded = not library and item.get('enable_attachments') is not False
    projected = True
    after = 0
    result = []
    while True:
        params = {'$select': ','.join(wanted + (['AttachmentFiles/FileName'] if expanded else [])),
                  '$orderby': 'Id asc', '$filter': f'Id gt {after}', '$top': str(PAGE_SIZE)}
        if expanded:
            params['$expand'] = 'AttachmentFiles'
        if not projected:
            params.pop('$select', None)
        try:
            payload = client._request('GET', endpoint, params=params)
        except Exception as exc:
            # Some lists do not support expansion. Retain searchable record
            # fields; the exact attachment list remains available live.
            if not result and getattr(getattr(exc, 'response', None), 'status_code', None) == 400:
                if projected and not library:
                    projected = False
                    continue
                if expanded:
                    expanded = False
                    continue
            raise
        values = payload.get('value') if isinstance(payload, dict) else None
        if not isinstance(values, list):
            raise RuntimeError('Incomplete database page')
        if not values:
            break
        for row in values:
            identifier = row.get('Id') or row.get('ID')
            if type(identifier) is not int or identifier <= after:
                raise RuntimeError('Database pagination did not advance')
            after = identifier
            if library:
                label = str(row.get('FileLeafRef') or '')
                file_ref = str(row.get('FileRef') or '')
                text = normalize(' '.join([label, file_ref, item['name']]))
                names = normalize(label) if row.get('FSObjType') == 0 else ''
                has_files = row.get('FSObjType') == 0
            else:
                label = record_text(row, columns, [])[:500]
                file_ref = None
                text = normalize(' '.join([item['name'], *(str(row.get(field) or '')[:1200]
                                                         for field in wanted if field not in {'Id', 'Attachments'})]))[:6000]
                attachments = row.get('AttachmentFiles') or []
                if isinstance(attachments, dict):
                    attachments = attachments.get('results') or attachments.get('value') or []
                names = normalize(' '.join(str(file.get('FileName') or '') for file in attachments
                                           if isinstance(file, dict)))[:4000]
                has_files = bool(row.get('Attachments') or attachments)
            result.append((item['id'], identifier, label, text, names, file_ref, int(has_files)))
        if len(result) > 500000:
            raise RuntimeError('Database index item limit exceeded')
    return result


def clone_client(client):
    reader = copy.copy(client)
    reader._field_cache = copy.deepcopy(client._field_cache)
    reader._field_type_cache = copy.deepcopy(client._field_type_cache)
    reader.session = copy.deepcopy(client.session)
    return reader


def read_base(client, item):
    reader = clone_client(client)
    try:
        return rows_for_index(reader, item)
    finally:
        reader.session.close()


def replace_base(db, item, records):
    with db:
        db.execute('DELETE FROM search_fts WHERE rowid IN (SELECT id FROM records WHERE base_id=?)', (item['id'],))
        db.execute('DELETE FROM records WHERE base_id=?', (item['id'],))
        db.executemany('INSERT INTO records(base_id,item_id,label,text,attachment_names,file_ref,has_files) '
                       'VALUES(?,?,?,?,?,?,?)', records)
        db.execute('INSERT INTO search_fts(rowid,text,attachment_names,label) '
                   'SELECT id,text,attachment_names,label FROM records WHERE base_id=?', (item['id'],))
        db.execute('UPDATE bases SET source_version=?, indexed_at=?, indexed_count=?, error=NULL WHERE base_id=?',
                   (source_version(item), datetime.now(timezone.utc).isoformat(), len(records), item['id']))


def refresh(client, path=INDEX_PATH, *, workers=3, include_libraries=True):
    from whatsapp_database import catalog

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.is_symlink():
        raise ValueError('Unsafe index path')
    with closing(sqlite3.connect(path, timeout=30)) as db:
        os.chmod(path, 0o600)
        initialize(db)
        old_site = db.execute("SELECT value FROM meta WHERE key='site'").fetchone()
        if old_site and old_site[0] != client.site_url:
            raise ValueError('Index belongs to a different SharePoint site')
        items = catalog(client)
        with db:
            db.execute("INSERT OR REPLACE INTO meta VALUES('site',?)", (client.site_url,))
            db.execute("INSERT OR REPLACE INTO meta VALUES('version',?)", (INDEX_VERSION,))
            db.execute("INSERT OR REPLACE INTO meta VALUES('catalog_count',?)", (str(len(items)),))
            known = {row[0]: row[1:] for row in db.execute('SELECT base_id,source_version,indexed_at,error FROM bases')}
            current = {item['id'] for item in items}
            # A hidden, removed or inaccessible base must not remain discoverable.
            for identifier in set(known) - current:
                db.execute('DELETE FROM search_fts WHERE rowid IN (SELECT id FROM records WHERE base_id=?)', (identifier,))
                db.execute('DELETE FROM records WHERE base_id=?', (identifier,))
                db.execute('DELETE FROM bases WHERE base_id=?', (identifier,))
            pending = []
            for item in items:
                db.execute('INSERT INTO bases(base_id,title,library,expected_count) VALUES(?,?,?,?) '
                           'ON CONFLICT(base_id) DO UPDATE SET title=excluded.title,library=excluded.library,expected_count=excluded.expected_count',
                           (item['id'], item['name'], int(item['library']), item['count']))
                old = known.get(item['id'])
                if (include_libraries or not item['library']) and (not old or old[0] != source_version(item)
                                                                     or not old[1] or old[2]):
                    pending.append(item)
        pending.sort(key=lambda item: (item['library'], item['count']))
        failures = []
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix='database-index') as pool:
            jobs = {pool.submit(read_base, client, item): item for item in pending}
            for job in as_completed(jobs):
                item = jobs[job]
                try:
                    records = job.result()
                    replace_base(db, item, records)
                except Exception as exc:
                    with db:
                        db.execute('UPDATE bases SET error=? WHERE base_id=?', (type(exc).__name__, item['id']))
                    failures.append((item['name'], type(exc).__name__))
                if item['library'] or len(pending) < 20:
                    logging.info('Index refreshed for base %s', item['name'])
        coverage = index_coverage(db)
        return {**coverage, 'refreshed': len(pending) - len(failures), 'failures': failures}


def index_coverage(db):
    total, indexed, errors, count = db.execute(
        'SELECT count(*),sum(indexed_at IS NOT NULL),sum(error IS NOT NULL),sum(indexed_count) FROM bases').fetchone()
    return {'bases': total or 0, 'indexed_bases': indexed or 0, 'errors': errors or 0, 'records': count or 0}


def fts_group(words):
    return '(' + ' OR '.join('"' + word.replace('"', '""') + '"*' for word in words) + ')'


def search_index(client, query, *, base_ids=(), limit=40, path=INDEX_PATH, require_files=False, allow_partial=False):
    words = tokens(query)
    path = Path(path)
    if not words or not path.is_file():
        return [], False, {'bases': 0, 'indexed_bases': 0, 'errors': 0, 'records': 0}
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True, timeout=10)) as db:
        db.row_factory = sqlite3.Row
        site = db.execute("SELECT value FROM meta WHERE key='site'").fetchone()
        if not site or site[0] != client.site_url:
            return [], False, {'bases': 0, 'indexed_bases': 0, 'errors': 0, 'records': 0}
        coverage = index_coverage(db)
        sql = ('SELECT r.base_id,r.item_id,r.label,r.attachment_names,r.file_ref,r.has_files,b.title,'
               'bm25(search_fts,1.0,3.0,2.0) AS score FROM search_fts '
               'JOIN records r ON r.id=search_fts.rowid JOIN bases b ON b.base_id=r.base_id '
               'WHERE search_fts MATCH ?')
        extra = []
        if base_ids:
            sql += ' AND r.base_id IN (' + ','.join('?' for _ in base_ids) + ')'
            extra.extend(base_ids)
        if require_files:
            sql += ' AND r.has_files=1'
        sql += ' ORDER BY score LIMIT ?'
        def search(groups):
            return [dict(row) for row in db.execute(sql, [' AND '.join(fts_group(group) for group in groups), *extra, limit])]
        exact = search([[word] for word in words])
        if exact:
            return exact, True, coverage
        groups = []
        for word in words:
            candidates = db.execute('SELECT term FROM search_vocab WHERE term>=? AND term<? AND length(term) BETWEEN ? AND ?',
                                    (word[:1], chr(ord(word[0]) + 1), max(2, len(word)-2), len(word)+2)).fetchall()
            scored = sorted(((SequenceMatcher(None, word, row[0]).ratio(), row[0]) for row in candidates),
                            key=lambda pair: -pair[0])
            groups.append([word] + [term for score, term in scored[:4] if score >= 0.72 and term != word])
        similar = search(groups)
        if similar or not allow_partial or len(groups) == 1:
            return similar, False, coverage
        # Partial matches are candidates for live inspection of the file's
        # contents, not confirmed search results.
        return [dict(row) for row in db.execute(sql, [' OR '.join(fts_group(group) for group in groups), *extra, limit])], False, coverage


def main():
    import fcntl
    root = Path('/opt/energetica-whatsapp')
    sys.path.extend([str(root), str(root / 'worker')])
    from local_app import load_env, build_engine

    logging.basicConfig(level=logging.INFO)
    INDEX_PATH.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    lock_path = INDEX_PATH.with_suffix('.lock')
    with lock_path.open('a') as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(json.dumps({'status': 'already_running'}))
            return
        load_env(Path('/etc/energetica-whatsapp.env'))
        result = refresh(build_engine().sharepoint)
        print(json.dumps(result, ensure_ascii=False))
        if result['failures']:
            # Preserve usable preceding data while making failed bases explicit.
            logging.warning('Database index refresh had %d failed bases', len(result['failures']))


if __name__ == '__main__':
    main()

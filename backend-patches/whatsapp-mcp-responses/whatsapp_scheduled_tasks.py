"""Read-only scheduled-task inventory and status formatting for private WhatsApp."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo


SNAPSHOT_ROOT = Path('/var/lib/energetica-whatsapp/codex/scheduled-status')
TZ = ZoneInfo('America/Sao_Paulo')
SOURCES = {'local': 'Codex no computador', 'cloud': 'Tarefas na nuvem', 'server': 'Servidor Energético'}
STATUSES = {'active': 'Ativa', 'paused': 'Pausada', 'finished': 'Encerrada',
            'disabled': 'Desativada', 'unknown': 'Situação indisponível'}
RUN_STATES = {'completed': 'Concluída', 'in_progress': 'Em execução', 'failed': 'Falhou',
              'no_update': 'Sem novidades', 'unknown': 'Resultado indisponível'}
SNAPSHOT_MAX_BYTES = 2_000_000
HISTORY_LIMIT = 30
HISTORY_RESULT_LIMIT = 1200
_TIMER_CACHE = {'at': 0, 'tasks': []}
_TIMER_LOCK = threading.Lock()


def iso(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if parsed.tzinfo is None:
            return None
        return parsed.astimezone(timezone.utc).isoformat()
    except ValueError:
        return None


def from_usec(value):
    if isinstance(value, int) and 0 < value < 253402300799000000:
        return datetime.fromtimestamp(value / 1_000_000, timezone.utc).isoformat()
    return None


def clean(value, maximum):
    return str(value or '').strip()[:maximum]


def normalized_history(entries):
    if not isinstance(entries, list):
        return []
    by_date = {}
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        checked = iso(entry.get('last_run') or entry.get('result_at'))
        if not checked:
            continue
        status = entry.get('status')
        if status not in RUN_STATES:
            status = 'unknown'
        result = clean(entry.get('result'), HISTORY_RESULT_LIMIT) or None
        item = {'last_run': checked, 'result_at': iso(entry.get('result_at')) or checked,
                'status': status, 'result': result, 'quiet': entry.get('quiet') is True}
        previous = by_date.get(checked)
        if previous and not result:
            continue
        by_date[checked] = item
    return sorted(by_date.values(), key=lambda item: item['last_run'], reverse=True)[:HISTORY_LIMIT]


def task_history(item):
    entries = list(item.get('history') or [])
    if item.get('result') and item.get('result_at'):
        # Do not associate a previous result with a failed or quiet later run.
        entries.append({'last_run': item.get('result_at'), 'result_at': item.get('result_at'),
                        'status': item.get('run_status') if item.get('result_at') == item.get('last_run') else 'completed',
                        'result': item.get('result'), 'quiet': bool(item.get('unchanged_since'))})
    if item.get('last_run') and item.get('last_run') != item.get('result_at'):
        entries.append({'last_run': item.get('last_run'), 'status': item.get('run_status'), 'result': None})
    if item.get('prior_result') and item.get('prior_result_at'):
        entries.append({'last_run': item.get('prior_result_at'), 'result_at': item.get('prior_result_at'),
                        'status': 'completed', 'result': item.get('prior_result')})
    # Existing explicit run records must take precedence over reconstructed ones.
    entries = entries[len(item.get('history') or []):] + list(item.get('history') or [])
    return normalized_history(entries)


def normalized_subject_history(value):
    if not isinstance(value, dict) or value.get('schema') != 1:
        return None
    verified = iso(value.get('verified_at'))
    subject = clean(value.get('subject'), 500)
    source = clean(value.get('source'), 500)
    if not verified or not subject or not source or not isinstance(value.get('events'), list):
        return None
    events = {}
    for original in value['events'][:500]:
        if not isinstance(original, dict):
            continue
        occurred = iso(original.get('at'))
        description = clean(original.get('description'), 2000)
        if not occurred or not description:
            continue
        key = clean(original.get('key'), 200) or occurred + ':' + description.casefold()[:180]
        events[key] = {'key': key, 'at': occurred, 'description': description}
    details = value.get('details') or []
    if not isinstance(details, list):
        details = []
    source_url = clean(value.get('source_url'), 1000)
    if not source_url.startswith('https://') or 'keyaccess' in source_url.casefold():
        source_url = None
    return {'schema': 1, 'verified_at': verified, 'subject': subject, 'source': source,
            'source_url': source_url, 'current_status': clean(value.get('current_status'), 2000) or None,
            'events': sorted(events.values(), key=lambda event: event['at']),
            'incomplete': bool(value.get('incomplete') or len(value['events']) > 500 or len(events) < min(len(value['events']), 500)),
            'details': [clean(detail, 1500) for detail in details[:30] if clean(detail, 1500)]}


def merge_subject_history(previous, current):
    if not previous:
        return current
    if not current or current['verified_at'] < previous['verified_at']:
        return previous
    # Preserve older verified events while permitting a correction by stable event key.
    events = {event['key']: event for event in previous['events']}
    events.update({event['key']: event for event in current['events']})
    return {**current, 'events': sorted(events.values(), key=lambda event: event['at'])[:500],
            'incomplete': bool(current.get('incomplete') or previous.get('incomplete') or len(events) > 500)}


def merge_task_history(snapshot, previous):
    old = {item['id']: item for item in previous.get('tasks', [])}
    for item in snapshot['tasks']:
        earlier = old.get(item['id'])
        item['history'] = normalized_history(
            (task_history(earlier) if earlier else []) + task_history(item))
        item['subject_history'] = merge_subject_history(
            earlier.get('subject_history') if earlier else None, item.get('subject_history'))
    return snapshot


def normalized_snapshot(value, source):
    if (source not in {'local', 'cloud'} or not isinstance(value, dict)
            or value.get('schema') != 1 or value.get('source') != source
            or not isinstance(value.get('tasks'), list)):
        raise ValueError('Invalid scheduled task snapshot')
    observed = iso(value.get('observed_at'))
    if not observed or len(value['tasks']) > 1000:
        raise ValueError('Invalid scheduled task timestamp or count')
    tasks, ids = [], set()
    for original in value['tasks']:
        if not isinstance(original, dict):
            raise ValueError('Invalid task')
        identifier = clean(original.get('id'), 200)
        title = clean(original.get('title'), 500)
        if not identifier.startswith(source + ':') or identifier in ids or not title:
            raise ValueError('Invalid or duplicate task identifier')
        ids.add(identifier)
        status = original.get('status')
        if status not in STATUSES:
            status = 'unknown'
        run_status = original.get('run_status')
        if run_status not in RUN_STATES:
            run_status = None
        aliases = original.get('aliases') or []
        if not isinstance(aliases, list):
            aliases = []
        tasks.append({
            'id': identifier, 'title': title, 'source': source, 'status': status,
            'schedule': clean(original.get('schedule'), 250) or None,
            'next_run': iso(original.get('next_run')) if status == 'active' else None,
            'last_run': iso(original.get('last_run')),
            'run_status': run_status,
            'result': clean(original.get('result'), 5000) or None,
            'result_at': iso(original.get('result_at')),
            'unchanged_since': iso(original.get('unchanged_since')),
            'prior_result': clean(original.get('prior_result'), 5000) or None,
            'prior_result_at': iso(original.get('prior_result_at')),
            'history': normalized_history(original.get('history')),
            'subject_history': normalized_subject_history(original.get('subject_history')),
            'aliases': [clean(alias, 100) for alias in aliases[:12] if clean(alias, 100)],
            'observed_at': observed,
        })
    return {'schema': 1, 'source': source, 'observed_at': observed, 'tasks': tasks}


def receive(data, root=SNAPSHOT_ROOT):
    """Only the authenticated SSH publisher calls this as root."""
    import fcntl
    import grp
    if os.geteuid() != 0:
        raise PermissionError('Scheduled task publication requires root')
    if len(data) > SNAPSHOT_MAX_BYTES:
        raise ValueError('Snapshot too large')
    supplied = json.loads(data)
    if not isinstance(supplied, dict) or set(supplied) - {'local', 'cloud'}:
        raise ValueError('Invalid snapshot bundle')
    snapshots = {source: normalized_snapshot(value, source) for source, value in supplied.items()}
    root.mkdir(mode=0o750, exist_ok=True)
    if root.is_symlink():
        raise ValueError('Unsafe snapshot path')
    info = root.stat()
    if info.st_uid != 0 or info.st_mode & 0o022:
        raise PermissionError('Snapshot directory must be root-owned')
    gid = grp.getgrnam('energetica-whatsapp').gr_gid
    os.chown(root, 0, gid)
    os.chmod(root, 0o750)
    with (root / '.publish.lock').open('a') as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        published = {}
        for source, snapshot in snapshots.items():
            target = root / (source + '.json')
            if target.is_symlink():
                raise ValueError('Unsafe snapshot file')
            if target.exists():
                previous = normalized_snapshot(json.loads(target.read_text(encoding='utf-8')), source)
                if snapshot['observed_at'] <= previous['observed_at']:
                    published[source] = {'count': len(previous['tasks']), 'updated': False}
                    continue
                snapshot = merge_task_history(snapshot, previous)
            else:
                snapshot = merge_task_history(snapshot, {})
            descriptor, temporary = tempfile.mkstemp(prefix='.' + source + '-', dir=root)
            path = Path(temporary)
            try:
                with os.fdopen(descriptor, 'wb') as file:
                    file.write(json.dumps(snapshot, ensure_ascii=False).encode('utf-8'))
                    file.flush()
                    os.fsync(file.fileno())
                    os.fchown(file.fileno(), 0, gid)
                    os.fchmod(file.fileno(), 0o640)
                os.replace(path, target)
                subprocess.run(['restorecon', str(target)], check=True, capture_output=True)
            finally:
                path.unlink(missing_ok=True)
            published[source] = {'count': len(snapshot['tasks']), 'updated': True}
        return published


def command(*args):
    return subprocess.check_output(args, text=True, timeout=8, stderr=subprocess.DEVNULL)


def show_units(units, *, runner=command):
    if not units:
        return {}
    output = runner('systemctl', 'show', '--no-pager',
                    '--property=Id,Description,ActiveState,SubState,Result,ExecMainStatus', *units)
    result = {}
    for block in output.strip().split('\n\n'):
        record = dict(line.split('=', 1) for line in block.splitlines() if '=' in line)
        if record.get('Id'):
            result[record['Id']] = record
    return result


def server_tasks(*, runner=command):
    listing = json.loads(runner('systemctl', 'list-unit-files', '--type=timer', '--no-pager', '--output=json'))
    enabled = {item['unit_file']: item['state'] for item in listing
               if item.get('unit_file', '').startswith(('energetica-', 'energetico-'))}
    timers = {row['unit']: row for row in json.loads(runner('systemctl', 'list-timers', '--all',
                                                           '--no-pager', '--output=json'))
              if row.get('unit', '').startswith(('energetica-', 'energetico-'))}
    names = sorted(set(enabled) | set(timers))
    services = {name: timers.get(name, {}).get('activates') or name.removesuffix('.timer') + '.service'
                for name in names}
    details = show_units(names + sorted(set(services.values())), runner=runner)
    observed = datetime.now(timezone.utc).isoformat()
    tasks = []
    for timer in names:
        record, service, schedule = details.get(timer, {}), details.get(services[timer], {}), timers.get(timer, {})
        state = 'active' if record.get('ActiveState') == 'active' else 'disabled'
        if record.get('ActiveState') == 'failed':
            state = 'unknown'
        last = from_usec(schedule.get('last'))
        run_status = None
        if service.get('ActiveState') == 'activating' or service.get('SubState') == 'running':
            run_status = 'in_progress'
        elif last and service.get('Result'):
            run_status = 'completed' if service['Result'] == 'success' else 'failed'
        tasks.append({
            'id': 'server:' + timer, 'title': record.get('Description') or timer,
            'source': 'server', 'status': state, 'schedule': None,
            'last_run': last, 'next_run': from_usec(schedule.get('next')) if state == 'active' else None,
            'run_status': run_status,
            'result': ('Resultado do serviço: ' + service['Result']
                       + (' · código ' + service['ExecMainStatus'] if service.get('ExecMainStatus') is not None else ''))
                      if last and service.get('Result') else None,
            'result_at': last, 'aliases': [timer.removeprefix('energetica-').removeprefix('energetico-').removesuffix('.timer')],
            'observed_at': observed,
        })
    return tasks


def inventory(root=SNAPSHOT_ROOT, *, include_server=True):
    tasks = []
    for source in ('local', 'cloud'):
        path = root / (source + '.json')
        try:
            data = normalized_snapshot(json.loads(path.read_text(encoding='utf-8')), source)
            tasks.extend(data['tasks'])
        except (OSError, ValueError):
            continue
    if include_server:
        with _TIMER_LOCK:
            if time.monotonic() - _TIMER_CACHE['at'] > 30 or not _TIMER_CACHE['tasks']:
                try:
                    _TIMER_CACHE.update(at=time.monotonic(), tasks=server_tasks())
                except (OSError, ValueError, subprocess.SubprocessError):
                    pass
            tasks.extend(_TIMER_CACHE['tasks'])
    return tasks


def catalog_text(tasks):
    return '\n'.join(f"{row['id']} | {row['title']} | {row['source']} | {row['status']}"
                     + (f" | referências: {', '.join(row['aliases'])}" if row.get('aliases') else '')
                     for row in tasks)


def date_label(value):
    parsed = iso(value)
    if not parsed:
        return 'Não disponível'
    return datetime.fromisoformat(parsed).astimezone(TZ).strftime('%d/%m/%Y às %H:%M')


def short_date(value):
    parsed = iso(value)
    if not parsed:
        return 'data indisponível'
    return datetime.fromisoformat(parsed).astimezone(TZ).strftime('%d/%m/%Y')


def compact_result(result, maximum=480):
    """Extract a concise, source-faithful result without another model call."""
    text = str(result or '').strip()
    # The recorded result often begins with a task/day heading; the check time
    # is supplied separately. Preserve substantive sentences, names and values.
    text = re.sub(r'^\s*(?:\*\*)?(?:[^—\n]{1,70}—\s*)?\d{1,2}/\d{1,2}'
                  r'(?:/\d{4})?[, ]*\s*(?:às|as)\s*\d{1,2}(?:h\d{0,2}|:\d{2})'
                  r'\s*[—.:-]\s*(?:\*\*)?\s*', '', text, count=1, flags=re.I)
    text = re.sub(r'\s*\[(?:ver|abrir|acessar) [^\]]+\]\(https?://[^)]+\)\.?', '', text, flags=re.I)
    text = re.sub(r'\[([^\]]+)\]\(https?://[^)]+\)', r'\1', text)
    text = re.sub(r'\*\*([^*]+)\*\*', r'*\1*', text)
    text = re.sub(r'\s+', ' ', text).strip()
    if len(text) <= maximum:
        return text
    sentences = [sentence.strip() for sentence in re.split(r'(?<=[.!?])\s+', text) if sentence.strip()]
    state = re.compile(r'\b(?:permanece|continua|aguarda|aprov|reprov|conclu|mud|atualiz|'
                       r'movimenta|novidad|altera|penden|status|resultado|falh|execu|defer|indefer)', re.I)
    relevant = [sentence for sentence in sentences if state.search(sentence)]
    selected = relevant if relevant else sentences
    parts = []
    for sentence in selected:
        if len(' '.join(parts + [sentence])) > maximum:
            if not parts:
                parts.append(sentence[:maximum].rsplit(' ', 1)[0] + '…')
            break
        parts.append(sentence)
        if len(parts) >= 3:
            break
    return ' '.join(parts)


def schedule_fields(question):
    query = str(question or '').casefold()
    if re.search(r'\b(detalhes t[eé]cnicos|dados t[eé]cnicos|informaç[oõ]es completas|detalhes da tarefa)\b', query):
        return {'next', 'last', 'frequency', 'source', 'sync'}
    fields = set()
    if re.search(r'pr[oó]xim[ao]|quando (?:vai |será |ser[aá] executada|roda|executa)|hor[aá]rio', query):
        fields.add('next')
    if re.search(r'[uú]ltima execu[cç][aã]o|quando (?:foi executad[ao]|rodou|foi a [uú]ltima)', query):
        fields.add('last')
    if re.search(r'frequ[eê]ncia|periodicidade|recorr[eê]ncia|de quanto em quanto tempo', query):
        fields.add('frequency')
    if re.search(r'\bfonte\b|\borigem\b|onde (?:executa|roda)', query):
        fields.add('source')
    if re.search(r'sincroniza[cç][aã]o|sincronizad[ao]', query):
        fields.add('sync')
    return fields


def requested_details(item, fields):
    lines = []
    if 'next' in fields:
        lines.append('Próxima execução em ' + date_label(item.get('next_run')) + '.'
                     if item.get('next_run') else 'Não há próxima execução registrada.')
    if 'last' in fields:
        if item.get('last_run'):
            state = RUN_STATES.get(item.get('run_status'), 'Situação indisponível').lower()
            lines.append(f"Última execução em {date_label(item['last_run'])} ({state}).")
        else:
            lines.append('Ainda não há execução registrada.')
    if 'frequency' in fields:
        lines.append('Frequência ' + (item.get('schedule') or 'não informada') + '.')
    if 'source' in fields:
        lines.append('Fonte ' + SOURCES[item['source']] + '.')
    if 'sync' in fields:
        lines.append('Última sincronização em ' + date_label(item.get('observed_at')) + '.')
    return lines


def status_summary(item):
    subject = item.get('subject_history')
    if subject and subject.get('current_status') and subject['verified_at'] > (item.get('result_at') or ''):
        lines = [subject['current_status']]
        if subject.get('events'):
            last_event = subject['events'][-1]
            lines.append(f"Último evento registrado em {date_label(last_event['at'])}: {last_event['description']}")
        lines.append('Última consulta à fonte em ' + date_label(subject['verified_at']) + '.')
        return lines
    run = item.get('run_status')
    last = item.get('last_run')
    result_at = item.get('result_at')
    result = compact_result(item.get('result'))
    lines = []
    if item['source'] == 'server' and run in {'completed', 'failed', 'in_progress'}:
        if run == 'completed':
            lines.append('A última execução foi concluída com sucesso.')
        elif run == 'failed':
            lines.append('A última execução falhou' + (f" ({result})" if result else '') + '.')
        else:
            lines.append('A rotina está em execução.')
    elif result:
        unchanged = item.get('unchanged_since')
        if unchanged:
            # A quiet run can report only the absence of news. Preserve the
            # latest recorded state from the preceding substantive analysis.
            has_state = re.search(r'em an[aá]lise|aguard|aprov|reprov|conclu|defer|indefer|'
                                  r'em andamento|encaminh|pendente|permanece em|continua em', result, re.I)
            if not has_state and item.get('prior_result'):
                prior = compact_result(item['prior_result'], maximum=260)
                if prior:
                    lines.append(prior)
            tail = re.search(r'([,.]\s+)((?:sem (?:novidades|nov[ao]s?|mudanças)|nenhum[ao] nov[ao])[^.!?]*)[.!?]?$', result, re.I)
            if tail and 'desde' not in tail.group(2).casefold():
                delta = tail.group(2).strip()
                result = result[:tail.start()].rstrip(' .') + '. ' + delta[0].upper() + delta[1:] + (
                    ' desde a análise de ' + short_date(unchanged) + '.')
            elif 'desde' not in result.casefold():
                result = result.rstrip() + ' Sem novidades nas verificações desde ' + short_date(unchanged) + '.'
        lines.append(result)
        if run == 'failed':
            lines.append('A verificação mais recente falhou.')
        elif run == 'in_progress':
            lines.append('Uma nova verificação está em andamento.')
        elif run == 'no_update' and last != result_at:
            lines.append('A última verificação não registrou novas informações.')
    else:
        if run == 'failed':
            lines.append('A última verificação falhou. Ainda não há um resultado disponível.')
        elif run == 'in_progress':
            lines.append('A verificação está em andamento.')
        elif run == 'no_update':
            lines.append('A última verificação não registrou novas informações.')
        else:
            lines.append('A tarefa está ativa. Ainda não há resultado registrado.'
                         if item['status'] == 'active' else 'Ainda não há resultado registrado.')
    if item['status'] in {'paused', 'finished', 'disabled'}:
        lines.append('O acompanhamento está ' + {'paused': 'pausado', 'finished': 'encerrado',
                                                  'disabled': 'desativado'}[item['status']] + '.')
    checked = last if item['source'] == 'server' or run == 'no_update' else result_at
    if checked:
        lines.append('Última verificação em ' + date_label(checked) + '.')
    if run == 'failed' and last and last != checked:
        lines.append('A tentativa mais recente ocorreu em ' + date_label(last) + '.')
    return lines


def history_requested(question):
    query = str(question or '')
    exhaustive = re.search(r'\b(tod[ao]s?|tudo|completo|integral|desde (?:o |a )?(?:in[ií]cio|abertura))\b',
                           query, re.I)
    focused = re.search(r'\b(quantas|quantos|qual foi a [uú]ltima|qual a [uú]ltima|'
                        r'somente|apenas|s[oó] as datas|resuma|em poucas palavras)\b', query, re.I)
    if focused and not exhaustive:
        return False
    return bool(re.search(r'\b(hist[oó]rico|cronologia|movimenta[cç][oõ]es|andamentos|'
                          r'an[aá]lises anteriores|verifica[cç][oõ]es anteriores|antes disso|'
                          r'o que aconteceu antes|tudo (?:o )?que aconteceu|quais foram as etapas|'
                          r'linha do tempo|desde (?:o |a )?(?:in[ií]cio|abertura|protocolo)|'
                          r'passado|[uú]ltimas verifica[cç][oõ]es)\b', query, re.I))


def monitoring_history_requested(question):
    return bool(re.search(r'hist[oó]rico (?:d[ao]s? )?(?:verifica[cç]|execu[cç]|agendamento|rotina|monitoramento)|'
                          r'(?:[uú]ltimas|anteriores) (?:verifica[cç]|execu[cç])|'
                          r'(?:quando|quantas|quais) (?:vezes )?(?:foi|foram) (?:verificad|executad)',
                          str(question or ''), re.I))


def format_subject_history(subject):
    lines = [f"*Histórico do {subject['subject']}*"]
    for event in subject.get('events', []):
        lines.append(f"• {date_label(event['at'])} — {event['description']}")
    if subject.get('current_status'):
        lines.append(f"*Situação atual:* {subject['current_status']}")
    if subject.get('details'):
        lines.extend(f"• {detail}" for detail in subject['details'])
    if subject.get('incomplete'):
        lines.append('Parte dos eventos da fonte não está disponível no registro sincronizado.')
    lines.append(f"Verificado em {date_label(subject['verified_at'])} na fonte {subject['source']}.")
    if subject.get('source_url'):
        lines.append(subject['source_url'])
    return '\n'.join(lines)


def format_history(item, question):
    subject = item.get('subject_history')
    if subject and not monitoring_history_requested(question):
        result = format_subject_history(subject)
        if item.get('result_at') and item['result_at'] > subject['verified_at'] and not item.get('unchanged_since'):
            latest = compact_result(item.get('result'))
            if latest:
                result += '\n\nAtualização posterior registrada em ' + date_label(item['result_at']) + ': ' + latest
        return result
    entries = task_history(item)
    if re.search(r'\b(anterior|anteriores|antes disso|antes)\b', str(question or ''), re.I) and entries:
        entries = entries[1:]
    if not entries:
        return (f"Histórico anterior de {item['title']} ainda não está registrado."
                if item.get('result_at') else 'Ainda não há histórico de verificações registrado.')
    entries = list(reversed(entries))
    lines = [f"*Histórico das verificações de {item['title']}*"]
    if not monitoring_history_requested(question):
        lines.append('O histórico integral da fonte ainda não foi sincronizado. Estes são os registros disponíveis do acompanhamento.')
    quiet_group = []

    def flush_quiet():
        if not quiet_group:
            return
        first = quiet_group[0]
        last = quiet_group[-1]
        if len(quiet_group) == 1:
            lines.append(f"• {date_label(first['last_run'])} — {compact_result(first.get('result'), 360) or 'Sem novidades registradas.'}")
        else:
            # Preserve the first available description, then consolidate repeated checks.
            lines.append(f"• {date_label(first['last_run'])} — {compact_result(first.get('result'), 360) or 'Sem novidades registradas.'}")
            first_quiet = short_date(quiet_group[1]['last_run'])
            last_quiet = short_date(last['last_run'])
            period = first_quiet if first_quiet == last_quiet else f"De {first_quiet} a {last_quiet}"
            count = len(quiet_group) - 1
            verification = 'verificação' if count == 1 else 'verificações'
            lines.append(f"• {period} — {count} {verification} sem novidades.")
        quiet_group.clear()

    for entry in entries:
        if entry.get('quiet') and entry.get('status') == 'completed':
            quiet_group.append(entry)
            continue
        flush_quiet()
        result = compact_result(entry.get('result'), 480)
        if not result:
            result = RUN_STATES.get(entry['status'], 'Resultado indisponível')
            if entry['status'] in {'completed', 'no_update'}:
                result += ', sem conteúdo anterior registrado'
        lines.append(f"• {date_label(entry['last_run'])} — {result}")
    flush_quiet()
    return '\n'.join(lines)


def format_status(task_ids, all_tasks, tasks=None, *, question=''):
    rows = inventory() if tasks is None else tasks
    if not rows:
        return 'Ainda não há informações sincronizadas sobre as tarefas agendadas.'
    selected = [row for row in rows if row['id'] in set(task_ids)]
    fields = schedule_fields(question)
    if all_tasks:
        sections = []
        for source, label in SOURCES.items():
            items = [row for row in rows if row['source'] == source]
            if not items:
                continue
            sections.append(f"*{label} ({len(items)})*")
            for item in sorted(items, key=lambda value: (value['status'] != 'active', value['title'].casefold())):
                line = f"• {item['title']} — {STATUSES[item['status']]}"
                if 'next' in fields and item.get('next_run'):
                    line += f" · próxima {date_label(item['next_run'])}"
                if 'last' in fields and item.get('last_run'):
                    line += f" · última {date_label(item['last_run'])}"
                sections.append(line)
        return '\n'.join(sections)
    if not selected:
        return 'Qual tarefa agendada você deseja consultar? Posso consultar pelo nome, assunto ou listar todas.'
    if history_requested(question):
        return '\n\n'.join(format_history(item, question) for item in selected)
    blocks = []
    for item in selected:
        lines = [f"*{item['title']}*"] if len(selected) > 1 else []
        wants_state = bool(re.search(r'\b(status|situação|situacao|andamento|resultado|mudou|novidades)\b',
                                     str(question or ''), re.I))
        if not fields or wants_state:
            lines.extend(status_summary(item))
        if fields:
            lines.extend(requested_details(item, fields))
        blocks.append('\n'.join(lines))
    return '\n\n'.join(blocks)


if __name__ == '__main__':
    if sys.argv[1:] != ['receive']:
        raise SystemExit('Usage: whatsapp_scheduled_tasks.py receive')
    print(json.dumps(receive(sys.stdin.buffer.read(SNAPSHOT_MAX_BYTES + 1)), ensure_ascii=False))

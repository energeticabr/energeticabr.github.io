"""Read-only scheduled-task inventory and status formatting for private WhatsApp."""

from __future__ import annotations

import json
import os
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


def format_status(task_ids, all_tasks, tasks=None):
    rows = inventory() if tasks is None else tasks
    if not rows:
        return 'Ainda não há informações sincronizadas sobre as tarefas agendadas.'
    selected = [row for row in rows if row['id'] in set(task_ids)]
    if all_tasks:
        sections = []
        for source, label in SOURCES.items():
            items = [row for row in rows if row['source'] == source]
            if not items:
                continue
            sections.append(f"*{label} ({len(items)})*")
            for item in sorted(items, key=lambda value: (value['status'] != 'active', value['title'].casefold())):
                line = f"• {item['title']} — {STATUSES[item['status']]}"
                if item.get('next_run'):
                    line += f" · próxima {date_label(item['next_run'])}"
                elif item.get('last_run'):
                    line += f" · última {date_label(item['last_run'])}"
                sections.append(line)
        return '\n'.join(sections)
    if not selected:
        return 'Qual tarefa agendada você deseja consultar? Posso consultar pelo nome, assunto ou listar todas.'
    blocks = []
    for item in selected:
        lines = [f"*{item['title']}*", f"Fonte: {SOURCES[item['source']]}",
                 f"Situação: {STATUSES[item['status']]}",
                 f"Última execução: {date_label(item.get('last_run'))}"]
        if item.get('run_status'):
            lines.append('Execução: ' + RUN_STATES.get(item['run_status'], 'Resultado indisponível'))
        if item.get('result'):
            lines.append(f"Último resultado ({date_label(item.get('result_at'))}):\n{item['result']}")
        else:
            lines.append('Resultado registrado: indisponível.')
        if item.get('status') == 'active':
            lines.append('Próxima execução prevista: ' + date_label(item.get('next_run')))
        if item.get('schedule'):
            lines.append('Frequência: ' + item['schedule'])
        lines.append('Dados sincronizados: ' + date_label(item.get('observed_at')))
        blocks.append('\n'.join(lines))
    return '\n\n'.join(blocks)


if __name__ == '__main__':
    if sys.argv[1:] != ['receive']:
        raise SystemExit('Usage: whatsapp_scheduled_tasks.py receive')
    print(json.dumps(receive(sys.stdin.buffer.read(SNAPSHOT_MAX_BYTES + 1)), ensure_ascii=False))

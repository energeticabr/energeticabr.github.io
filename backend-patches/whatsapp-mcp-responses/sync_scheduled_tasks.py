"""Collect only scheduled Codex runs and publish their private status snapshot."""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sqlite3
import subprocess
import sys
import tomllib
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from dateutil.rrule import rrulestr


TZ = ZoneInfo('America/Sao_Paulo')
INSTALL = Path(os.environ.get('LOCALAPPDATA', str(Path.home()))) / 'Energetico' / 'ScheduledTaskStatus'
CODEX_HOME = Path(os.environ.get('CODEX_HOME', str(Path.home() / '.codex')))
LOG = logging.getLogger(__name__)


def timestamp(value):
    if value is None:
        return None
    try:
        return datetime.fromtimestamp(float(value) / (1000 if float(value) > 100000000000 else 1),
                                      timezone.utc).isoformat()
    except (ValueError, OverflowError, TypeError, OSError):
        return None


def schedule_label(rule):
    values = dict(part.split('=', 1) for part in str(rule or '').removeprefix('RRULE:').split(';') if '=' in part)
    frequency = values.get('FREQ')
    interval = int(values.get('INTERVAL', '1')) if values.get('INTERVAL', '1').isdigit() else 1
    names = {'DAILY': 'diária', 'WEEKLY': 'semanal', 'MONTHLY': 'mensal', 'YEARLY': 'anual',
             'HOURLY': 'por hora', 'MINUTELY': 'por minuto'}
    label = names.get(frequency, 'recorrente')
    if interval > 1:
        label += f' (intervalo {interval})'
    weekdays = {'MO': 'segunda', 'TU': 'terça', 'WE': 'quarta', 'TH': 'quinta',
                'FR': 'sexta', 'SA': 'sábado', 'SU': 'domingo'}
    days = [weekdays.get(day, day) for day in values.get('BYDAY', '').split(',') if day]
    if days:
        label += ' · ' + ', '.join(days)
    hours = [int(hour) for hour in values.get('BYHOUR', '').split(',') if hour.isdigit()]
    minutes = [int(minute) for minute in values.get('BYMINUTE', '0').split(',') if minute.isdigit()]
    if hours and minutes:
        label += ' · ' + ', '.join(f'{hour:02d}:{minute:02d}' for hour in hours for minute in minutes)
    return label


def next_occurrence(task, now):
    raw = task.get('rrule')
    if not raw or task.get('status') != 'ACTIVE':
        return None
    created = timestamp(task.get('created_at'))
    start = datetime.fromisoformat(created).astimezone(TZ) if created else now.astimezone(TZ)
    try:
        rule = rrulestr(raw, dtstart=start)
        upcoming = rule.after(now.astimezone(TZ), inc=False)
        return upcoming.astimezone(timezone.utc).isoformat() if upcoming else None
    except (TypeError, ValueError, OverflowError):
        return None


def automation_id(item):
    if item.get('name') != 'automation_run':
        return None
    found = re.search(r'<automation_id>\s*([^<]+?)\s*</automation_id>', str(item.get('output') or ''))
    return found.group(1).strip() if found else None


def response_text(raw, expected_id):
    if not raw:
        return None
    try:
        item = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if item.get('type') not in {'agentMessage', 'assistantMessage'}:
        return None
    text = str(item.get('text') or '').strip()
    if '<heartbeat>' in text:
        identifier = re.search(r'<automation_id>\s*([^<]+?)\s*</automation_id>', text)
        if not identifier or identifier.group(1).strip() != expected_id:
            return None
        message = re.search(r'<message(?:\s[^>]*)?>\s*(.*?)\s*</message>', text, re.DOTALL)
        text = message.group(1).strip() if message else ''
    return text[:5000] or None


def explicitly_quiet(raw, result):
    if not raw or not result:
        return False
    try:
        text = str(json.loads(raw).get('text') or '')
    except (TypeError, ValueError):
        return False
    decision = re.search(r'<decision>\s*DONT_NOTIFY\s*</decision>', text)
    unchanged = re.search(r'\b(?:sem (?:novidades|nov[ao]s? (?:movimentaç|respost|decis|parecer|notificaç|'
                          r'alteraç|atualizaç)|mudanças|alteraç|atualizaç)|'
                          r'nenhum[ao] nov[ao] (?:movimentaç|respost|decis|parecer|notificaç|alteraç|atualizaç)|'
                          r'nada mudou|não houve (?:novidades|mudanças|nov[ao]s? (?:movimentaç|respost)))', result, re.I)
    return bool(decision and unchanged)


def quiet_history(runs):
    if not runs or not runs[0].get('quiet') or runs[0].get('status') != 'completed':
        return {}
    streak = []
    for run in runs:
        if run.get('status') != 'completed' or not run.get('quiet') or not run.get('result'):
            break
        streak.append(run)
    if not streak:
        return {}
    # Only extend the quiet period across completed, explicitly no-change runs.
    # A previous result provides the comparison baseline when it exists.
    preceding = runs[len(streak):]
    baseline = preceding[0] if preceding and preceding[0].get('status') == 'completed' and preceding[0].get('result') else None
    metadata = {'unchanged_since': (baseline or streak[-1]).get('result_at')}
    prior = next((run for run in preceding if run.get('status') == 'completed' and
                  run.get('result') and not run.get('quiet')), None)
    if prior is None:
        prior = next((run for run in runs[1:] if run.get('status') == 'completed' and run.get('result')), None)
    if prior:
        metadata.update(prior_result=prior['result'], prior_result_at=prior['result_at'])
    return metadata


def task_runs(db, identifier, target_thread):
    sql = '''
        SELECT t.status, t.started_at, t.completed_at, trigger.item_json, final.item_json
          FROM thread_turns t
          JOIN thread_items trigger ON trigger.thread_id=t.thread_id
            AND trigger.turn_id=t.turn_id AND trigger.item_id=t.first_user_item_id
          LEFT JOIN thread_items final ON final.thread_id=t.thread_id
            AND final.turn_id=t.turn_id AND final.item_id=t.final_agent_item_id
         WHERE trigger.item_type='functionCallOutput' AND trigger.item_json LIKE ?
    '''
    params = ['%'+identifier+'%']
    if target_thread:
        sql += ' AND t.thread_id=?'
        params.append(target_thread)
    sql += ' ORDER BY t.started_at DESC LIMIT 50'
    runs = []
    for status, started, completed, trigger, final in db.execute(sql, params):
        try:
            item = json.loads(trigger)
        except (TypeError, ValueError):
            continue
        if automation_id(item) != identifier:
            continue
        mapped = {'completed': 'completed', 'in_progress': 'in_progress', 'running': 'in_progress',
                  'failed': 'failed', 'interrupted': 'failed', 'cancelled': 'failed'}.get(status, 'unknown')
        result = response_text(final, identifier)
        runs.append({'status': mapped, 'last_run': timestamp(completed or started),
                     'result': result, 'result_at': timestamp(completed or started),
                     'quiet': explicitly_quiet(final, result)})
    return runs


def read_subject_history(identifier, directory):
    # A task writes verified source facts to its own non-repository file.
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,128}', identifier):
        return None
    path = Path(directory) / (identifier + '.json')
    try:
        if not path.is_file() or path.stat().st_size > 512_000:
            return None
        value = json.loads(path.read_text(encoding='utf-8-sig'))
        if value.get('schema') == 1 and value.get('task_id') == identifier and value.get('verified_at'):
            return value
    except (OSError, ValueError, TypeError, AttributeError):
        LOG.warning('Subject history unavailable for a scheduled task')
    return None


def collect_local(root=CODEX_HOME, now=None, *, subject_directory=INSTALL / 'subject-history'):
    now = now or datetime.now(timezone.utc)
    root = Path(root)
    directory = root / 'automations'
    if not directory.is_dir():
        raise FileNotFoundError('Local automation registry unavailable')
    database = root / 'thread_history_1.sqlite'
    tasks = []
    with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=5) as db:
        for path in sorted(directory.glob('*/automation.toml')):
            task = tomllib.loads(path.read_text(encoding='utf-8'))
            identifier = str(task.get('id') or path.parent.name)
            status = {'ACTIVE': 'active', 'PAUSED': 'paused', 'FINISHED': 'finished'}.get(task.get('status'), 'unknown')
            upcoming = next_occurrence(task, now)
            if status == 'active' and upcoming is None and 'UNTIL=' in str(task.get('rrule')):
                status = 'finished'
            runs = task_runs(db, identifier, task.get('target_thread_id'))
            latest = runs[0] if runs else {}
            result = next((run for run in runs if run.get('result')), {})
            # Only identifiers help match a subject; do not export the task prompt.
            aliases = re.findall(r'\b\d{6,}/\d{4}\b', str(task.get('prompt') or ''))
            tasks.append({
                'id': 'local:' + identifier, 'title': str(task.get('name') or identifier),
                'source': 'local', 'status': status, 'schedule': schedule_label(task.get('rrule')),
                'next_run': upcoming, 'last_run': latest.get('last_run'), 'run_status': latest.get('status'),
                'result': result.get('result'), 'result_at': result.get('result_at'), 'aliases': list(dict.fromkeys(aliases)),
                **quiet_history(runs),
                'history': [{**run, 'result': run['result'][:1200] if run.get('result') else None}
                            for run in runs[:30]],
                'subject_history': read_subject_history(identifier, subject_directory),
            })
    return {'schema': 1, 'source': 'local', 'observed_at': now.astimezone(timezone.utc).isoformat(), 'tasks': tasks}


def publish(config, local, cloud_path=INSTALL / 'cloud-status.json'):
    payload = {'local': local}
    if cloud_path.exists():
        payload['cloud'] = json.loads(cloud_path.read_text(encoding='utf-8-sig'))
    args = ['ssh', '-i', config['identity'], '-c', 'aes128-gcm@openssh.com',
            '-o', 'UserKnownHostsFile=' + config['known_hosts'], '-o', 'HostKeyAlias=' + config['host_key_alias'],
            '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
            '-o', 'ConnectTimeout=10', config['host'],
            '/opt/energetica-whatsapp/.venv/bin/python -B /opt/energetica-whatsapp/worker/whatsapp_scheduled_tasks.py receive']
    result = subprocess.run(args, input=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
                            capture_output=True, check=True, timeout=45)
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', type=Path, default=INSTALL / 'sync-config.json')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    logging.basicConfig(filename=str(INSTALL / 'sync.log'), level=logging.INFO,
                        format='%(asctime)s %(levelname)s %(message)s')
    config = json.loads(args.config.read_text(encoding='utf-8-sig'))
    try:
        local = collect_local(Path(config.get('codex_home') or CODEX_HOME))
        if args.dry_run:
            print(json.dumps(local, ensure_ascii=False))
        else:
            published = publish(config, local)
            LOG.info('Published %s', published)
            if sys.stdout is not None:
                print(json.dumps(published))
    except Exception as exc:
        LOG.error('Scheduled status sync failed: %s', type(exc).__name__)
        raise


if __name__ == '__main__':
    main()

"""Apply the WhatsApp MCP route to the live bridge and its build mirror."""

import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

from patch_backend import patch_bridge


ROOTS = (Path('/opt/energetica-whatsapp'), Path('/home/opc/energetica-build'))
PACKAGE = Path(__file__).resolve().parent
UNIT = 'energetica-channel-bridge.service'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def command(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT).strip()


def wait_health():
    for _ in range(30):
        try:
            if (command('systemctl', 'is-active', UNIT) == 'active'
                    and json.loads(command('curl', '-fsS', '--max-time', '4', 'http://127.0.0.1:8765/health')).get('status') == 'ok'):
                return
        except (subprocess.CalledProcessError, ValueError):
            pass
        time.sleep(1)
    raise RuntimeError('Bridge health verification failed')


def replace(target, data, expected, attrs):
    actual = digest(target.read_bytes()) if target.exists() else None
    if target.is_symlink() or actual != expected:
        raise RuntimeError('Concurrent change: ' + str(target))
    fd, name = tempfile.mkstemp(prefix='.whatsapp-mcp-', dir=target.parent)
    temp = Path(name)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fchown(stream.fileno(), attrs.st_uid, attrs.st_gid)
            os.fchmod(stream.fileno(), stat.S_IMODE(attrs.st_mode))
            os.fsync(stream.fileno())
        actual = digest(target.read_bytes()) if target.exists() else None
        if target.is_symlink() or actual != expected:
            raise RuntimeError('Concurrent change: ' + str(target))
        os.replace(temp, target)
        command('restorecon', str(target))
    finally:
        temp.unlink(missing_ok=True)


def main(mode, expected_live, expected_mirror, expected_helper_live=None, expected_helper_mirror=None,
         expected_tasks_live=None, expected_tasks_mirror=None, expected_dda_live=None, expected_dda_mirror=None,
         expected_database_live=None, expected_database_mirror=None,
         expected_index_live=None, expected_index_mirror=None,
         expected_tables_live=None, expected_tables_mirror=None,
         expected_prices_live=None, expected_prices_mirror=None,
         expected_actions_live=None, expected_actions_mirror=None,
         expected_documents_live=None, expected_documents_mirror=None):
    if os.geteuid() != 0 or PACKAGE.parent != Path('/var/lib/energetica-deploy'):
        raise RuntimeError('Requires protected root deployment stage')
    for path in (PACKAGE, *PACKAGE.iterdir()):
        info = path.lstat()
        if path.is_symlink() or info.st_uid != 0 or info.st_mode & 0o022:
            raise RuntimeError('Unprotected deployment source: ' + str(path))
    wait_health()
    config = Path('/etc/energetica-codex/whatsapp-mcp.json')
    if not config.is_file() or config.is_symlink() or config.stat().st_mode & 0o007:
        raise RuntimeError('Missing protected MCP configuration')
    module = (PACKAGE / 'whatsapp_mcp.py').read_bytes()
    helper = (PACKAGE / 'whatsapp_catalog_recommendations.py').read_bytes()
    tasks_module = (PACKAGE / 'whatsapp_scheduled_tasks.py').read_bytes()
    dda_module = (PACKAGE / 'whatsapp_dda.py').read_bytes()
    database_module = (PACKAGE / 'whatsapp_database.py').read_bytes()
    index_module = (PACKAGE / 'whatsapp_database_index.py').read_bytes()
    tables_module = (PACKAGE / 'whatsapp_tables.py').read_bytes()
    prices_module = (PACKAGE / 'whatsapp_price_history.py').read_bytes()
    actions_module = (PACKAGE / 'whatsapp_attachment_actions.py').read_bytes()
    documents_module = (PACKAGE / 'whatsapp_document_creation.py').read_bytes()
    update = mode in {'--check-update', '--apply-update'}
    plan = []
    for root, expected, expected_helper, expected_tasks, expected_dda, expected_database, expected_index, expected_tables, expected_prices, expected_actions, expected_documents in zip(
            ROOTS, (expected_live, expected_mirror), (expected_helper_live, expected_helper_mirror),
            (expected_tasks_live, expected_tasks_mirror), (expected_dda_live, expected_dda_mirror),
            (expected_database_live, expected_database_mirror), (expected_index_live, expected_index_mirror),
            (expected_tables_live, expected_tables_mirror), (expected_prices_live, expected_prices_mirror),
            (expected_actions_live, expected_actions_mirror), (expected_documents_live, expected_documents_mirror)):
        bridge = root / 'channel_bridge.py'
        target = root / 'worker/whatsapp_mcp.py'
        before = bridge.read_bytes()
        if bridge.is_symlink() or target.is_symlink():
            raise RuntimeError('Source drift: ' + str(root))
        compile(module, str(target), 'exec')
        helper_target = root / 'worker/whatsapp_catalog_recommendations.py'
        compile(helper, str(helper_target), 'exec')
        if helper_target.is_symlink():
            raise RuntimeError('Unexpected recommendation helper alias')
        helper_before = helper_target.read_bytes() if helper_target.exists() else None
        helper_hash = digest(helper_before) if helper_before is not None else None
        if helper_hash != expected_helper:
            raise RuntimeError('Recommendation helper source drift: ' + str(root))
        if helper_before != helper:
            plan.append((helper_target, helper_before, helper,
                         helper_target.stat() if helper_before is not None else (root / 'worker/launch_gallery.py').stat()))
        tasks_target = root / 'worker/whatsapp_scheduled_tasks.py'
        compile(tasks_module, str(tasks_target), 'exec')
        if tasks_target.is_symlink():
            raise RuntimeError('Unexpected scheduled-task module alias')
        tasks_before = tasks_target.read_bytes() if tasks_target.exists() else None
        if (digest(tasks_before) if tasks_before is not None else None) != expected_tasks:
            raise RuntimeError('Scheduled-task source drift: ' + str(root))
        if tasks_before != tasks_module:
            plan.append((tasks_target, tasks_before, tasks_module,
                         tasks_target.stat() if tasks_before is not None else (root / 'worker/launch_gallery.py').stat()))
        dda_target = root / 'worker/whatsapp_dda.py'
        compile(dda_module, str(dda_target), 'exec')
        if dda_target.is_symlink():
            raise RuntimeError('Unexpected DDA query module alias')
        dda_before = dda_target.read_bytes() if dda_target.exists() else None
        if (digest(dda_before) if dda_before is not None else None) != expected_dda:
            raise RuntimeError('DDA query module source drift: ' + str(root))
        if dda_before != dda_module:
            plan.append((dda_target, dda_before, dda_module,
                         dda_target.stat() if dda_before is not None else (root / 'worker/launch_gallery.py').stat()))
        database_target = root / 'worker/whatsapp_database.py'
        compile(database_module, str(database_target), 'exec')
        if database_target.is_symlink():
            raise RuntimeError('Unexpected database query module alias')
        database_before = database_target.read_bytes() if database_target.exists() else None
        if (digest(database_before) if database_before is not None else None) != expected_database:
            raise RuntimeError('Database query module source drift: ' + str(root))
        if database_before != database_module:
            plan.append((database_target, database_before, database_module,
                         database_target.stat() if database_before is not None else (root / 'worker/launch_gallery.py').stat()))
        index_target = root / 'worker/whatsapp_database_index.py'
        compile(index_module, str(index_target), 'exec')
        if index_target.is_symlink():
            raise RuntimeError('Unexpected database index module alias')
        index_before = index_target.read_bytes() if index_target.exists() else None
        if (digest(index_before) if index_before is not None else None) != expected_index:
            raise RuntimeError('Database index module source drift: ' + str(root))
        if index_before != index_module:
            plan.append((index_target, index_before, index_module,
                         index_target.stat() if index_before is not None else (root / 'worker/launch_gallery.py').stat()))
        tables_target = root / 'worker/whatsapp_tables.py'
        compile(tables_module, str(tables_target), 'exec')
        if tables_target.is_symlink():
            raise RuntimeError('Unexpected table renderer module alias')
        tables_before = tables_target.read_bytes() if tables_target.exists() else None
        if (digest(tables_before) if tables_before is not None else None) != expected_tables:
            raise RuntimeError('Table renderer source drift: ' + str(root))
        if tables_before != tables_module:
            plan.append((tables_target, tables_before, tables_module,
                         tables_target.stat() if tables_before is not None else (root / 'worker/launch_gallery.py').stat()))
        prices_target = root / 'worker/whatsapp_price_history.py'
        compile(prices_module, str(prices_target), 'exec')
        if prices_target.is_symlink():
            raise RuntimeError('Unexpected price history module alias')
        prices_before = prices_target.read_bytes() if prices_target.exists() else None
        if (digest(prices_before) if prices_before is not None else None) != expected_prices:
            raise RuntimeError('Price history source drift: ' + str(root))
        if prices_before != prices_module:
            plan.append((prices_target, prices_before, prices_module,
                         prices_target.stat() if prices_before is not None else (root / 'worker/launch_gallery.py').stat()))
        actions_target = root / 'worker/whatsapp_attachment_actions.py'
        compile(actions_module, str(actions_target), 'exec')
        if actions_target.is_symlink():
            raise RuntimeError('Unexpected attachment actions module alias')
        actions_before = actions_target.read_bytes() if actions_target.exists() else None
        if (digest(actions_before) if actions_before is not None else None) != expected_actions:
            raise RuntimeError('Attachment actions source drift: ' + str(root))
        if actions_before != actions_module:
            plan.append((actions_target, actions_before, actions_module,
                         actions_target.stat() if actions_before is not None else (root / 'worker/launch_gallery.py').stat()))
        documents_target = root / 'worker/whatsapp_document_creation.py'
        compile(documents_module, str(documents_target), 'exec')
        if documents_target.is_symlink():
            raise RuntimeError('Unexpected document creation module alias')
        documents_before = documents_target.read_bytes() if documents_target.exists() else None
        if (digest(documents_before) if documents_before is not None else None) != expected_documents:
            raise RuntimeError('Document creation source drift: ' + str(root))
        if documents_before != documents_module:
            plan.append((documents_target, documents_before, documents_module,
                         documents_target.stat() if documents_before is not None else (root / 'worker/launch_gallery.py').stat()))
        if update:
            installed = target.read_bytes()
            if digest(installed) != expected or b'from whatsapp_mcp import route_whatsapp' not in before:
                raise RuntimeError('Source drift: ' + str(root))
            plan.append((target, installed, module, target.stat()))
        else:
            if digest(before) != expected or target.exists():
                raise RuntimeError('Source drift: ' + str(root))
            plan.extend([(target, None, module, (root / 'worker/launch_gallery.py').stat()),
                         (bridge, before, patch_bridge(before), bridge.stat())])
    hashes = {str(target): digest(after) for target, _, after, _ in plan}
    if mode in {'--check', '--check-update'}:
        print(json.dumps({'status': 'checked', 'candidates': hashes}))
        return
    if os.environ.get('WHATSAPP_MCP_DRAINED') != '1' or command('ss', '-Hnt', 'state', 'established', '( sport = :8765 )'):
        raise RuntimeError('Bridge ingress must be gated and drained')
    backup = Path('/var/backups/energetica-whatsapp') / ('whatsapp-mcp-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
    backup.mkdir(mode=0o700, parents=True)
    for target, before, _, _ in plan:
        if before is not None:
            destination = backup / ('live' if target.is_relative_to(ROOTS[0]) else 'mirror') / target.name
            destination.parent.mkdir(mode=0o700, exist_ok=True)
            shutil.copy2(target, destination)
            if digest(destination.read_bytes()) != digest(before):
                raise RuntimeError('Backup verification failed: ' + str(target))
    try:
        for target, before, after, attrs in plan:
            replace(target, after, digest(before) if before is not None else None, attrs)
        command('systemctl', 'restart', UNIT)
        wait_health()
        if any(digest(target.read_bytes()) != digest(after) for target, _, after, _ in plan):
            raise RuntimeError('Installed revision verification failed')
    except Exception:
        for target, before, after, attrs in reversed(plan):
            if target.exists() and digest(target.read_bytes()) == digest(after):
                if before is None:
                    target.unlink()
                else:
                    replace(target, before, digest(after), attrs)
        command('systemctl', 'restart', UNIT)
        wait_health()
        raise
    receipt = {'status': 'installed', 'candidates': hashes, 'backup': str(backup), 'health': 'ok',
               'pid': command('systemctl', 'show', '-p', 'MainPID', '--value', UNIT)}
    (backup / 'receipt.json').write_text(json.dumps(receipt, indent=2))
    print(json.dumps(receipt))


if __name__ == '__main__':
    if len(sys.argv) not in (4, 6, 8, 10, 12, 14, 16, 18, 20, 22) or sys.argv[1] not in {'--check', '--apply', '--check-update', '--apply-update'}:
        raise SystemExit('deploy.py MODE LIVE MIRROR [HELPER_LIVE HELPER_MIRROR [TASKS_LIVE TASKS_MIRROR [DDA_LIVE DDA_MIRROR [DATABASE_LIVE DATABASE_MIRROR [INDEX_LIVE INDEX_MIRROR [TABLES_LIVE TABLES_MIRROR [PRICES_LIVE PRICES_MIRROR [ACTIONS_LIVE ACTIONS_MIRROR [DOCUMENTS_LIVE DOCUMENTS_MIRROR]]]]]]]]]')
    main(*sys.argv[1:])

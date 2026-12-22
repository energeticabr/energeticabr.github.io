"""Install the additive activity query on the currently active bridge revision."""

from contextlib import ExitStack
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import time

from patch_backend import patch_bridge


ROOT = Path('/opt/energetica-whatsapp')
BRIDGE = ROOT / 'channel_bridge.py'
MODULE = ROOT / 'worker/mcp_launch_activity.py'
PACKAGE = Path(__file__).resolve().parent
UNIT = 'energetica-channel-bridge.service'
LOCKS = ('/tmp/energetica-whatsapp-deploy.lock', '/run/lock/energetica-channel-bridge-deploy.lock')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def command(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT).strip()


def healthy():
    try:
        return command('systemctl', 'is-active', UNIT) == 'active' and command('curl', '-fsS', '--max-time', '5', 'https://vps74777.publiccloud.com.br/health') == 'ok'
    except subprocess.CalledProcessError:
        return False


def wait_health():
    for _ in range(30):
        if healthy():
            # Root can reach the bridge even while its existing ingress gate is active.
            try:
                code = command('curl', '-sS', '--max-time', '5', '-o', '/dev/null', '-w', '%{http_code}',
                               '-X', 'POST', '-H', 'Origin: https://www.energeticabr.com',
                               '-H', 'Content-Type: application/json', '--data', '{}', 'http://127.0.0.1:8765/portal/chat')
                if code == '401':
                    return
            except subprocess.CalledProcessError:
                pass
        time.sleep(1)
    raise RuntimeError('Bridge health check failed')


def install(target, data, expected, attributes):
    actual = digest(target.read_bytes()) if target.exists() else None
    if target.is_symlink() or actual != expected:
        raise RuntimeError('Concurrent source drift: ' + str(target))
    fd, name = tempfile.mkstemp(prefix='.mcp-activity-', dir=target.parent)
    temp = Path(name)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fchown(stream.fileno(), attributes.st_uid, attributes.st_gid)
            os.fchmod(stream.fileno(), stat.S_IMODE(attributes.st_mode))
            os.fsync(stream.fileno())
        actual = digest(target.read_bytes()) if target.exists() else None
        if target.is_symlink() or actual != expected:
            raise RuntimeError('Concurrent source drift: ' + str(target))
        os.replace(temp, target)
        subprocess.run(['restorecon', str(target)], check=True)
    finally:
        temp.unlink(missing_ok=True)


def main(mode, expected):
    with ExitStack() as stack:
        for name in LOCKS:
            lock = stack.enter_context(open(name, 'a'))
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if UNIT in command('systemctl', 'list-jobs', '--no-pager') or not healthy():
            raise RuntimeError('Bridge is not ready for deployment')
        before = BRIDGE.read_bytes()
        if digest(before) != expected or BRIDGE.is_symlink() or MODULE.exists() or MODULE.is_symlink():
            raise RuntimeError('Source changed since preparation; check the active revision')
        after = patch_bridge(before)
        module = (PACKAGE / 'mcp_launch_activity.py').read_bytes()
        compile(module, str(MODULE), 'exec')
        hashes = {'before': digest(before), 'bridge': digest(after), 'module': digest(module)}
        if mode == '--check':
            print(json.dumps({'status': 'checked', **hashes}))
            return
        if command('ss', '-Hnt', 'state', 'established', '( sport = :8765 )'):
            raise RuntimeError('Existing bridge requests are still active')
        backup = ROOT / 'backups' / ('mcp-launch-activity-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
        backup.mkdir(mode=0o700, parents=True)
        shutil.copy2(BRIDGE, backup / 'channel_bridge.py')
        bridge_attributes = BRIDGE.stat()
        module_attributes = (ROOT / 'worker/launch_gallery.py').stat()
        try:
            install(MODULE, module, None, module_attributes)
            install(BRIDGE, after, hashes['before'], bridge_attributes)
            command('systemctl', 'restart', UNIT)
            wait_health()
            if digest(BRIDGE.read_bytes()) != hashes['bridge'] or digest(MODULE.read_bytes()) != hashes['module']:
                raise RuntimeError('Installed source verification failed')
        except Exception:
            # Revert only our installed bytes; concurrent changes are preserved.
            if BRIDGE.exists() and digest(BRIDGE.read_bytes()) == hashes['bridge']:
                install(BRIDGE, before, hashes['bridge'], bridge_attributes)
            if MODULE.exists() and digest(MODULE.read_bytes()) == hashes['module']:
                MODULE.unlink()
            command('systemctl', 'restart', UNIT)
            wait_health()
            raise
        print(json.dumps({'status': 'installed', **hashes, 'backup': str(backup), 'health': 'ok', 'pid': command('systemctl', 'show', '-p', 'MainPID', '--value', UNIT)}))


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] not in ('--check', '--apply'):
        raise SystemExit('Usage: deploy.py --check|--apply EXPECTED_BRIDGE_SHA256')
    main(sys.argv[1], sys.argv[2])

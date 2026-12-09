"""Install the DDA scheduling route with independently pinned bridge sources."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import shutil
import subprocess
import tempfile
import time
from urllib.request import urlopen

LIVE = Path('/opt/energetica-whatsapp')
MIRROR = Path('/home/opc/energetica-build')
SOURCE = Path(__file__).resolve().parent
BRIDGE = 'energetica-channel-bridge.service'
FILES = ('dda_payment_scheduling.py', 'Invoke-DdaPaymentScheduling.ps1')
ANCHOR = '                if action == "dda_payment_confirm":\n'
BASE_ROUTE = '''                if action in {"dda_schedule_list", "dda_schedule_quote", "dda_schedule_confirm", "dda_schedule_status"}:
                    from dda_payment_scheduling import handle_portal as schedule_dda_payment
                    return self._send_json(200, schedule_dda_payment(identity, body, bridge_client=self.bridge.engine.sharepoint), cors_origin=origin)
'''
AUTH_ROUTE = BASE_ROUTE.replace('"dda_schedule_status"}',
    '"dda_schedule_status", "dda_schedule_challenge", "dda_schedule_authenticate"}')
CANCEL_ROUTE = AUTH_ROUTE.replace('"dda_schedule_authenticate"}', '"dda_schedule_authenticate", "dda_schedule_cancel"}')
ROUTE = CANCEL_ROUTE.replace('"dda_schedule_cancel"}', '"dda_schedule_cancel", "dda_schedule_device_status", '
    '"dda_schedule_device_enroll", "dda_schedule_pending_quote"}')


def digest(value):
    return hashlib.sha256(value).hexdigest()


def patch_bridge(source, *, update=False):
    if update and source.count(ROUTE) == 1:
        candidate = source
    elif update and source.count(CANCEL_ROUTE) == 1:
        candidate = source.replace(CANCEL_ROUTE, ROUTE)
    elif update and source.count(AUTH_ROUTE) == 1:
        candidate = source.replace(AUTH_ROUTE, ROUTE)
    elif update and source.count(BASE_ROUTE) == 1:
        candidate = source.replace(BASE_ROUTE, ROUTE)
    elif not update and source.count(ANCHOR) == 1 and 'dda_schedule_confirm' not in source:
        candidate = source.replace(ANCHOR, ROUTE + ANCHOR)
    else:
        raise ValueError('Unexpected bridge routing')
    compile(candidate, 'channel_bridge.py', 'exec')
    return candidate.encode()


def atomic(path, data, owner, mode):
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix='.' + path.name + '-')
    try:
        with os.fdopen(fd, 'wb') as output:
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
            os.fchown(output.fileno(), owner.st_uid, owner.st_gid)
            os.fchmod(output.fileno(), mode)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def health():
    for _ in range(20):
        try:
            with urlopen('http://127.0.0.1:8765/health', timeout=2) as response:
                if json.load(response).get('status') == 'ok':
                    return
        except (OSError, ValueError):
            pass
        time.sleep(1)
    raise RuntimeError('Portal bridge health check failed')


def restart():
    subprocess.run(['systemctl', 'restart', BRIDGE], check=True)
    health()
    subprocess.run(['systemctl', 'is-active', 'energetica-whatsapp.service', BRIDGE], check=True)


def prepare_state():
    state = Path('/var/lib/energetica-whatsapp/dda-payment-scheduling')
    owner = pwd.getpwnam('energetica-whatsapp')
    if not state.exists():
        state.mkdir(mode=0o700)
        os.chown(state, owner.pw_uid, owner.pw_gid)
    stat = state.stat()
    if state.is_symlink() or not state.is_dir() or stat.st_uid != owner.pw_uid or stat.st_mode & 0o777 != 0o700:
        raise RuntimeError('Unexpected scheduling state ownership or permissions')


def deploy(options):
    update = options.previous_module is not None
    if update != (options.previous_bank is not None):
        raise ValueError('Pin both currently installed scheduling files')
    release = {name: (SOURCE / name).read_bytes() for name in FILES}
    if digest(b''.join(release.values())) != options.package_sha:
        raise RuntimeError('Package checksum mismatch')
    subprocess.run([str(LIVE / '.venv/bin/python'), '-B', '-m', 'unittest', 'discover', '-s', str(SOURCE)], check=True)
    subprocess.run(['pwsh', '-NoLogo', '-NoProfile', '-NonInteractive', '-File',
                    str(SOURCE / 'Test-DdaPaymentSchedulingQuote.ps1')], check=True)
    compile(release['dda_payment_scheduling.py'], FILES[0], 'exec')
    with Path('/tmp/energetica-whatsapp-deploy.lock').open('a+b') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        updates = {}
        for root, expected in ((LIVE, options.live_base), (MIRROR, options.mirror_base)):
            bridge = root / 'channel_bridge.py'
            base = bridge.read_bytes()
            previous = dict(zip(FILES, (options.previous_module, options.previous_bank)))
            if (digest(base) != expected
                    or (update and any(not (root / name).is_file() or digest((root / name).read_bytes()) != sha
                                       for name, sha in previous.items()))
                    or (not update and any((root / name).exists() for name in FILES))):
                raise RuntimeError(f'Unexpected deployment baseline for {root}')
            updates[bridge] = (base, bridge.stat(), patch_bridge(base.decode(), update=update))
        health()
        if options.check:
            print('Deployment preflight passed.')
            return
        prepare_state()
        backup = Path('/var/backups/energetica-whatsapp/dda-payment-scheduling') / str(time.time_ns())
        backup.mkdir(parents=True, mode=0o700)
        written = []
        try:
            for index, (bridge, (base, owner, candidate)) in enumerate(updates.items()):
                for name, content in release.items():
                    target = bridge.parent / name
                    original = target.read_bytes() if update else None
                    if original == content:
                        continue
                    target_owner = target.stat() if update else owner
                    target_mode = target_owner.st_mode & 0o777 if update else 0o640
                    if update:
                        shutil.copy2(target, backup / f'{index}.{name}')
                    atomic(target, content, target_owner, target_mode)
                    written.append((target, original, target_owner, target_mode))
                if base != candidate:
                    shutil.copy2(bridge, backup / f'channel_bridge.{index}.py')
                    atomic(bridge, candidate, owner, owner.st_mode & 0o777)
                    written.append((bridge, base, owner, owner.st_mode & 0o777))
            if written:
                restart()
        except BaseException:
            for target, original, owner, mode in reversed(written):
                if original is None:
                    target.unlink(missing_ok=True)
                else:
                    atomic(target, original, owner, mode)
            if written:
                restart()
            raise
        print(json.dumps({'backup': str(backup), 'files': {name: digest(data) for name, data in release.items()},
                         'bridges': {str(path): digest(data[2]) for path, data in updates.items()}}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--live-base', required=True)
    parser.add_argument('--mirror-base', required=True)
    parser.add_argument('--package-sha', required=True)
    parser.add_argument('--previous-module')
    parser.add_argument('--previous-bank')
    parser.add_argument('--check', action='store_true')
    deploy(parser.parse_args())

"""Retire the Sicoob Pix payment route and its dedicated authorization."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import pwd
import stat
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'dda-payment-scheduling'))
from deploy import atomic, digest, health, restart  # noqa: E402

LIVE = Path('/opt/energetica-whatsapp')
MIRROR = Path('/home/opc/energetica-build')
LOCK = Path('/tmp/energetica-whatsapp-deploy.lock')
BACKUPS = Path('/var/backups/energetica-whatsapp')
ACCESS = Path('/etc/energetica-whatsapp/pix-transfer-access.json')
CREDENTIAL = Path('/var/lib/energetica-whatsapp/dda-collector/sicoob-pix-transfer-credentials.dpapi')
WORKER_FILES = ('pix_transfer.py', 'Invoke-SicoobPixTransfer.ps1')
WHATSAPP = 'energetica-whatsmeow.service'

BASE_ROUTE = '''                if action in {"pix_transfer_list", "pix_transfer_quote", "pix_transfer_confirm", "pix_transfer_status"}:
                    from pix_transfer import handle_portal as transfer_pix
                    return self._send_json(200, transfer_pix(identity, body), cors_origin=origin)
'''
FAVORITES_ROUTE = BASE_ROUTE.replace(
    '                if action in {"pix_transfer_list", "pix_transfer_quote", "pix_transfer_confirm", "pix_transfer_status"}:\n',
    '''                if action in {
                    "pix_transfer_list", "pix_transfer_quote", "pix_transfer_confirm", "pix_transfer_status",
                    "pix_transfer_favorite_save", "pix_transfer_favorite_remove",
                }:
''',
)
RETIRED_ROUTE = '''                if action.startswith("pix_transfer_"):
                    return self._send_json(410, {"error": "Transferências Pix desativadas."}, cors_origin=origin)
'''


def patch_bridge(base):
    source = base.decode('utf-8')
    routes = (FAVORITES_ROUTE, BASE_ROUTE, RETIRED_ROUTE)
    if sum(source.count(route) for route in routes) != 1:
        raise ValueError('Unexpected Pix route')
    installed_route = next(route for route in routes if route in source)
    candidate = source.replace(installed_route, RETIRED_ROUTE, 1)
    if 'from pix_transfer import' in candidate:
        raise ValueError('Unexpected additional Pix route')
    compile(candidate, 'channel_bridge.py', 'exec')
    return candidate.encode('utf-8')


def regular_file(path):
    attributes = path.lstat()
    if not stat.S_ISREG(attributes.st_mode):
        raise ValueError(f'Expected a regular file at {path}')
    return attributes


def active_files(paths):
    existing = {}
    for label, path in paths.items():
        try:
            attributes = regular_file(path)
        except FileNotFoundError:
            continue
        if attributes.st_dev != BACKUPS.stat().st_dev:
            raise ValueError(f'Backup requires an atomic rename at {path}')
        existing[label] = path
    return existing


def retire(options):
    with os.fdopen(os.open(LOCK, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o644), 'a+b') as lock:
        info = os.fstat(lock.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid not in (0, pwd.getpwnam('opc').pw_uid):
            raise ValueError('Unexpected deployment lock')
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        bridges = {}
        for root, expected in ((LIVE, options.live_base), (MIRROR, options.mirror_base)):
            path = root / 'channel_bridge.py'
            attributes = regular_file(path)
            base = path.read_bytes()
            if digest(base) != expected:
                raise ValueError(f'Bridge baseline changed at {path}')
            bridges[path] = (base, patch_bridge(base), attributes)

        permissions = {'access.json': ACCESS, 'credential.dpapi': CREDENTIAL}
        workers = {}
        for label, root in (('live', LIVE), ('mirror', MIRROR)):
            for name in WORKER_FILES:
                workers[f'{label}-{name}'] = root / name
        retired_files = permissions | workers
        permissions = active_files(permissions)
        workers = active_files(workers)
        health()
        subprocess.run(['systemctl', 'is-active', '--quiet', WHATSAPP], check=True)
        if options.check:
            print('Pix retirement preflight passed.')
            return

        backup = Path(tempfile.mkdtemp(prefix='retired-pix-', dir=BACKUPS))
        for label, (base, _, _) in zip(('live', 'mirror'), bridges.values()):
            (backup / f'{label}-channel_bridge.py').write_bytes(base)
        # Remove both access paths before changing routes. Keep them retired on errors.
        print(f'Pix retirement backup: {backup}', flush=True)
        for label, path in permissions.items():
            os.replace(path, backup / label)
        written = []
        try:
            for path, (base, candidate, attributes) in bridges.items():
                if path.read_bytes() != base:
                    raise ValueError(f'Concurrent bridge change at {path}')
                if candidate != base:
                    atomic(path, candidate, attributes, stat.S_IMODE(attributes.st_mode))
                    written.append(path)
                    subprocess.run(['restorecon', str(path)], check=True)
            restart()
            subprocess.run(['systemctl', 'is-active', '--quiet', WHATSAPP], check=True)
            if any(path.read_bytes() != candidate for path, (_, candidate, _) in bridges.items()):
                raise RuntimeError('Installed Pix retirement verification failed')
        except BaseException:
            for path in reversed(written):
                base, candidate, attributes = bridges[path]
                if path.read_bytes() != candidate:
                    raise RuntimeError(f'Concurrent bridge change at {path}. Backup: {backup}')
                atomic(path, base, attributes, stat.S_IMODE(attributes.st_mode))
                subprocess.run(['restorecon', str(path)], check=True)
            if written:
                restart()
            raise
        for label, path in workers.items():
            os.replace(path, backup / label)
        if any(os.path.lexists(path) for path in retired_files.values()):
            raise RuntimeError('A retired Pix file was restored')
        print(json.dumps({'status': 'retired', 'backup': str(backup),
                          'bridges': {str(path): digest(candidate) for path, (_, candidate, _) in bridges.items()}}))


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('--live-base', required=True)
    args.add_argument('--mirror-base', required=True)
    args.add_argument('--check', action='store_true')
    retire(args.parse_args())

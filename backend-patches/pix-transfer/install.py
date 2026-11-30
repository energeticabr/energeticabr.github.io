"""Install the isolated Pix route on the live bridge and its build mirror."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import pwd
import re
import stat
import subprocess
import sys
import time

SOURCE = Path(__file__).resolve().parent
sys.path.insert(0, str(SOURCE.parent / 'dda-payment-scheduling'))
from deploy import atomic, digest, health, restart  # noqa: E402

LIVE = Path('/opt/energetica-whatsapp')
MIRROR = Path('/home/opc/energetica-build')
STATE = Path('/var/lib/energetica-whatsapp/pix-transfer')
ACCESS = Path('/etc/energetica-whatsapp/pix-transfer-access.json')
SOURCES = ('pix_transfer.py', 'Invoke-SicoobPixTransfer.ps1')
LOCK = Path('/tmp/energetica-whatsapp-deploy.lock')
ANCHOR = '                if action == "dda_payment_confirm":\n'
PREVIOUS_ROUTE = '                if action in {"pix_transfer_list", "pix_transfer_quote", "pix_transfer_confirm", "pix_transfer_status"}:\n'
NEXT_ROUTE = '''                if action in {
                    "pix_transfer_list", "pix_transfer_quote", "pix_transfer_confirm", "pix_transfer_status",
                    "pix_transfer_favorite_save", "pix_transfer_favorite_remove",
                }:
'''
ROUTES = NEXT_ROUTE + '''                    from pix_transfer import handle_portal as transfer_pix
                    return self._send_json(200, transfer_pix(identity, body), cors_origin=origin)
'''


def patch(base, *, upgrading=False):
    source = base.decode('utf-8')
    if upgrading:
        if source.count(PREVIOUS_ROUTE) != 1 or ROUTES in source:
            raise RuntimeError('Unexpected installed Pix route')
        candidate = source.replace(PREVIOUS_ROUTE, NEXT_ROUTE, 1)
    else:
        if source.count(ANCHOR) != 1 or 'pix_transfer_confirm' in source or ROUTES in source:
            raise RuntimeError('Unexpected portal routing')
        candidate = source.replace(ANCHOR, ROUTES + ANCHOR)
    compile(candidate, 'channel_bridge.py', 'exec')
    return candidate.encode('utf-8')


def verify_lock(open_lock):
    info = os.fstat(open_lock.fileno())
    if not stat.S_ISREG(info.st_mode) or info.st_uid not in (0, pwd.getpwnam('opc').pw_uid):
        raise RuntimeError('Unexpected deployment lock')


def prepare_state(operator):
    old_access = Path('/var/lib/energetica-whatsapp/dda-sync/access.json')
    allowed = json.loads(old_access.read_text(encoding='utf-8'))['emails']
    if operator not in {str(value).strip().casefold() for value in allowed}:
        raise RuntimeError('Operator is not registered with the production portal')
    # The existing shortcut store records Graph-verified users from authenticated sessions.
    shortcut_store = Path('/var/lib/energetica-whatsapp/state/portal-shortcut-tokens.json')
    sessions = json.loads(shortcut_store.read_text(encoding='utf-8'))['tokens']
    operator_ids = {str(profile.get('oid') or '').strip().casefold()
                    for profile in sessions.values()
                    if str(profile.get('userPrincipalName') or profile.get('email') or '').strip().casefold() == operator}
    if len(operator_ids) != 1 or not re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', next(iter(operator_ids))):
        raise RuntimeError('The operator must have one verified Microsoft object ID')
    service = pwd.getpwnam('energetica-whatsapp')
    if STATE.is_symlink() or (STATE.exists() and (not STATE.is_dir()
            or STATE.stat().st_uid != service.pw_uid or stat.S_IMODE(STATE.stat().st_mode) != 0o700)):
        raise RuntimeError('Unexpected Pix state ownership or permissions')
    if ACCESS.is_symlink() or ACCESS.exists():
        raise RuntimeError('Unexpected existing Pix authorization')
    return next(iter(operator_ids))


def install(options):
    release = {name: (SOURCE / name).read_bytes() for name in SOURCES}
    if digest(b''.join(release.values())) != options.package_sha:
        raise RuntimeError('Code checksum mismatch')
    compile(release['pix_transfer.py'], 'pix_transfer.py', 'exec')
    subprocess.run(['python3', '-B', '-m', 'unittest', 'discover', '-s', str(SOURCE)], check=True)
    subprocess.run(['pwsh', '-NoLogo', '-NoProfile', '-NonInteractive', '-File',
                    str(SOURCE / 'Test-SicoobPixTransfer.ps1')], check=True)
    upgrading = options.installed_module_sha is not None
    with os.fdopen(os.open(LOCK, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o644), 'a+b') as lock:
        verify_lock(lock)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        changes = {}
        for root, expected in ((LIVE, options.live_base), (MIRROR, options.mirror_base)):
            bridge = root / 'channel_bridge.py'
            source = bridge.read_bytes()
            if bridge.is_symlink() or digest(source) != expected:
                raise RuntimeError(f'Source drift at {bridge}')
            attributes = bridge.stat()
            if upgrading:
                module = root / 'pix_transfer.py'
                worker = root / 'Invoke-SicoobPixTransfer.ps1'
                before = module.read_bytes()
                if (module.is_symlink() or digest(before) != options.installed_module_sha
                        or worker.is_symlink() or worker.read_bytes() != release[worker.name]):
                    raise RuntimeError(f'Installed Pix dependency drift at {root}')
                mode = stat.S_IMODE(module.stat().st_mode)
                changes[module] = (before, release[module.name], module.stat(), mode)
            else:
                for name, value in release.items():
                    changes[root / name] = (None, value, attributes, 0o644)
            changes[bridge] = (source, patch(source, upgrading=upgrading), attributes, stat.S_IMODE(attributes.st_mode))
        if upgrading:
            service = pwd.getpwnam('energetica-whatsapp')
            if (STATE.is_symlink() or not STATE.is_dir() or STATE.stat().st_uid != service.pw_uid
                    or stat.S_IMODE(STATE.stat().st_mode) != 0o700 or ACCESS.is_symlink() or not ACCESS.is_file()):
                raise RuntimeError('Unexpected installed Pix state or authorization')
        else:
            operator_id = prepare_state(options.operator.strip().casefold())
            changes[ACCESS] = (None, json.dumps({'objectIds': [operator_id]}).encode() + b'\n', ACCESS.parent.stat(), 0o640)
        for target, (before, _, _, _) in changes.items():
            if before is None and (target.is_symlink() or target.exists()):
                raise RuntimeError(f'Unexpected existing file at {target}')
        health()
        subprocess.run(['systemctl', 'is-active', '--quiet', 'energetica-whatsmeow.service'], check=True)
        if options.check:
            print('Pix deployment preflight passed.')
            return
        if not STATE.exists():
            STATE.mkdir(mode=0o700)
            service = pwd.getpwnam('energetica-whatsapp')
            os.chown(STATE, service.pw_uid, service.pw_gid)
        backup = Path('/var/backups/energetica-whatsapp/pix-transfer') / str(time.time_ns())
        backup.mkdir(parents=True, mode=0o700)
        for index, (target, (before, _, _, _)) in enumerate(changes.items()):
            if before is not None:
                (backup / f'{index}-{target.name}').write_bytes(before)
        installed = []
        try:
            for target, (before, after, owner, mode) in changes.items():
                if target.is_symlink() or (target.read_bytes() if target.exists() else None) != before:
                    raise RuntimeError(f'Concurrent source drift at {target}')
                atomic(target, after, owner, mode)
                installed.append(target)
                subprocess.run(['restorecon', str(target)], check=True)
            restart()
            subprocess.run(['systemctl', 'is-active', '--quiet', 'energetica-whatsmeow.service'], check=True)
            if any(target.read_bytes() != changes[target][1] for target in installed):
                raise RuntimeError('Installed file verification failed')
        except BaseException:
            for target in reversed(installed):
                before, after, owner, mode = changes[target]
                if target.is_symlink() or not target.exists() or target.read_bytes() != after:
                    raise RuntimeError(f'External changes at {target}; backup at {backup}')
                if before is None:
                    target.unlink()
                else:
                    atomic(target, before, owner, mode)
                    subprocess.run(['restorecon', str(target)], check=True)
            if installed:
                restart()
            raise
        print(json.dumps({'status': 'deployed', 'backup': str(backup),
                          'files': {str(target): digest(changes[target][1]) for target in installed if target != ACCESS}}))


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('--live-base', required=True)
    args.add_argument('--mirror-base', required=True)
    args.add_argument('--package-sha', required=True)
    mode = args.add_mutually_exclusive_group(required=True)
    mode.add_argument('--operator')
    mode.add_argument('--installed-module-sha')
    args.add_argument('--check', action='store_true')
    install(args.parse_args())

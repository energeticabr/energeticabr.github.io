"""Deploy the gateway-only authenticity workflow using the shared VM locks."""

from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import urlopen

from deploy import atomic, healthy
from deploy_receipts import GATE, STATUS, readiness

STAGE = Path(__file__).resolve().parent
SOURCE = Path('/home/opc/energetica-build/whatsmeow-gateway')
BINARY = Path('/usr/local/bin/energetica-whatsmeow')
SERVICE = 'energetica-whatsmeow'


def digest(path):
    return sha256(path.read_bytes()).hexdigest() if path.exists() else None


def deploy(manifest):
    healthy()
    for name, expected in manifest['active'].items():
        if digest(Path(name)) != expected:
            raise RuntimeError(f'Active gateway revision changed: {name}')
    for name, expected in manifest['candidates'].items():
        if digest(STAGE / name) != expected:
            raise RuntimeError(f'Candidate changed: {name}')
    for name in ('payslip_transport.go', 'payslip_gateway.go', 'go.mod', 'go.sum'):
        if digest(SOURCE / name) != digest(STAGE / name):
            raise RuntimeError(f'Gateway build input changed: {name}')

    targets = {SOURCE / 'main.go': STAGE / 'main.go',
               SOURCE / 'payslip_authenticity.go': STAGE / 'payslip_authenticity.go',
               BINARY: STAGE / BINARY.name}
    backup = Path('/var/backups/energetica-whatsapp') / datetime.now(timezone.utc).strftime(
        'payslip-authenticity-%Y%m%dT%H%M%S%fZ')
    backup.mkdir(mode=0o700)
    plan = []
    for target, candidate in targets.items():
        before = target.read_bytes() if target.exists() else None
        if before is not None:
            (backup / target.name).write_bytes(before)
        plan.append((target, before, candidate.read_bytes(),
                     target.stat() if before is not None else (SOURCE / 'main.go').stat()))
    installed = []
    try:
        subprocess.run(['systemctl', 'stop', SERVICE], check=True)
        for target, before, after, attributes in plan:
            if digest(target) != manifest['active'][str(target)]:
                raise RuntimeError(f'Concurrent update: {target}')
            atomic(target, after, attributes)
            installed.append((target, before, after, attributes))
        subprocess.run(['restorecon', '-F', str(BINARY)], check=True)
        started = time.time()
        subprocess.run(['systemctl', 'start', SERVICE], check=True)
        readiness(started)
        # The active process must be running the installed executable.
        pid = subprocess.check_output(['systemctl', 'show', SERVICE, '-p', 'MainPID', '--value'], text=True).strip()
        if digest(Path(f'/proc/{pid}/exe')) != digest(BINARY):
            raise RuntimeError('Gateway process does not match candidate executable')
        with urlopen('http://127.0.0.1:8765/health', timeout=4) as response:
            if json.load(response).get('status') != 'ok':
                raise RuntimeError('Bridge health check failed')
    except Exception:
        subprocess.run(['systemctl', 'stop', SERVICE], check=True)
        for target, before, after, attributes in reversed(installed):
            if target.read_bytes() == after:
                if before is None:
                    target.unlink()
                else:
                    atomic(target, before, attributes)
        subprocess.run(['restorecon', '-F', str(BINARY)], check=True)
        started = time.time()
        subprocess.run(['systemctl', 'start', SERVICE], check=True)
        readiness(started)
        raise
    receipt = {'status': 'deployed', 'backup': str(backup),
               'paths': {str(target): digest(target) for target in targets},
               'connected': json.loads(STATUS.read_text())['status']}
    (backup / 'receipt.json').write_text(json.dumps(receipt) + '\n')
    print(json.dumps(receipt))


if __name__ == '__main__':
    mode, pinned = sys.argv[1:]
    manifest_path = STAGE / 'authenticity-manifest.json'
    if digest(manifest_path) != pinned:
        raise RuntimeError('Manifest changed')
    if mode == '--apply':
        deploy(json.loads(manifest_path.read_text()))
    elif mode == '--deploy':
        command = ('set -euo pipefail; source "$1"; trap diary_release_ingress EXIT; '
                   'diary_block_ingress; diary_drain_requests; "$2" "$3" --apply "$4"')
        subprocess.run(['flock', '-n', '/tmp/energetica-whatsapp-deploy.lock',
                        'flock', '-n', '/home/opc/.energetica-deploy.lock',
                        'bash', '-c', command, 'deploy', GATE, sys.executable, __file__, pinned], check=True)
    else:
        raise ValueError(mode)

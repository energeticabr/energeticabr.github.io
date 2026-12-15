"""Install the verified bridge and gateway changes with the existing VM gate."""

from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from deploy import ROOTS, atomic, check_route, healthy

GATEWAY = 'energetica-whatsmeow'
BRIDGE = 'energetica-channel-bridge'
GATE = '/var/lib/energetica-deploy/launch-payroll-role-20261211/deployment_gate.sh'
STATUS = Path('/var/lib/energetica-whatsapp/whatsmeow/status.json')
STAGE = Path(__file__).resolve().parent
FILES = {'payslip_whatsapp.py', 'payslip_whatsapp_receipt.py', 'energetica-whatsmeow',
         'main.go', 'payslip_transport.go', 'payslip_gateway.go'}


def patch_bridge(source):
    prefix = b'        path = urlsplit(self.path).path\n'
    route = (b'        if path.startswith("/assinaturas/recebimento/"):\n'
             b'            from payslip_whatsapp_receipt import process_receipt\n'
             b'            return process_receipt(self)\n')
    for method in (b'do_GET', b'do_POST'):
        anchor = b'    def ' + method + b'(self):\n' + prefix
        if source.count(anchor + route) == 1:
            continue
        if source.count(anchor) != 1:
            raise ValueError(f'Bridge source changed near {method!r}')
        source = source.replace(anchor, anchor + route, 1)
    return source


def digest(data):
    return sha256(data).hexdigest()


def read(path):
    if path.is_symlink():
        raise ValueError(f'Symlink not permitted: {path}')
    return path.read_bytes() if path.exists() else None


def build_plan(manifest):
    candidates = {}
    for name in FILES:
        data = read(STAGE / name)
        if data is None or digest(data) != manifest['candidates'][name]:
            raise ValueError(f'Candidate changed: {name}')
        candidates[name] = data
    plan = {}

    def add(target, data, reference=None):
        before = read(target)
        expected = manifest['active'][str(target)]
        if (digest(before) if before is not None else None) != expected:
            raise ValueError(f'Active revision changed: {target}')
        attributes = (reference or target).stat()
        if target.suffix == '.py':
            compile(data, str(target), 'exec')
        plan[target] = (before, data, attributes)

    for root in ROOTS:
        bridge = root / 'channel_bridge.py'
        add(bridge, patch_bridge(read(bridge)))
        module = root / 'worker/payslip_whatsapp.py'
        add(module, candidates[module.name])
        receipt = module.with_name('payslip_whatsapp_receipt.py')
        add(receipt, candidates[receipt.name], module)
    mirror = ROOTS[1] / 'whatsmeow-gateway'
    add(mirror / 'main.go', candidates['main.go'])
    add(mirror / 'payslip_transport.go', candidates['payslip_transport.go'], mirror / 'main.go')
    add(mirror / 'payslip_gateway.go', candidates['payslip_gateway.go'], mirror / 'main.go')
    binary = Path('/usr/local/bin/energetica-whatsmeow')
    add(binary, candidates[binary.name])
    return plan


def readiness(after):
    for _ in range(45):
        try:
            healthy()
            status = json.loads(STATUS.read_text(encoding='utf-8'))
            if STATUS.stat().st_mtime >= after and status['status'] == 'connected':
                return
        except (OSError, RuntimeError, ValueError, KeyError, subprocess.CalledProcessError):
            pass
        time.sleep(1)
    raise RuntimeError('O gateway não voltou a confirmar a conexão com o WhatsApp.')


def check_receipt_routes():
    url = 'http://127.0.0.1:8765/assinaturas/recebimento/' + 'A' * 43
    for request in (Request(url), Request(url, data=b'action=request', method='POST',
                                          headers={'Content-Type': 'application/x-www-form-urlencoded'})):
        try:
            urlopen(request, timeout=4).close()
        except HTTPError as error:
            if error.code == 404 and b'Recebimento do holerite' in error.read():
                continue
        raise RuntimeError('A rota de recebimento não confirmou a rejeição de um token inválido.')
    check_route()
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(3)
        connection.connect(str(STATUS.with_name('payslip-lookup.sock')))
        connection.sendall(b'health\n')
        if connection.recv(128):
            raise RuntimeError('A consulta do WhatsApp aceitou um telefone inválido.')


def deploy(plan):
    backup = Path('/var/backups/energetica-whatsapp') / datetime.now(timezone.utc).strftime(
        'payslip-receipts-%Y%m%dT%H%M%S%fZ')
    backup.mkdir(mode=0o700)
    names = {path: str(index) + '-' + path.name for index, path in enumerate(plan)}
    for path, (before, _, _) in plan.items():
        if before is not None:
            (backup / names[path]).write_bytes(before)
    installed = []
    try:
        subprocess.run(['systemctl', 'stop', GATEWAY, BRIDGE], check=True)
        for path, (before, data, attributes) in plan.items():
            if read(path) != before:
                raise RuntimeError(f'Concurrent update: {path}')
            atomic(path, data, attributes)
            installed.append(path)
        started = time.time()
        subprocess.run(['systemctl', 'start', BRIDGE, GATEWAY], check=True)
        readiness(started)
        check_receipt_routes()
    except Exception:
        subprocess.run(['systemctl', 'stop', GATEWAY, BRIDGE], check=True)
        for path in reversed(installed):
            before, data, attributes = plan[path]
            if read(path) == data:
                if before is None:
                    path.unlink()
                else:
                    atomic(path, before, attributes)
        started = time.time()
        subprocess.run(['systemctl', 'start', BRIDGE, GATEWAY], check=True)
        readiness(started)
        raise
    result = {'status': 'deployed', 'backup': str(backup), 'paths': {
        str(path): {'backup': names[path] if before is not None else None, 'sha256': digest(data)}
        for path, (before, data, _) in plan.items()}}
    (backup / 'receipt.json').write_text(json.dumps(result) + '\n', encoding='utf-8')
    print(json.dumps(result))


if __name__ == '__main__':
    mode, pinned = sys.argv[1:]
    manifest_blob = read(STAGE / 'manifest.json')
    if not manifest_blob or digest(manifest_blob) != pinned:
        raise ValueError('Deployment manifest changed')
    healthy()
    plan = build_plan(json.loads(manifest_blob))
    if mode == '--check':
        print(json.dumps({'status': 'verified', 'paths': [str(path) for path in plan]}))
    elif mode == '--apply':
        deploy(plan)
    elif mode == '--deploy':
        command = ('set -euo pipefail; source "$1"; trap diary_release_ingress EXIT; '
                   'diary_block_ingress; diary_drain_requests; '
                   '"$2" "$3" --apply "$4"')
        subprocess.run(['flock', '-n', '/tmp/energetica-whatsapp-deploy.lock',
                        'flock', '-n', '/home/opc/.energetica-deploy.lock',
                        'bash', '-c', command, 'deploy', GATE, sys.executable, __file__, pinned],
                       check=True)
    else:
        raise ValueError(f'Invalid mode: {mode}')

"""Install the scoped bridge change on Locaweb and update its build mirror."""
from contextlib import ExitStack
from datetime import datetime, timezone
import fcntl
from hashlib import sha256
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOTS = (Path('/opt/energetica-whatsapp'), Path('/home/opc/energetica-build'))
LOCKS = ('/tmp/energetica-whatsapp-deploy.lock', '/home/opc/.energetica-deploy.lock')


def patch_bridge(before):
    anchor = b'            return process_capture(self, portal_origin_allowed)\n'
    if before.count(anchor) != 1 or b'from payslip_whatsapp import' in before:
        raise ValueError('A integração de assinatura do bridge mudou.')
    return before.replace(anchor, anchor + (
        b'        if len(query.get("operation", [])) == 1:\n'
        b'            from payslip_whatsapp import OPERATIONS, process_payslip_whatsapp\n'
        b'            if query["operation"][0] in OPERATIONS:\n'
        b'                return process_payslip_whatsapp(self, portal_origin_allowed, query["operation"][0])\n'
    ), 1)


def atomic(path, data, attributes):
    descriptor, name = tempfile.mkstemp(prefix='.payslip-whatsapp-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'wb') as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.chown(name, attributes.st_uid, attributes.st_gid)
        os.chmod(name, stat.S_IMODE(attributes.st_mode))
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def healthy():
    for service in ('energetica-channel-bridge', 'energetica-whatsmeow'):
        subprocess.run(['systemctl', 'is-active', '--quiet', service], check=True)
    with urlopen('http://127.0.0.1:8765/health', timeout=4) as reply:
        if json.load(reply).get('status') != 'ok':
            raise RuntimeError('O bridge não respondeu com saúde.')


def restart():
    subprocess.run(['systemctl', 'restart', 'energetica-channel-bridge'], check=True)
    for _ in range(30):
        try:
            healthy()
            return
        except (OSError, RuntimeError, subprocess.CalledProcessError):
            time.sleep(1)
    raise RuntimeError('O bridge não recuperou a saúde.')


def check_route():
    url = 'http://127.0.0.1:8765/portal/signature-evidence?operation=payslip-whatsapp-send'
    request = Request(url, data=b'{}',
                      headers={'Content-Type': 'application/json', 'Origin': 'https://www.energeticabr.com'},
                      method='POST')
    try:
        urlopen(request, timeout=4).close()
    except HTTPError as error:
        if error.code == 401 and json.load(error).get('error') == 'Conta não autorizada':
            return
    raise RuntimeError('O bridge não confirmou a nova rota autenticada.')


def deploy(expected_hashes, expected_module):
    with ExitStack() as stack:
        for lock in LOCKS:
            descriptor = os.open(lock, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o644)
            handle = stack.enter_context(os.fdopen(descriptor, 'r+'))
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise RuntimeError('Arquivo de implantação inválido.')
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        healthy()
        module = Path(__file__).with_name('payslip_whatsapp.py').read_bytes()
        if sha256(module).hexdigest() != expected_module:
            raise RuntimeError('A revisão do módulo preparado mudou.')
        compile(module, 'payslip_whatsapp.py', 'exec')
        plan = []
        for root, expected in zip(ROOTS, expected_hashes):
            bridge = root / 'channel_bridge.py'
            target = root / 'worker/payslip_whatsapp.py'
            before = bridge.read_bytes()
            if sha256(before).hexdigest() != expected or target.exists() or target.is_symlink():
                raise RuntimeError(f'A versão ativa mudou em {root}.')
            after = patch_bridge(before)
            compile(after, str(bridge), 'exec')
            plan.append((bridge, target, before, after))
        backup = Path('/var/backups/energetica-whatsapp') / datetime.now(timezone.utc).strftime('payslip-whatsapp-%Y%m%dT%H%M%S%fZ')
        backup.mkdir(mode=0o700)
        installed = []
        try:
            for index, (bridge, target, before, after) in enumerate(plan):
                if bridge.read_bytes() != before or target.exists() or target.is_symlink():
                    raise RuntimeError(f'Uma implantação concorrente alterou {bridge}.')
                attributes = bridge.stat()
                (backup / f'channel_bridge-{index}.py').write_bytes(before)
                atomic(target, module, attributes)
                installed.append((bridge, target, before, after, attributes))
                atomic(bridge, after, attributes)
            restart()
            check_route()
        except Exception:
            for bridge, target, before, after, attributes in reversed(installed):
                if bridge.read_bytes() == after:
                    atomic(bridge, before, attributes)
                if bridge.read_bytes() == before and target.read_bytes() == module:
                    target.unlink()
            if installed:
                restart()
            raise
        receipt = {'status': 'deployed', 'backup': str(backup), 'module': expected_module,
                   'bridge': {str(bridge): sha256(after).hexdigest() for bridge, _, _, after in plan}}
        (backup / 'receipt.json').write_text(json.dumps(receipt) + '\n', encoding='utf-8')
        print(json.dumps(receipt))


if __name__ == '__main__':
    _, production_hash, mirror_hash, module_hash = sys.argv
    deploy((production_hash, mirror_hash), module_hash)

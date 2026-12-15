"""Install the payslip email bridge under the existing deployment locks."""

from datetime import datetime, timezone
import grp
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from deploy import ROOTS, LOCKS, atomic, check_route, healthy, restart
from deploy_receipts import GATE, digest, read

STAGE = Path(__file__).resolve().parent
CONFIG = Path('/etc/energetica-whatsapp/payslip-email-flow.json')


def check_email_route():
    request = Request('http://127.0.0.1:8765/portal/signature-evidence?operation=payslip-email-contact',
                      data=b'{}', headers={'Content-Type': 'application/json',
                                          'Origin': 'https://www.energeticabr.com'}, method='POST')
    try:
        urlopen(request, timeout=5).close()
    except HTTPError as error:
        if error.code == 401 and json.load(error).get('error') == 'Conta não autorizada':
            return
    raise RuntimeError('A nova rota de e-mail não confirmou a exigência de autenticação.')


def build_plan(manifest):
    plan = {}
    for root in ROOTS:
        target = root / 'worker/payslip_whatsapp.py'
        current = read(target)
        if current is None or digest(current) != manifest['active'][str(target)]:
            raise RuntimeError(f'A revisão ativa mudou: {target}')
        candidate = read(STAGE / target.name)
        if candidate is None or digest(candidate) != manifest['module']:
            raise RuntimeError('O módulo preparado mudou.')
        compile(candidate, str(target), 'exec')
        plan[target] = (current, candidate, target.stat(), target.stat())
    before = read(CONFIG)
    if (digest(before) if before is not None else None) != manifest['active'][str(CONFIG)]:
        raise RuntimeError('A configuração ativa de e-mail mudou.')
    config = read(STAGE / CONFIG.name)
    if config is None or digest(config) != manifest['configuration']:
        raise RuntimeError('A configuração preparada mudou.')
    attributes = SimpleNamespace(st_uid=0, st_gid=grp.getgrnam('energetica-whatsapp').gr_gid, st_mode=0o640)
    plan[CONFIG] = (before, config, CONFIG.stat() if before is not None else None, attributes)
    return plan


def deploy(plan):
    backup = Path('/var/backups/energetica-whatsapp') / datetime.now(timezone.utc).strftime(
        'payslip-email-%Y%m%dT%H%M%S%fZ')
    backup.mkdir(mode=0o700)
    names = {path: f'{index}-{path.name}' for index, path in enumerate(plan)}
    installed = []
    try:
        for path, (before, after, previous_attributes, attributes) in plan.items():
            if read(path) != before:
                raise RuntimeError(f'Atualização concorrente em {path}.')
            if before is not None:
                atomic(backup / names[path], before, previous_attributes)
            atomic(path, after, attributes)
            installed.append(path)
        restart()
        check_route()
        check_email_route()
    except Exception:
        for path in reversed(installed):
            before, after, previous_attributes, _ = plan[path]
            if read(path) == after:
                if before is None:
                    path.unlink()
                else:
                    atomic(path, before, previous_attributes)
        if installed:
            restart()
        raise
    result = {'status': 'deployed', 'backup': str(backup), 'modules': {
        str(path): digest(after) for path, (_, after, _, _) in plan.items() if path != CONFIG}}
    (backup / 'receipt.json').write_text(json.dumps(result) + '\n', encoding='utf-8')
    print(json.dumps(result))


if __name__ == '__main__':
    mode, pinned = sys.argv[1:]
    manifest_blob = read(STAGE / 'manifest.json')
    if not manifest_blob or digest(manifest_blob) != pinned:
        raise RuntimeError('O manifesto de implantação mudou.')
    if mode == '--deploy':
        command = ('set -euo pipefail; source "$1"; trap diary_release_ingress EXIT; '
                   'diary_block_ingress; diary_drain_requests; "$2" "$3" --apply "$4"')
        subprocess.run(['flock', '-n', LOCKS[0], 'flock', '-n', LOCKS[1],
                        'bash', '-c', command, 'deploy', GATE, sys.executable, __file__, pinned], check=True)
    elif mode in ('--check', '--apply'):
        healthy()
        plan = build_plan(json.loads(manifest_blob))
        if mode == '--apply':
            deploy(plan)
        else:
            print(json.dumps({'status': 'verified', 'paths': [str(path) for path in plan]}))
    else:
        raise ValueError(f'Invalid mode: {mode}')

"""Deploy the pinned attachment patch using the existing backend installer utilities."""
from datetime import datetime, timezone
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import shutil
from subprocess import run
import sys
from urllib.request import urlopen

from patch_backend import patch

ROOTS = {
    'live': Path('/opt/energetica-whatsapp'),
    'mirror': Path('/home/opc/energetica-build'),
}
RUNNER_HASH = '01d979e4e9d525d35ab522e017d3454be75514f4fc42a1274cc89e7b0a21bbe2'
BACKUPS = Path('/var/backups/energetica-whatsapp')
RELATIVE = Path('worker/payroll_row_attachments.py')


def health(runner):
    bridge = runner.wait_health()
    with urlopen('http://127.0.0.1:8080/health', timeout=8) as response:
        if response.status != 200 or response.read().strip() != b'ok':
            raise RuntimeError('Worker health check failed')
    return {'bridge': bridge['status'], 'worker': 'ok'}


def restart():
    run(['systemctl', 'restart', 'energetica-whatsapp.service',
         'energetica-channel-bridge.service'], check=True, timeout=60)


def deploy(stage, expected_manifest, expected_runner, check_only):
    from hashlib import sha256

    def sha(data):
        return sha256(data).hexdigest()

    receipt = stage / 'deploy-manifest.json'
    runner_path = stage / 'shared-deploy.py'
    if sha(receipt.read_bytes()) != expected_manifest or sha(runner_path.read_bytes()) != expected_runner:
        raise RuntimeError('Unexpected manifest or runner')
    if expected_runner != RUNNER_HASH:
        raise RuntimeError('Unrecognized backend runner')
    manifest = json.loads(receipt.read_bytes())
    if set(manifest) != set(ROOTS):
        raise RuntimeError('Unexpected deployment targets')
    spec = spec_from_file_location('shared_deploy', runner_path)
    runner = module_from_spec(spec)
    spec.loader.exec_module(runner)

    candidates = {}
    for variant, root in ROOTS.items():
        target = root / RELATIVE
        baseline = target.read_bytes()
        if target.resolve() != target or sha(baseline) != manifest[variant]['before']:
            raise RuntimeError(f'Active baseline changed: {variant}')
        candidate = patch(baseline)
        if sha(candidate) != manifest[variant]['after']:
            raise RuntimeError(f'Candidate mismatch: {variant}')
        candidates[variant] = candidate
    health_before = health(runner)
    if check_only:
        return {'status': 'checked', 'health': health_before, 'targets': manifest}

    backup = BACKUPS / ('provision-attachment-confirmation-' +
                        datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
    backup.mkdir(mode=0o700)
    shutil.copy2(receipt, backup / receipt.name)
    attributes = {}
    for variant, root in ROOTS.items():
        target = root / RELATIVE
        attributes[variant] = target.stat()
        original = backup / f'{variant}-before.py'
        shutil.copy2(target, original)
        if runner.digest(original) != manifest[variant]['before']:
            raise RuntimeError(f'Backup drift: {variant}')
        (backup / f'{variant}-after.py').write_bytes(candidates[variant])
    installed = []
    try:
        for variant, root in ROOTS.items():
            target = root / RELATIVE
            if runner.digest(target) != manifest[variant]['before']:
                raise RuntimeError(f'Concurrent baseline change: {variant}')
            runner.atomic_copy(backup / f'{variant}-after.py', target, attributes[variant])
            installed.append(variant)
        restart()
        active_health = health(runner)
        hashes = {variant: runner.digest(root / RELATIVE) for variant, root in ROOTS.items()}
        if any(hashes[variant] != manifest[variant]['after'] for variant in ROOTS):
            raise RuntimeError('Installed files changed')
    except Exception:
        errors = []
        for variant in reversed(installed):
            target = ROOTS[variant] / RELATIVE
            try:
                if runner.digest(target) != manifest[variant]['after']:
                    raise RuntimeError(f'Concurrent change preserved: {variant}')
                runner.atomic_copy(backup / f'{variant}-before.py', target, attributes[variant])
            except Exception as error:
                errors.append(str(error))
        if installed:
            try:
                restart()
                health(runner)
            except Exception as error:
                errors.append(str(error))
        (backup / 'receipt.json').write_text(json.dumps({'status': 'rollback', 'errors': errors}))
        raise
    result = {'status': 'deployed', 'health': active_health, 'after': hashes, 'backup': str(backup)}
    (backup / 'receipt.json').write_text(json.dumps(result))
    return result


if __name__ == '__main__':
    mode, manifest_hash = sys.argv[1:]
    if mode not in {'--check', '--deploy'}:
        raise SystemExit('Expected --check or --deploy')
    print(json.dumps(deploy(Path(__file__).resolve().parent, manifest_hash, RUNNER_HASH,
                            check_only=mode == '--check')))

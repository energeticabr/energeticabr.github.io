"""Verify and install the socket-reset classification on the DDA collector."""

import argparse
from datetime import datetime, timezone
import fcntl
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


PACKAGE = Path(__file__).resolve().parent
TARGET = Path('/opt/energetica-whatsapp/dda-collector/DdaBankHttp.ps1')
LOCK = Path('/var/lib/energetica-whatsapp/dda-collector/sync.lock')
BACKUPS = Path('/var/backups/energetica-dda-transport-reset')
EXPECTED = '183f44d4081ce7967f02c6d815722b3e2bd5a02456162316f9ced80deeb42659'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def make_candidate(original):
    if digest(original) != EXPECTED:
        raise RuntimeError('LIVE_SOURCE_CHANGED')
    start = original.index(b'function Get-DdaBankFailure(')
    end = original.index(b'function Invoke-DdaBankRequest(', start)
    classifier = (PACKAGE / 'Get-DdaBankFailure.ps1').read_text(encoding='utf-8').rstrip() + '\n'
    newline = '\r\n' if b'\r\n' in original else '\n'
    return original[:start] + classifier.replace('\n', newline).encode() + original[end:]


def install_atomic(data):
    original_stat = TARGET.stat()
    fd, path = tempfile.mkstemp(prefix='.DdaBankHttp.', dir=TARGET.parent)
    try:
        with os.fdopen(fd, 'wb') as candidate:
            candidate.write(data)
            candidate.flush()
            os.fchown(candidate.fileno(), original_stat.st_uid, original_stat.st_gid)
            shutil.copystat(TARGET, path)
            os.fsync(candidate.fileno())
        os.replace(path, TARGET)
    finally:
        Path(path).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()

    original = TARGET.read_bytes()
    candidate = make_candidate(original)
    with tempfile.TemporaryDirectory(prefix='dda-transport-reset-') as stage:
        staged = Path(stage) / TARGET.name
        staged.write_bytes(candidate)
        subprocess.run([
            'pwsh', '-NoLogo', '-NoProfile', '-NonInteractive', '-File',
            str(PACKAGE / 'Test-DdaBankTransportReset.ps1'), '-BankHttpPath', str(staged),
        ], check=True, timeout=60)
    print(f'candidate_sha256={digest(candidate)}', flush=True)
    if not args.apply:
        return

    with LOCK.open('r+b') as lock:
        fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB, 1)
        if TARGET.read_bytes() != original:
            raise RuntimeError('LIVE_SOURCE_CHANGED_UNDER_LOCK')
        backup_dir = BACKUPS / datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
        backup_dir.mkdir(mode=0o700, parents=True)
        backup = backup_dir / TARGET.name
        shutil.copy2(TARGET, backup)
        install_atomic(candidate)
        try:
            if TARGET.read_bytes() != candidate:
                raise RuntimeError('INSTALL_READBACK_MISMATCH')
        except (OSError, RuntimeError):
            install_atomic(original)
            raise
        print(f'installed={TARGET} backup={backup}', flush=True)


if __name__ == '__main__':
    main()

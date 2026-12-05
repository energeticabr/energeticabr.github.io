"""Install the bounded DDA session renewal for Sicoob's certificate-policy response."""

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
BACKUPS = Path('/var/backups/energetica-dda-certificate-renewal')
EXPECTED = 'e759ff061ae56949659f04f1058b0b6279a833f48e32904afce603c6c1a50a32'
ORIGINAL = """    try{$bankError=[string]$_.ErrorDetails.Message|ConvertFrom-Json -ErrorAction Stop;$sessionRejected=@($bankError.mensagens|Where-Object {[string]$_.codigo -eq '0003'}).Count -gt 0}catch{}"""
REPLACEMENT = """    $tokenFailed = $_.Exception.Data['BankTokenFailure']
    try {
     $bankError = [string]$_.ErrorDetails.Message | ConvertFrom-Json -ErrorAction Stop
     foreach ($message in $bankError.mensagens) {
      if ([string]$message.codigo -eq '0003') {
       $sessionRejected = $true
       break
      }
      # A fresh bank session recovered this exact list rejection with the same certificate.
      if ($listRead -and -not $tokenFailed -and [string]$message.mensagem -like 'Seu certificado não está compatível com as políticas de segurança.*') {
       $sessionRejected = $true
       break
      }
     }
    } catch {}"""


def make_candidate(original):
    if hashlib.sha256(original).hexdigest() != EXPECTED:
        raise RuntimeError('LIVE_SOURCE_CHANGED')
    anchor = ORIGINAL.encode()
    if original.count(anchor) != 1:
        raise RuntimeError('SESSION_RENEWAL_BLOCK_MISSING')
    newline = '\r\n' if b'\r\n' in original else '\n'
    return original.replace(anchor, REPLACEMENT.replace('\n', newline).encode(), 1)


def install_atomic(data):
    original_stat = TARGET.stat()
    fd, temp_path = tempfile.mkstemp(prefix='.DdaBankHttp.', dir=TARGET.parent)
    temp = Path(temp_path)
    try:
        with os.fdopen(fd, 'wb') as candidate:
            candidate.write(data)
            candidate.flush()
            os.fchown(candidate.fileno(), original_stat.st_uid, original_stat.st_gid)
            shutil.copystat(TARGET, temp)
            os.fsync(candidate.fileno())
        os.replace(temp, TARGET)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()

    original = TARGET.read_bytes()
    candidate = make_candidate(original)
    with tempfile.TemporaryDirectory(prefix='dda-certificate-renewal-') as stage:
        staged = Path(stage) / TARGET.name
        staged.write_bytes(candidate)
        subprocess.run([
            'pwsh', '-NoLogo', '-NoProfile', '-NonInteractive', '-File',
            str(PACKAGE / 'Test-DdaCertificateRenewal.ps1'), '-BankHttpPath', str(staged),
        ], check=True, timeout=60)
    print(f'candidate_sha256={hashlib.sha256(candidate).hexdigest()}', flush=True)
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

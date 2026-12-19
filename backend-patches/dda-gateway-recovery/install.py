"""Install bounded retries for transient Sicoob gateway responses."""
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
COLLECTOR = Path("/opt/energetica-whatsapp/dda-collector")
LOCK = Path("/var/lib/energetica-whatsapp/dda-collector/sync.lock")
BACKUPS = Path("/var/backups/energetica-dda-gateway-recovery")
EXPECTED = {
    "DdaBankHttp.ps1": "ec73d635ef11d701e8a1ea6780ed5cfd6801f03757d5701e9ae95e5bb077f800",
    "DdaMonitor.psm1": "3e91268ac384eac02823c2ded7589ff4361f55051a8a04e3153a9fcd910c57bd",
}
CHANGES = {
    "DdaBankHttp.ps1": (
        b"elseif ($http -in @(408,429,500,502,503,504))",
        b"elseif ($http -in @(408,429,500,502,503,504,520,521,522,523,524))",
    ),
    "DdaMonitor.psm1": (
        b"if($safe.Data['BankHttpStatus'] -eq 503){",
        b"if($safe.Data['BankHttpStatus'] -in @(503,520,521,522,523,524)){",
    ),
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def make_candidate(name, original):
    old, new = CHANGES[name]
    if original.count(new) == 1 and old not in original:
        return original
    if digest(original) != EXPECTED[name] or original.count(old) != 1:
        raise RuntimeError(f"Unexpected live revision: {name}")
    return original.replace(old, new)


def atomic_write(target, data, metadata):
    fd, path = tempfile.mkstemp(prefix=f".{target.name}.", dir=target.parent)
    try:
        with os.fdopen(fd, "wb") as staged:
            staged.write(data)
            staged.flush()
            os.fchown(staged.fileno(), metadata.st_uid, metadata.st_gid)
            os.fchmod(staged.fileno(), metadata.st_mode & 0o777)
            os.fsync(staged.fileno())
        os.replace(path, target)
        subprocess.run(["restorecon", str(target)], check=True)
    finally:
        Path(path).unlink(missing_ok=True)


def verify(candidates):
    with tempfile.TemporaryDirectory(prefix="dda-gateway-tests-") as temp:
        stage = Path(temp)
        for name in ("DdaPlatform.ps1", "DdaBankStatus.ps1"):
            shutil.copyfile(COLLECTOR / name, stage / name)
        for name, data in candidates.items():
            (stage / name).write_bytes(data)
        subprocess.run(
            ["pwsh", "-NoProfile", "-NonInteractive", "-File",
             str(PACKAGE / "Test-DdaGatewayRecovery.ps1"), "-CollectorPath", str(stage)],
            check=True, timeout=60,
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    originals = {name: (COLLECTOR / name).read_bytes() for name in EXPECTED}
    candidates = {name: make_candidate(name, data) for name, data in originals.items()}
    verify(candidates)
    for name, data in candidates.items():
        print(f"{name}: {digest(data)}", flush=True)
    if not args.apply or originals == candidates:
        return

    with LOCK.open("r+b") as lock:
        fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB, 1)
        if any((COLLECTOR / name).read_bytes() != data for name, data in originals.items()):
            raise RuntimeError("Live revision changed during validation")
        backup = BACKUPS / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup.mkdir(mode=0o700, parents=True)
        metadata = {}
        for name in originals:
            target = COLLECTOR / name
            metadata[name] = target.stat()
            shutil.copy2(target, backup / name)
        try:
            for name, data in candidates.items():
                atomic_write(COLLECTOR / name, data, metadata[name])
            if any((COLLECTOR / name).read_bytes() != data for name, data in candidates.items()):
                raise RuntimeError("Installed revision differs from tested revision")
        except BaseException:
            for name, data in originals.items():
                atomic_write(COLLECTOR / name, data, metadata[name])
            raise
        print(f"Installed gateway recovery. Backup: {backup}", flush=True)


if __name__ == "__main__":
    main()

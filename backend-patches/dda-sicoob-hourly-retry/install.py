"""Migrate the active DDA collector from in-process waits to hourly retries."""
import argparse
import fcntl
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone

COLLECTOR = Path("/opt/energetica-whatsapp/dda-collector")
PRIVATE = Path("/var/lib/energetica-whatsapp/dda-collector")
SERVICE = "energetica-dda-collector.service"
UNIT = Path("/etc/systemd/system") / SERVICE
DROP_IN = UNIT.with_name(SERVICE + ".d") / "hourly-503.conf"
CONFIG = b"""[Service]
Type=exec
RuntimeMaxSec=2500
RestartForceExitStatus=75
RestartSec=1h
"""
EXPECTED = {
    "Sync-DdaSharePoint.ps1": "3524bdb2df91e775e66fda66b6398f80036b8dd4caff43bf5d054c34f63a0e33",
    "DdaBankHttp.ps1": "f0762aa1f4c0bef2f30832c934fe55370e190a8bca8b0c16d9242d774bd526c2",
    "server_worker.py": "7339779b11b6e16123545bfdd04c8b5dfa83a421efa457ad1a7f0a8f93b84d5f",
}
MODULE_HASH = "3e91268ac384eac02823c2ded7589ff4361f55051a8a04e3153a9fcd910c57bd"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError(f"Unexpected source near {old[:72]!r}")
    return source.replace(old, new)


def patch_sync(source):
    start = source.index(" # Leave time for a full scan")
    end = source.index(" if($MaximumBills -gt 0)", start)
    source = source[:start] + """ $stage='bank_query'
 $config=Read-PrivateJson -Path (Join-Path $private 'sharepoint-bank-credentials.dpapi')
 if(-not $config.clientId){$config=Get-Content (Join-Path $private 'credentials.pending.json') -Raw|ConvertFrom-Json -AsHashtable}
 $now=[TimeZoneInfo]::ConvertTimeFromUtc([datetime]::UtcNow,$tz)
 $cert=Get-CompanyClientCertificate $config.cnpj
 $rows=@(Invoke-SicoobDdaQuery -Credentials $config -Certificate $cert -Today $now.Date -AllOpen)
 # Complete every status scan before reconciling; absence is never proof of payment.
 $allStatusRows=[Collections.Generic.List[object]]::new()
 foreach($row in $rows){$allStatusRows.Add($row)}
 foreach($bankState in @(2,3,4)){
  $stage='bank_status_'+$bankState
  foreach($row in @(Invoke-SicoobDdaQuery -Credentials $config -Certificate $cert -Today $now.Date -AllOpen -Situacao $bankState)){$allStatusRows.Add($row)}
 }
""" + source[end:]
    source = replace_once(source, "Report-DdaHealth Running initialization\n", "")
    source = replace_once(source, " $whatsappEnabled=Test-Path", """ $scheduledRetry=$RunOrigin -eq 'Scheduled' -and -not $GenerateOnly
 $retryPath=Join-Path $private 'bank-list-retry.dpapi'
 if($scheduledRetry){
  $pending=Read-PrivateJson -Path $retryPath
  if($pending.notBeforeUtc -and ([datetimeoffset]$pending.notBeforeUtc).UtcDateTime -gt [datetime]::UtcNow){exit 75}
 }
 Report-DdaHealth Running initialization
 $whatsappEnabled=Test-Path""")
    return replace_once(source, """ Report-DdaHealth Failed $stage ([string]$safe.reason) 1 $safe
 exit 1
""", """ $defer503=$scheduledRetry -and $safe.reason -eq 'BANK_QUERY_FAILED' -and $safe.httpStatus -eq 503 -and
     -not $_.Exception.Data['BankTokenFailure']
 if($defer503){
  $retryAt=[datetime]::UtcNow.AddHours(1)
  $retryAfter=$_.Exception.Data['BankRetryAfterUtc']
  if($retryAfter -gt $retryAt){$retryAt=$retryAfter}
  try{Write-PrivateJson -Path $retryPath -Data @{notBeforeUtc=$retryAt.ToString('o')}}catch{}
 }
 Report-DdaHealth Failed $stage ([string]$safe.reason) 1 $safe
 if($defer503){exit 75}
 exit 1
""")


def patch_http(source):
    source = replace_once(source, "[switch]$RetryNotFound){", "[switch]$RetryNotFound,[switch]$Defer503){")
    source = replace_once(source, "   if(-not $failure.retry -or $attempt -eq 4){throw}", """   if($Defer503 -and $failure.http -eq 503 -and -not $_.Exception.Data['BankTokenFailure']){throw}
   if(-not $failure.retry -or $attempt -eq 4){throw}""")
    return replace_once(source, "   return Invoke-DdaBankRequest -Wait $Wait -RetryNotFound:$listRead -Action {", """   $defer503=$listRead -and $env:DDA_DEFER_LIST_503 -eq '1'
   return Invoke-DdaBankRequest -Wait $Wait -RetryNotFound:$listRead -Defer503:$defer503 -Action {""")


def patch_worker(source):
    source = replace_once(source, "    command=['/usr/bin/pwsh'", """    env['DDA_DEFER_LIST_503']='1' if origin=='Scheduled' else '0'
    command=['/usr/bin/pwsh'""")
    source = replace_once(source, "        receipt=parse_receipt(text,process.returncode,started)", """        if origin=='Scheduled' and process.returncode==os.EX_TEMPFAIL:
            receipt={'status':'retry_scheduled','failed':1}
        else:
            receipt=parse_receipt(text,process.returncode,started)""")
    return replace_once(source, "    elif sys.argv[1:] == ['scheduled']:sys.exit(0 if collect('Scheduled')['status']=='succeeded' else 1)", """    elif sys.argv[1:] == ['scheduled']:
        status=collect('Scheduled')['status']
        sys.exit({'succeeded':0,'retry_scheduled':os.EX_TEMPFAIL}.get(status,1))""")


PATCHES = {
    "Sync-DdaSharePoint.ps1": patch_sync,
    "DdaBankHttp.ps1": patch_http,
    "server_worker.py": patch_worker,
}


def snapshot(root):
    if digest((root / "DdaMonitor.psm1").read_bytes()) != MODULE_HASH:
        raise RuntimeError("Unexpected DdaMonitor revision")
    data = {name: (root / name).read_bytes() for name in PATCHES}
    for name, value in data.items():
        if digest(value) != EXPECTED[name]:
            raise RuntimeError(f"Unexpected {name} revision")
    return data


def build(pristine):
    updates = {}
    for name, data in pristine.items():
        updated = PATCHES[name](data.decode().replace("\r\n", "\n"))
        updates[name] = (updated.replace("\n", "\r\n") if b"\r\n" in data else updated).encode()
    return updates


def verify(root, updates):
    with tempfile.TemporaryDirectory(prefix="dda-hourly-test-") as temp:
        stage = Path(temp)
        for name in ("DdaMonitor.psm1", "DdaBankStatus.ps1", "DdaPlatform.ps1", "test_server_worker.py"):
            shutil.copyfile(root / name, stage / name)
        for name, contents in updates.items():
            (stage / name).write_bytes(contents)
        shutil.copyfile(Path(__file__).with_name("test_hourly_worker.py"), stage / "test_hourly_worker.py")
        subprocess.run(["python3", "-m", "unittest", "-v", "test_server_worker", "test_hourly_worker"],
                       cwd=stage, check=True, timeout=40)
        subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File",
                        str(Path(__file__).with_name("Test-DdaHourlyRetry.ps1")), "-CollectorPath", str(stage)],
                       check=True, timeout=60)


def atomic(path, body, uid=0, gid=0, mode=0o644):
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(body)
            stream.flush()
            os.fchown(stream.fileno(), uid, gid)
            os.fchmod(stream.fileno(), mode)
            os.fsync(stream.fileno())
        os.replace(tmp, path)
        subprocess.run(["restorecon", "--", str(path)], check=True, timeout=10)
    finally:
        Path(tmp).unlink(missing_ok=True)


def systemctl(*args, **options):
    return subprocess.run(["systemctl", *args], check=True, timeout=45, **options)


def install(pristine, updates):
    with (PRIVATE / "sync.lock").open("r+b") as lock:
        fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB, 1)
        status = systemctl("show", SERVICE, "-p", "ActiveState", "--value", capture_output=True, text=True).stdout.strip()
        if status not in ("inactive", "failed") or snapshot(COLLECTOR) != pristine or DROP_IN.exists():
            raise RuntimeError("Collector or unit configuration changed during validation")
        if list(DROP_IN.parent.glob("*.conf")):
            raise RuntimeError("Collector already has a drop-in to reconcile")
        backup = Path("/var/backups/energetica-dda-hourly-503") / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup.mkdir(mode=0o700, parents=True)
        paths = {name: COLLECTOR / name for name in updates}
        metadata = {name: path.stat() for name, path in paths.items()}
        for name, path in paths.items():
            shutil.copy2(path, backup / name)
        shutil.copy2(UNIT, backup / SERVICE)

        def put(name, contents):
            info = metadata[name]
            atomic(paths[name], contents, info.st_uid, info.st_gid, info.st_mode & 0o777)

        DROP_IN.parent.mkdir(exist_ok=True)
        try:
            for name, body in updates.items():
                put(name, body)
            atomic(DROP_IN, CONFIG)
            subprocess.run(["systemd-analyze", "verify", str(UNIT)], check=True, timeout=40)
            systemctl("daemon-reload")
            expected = {"Type=exec", "RestartUSec=1h", "RestartForceExitStatus=75", "RuntimeMaxUSec=41min 40s"}
            loaded = systemctl("show", SERVICE, "-p", "Type", "-p", "RestartUSec", "-p", "RestartForceExitStatus",
                               "-p", "RuntimeMaxUSec", capture_output=True, text=True).stdout.splitlines()
            if not expected.issubset(loaded) or any(paths[name].read_bytes() != body for name, body in updates.items()):
                raise RuntimeError(f"Live verification failed: {loaded}")
        except BaseException:
            DROP_IN.unlink(missing_ok=True)
            for name, body in pristine.items():
                if paths[name].read_bytes() != body:
                    put(name, body)
            systemctl("daemon-reload")
            raise
        print(f"Installed {SERVICE}, backup {backup}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collector", default=COLLECTOR, type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.apply and args.collector.resolve() != COLLECTOR:
        parser.error("--apply requires the production collector")
    pristine = snapshot(args.collector)
    updates = build(pristine)
    verify(args.collector, updates)
    for name, body in updates.items():
        print(f"{digest(body)}  {name}")
    if args.apply:
        install(pristine, updates)


if __name__ == "__main__":
    main()

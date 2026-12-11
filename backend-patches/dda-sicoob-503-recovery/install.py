"""Build, test and install recovery for scheduled DDA list failures."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone

COLLECTOR = Path("/opt/energetica-whatsapp/dda-collector")
SYNC_LOCK = Path("/var/lib/energetica-whatsapp/dda-collector/sync.lock")
EXPECTED = {
    "DdaMonitor.psm1": "3cef775a4f497ad7780a7f3cf373db7c46ec863854f0cc09779a941bac3bf6b7",
    "Sync-DdaSharePoint.ps1": "93b2ab6b95ab1c61451d93c1d0347b2ead2bb43cc6d30183d64643c1312f2e9a",
}
MONITOR_ANCHOR = "        throw $safe\n"
MONITOR_REPLACEMENT = """        # The collector may defer an exhausted list 503. Preserve the source
        # of the failure and the bank's wait instruction without exposing the response.
        if($_.Exception.Data['BankTokenFailure']){$safe.Data['BankTokenFailure']=$true}
        if($safe.Data['BankHttpStatus'] -eq 503){
            $retryAfter=$_.Exception.Response.Headers.RetryAfter
            if($retryAfter.Delta){$safe.Data['BankRetryAfterUtc']=[datetime]::UtcNow.Add($retryAfter.Delta)}
            elseif($retryAfter.Date){$safe.Data['BankRetryAfterUtc']=$retryAfter.Date.UtcDateTime}
        }
        throw $safe
"""
SCAN_START = """ $config=Read-PrivateJson -Path (Join-Path $private 'sharepoint-bank-credentials.dpapi')
"""
SCAN_END = " if($MaximumBills -gt 0)"
SCAN = """ $tz=[TimeZoneInfo]::FindSystemTimeZoneById('E. South America Standard Time')
 # Leave time for a full scan and reconciliation within the worker's 40-minute limit.
 $retryDeadline=$healthStarted.AddMinutes(20)
 for($retry=0;;$retry++){
  try{
   $stage='bank_query'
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
   break
  }catch{
   $failure=$_.Exception.Data
   if($GenerateOnly -or $RunOrigin -ne 'Scheduled' -or $retry -ge 2 -or
      $_.Exception.Message -ne 'BANK_QUERY_FAILED' -or $failure['BankHttpStatus'] -ne 503 -or
      $failure['BankTokenFailure']){throw}

   $retryAt=[datetime]::UtcNow.AddMinutes(5*($retry+1))
   if($failure['BankRetryAfterUtc'] -gt $retryAt){$retryAt=$failure['BankRetryAfterUtc']}
   if($retryAt -ge $retryDeadline){throw}

   # Another collector may run during the wait. Discard the incomplete scan,
   # reacquire the shared lock and start again using the current configuration.
   if($cert){$cert.Dispose();$cert=$null}
   $mutex.ReleaseMutex()
   Start-Sleep -Seconds ([int][math]::Ceiling(($retryAt-[datetime]::UtcNow).TotalSeconds))
   $remaining=[math]::Floor(($retryDeadline-[datetime]::UtcNow).TotalSeconds)
   if($remaining -le 0){throw}
   $lockWait=[int][math]::Min($WaitForLockSeconds,$remaining)
   try{$locked=$mutex.WaitOne([TimeSpan]::FromSeconds($lockWait))}catch [Threading.AbandonedMutexException]{$locked=$true}
   if(-not $locked){throw}
  }
 }
"""
FINALLY = "}finally{if($detailSession)"
NEW_FINALLY = "}finally{if($cert){$cert.Dispose()};if($detailSession)"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def source(collector):
    originals = {name: (collector / name).read_bytes() for name in EXPECTED}
    for name, raw in originals.items():
        if digest(raw) != EXPECTED[name]:
            raise RuntimeError(f"Unexpected source revision for {name}")
    return originals


def replace_once(value, old, new):
    if value.count(old) != 1:
        raise RuntimeError("Collector anchor was changed")
    return value.replace(old, new)


def candidates(originals):
    def patch_scan(value):
        start = value.index(SCAN_START)
        end = value.index(SCAN_END, start)
        return replace_once(value[:start] + SCAN + value[end:], FINALLY, NEW_FINALLY)

    patches = {
        "DdaMonitor.psm1": lambda value: replace_once(value, MONITOR_ANCHOR, MONITOR_REPLACEMENT),
        "Sync-DdaSharePoint.ps1": patch_scan,
    }
    result = {}
    for name, raw in originals.items():
        updated = patches[name](raw.decode().replace("\r\n", "\n"))
        if b"\r\n" in raw:
            updated = updated.replace("\n", "\r\n")
        result[name] = updated.encode()
    return result


def atomic_install(path, data, original_stat):
    fd, staging = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fchown(stream.fileno(), original_stat.st_uid, original_stat.st_gid)
            os.fchmod(stream.fileno(), original_stat.st_mode & 0o777)
            os.fsync(stream.fileno())
        os.replace(staging, path)
        subprocess.run(["restorecon", "--", str(path)], check=True, timeout=10)
    finally:
        Path(staging).unlink(missing_ok=True)


def install(originals, updates):
    import fcntl

    with SYNC_LOCK.open("r+b") as lock:
        fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB, 1)
        if source(COLLECTOR) != originals:
            raise RuntimeError("Collector changed during validation")
        backup = Path("/var/backups/energetica-dda-sicoob-503") / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup.mkdir(mode=0o700, parents=True)
        stats = {}
        for name in updates:
            path = COLLECTOR / name
            stats[name] = path.stat()
            shutil.copy2(path, backup / name)

        try:
            for name, data in updates.items():
                atomic_install(COLLECTOR / name, data, stats[name])
            if any((COLLECTOR / name).read_bytes() != data for name, data in updates.items()):
                raise RuntimeError("Installed revision failed verification")
        except BaseException:
            for name, raw in originals.items():
                path = COLLECTOR / name
                if path.read_bytes() != raw:
                    atomic_install(path, raw, stats[name])
            raise
    print(f"Installed on {COLLECTOR}; backup {backup}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collector", default=COLLECTOR, type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.apply and args.collector.resolve() != COLLECTOR:
        parser.error("--apply uses the production collector only")

    originals = source(args.collector)
    updates = candidates(originals)
    with tempfile.TemporaryDirectory(prefix="dda-recovery-test-") as directory:
        stage = Path(directory)
        for name, data in updates.items():
            (stage / name).write_bytes(data)
        for name in ("DdaBankHttp.ps1", "DdaBankStatus.ps1", "DdaPlatform.ps1"):
            shutil.copyfile(args.collector / name, stage / name)
        for test in ("Test-DdaScheduledRecovery.ps1", "Test-DdaListFailure.ps1"):
            subprocess.run(
                ["pwsh", "-NoProfile", "-NonInteractive", "-File", str(Path(__file__).with_name(test).resolve()),
                 "-CollectorPath", str(stage)],
                check=True, timeout=45,
            )
    for name, data in updates.items():
        print(f"{digest(data)}  {name}", flush=True)
    if args.apply:
        install(originals, updates)


if __name__ == "__main__":
    main()

"""Install the scheduled DDA cooldown and recovery notification on Locaweb."""
import argparse
from datetime import datetime, timezone
import fcntl
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("hourly", HERE.parent / "dda-sicoob-hourly-retry" / "install.py")
hourly = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hourly)
COLLECTOR, PRIVATE, SERVICE, UNIT = hourly.COLLECTOR, hourly.PRIVATE, hourly.SERVICE, hourly.UNIT
RETRY_TIMER = "energetica-dda-collection-retry.timer"
RETRY_SERVICE = "energetica-dda-collection-retry.service"
STATE = PRIVATE / "collection-retry.json"
OLD_DROP_IN = hourly.DROP_IN
DROP_IN = OLD_DROP_IN.with_name("collection-retry.conf")
CONFIG = b"[Service]\nType=exec\nRuntimeMaxSec=2500\nSuccessExitStatus=75\nRestart=on-failure\nRestartSec=3h\n"
EXPECTED = {
    "Sync-DdaSharePoint.ps1": "dc79ecdce46cade0d5fab8200f1b40d2bc1a563ac36857f113f60e0da73db1a1",
    "server_worker.py": "5d9be724e8241df2cffec28e00e20ed34f813019192067ae58badfc0acf880bb",
    "DdaBankHttp.ps1": "ec73d635ef11d701e8a1ea6780ed5cfd6801f03757d5701e9ae95e5bb077f800",
    "DdaMonitor.psm1": "3e91268ac384eac02823c2ded7589ff4361f55051a8a04e3153a9fcd910c57bd",
    "DdaFailureAlert.psm1": "b681d5028d9e522ef972ff579dd49e4e6a011a128cc6906c7b45f7a6768912b1",
}
EXPECTED_UNIT = "445a77896b541701d79518bebc20aa911213b6eec8d4beece35845469a2725ba"
EXPECTED_TIMER = "cbf11b12aecd70f93876b6d0b6f94f713063c1c1eabf7b25c0882c64cb37506d"
replace = hourly.replace_once


def snapshot(root):
    data = {name: (root / name).read_bytes() for name in EXPECTED}
    for name, body in data.items():
        if hourly.digest(body) != EXPECTED[name]:
            raise RuntimeError(f"Unexpected revision of {name}")
    return data


def patch_sync(source):
    source = replace(source, "$firstFailureStage=''\n", """$firstFailureStage=''
. (Join-Path $PSScriptRoot 'DdaScheduledRecovery.ps1')
""")
    source = replace(source, "[hashtable]$Diagnostics=@{}){",
                     "[hashtable]$Diagnostics=@{},[string]$EventId=$healthRunId,[datetime]$EventStartedUtc=$healthStarted,[switch]$MustQueue){")
    source = replace(source, "-RunId $healthRunId -Status", "-RunId $EventId -Status")
    source = replace(source, "-StartedUtc $healthStarted", "-StartedUtc $EventStartedUtc")
    source = replace(source, "}catch{} # Cloud watchdog", "}catch{if($MustQueue){throw}} # Cloud watchdog")
    source = replace(source, "$private=$env:DDA_PRIVATE_ROOT\n", """function Complete-DdaScheduledDay([datetime]$FinishedUtc, [datetime]$NextRetryUtc=[datetime]::MinValue){
 if(-not (Test-DdaLastScheduledAttempt $FinishedUtc $NextRetryUtc)){return}
 $day=[TimeZoneInfo]::ConvertTimeBySystemTimeZoneId($FinishedUtc,'America/Sao_Paulo').ToString('yyyy-MM-dd')
 $hash=[Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes('DDA_DAY_FINISHED:'+$day))
 $id=[Convert]::ToHexString($hash).ToLowerInvariant().Substring(0,32)
 Report-DdaHealth Succeeded completed DDA_DAY_FINISHED -EventId $id -EventStartedUtc $FinishedUtc
}
$private=$env:DDA_PRIVATE_ROOT
""")
    source = replace(source, """try{
 Import-Module (Join-Path $PSScriptRoot 'DdaMonitor.psm1') -Force
""", """$scheduledRetry=$RunOrigin -eq 'Scheduled' -and -not $GenerateOnly
$retryPath=Join-Path $private 'collection-retry.json'
$pending=@{}
try{
 if($scheduledRetry){
  $pending=Read-DdaScheduledRetry $retryPath
  if($pending.notBeforeUtc -and ([datetimeoffset]$pending.notBeforeUtc).UtcDateTime -gt [datetime]::UtcNow){exit 76}
 }
 Import-Module (Join-Path $PSScriptRoot 'DdaMonitor.psm1') -Force
""")
    source = replace(source, """ $scheduledRetry=$RunOrigin -eq 'Scheduled' -and -not $GenerateOnly
 $retryPath=Join-Path $private 'bank-list-retry.dpapi'
 if($scheduledRetry){
  $pending=Read-PrivateJson -Path $retryPath
  if($pending.notBeforeUtc -and ([datetimeoffset]$pending.notBeforeUtc).UtcDateTime -gt [datetime]::UtcNow){exit 75}
 }
""", "")
    source = replace(source, """ if($failed){Report-DdaHealth Partial $firstFailureStage PARTIAL_SYNC $failed}else{Report-DdaHealth Succeeded completed}
 if($failed){exit 1}
""", """ if($failed){
  $failedAt=([datetimeoffset]$status.completedUtc).UtcDateTime
  if($scheduledRetry){Save-DdaScheduledRetry $retryPath $pending $failedAt ([datetime]::MinValue)}
  Report-DdaHealth Partial $firstFailureStage PARTIAL_SYNC $failed
  if($scheduledRetry){
   Complete-DdaScheduledDay $failedAt $failedAt.AddHours(3)
   exit 75
  }
  exit 1
 }
 Report-DdaHealth Succeeded completed
 if($scheduledRetry -and $pending.incidentId){
  try{
   Report-DdaHealth Succeeded completed RECOVERED_AFTER_FAILURE -EventId $pending.incidentId -EventStartedUtc ([datetimeoffset]$pending.firstFailedUtc).UtcDateTime -MustQueue
   [IO.File]::Delete($retryPath)
  }catch{Write-Warning 'DDA recovery notification could not be queued'}
 }
 if($scheduledRetry){Complete-DdaScheduledDay ([datetimeoffset]$status.completedUtc).UtcDateTime}
 exit 0
""")
    start = source.index(" $defer503=$scheduledRetry")
    end = source.index(" exit 1\n", start)
    return source[:start] + """ $failedAt=([datetimeoffset]$safe.completedUtc).UtcDateTime
 $retryAfter=$_.Exception.Data['BankRetryAfterUtc'] ?? [datetime]::MinValue
 if($scheduledRetry){Save-DdaScheduledRetry $retryPath $pending $failedAt $retryAfter}
 Report-DdaHealth Failed $stage ([string]$safe.reason) 1 $safe
 if($scheduledRetry){
  $notBefore=([datetimeoffset](Read-DdaScheduledRetry $retryPath).notBeforeUtc).UtcDateTime
  Complete-DdaScheduledDay $failedAt $notBefore
  exit 75
 }
""" + source[end:]


def patch_worker(source):
    source = replace(source, "\ndef parse_receipt", """
def retry_due(root, now):
    try:
        state = json.loads((root / 'collection-retry.json').read_text(encoding='utf-8'))
    except FileNotFoundError:
        return False
    import re
    stamp = re.sub(r'(\.\d{6})\d+(?=Z|[+-])', r'\1', state['notBeforeUtc'])
    deadline = datetime.fromisoformat(stamp.replace('Z', '+00:00'))
    return deadline <= now


def parse_receipt""")
    source = replace(source, "        else:\n            receipt=parse_receipt",
                     "        elif origin=='Scheduled' and process.returncode==76:\n"
                     "            receipt={'status':'deferred','failed':0}\n"
                     "        else:\n            receipt=parse_receipt")
    return replace(source, "        sys.exit({'succeeded':0,'retry_scheduled':os.EX_TEMPFAIL}.get(status,1))",
                   "        sys.exit({'succeeded':0,'deferred':0,'retry_scheduled':os.EX_TEMPFAIL}.get(status,1))\n"
                   "    elif sys.argv[1:] == ['retry-due']:\n"
                   "        sys.exit(0 if retry_due(ROOT, datetime.now(timezone.utc)) else 1)")


def build(pristine):
    updates = {}
    for name, patch in [("Sync-DdaSharePoint.ps1", patch_sync), ("server_worker.py", patch_worker)]:
        source = pristine[name].decode()
        patched = patch(source.replace("\r\n", "\n"))
        updates[name] = (patched.replace("\n", "\r\n") if "\r\n" in source else patched).encode()
    updates["DdaScheduledRecovery.ps1"] = (HERE / "DdaScheduledRecovery.ps1").read_bytes()
    return updates


def verify(root, updates):
    with tempfile.TemporaryDirectory(prefix="dda-three-hour-tests-") as temp:
        stage = Path(temp)
        for name in ("DdaMonitor.psm1", "DdaBankHttp.ps1", "DdaBankStatus.ps1", "DdaPlatform.ps1", "test_server_worker.py"):
            shutil.copyfile(root / name, stage / name)
        for name, body in updates.items():
            (stage / name).write_bytes(body)
        for test in (HERE / "test_retry_deadline.py", HERE.parent / "dda-sicoob-hourly-retry" / "test_hourly_worker.py"):
            shutil.copyfile(test, stage / test.name)
        subprocess.run(["python3", "-m", "unittest", "-v", "test_server_worker", "test_hourly_worker", "test_retry_deadline"],
                       cwd=stage, check=True, timeout=45)
        subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File",
                        str(HERE / "Test-DdaThreeHourRecovery.ps1"), "-CollectorPath", str(stage)],
                       check=True, timeout=70)


def current_failure():
    command = """
$ErrorActionPreference='Stop'
Import-Module ./DdaMonitor.psm1 -DisableNameChecking
$v=Read-PrivateJson (Join-Path $env:DDA_PRIVATE_ROOT 'sharepoint-status.dpapi')
if($v.status -notin @('failed','partial')){throw 'CURRENT_DDA_FAILURE_NOT_FOUND'}
([datetimeoffset]$v.completedUtc).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.ffffffZ')
"""
    args = ["runuser", "-u", "energetica-whatsapp", "--", "env", f"DDA_PRIVATE_ROOT={PRIVATE}",
            "pwsh", "-NoProfile", "-NonInteractive", "-Command", command]
    result = subprocess.run(args, cwd=COLLECTOR, capture_output=True, text=True, check=True, timeout=15)
    return datetime.fromisoformat(result.stdout.strip().replace("Z", "+00:00"))


def seed_current_failure(failure, metadata):
    from datetime import timedelta
    from uuid import uuid4

    if STATE.exists():
        raise RuntimeError("Retry state already exists")
    body = json.dumps({"incidentId": uuid4().hex, "failedUtc": failure.isoformat(), "firstFailedUtc": failure.isoformat(),
                       "notBeforeUtc": (failure + timedelta(hours=3)).isoformat()}).encode()
    hourly.atomic(STATE, body, metadata.st_uid, metadata.st_gid, 0o600)


def check_units():
    if (OLD_DROP_IN.read_bytes() != hourly.CONFIG or hourly.digest(UNIT.read_bytes()) != EXPECTED_UNIT
            or hourly.digest(UNIT.with_suffix(".timer").read_bytes()) != EXPECTED_TIMER
            or set(DROP_IN.parent.glob("*.conf")) != {OLD_DROP_IN}
            or any((UNIT.parent / name).exists() for name in (RETRY_SERVICE, RETRY_TIMER))):
        raise RuntimeError("Collector units changed since validation")


def install(pristine, updates, expected_failure):
    with (PRIVATE / "sync.lock").open("r+b") as lock:
        fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB, 1)
        active = hourly.systemctl("show", SERVICE, "-p", "ActiveState", "--value",
                                  capture_output=True, text=True).stdout.strip()
        check_units()
        if active not in ("inactive", "failed") or snapshot(COLLECTOR) != pristine:
            raise RuntimeError("Collector was started or changed during validation")
        failure = current_failure() if expected_failure else None
        if expected_failure and failure != expected_failure:
            raise RuntimeError(f"Latest collector failure changed to {failure.isoformat()}")
        if STATE.exists():
            raise RuntimeError("Retry state already exists")

        backup = Path("/var/backups/energetica-dda-three-hour") / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup.mkdir(mode=0o700, parents=True)
        metadata = {}
        for name in updates.keys() & pristine.keys():
            path = COLLECTOR / name
            metadata[name] = path.stat()
            shutil.copy2(path, backup / name)
        shutil.copy2(OLD_DROP_IN, backup / OLD_DROP_IN.name)
        units = {UNIT.parent / name: (HERE / name).read_bytes() for name in (RETRY_SERVICE, RETRY_TIMER)}

        def put(name, body):
            info = metadata.get(name, metadata["Sync-DdaSharePoint.ps1"])
            hourly.atomic(COLLECTOR / name, body, info.st_uid, info.st_gid, info.st_mode & 0o777)

        try:
            if (COLLECTOR / "DdaScheduledRecovery.ps1").exists():
                raise RuntimeError("Unexpected recovery helper already installed")
            for name, body in units.items():
                hourly.atomic(name, body)
            for name in ("DdaScheduledRecovery.ps1", "Sync-DdaSharePoint.ps1", "server_worker.py"):
                put(name, updates[name])
            if failure:
                seed_current_failure(failure, (PRIVATE / "sync.lock").stat())
            hourly.atomic(DROP_IN, CONFIG)
            OLD_DROP_IN.unlink()
            subprocess.run(["systemd-analyze", "verify", str(UNIT), *map(str, units)], check=True, timeout=40)
            hourly.systemctl("daemon-reload")
            hourly.systemctl("enable", "--now", RETRY_TIMER)
            properties = ("SuccessExitStatus", "RestartUSec", "RestartForceExitStatus")
            result = hourly.systemctl("show", SERVICE, *[f"-p{x}" for x in properties],
                                      capture_output=True, text=True).stdout.splitlines()
            if not {"SuccessExitStatus=75", "RestartUSec=3h", "RestartForceExitStatus="}.issubset(result):
                raise RuntimeError(f"Unexpected loaded settings {result}")
            hourly.systemctl("is-active", RETRY_TIMER)
            if any(path.read_bytes() != body for path, body in units.items()):
                raise RuntimeError("Retry units changed during installation")
            if any((COLLECTOR / name).read_bytes() != body for name, body in updates.items()):
                raise RuntimeError("Collector files changed during installation")
        except BaseException:
            subprocess.run(["systemctl", "disable", "--now", RETRY_TIMER], check=False, timeout=45)
            for path in units:
                path.unlink(missing_ok=True)
            DROP_IN.unlink(missing_ok=True)
            if not OLD_DROP_IN.exists():
                hourly.atomic(OLD_DROP_IN, hourly.CONFIG)
            for name in metadata:
                if (COLLECTOR / name).read_bytes() != pristine[name]:
                    put(name, pristine[name])
            if (COLLECTOR / "DdaScheduledRecovery.ps1").is_file() and (COLLECTOR / "DdaScheduledRecovery.ps1").read_bytes() == updates["DdaScheduledRecovery.ps1"]:
                (COLLECTOR / "DdaScheduledRecovery.ps1").unlink()
            STATE.unlink(missing_ok=True)
            hourly.systemctl("daemon-reload")
            raise
        print(f"Installed {SERVICE}. Backup: {backup}")
        if STATE.exists():
            print(STATE.read_text())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collector", default=COLLECTOR, type=Path)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--seed-failure", type=datetime.fromisoformat)
    args = parser.parse_args()
    if args.apply and args.collector.resolve() != COLLECTOR:
        parser.error("--apply requires the production collector")
    pristine = snapshot(args.collector)
    updates = build(pristine)
    verify(args.collector, updates)
    for name, body in updates.items():
        print(f"{hourly.digest(body)}  {name}")
    if args.apply:
        install(pristine, updates, args.seed_failure)


if __name__ == "__main__":
    main()

"""Stage or install national NFS-e key support over the running fiscal revision."""

import argparse
import fcntl
import hashlib
import json
import shutil
import stat
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from install_nfe_gap_alert import atomic

ROOT = Path("/opt/energetica-whatsapp")
DATA = Path("/var/lib/energetica-whatsapp/fiscal-local")
COLLECTOR = "fiscal-collector"
KEY = r"[0-9]{9}[A-Z0-9]{14}[0-9]{22}[A-Z0-9]{4}[0-9]"
MONITOR = f"{COLLECTOR}/fiscal_monitor.py"
ALERT = f"{COLLECTOR}/fiscal_parse_alert.py"
HOOK = """
    try:
        from fiscal_parse_alert import update as update_parse_alert
        parse_alerts = update_parse_alert(monitor, base / 'SefazAuxLive' / company, now)
        print(json.dumps({'fiscalParseIncidents': parse_alerts}))
    except (RequestException, ValueError, OSError, KeyError, TypeError):
        failed.append('FISCAL-PARSE-ALERT')
"""
ANCHOR = "    failed = publish_observations(monitor, observations, observation, now)\n"
DOCUMENT = (
    "KEY_PATTERN = rf'(?:{KEY44}|[0-9]{{50}})'",
    f"NFSE_KEY_PATTERN = r'{KEY}'\nKEY_PATTERN = rf'(?:{{KEY44}}|{{NFSE_KEY_PATTERN}})'",
    1,
)
PATCHES = {
    f"{COLLECTOR}/src/Nfse.psm1": (
        (r"^NFS\d{50}$", rf"^NFS{KEY}\z", 1),
        (r"^EVT\d{59}$", rf"^EVT{KEY}[0-9]{{9}}\z", 1),
        (r"^\d{50}$", rf"^{KEY}\z", 1),
    ),
    f"{COLLECTOR}/src/Danfe.psm1": (
        (r"^\d{50}$", rf"^{KEY}\z", 1),
        (r"^/danfse/\d{50}$", rf"^/danfse/{KEY}\z", 1),
    ),
    f"{COLLECTOR}/src/SefazWhatsApp.psm1": ((r"|\d{50})$", rf"|{KEY})\z", 2),),
    f"{COLLECTOR}/src/fiscal_document.py": (DOCUMENT,),
    "integrations/notas-fiscais-sefaz/fiscal_document.py": (DOCUMENT,),
    MONITOR: ((ANCHOR, ANCHOR + HOOK, 1),),
}


def digest(content):
    return hashlib.sha256(content).hexdigest()


def read(path):
    return path.read_bytes() if path.is_file() else None


def stage(folder, alert_module):
    manifest = {}
    for name, replacements in PATCHES.items():
        source = ROOT / name
        original = source.read_bytes()
        candidate = original.decode()
        for old, new, expected in replacements:
            if candidate.count(old) != expected:
                raise ValueError(f"Unexpected baseline in {name}: {old}")
            candidate = candidate.replace(old, new)
        destination = folder / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(candidate, encoding="utf-8")
        manifest[name] = {"before": digest(original), "after": digest(destination.read_bytes())}

    alert = (folder / ALERT)
    alert.write_bytes(alert_module.read_bytes())
    original_alert = read(ROOT / ALERT)
    manifest[ALERT] = {"before": None if original_alert is None else digest(original_alert),
                       "after": digest(alert.read_bytes())}
    for name in manifest:
        if name.endswith(".py"):
            compile((folder / name).read_bytes(), name, "exec")
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2))
    print(json.dumps(manifest, indent=2))


def install(folder):
    manifest = json.loads((folder / "manifest.json").read_text())
    if set(manifest) != set(PATCHES) | {ALERT}:
        raise ValueError("Unexpected fiscal deployment manifest")
    with (DATA / "supervisor.lock").open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        originals = {}
        for name, hashes in manifest.items():
            target = ROOT / name
            before = read(target)
            if (None if before is None else digest(before)) != hashes["before"]:
                raise ValueError(f"Active revision changed: {name}")
            if digest((folder / name).read_bytes()) != hashes["after"]:
                raise ValueError(f"Candidate revision changed: {name}")
            originals[name] = (before, stat.S_IMODE(target.stat().st_mode) if before is not None else 0o644)

        backup = Path(tempfile.mkdtemp(prefix=datetime.now(timezone.utc).strftime(
            "nfse-keys-%Y%m%dT%H%M%SZ-"), dir=ROOT / "backups"))
        for name, (before, mode) in originals.items():
            if before is not None:
                old = backup / name
                old.parent.mkdir(parents=True, exist_ok=True)
                old.write_bytes(before)
                old.chmod(mode)
        shutil.copy2(folder / "manifest.json", backup / "manifest.json")

        changed = []
        try:
            # Make the alert importable before the independent monitor reads its hook.
            for name in [ALERT, *PATCHES]:
                changed.append(name)
                target = ROOT / name
                atomic(target, (folder / name).read_bytes(), originals[name][1])
            for name, hashes in manifest.items():
                if digest((ROOT / name).read_bytes()) != hashes["after"]:
                    raise ValueError(f"Installed revision mismatch: {name}")
        except BaseException:
            for name in reversed(changed):
                before, mode = originals[name]
                if before is None:
                    (ROOT / name).unlink(missing_ok=True)
                else:
                    atomic(ROOT / name, before, mode)
            raise
        print(json.dumps({"installed": True, "backup": str(backup), "sha256": {
            k: v["after"] for k, v in manifest.items()
        }}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("stage", "install"))
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    if args.action == "stage":
        stage(args.folder, Path(__file__).with_name("fiscal_parse_alert.py"))
    else:
        install(args.folder)

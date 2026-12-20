"""Update the existing Codex module on the active bridge and its build mirror."""

from contextlib import ExitStack
from datetime import datetime, timezone
from hashlib import sha256
import fcntl
import json
import os
from pathlib import Path
import stat
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from deploy import ROOTS, LOCKS, atomic, healthy, restart


def verify_report_route():
    request = Request("http://127.0.0.1:8765/portal/chat",
                      data=b'{"action":"codex_report_error"}',
                      headers={"Content-Type": "application/json", "Origin": "https://www.energeticabr.com"})
    try:
        urlopen(request, timeout=5).close()
    except HTTPError as error:
        if error.code in (401, 403):
            return
    raise RuntimeError("A rota de correções não rejeitou uma solicitação anônima.")


def deploy(expected, expected_new):
    with ExitStack() as stack:
        for lock in (*LOCKS, "/run/lock/energetica-channel-bridge-deploy.lock"):
            fd = os.open(lock, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o644)
            handle = stack.enter_context(os.fdopen(fd, "r+"))
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise RuntimeError("Trava de implantação inválida.")
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        healthy()
        new = Path(__file__).with_name("codex_agents.py").read_bytes()
        if sha256(new).hexdigest() != expected_new:
            raise RuntimeError("A revisão preparada mudou.")
        compile(new, "codex_agents.py", "exec")
        plan = []
        for root, digest in zip(ROOTS, expected):
            target = root / "worker/codex_agents.py"
            bridge = root / "channel_bridge.py"
            before = target.read_bytes()
            if (sha256(before).hexdigest() != digest or target.is_symlink()
                    or b'if action.startswith("codex_"):' not in bridge.read_bytes()):
                raise RuntimeError(f"Revisão concorrente detectada em {root}.")
            plan.append((target, before, target.stat()))
        backup = Path("/var/backups/energetica-whatsapp") / datetime.now(timezone.utc).strftime("codex-error-reports-%Y%m%dT%H%M%S%fZ")
        backup.mkdir(mode=0o700)
        for index, (_, before, _) in enumerate(plan):
            (backup / f"{index}-codex_agents.py").write_bytes(before)
        installed = []
        try:
            for target, before, attributes in plan:
                if target.read_bytes() != before:
                    raise RuntimeError(f"Revisão concorrente detectada em {target}.")
                atomic(target, new, attributes)
                installed.append((target, before, attributes))
            restart()
            verify_report_route()
        except Exception:
            for target, before, attributes in reversed(installed):
                if target.read_bytes() == new:
                    atomic(target, before, attributes)
            if installed:
                restart()
            raise
        print(json.dumps({"status": "deployed", "backup": str(backup), "sha256": expected_new}))


if __name__ == "__main__":
    _, production, mirror, prepared = sys.argv
    deploy((production, mirror), prepared)

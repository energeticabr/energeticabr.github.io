"""Upgrade the deployed Codex bridge, preserving concurrent server changes."""

from contextlib import ExitStack
from datetime import datetime, timezone
from hashlib import sha256
import fcntl
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from deploy import ROOTS, LOCKS, atomic, healthy, restart

OLD_ACTION = b'                if action in {"codex_list", "codex_start", "codex_status", "codex_send", "codex_cancel"}:\n'
NEW_ACTION = b'                if action.startswith("codex_"):\n'
ANCHOR = b'        if path == "/portal/signature-evidence":\n'
ROUTES = (
    b'        if path == "/portal/chat" and self.headers.get("X-Codex-Worker") == "1":\n'
    b'            from codex_agents import api as codex_api\n'
    b'            from codex_local import process_worker\n'
    b'            return process_worker(self, codex_api)\n'
    b'        if path == "/portal/chat" and self.headers.get("X-Codex-Upload") == "1":\n'
    b'            from codex_agents import process_upload\n'
    b'            return process_upload(self, portal_origin_allowed)\n'
)
OLD_CORS = b'Authorization, Content-Type, X-Portal-File-Name, X-Portal-Message-Id, X-Portal-App'
NEW_CORS = OLD_CORS + b', X-Codex-Upload'


def patch(before):
    for anchor in (OLD_ACTION, ANCHOR, OLD_CORS):
        if before.count(anchor) != 1:
            raise RuntimeError("A integração ativa sofreu alterações.")
    return before.replace(OLD_ACTION, NEW_ACTION).replace(ANCHOR, ROUTES + ANCHOR).replace(OLD_CORS, NEW_CORS)


def verify():
    url = "http://127.0.0.1:8765/portal/chat"
    for headers in (
        {"X-Codex-Worker": "1"},
        {"X-Codex-Upload": "1", "Origin": "https://www.energeticabr.com"},
    ):
        try:
            urlopen(Request(url, data=b"{}", headers=headers), timeout=4).close()
        except HTTPError as error:
            if error.code in (401, 403):
                continue
        raise RuntimeError("A rota Codex aceitou uma solicitação anônima.")


def upgrade(expected_bridges, old_module, expected_assets):
    with ExitStack() as stack:
        for filename in LOCKS:
            fd = os.open(filename, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o644)
            handle = stack.enter_context(os.fdopen(fd, "r+"))
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise RuntimeError("Trava inválida.")
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        healthy()
        assets = {}
        for name, expected in expected_assets.items():
            data = Path(__file__).with_name(name).read_bytes()
            if sha256(data).hexdigest() != expected:
                raise RuntimeError("Arquivo preparado mudou.")
            compile(data, name, "exec")
            assets[name] = data
        backup = Path("/var/backups/energetica-whatsapp") / datetime.now(timezone.utc).strftime("codex-workspace-%Y%m%dT%H%M%S%fZ")
        backup.mkdir(mode=0o700)
        plan = []
        for index, (root, expected) in enumerate(zip(ROOTS, expected_bridges)):
            bridge = root / "channel_bridge.py"
            agent = root / "worker/codex_agents.py"
            local = root / "worker/codex_local.py"
            before = bridge.read_bytes()
            agent_before = agent.read_bytes()
            if sha256(before).hexdigest() != expected or sha256(agent_before).hexdigest() != old_module or local.exists() or local.is_symlink():
                raise RuntimeError(f"Revisão concorrente detectada em {root}.")
            after = patch(before)
            compile(after, str(bridge), "exec")
            for path, old, new in ((bridge, before, after), (agent, agent_before, assets["codex_agents.py"]),
                                   (local, None, assets["codex_local.py"])):
                if old is not None:
                    (backup / f"{index}-{path.name}").write_bytes(old)
                plan.append((path, old, new, path.stat() if old is not None else bridge.stat()))
        installed = []
        try:
            for path, old, new, attributes in plan:
                if (old is None and (path.exists() or path.is_symlink())) or (old is not None and path.read_bytes() != old):
                    raise RuntimeError(f"Revisão concorrente em {path}.")
                atomic(path, new, attributes)
                installed.append((path, old, new, attributes))
            restart()
            verify()
        except Exception:
            for path, old, new, attributes in reversed(installed):
                if path.read_bytes() == new:
                    if old is None:
                        path.unlink()
                    else:
                        atomic(path, old, attributes)
            if installed:
                restart()
            raise
        print(json.dumps({"status": "deployed", "backup": str(backup),
                          "files": {str(path): sha256(new).hexdigest() for path, _, new, _ in plan}}))


if __name__ == "__main__":
    _, production, mirror, old_module, agent, local = sys.argv
    upgrade((production, mirror), old_module, {"codex_agents.py": agent, "codex_local.py": local})

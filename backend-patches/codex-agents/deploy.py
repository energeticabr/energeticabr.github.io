"""Install the Codex route and module in the active bridge and build mirror."""

from contextlib import ExitStack
from datetime import datetime, timezone
from hashlib import sha256
import fcntl
import json
import os
from pathlib import Path
import pwd
import stat
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOTS = (Path("/opt/energetica-whatsapp"), Path("/home/opc/energetica-build"))
LOCKS = ("/tmp/energetica-whatsapp-deploy.lock", "/home/opc/.energetica-deploy.lock")
MODULE = "codex_agents.py"
ANCHOR = b'                if action == "sicoob_balance":\n'
ROUTE = (
    b'                if action in {"codex_list", "codex_start", "codex_status", "codex_send", "codex_cancel"}:\n'
    b'                    from codex_agents import handle_portal as handle_codex\n'
    b'                    status, result = handle_codex(identity, body)\n'
    b'                    return self._send_json(status, result, cors_origin=origin)\n'
)


def patch_bridge(before):
    if before.count(ANCHOR) != 1 or ROUTE in before:
        raise RuntimeError("A rota do bridge mudou.")
    return before.replace(ANCHOR, ROUTE + ANCHOR, 1)


def atomic(path, data, attributes):
    descriptor, name = tempfile.mkstemp(prefix=".codex-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.chown(name, attributes.st_uid, attributes.st_gid)
        os.chmod(name, stat.S_IMODE(attributes.st_mode))
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def healthy():
    subprocess.run(["systemctl", "is-active", "--quiet", "energetica-channel-bridge"], check=True)
    with urlopen("http://127.0.0.1:8765/health", timeout=4) as response:
        if json.load(response).get("status") != "ok":
            raise RuntimeError("O bridge não respondeu com saúde.")


def restart():
    subprocess.run(["systemctl", "restart", "energetica-channel-bridge"], check=True)
    for _ in range(30):
        try:
            healthy()
            return
        except (OSError, RuntimeError, subprocess.CalledProcessError):
            time.sleep(1)
    raise RuntimeError("O bridge não recuperou a saúde.")


def verify_route():
    request = Request("http://127.0.0.1:8765/portal/chat",
                      data=b'{"action":"codex_list"}',
                      headers={"Content-Type": "application/json", "Origin": "https://www.energeticabr.com"})
    try:
        urlopen(request, timeout=4).close()
    except HTTPError as error:
        if error.code == 401:
            return
    raise RuntimeError("A rota não rejeitou uma solicitação anônima.")


def deploy(hashes, module_hash):
    with ExitStack() as stack:
        for lock in LOCKS:
            fd = os.open(lock, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o644)
            handle = stack.enter_context(os.fdopen(fd, "r+"))
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise RuntimeError("Trava de implantação inválida.")
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        healthy()
        module = Path(__file__).with_name(MODULE).read_bytes()
        if sha256(module).hexdigest() != module_hash:
            raise RuntimeError("A revisão do módulo mudou.")
        compile(module, MODULE, "exec")
        account = pwd.getpwnam("energetica-whatsapp")
        directory = Path("/var/lib/energetica-whatsapp/codex")
        directory.mkdir(mode=0o700, exist_ok=True)
        if directory.is_symlink():
            raise RuntimeError("O diretório de estado é inválido.")
        os.chown(directory, account.pw_uid, account.pw_gid)
        directory.chmod(0o700)
        plan = []
        for root, expected in zip(ROOTS, hashes):
            bridge = root / "channel_bridge.py"
            target = root / "worker" / MODULE
            before = bridge.read_bytes()
            if sha256(before).hexdigest() != expected or target.exists() or target.is_symlink():
                raise RuntimeError(f"A versão ativa mudou em {root}.")
            after = patch_bridge(before)
            compile(after, str(bridge), "exec")
            plan.append((bridge, target, before, after))
        backup = Path("/var/backups/energetica-whatsapp") / datetime.now(timezone.utc).strftime("codex-%Y%m%dT%H%M%S%fZ")
        backup.mkdir(mode=0o700)
        installed = []
        try:
            for index, (bridge, target, before, after) in enumerate(plan):
                if bridge.read_bytes() != before or target.exists() or target.is_symlink():
                    raise RuntimeError(f"Implantação concorrente alterou {bridge}.")
                attributes = bridge.stat()
                (backup / f"channel_bridge-{index}.py").write_bytes(before)
                atomic(target, module, attributes)
                installed.append((bridge, target, before, after, attributes))
                atomic(bridge, after, attributes)
            restart()
            verify_route()
        except Exception:
            for bridge, target, before, after, attributes in reversed(installed):
                if bridge.read_bytes() == after:
                    atomic(bridge, before, attributes)
                if bridge.read_bytes() == before and target.read_bytes() == module:
                    target.unlink()
            if installed:
                restart()
            raise
        receipt = {"status": "deployed", "module": module_hash, "backup": str(backup),
                   "bridge": {str(bridge): sha256(after).hexdigest() for bridge, _, _, after in plan}}
        (backup / "receipt.json").write_text(json.dumps(receipt) + "\n", encoding="utf-8")
        print(json.dumps(receipt))


if __name__ == "__main__":
    _, production, mirror, module = sys.argv
    deploy((production, mirror), module)

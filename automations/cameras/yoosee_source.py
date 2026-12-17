"""Adapt the Yoosee desktop SDK to the camera gateway's Annex B input."""

import asyncio
import contextlib
from datetime import datetime, timezone
import json
import os
import re
import shutil
import socket
import sys
import tempfile
import time
import urllib.request
from ctypes import c_int64
from pathlib import Path

SOCKET = "/run/energetico-yoosee/live.sock"
OFFLINE_AFTER_SECONDS = 130
MAX_START_BUFFER = 512 * 1024
MAX_ON_DEMAND_DEVICES = 20
ON_DEMAND_IDLE_SECONDS = 20
HEVC_VPS = b"\x00\x00\x01\x40"


def parse_request(line):
    entry = json.loads(line)
    if not isinstance(entry, dict):
        raise ValueError("Invalid adapter input")
    operation = entry.get("operation", "live")
    device_id = entry.get("deviceId")
    if operation not in {"live", "recordings"} or type(device_id) is not int or not 0 < device_id < 2**64:
        raise ValueError("Invalid camera or operation")
    return operation, device_id


def load_credentials(directory):
    entry = json.loads((directory / "yoosee.json").read_text(encoding="utf-8"))
    if not isinstance(entry, dict):
        raise ValueError("Invalid Yoosee credentials")
    account, password = entry.get("account"), entry.get("password")
    if not isinstance(account, str) or "@" not in account or not isinstance(password, str) or not password:
        raise ValueError("Invalid Yoosee credentials")
    return account, password


def sdk_input(session, device_id):
    token = session.access_token
    if not isinstance(token, str) or not re.fullmatch(r"[0-9a-fA-F]{128}", token):
        raise ValueError("Unexpected Yoosee SDK token format")
    return f"{c_int64(int(session.access_id)).value}\n{device_id}\n{token}\n".encode("ascii")


def yoosee_added_at(value):
    try:
        if type(value) is int or (isinstance(value, str) and value.isascii() and value.isdigit()):
            epoch = int(value)
            date = datetime.fromtimestamp(epoch / 1000 if epoch >= 10**12 else epoch, timezone.utc)
            if date.year < 2000:
                return None
        elif isinstance(value, str):
            date = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if date.tzinfo is None:
                return None
        else:
            return None
        return date.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    except (ValueError, OSError, OverflowError):
        return None


def load_yoosee_catalog(session, account):
    from yoosee_cloud.gwell.account import DEVICE_LIST_URL, build_device_list_request, phone_uuid
    from yoosee_cloud.login import load_app_keys, unique_seed

    keys = load_app_keys()
    unique_id = phone_uuid(unique_seed(account))
    last_id = 0
    seen_cursors = {last_id}
    devices = {}
    deadline = time.monotonic() + 18
    while True:
        headers, body = build_device_list_request(keys, session, unique_id=unique_id, region="BR",
                                                  language="en", last_device_id=last_id)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("Yoosee catalog timed out")
        request = urllib.request.Request(DEVICE_LIST_URL, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(request, timeout=remaining) as response:
            payload = response.read(2 * 1024 * 1024 + 1)
        if len(payload) > 2 * 1024 * 1024:
            raise ValueError("Yoosee device response is too large")
        envelope = json.loads(payload)
        data = envelope.get("data") if isinstance(envelope, dict) else None
        items = data.get("deviceList") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise ValueError("Yoosee device list unavailable")
        for item in items:
            if not isinstance(item, dict):
                continue
            value = str(item.get("devId", ""))
            if not re.fullmatch(r"[0-9]{1,20}", value) or not 0 < int(value) < 2**64:
                continue
            device_id = str(int(value))
            label = next((item[key] for key in ("remarkName", "devName", "deviceName", "name")
                          if isinstance(item.get(key), str) and item[key].strip()), f"Câmera {device_id}")
            label = " ".join(label.split())
            label = "".join(char for char in label if ord(char) >= 32)
            label = label.encode("utf-16-le", errors="ignore")[:200].decode("utf-16-le", errors="ignore").strip()
            timestamp = next((date for key in ("bindTime", "addTime", "createTime")
                              if (date := yoosee_added_at(item.get(key)))), None)
            devices[device_id] = {"deviceId": device_id, "label": label or f"Câmera {device_id}", "addedAt": timestamp}
        if not data.get("hasMore"):
            return list(devices.values())
        cursor = data.get("lastDeviceId") or (items[-1].get("devId") if items and isinstance(items[-1], dict) else None)
        if not re.fullmatch(r"[0-9]{1,20}", str(cursor)) or int(cursor) in seen_cursors or len(seen_cursors) >= 32:
            raise ValueError("Invalid Yoosee catalog cursor")
        last_id = int(cursor)
        seen_cursors.add(last_id)


async def fetch_yoosee_catalog(session, account):
    return await asyncio.to_thread(load_yoosee_catalog, session, account)


def remember_video(buffer, packet):
    previous_end = len(buffer)
    buffer.extend(packet)
    start = buffer.rfind(HEVC_VPS, max(0, previous_end - len(HEVC_VPS)))
    if start > 0:
        del buffer[:start]
    if len(buffer) > MAX_START_BUFFER:
        del buffer[:-MAX_START_BUFFER]


def launch(sdk_root, device_id):
    runtime = sdk_root / "runtime" / "usr"
    loader = runtime / "bin" / "wine64"
    default_state = Path(os.environ["STATE_DIRECTORY"]) / str(device_id)
    state = Path(os.environ.get("YOOSEE_DEVICE_STATE", default_state))
    mingw = runtime / "x86_64-w64-mingw32" / "sys-root" / "mingw" / "bin"
    system32 = state / "wine" / "drive_c" / "windows" / "system32"
    system32.mkdir(parents=True, exist_ok=True)
    for library in mingw.glob("*.dll"):
        target = system32 / library.name
        if target.is_symlink() and target.readlink() != library:
            target.unlink()
        try:
            target.symlink_to(library)
        except FileExistsError:
            pass
    environment = {
        **os.environ,
        "HOME": str(state),
        "PATH": f"{runtime / 'bin'}:{os.defpath}",
        "LD_LIBRARY_PATH": f"{runtime / 'lib64'}:{runtime / 'lib64' / 'wine' / 'x86_64-unix'}",
        "WINEPREFIX": str(state / "wine"),
        "WINEARCH": "win64",
        "WINEDEBUG": "-all",
        "WINEDLLPATH": str(runtime / "lib64" / "wine"),
        "WINEPATH": "Z:" + str(mingw).replace("/", "\\"),
        "WINELOADER": str(loader),
        "WINESERVER": str(runtime / "bin" / "wineserver64"),
        "WINEDLLOVERRIDES": "mscoree,mshtml=;msvcp140,vcruntime140,vcruntime140_1=n,b",
    }
    os.chdir(state)
    os.execve(loader, [str(loader), str(sdk_root / "bin" / "yoosee_live.exe")], environment)


class Hub:
    def __init__(self, root, devices, *, assume_observer_confirmed=True, allow_on_demand=False):
        self.root = root
        self.clients = {device: set() for device in devices}
        self.buffers = {device: bytearray() for device in devices}
        self.started_at = time.monotonic()
        self.last_video_at = {device: None for device in devices}
        self.last_online_at = {device: None for device in devices}
        # Direct Hub snapshots model an already-running observer; the service
        # entry point opts out until its SDK reports STATE_PLAY or a video frame.
        self.observer_confirmed = {device: assume_observer_confirmed for device in devices}
        self.observer_usable = {device: assume_observer_confirmed for device in devices}
        self.workers = {}
        self.allow_on_demand = allow_on_demand
        self.on_demand = set()
        self.idle_tasks = {}
        self.stopping = set()
        self.recent_on_demand = {}
        self.session = None
        self.session_at = 0.0
        self.session_account = None
        self.catalog = None
        self.catalog_at = 0.0
        self.catalog_refresh = None
        self.login_lock = asyncio.Lock()
        self.start_lock = asyncio.Lock()
        self.stream_qualities = json.loads(os.environ.get("YOOSEE_DEVICE_STREAM_QUALITIES", "{}"))
        if (not isinstance(self.stream_qualities, dict)
                or any(profile not in ("hd", "sd") for profile in self.stream_qualities.values())):
            raise ValueError("Invalid Yoosee stream qualities")

    async def access(self):
        from yoosee_cloud.login import account_login, load_app_keys

        async with self.login_lock:
            if self.session is None or time.monotonic() - self.session_at > 90:
                account, password = load_credentials(Path(os.environ["CREDENTIALS_DIRECTORY"]))
                self.session = await account_login(load_app_keys(), account, password, "BR")
                self.session_at = time.monotonic()
                self.session_account = account
            return self.session

    async def camera_catalog(self):
        if not self.allow_on_demand:
            raise ValueError("Yoosee catalog unavailable")
        if self.catalog is not None and time.monotonic() - self.catalog_at <= 30:
            return self.catalog
        if self.catalog_refresh is None or self.catalog_refresh.done():
            self.catalog_refresh = asyncio.create_task(self.refresh_camera_catalog())
        catalog = await asyncio.shield(self.catalog_refresh)
        if catalog is None:
            raise OSError("Yoosee catalog unavailable")
        return catalog

    async def refresh_camera_catalog(self):
        from yoosee_cloud.login import LoginUnavailable

        try:
            session = await self.access()
            catalog = await fetch_yoosee_catalog(session, self.session_account)
        except (LoginUnavailable, OSError, ValueError):
            return None
        self.catalog = catalog
        self.catalog_at = time.monotonic()
        return catalog

    async def connect(self, reader, writer):
        watchers = None
        try:
            line = await asyncio.wait_for(reader.readline(), 4)
            if line == b"CATALOG\n":
                # Leave time to send the reply before the gateway's 22-second socket timeout.
                catalog = await asyncio.wait_for(self.camera_catalog(), 21)
                writer.write(json.dumps(catalog, separators=(",", ":")).encode("utf-8") + b"\n")
                await writer.drain()
                return
            if line == b"STATUS\n":
                payload = json.dumps(self.status_snapshot(), separators=(",", ":")).encode("utf-8") + b"\n"
                writer.write(payload)
                await writer.drain()
                return
            if not re.fullmatch(rb"[0-9]{1,20}\n", line):
                return
            device = int(line)
            while device in self.stopping:
                await asyncio.shield(self.idle_tasks[device])
            if device not in self.clients and not self.start_on_demand(device):
                return
            if idle := self.idle_tasks.pop(device, None):
                idle.cancel()
            watchers = self.clients[device]
            watchers.add(writer)
            if self.buffers[device]:
                writer.write(bytes(self.buffers[device]))
            await reader.read()
        except (OSError, ValueError, asyncio.TimeoutError):
            pass
        finally:
            if watchers is not None:
                watchers.discard(writer)
                if not watchers and device in self.on_demand and device not in self.idle_tasks:
                    self.idle_tasks[device] = asyncio.create_task(self.release_on_demand(device))
            writer.close()
            with contextlib.suppress(OSError):
                await writer.wait_closed()

    def start_on_demand(self, device):
        if (not self.allow_on_demand or not 0 < device < 2**64
                or len(self.on_demand) >= MAX_ON_DEMAND_DEVICES):
            return False
        self.on_demand.add(device)
        self.recent_on_demand.pop(device, None)
        self.clients[device] = set()
        self.buffers[device] = bytearray()
        self.last_video_at[device] = self.last_online_at[device] = None
        self.observer_confirmed[device] = self.observer_usable[device] = False
        self.workers[device] = asyncio.create_task(self.pump(device, self.clients[device]))
        return True

    async def release_on_demand(self, device):
        await asyncio.sleep(ON_DEMAND_IDLE_SECONDS)
        self.stopping.add(device)
        try:
            self.workers[device].cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self.workers[device]
        finally:
            if self.observer_usable[device] and self.last_video_at[device] is not None:
                self.recent_on_demand[device] = (self.last_video_at[device], self.last_online_at[device])
            self.on_demand.remove(device)
            self.stopping.remove(device)
            del self.idle_tasks[device]
            for records in (self.clients, self.buffers, self.last_video_at, self.last_online_at,
                            self.observer_confirmed, self.observer_usable, self.workers):
                del records[device]

    def status_snapshot(self, now=None):
        current = time.monotonic() if now is None else now
        result = {}
        self.recent_on_demand = {
            device: evidence for device, evidence in self.recent_on_demand.items()
            if current - evidence[0] < OFFLINE_AFTER_SECONDS
        }
        for device, (_, last_online) in self.recent_on_demand.items():
            result[str(device)] = {"status": "online", "lastOnlineAt": last_online}
        for device in self.clients:
            last_video = self.last_video_at[device]
            if not self.observer_confirmed[device] or not self.observer_usable[device]:
                # Authentication, SDK startup, or the observation pipeline can
                # fail without proving that the camera itself is offline.
                status = "unknown"
            elif last_video is None:
                status = "unknown" if current - self.started_at < OFFLINE_AFTER_SECONDS else "offline"
            else:
                status = "online" if current - last_video < OFFLINE_AFTER_SECONDS else "offline"
            result[str(device)] = {"status": status, "lastOnlineAt": self.last_online_at[device]}
        return result

    async def pump(self, device, watchers):
        private_state = None
        if device in self.on_demand:
            private_state = tempfile.mkdtemp(prefix="on-demand-", dir=os.environ["STATE_DIRECTORY"])
        try:
            quality = self.stream_qualities.get(str(device))
            environment = dict(os.environ) if private_state or quality else None
            if private_state:
                environment["YOOSEE_DEVICE_STATE"] = private_state
            if quality:
                environment["YOOSEE_STREAM_QUALITY"] = quality
            await self.stream_worker(device, watchers, environment)
        finally:
            if private_state is not None:
                shutil.rmtree(private_state, ignore_errors=True)

    async def stream_worker(self, device, watchers, environment):
        while True:
            process = None
            logger = None
            phase = "access"
            if not self.observer_confirmed[device]:
                self.observer_usable[device] = False
            try:
                async with self.start_lock:
                    started = time.monotonic()
                    session = await self.access()
                    phase = "launch"
                    print(f"Yoosee {device % 10000:04d}: abrindo vídeo", file=sys.stderr, flush=True)
                    process = await asyncio.create_subprocess_exec(
                        sys.executable, "-B", __file__, str(self.root), "worker", str(device),
                        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE, env=environment,
                    )
                    logger = asyncio.create_task(self.report(process.stderr, device))
                    process.stdin.write(sdk_input(session, device))
                    await process.stdin.drain()
                    phase = "initial-stream"
                    initial = await asyncio.wait_for(process.stdout.read(16384), 50)
                    if not initial:
                        raise EOFError("SDK ended before sending video")
                    print(f"Yoosee {device % 10000:04d}: vídeo recebido em {time.monotonic() - started:.1f}s",
                          file=sys.stderr, flush=True)
                phase = "stream"
                self.publish(device, watchers, initial)
                while True:
                    packet = await asyncio.wait_for(process.stdout.read(16384), 65)
                    if not packet:
                        raise EOFError("SDK stream ended")
                    self.publish(device, watchers, packet)
            except Exception as error:
                if phase in {"access", "launch"} or (phase == "initial-stream"
                                                       and not isinstance(error, asyncio.TimeoutError)):
                    self.observer_usable[device] = False
                elif not self.observer_confirmed[device] or not isinstance(error, (asyncio.TimeoutError, EOFError)):
                    self.observer_usable[device] = False
                print(f"Yoosee {device % 10000:04d}: {type(error).__name__}", file=sys.stderr, flush=True)
                self.buffers[device].clear()
                # Keep players subscribed while the SDK reconnects.
            finally:
                if process is not None:
                    if logger is not None:
                        logger.cancel()
                        with contextlib.suppress(asyncio.CancelledError, ValueError):
                            await logger
                    process.stdin.close()
                    try:
                        await asyncio.wait_for(process.communicate(), 7)
                    except asyncio.TimeoutError:
                        with contextlib.suppress(ProcessLookupError):
                            process.kill()
                        await process.communicate()
            await asyncio.sleep(5)

    async def report(self, stream, device):
        while True:
            line = await stream.readline()
            if not line:
                if not self.observer_confirmed[device]:
                    self.observer_usable[device] = False
                return
            if line.startswith(b"Yoosee source failed: "):
                self.observer_usable[device] = False
                continue
            if re.fullmatch(rb"YOOSEE device [0-9]{1,4} (?:(?:state|playback error) -?[0-9]+|codec [0-9]+ resolution [0-9]+x[0-9]+)\r?\n", line):
                status_match = re.fullmatch(rb"YOOSEE device [0-9]{1,4} (state|playback error) (-?[0-9]+)\r?\n", line)
                if status_match:
                    code = int(status_match.group(2))
                    if status_match.group(1) == b"playback error" and code != 0:
                        self.observer_usable[device] = False
                    elif status_match.group(1) == b"state":
                        # STATE_PLAY is 5; a newly spawned subprocess alone
                        # is not evidence that the SDK can observe the camera.
                        self.observer_usable[device] = code == 5
                        if code == 5:
                            self.observer_confirmed[device] = True
                codec_match = re.fullmatch(rb"YOOSEE device [0-9]{1,4} codec ([0-9]+) resolution [0-9]+x[0-9]+\r?\n", line)
                if codec_match and int(codec_match.group(1)) != 5:
                    # The decoder cannot inspect a format other than the
                    # configured HEVC stream, so this is a pipeline failure.
                    self.observer_usable[device] = False
                sys.stderr.buffer.write(line)
                sys.stderr.buffer.flush()
            else:
                # Unexpected SDK/runtime output means the observer cannot
                # safely distinguish camera inactivity from its own failure.
                self.observer_usable[device] = False

    def publish(self, device, watchers, packet):
        self.observer_confirmed[device] = True
        self.observer_usable[device] = True
        self.last_video_at[device] = time.monotonic()
        self.last_online_at[device] = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        remember_video(self.buffers[device], packet)
        for writer in tuple(watchers):
            if writer.transport.get_write_buffer_size() > 1024 * 1024:
                writer.close()
                watchers.discard(writer)
            else:
                writer.write(packet)


async def serve(root, devices, socket_path):
    sys.path.insert(0, str(root))
    hub = Hub(root, devices, assume_observer_confirmed=False,
              allow_on_demand=os.environ.get("YOOSEE_ON_DEMAND") == "1")
    Path(socket_path).unlink(missing_ok=True)
    async with await asyncio.start_unix_server(hub.connect, path=socket_path, limit=4096) as server:
        os.chmod(socket_path, 0o600)
        for device, watchers in hub.clients.items():
            hub.workers[device] = asyncio.create_task(hub.pump(device, watchers))
        await server.serve_forever()


def subscribe(device_id, socket_path):
    request = f"{device_id}\n".encode("ascii")
    output = sys.stdout.buffer
    while True:
        received_video = False
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
            connection.connect(socket_path)
            connection.sendall(request)
            while True:
                try:
                    packet = connection.recv(16384)
                except ConnectionResetError:
                    if not received_video:
                        raise
                    break
                if not packet:
                    break
                output.write(packet)
                received_video = True
        if not received_video:
            return
        # A slow subscriber can be dropped without stopping the shared camera source.
        output.flush()
        time.sleep(1)


def main():
    try:
        mode = sys.argv[2] if len(sys.argv) > 2 else "subscribe"
        socket_path = os.environ.get("YOOSEE_SOCKET", SOCKET)
        if mode == "worker":
            launch(Path(sys.argv[1]), int(sys.argv[3]))
        elif mode == "serve":
            if len(sys.argv) > 3:
                devices = tuple(map(int, sys.argv[3:]))
            else:
                credential = Path(os.environ["CREDENTIALS_DIRECTORY"]) / "yoosee.json"
                devices = tuple(json.loads(credential.read_text(encoding="utf-8"))["devices"])
            if (not 1 <= len(devices) <= 2 or len(set(devices)) != len(devices)
                    or any(type(device) is not int or not 0 < device < 2**64 for device in devices)):
                raise ValueError("Invalid Yoosee channels")
            asyncio.run(serve(Path(sys.argv[1]), devices, socket_path))
        else:
            operation, device_id = parse_request(sys.stdin.buffer.readline(8192))
            if operation == "recordings":
                print("[]")
            else:
                subscribe(device_id, socket_path)
    except Exception as error:
        print(f"Yoosee source failed: {type(error).__name__}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

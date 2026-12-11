"""Adapt the separately installed iCSee client to the gateway's media pipe."""

import hashlib
import http.client
import ipaddress
import json
import os
import ssl
import sys
import threading
import time
import urllib.request
from datetime import datetime, timedelta
from functools import partial
from urllib.parse import urlsplit


LIVE_RELAY_CONNECT_SECONDS = 5
LIVE_FIRST_VIDEO_SECONDS = 22
LIVE_MEDIA_STALL_SECONDS = 12
LIVE_TRANSPORT_FRAME_LIMIT = 2**31 - 1


class LiveStartupError(OSError):
    """A live connection could not be started and can be attempted once more."""


def install_transport(api, pins, *, live=False):
    """Use normal PKI for discovery and require exact pins for legacy relays."""
    auth_host = "rs.xmeye.net"
    status_host = "pub-status.secu100.net"

    def connect(url, timeout):
        parsed = urlsplit(url)
        host, port = parsed.hostname, parsed.port or 443
        if os.environ.get("ENERGETICO_CAMERA_DIAGNOSTIC") == "1":
            print("TLS", host if host in {auth_host, status_host} else "relay", port, file=sys.stderr, flush=True)
        if parsed.scheme != "https" or parsed.username or parsed.password:
            raise ValueError("Unexpected camera endpoint")
        if (host, port) == (auth_host, 443):
            context = ssl.create_default_context()
            expected = None
        elif (host, port) == (status_host, 7605):
            expected = pins["status"]
        elif ipaddress.ip_address(host).is_global and port in {6510, 6610}:
            expected = pins["relay"]
        else:
            raise ValueError("Unexpected camera endpoint")
        if expected is not None:
            # The legacy certificates do not pass PKI validation. Match the
            # provisioned leaf on this very connection before sending any data.
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE
        connection = http.client.HTTPSConnection(host, port, timeout=timeout, context=context)
        try:
            connection.connect()
            if expected is not None:
                actual = hashlib.sha256(connection.sock.getpeercert(binary_form=True)).hexdigest()
                if actual != expected:
                    raise ssl.SSLError("Unexpected legacy relay certificate")
            return connection, parsed.path + ("?" + parsed.query if parsed.query else "")
        except BaseException:
            connection.close()
            raise

    def request(req, *, timeout, context=None):
        connection, path = connect(req.full_url, timeout)
        try:
            connection.request(req.get_method(), path or "/", req.data, dict(req.header_items()))
            response = connection.getresponse()
            if response.status != 200:
                raise OSError("Camera endpoint refused the request")
            return response
        except BaseException:
            connection.close()
            raise

    def minimal(url, method="POST", payload=None, headers=None, timeout=20, **_options):
        request_body = payload.encode() if isinstance(payload, str) else payload
        try:
            req = urllib.request.Request(url, data=request_body, headers=headers or {}, method=method)
            with request(req, timeout=timeout) as response:
                body = response.read(65536).decode("utf-8", errors="replace")
                return api.HttpResult(ok=True, url=url, status=response.status,
                                      json_data=None, text=body, request_payload=None)
        except (OSError, ValueError):
            return api.HttpResult(ok=False, url=url, status=None, json_data=None,
                                  text="", error="Invalid camera relay connection", request_payload=None)

    api._urlopen_direct = request
    api.http_minimal_text = minimal
    api._socks5_proxy_endpoint = lambda: None
    connect_tcp = api._create_tcp_connection
    parse_agent = api.parse_agent_protocol_response
    selected_relays = set()
    local_relays = set()

    def track_local_listener(proxy):
        start, close = proxy.start, proxy.close

        def start_local(self):
            if self.local_host != "127.0.0.1":
                raise OSError("Camera listener must use loopback")
            result = start(self)
            if self.local_port:
                local_relays.add((self.local_host, self.local_port))
            return result

        def close_local(self):
            local_relays.discard((self.local_host, self.local_port))
            return close(self)

        proxy.start, proxy.close = start_local, close_local

    track_local_listener(api.LocalAgentTcpBindProxy)
    track_local_listener(api.LocalAgentSdkBindProxy)

    def parse_selected_relay(payload):
        selection = parse_agent(payload)
        if str(selection.get("error_num")) == "200":
            try:
                host = ipaddress.ip_address(selection["agent_server_ip"])
                port = int(selection["agent_server_port"])
                if host.is_global and 1 <= port <= 65535:
                    selected_relays.add((str(host), port))
            except (KeyError, ValueError, TypeError):
                pass
        return selection
    api.parse_agent_protocol_response = parse_selected_relay

    def public_relay_only(address, timeout):
        host, port = address
        endpoint = (host, int(port))
        selected = endpoint in selected_relays
        if os.environ.get("ENERGETICO_CAMERA_DIAGNOSTIC") == "1":
            print("TCP relay", port, "selected", selected,
                  "loopback", host in {"127.0.0.1", "::1"}, file=sys.stderr, flush=True)
        if not selected and endpoint not in local_relays:
            raise OSError("Unexpected camera relay address")
        if not live or not selected:
            return connect_tcp(address, timeout)
        try:
            return connect_tcp(address, min(timeout, LIVE_RELAY_CONNECT_SECONDS))
        except (TimeoutError, ConnectionError) as error:
            raise LiveStartupError("Could not connect to the camera relay") from error
    api._create_tcp_connection = public_relay_only


def run_live_source(attempt, stop, *, can_reconnect, capture_error, startup_failed=None):
    while True:
        try:
            result = attempt()
        except LiveStartupError:
            if startup_failed is None or stop.is_set():
                raise
            result = None
        except capture_error:
            if not can_reconnect() or stop.is_set():
                raise
            result = None
        else:
            if not (can_reconnect() or (startup_failed is not None and startup_failed(result))):
                return result
        # Only retry a capture that had video, except for the initial startup retry.
        startup_failed = None
        if stop.wait(2):
            return result


def run_guarded_live_attempt(run, forward, *, first_video_timeout=None, media_stall_timeout=None):
    stopped = threading.Event()
    lock = threading.Lock()
    last_video_at = None

    def expire_startup():
        with lock:
            if last_video_at is None:
                stopped.set()

    def watch_video():
        remaining = media_stall_timeout
        while not stopped.wait(remaining):
            with lock:
                remaining = media_stall_timeout - (time.monotonic() - last_video_at)
                if remaining <= 0:
                    stopped.set()
                    return

    timer = None
    if first_video_timeout is not None:
        timer = threading.Timer(first_video_timeout, expire_startup)
        timer.daemon = True
        timer.start()

    def receive(data, key):
        nonlocal last_video_at
        with lock:
            if stopped.is_set():
                return False
            forwarded = forward(data, key)
            if forwarded:
                first_video = last_video_at is None
                last_video_at = time.monotonic()
                if first_video:
                    if timer is not None:
                        timer.cancel()
                    if media_stall_timeout is not None:
                        threading.Thread(target=watch_video, daemon=True).start()
            return forwarded

    try:
        return run(receive, stopped)
    finally:
        with lock:
            stopped.set()
            if timer is not None:
                timer.cancel()


def discover_device_status(cloud_id, status_client):
    codes = status_client.auth_codes(cloud_id)
    status = status_client.discover_status(codes)
    if status.status not in {"Online", "Offline"}:
        raise ValueError("Invalid iCSee status")
    return status.status


def report_enrollment_channels(api, report):
    """Read the native channel count from the authenticated device login."""
    summarize = api._summarize_tcp_frame

    def with_channel_count(frame, **kwargs):
        summary = summarize(frame, **kwargs)
        if frame.cmd == 0x03E9:
            login = api._frame_json_payload(summary)
            count = login.get("ChannelNum")
            if isinstance(count, str) and len(count) <= 3 and count.isascii() and count.isdecimal():
                count = int(count)
            if login.get("Ret") in (100, "100") and type(count) is int and 1 <= count <= 256:
                report(count)
        return summary

    api._summarize_tcp_frame = with_channel_count


def read_motion_command(stream, ptz):
    """Read and dispatch one PTZ command from the settings pipe."""
    raw = stream.readline(16385)
    if not raw or len(raw) > 16384:
        return False
    try:
        command = json.loads(raw)
        direction = command.get("move") if isinstance(command, dict) else None
        if direction in {"up", "down", "left", "right"}:
            ptz.enqueue_pulse(direction, speed=4, hold=0.35)
    except (ValueError, TypeError):
        pass
    return True


def main():
    # Keep any messages printed by the vendor runtime out of its media output.
    media = os.fdopen(os.dup(sys.stdout.fileno()), "wb", buffering=0)
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    from xmplayer.core import legacy_api
    # The live reader can still be waiting for PTZ input when the source ends.
    # An unbuffered pipe avoids holding the stdin buffer lock during shutdown.
    control_input = open(sys.stdin.fileno(), "rb", buffering=0, closefd=False)
    settings = json.loads(control_input.readline(16384))
    operation = settings.get("operation", "live")
    recover_startup = operation == "live" and not settings.get("statusProbe")
    install_transport(legacy_api, settings["tlsPins"], live=recover_startup)
    if operation == "status":
        from xmplayer.core.cloud_id import CloudIdClient
        status = discover_device_status(settings["cloudId"], CloudIdClient())
        media.write(json.dumps({"status": status}).encode("utf-8"))
        media.close()
        return
    if operation == "enroll":
        report_enrollment_channels(legacy_api, lambda count: print(
            f"ENERGETICO_ICSEE_CHANNEL_COUNT={count}", file=sys.stderr, flush=True))

    from xmplayer.config.loader import load_monitor_config
    from xmplayer.core import ptz as ptz_protocol, service
    from xmplayer.media.live_hevc import LiveXStreamHevcAssembler

    config = load_monitor_config()
    config.connection_mode = "cloud_id"
    config.device_id = settings["cloudId"]
    config.device_username = settings["username"]
    config.device_password = settings["password"]
    config.attempts = 1
    if recover_startup:
        # The SDK counts every transport message, including valid live media, against this limit.
        config.max_frames = max(config.max_frames, LIVE_TRANSPORT_FRAME_LIMIT)
    service._save_relay_cache_server = lambda *_args, **_kwargs: None
    run = legacy_api.RpsLiveChain.run

    def run_channel(self, **kwargs):
        kwargs["channel"] = int(settings["channel"])
        kwargs["wakeup_probe_enabled"] = False
        return run(self, **kwargs)
    legacy_api.RpsLiveChain.run = run_channel
    if operation == "recordings":
        build_query = service._build_opfilequery_followup
        def build_channel_query(begin, end):
            frame = build_query(begin, end)
            payload = json.loads(frame["plain_payload_text"])
            payload["OPFileQuery"]["Channel"] = int(settings["channel"])
            frame["plain_payload_text"] = json.dumps(payload, separators=(",", ":"))
            return frame
        service._build_opfilequery_followup = build_channel_query
        day = datetime.strptime(settings["day"], "%Y-%m-%d")
        if "hour" in settings:
            begin = day.replace(hour=int(settings["hour"]))
            end = begin + timedelta(hours=1) - timedelta(seconds=1)
            query_page = service._query_device_recordings_page
            def query_hour(**kwargs):
                requested = datetime.strptime(kwargs["begin_time"], "%Y-%m-%d %H:%M:%S")
                if requested > end:
                    return {"Ret": 100, "OPFileQuery": []}, {}, None
                kwargs["begin_time"] = max(begin, requested).strftime("%Y-%m-%d %H:%M:%S")
                kwargs["end_time"] = end.strftime("%Y-%m-%d %H:%M:%S")
                return query_page(**kwargs)
            service._query_device_recordings_page = query_hour
        records, meta = service.fetch_device_recordings(config, day=day, timeout=20, max_pages=8)
        if meta.get("partial_error") or any(page.get("error") for page in meta.get("pages", [])):
            raise RuntimeError("recording query incomplete")
        items = [{"start_time": r.start_time, "end_time": r.end_time,
                  "duration_seconds": r.duration_seconds, "file_name": r.file_name,
                  "file_length": r.file_length, "channel": r.channel}
                 for r in records if r.channel == int(settings["channel"])]
        media.write(json.dumps(items).encode())
        media.close()
        return
    sent_video = False
    stop = threading.Event()
    ptz = ptz_protocol.PtzCommandQueue()

    def commands():
        while not stop.is_set() and read_motion_command(control_input, ptz):
            pass

    if operation == "live":
        # The SDK defaults OPPTZControl to channel zero.
        ptz_protocol.build_opptz_payload = partial(ptz_protocol.build_opptz_payload, channel=int(settings["channel"]))
        threading.Thread(target=commands, daemon=True).start()

    def forward_video(assembler, data, key):
        nonlocal sent_video
        assembler.set_random_str(key)
        video, _audio = assembler.push_media_payload(data)
        if video:
            media.write(video)
            sent_video = True
        return bool(video)

    def status(state, _details):
        if state == "Live":
            print(state, file=sys.stderr, flush=True)
        if os.environ.get("ENERGETICO_CAMERA_DIAGNOSTIC") == "1":
            safe_detail = _details.split(" %", 1)[0]
            for prefix in ("AgentProtocol response", "TCP 6611 handshake response",
                           "Live media response", "Encrypted data login", "Controller"):
                if prefix in safe_detail:
                    print(prefix, file=sys.stderr, flush=True)
                    break

    try:
        if operation == "playback":
            assembler = LiveXStreamHevcAssembler(track_timestamps=True)
            record = service.RecordingItem(title="", **settings["recording"])
            def receive_recording(data, key):
                return forward_video(assembler, data, key)
            result = service.run_recording_playback_stream(config, record, data_frame_callback=receive_recording,
                                                           status_callback=status, stop_event=stop, attempts=1)
        else:
            def play(receive, stopped):
                quality = "hd" if settings.get("quality") == "hd" else "sd"
                return service.run_monitor_live_stream(config, quality=quality, data_frame_callback=receive,
                                                       status_callback=status, stop_event=stopped, attempts=1,
                                                       ptz_queue=ptz)

            first_attempt_timeout = LIVE_FIRST_VIDEO_SECONDS if recover_startup else None

            def attempt_live():
                nonlocal first_attempt_timeout, sent_video
                timeout, first_attempt_timeout = first_attempt_timeout, None
                sent_video = False
                assembler = LiveXStreamHevcAssembler(track_timestamps=True)
                try:
                    return run_guarded_live_attempt(
                        play, lambda data, key: forward_video(assembler, data, key),
                        first_video_timeout=timeout,
                        # Recover the source before the gateway replaces a stalled HLS session.
                        media_stall_timeout=LIVE_MEDIA_STALL_SECONDS if recover_startup else None,
                    )
                except service.MonitorCancelled as error:
                    if sent_video:
                        return None
                    raise LiveStartupError("The camera did not send its first video packet") from error

            def startup_failed(result):
                if result is None:
                    return False
                stage = service._detect_failure_stage(result.result).get("stage")
                # The SDK can report a successful connection with no usable video.
                return stage in {None, "first_6611", "second_6611"}

            result = run_live_source(attempt_live, stop,
                                     can_reconnect=lambda: sent_video,
                                     capture_error=service.MonitorCaptureError,
                                     startup_failed=startup_failed if recover_startup else None)
        if result is not None and os.environ.get("ENERGETICO_CAMERA_DIAGNOSTIC") == "1":
            print("Source stage:", service._detect_failure_stage(result.result).get("stage"),
                  file=sys.stderr, flush=True)
    finally:
        stop.set()
        media.close()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit(1) from None

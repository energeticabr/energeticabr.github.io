"""Private camera catalog and on-demand HLS gateway behind the Energético proxy."""

import contextlib
from datetime import date, datetime, timezone
import hashlib
import hmac
import json
import logging
import math
import os
import re
import secrets
import sqlite3
import subprocess
import tempfile
import threading
import time
import unicodedata
import urllib.request
from urllib.error import HTTPError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from camera_enrollment import (
    VideoSample, enrollment_details, read_yoosee_catalog, registered_channels, save_registrations, stacked_channel_layout,
    verify_video, yoosee_device_id,
)
from camera_status import (
    MAX_CAMERA_REVISION, CameraStatusMonitor, CameraStatusStore, VisualRevisionConflict, is_icsee_entry, utc_text,
)


CATALOG = "/api/portal-cameras"
MEDIA = "/api/portal-camera-media"
MEDIA_FILE = re.compile(r"(?:index|h264|hevc)\.m3u8|init\.mp4|segment-[0-9]+\.(?:ts|m4s)")
MEDIA_ROUTE = re.compile(rf"{MEDIA}/([A-Za-z0-9_-]{{43}})/({MEDIA_FILE.pattern})")
CHANNEL_ID = re.compile(r"[a-z0-9-]{1,48}")
VISUAL_ID = re.compile(r"(?:[a-f0-9]{32}|[a-f0-9]{64})")
VISUAL_ACTIONS = {"list-visuals", "create-visual", "import-visual", "rename-visual", "edit-visual-cameras", "delete-visual"}
TAG_ACTIONS = {"list-tags", "create-tag", "assign-tag"}
LARGE_REQUEST_ACTIONS = VISUAL_ACTIONS | {"renew-live", "play-grid", "add-camera"}
MAX_VISUAL_EDIT_REQUEST_BYTES = 2560  # An edit carries two lists of up to 20 channel IDs.
# Match the whitespace accepted by the app's String.trim(), including for legacy names.
VISUAL_BLANK = re.compile(r"[\t-\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*")
CHANNEL_LABEL_SUFFIX = re.compile(r"\s*[·•–—-]\s*canal\s+\d+\s*$", re.IGNORECASE)
GRAPH_ME = "https://graph.microsoft.com/v1.0/me?$select=id,userPrincipalName,userType"
MAX_STREAMS = 20
MAX_STARTING_PREVIEWS = 6
MAX_STARTING_WITH_SLOW_PREVIEWS = 12
SLOW_PREVIEW_SECONDS = 4
START_TIMEOUT_SECONDS = 75
LIVE_STALL_SECONDS = 130
LIVE_HANDOFF_STALE_SECONDS = 20
PLAYBACK_URL_SECONDS = 20 * 60
STREAM_REPLACEMENT_GRACE_SECONDS = 5
LIVE_QUALITY_LIMITS = {"sd": (640, 360), "fhd": (1920, 1080)}
IDLE_SECONDS = 12
SINGLE_REOPEN_SECONDS = 45
PREVIEW_IDLE_SECONDS = 24
STATUS_CHANNEL_PROBE_TIMEOUT_SECONDS = 45
YOOSEE_ENROLLMENT_PROBE_TIMEOUT_SECONDS = 20
CAMERA_LAYOUT_RETRY_SECONDS = 300
STATUS_PROBE_VIEWER = "__camera-status-probe__"


class PlaybackError(Exception):
    def __init__(self, status, payload=None):
        self.status = status
        self.payload = payload


def visual_name(value):
    if not isinstance(value, str) or VISUAL_BLANK.fullmatch(value) or len(value.encode("utf-16-le")) > 240:
        raise ValueError("invalid visual name")
    return value


def visual_camera_ids(value):
    if (not isinstance(value, list) or not 1 <= len(value) <= MAX_STREAMS
            or any(not isinstance(item, str) or not CHANNEL_ID.fullmatch(item) for item in value)
            or len(value) != len(set(value))):
        raise ValueError("invalid visual camera ids")
    return value


def camera_device_key(channel_id, entry):
    settings = entry.get("input")
    if isinstance(settings, dict):
        for field in ("cloudId", "deviceId"):
            value = settings.get(field)
            if type(value) in (str, int) and (device := str(value).strip()):
                return (field, device)
    return ("channel", channel_id)


def static_camera_key(channel_id, entry):
    digest = hashlib.sha256(json.dumps(camera_device_key(channel_id, entry)).encode()).hexdigest()
    return f"static:{digest}"


def camera_app(entry):
    configured = entry.get("cameraApp")
    if configured in ("yoosee", "icsee", "v380"):
        return configured
    for arg in entry["command"]:
        if not isinstance(arg, str):
            continue
        path = Path(arg)
        if path.name == "v380_source.py" or (path.name == "source.py" and path.parent.name == "v380"):
            return "v380"
    field, _ = camera_device_key(entry["id"], entry)
    return {"cloudId": "icsee", "deviceId": "yoosee"}.get(field)


def graph_identity(token):
    request = urllib.request.Request(GRAPH_ME, headers={"Authorization": "Bearer " + token})
    # Do not follow redirects to an unrelated authentication endpoint.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *_args, **_kwargs):
            return None
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=8) as response:
        return json.loads(response.read(16384))


class Stream:
    def __init__(self, entry, ffmpeg, viewer, *, preview=False, direct=False, both_lenses=False, quality=None):
        self.directory = None
        self.source = self.encoder = None
        self.entry = entry
        self.ffmpeg = ffmpeg
        self.preview = preview
        self.shared = False
        self.channel = entry["id"]
        self.viewer = viewer
        self.mode = entry.get("input", {}).get("operation", "live")
        self.direct = direct
        self.both_lenses = both_lenses
        self.quality = quality
        self.playlist = f'{entry["format"]}.m3u8' if direct and entry["format"] != "auto" else "index.m3u8"
        self.last_move = 0
        self.last_request = time.monotonic()
        self.capability = secrets.token_urlsafe(32)
        self.expires = self.last_request + PLAYBACK_URL_SECONDS
        self.started_at = None
        self.startup_deadline = None
        self.has_video = False
        self.last_video_at = None
        self.latest_segment = None
        if not preview:
            self.launch()

    @property
    def path(self):
        return f"{MEDIA}/{self.capability}/{self.playlist}"

    def _hls_output(self, lens, prefix):
        entry, preview = self.entry, self.preview
        width, fps = (384, 6) if preview else (640, 10)
        low_delay = self.mode == "live" and not self.direct and entry.get("supportsPtz") is True
        segment_seconds = 0.6 if low_delay else 1 if self.mode == "live" else 2
        bitrate = ["-crf", "28", "-maxrate", "320k", "-bufsize", "320k"] if preview else []
        playlist_size = str(math.ceil((24 if preview else 8) / segment_seconds))
        retained_segments = str(math.ceil((32 if preview else 2) / segment_seconds))
        if self.direct:
            # Preserve timing the demuxer knows and fill missing Annex B timestamps.
            video = ["-map", "0:v:0", "-c:v", "copy", "-bsf:v",
                     r"setts=pts=if(eq(PTS\,NOPTS)\,N*DURATION\,PTS):dts=if(eq(DTS\,NOPTS)\,N*DURATION\,DTS)"]
        else:
            if lens:
                top = "0" if lens == "top" else "ih/2"
                filters = f"crop=iw:ih/2:0:{top},setsar=1"
            keyframes = ["-force_key_frames", f"expr:gte(t,n_forced*{segment_seconds})"]
            if self.quality:
                max_width, max_height = LIVE_QUALITY_LIMITS[self.quality]
                scale = (f"scale=w='min(iw,{max_width})':h='min(ih,{max_height})':"
                         "force_original_aspect_ratio=decrease:force_divisible_by=2")
                filters = f"{filters},{scale}" if lens else scale
                bitrate = (["-crf", "25", "-maxrate", "640k", "-bufsize", "640k"] if self.quality == "sd"
                           else ["-crf", "20", "-maxrate", "4M", "-bufsize", "4M"])
            elif lens:
                # Both grid and single view can reuse this stream. Keep lens detail
                # and the camera's frame rate while aligning keyframes with HLS.
                bitrate = ["-crf", "20"]
                if self.mode == "live":
                    bitrate += ["-maxrate", "1600k", "-bufsize", "1600k"]
            else:
                filters = f"fps={fps},scale={width}:-2"
                keyframes = ["-g", str(round(fps * segment_seconds))]
            # Keep PTZ responsive and avoid buffering full-resolution frames for both live lenses.
            tune = ["-tune", "zerolatency"] if low_delay or (lens and self.mode == "live") else []
            # Both live lenses must encode in real time with the other cameras in the grid.
            preset = "veryfast" if lens and self.mode != "live" else "ultrafast"
            video = ["-vf", filters, "-c:v", "libx264",
                     "-preset", preset, *tune, "-threads", "1", "-pix_fmt", "yuv420p",
                     *bitrate, *keyframes, "-sc_threshold", "0"]
        fmp4 = self.direct and entry["format"] == "hevc"
        container = ["-tag:v", "hvc1", "-hls_segment_type", "fmp4",
                     "-hls_fmp4_init_filename", "init.mp4"] if fmp4 else []
        segment = "segment-%08d.m4s" if fmp4 else "segment-%08d.ts"
        return ["-an", *video, "-f", "hls", *container,
                "-hls_time", str(segment_seconds), "-hls_list_size", playlist_size,
                "-hls_delete_threshold", retained_segments,
                "-hls_flags", "delete_segments+temp_file+independent_segments",
                "-hls_segment_filename", prefix + segment, prefix + self.playlist]

    def launch(self):
        entry, ffmpeg, preview = self.entry, self.ffmpeg, self.preview
        self.directory = tempfile.TemporaryDirectory(prefix="energetico-camera-")
        now = time.monotonic()
        self.started_at = now
        self.startup_deadline = now + START_TIMEOUT_SECONDS
        self.expires = now + PLAYBACK_URL_SECONDS
        probe_duration = ("500000" if self.mode == "live" and entry["format"] in {"h264", "hevc"}
                          else "1500000")
        input_format = [] if entry["format"] == "auto" else ["-f", entry["format"]]
        try:
            if self.both_lenses:
                outputs = []
                for lens in ("top", "bottom"):
                    (Path(self.directory.name) / lens).mkdir()
                    outputs.extend(self._hls_output(lens, lens + "/"))
            else:
                outputs = self._hls_output(entry.get("stackedLens"), "")
            # The executable is selected by server configuration. No request
            # data can alter the argument list or the input sent to the adapter.
            self.source = subprocess.Popen(
                entry["command"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, close_fds=True,
                env={**os.environ, "ENERGETICO_CAMERA_LIVE_PREVIEW": "1"} if preview else None,
            )
            self.source.stdin.write(json.dumps(entry.get("input", {})).encode() + b"\n")
            self.source.stdin.flush()
            self.encoder = subprocess.Popen(
                [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error",
                 "-threads", "1", "-filter_threads", "1",
                 "-fflags", "+genpts", "-analyzeduration", probe_duration, "-probesize", "65536",
                 *input_format, "-i", "pipe:0",
                 *outputs],
                cwd=self.directory.name, stdin=self.source.stdout, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, close_fds=True,
            )
            self.source.stdout.close()
        except BaseException:
            self.close()
            raise

    def alive(self):
        if self.startup_deadline is None:
            return True
        source = self.source.poll()
        encoder = self.encoder.poll()
        return ((source is None and encoder is None) or
                (self.mode == "playback" and source in (None, 0) and encoder in (None, 0)))

    def control(self, direction):
        now = time.monotonic()
        if now - self.last_move < 0.8:
            raise PlaybackError(429)
        self.source.stdin.write(json.dumps({"move": direction}).encode() + b"\n")
        self.source.stdin.flush()
        self.last_move = now

    def read(self, filename):
        assert MEDIA_FILE.fullmatch(filename)
        if self.directory is None:
            raise FileNotFoundError(filename)
        return (Path(self.directory.name) / filename).read_bytes()

    def ready(self):
        if not self.has_video and self.startup_deadline is not None:
            try:
                self.has_video = b"#EXTINF" in self.read(self.playlist)
                if self.has_video:
                    self.last_video_at = time.monotonic()
            except FileNotFoundError:
                pass
        return self.has_video

    def ready_to_play(self):
        return self.ready() and not self.stalled_live(time.monotonic(), LIVE_HANDOFF_STALE_SECONDS)

    def stalled_live(self, now, limit=LIVE_STALL_SECONDS):
        if self.mode != "live" or not self.has_video:
            return False
        try:
            lines = self.read(self.playlist).splitlines()
        except FileNotFoundError:
            lines = ()
        latest = next((line for line in reversed(lines) if line and not line.startswith(b"#")), None)
        if latest and latest != self.latest_segment:
            self.latest_segment = latest
            self.last_video_at = now
        return now - self.last_video_at >= limit

    def close(self):
        for process in (self.encoder, self.source):
            if process is None:
                continue
            with contextlib.suppress(ProcessLookupError):
                process.terminate()
            try:
                process.wait(timeout=1)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        if self.source and self.source.stdin:
            with contextlib.suppress(OSError):
                self.source.stdin.close()
        if self.directory is not None:
            self.directory.cleanup()


class StackedLensStream(Stream):
    """Separate authorized playlists backed by one live device connection."""

    def __init__(self, entry, ffmpeg, viewer, *, preview, pool, key, quality=None):
        self.pool = pool
        self.key = key
        self.capture = None
        super().__init__(entry, ffmpeg, viewer, preview=preview, quality=quality)

    def launch(self):
        capture = self.pool.get(self.key)
        if capture is None or not self._can_attach(capture):
            capture = Stream(self.entry, self.ffmpeg, self.viewer, preview=True,
                             both_lenses=True, quality=self.quality)
            capture.launch()
            capture.subscribers = 0
            self.pool[self.key] = capture
        self.capture = capture
        capture.subscribers += 1
        self.started_at = time.monotonic()
        self.startup_deadline = self.started_at + START_TIMEOUT_SECONDS
        self.expires = self.started_at + PLAYBACK_URL_SECONDS

    def _can_attach(self, capture):
        if not capture.alive():
            return False
        path = Path(capture.directory.name) / self.entry["stackedLens"] / self.playlist
        try:
            return time.time() - path.stat().st_mtime < LIVE_HANDOFF_STALE_SECONDS
        except FileNotFoundError:
            return time.monotonic() < capture.startup_deadline

    def alive(self):
        return self.capture is None or self.capture.alive()

    def control(self, direction):
        self.capture.control(direction)

    def read(self, filename):
        assert MEDIA_FILE.fullmatch(filename)
        capture = self.capture
        if capture is None:
            raise FileNotFoundError(filename)
        return (Path(capture.directory.name) / self.entry["stackedLens"] / filename).read_bytes()

    def close(self):
        capture, self.capture = self.capture, None
        if capture is not None:
            capture.subscribers -= 1
            if capture.subscribers == 0:
                if self.pool.get(self.key) is capture:
                    del self.pool[self.key]
                capture.close()


class Gateway:
    def __init__(self, config, identity=graph_identity, status_store=None, enrollment_path=None):
        self.users = {uid.casefold() for uid in config["viewers"]}
        self.origins = set(config["origins"])
        self.static_entries = {}
        for entry in config.get("channels", []):
            channel_id = entry["id"]
            if (not CHANNEL_ID.fullmatch(channel_id) or channel_id in self.static_entries
                    or entry["format"] not in {"hevc", "h264", "mpegts"}
                    or entry.get("stackedLens") not in (None, "top", "bottom")
                    or not isinstance(entry["command"], list) or not entry["command"]
                    or not os.path.isabs(entry["command"][0])):
                raise ValueError("Invalid camera configuration")
            self.static_entries[channel_id] = entry
        self.ffmpeg = config["ffmpeg"]
        self.identity = identity
        self.lock = threading.RLock()
        self.streams = {}
        self.lens_captures = {}
        self.graph_slots = threading.BoundedSemaphore(2)
        self.query_slots = threading.BoundedSemaphore(1)
        self.query_active = False
        self.recording_tokens = {}
        self.status_store = status_store or CameraStatusStore(":memory:")
        self.deleted_cameras = self.status_store.deleted_camera_keys()
        self.status_monitor = None
        enrollment = config.get("enrollment", {})
        self.enrollment_managers = {uid.casefold() for uid in enrollment.get("managers", [])}
        self.yoosee_share_account = enrollment.get("yooseeShareAccount")
        self.yoosee_catalog_socket = enrollment.get("yooseeCatalogSocket") or os.environ.get(
            "YOOSEE_SOCKET", "/run/energetico-yoosee/live.sock"
        )
        self.enrollment_templates = {}
        for app in ("icsee", "yoosee"):
            if template := self.static_entries.get(enrollment.get(app)):
                if camera_app(template) != app:
                    raise ValueError("Invalid camera enrollment source")
                self.enrollment_templates[app] = template
        self.enrollment_path = enrollment_path
        self.enrollment_lock = threading.Lock()
        self.replacement_secret = secrets.token_bytes(32)
        self.registrations = []
        if enrollment_path and enrollment_path.is_file():
            persisted = json.loads(enrollment_path.read_text(encoding="utf-8"))
            self.registrations = [item for item in persisted if f"registered:{item['id']}" not in self.deleted_cameras]
        self.update_channel_catalog()

    def update_channel_catalog(self, registrations=None):
        commit_catalog = None
        if registrations is None:
            registrations = self.registrations
        else:
            def commit_catalog():
                save_registrations(self.enrollment_path, registrations)

        excluded_static = self.deleted_cameras | {key for item in registrations for key in item.get("replacesStatic", ())}
        entries = {channel_id: entry for channel_id, entry in self.static_entries.items()
                   if static_camera_key(channel_id, entry) not in excluded_static}
        old_entries = getattr(self, "entries", {})
        for registration in registrations:
            app = registration["details"]["app"]
            template = self.enrollment_templates.get(app, registration["source"])
            for entry in registered_channels(registration, template):
                if entry["id"] in entries:
                    raise ValueError("Duplicate registered camera channel")
                if registration.get("addedAt"):
                    entry["addedAt"] = registration["addedAt"]
                previous = old_entries.get(entry["id"])
                entries[entry["id"]] = previous if previous == entry else entry
        camera_groups = self._camera_channel_groups(entries)
        with self.lock:
            self.status_store.configure_camera_groups({
                camera_id: channels for camera_id, channels in camera_groups.items() if len(channels) > 1
            }, commit_catalog=commit_catalog)
            self.registrations = registrations
            self.camera_groups = camera_groups
            self.camera_id_by_channel = {channel_id: camera_id for camera_id, channels in camera_groups.items()
                                         for channel_id in channels}
            self.camera_labels = {camera_id: self._camera_label(channels, entries)
                                  for camera_id, channels in camera_groups.items()}
            self.tag_key_by_camera = {
                camera_id: hashlib.sha256(json.dumps(camera_device_key(camera_id, entries[camera_id])).encode()).hexdigest()
                for camera_id in camera_groups
            }
            self.camera_by_tag_key = {key: camera_id for camera_id, key in self.tag_key_by_camera.items()}
            self.entries = entries
            if self.status_monitor is not None:
                self.status_monitor.entries = list(entries.values())

    def can_manage_cameras(self, viewer):
        return self.enrollment_path is not None and viewer in self.enrollment_managers

    def enrollment_apps(self, viewer):
        if not self.can_manage_cameras(viewer):
            return []
        return list(self.enrollment_templates)

    def verify_enrollment_video(self, entry, *, timeout=75):
        if camera_app(entry) == "yoosee":
            with contextlib.suppress(OSError):
                return verify_video(entry, self.ffmpeg, timeout=timeout)
            return None
        return verify_video(entry, self.ffmpeg, timeout=timeout, discover_channels=True)

    def _icsee_channel_layout(self, registration, channels, frame, other_sources=()):
        layout = [self._icsee_layout_entry(channel, index) for index, channel in enumerate(channels)]
        count = frame.channel_count if isinstance(frame, VideoSample) else None
        if len(layout) == 1 and not layout[0]["stackedLens"] and count in (1, None):
            first = channels[0]
            second_id = self._icsee_channel_id(registration["id"], 2, layout)
            layout = stacked_channel_layout(first, frame, second_id=second_id) or layout
        existing_sources = {lens["channel"] for lens in layout}.union(other_sources)
        for index in range(count or 0):
            if index not in existing_sources:
                layout.append({"id": self._icsee_channel_id(registration["id"], index + 1, layout),
                               "channel": index})
        for lens in layout:
            if (0 < lens["channel"] < (count or 0) and lens["id"] not in self.static_entries
                    and not lens.get("stackedLens")):
                # Some multi-lens cameras only expose the secondary inputs on the main stream.
                lens.setdefault("quality", "hd")
        return {**registration, "channelLayout": layout, "channelDiscoveryComplete": count is not None,
                "details": {**registration["details"], "channelCount": len({lens["channel"] for lens in layout})}}

    def _icsee_channel_id(self, camera_id, number, layout):
        candidate = f"{camera_id}-{number}"
        if (CHANNEL_ID.fullmatch(candidate) and candidate not in self.entries
                and all(item["id"] != candidate for item in layout)):
            return candidate
        return "cam-" + secrets.token_hex(12)

    @staticmethod
    def _icsee_layout_entry(entry, index):
        settings = entry["input"]
        return {"id": entry["id"], "channel": settings.get("channel", index),
                "stackedLens": entry.get("stackedLens"), "supportsPtz": entry.get("supportsPtz") is True,
                **({"quality": settings["quality"]} if "quality" in settings else {})}

    def retry_icsee_layouts(self):
        with self.lock:
            pending = [(item, self.entries[item["id"]]) for item in self.registrations
                       if item["details"]["app"] == "icsee" and not item.get("channelDiscoveryComplete")]
        for registration, first in pending:
            try:
                frame = self.verify_enrollment_video(first)
            except OSError:
                logging.warning("Não foi possível consultar os canais de uma câmera iCSee.")
                continue
            if not isinstance(frame, VideoSample):
                continue
            with self.enrollment_lock, self.lock:
                if not any(item is registration for item in self.registrations):
                    continue
                template = self.enrollment_templates.get("icsee", registration["source"])
                channels = registered_channels(registration, template)
                own_ids = {channel["id"] for channel in channels}
                group = self.camera_groups[self.camera_id_by_channel[first["id"]]]
                other_sources = {self.entries[channel]["input"].get("channel") for channel in group
                                 if channel not in own_ids}
                updated = self._icsee_channel_layout(registration, channels, frame, other_sources)
                if not updated["channelDiscoveryComplete"] and len(updated["channelLayout"]) == len(channels):
                    continue
                try:
                    self.update_channel_catalog([updated if item is registration else item for item in self.registrations])
                except (OSError, sqlite3.Error, ValueError):
                    logging.warning("Não foi possível salvar os canais de uma câmera iCSee.")
                    continue
                if self.entries[first["id"]].get("stackedLens") != first.get("stackedLens"):
                    self._stop_camera_streams((first["id"],))

    def retry_yoosee_layouts(self):
        with self.lock:
            pending = [(item, self.entries[item["id"]]) for item in self.registrations
                       if item["details"]["app"] == "yoosee" and not item.get("channelLayout")]
        for registration, entry in pending:
            frame = self.verify_enrollment_video(entry)
            if not frame:
                continue
            layout = stacked_channel_layout(entry, frame) or [{"id": entry["id"]}]
            with self.enrollment_lock, self.lock:
                if not any(item is registration for item in self.registrations):
                    continue
                updated = [{**item, "channelLayout": layout} if item is registration else item
                           for item in self.registrations]
                self.update_channel_catalog(updated)
                if len(layout) > 1:
                    self._stop_camera_streams((entry["id"],))

    def watch_camera_layouts(self):
        while True:
            for retry in (self.retry_icsee_layouts, self.retry_yoosee_layouts):
                try:
                    retry()
                except (OSError, sqlite3.Error, ValueError):
                    logging.warning("Não foi possível atualizar os canais cadastrados.")
            time.sleep(CAMERA_LAYOUT_RETRY_SECONDS)

    def _yoosee_catalog(self, viewer):
        if "yoosee" not in self.enrollment_apps(viewer):
            raise PlaybackError(403)
        try:
            return read_yoosee_catalog(self.yoosee_catalog_socket)
        except (OSError, ValueError, TypeError, KeyError):
            raise PlaybackError(503) from None

    def _registered_yoosee_cameras(self):
        with self.lock:
            entries = self.entries
        cameras = {}
        for channel_id, entry in entries.items():
            field, identifier = camera_device_key(channel_id, entry)
            if (field == "deviceId" and camera_app(entry) == "yoosee"
                    and identifier.isascii() and identifier.isdigit()):
                cameras.setdefault(identifier.lstrip("0"), channel_id)
        return cameras

    def list_yoosee_cameras(self, viewer):
        cameras = self._yoosee_catalog(viewer)
        registered = self._registered_yoosee_cameras()
        return {"cameras": [camera for camera in cameras if camera["deviceId"] not in registered]}

    def import_yoosee_camera(self, viewer, value):
        if "yoosee" not in self.enrollment_apps(viewer):
            raise PlaybackError(403)
        device_id = yoosee_device_id(value)
        if camera_id := self._registered_yoosee_cameras().get(device_id):
            return {"cameraId": camera_id}
        for camera in self._yoosee_catalog(viewer):
            if camera["deviceId"] == device_id:
                return self.add_camera(viewer, {**camera, "app": "yoosee"}, from_catalog=True)
        raise PlaybackError(404)

    def _enrollment_matches(self, app, field, identifier):
        for channel_id, entry in self.entries.items():
            kind, device = camera_device_key(channel_id, entry)
            if kind != field or camera_app(entry) != app:
                continue
            if app == "yoosee" and device.isascii() and device.isdigit():
                device = device.lstrip("0")
            if device.casefold() == identifier:
                yield self.camera_id_by_channel[channel_id]

    def _replacement_registration(self, viewer, candidate, token, previous_channels):
        details = candidate["details"]
        previous_registrations = [item for item in self.registrations if item["id"] in previous_channels]
        confirmed = json.dumps([viewer, details], sort_keys=True).encode()
        receipt = hashlib.sha256(confirmed + b"\n" + token.encode()).hexdigest() if token else None
        if receipt and any(item.get("replacementReceipt") == receipt for item in previous_registrations):
            return None
        revision = json.dumps([previous_channels, [item.get("replacementReceipt") for item in previous_registrations]])
        offer = hmac.new(self.replacement_secret, confirmed + b"\n" + revision.encode(), hashlib.sha256).hexdigest()
        if not token or not hmac.compare_digest(token, offer):
            raise PlaybackError(409, {"replacementToken": offer})
        candidate["id"] = previous_channels[0]
        candidate["replacementReceipt"] = receipt
        static_keys = {static_camera_key(channel, self.static_entries[channel])
                       for channel in previous_channels if channel in self.static_entries}
        static_keys.update(key for item in previous_registrations for key in item.get("replacesStatic", ()))
        if static_keys:
            candidate["replacesStatic"] = sorted(static_keys)
        if details["app"] == "icsee":
            layout = [self._icsee_layout_entry(self.entries[channel_id], index)
                      for index, channel_id in enumerate(previous_channels)]
            # The catalog's device identity is shared with existing tag assignments.
            cloud_id = self.entries[previous_channels[0]]["input"]["cloudId"]
            candidate["details"] = {**details, "cloudId": cloud_id}
            candidate["channelLayout"] = layout
        return candidate

    def add_camera(self, viewer, data, *, from_catalog=False):
        apps = self.enrollment_apps(viewer)
        if not apps:
            raise PlaybackError(403)
        details = enrollment_details(data)
        app = details["app"]
        if app not in apps:
            raise PlaybackError(403)
        field = "cloudId" if app == "icsee" else "deviceId"
        identifier = details[field].casefold()
        token = data.get("replacementToken")
        if token is not None and (not isinstance(token, str) or not re.fullmatch(r"[a-f0-9]{64}", token)):
            raise ValueError("invalid camera replacement confirmation")
        if not self.enrollment_lock.acquire(blocking=False):
            raise PlaybackError(429)
        try:
            duplicates = tuple(dict.fromkeys(self._enrollment_matches(app, field, identifier)))
            if duplicates and from_catalog:
                return {"cameraId": duplicates[0]}
            if len(duplicates) > 1 or (token and not duplicates):
                raise PlaybackError(409)
            template = self.enrollment_templates[app]
            source = {"command": template["command"]}
            if app == "icsee":
                source["input"] = {"tlsPins": template["input"]["tlsPins"]}
            registration = {"id": "cam-" + secrets.token_hex(12), "details": details, "source": source}
            previous_channels = self.camera_groups[duplicates[0]] if duplicates else ()
            if previous_channels:
                registration = self._replacement_registration(viewer, registration, token, previous_channels)
                if registration is None:
                    return {"cameraId": duplicates[0]}
            channels = registered_channels(registration, template)
            first = channels[0]
            frame = (self.verify_enrollment_video(first, timeout=YOOSEE_ENROLLMENT_PROBE_TIMEOUT_SECONDS)
                     if from_catalog else self.verify_enrollment_video(first))
            if not from_catalog and not frame:
                raise PlaybackError(422)
            if from_catalog and frame:
                registration["channelLayout"] = stacked_channel_layout(first, frame) or [{"id": first["id"]}]
            elif app == "icsee":
                registration = self._icsee_channel_layout(registration, channels, frame)
            registration["addedAt"] = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            registrations = [item for item in self.registrations if item["id"] not in previous_channels]
            registrations.append(registration)
            with self.lock:
                self.update_channel_catalog(registrations)
                if previous_channels:
                    self._stop_camera_streams(previous_channels)
                if not from_catalog:
                    with contextlib.suppress(sqlite3.Error):
                        self.status_store.update(first["id"], "online", checked_at=utc_text())
            return {"cameraId": registration["id"]}
        finally:
            self.enrollment_lock.release()

    def delete_camera(self, viewer, channel_id):
        if not self.can_manage_cameras(viewer):
            raise PlaybackError(403)
        if not isinstance(channel_id, str) or not CHANNEL_ID.fullmatch(channel_id):
            raise ValueError("invalid camera id")
        if not self.enrollment_lock.acquire(blocking=False):
            raise PlaybackError(429)
        try:
            with self.lock:
                camera_id = self.camera_id_by_channel.get(channel_id)
                if camera_id is None:
                    return {"deletedId": channel_id}
                channels = self.camera_groups[camera_id]
                removed_ids = {item["id"] for item in self.registrations if item["id"] in channels}
                keys = {static_camera_key(member, self.static_entries[member])
                        for member in channels if member in self.static_entries}
                keys.update(f"registered:{registration_id}" for registration_id in removed_ids)
                keys.update(key for item in self.registrations if item["id"] in removed_ids
                            for key in item.get("replacesStatic", ()))
                # The same physical device may have both configured and enrolled channels.
                self.status_store.delete_camera_keys(keys)
                self.deleted_cameras.update(keys)
                self.registrations = [item for item in self.registrations if item["id"] not in removed_ids]
                self.update_channel_catalog()
                self._stop_camera_streams(channels)
                if removed_ids:
                    # A failed credential-file cleanup cannot resurrect a deleted registration.
                    with contextlib.suppress(OSError):
                        save_registrations(self.enrollment_path, self.registrations)
                return {"deletedId": channel_id}
        finally:
            self.enrollment_lock.release()

    def _stop_camera_streams(self, channels):
        removed_streams = [key for key, stream in self.streams.items() if stream.channel in channels]
        self.recording_tokens = {key: value for key, value in self.recording_tokens.items() if key[1] not in channels}
        for stream in [self.streams.pop(key) for key in removed_streams]:
            with contextlib.suppress(OSError):
                stream.close()

    def authorize(self, authorization):
        scheme, _, token = authorization.partition(" ")
        if scheme.casefold() != "bearer" or not token or len(token) > 10000:
            raise PlaybackError(401)
        if not self.graph_slots.acquire(timeout=8):
            raise PlaybackError(429)
        try:
            identity = self.identity(token)
        except HTTPError as error:
            status = error.code if error.code in {401, 403} else 503
            raise PlaybackError(status) from None
        except (OSError, ValueError):
            # Microsoft Graph/network outages are transient service errors,
            # not evidence that the user's session or access was revoked.
            raise PlaybackError(503) from None
        finally:
            self.graph_slots.release()
        viewer = str(identity.get("id", "")).casefold()
        if identity.get("userType") != "Member" or viewer not in self.users:
            raise PlaybackError(403)
        return viewer

    def catalog(self):
        with self.lock:
            entries, groups, labels = self.entries, self.camera_groups, self.camera_labels
        channels = []
        for entry in entries.values():
            status = self.status_store.get(entry["id"])
            channel = {"id": entry["id"], "label": entry["label"],
                       "status": status["status"], "lastOnlineAt": status["lastOnlineAt"],
                       "supportsPtz": entry.get("supportsPtz") is True, "supportsQuality": True}
            if added_at := entry.get("addedAt"):
                channel["addedAt"] = added_at
            if app := camera_app(entry):
                channel["cameraApp"] = app
            channels.append(channel)
        by_id = {channel["id"]: channel for channel in channels}
        for camera_id, members in groups.items():
            if len(members) > 1:
                for channel_id in members:
                    by_id[channel_id].update(cameraGroup=camera_id, cameraLabel=labels[camera_id])
        return channels

    def camera_tags(self, viewer, action, data):
        if action == "create-tag":
            value = data.get("name")
            if not isinstance(value, str):
                raise ValueError("invalid tag name")
            name = unicodedata.normalize("NFC", value.strip())
            if VISUAL_BLANK.fullmatch(name) or len(name.encode("utf-16-le")) > 120:
                raise ValueError("invalid tag name")
            self.status_store.create_tag(viewer, name, name.casefold())
        elif action == "assign-tag":
            tag_id, channel_id, assigned = data.get("tagId"), data.get("cameraId"), data.get("assigned")
            if (type(tag_id) is not int or not 0 < tag_id <= 9_007_199_254_740_991
                    or not isinstance(channel_id, str) or not CHANNEL_ID.fullmatch(channel_id)
                    or type(assigned) is not bool):
                raise ValueError("invalid tag assignment")
            with self.lock:
                camera_id = self.camera_id_by_channel.get(channel_id)
                if camera_id is None or not self.status_store.assign_tag(
                    viewer, tag_id, self.tag_key_by_camera[camera_id], assigned,
                ):
                    raise PlaybackError(404)
        with self.lock:
            cameras_by_key = self.camera_by_tag_key
        return {"tags": [
            {"id": tag["id"], "name": tag["name"], "cameraIds": [
                cameras_by_key[key] for key in tag["cameraKeys"] if key in cameras_by_key
            ]}
            for tag in self.status_store.list_tags(viewer)
        ]}

    def camera_visuals(self, viewer, action, data):
        if action == "list-visuals":
            # Older clients reject the entire list if a visual has more than eight channels.
            max_camera_ids = data.get("maxCameraIds", 8)
            if type(max_camera_ids) is not int or max_camera_ids < 1:
                raise ValueError("invalid visual camera limit")
            visuals = self.status_store.list_visuals(viewer)
            return {"visuals": [visual for visual in visuals if len(visual["cameraIds"]) <= max_camera_ids]}

        visual_id = data.get("id")
        if action == "delete-visual":
            if not isinstance(visual_id, str) or not VISUAL_ID.fullmatch(visual_id):
                raise ValueError("invalid visual id")
            self.status_store.delete_visual(viewer, visual_id)
            return {"deletedId": visual_id}

        if action == "edit-visual-cameras":
            if not isinstance(visual_id, str) or not VISUAL_ID.fullmatch(visual_id):
                raise ValueError("invalid visual id")
            camera_revision = data.get("cameraRevision")
            if type(camera_revision) is not int or not 0 <= camera_revision <= MAX_CAMERA_REVISION:
                raise ValueError("invalid visual camera revision")
            camera_ids = visual_camera_ids(data.get("cameraIds"))
            previous_camera_ids = visual_camera_ids(data.get("previousCameraIds"))
            added_camera_ids = set(camera_ids).difference(previous_camera_ids)
            try:
                visual = self.status_store.edit_visual_cameras(
                    viewer, visual_id, camera_ids, previous_camera_ids, camera_revision,
                    additions_available=added_camera_ids.issubset(self.entries),
                )
            except VisualRevisionConflict:
                raise PlaybackError(409) from None
            if visual is None:
                raise PlaybackError(404)
            return {"visual": visual}

        name = visual_name(data.get("name"))
        if action == "rename-visual":
            if not isinstance(visual_id, str) or not VISUAL_ID.fullmatch(visual_id):
                raise ValueError("invalid visual id")
            previous_name = visual_name(data.get("previousName"))
            visual = self.status_store.rename_visual(viewer, visual_id, name, previous_name)
            if visual is None:
                raise PlaybackError(404)
            if visual["name"] != name:
                raise PlaybackError(409)
            return {"visual": visual}

        camera_ids = visual_camera_ids(data.get("cameraIds"))

        if action == "import-visual":
            occurrence = data.get("occurrence")
            if type(occurrence) is not int or not 0 <= occurrence <= 9_007_199_254_740_991:
                raise ValueError("invalid visual occurrence")
            legacy = json.dumps([name, camera_ids, occurrence]).encode("ascii")
            visual_id = hashlib.sha256(legacy).hexdigest()
        elif (not isinstance(visual_id, str) or len(visual_id) != 32 or not VISUAL_ID.fullmatch(visual_id)
              or any(item not in self.entries for item in camera_ids)):
            raise ValueError("invalid new visual")
        visual = self.status_store.create_visual(viewer, visual_id, name, camera_ids)
        if visual is None:
            if action == "import-visual":
                # Older clients need a valid receipt before clearing their local migration queue.
                return {"deletedId": visual_id, "visual": {
                    "id": visual_id, "name": name, "cameraIds": camera_ids, "cameraRevision": 0,
                }}
            raise PlaybackError(410)
        return {"visual": visual}

    def camera_status_events(self, after=None):
        if after is None:
            return self.status_store.event_baseline()
        result = self.status_store.events_after(after, limit=100)
        with self.lock:
            camera_ids, labels = self.camera_id_by_channel, self.camera_labels
        events = []
        for event in result["events"]:
            camera_id = camera_ids.get(event["channelId"])
            if camera_id is not None:
                events.append({**event, "channelId": camera_id, "label": labels[camera_id]})
        return {"events": events, "cursor": result["cursor"], "generation": result["generation"]}

    @staticmethod
    def _camera_channel_groups(entries):
        by_device = {}
        for channel_id, entry in entries.items():
            by_device.setdefault(camera_device_key(channel_id, entry), []).append(channel_id)
        # Only the first public channel ID leaves the gateway.
        return {channels[0]: tuple(channels) for channels in by_device.values()}

    @staticmethod
    def _camera_label(channels, entries):
        labels = (entries[channel_id].get("label") for channel_id in channels)
        label = next((name.strip() for name in labels if isinstance(name, str) and name.strip()), "Câmera")
        return CHANNEL_LABEL_SUFFIX.sub("", label).strip() or label

    def start_status_monitor(self):
        if self.status_monitor is None:
            self.status_monitor = CameraStatusMonitor(
                self.entries, self.status_store, icsee_channel_query=self.probe_icsee_channel,
                icsee_live_query=self.icsee_live_channel_status,
            )
        return self.status_monitor.start()

    def _mark_live_channel_online(self, channel):
        self.status_store.update(channel, "online", checked_at=utc_text())
        entry = self.entries.get(channel)
        if isinstance(entry, dict) and is_icsee_entry(entry):
            channel_key = "icsee-channel:" + hashlib.sha256(channel.encode("utf-8")).hexdigest()
            self.status_store.reset_source_misses(channel_key)

    def _icsee_live_channel_status_locked(self, channel):
        related = {channel}
        entry = self.entries[channel]
        if entry.get("stackedLens"):
            source_channel = entry["input"].get("channel")
            related.update(other for other in self.camera_groups[self.camera_id_by_channel[channel]]
                           if self.entries[other].get("stackedLens")
                           and self.entries[other]["input"].get("channel") == source_channel)
        existing = [stream for stream in self.streams.values()
                    if stream.channel in related and stream.mode == "live"]
        if not existing:
            return None
        return "online" if any(stream.ready_to_play() for stream in existing) else "unknown"

    def icsee_live_channel_status(self, entry):
        channel = entry.get("id") if isinstance(entry, dict) else None
        with self.lock:
            if not isinstance(channel, str) or self.entries.get(channel) is not entry:
                return "unknown"
            self.expire()
            return self._icsee_live_channel_status_locked(channel)

    def probe_icsee_channel(self, entry):
        channel = entry.get("id") if isinstance(entry, dict) else None
        probe_key = (STATUS_PROBE_VIEWER, channel, True)
        with self.lock:
            if not isinstance(channel, str) or self.entries.get(channel) is not entry:
                return "unknown"
            self.expire()
            live_state = self._icsee_live_channel_status_locked(channel)
            if live_state is not None:
                return live_state
            if self.query_active or len(self.streams) >= MAX_STREAMS - 1:
                return "unknown"
            # A status check only needs evidence of video. Do not decode, scale or re-encode it.
            probe_entry = {**entry, "input": {**entry.get("input", {}), "statusProbe": True}}
            stream = Stream(probe_entry, self.ffmpeg, STATUS_PROBE_VIEWER, preview=True, direct=True)
            try:
                # launch() sets startup_deadline before both subprocess handles
                # exist. Keep expire()/reap() out until launch has completed.
                stream.launch()
            except (OSError, ValueError, subprocess.SubprocessError):
                stream.close()
                return "unknown"
            self.streams[probe_key] = stream

        try:
            deadline = time.monotonic() + STATUS_CHANNEL_PROBE_TIMEOUT_SECONDS
            while True:
                with self.lock:
                    if self.streams.get(probe_key) is not stream:
                        return "unknown"
                    now = time.monotonic()
                    stream.last_request = now
                    if not stream.alive():
                        return "unknown"
                    if stream.ready_to_play():
                        return "online"
                    if now >= deadline:
                        # A single stalled relay/startup is inconclusive. The
                        # monitor requires another independent two-hour check.
                        return "no_video"
                time.sleep(0.5)
        except (OSError, ValueError, subprocess.SubprocessError):
            return "unknown"
        finally:
            with self.lock:
                if self.streams.get(probe_key) is stream:
                    del self.streams[probe_key]
            stream.close()

    def recordings(self, channel, viewer, day, hour=None):
        if not isinstance(channel, str) or not (entry := self.entries.get(channel)):
            raise PlaybackError(404)
        try:
            if not isinstance(day, str) or date.fromisoformat(day).isoformat() != day:
                raise ValueError()
        except ValueError:
            raise PlaybackError(400) from None
        if hour is not None and (not isinstance(hour, str) or not re.fullmatch(r"0[0-9]|1[0-9]|2[0-3]", hour)):
            raise PlaybackError(400)
        if not self.query_slots.acquire(blocking=False):
            raise PlaybackError(429)
        try:
            with self.lock:
                if self.entries.get(channel) is not entry:
                    raise PlaybackError(404)
                self.expire()
                if len(self.streams) == 2:
                    self._release_idle_single()
                if len(self.streams) > 1:
                    raise PlaybackError(429)
                self.query_active = True
            params = {**entry.get("input", {}), "operation": "recordings", "day": day}
            if hour is not None:
                params["hour"] = int(hour)
            result = subprocess.run(entry["command"], input=json.dumps(params).encode() + b"\n",
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60)
            if result.returncode or len(result.stdout) > 262144:
                raise PlaybackError(503)
            rows = json.loads(result.stdout)
            if not isinstance(rows, list) or len(rows) > 512:
                raise PlaybackError(503)
            safe = []
            with self.lock:
                if self.entries.get(channel) is not entry:
                    raise PlaybackError(404)
                now = time.monotonic()
                self.recording_tokens = {k: v for k, v in self.recording_tokens.items() if v[0] > now}
                if len(self.recording_tokens) > 1536:
                    self.recording_tokens.clear()
                for row in rows:
                    if not isinstance(row, dict) or not all(isinstance(row.get(k), str) for k in ("start_time", "end_time", "file_name")):
                        continue
                    token = secrets.token_urlsafe(16)
                    self.recording_tokens[(viewer, channel, token)] = (now + 600, row)
                    safe.append({"id": token, "start": row["start_time"], "end": row["end_time"]})
            return safe
        except (OSError, ValueError, subprocess.TimeoutExpired):
            raise PlaybackError(503) from None
        finally:
            with self.lock:
                self.query_active = False
            self.query_slots.release()

    def recording_entry(self, channel, viewer, token):
        if not isinstance(channel, str) or not isinstance(token, str) or len(token) > 48:
            raise PlaybackError(404)
        with self.lock:
            item = self.recording_tokens.get((viewer, channel, token))
            if not item or item[0] < time.monotonic():
                raise PlaybackError(404)
            return dict(item[1])

    def move(self, channel, viewer, direction, *, path=None):
        if not isinstance(channel, str) or not isinstance(direction, str) or direction not in {"up", "down", "left", "right"}:
            raise PlaybackError(400)
        if path is not None and (not isinstance(path, str) or not path.endswith(".m3u8") or not MEDIA_ROUTE.fullmatch(path)):
            raise PlaybackError(400)
        if self.entries.get(channel, {}).get("supportsPtz") is not True:
            raise PlaybackError(404)
        with self.lock:
            self.expire()
            active = [(profile, item) for profile in (True, False, *LIVE_QUALITY_LIMITS)
                      if (item := self.streams.get((viewer, channel, profile))) and item.mode == "live"
                      and item.startup_deadline is not None and item.alive() and (path is None or item.path == path)]
            if path is None and any(profile in LIVE_QUALITY_LIMITS for profile, _ in active):
                active.sort(key=lambda candidate: candidate[1].last_request, reverse=True)
            stream = active[0][1] if active else None
            if stream is None:
                raise PlaybackError(404)
            try:
                stream.control(direction)
            except (OSError, BrokenPipeError):
                raise PlaybackError(503) from None

    def _stream_key(self, channel, viewer, codecs, quality=None):
        entry = self.entries[channel]
        direct = not entry.get("stackedLens") and entry["format"] in codecs
        return viewer, channel, quality or direct

    @staticmethod
    def _renew_live_capability(stream, now):
        if stream.mode == "live" and now >= stream.expires:
            stream.capability = secrets.token_urlsafe(32)
            stream.expires = now + PLAYBACK_URL_SECONDS

    def renew_live(self, paths, viewer):
        if (not isinstance(paths, list) or not 1 <= len(paths) <= MAX_STREAMS
                or not all(isinstance(path, str) and path.endswith(".m3u8") and MEDIA_ROUTE.fullmatch(path)
                           for path in paths)):
            raise PlaybackError(400)
        with self.lock:
            self.expire()
            now = time.monotonic()
            for stream in self.streams.values():
                idle_seconds = PREVIEW_IDLE_SECONDS if stream.preview else IDLE_SECONDS
                if (stream.viewer == viewer and stream.mode == "live" and stream.has_video
                        and now < stream.expires and now - stream.last_request <= idle_seconds
                        and stream.path in paths):
                    # Renew access without keeping an abandoned encoder alive.
                    stream.expires = now + PLAYBACK_URL_SECONDS

    def _open_stream(self, key, *, recording=None, preview=False):
        viewer, channel, profile = key
        quality = profile if profile in LIVE_QUALITY_LIMITS else None
        entry = dict(self.entries[channel])
        if recording is not None:
            entry["input"] = {**entry.get("input", {}), "operation": "playback", "recording": recording}
        elif quality == "fhd" and camera_app(entry) == "icsee":
            entry["input"] = {**entry.get("input", {}), "quality": "hd"}
        try:
            if entry.get("stackedLens") and recording is None:
                # A physical input may itself have more than one native channel.
                camera_id = self.camera_id_by_channel[channel]
                native_channel = entry.get("input", {}).get("channel")
                physical = (viewer, camera_id, native_channel, quality)
                # Either lens can open the shared encoder first. Use the PTZ setting
                # of the whole capture while enforcing controls on the requested lens.
                entry["supportsPtz"] = any(
                    sibling.get("stackedLens") and sibling.get("supportsPtz") is True
                    and sibling.get("input", {}).get("channel") == native_channel
                    for sibling in (self.entries[c] for c in self.camera_groups[camera_id])
                )
                stream = StackedLensStream(entry, self.ffmpeg, viewer, preview=preview,
                                           pool=self.lens_captures, key=physical, quality=quality)
            else:
                stream = Stream(entry, self.ffmpeg, viewer, preview=preview, direct=profile is True, quality=quality)
        except OSError:
            raise PlaybackError(503) from None
        self.streams[key] = stream
        return stream

    @staticmethod
    def _is_warm_single(stream, now):
        return (IDLE_SECONDS < now - stream.last_request <= SINGLE_REOPEN_SECONDS
                and not stream.preview and stream.mode == "live" and stream.has_video)

    def _release_idle_single(self, protected=()):
        now = time.monotonic()
        key = next((key for key, stream in self.streams.items()
                    if key not in protected and self._is_warm_single(stream, now)), None)
        if key is None:
            return False
        self.streams.pop(key).close()
        return True

    def _quality_replacement_key(self, key, path):
        if not isinstance(path, str):
            return None
        viewer, channel, profile = key
        return next((previous_key for previous_key, previous in self.streams.items()
                     if previous_key[:2] == (viewer, channel) and previous_key != key
                     and (profile in LIVE_QUALITY_LIMITS or previous_key[2] in LIVE_QUALITY_LIMITS)
                     and previous.mode in ("live", "playback") and previous.path == path), None)

    def _replace_idle_preview(self, key, path):
        viewer, channel, direct = key
        previous_key = viewer, channel, True
        previous = self.streams.get(previous_key)
        if direct or not previous or not previous.preview or previous.mode != "live" or previous.path != path:
            return None
        return self._replace_idle_stream(previous_key)

    def _replace_idle_stream(self, key):
        previous = self.streams[key]
        # A reused stream may be playing in another tab or device of this account.
        if previous.shared:
            return None
        remaining = STREAM_REPLACEMENT_GRACE_SECONDS - (time.monotonic() - previous.last_request)
        if remaining > 0:
            return math.ceil(remaining * 1000)
        self.streams.pop(key).close()
        return 0

    def _reserve_stream_slot(self, key, replace_path, protected=(), *, decoder_fallback=False):
        """Return 0 for an available slot, a delay for a handoff, or None when busy."""
        if previous_key := self._quality_replacement_key(key, replace_path):
            retry = self._replace_idle_stream(previous_key)
            if retry is not None:
                return retry
            # The previous stream is shared. Use a spare slot when available.
            return 0 if len(self.streams) < MAX_STREAMS else None
        if len(self.streams) < MAX_STREAMS or self._release_idle_single(protected):
            return 0
        if decoder_fallback and isinstance(replace_path, str):
            return self._replace_idle_preview(key, replace_path)
        return None

    @staticmethod
    def _stale_reconnect(stream, previous_path):
        return (isinstance(previous_path, str) and stream.path == previous_path
                and stream.stalled_live(time.monotonic(), LIVE_HANDOFF_STALE_SECONDS))

    def start_grid(self, channels, viewer, *, codecs=(), replace_path=None, quality=None):
        if (not isinstance(channels, list) or not 1 <= len(channels) <= MAX_STREAMS
                or not all(isinstance(channel, str) for channel in channels)
                or len(set(channels)) != len(channels) or (quality is not None and quality not in tuple(LIVE_QUALITY_LIMITS))):
            raise PlaybackError(400)
        with self.lock:
            if any(channel not in self.entries for channel in channels):
                raise PlaybackError(400)
            self.expire()
            if self.query_active:
                raise PlaybackError(429)
            paths = {}
            busy = []
            retry_after = None
            requested = {channel: self._stream_key(channel, viewer, codecs, quality) for channel in channels}
            for channel, key in requested.items():
                stream = self.streams.get(key)
                if stream and (stream.mode != "live"
                               or (len(channels) == 1 and self._stale_reconnect(stream, replace_path))):
                    del self.streams[key]
                    stream.close()
                    stream = None
                if stream is None:
                    slot = self._reserve_stream_slot(key, replace_path if len(channels) == 1 else None,
                                                     requested.values(), decoder_fallback=True)
                    if slot != 0:
                        retry_after = slot
                        busy.append(channel)
                        continue
                    try:
                        stream = self._open_stream(key, preview=True)
                    except PlaybackError:
                        continue
                elif len(channels) != 1 or replace_path != stream.path:
                    stream.shared = True
                now = time.monotonic()
                self._renew_live_capability(stream, now)
                stream.last_request = now
                paths[channel] = stream.path
            if not paths and busy and retry_after is None:
                raise PlaybackError(429)
            result = {"paths": paths, "busy": busy}
            if retry_after:
                result["retryAfterMs"] = retry_after
            return result

    def start(self, channel, viewer, recording=None, *, codecs=(), replace_path=None, quality=None):
        if quality is not None and (quality not in tuple(LIVE_QUALITY_LIMITS) or recording is not None):
            raise PlaybackError(400)
        with self.lock:
            if not isinstance(channel, str) or channel not in self.entries:
                raise PlaybackError(404)
            self.expire()
            key = self._stream_key(channel, viewer, codecs if recording is None else (), quality)
            stream = self.streams.get(key)
            if recording is not None and isinstance(replace_path, str):
                recording_key = viewer, channel, "recording"
                separate = self.streams.get(recording_key)
                if separate and separate.path == replace_path:
                    key, stream = recording_key, separate
                elif stream and stream.mode == "live" and self._quality_replacement_key(key, replace_path):
                    # An explicit live stream has its own slot. Preserve the other live stream.
                    if separate:
                        raise PlaybackError(429)
                    key, stream = recording_key, None
            desired = "playback" if recording is not None else "live"
            replace = stream and (stream.mode != desired or desired == "playback"
                                  or self._stale_reconnect(stream, replace_path))
            if self.query_active and (not stream or replace):
                raise PlaybackError(429)
            if replace:
                stream.close()
                del self.streams[key]
                stream = None
            if not stream:
                slot = self._reserve_stream_slot(key, replace_path)
                if slot != 0:
                    raise PlaybackError(429, {"retryAfterMs": slot} if slot else None)
                stream = self._open_stream(key, recording=recording)
            elif replace_path != stream.path:
                stream.shared = True
            if stream.startup_deadline is None:
                self._launch_preview(stream)
            stream.last_request = time.monotonic()
            self._renew_live_capability(stream, stream.last_request)
        deadline = time.monotonic() + START_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            with self.lock:
                if self.streams.get(key) is not stream or not stream.alive():
                    raise PlaybackError(503)
                stream.last_request = time.monotonic()
                if stream.ready_to_play():
                    if stream.mode == "live":
                        self._mark_live_channel_online(channel)
                    return stream.path
            time.sleep(0.25)
        with self.lock:
            if self.streams.get(key) is stream:
                del self.streams[key]
                stream.close()
        raise PlaybackError(503)

    def _find_stream(self, capability):
        self.expire()
        now = time.monotonic()
        stream = next((item for item in self.streams.values()
                       if now < item.expires and secrets.compare_digest(item.capability, capability)), None)
        if not stream:
            raise PlaybackError(404)
        return stream

    def _launch_preview(self, stream):
        try:
            stream.launch()
        except OSError:
            del self.streams[(stream.viewer, stream.channel, stream.quality or stream.direct)]
            raise PlaybackError(503) from None

    def preview_ready(self, capability, playlist=None):
        with self.lock:
            stream = self._find_stream(capability)
            if playlist is not None and playlist != stream.playlist:
                raise PlaybackError(404)
            stream.last_request = time.monotonic()
            if stream.startup_deadline is None:
                now = stream.last_request
                pending = [item for item in self.streams.values()
                           if item.started_at is not None and not item.ready()]
                active = sum(now - item.started_at < SLOW_PREVIEW_SECONDS for item in pending)
                if active >= MAX_STARTING_PREVIEWS or len(pending) >= MAX_STARTING_WITH_SLOW_PREVIEWS:
                    return False
                self._launch_preview(stream)
            ready = stream.ready_to_play()
            now = time.monotonic()
            stream.last_request = now
            if ready and stream.mode == "live":
                self._mark_live_channel_online(stream.channel)
            return ready

    def get(self, capability, filename):
        with self.lock:
            stream = self._find_stream(capability)
            stream.last_request = time.monotonic()
        # A slow segment read should not hold up readers of other streams.
        try:
            return stream.read(filename)
        except FileNotFoundError:
            raise PlaybackError(404) from None

    def expire(self, *, check_progress=False):
        now = time.monotonic()
        warm = max((stream for stream in self.streams.values()
                    if self._is_warm_single(stream, now) and stream.alive()),
                   key=lambda stream: stream.last_request, default=None)
        for key, stream in list(self.streams.items()):
            idle_seconds = PREVIEW_IDLE_SECONDS if stream.preview else IDLE_SECONDS
            # Expired media URLs stop working immediately. A live source can stay
            # within the normal idle window so authorized viewers can reuse it.
            expired = now >= stream.expires and (stream.mode != "live" or not stream.has_video)
            if ((stream is not warm and now - stream.last_request > idle_seconds)
                    or expired or not stream.alive()
                    or (stream.preview and stream.startup_deadline is not None
                        and now >= stream.startup_deadline and not stream.ready())
                    or (check_progress and stream.stalled_live(now))):
                del self.streams[key]
                stream.close()

    def reap(self):
        while True:
            time.sleep(2)
            with self.lock:
                self.expire(check_progress=True)


def handler_for(gateway):
    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(10)

        def log_message(self, *_args):
            # The media path carries a temporary playback capability.
            return

        def send(self, status, payload=b"", mime="application/json"):
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            origin = self.headers.get("Origin")
            if origin in gateway.origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                if self.command == "OPTIONS":
                    self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
                    self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.end_headers()
            with contextlib.suppress(BrokenPipeError, ConnectionResetError):
                self.wfile.write(payload)

        def do_OPTIONS(self):
            allowed_path = self.path == CATALOG or MEDIA_ROUTE.fullmatch(self.path)
            self.send(204 if allowed_path and self.headers.get("Origin") in gateway.origins else 403)

        def do_POST(self):
            if self.path != CATALOG:
                self.send(404)
                return
            if self.headers.get("Origin") and self.headers["Origin"] not in gateway.origins:
                self.send(403)
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_VISUAL_EDIT_REQUEST_BYTES:
                    raise ValueError("request size")
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict):
                    raise ValueError("request type")
                action = data.get("action")
                if (not isinstance(action, str)
                        or (size > 1024 and action not in LARGE_REQUEST_ACTIONS)
                        or (size > 2048 and action != "edit-visual-cameras")):
                    raise ValueError("invalid action or request size")
                viewer = gateway.authorize(self.headers.get("Authorization", ""))
                offered = data.get("codecs")
                codecs = tuple(codec for codec in ("h264", "hevc")
                               if isinstance(offered, list) and codec in offered)
                quality = data.get("quality")
                if action in ("play", "play-grid") and "quality" in data and quality not in tuple(LIVE_QUALITY_LIMITS):
                    raise ValueError("invalid live quality")
                if data.get("action") == "list":
                    result = {"channels": gateway.catalog()}
                    if gateway.can_manage_cameras(viewer):
                        result["canDeleteCamera"] = True
                    if apps := gateway.enrollment_apps(viewer):
                        result["enrollmentApps"] = apps
                        if "yoosee" in apps and gateway.yoosee_share_account:
                            result["yooseeShareAccount"] = gateway.yoosee_share_account
                elif action == "list-yoosee-cameras":
                    result = gateway.list_yoosee_cameras(viewer)
                elif action == "import-yoosee-camera":
                    result = gateway.import_yoosee_camera(viewer, data.get("deviceId"))
                elif action == "add-camera":
                    result = gateway.add_camera(viewer, data)
                elif action == "delete-camera":
                    result = gateway.delete_camera(viewer, data.get("cameraId"))
                elif action in VISUAL_ACTIONS:
                    result = gateway.camera_visuals(viewer, action, data)
                elif action in TAG_ACTIONS:
                    result = gateway.camera_tags(viewer, action, data)
                elif data.get("action") == "status-events":
                    after = data.get("after")
                    if after is not None and (type(after) is not int or after < 0 or after > 9_007_199_254_740_991):
                        raise ValueError("invalid status cursor")
                    result = gateway.camera_status_events(after)
                elif data.get("action") == "play":
                    result = {"path": gateway.start(data.get("channelId"), viewer, codecs=codecs,
                                                    replace_path=data.get("replacePath"), quality=quality)}
                elif data.get("action") == "play-grid":
                    result = gateway.start_grid(data.get("channelIds"), viewer, codecs=codecs,
                                                replace_path=data.get("replacePath"), quality=quality)
                elif action == "renew-live":
                    gateway.renew_live(data.get("paths"), viewer)
                    result = {}
                elif data.get("action") == "move":
                    gateway.move(data.get("channelId"), viewer, data.get("direction"), path=data.get("path"))
                    result = {"accepted": True}
                elif data.get("action") == "recordings":
                    result = {"recordings": gateway.recordings(data.get("channelId"), viewer, data.get("day"), data.get("hour"))}
                elif data.get("action") == "play-recording":
                    channel = data.get("channelId")
                    record = gateway.recording_entry(channel, viewer, data.get("recordingId"))
                    result = {"path": gateway.start(channel, viewer, record, replace_path=data.get("replacePath"))}
                else:
                    raise ValueError("invalid action")
                self.send(200, json.dumps(result).encode())
            except PlaybackError as error:
                self.send(error.status, json.dumps(error.payload).encode() if error.payload else b"")
            except (sqlite3.Error, OSError):
                self.send(503)
            except (ValueError, UnicodeError):
                self.send(400)

        def do_GET(self):
            path, separator, query = self.path.partition("?")
            route = MEDIA_ROUTE.fullmatch(path)
            if not route or (separator and (query != "ready=1" or not route[2].endswith(".m3u8"))):
                self.send(404)
                return
            try:
                token, filename = route.groups()
                if separator:
                    self.send(204 if gateway.preview_ready(token, filename) else 202)
                    return
                mime = ({".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t",
                         ".mp4": "video/mp4", ".m4s": "video/mp4"})[Path(filename).suffix]
                self.send(200, gateway.get(token, filename), mime)
            except PlaybackError as error:
                self.send(error.status)
    return Handler


class CameraHTTPServer(ThreadingHTTPServer):
    # A grid can request several HLS resources per camera at the same time.
    request_queue_size = 128


if __name__ == "__main__":
    config = json.loads(Path(os.environ["ENERGETICO_CAMERA_CONFIG"]).read_text(encoding="utf-8"))
    status_path = os.environ.get("ENERGETICO_CAMERA_STATUS_DB",
                                 "/var/lib/energetico-cameras/camera-status.sqlite3")
    gateway = Gateway(config, status_store=CameraStatusStore(status_path),
                      enrollment_path=Path(status_path).with_name("camera-enrollment.json"))
    gateway.start_status_monitor()
    threading.Thread(target=gateway.reap, daemon=True).start()
    threading.Thread(target=gateway.watch_camera_layouts, daemon=True).start()
    with CameraHTTPServer(("127.0.0.1", int(config.get("port", 8872))), handler_for(gateway)) as server:
        server.serve_forever()

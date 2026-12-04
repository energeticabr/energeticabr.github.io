"""Private registrations and source validation for the shared camera catalog."""

import contextlib
import json
import os
import re
import socket
import subprocess
import tempfile
import unicodedata
from typing import NamedTuple, Optional


class VideoSample(NamedTuple):
    width: int
    height: int
    pixels: bytes
    channel_count: Optional[int] = None


def yoosee_device_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,20}", value) or not 0 < int(value) < 2**64:
        raise ValueError("Invalid Yoosee ID")
    return str(int(value))


def read_yoosee_catalog(socket_path):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(22)
        connection.connect(socket_path)
        connection.sendall(b"CATALOG\n")
        with connection.makefile("rb") as stream:
            payload = stream.readline(1024 * 1024 + 1)
    if len(payload) > 1024 * 1024 or not payload.endswith(b"\n"):
        raise ValueError("Invalid Yoosee catalog response")
    cameras = json.loads(payload)
    if not isinstance(cameras, list):
        raise ValueError("Invalid Yoosee catalog response")
    result = []
    for camera in cameras:
        details = enrollment_details({"app": "yoosee", "label": camera["label"], "deviceId": camera["deviceId"]})
        result.append({"deviceId": details["deviceId"], "label": details["label"], "addedAt": camera["addedAt"]})
    return result


def enrollment_details(data):
    def text(field, limit, *, trim=True):
        value = data.get(field)
        if not isinstance(value, str):
            raise ValueError("Invalid camera field")
        value = unicodedata.normalize("NFC", value.strip()) if trim else value
        if len(value.encode("utf-16-le")) > 2 * limit or any(ord(char) < 32 for char in value):
            raise ValueError("Invalid camera field")
        return value

    app, label = data.get("app"), text("label", 100)
    if not label:
        raise ValueError("Missing camera name")
    if app == "icsee":
        cloud_id = text("cloudId", 64)
        username = text("username", 64, trim=False)
        password = text("password", 128, trim=False)
        if not re.fullmatch(r"[a-zA-Z0-9-]{4,64}", cloud_id) or not username.strip():
            raise ValueError("Invalid iCSee registration")
        return {"app": app, "label": label, "cloudId": cloud_id, "username": username,
                "password": password}
    if app == "yoosee":
        device = text("deviceId", 20)
        if not re.fullmatch(r"[0-9]{1,20}", device) or not 0 < int(device) < 2**64:
            raise ValueError("Invalid Yoosee ID")
        return {"app": app, "label": label, "deviceId": str(int(device))}
    raise ValueError("Unsupported camera application")


def registered_channels(registration, template):
    camera = registration["details"]
    camera_id, label = registration["id"], camera["label"]
    command = template["command"]
    if camera["app"] == "yoosee":
        layout = registration.get("channelLayout") or [{"id": camera_id}]
        return [{"id": lens["id"], "label": label if len(layout) == 1 else f"{label} · Canal {index + 1}",
                 "cameraApp": "yoosee", "format": "hevc", "command": command,
                 "input": {"deviceId": int(camera["deviceId"])},
                 **({"stackedLens": lens["stackedLens"]} if "stackedLens" in lens else {})}
                for index, lens in enumerate(layout)]
    settings = {key: camera[key] for key in ("cloudId", "username", "password")}
    settings["tlsPins"] = template["input"]["tlsPins"]
    if layout := registration.get("channelLayout"):
        return [{"id": lens["id"], "label": label if len(layout) == 1 else f"{label} · Canal {index + 1}",
                 "cameraApp": "icsee", "format": "auto", "command": command,
                 "input": {**settings, "channel": lens["channel"],
                           **({"quality": lens["quality"]} if "quality" in lens else {})},
                 "stackedLens": lens.get("stackedLens"), "supportsPtz": lens.get("supportsPtz", False)}
                for index, lens in enumerate(layout)]
    count = camera.get("channelCount", 1)
    return [
        {"id": camera_id if index == 0 else f"{camera_id}-{index + 1}",
         "label": label if count == 1 else f"{label} · Canal {index + 1}",
         "cameraApp": "icsee", "format": "auto", "command": command, "input": {**settings, "channel": index}}
        for index in range(count)
    ]


def save_registrations(path, registrations):
    # tempfile creates a private file in the state directory before the atomic rename.
    output = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                         prefix=".camera-enrollment-", delete=False)
    temporary = path.with_name(os.path.basename(output.name))
    try:
        with output:
            json.dump(registrations, output, ensure_ascii=False)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def stacked_channel_layout(entry, frame, *, second_id=None):
    # Supported dual-lens sources send two landscape 16:9 views in one
    # vertically stacked 8:9 frame. Check that the midpoint is a seam
    # between two populated images before assigning another channel.
    if not isinstance(frame, VideoSample) or not shows_stacked_views(frame):
        return None
    source = {}
    if "channel" in entry["input"]:
        source["channel"] = entry["input"]["channel"]
    return [
        {**source, "id": entry["id"], "stackedLens": "top", "supportsPtz": entry.get("supportsPtz") is True},
        {**source, "id": second_id or entry["id"] + "-2", "stackedLens": "bottom"},
    ]


def shows_stacked_views(frame):
    width, height, pixels = frame.width, frame.height, frame.pixels
    if min(width, height) < 48 or abs(width / height - 8 / 9) > 0.025:
        return False
    middle = height // 2
    columns = range(width // 16, width - width // 16, 2)

    def row_difference(y):
        above, below = (y - 2) * width, (y + 1) * width
        return sum(abs(pixels[above + x] - pixels[below + x]) for x in columns) / len(columns)

    def has_image(start, end):
        # Ignore overlays and a handful of encoding artifacts in otherwise blank views.
        values = sorted(pixels[y * width + x] for y in range(start + 4, end - 4, 3) for x in columns)
        return values[len(values) * 9 // 10] - values[len(values) // 10] >= 12

    neighbors = [row_difference(middle + offset) for offset in (-12, -8, -4, 4, 8, 12)]
    seam = max(row_difference(middle + offset) for offset in (-1, 0, 1))
    return (seam >= max(12, 1.45 * sum(neighbors) / len(neighbors))
            and has_image(0, middle) and has_image(middle, height))


def verify_video(entry, ffmpeg, *, timeout=75, discover_channels=False):
    """Decode a small grayscale sample of the first video frame, or return None."""
    diagnostic = tempfile.TemporaryFile() if discover_channels else contextlib.nullcontext()
    with diagnostic as metadata:
        return _verify_video(entry, ffmpeg, timeout, metadata)


def _verify_video(entry, ffmpeg, timeout, metadata):
    settings = {**entry["input"], "operation": "enroll"} if metadata else entry["input"]
    with subprocess.Popen(entry["command"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=metadata if metadata else subprocess.DEVNULL, close_fds=True) as source:
        try:
            source.stdin.write(json.dumps(settings).encode("utf-8") + b"\n")
            source.stdin.flush()
            input_format = [] if entry["format"] == "auto" else ["-f", entry["format"]]
            result = subprocess.run(
                [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1",
                 "-analyzeduration", "2000000", "-probesize", "262144", *input_format, "-i", "pipe:0",
                 "-map", "0:v:0", "-frames:v", "1", "-filter_threads", "1",
                 "-vf", "scale=w='min(iw,192)':h='min(ih,256)':force_original_aspect_ratio=decrease:flags=area",
                 "-c:v", "pgm", "-threads", "1", "-f", "image2pipe", "pipe:1"],
                stdin=source.stdout, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout,
                check=False,
            )
            if result.returncode == 0:
                match = re.match(rb"P5\s+(\d+)\s+(\d+)\s+255\n", result.stdout)
                if match:
                    width, height = (int(value) for value in match.groups())
                    pixels = result.stdout[match.end():]
                    if width > 0 and height > 0 and len(pixels) == width * height:
                        count = None
                        if metadata:
                            if source.poll() is None:
                                source.kill()
                                source.wait()
                            metadata.seek(0)
                            reported = re.findall(rb"^ENERGETICO_ICSEE_CHANNEL_COUNT=([1-9]\d{0,2})\r?$",
                                                  metadata.read(65536), re.MULTILINE)
                            if reported and int(reported[-1]) <= 256:
                                count = int(reported[-1])
                        return VideoSample(width, height, pixels, count)
        except (BrokenPipeError, subprocess.TimeoutExpired):
            return None
        finally:
            if source.poll() is None:
                with contextlib.suppress(ProcessLookupError):
                    source.kill()

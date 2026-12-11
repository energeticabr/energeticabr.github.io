import json
import subprocess
import sys
import unittest
from io import BufferedReader, BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from icsee_source import (
    LiveStartupError, discover_device_status, install_transport, read_motion_command,
    report_enrollment_channels, run_guarded_live_attempt, run_live_source,
)


class CaptureError(Exception):
    pass


class CameraSourceTest(unittest.TestCase):
    def test_live_tcp_timeout_is_shortened_only_for_a_selected_remote_relay(self):
        remote = ("1.1.1.1", 6611)
        dial = Mock(side_effect=TimeoutError)
        api = SimpleNamespace(
            _create_tcp_connection=dial,
            parse_agent_protocol_response=lambda payload: payload,
            LocalAgentTcpBindProxy=SimpleNamespace(start=Mock(), close=Mock()),
            LocalAgentSdkBindProxy=SimpleNamespace(start=Mock(), close=Mock()),
        )
        install_transport(api, {}, live=True)
        connect = api._create_tcp_connection
        with self.assertRaisesRegex(OSError, "Unexpected camera relay address"):
            connect(remote, 20)
        api.parse_agent_protocol_response({
            "error_num": 200, "agent_server_ip": remote[0], "agent_server_port": remote[1],
        })
        with self.assertRaises(LiveStartupError):
            connect(remote, 20)
        proxy = SimpleNamespace(local_host="127.0.0.1", local_port=8765)
        api.LocalAgentTcpBindProxy.start(proxy)
        with self.assertRaises(TimeoutError):
            connect(("127.0.0.1", 8765), 20)
        self.assertEqual([call.args for call in dial.call_args_list], [
            (remote, 5), (("127.0.0.1", 8765), 20),
        ])

    def test_retries_live_startup_once_after_a_transient_relay_failure(self):
        for first in ("failed relay negotiation", LiveStartupError()):
            with self.subTest(first=first):
                play = Mock(side_effect=[first, "receiving video"])
                stop = Mock()
                stop.is_set.return_value = False
                stop.wait.return_value = False
                result = run_live_source(
                    play, stop, can_reconnect=lambda: False, capture_error=CaptureError,
                    startup_failed=lambda result: result == "failed relay negotiation",
                )
                self.assertEqual(result, "receiving video")
                self.assertEqual(play.call_count, 2)

    def test_live_startup_recovery_does_not_retry_camera_login_errors(self):
        play = Mock(side_effect=CaptureError())
        stop = Mock()
        stop.is_set.return_value = False
        with self.assertRaises(CaptureError):
            run_live_source(
                play, stop, can_reconnect=lambda: False, capture_error=CaptureError,
                startup_failed=lambda result: True,
            )
        play.assert_called_once_with()

    def test_channel_discovery_uses_only_successful_device_login(self):
        def summarize(frame, **kwargs):
            return frame.payload

        api = SimpleNamespace(_summarize_tcp_frame=summarize, _frame_json_payload=lambda summary: summary)
        report = Mock()
        report_enrollment_channels(api, report)
        for cmd, payload in [
            (0x03FD, {"Ret": 100, "ChannelNum": 5}),
            (0x03E9, {"Ret": 203, "ChannelNum": 8}),
            (0x03E9, {"Ret": 100, "ChannelNum": True}),
            (0x03E9, {"Ret": 100}),
            (0x03E9, {"Ret": "100", "ChannelNum": "3"}),
        ]:
            self.assertIs(api._summarize_tcp_frame(SimpleNamespace(cmd=cmd, payload=payload)), payload)
        report.assert_called_once_with(3)

    def test_adapter_exits_after_the_source_ends_while_its_control_pipe_is_still_open(self):
        fixture = """
import sys
import threading
import time
from types import ModuleType, SimpleNamespace

import icsee_source

def module(name):
    result = ModuleType(name)
    sys.modules[name] = result
    return result

module("xmplayer")
core = module("xmplayer.core")
core.legacy_api = module("xmplayer.core.legacy_api")
core.legacy_api.RpsLiveChain = SimpleNamespace(run=lambda *args, **kwargs: None)
core.service = module("xmplayer.core.service")
core.service.MonitorCaptureError = RuntimeError
module("xmplayer.config")
module("xmplayer.config.loader").load_monitor_config = lambda: SimpleNamespace(max_frames=1024)
module("xmplayer.media")
module("xmplayer.media.live_hevc").LiveXStreamHevcAssembler = SimpleNamespace

received = threading.Event()
directions = []
class Queue:
    def enqueue_pulse(self, direction, **kwargs):
        directions.append(direction)
        if len(directions) == 2:
            received.set()
core.ptz = module("xmplayer.core.ptz")
core.ptz.PtzCommandQueue = Queue
core.ptz.build_opptz_payload = lambda command, session_id, *, channel=0: channel

def end_source(config, **kwargs):
    assert received.wait(3)
    assert core.ptz.build_opptz_payload("DirectionUp", 1) == 2
    assert config.max_frames == icsee_source.LIVE_TRANSPORT_FRAME_LIMIT
    print(",".join(directions), file=sys.stderr, flush=True)
    time.sleep(0.1)
core.service.run_monitor_live_stream = end_source

icsee_source.install_transport = lambda *args, **kwargs: None
icsee_source.main()
"""
        settings = {"cloudId": "fixture", "channel": 2, "tlsPins": {}, "username": "", "password": ""}
        frames = [settings, {"move": "left"}, {"move": "right"}]
        pipe_data = b"".join(json.dumps(frame).encode() + b"\n" for frame in frames)
        child = subprocess.Popen([sys.executable, "-B", "-c", fixture],
                                 cwd=Path(__file__).parent, stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        with child:
            try:
                child.stdin.write(pipe_data)
                child.stdin.flush()
                status = child.wait(timeout=8)
                errors = child.stderr.read().decode(errors="replace")
                self.assertEqual(status, 0, errors)
                self.assertEqual(errors.strip(), "left,right")
            finally:
                if child.poll() is None:
                    child.kill()

    def test_motion_reader_keeps_commands_prefetched_with_the_initial_settings_line(self):
        stream = BufferedReader(BytesIO(b'{"cloudId":"AB12345678"}\n{"move":"left"}\n'))
        self.assertEqual(stream.readline(), b'{"cloudId":"AB12345678"}\n')
        ptz = Mock()
        self.assertTrue(read_motion_command(stream, ptz))
        ptz.enqueue_pulse.assert_called_once_with("left", speed=4, hold=0.35)
        self.assertFalse(read_motion_command(stream, ptz))

    def test_motion_reader_rejects_oversized_commands_and_stops(self):
        stream = BufferedReader(BytesIO(b"x" * 16385 + b"\n"))
        self.assertFalse(read_motion_command(stream, Mock()))

    def test_status_discovery_uses_cloud_id_without_authenticating_or_starting_video(self):
        codes = object()
        client = Mock()
        client.auth_codes.return_value = codes
        client.discover_status.return_value = SimpleNamespace(status="Offline")
        self.assertEqual(discover_device_status("AB12345678", client), "Offline")
        client.auth_codes.assert_called_once_with("AB12345678")
        client.discover_status.assert_called_once_with(codes)

    def test_status_discovery_rejects_unknown_provider_states(self):
        client = Mock()
        client.auth_codes.return_value = object()
        client.discover_status.return_value = SimpleNamespace(status="Maybe")
        with self.assertRaises(ValueError):
            discover_device_status("AB12345678", client)

    def test_live_reopens_after_each_capture_that_produced_video(self):
        for first in ("finished", CaptureError()):
            with self.subTest(first=first):
                play = Mock(side_effect=[first, "another_capture_ended", "no_video"])
                can_reconnect = Mock(side_effect=[True, True, False])
                stop = Mock()
                stop.is_set.return_value = False
                stop.wait.return_value = False
                result = run_live_source(play, stop, can_reconnect=can_reconnect, capture_error=CaptureError)
                self.assertEqual(result, "no_video")
                self.assertEqual(play.call_count, 3)
                self.assertEqual(stop.wait.call_count, 2)

    def test_stop_and_single_view_preserve_the_first_result(self):
        for preview in (False, True):
            with self.subTest(preview=preview):
                play = Mock(return_value="finished")
                stop = Mock()
                stop.wait.return_value = True
                result = run_live_source(play, stop, can_reconnect=lambda: preview, capture_error=CaptureError)
                self.assertEqual(result, "finished")
                play.assert_called_once_with()

    def test_preview_that_produced_no_video_does_not_retry(self):
        play = Mock(side_effect=CaptureError())
        stop = Mock()
        stop.is_set.return_value = False
        stop.wait.return_value = False
        with self.assertRaises(CaptureError):
            run_live_source(play, stop, can_reconnect=lambda: False, capture_error=CaptureError)
        play.assert_called_once_with()

    def test_old_attempt_cannot_write_or_cancel_a_new_attempt(self):
        def first(receive, stopped):
            self.assertTrue(receive(b"first", "key"))
            return receive, stopped

        forward = Mock(return_value=True)
        old_receive, old_stop = run_guarded_live_attempt(first, forward)

        def second(receive, stopped):
            self.assertTrue(old_stop.is_set())
            self.assertFalse(stopped.is_set())
            self.assertFalse(old_receive(b"late", "key"))
            self.assertTrue(receive(b"second", "key"))

        run_guarded_live_attempt(second, forward)
        self.assertEqual([call.args[0] for call in forward.call_args_list], [b"first", b"second"])

    def test_live_attempt_stops_when_the_source_sends_no_video(self):
        forward = Mock(return_value=False)

        def play(receive, stopped):
            self.assertFalse(receive(b"metadata", "key"))
            self.assertTrue(stopped.wait(1))
            self.assertFalse(receive(b"late", "key"))

        run_guarded_live_attempt(play, forward, first_video_timeout=0.02)
        forward.assert_called_once_with(b"metadata", "key")

    def test_live_attempt_releases_a_connection_that_stops_sending_video(self):
        forward = Mock(side_effect=[True, False])

        def play(receive, stopped):
            self.assertTrue(receive(b"first frame", "key"))
            self.assertFalse(receive(b"non-video traffic", "key"))
            self.assertTrue(stopped.wait(1))
            self.assertFalse(receive(b"late frame", "key"))

        run_guarded_live_attempt(play, forward, media_stall_timeout=0.05)
        self.assertEqual(forward.call_count, 2)

    def test_first_video_cancels_the_startup_deadline(self):
        forward = Mock(return_value=True)

        def play(receive, stopped):
            self.assertTrue(receive(b"first", "key"))
            timer.return_value.cancel.assert_called_once_with()
            expire = timer.call_args.args[1]
            expire()
            self.assertFalse(stopped.is_set())
            self.assertTrue(receive(b"next", "key"))

        with patch("icsee_source.threading.Timer") as timer:
            run_guarded_live_attempt(play, forward, first_video_timeout=22)

import asyncio
import json
import secrets
import tempfile
import time
import unittest
from contextlib import nullcontext
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from yoosee_source import Hub, load_credentials, load_yoosee_catalog, parse_request, remember_video, sdk_input, subscribe


class LoginUnavailable(Exception):
    pass


class YooseeSubscriberTest(unittest.TestCase):
    def test_reopens_each_ended_socket_without_closing_the_video_output(self):
        sockets = [Mock() for _ in range(3)]
        for connection, reads in zip(sockets, ([b"first", b""], [b"second", ConnectionResetError()], [b""])):
            connection.recv.side_effect = reads
            connection.makefile.return_value = nullcontext(SimpleNamespace(read=connection.recv))
        output = BytesIO()
        with patch("yoosee_source.socket.socket", side_effect=[nullcontext(c) for c in sockets]) as connect, \
                patch("yoosee_source.time.sleep") as wait, patch("yoosee_source.sys.stdout", SimpleNamespace(buffer=output)):
            subscribe(123, "camera.sock")
        self.assertEqual(output.getvalue(), b"firstsecond")
        self.assertEqual(connect.call_count, 3)
        self.assertEqual(wait.call_count, 2)
        for connection in sockets:
            connection.connect.assert_called_once_with("camera.sock")
            connection.sendall.assert_called_once_with(b"123\n")


def make_hub(device):
    loop = asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        return Hub(Path("."), [device])
    finally:
        asyncio.set_event_loop(None)
        loop.close()


class YooseeReconnectTest(unittest.IsolatedAsyncioTestCase):

    async def test_on_demand_profile_applies_to_one_device_and_reuses_its_wine_state(self):
        device, other = 7312456789, 7312456788
        profiles = json.dumps({str(device): "hd"})
        with patch.dict("os.environ", {"YOOSEE_DEVICE_STREAM_QUALITIES": profiles}):
            hub = Hub(Path("."), [other], allow_on_demand=True)
        hub.on_demand.add(device)
        hub.clients[device] = set()
        hub.buffers[device] = bytearray()
        hub.observer_confirmed[device] = False
        hub.access = AsyncMock(return_value=SimpleNamespace(access_id="10", access_token="a" * 128))

        def process(*args, env=None, **kwargs):
            path = (env or {}).get("YOOSEE_DEVICE_STATE")
            attempted.append((env, bool(path and Path(path).is_dir())))
            return SimpleNamespace(
                stdin=Mock(drain=AsyncMock()),
                stdout=Mock(read=AsyncMock(return_value=b"")),
                stderr=Mock(readline=AsyncMock(return_value=b"")),
                communicate=AsyncMock(),
            )

        with tempfile.TemporaryDirectory() as state:
            attempted = []
            with (patch.dict("os.environ", {"STATE_DIRECTORY": state, "YOOSEE_STREAM_QUALITY": "sd"}),
                  patch("yoosee_source.asyncio.create_subprocess_exec", side_effect=process),
                  patch("yoosee_source.asyncio.sleep", side_effect=[None, asyncio.CancelledError])):
                with self.assertRaises(asyncio.CancelledError):
                    await hub.pump(device, hub.clients[device])
            self.assertEqual(len(attempted), 2)
            (first, first_exists), (second, second_exists) = attempted
            self.assertTrue(first_exists and second_exists)
            self.assertEqual((first["YOOSEE_STREAM_QUALITY"], second["YOOSEE_STREAM_QUALITY"]), ("hd", "hd"))
            self.assertEqual(first["YOOSEE_DEVICE_STATE"], second["YOOSEE_DEVICE_STATE"])
            self.assertFalse(Path(first["YOOSEE_DEVICE_STATE"]).exists())

            attempted.clear()
            with (patch.dict("os.environ", {"STATE_DIRECTORY": state, "YOOSEE_STREAM_QUALITY": "sd"}),
                  patch("yoosee_source.asyncio.create_subprocess_exec", side_effect=process),
                  patch("yoosee_source.asyncio.sleep", side_effect=asyncio.CancelledError)):
                with self.assertRaises(asyncio.CancelledError):
                    await hub.pump(other, hub.clients[other])
            self.assertEqual(attempted, [(None, False)])

    async def test_catalog_reuses_existing_session_and_does_not_open_video_or_log_in(self):
        hub = Hub(Path("."), [123], allow_on_demand=True)
        reader = SimpleNamespace(readline=AsyncMock(return_value=b"CATALOG\n"), read=AsyncMock())
        writer = Mock(drain=AsyncMock(), wait_closed=AsyncMock())
        hub.session = object()
        hub.session_at = time.monotonic()
        hub.session_account = "camera@example.test"
        devices = [{"deviceId": "123", "label": "Entrada", "addedAt": None}]
        login = AsyncMock(side_effect=AssertionError("a usable session must be reused"))
        modules = {"yoosee_cloud.login": SimpleNamespace(
            LoginUnavailable=LoginUnavailable, account_login=login, load_app_keys=Mock(),
        )}
        with (patch.dict("sys.modules", modules),
              patch("yoosee_source.fetch_yoosee_catalog", new=AsyncMock(return_value=devices)) as fetch):
            await hub.connect(reader, writer)
            await hub.connect(reader, writer)
            fetch.assert_awaited_once_with(hub.session, hub.session_account)
        self.assertEqual(json.loads(writer.write.call_args.args[0]), devices)
        self.assertFalse(hub.workers)
        login.assert_not_awaited()

    async def test_catalog_renews_an_expired_integration_session_once_for_concurrent_requests(self):
        hub = Hub(Path("."), [123], allow_on_demand=True)
        hub.session = object()
        hub.session_at = time.monotonic() - 300
        hub.session_account = "camera@example.test"
        renewed_session = object()
        login = AsyncMock(return_value=renewed_session)
        modules = {"yoosee_cloud.login": SimpleNamespace(
            LoginUnavailable=LoginUnavailable, account_login=login, load_app_keys=Mock(),
        )}
        devices = [{"deviceId": "123", "label": "Entrada", "addedAt": None}]
        with (patch.dict("sys.modules", modules),
              patch.dict("os.environ", {"CREDENTIALS_DIRECTORY": "/credentials"}),
              patch("yoosee_source.load_credentials", return_value=("camera@example.test", "test")),
              patch("yoosee_source.fetch_yoosee_catalog", new=AsyncMock(return_value=devices)) as fetch):
            self.assertEqual(await asyncio.gather(hub.camera_catalog(), hub.camera_catalog()), [devices, devices])
            fetch.assert_awaited_once_with(renewed_session, "camera@example.test")
        login.assert_awaited_once()
        self.assertIs(hub.session, renewed_session)
        self.assertFalse(hub.workers)

    async def test_catalog_login_failure_closes_the_socket_and_allows_retry(self):
        hub = Hub(Path("."), [], allow_on_demand=True)
        session = object()
        login = AsyncMock(side_effect=[LoginUnavailable("login failed"), session])
        modules = {"yoosee_cloud.login": SimpleNamespace(
            LoginUnavailable=LoginUnavailable, account_login=login, load_app_keys=Mock(),
        )}
        reader = SimpleNamespace(readline=AsyncMock(return_value=b"CATALOG\n"))
        writer = Mock(drain=AsyncMock(), wait_closed=AsyncMock())
        concurrent_writer = Mock(drain=AsyncMock(), wait_closed=AsyncMock())
        with (patch.dict("sys.modules", modules),
              patch.dict("os.environ", {"CREDENTIALS_DIRECTORY": "/credentials"}),
              patch("yoosee_source.load_credentials", return_value=("camera@example.test", "test")),
              patch("yoosee_source.fetch_yoosee_catalog", new=AsyncMock(return_value=[])) as fetch):
            await asyncio.gather(hub.connect(reader, writer), hub.connect(reader, concurrent_writer))
            writer.close.assert_called_once()
            writer.write.assert_not_called()
            concurrent_writer.close.assert_called_once()
            concurrent_writer.write.assert_not_called()
            login.assert_awaited_once()
            await hub.connect(reader, writer)
            fetch.assert_awaited_once_with(session, "camera@example.test")
        writer.write.assert_called_once_with(b"[]\n")

    async def test_catalog_request_cancellation_keeps_the_shared_refresh_running(self):
        hub = Hub(Path("."), [], allow_on_demand=True)
        hub.session_account = "camera@example.test"
        session = object()
        started = asyncio.Event()
        finish = asyncio.Event()

        async def access():
            started.set()
            await finish.wait()
            return session

        hub.access = AsyncMock(side_effect=access)
        modules = {"yoosee_cloud.login": SimpleNamespace(LoginUnavailable=LoginUnavailable)}
        with (patch.dict("sys.modules", modules),
              patch("yoosee_source.fetch_yoosee_catalog", new=AsyncMock(return_value=[])) as fetch):
            first = asyncio.create_task(hub.camera_catalog())
            await started.wait()
            first.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await first
            finish.set()
            self.assertEqual(await hub.camera_catalog(), [])
            hub.access.assert_awaited_once()
            fetch.assert_awaited_once_with(session, "camera@example.test")

    async def test_twenty_on_demand_devices_can_run_together(self):
        hub = Hub(Path("."), [], allow_on_demand=True)
        devices = set(range(1, 21))
        with patch.object(hub, "pump", new_callable=AsyncMock) as pump:
            try:
                for device in range(1, 21):
                    self.assertTrue(hub.start_on_demand(device), f"could not start device {device}")
                self.assertFalse(hub.start_on_demand(21))
                self.assertEqual(set(hub.workers), devices)
            finally:
                await asyncio.gather(*hub.workers.values())
        self.assertEqual(pump.await_count, 20)

    async def test_on_demand_device_shares_one_worker_and_releases_it_after_viewers_leave(self):
        device, added = 7312456789, 7312456788
        hub = Hub(Path("."), [device], allow_on_demand=True)
        frame = b"\x00\x00\x01\x40test video"

        async def pump(device_id, watchers):
            hub.publish(device_id, watchers, frame)
            await asyncio.Future()

        hub.pump = pump
        viewers = [Mock(drain=AsyncMock(), wait_closed=AsyncMock()) for _ in range(2)]
        for writer in viewers:
            writer.transport.get_write_buffer_size.return_value = 0
        readers = [asyncio.StreamReader() for _ in viewers]
        for reader in readers:
            reader.feed_data(f"{added}\n".encode())
        connections = [asyncio.create_task(hub.connect(reader, writer))
                       for reader, writer in zip(readers, viewers)]
        try:
            for _ in range(10):
                await asyncio.sleep(0)
            self.assertEqual([writer.write.call_args.args[0] for writer in viewers], [frame, frame])
            self.assertEqual(len(hub.workers), 1)
        finally:
            with patch("yoosee_source.ON_DEMAND_IDLE_SECONDS", 0):
                for reader in readers:
                    reader.feed_eof()
                await asyncio.gather(*connections)
                await asyncio.gather(*hub.idle_tasks.values())
        self.assertNotIn(added, hub.workers)
        self.assertIn(device, hub.clients)

    async def test_sends_initial_video_and_keeps_subscribers_when_the_sdk_disconnects(self):
        device = 7312456789
        hub = Hub(Path("."), [device])
        hub.access = AsyncMock(return_value=SimpleNamespace(access_id="10", access_token="a" * 128))
        writer = Mock()
        writer.transport.get_write_buffer_size.return_value = 0
        hub.clients[device].add(writer)
        frame = b"\x00\x00\x01\x40first packet"
        process = SimpleNamespace(
            stdin=Mock(drain=AsyncMock()),
            stdout=Mock(read=AsyncMock(side_effect=[frame, b""]), readexactly=AsyncMock(side_effect=EOFError)),
            stderr=Mock(readline=AsyncMock(return_value=b"")),
            communicate=AsyncMock(),
        )
        with (patch("yoosee_source.asyncio.create_subprocess_exec", return_value=process),
              patch("yoosee_source.asyncio.sleep", side_effect=asyncio.CancelledError)):
            with self.assertRaises(asyncio.CancelledError):
                await hub.pump(device, hub.clients[device])
        writer.write.assert_called_once_with(frame)
        writer.close.assert_not_called()
        self.assertIn(writer, hub.clients[device])


class YooseeSourceTest(unittest.TestCase):

    def test_catalog_reads_all_pages_and_returns_only_import_metadata(self):
        pages = [
            {"data": {"hasMore": True, "lastDeviceId": 123,
                      "deviceList": [{"devId": 123, "remarkName": " Entrada ",
                                      "bindTime": 1795683600000, "gwell": {"secretKey": object.__name__}}]}},
            {"data": {"deviceList": [{"devId": "9007199254740999", "devName": "Fundos"}]}},
        ]
        replies = []
        for page in pages:
            reply = Mock()
            reply.__enter__ = Mock(return_value=reply)
            reply.__exit__ = Mock(return_value=False)
            reply.read.return_value = json.dumps(page).encode()
            replies.append(reply)
        build_request = Mock(return_value=({}, b"{}"))
        modules = {
            "yoosee_cloud.gwell.account": SimpleNamespace(
                DEVICE_LIST_URL="https://camera.example.test/list", build_device_list_request=build_request,
                phone_uuid=lambda seed: seed,
            ),
            "yoosee_cloud.login": SimpleNamespace(load_app_keys=lambda: object(), unique_seed=lambda account: account),
        }
        with (patch.dict("sys.modules", modules),
              patch("yoosee_source.urllib.request.urlopen", side_effect=replies)):
            cameras = load_yoosee_catalog(object(), "camera@example.test")
        self.assertEqual([call.kwargs["last_device_id"] for call in build_request.call_args_list], [0, 123])
        self.assertEqual(cameras, [
            {"deviceId": "123", "label": "Entrada", "addedAt": "2026-11-26T09:00:00Z"},
            {"deviceId": "9007199254740999", "label": "Fundos", "addedAt": None},
        ])

    def test_status_snapshot_uses_existing_video_activity_and_preserves_last_online_time(self):
        device = 7312456789
        hub = make_hub(device)
        hub.started_at = 0.0
        hub.last_video_at[device] = 100.0
        hub.last_online_at[device] = "2026-11-24T12:00:00Z"
        self.assertEqual(hub.status_snapshot(now=229.9)[str(device)], {
            "status": "online", "lastOnlineAt": "2026-11-24T12:00:00Z",
        })
        self.assertEqual(hub.status_snapshot(now=230.0)[str(device)], {
            "status": "offline", "lastOnlineAt": "2026-11-24T12:00:00Z",
        })

    def test_status_snapshot_waits_for_the_startup_grace_when_no_frame_has_arrived(self):
        device = 7312456789
        hub = make_hub(device)
        hub.started_at = 0.0
        self.assertEqual(hub.status_snapshot(now=129.9)[str(device)]["status"], "unknown")
        self.assertEqual(hub.status_snapshot(now=130.0)[str(device)], {
            "status": "offline", "lastOnlineAt": None,
        })

    def test_unix_socket_status_request_returns_json_without_subscribing_video(self):
        device = 7312456789
        hub = make_hub(device)
        hub.started_at = 0.0
        reader = SimpleNamespace(readline=AsyncMock(return_value=b"STATUS\n"), read=AsyncMock())
        writer = Mock()
        writer.drain = AsyncMock()
        writer.wait_closed = AsyncMock()
        asyncio.run(hub.connect(reader, writer))
        payload = json.loads(writer.write.call_args.args[0])
        self.assertEqual(payload[str(device)]["status"], "offline")
        reader.read.assert_not_awaited()

    def test_requires_numeric_camera_id_and_only_accepts_supported_operations(self):
        self.assertEqual(parse_request(b'{"deviceId":7312456789}'), ("live", 7312456789))
        self.assertEqual(parse_request(b'{"operation":"recordings","deviceId":6234567891}'),
                         ("recordings", 6234567891))
        for invalid in (b'{"deviceId":true}', b'{"deviceId":0}',
                        b'{"deviceId":7312456789,"operation":"playback"}'):
            with self.assertRaises(ValueError):
                parse_request(invalid)

    def test_sends_complete_camera_id_and_signed_access_id_to_sdk(self):
        session = SimpleNamespace(access_id="18446744073709551615", access_token="a" * 128)
        self.assertEqual(sdk_input(session, 7312456789),
                         b"-1\n7312456789\n" + b"a" * 128 + b"\n")
        with self.assertRaises(ValueError):
            sdk_input(SimpleNamespace(access_id="10", access_token="one\ntwo"), 7312456789)

    def test_loads_only_service_credential_file(self):
        with tempfile.TemporaryDirectory() as directory:
            location = Path(directory) / "yoosee.json"
            secret = secrets.token_urlsafe(16)
            location.write_text(json.dumps({"account": "camera@example.test", "password": secret}),
                                encoding="utf-8")
            self.assertEqual(load_credentials(Path(directory)), ("camera@example.test", secret))
            location.write_text(json.dumps({"password": secret}), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_credentials(Path(directory))

    def test_keeps_latest_hevc_configuration_across_pipe_reads(self):
        cached = bytearray(b"preceding video\x00\x00")
        remember_video(cached, b"\x01\x40fresh parameter set")
        self.assertEqual(cached, b"\x00\x00\x01\x40fresh parameter set")
        remember_video(cached, b"a" * (1024 * 1024))
        self.assertLessEqual(len(cached), 512 * 1024)

if __name__ == "__main__":
    unittest.main()

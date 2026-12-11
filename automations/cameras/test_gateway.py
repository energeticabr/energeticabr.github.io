import http.client
import json
import secrets
import socket
import sqlite3
import sys
import threading
import tempfile
import unittest
from contextlib import ExitStack, closing
from pathlib import Path
from unittest.mock import MagicMock, patch

from camera_enrollment import VideoSample, shows_stacked_views
from camera_status import CameraStatusStore
from gateway import CATALOG, MAX_STREAMS, MEDIA, CameraHTTPServer, Gateway, PlaybackError, Stream, handler_for


def camera_sample(*, two_views=True):
    width, height = 96, 108
    top = bytes(55 + (x * 4 + y) % 90 for y in range(height // 2) for x in range(width))
    bottom = (bytes(155 + (x + y * 4) % 90 for y in range(height // 2) for x in range(width))
              if two_views else bytes(width * height // 2))
    return VideoSample(width, height, top + bottom)


class StackedViewsTest(unittest.TestCase):
    def test_same_aspect_portrait_frame_without_a_seam_is_one_view(self):
        width, height = 96, 108
        portrait = bytes(20 + x + y for y in range(height) for x in range(width))
        self.assertFalse(shows_stacked_views(VideoSample(width, height, portrait)))


class PhysicalCameraStatusTest(unittest.TestCase):
    channels = ("patio-1", "patio-2", "patio-3")

    def gateway(self, store, *, first_channel="patio-1"):
        channels = [
            {"id": channel, "label": f"Pátio · canal {index}", "format": "hevc",
             "command": ["/unused"], "input": {"cloudId": "patio-device"}}
            for index, channel in enumerate(self.channels, 1)
        ]
        channels.append({"id": "entrada", "label": "Entrada · canal 1", "format": "hevc",
                         "command": ["/unused"], "input": {"deviceId": "entrada-device"}})
        channels.sort(key=lambda entry: entry["id"] != first_channel)
        return Gateway({"origins": [], "viewers": [], "ffmpeg": "unused", "channels": channels},
                       status_store=store)

    def test_camera_tag_follows_the_physical_device_after_catalog_reordering_and_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "camera-status.sqlite3"
            with CameraStatusStore(path) as store:
                gateway = self.gateway(store)
                create = {"name": "Pátio"}
                tag = gateway.camera_tags("owner", "create-tag", create)["tags"][0]
                assignment = {"tagId": tag["id"], "cameraId": "patio-2", "assigned": True}
                result = gateway.camera_tags("owner", "assign-tag", assignment)
                self.assertEqual(result, {"tags": [{**tag, "cameraIds": ["patio-1"]}]})
            with CameraStatusStore(path) as store:
                gateway = self.gateway(store, first_channel="patio-3")
                self.assertEqual(gateway.camera_tags("owner", "list-tags", {}),
                                 {"tags": [{**tag, "cameraIds": ["patio-3"]}]})

    def test_reports_one_camera_transition_when_three_channels_fall_and_recover_at_different_times(self):
        with CameraStatusStore(":memory:") as store:
            gateway = self.gateway(store)
            baseline = gateway.camera_status_events()
            for channel in self.channels:
                store.update(channel, "online", checked_at="2026-11-24T12:00:00Z")
            store.update("patio-2", "offline", checked_at="2026-11-24T13:00:00Z")
            store.update("patio-1", "offline", checked_at="2026-11-24T13:01:00Z")
            store.update("patio-3", "unknown", checked_at="2026-11-24T13:02:00Z")
            self.assertEqual(gateway.camera_status_events(baseline["cursor"])["events"], [])
            self.assertEqual([channel["status"] for channel in gateway.catalog()[:3]],
                             ["offline", "offline", "unknown"])

            store.update("patio-3", "offline", checked_at="2026-11-24T14:00:00Z")
            offline = gateway.camera_status_events(baseline["cursor"])
            self.assertEqual(offline["events"], [
                {"id": 1, "channelId": "patio-1", "label": "Pátio", "status": "offline",
                 "changedAt": "2026-11-24T14:00:00Z"},
            ])
            store.update("patio-2", "online", checked_at="2026-11-24T15:00:00Z")
            store.update("patio-1", "online", checked_at="2026-11-24T15:01:00Z")
            store.update("patio-3", "online", checked_at="2026-11-24T15:02:00Z")
            self.assertEqual(gateway.camera_status_events(offline["cursor"])["events"], [
                {"id": 2, "channelId": "patio-1", "label": "Pátio", "status": "online",
                 "changedAt": "2026-11-24T15:00:00Z"},
            ])

    def test_restart_preserves_the_previous_camera_state_during_an_inconclusive_period(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "camera-status.sqlite3"
            with CameraStatusStore(path) as store:
                gateway = self.gateway(store)
                baseline = gateway.camera_status_events()
                store.update("patio-1", "online")
                store.update("patio-1", "offline")
                store.update("patio-2", "offline")
                self.assertEqual(gateway.camera_status_events(0)["events"], [])
            with CameraStatusStore(path) as store:
                gateway = self.gateway(store)
                store.update("patio-3", "offline")
                result = gateway.camera_status_events(0)
                self.assertEqual(result["generation"], baseline["generation"])
                self.assertEqual([(event["channelId"], event["status"]) for event in result["events"]],
                                 [("patio-1", "offline")])

    def test_legacy_channel_notices_do_not_replay_for_a_group_and_other_notices_keep_their_cursor(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "camera-status.sqlite3"
            with closing(sqlite3.connect(path)) as old_database, old_database:
                old_database.execute("""
                    CREATE TABLE camera_status_events (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        channel_id TEXT NOT NULL,
                        state TEXT NOT NULL CHECK (state IN ('online', 'offline')),
                        changed_at TEXT NOT NULL
                    )
                """)
                old_database.executemany("""
                    INSERT INTO camera_status_events(channel_id, state, changed_at) VALUES (?, 'offline', ?)
                """, [(channel, "2026-11-24T12:00:00Z")
                      for channel in ("patio-1", "entrada", "patio-2", "patio-3")])
            with CameraStatusStore(path) as store:
                for channel in self.channels:
                    store.update(channel, "offline")
                gateway = self.gateway(store)
                pending = gateway.camera_status_events(0)
                self.assertEqual([(event["id"], event["channelId"], event["label"]) for event in pending["events"]],
                                 [(2, "entrada", "Entrada")])
                baseline = gateway.camera_status_events(pending["cursor"])
                self.assertEqual(baseline["events"], [])
                self.assertEqual(baseline["cursor"], 4)
                store.update("patio-3", "online")
                result = gateway.camera_status_events(baseline["cursor"])
                self.assertEqual([(event["id"], event["channelId"], event["status"]) for event in result["events"]],
                                 [(5, "patio-1", "online")])

    def test_redeployment_seeds_the_current_camera_state_after_a_legacy_writer(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "camera-status.sqlite3"
            with CameraStatusStore(path) as store:
                self.gateway(store)
                for channel in self.channels:
                    store.update(channel, "online")
            # A temporarily restored gateway only records statuses and events by channel.
            with closing(sqlite3.connect(path)) as old_database, old_database:
                old_database.execute("UPDATE camera_status SET state = 'offline', last_confirmed_state = 'offline'")
                old_database.executemany("""
                    INSERT INTO camera_status_events(channel_id, state, changed_at) VALUES (?, 'offline', ?)
                """, [(channel, "2026-11-24T12:00:00Z") for channel in self.channels])
            with CameraStatusStore(path) as store:
                gateway = self.gateway(store)
                self.assertEqual(gateway.camera_status_events(0)["events"], [])
                store.update("patio-3", "online")
                result = gateway.camera_status_events(0)
                self.assertEqual([(event["id"], event["channelId"], event["status"]) for event in result["events"]],
                                 [(4, "patio-1", "online")])

    def test_reordering_channels_preserves_pending_notices_and_the_camera_baseline(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "camera-status.sqlite3"
            with CameraStatusStore(path) as store:
                self.gateway(store)
                for channel in self.channels:
                    store.update(channel, "offline")
                store.update("patio-1", "online")
                store.update("patio-2", "unknown")
                store.update("patio-1", "offline")
            with CameraStatusStore(path) as store:
                gateway = self.gateway(store, first_channel="patio-3")
                store.update("patio-2", "offline")
                self.assertEqual(
                    [(event["channelId"], event["status"]) for event in gateway.camera_status_events(0)["events"]],
                    [("patio-3", "online"), ("patio-3", "offline")],
                )


class CameraHTTPServerTest(unittest.TestCase):
    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux TCP accept queue")
    def test_queues_a_full_grid_media_burst_before_accepting(self):
        # A grid can request a playlist, init file, and segment per channel
        # while the gateway is temporarily waiting for CPU time.
        with CameraHTTPServer(("127.0.0.1", 0), handler_for(None)) as server, ExitStack() as clients:
            for _ in range(3 * MAX_STREAMS):
                clients.enter_context(socket.create_connection(server.server_address, timeout=0.25))


class CameraGatewayTest(unittest.TestCase):
    def setUp(self):
        self.start_gateway([{
            "id": "ch-1", "label": "Câmera de teste", "format": "hevc",
            "command": ["/unused"], "input": {"password": secrets.token_urlsafe(16)},
        }])

    def start_gateway(self, channels, *, status_store=None, settings=None, enrollment_path=None):
        config = {
            "origins": ["https://www.energeticabr.com"],
            "viewers": ["owner"],
            "ffmpeg": "unused",
            "channels": channels,
            **(settings or {}),
        }
        gateway = Gateway(config, identity=lambda token: {"id": token, "userType": "Member"},
                          status_store=status_store, **({"enrollment_path": enrollment_path} if enrollment_path else {}))
        self.gateway = gateway
        self.server = CameraHTTPServer(("127.0.0.1", 0), handler_for(gateway))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.addCleanup(gateway.status_store.close)

    def request(self, method, path, token=None, body=None, origin=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port)
        self.addCleanup(connection.close)
        headers = {}
        if token:
            headers["Authorization"] = "Bearer " + token
        if origin:
            headers["Origin"] = origin
        connection.request(method, path, json.dumps(body) if body is not None else None, headers)
        response = connection.getresponse()
        return response.status, response.getheaders(), response.read()

    def test_catalog_requires_an_allowed_viewer_and_hides_the_source(self):
        body = {"action": "list"}
        self.assertEqual(self.request("POST", CATALOG, body=body)[0], 401)
        self.assertEqual(self.request("POST", CATALOG, "another", body)[0], 403)
        status, headers, result = self.request("POST", CATALOG, "owner", body,
                                              "https://www.energeticabr.com")
        self.assertEqual(status, 200)
        self.assertIn(("Cache-Control", "private, no-store"), headers)
        self.assertEqual(json.loads(result), {"channels": [{
            "id": "ch-1", "label": "Câmera de teste", "status": "unknown", "lastOnlineAt": None,
            "supportsPtz": False, "supportsQuality": True,
        }]})

    def test_catalog_includes_persisted_status_without_exposing_source_configuration(self):
        self.gateway.status_store.update("ch-1", "offline", checked_at="2026-11-24T14:00:00Z",
                                         last_online_at="2026-11-24T12:00:00Z")
        status, _, result = self.request("POST", CATALOG, "owner", {"action": "list"})
        self.assertEqual(status, 200)
        channel = json.loads(result)["channels"][0]
        self.assertEqual(channel["status"], "offline")
        self.assertEqual(channel["lastOnlineAt"], "2026-11-24T12:00:00Z")
        self.assertNotIn("input", channel)
        self.assertNotIn("command", channel)

    def test_enrollment_checks_permission_and_video_then_persists_a_single_physical_camera(self):
        with tempfile.TemporaryDirectory() as directory:
            self.check_enrollment(Path(directory) / "private.json")

    def check_enrollment(self, path):
        template = {
            "id": "template", "label": "Existente", "format": "hevc", "command": ["/unused"],
            "input": {"cloudId": "existing", "tlsPins": {"status": "pin", "relay": "pin"}},
        }
        settings = {"enrollment": {"managers": ["owner"], "icsee": "template"}, "viewers": ["owner", "viewer"]}
        self.start_gateway([template], settings=settings, enrollment_path=path)
        password = secrets.token_urlsafe(16)
        request = {"action": "add-camera", "app": "icsee", "label": "Pátio",
                   "cloudId": "ABCDEF1234", "username": "admin", "password": password}
        with patch.object(self.gateway, "verify_enrollment_video", return_value=False) as probe:
            self.assertEqual(self.request("POST", CATALOG, "viewer", request)[0], 403)
            probe.assert_not_called()
            self.assertEqual(self.request("POST", CATALOG, "owner", request)[0], 422)
            self.assertFalse(path.exists())
            probe.return_value = VideoSample(192, 108, b"", channel_count=3)
            status, _, result = self.request("POST", CATALOG, "owner", {**request, "channelCount": 1})
            self.assertEqual(status, 200)
            camera_id = json.loads(result)["cameraId"]
            self.assertEqual(self.request("POST", CATALOG, "owner", request)[0], 409)
            self.assertEqual(self.request("POST", CATALOG, "owner", {**request, "label": "Outra"})[0], 409)
            self.assertEqual(probe.call_count, 2)
        self.start_gateway([template], settings=settings, enrollment_path=path)
        for user in ("owner", "viewer"):
            _, _, result = self.request("POST", CATALOG, user, {"action": "list"})
            catalog = json.loads(result)
            self.assertEqual(catalog.get("enrollmentApps", []), ["icsee"] if user == "owner" else [])
            self.assertEqual([item["cameraGroup"] for item in catalog["channels"][1:]], [camera_id] * 3)
            self.assertEqual([item["label"] for item in catalog["channels"][1:]],
                             ["Pátio · Canal 1", "Pátio · Canal 2", "Pátio · Canal 3"])
            for private in (password, request["cloudId"], "/unused"):
                self.assertNotIn(private.encode(), result)

    def test_icsee_discovery_backfills_an_existing_registration_and_keeps_channel_ids(self):
        template = {"id": "template", "label": "Modelo", "format": "hevc", "command": ["/unused"],
                    "input": {"cloudId": "MOD123", "tlsPins": {}}}
        settings = {"enrollment": {"managers": ["owner"], "icsee": "template"}, "viewers": ["owner"]}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "private.json"
            registration = {"id": "existing-camera", "source": template,
                            "addedAt": "2026-12-04T21:47:34.719Z",
                            "details": {"app": "icsee", "label": "Pátio", "cloudId": "ABC123",
                                        "username": "admin", "password": "", "channelCount": 2}}
            path.write_text(json.dumps([registration]), encoding="utf-8")
            self.start_gateway([template], settings=settings, enrollment_path=path)
            with patch.object(self.gateway, "verify_enrollment_video", side_effect=[
                None, VideoSample(192, 108, b"", channel_count=3),
            ]) as probe:
                self.gateway.retry_icsee_layouts()
                self.assertEqual(self.gateway.camera_groups["existing-camera"], ("existing-camera", "existing-camera-2"))
                self.gateway.retry_icsee_layouts()
                self.gateway.retry_icsee_layouts()
                self.assertEqual(probe.call_count, 2)
            self.start_gateway([template], settings=settings, enrollment_path=path)
            group = self.gateway.camera_groups["existing-camera"]
            self.assertEqual(group[:2], ("existing-camera", "existing-camera-2"))
            self.assertEqual([self.gateway.entries[item]["input"]["channel"] for item in group], [0, 1, 2])
            self.assertEqual([self.gateway.entries[item]["input"].get("quality") for item in group], [None, "hd", "hd"])
            self.assertEqual([self.gateway.entries[item]["addedAt"] for item in group], [registration["addedAt"]] * 3)

    def test_replacement_confirms_current_camera_and_keeps_it_until_new_video_is_verified(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        directory = Path(temporary.name)
        path = directory / "private.json"
        db = directory / "state.sqlite3"
        template = {"id": "patio", "label": "Pátio antigo", "format": "hevc", "command": ["/unused"],
                    "input": {"cloudId": "ABC123", "channel": 0, "tlsPins": {}}, "stackedLens": "top"}
        channels = [template, {**template, "id": "patio-2", "stackedLens": "bottom"}]
        settings = {"enrollment": {"managers": ["owner"], "icsee": "patio"}, "viewers": ["owner", "viewer"]}
        payload = {"action": "add-camera", "app": "icsee", "label": "Pátio novo", "cloudId": "abc123",
                   "username": "novo", "password": secrets.token_urlsafe(16), "channelCount": 1}

        def restart():
            self.start_gateway(channels, settings=settings, status_store=CameraStatusStore(db), enrollment_path=path)

        def post(body, user="owner"):
            status, _, result = self.request("POST", CATALOG, user, body)
            return status, json.loads(result) if result else None

        restart()
        tags = self.gateway.camera_tags("viewer", "create-tag", {"name": "Exterior"})["tags"]
        self.gateway.camera_tags("viewer", "assign-tag", {"tagId": tags[0]["id"], "cameraId": "patio", "assigned": True})
        old_path = self.gateway.start_grid(["patio-2"], "viewer")["paths"]["patio-2"]
        with patch.object(self.gateway, "verify_enrollment_video", return_value=False) as probe:
            status, conflict = post(payload)
            self.assertEqual(status, 409)
            token = conflict["replacementToken"]
            self.assertEqual(post({**payload, "replacementToken": token}, "viewer")[0], 403)
            self.assertEqual(post({**payload, "label": "Outra", "replacementToken": token})[0], 409)
            probe.assert_not_called()
            self.assertEqual(post({**payload, "replacementToken": token})[0], 422)
            self.assertFalse(path.exists())
            self.assertEqual(self.gateway.catalog()[0]["label"], "Pátio antigo")
            probe.return_value = True
            with patch.object(self.gateway.status_store, "configure_camera_groups", side_effect=sqlite3.OperationalError):
                self.assertEqual(post({**payload, "replacementToken": token})[0], 503)
            with patch("gateway.save_registrations", side_effect=OSError):
                self.assertEqual(post({**payload, "replacementToken": token})[0], 503)
            self.assertFalse(path.exists())
            self.assertEqual(self.gateway.catalog()[0]["label"], "Pátio antigo")
            self.assertEqual(post({**payload, "replacementToken": token}), (200, {"cameraId": "patio"}))
            self.assertEqual(post({**payload, "replacementToken": token}), (200, {"cameraId": "patio"}))
            self.assertEqual(probe.call_count, 4)
        self.assertEqual(self.request("GET", old_path + "?ready=1")[0], 404)
        self.assertEqual(self.gateway.entries["patio"]["input"]["password"], payload["password"])
        restart()
        self.assertEqual([(entry["id"], entry["label"]) for entry in self.gateway.catalog()],
                         [("patio", "Pátio novo · Canal 1"), ("patio-2", "Pátio novo · Canal 2")])
        self.assertEqual([self.gateway.entries[channel]["stackedLens"] for channel in ("patio", "patio-2")],
                         ["top", "bottom"])
        self.assertEqual(self.gateway.camera_tags("viewer", "list-tags", {})["tags"][0]["cameraIds"], ["patio"])
        automatic = {**payload, "label": "Pátio ampliado", "channelCount": 1, "preserveChannelLayout": False}
        with patch.object(self.gateway, "verify_enrollment_video", return_value=VideoSample(192, 108, b"", 2)):
            status, challenge = post({**automatic, "replacementToken": token})
            self.assertEqual(status, 409)
            self.assertEqual(post({**automatic, "replacementToken": challenge["replacementToken"]})[0], 200)
        self.assertEqual([entry["input"]["channel"] for entry in self.gateway.entries.values()], [0, 0, 1])
        self.assertEqual(list(self.gateway.entries.values())[-1]["input"]["quality"], "hd")
        self.assertEqual(post({"action": "delete-camera", "cameraId": "patio"})[0], 200)
        restart()
        self.assertEqual(self.gateway.catalog(), [])


    def test_yoosee_account_catalog_only_exposes_missing_devices_to_enrollment_managers(self):
        template = {"id": "template", "label": "Pátio", "format": "hevc",
                    "command": ["/unused"], "input": {"deviceId": 123}}
        settings = {"enrollment": {"managers": ["owner"], "yoosee": "template"}, "viewers": ["owner", "viewer"]}
        devices = [{"deviceId": "123", "label": "Pátio", "addedAt": None},
                   {"deviceId": "9007199254740999", "label": "Portão", "addedAt": "2026-11-20T11:00:00Z"}]
        action = {"action": "list-yoosee-cameras"}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "private.json"
            self.start_gateway([template], settings=settings, enrollment_path=path)
            with patch("gateway.read_yoosee_catalog", return_value=devices) as read:
                self.assertEqual(self.request("POST", CATALOG, "viewer", action)[0], 403)
                read.assert_not_called()
                status, _, catalog = self.request("POST", CATALOG, "owner", action)
                self.assertEqual((status, json.loads(catalog)), (200, {"cameras": devices[1:]}))
                request = {"action": "import-yoosee-camera", "deviceId": devices[1]["deviceId"], "label": "Ignorar"}
                with patch.object(self.gateway, "verify_enrollment_video", return_value=None) as probe:
                    status, _, added = self.request("POST", CATALOG, "owner", request)
                    probe.assert_called_once()
                self.assertEqual(status, 200)
                repeat_status, _, repeat = self.request("POST", CATALOG, "owner", request)
                self.assertEqual((repeat_status, repeat), (200, added))
                status, _, catalog = self.request("POST", CATALOG, "owner", action)
                self.assertEqual((status, json.loads(catalog)), (200, {"cameras": []}))
                self.assertEqual(self.request("POST", CATALOG, "owner", {**request, "deviceId": "20"})[0], 404)
            self.start_gateway([template], settings=settings, enrollment_path=path)
            _, _, body = self.request("POST", CATALOG, "owner", {"action": "list"})
            catalog = json.loads(body)
            self.assertEqual(catalog["channels"][1]["label"], "Portão")
            self.assertRegex(catalog["channels"][1]["addedAt"], r"\d{4}-\d{2}-\d{2}T.*Z")

    def test_yoosee_detects_lenses_from_video_and_retries_offline_cameras(self):
        template = {"id": "template", "label": "Modelo", "cameraApp": "yoosee", "format": "hevc",
                    "command": ["/unused"], "input": {"deviceId": 123}}
        settings = {"enrollment": {"managers": ["owner"], "yoosee": "template"}, "viewers": ["owner"]}
        devices = [{"deviceId": str(value), "label": f"Portão {value}", "addedAt": None}
                   for value in (201, 202, 203)]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "registrations.json"
            self.start_gateway([template], settings=settings, enrollment_path=path)
            with patch("gateway.read_yoosee_catalog", return_value=devices):
                with patch.object(self.gateway, "verify_enrollment_video",
                                  side_effect=[camera_sample(), camera_sample(two_views=False), None]):
                    double, single, offline = [
                        self.gateway.import_yoosee_camera("owner", row["deviceId"])["cameraId"] for row in devices
                    ]
            def views(camera_id):
                return [(i, self.gateway.entries[i].get("stackedLens"), self.gateway.entries[i]["input"]["deviceId"])
                        for i in self.gateway.camera_groups[camera_id]]
            self.assertEqual(views(double), [(double, "top", 201), (double + "-2", "bottom", 201)])
            self.assertEqual(views(single), [(single, None, 202)])
            self.assertEqual(views(offline), [(offline, None, 203)])
            with patch.object(self.gateway, "verify_enrollment_video", return_value=camera_sample()) as retry:
                self.gateway.retry_yoosee_layouts()
                retry.assert_called_once()
            self.start_gateway([template], settings=settings, enrollment_path=path)
            self.assertEqual(views(offline), [(offline, "top", 203), (offline + "-2", "bottom", 203)])

    def test_enroll_icsee_with_a_single_native_input_containing_two_lenses(self):
        template = {"id": "template", "label": "Modelo", "cameraApp": "icsee", "format": "hevc",
                    "command": ["/unused"], "input": {"cloudId": "MOD123", "tlsPins": {}}}
        settings = {"enrollment": {"managers": ["owner"], "icsee": "template"}, "viewers": ["owner"]}
        with tempfile.TemporaryDirectory() as folder:
            self.start_gateway([template], settings=settings, enrollment_path=Path(folder) / "registrations.json")
            with patch.object(self.gateway, "verify_enrollment_video", return_value=camera_sample()):
                result = self.gateway.add_camera("owner", {"app": "icsee", "label": "Portão", "cloudId": "NEW123",
                    "username": "operador", "password": "", "channelCount": 1})
            camera_id = result["cameraId"]
            channels = [self.gateway.entries[i] for i in self.gateway.camera_groups[camera_id]]
            self.assertEqual([(entry["input"]["channel"], entry["stackedLens"]) for entry in channels],
                             [(0, "top"), (0, "bottom")])

    def test_camera_deletion_is_global_persistent_and_allows_verified_reenrollment(self):
        first = {"id": "patio-1", "label": "Pátio · Canal 1", "format": "hevc",
                 "command": ["/unused"], "input": {"cloudId": "PAT123", "tlsPins": {}}}
        channels = [first, {**first, "id": "patio-2"},
                    {**first, "id": "entrada", "input": {"cloudId": "ENT123", "tlsPins": {}}}]
        settings = {"enrollment": {"managers": ["owner"], "icsee": "patio-1"}, "viewers": ["owner", "viewer"]}
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        directory = Path(temporary.name)
        db = directory / "status.sqlite3"
        path = directory / "private.json"

        def restart():
            self.start_gateway(channels, settings=settings, status_store=CameraStatusStore(db), enrollment_path=path)

        def post(action, user="owner", **payload):
            status, _, result = self.request("POST", CATALOG, user, {"action": action, **payload})
            return status, json.loads(result) if result else None

        restart()
        self.assertTrue(post("list")[1]["canDeleteCamera"])
        self.assertNotIn("canDeleteCamera", post("list", "viewer")[1])
        self.assertEqual(post("delete-camera", "viewer", cameraId="patio-1")[0], 403)
        self.assertEqual(post("delete-camera", cameraId="patio-2"), (200, {"deletedId": "patio-2"}))
        self.assertEqual(post("play", channelId="patio-1")[0], 404)
        self.assertEqual(post("delete-camera", cameraId="patio-2")[0], 200)
        restart()
        self.assertEqual([row["id"] for row in post("list", "viewer")[1]["channels"]], ["entrada"])
        with patch.object(self.gateway, "verify_enrollment_video", return_value=VideoSample(192, 108, b"", 2)):
            status, added = post("add-camera", app="icsee", label="Pátio", cloudId="PAT123",
                                 username="admin", password="")
        self.assertEqual(status, 200)
        new_id = added["cameraId"]
        self.assertNotEqual(new_id, "patio-1")
        self.assertEqual(post("delete-camera", cameraId="patio-1")[0], 200)
        self.assertEqual([row["id"] for row in post("list")[1]["channels"]], ["entrada", new_id, new_id + "-2"])
        self.assertEqual(post("delete-camera", cameraId=new_id), (200, {"deletedId": new_id}))
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), [])
        restart()
        self.assertEqual([row["id"] for row in post("list")[1]["channels"]], ["entrada"])

    def test_deletion_removes_a_mixed_camera_even_when_registration_file_cleanup_fails(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        directory = Path(temporary.name)
        path = directory / "registrations.json"
        template = {"id": "template", "label": "Entrada", "format": "hevc", "command": ["/unused"],
                    "input": {"cloudId": "template", "tlsPins": {}}}
        static = {**template, "id": "legacy", "input": {"cloudId": "mixed", "tlsPins": {}}}
        independent = {**template, "id": "independent", "input": {"cloudId": "MIXED", "tlsPins": {}}}
        settings = {"enrollment": {"managers": ["owner"], "icsee": "template"}}

        def restart(channels):
            self.start_gateway(channels, settings=settings, enrollment_path=path,
                               status_store=CameraStatusStore(directory / "status.sqlite3"))

        restart([template])
        with patch.object(self.gateway, "verify_enrollment_video", return_value=True):
            registered = self.gateway.add_camera("owner", {"app": "icsee", "label": "Mista", "cloudId": "mixed",
                                                          "username": "admin", "password": "", "channelCount": 2})
        restart([template, static, independent])
        paths = self.gateway.start_grid(["legacy", registered["cameraId"], "template"], "owner")["paths"]
        affected = self.gateway.streams[("owner", "legacy", False)]
        with patch("gateway.save_registrations", side_effect=OSError), patch.object(affected, "close", side_effect=OSError):
            removed = self.gateway.delete_camera("owner", "legacy")
        self.assertEqual(removed, {"deletedId": "legacy"})
        self.assertEqual([row["id"] for row in self.gateway.catalog()], ["template", "independent"])
        self.assertEqual(self.request("GET", paths[registered["cameraId"]] + "?ready=1")[0], 404)
        self.assertEqual([stream.channel for stream in self.gateway.streams.values()], ["template"])
        restart([template, static, independent])
        self.assertEqual([row["id"] for row in self.gateway.catalog()], ["template", "independent"])

    def test_yoosee_enrollment_uses_the_trusted_socket_source_and_preserves_large_ids(self):
        template = {
            "id": "template", "label": "Existente", "format": "hevc", "command": ["/yoosee-adapter"],
            "input": {"deviceId": 34567890},
        }
        settings = {"enrollment": {"managers": ["owner"], "yoosee": "template"}}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "private.json"
            self.start_gateway([template], settings=settings, enrollment_path=path)
            request = {"action": "add-camera", "app": "yoosee", "label": "Portão",
                       "deviceId": "9007199254740999", "command": ["/ignored"]}
            with patch.object(self.gateway, "verify_enrollment_video", return_value=True) as probe:
                status, _, response = self.request("POST", CATALOG, "owner", request)
                self.assertEqual(status, 200)
                self.assertEqual(probe.call_args.args[0], {
                    "id": json.loads(response)["cameraId"], "label": "Portão", "cameraApp": "yoosee",
                    "format": "hevc", "command": ["/yoosee-adapter"], "input": {"deviceId": 9007199254740999},
                })
            self.start_gateway([template], enrollment_path=path)
            _, _, response = self.request("POST", CATALOG, "owner", {"action": "list"})
            catalog = json.loads(response)
            self.assertNotIn("enrollmentApps", catalog)
            self.assertEqual(catalog["channels"][1]["label"], "Portão")
            self.assertNotIn(request["deviceId"].encode(), response)

    def test_saved_visuals_sync_only_with_the_same_viewer_and_preserve_camera_order(self):
        self.gateway.users.add("other-owner")
        self.gateway.entries["ch-2"] = self.gateway.entries["ch-1"]
        visual = {"id": "a" * 32, "name": "Portão", "cameraIds": ["ch-2", "ch-1"]}
        create = {"action": "create-visual", **visual}
        rename = {"action": "rename-visual", "id": visual["id"], "name": "Obra", "previousName": "Portão"}
        listing = {"action": "list-visuals"}
        self.assertEqual(self.request("POST", CATALOG, body=create)[0], 401)
        self.assertEqual(self.request("POST", CATALOG, "owner", create)[0], 200)
        self.assertEqual(self.request("POST", CATALOG, "owner", create)[0], 200)
        self.assertEqual(self.request("POST", CATALOG, "other-owner", rename)[0], 404)
        self.assertEqual(json.loads(self.request("POST", CATALOG, "other-owner", listing)[2]), {"visuals": []})
        saved_visual = {**visual, "cameraRevision": 0}
        self.assertEqual(json.loads(self.request("POST", CATALOG, "OWNER", listing)[2]), {"visuals": [saved_visual]})
        self.assertEqual(self.request("POST", CATALOG, "owner", rename)[0], 200)
        self.assertEqual(self.request("POST", CATALOG, "owner", rename)[0], 200)
        self.assertEqual(self.request("POST", CATALOG, "owner", {**rename, "name": "Antigo"})[0], 409)
        self.assertEqual(json.loads(self.request("POST", CATALOG, "owner", listing)[2]),
                         {"visuals": [{**saved_visual, "name": "Obra"}]})

    def test_camera_tags_are_account_scoped_and_creation_and_assignment_can_be_retried(self):
        self.gateway.users.add("other-owner")
        create = {"action": "create-tag", "name": "  Obra externa  "}
        listing = {"action": "list-tags"}
        self.assertEqual(self.request("POST", CATALOG, body=listing)[0], 401)
        self.assertEqual(self.request("POST", CATALOG, "unknown-owner", listing)[0], 403)
        status, _, body = self.request("POST", CATALOG, "owner", create)
        self.assertEqual(status, 200)
        tag = json.loads(body)["tags"][0]
        self.assertEqual(tag["name"], "Obra externa")
        self.assertEqual(self.request("POST", CATALOG, "owner", {**create, "name": "OBRA EXTERNA"})[2], body)
        write = {"action": "assign-tag", "tagId": tag["id"], "cameraId": "ch-1", "assigned": True}
        self.assertEqual(self.request("POST", CATALOG, "other-owner", write)[0], 404)
        self.assertEqual(self.request("POST", CATALOG, "owner", {**write, "cameraId": "missing"})[0], 404)
        self.assertEqual(self.request("POST", CATALOG, "owner", {**write, "assigned": 1})[0], 400)
        saved = {"tags": [{**tag, "cameraIds": ["ch-1"]}]}
        for _ in range(2):
            self.assertEqual(json.loads(self.request("POST", CATALOG, "owner", write)[2]), saved)
        self.assertEqual(json.loads(self.request("POST", CATALOG, "OWNER", listing)[2]), saved)
        self.assertEqual(json.loads(self.request("POST", CATALOG, "other-owner", listing)[2]), {"tags": []})
        for _ in range(2):
            self.assertEqual(self.request("POST", CATALOG, "owner", {**write, "assigned": False})[2], body)

    def test_saved_visual_accepts_twenty_channels_in_order(self):
        channels = [f"ch-{index}" for index in range(21, 0, -1)]
        for channel in channels[:-1]:
            self.gateway.entries[channel] = {**self.gateway.entries["ch-1"], "id": channel}
        body = {"action": "create-visual", "id": "a" * 32, "name": "Visão geral"}
        self.assertEqual(self.request("POST", CATALOG, "owner",
                                      {**body, "cameraIds": channels})[0], 400)
        status, _, result = self.request("POST", CATALOG, "owner", {**body, "cameraIds": channels[:20]})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(result)["visual"]["cameraIds"], channels[:20])
        short_visual = {"id": "b" * 32, "name": "Entrada", "cameraIds": ["ch-1"]}
        self.assertEqual(self.request("POST", CATALOG, "owner",
                                      {"action": "create-visual", **short_visual})[0], 200)

        legacy = {"action": "list-visuals"}
        self.assertEqual(json.loads(self.request("POST", CATALOG, "owner", legacy)[2]),
                         {"visuals": [{**short_visual, "cameraRevision": 0}]})
        previous_app = {**legacy, "maxCameraIds": 16}
        self.assertEqual(json.loads(self.request("POST", CATALOG, "owner", previous_app)[2]),
                         {"visuals": [{**short_visual, "cameraRevision": 0}]})
        modern = {**legacy, "maxCameraIds": 20}
        visuals = json.loads(self.request("POST", CATALOG, "owner", modern)[2])["visuals"]
        self.assertEqual({visual["id"]: visual["cameraIds"] for visual in visuals},
                         {body["id"]: channels[:20], short_visual["id"]: ["ch-1"]})

    def test_delete_visual_is_scoped_repeatable_and_survives_stale_devices(self):
        self.gateway.users.add("other-owner")
        visual_id = "a" * 32
        create = {"action": "create-visual", "id": visual_id, "name": "Portão", "cameraIds": ["ch-1"]}
        legacy = {"action": "import-visual", "name": "Antigo", "cameraIds": ["ch-1"], "occurrence": 0}
        delete = {"action": "delete-visual", "id": visual_id}

        def post(viewer, data):
            status, _, body = self.request("POST", CATALOG, viewer, data)
            return status, json.loads(body) if body else None

        for viewer in ("owner", "other-owner"):
            self.assertEqual(post(viewer, create)[0], 200)
        imported = post("owner", legacy)[1]["visual"]
        self.assertEqual(post("owner", {**delete, "id": "bad"})[0], 400)
        for _ in range(2):
            self.assertEqual(post("owner", delete), (200, {"deletedId": visual_id}))
        self.assertEqual(post("owner", create)[0], 410)
        self.assertEqual(post("owner", {"action": "list-visuals"})[1]["visuals"], [imported])
        self.assertEqual(post("other-owner", {"action": "list-visuals"})[1]["visuals"][0]["id"], visual_id)
        self.assertEqual(post("owner", {**delete, "id": imported["id"]})[0], 200)
        self.assertEqual(post("owner", legacy)[1], {"deletedId": imported["id"], "visual": imported})
        self.assertEqual(post("owner", {"action": "list-visuals"})[1]["visuals"], [])

    def test_legacy_visual_import_is_repeatable_and_does_not_revert_a_rename(self):
        legacy = {"action": "import-visual", "name": "Meu visual", "cameraIds": ["old-channel", "ch-1"],
                  "occurrence": 0}
        status, _, payload = self.request("POST", CATALOG, "owner", legacy)
        self.assertEqual(status, 200)
        visual = json.loads(payload)["visual"]
        self.assertEqual(visual["cameraRevision"], 0)
        rename = {"action": "rename-visual", "id": visual["id"], "name": "Novo nome", "previousName": legacy["name"]}
        self.assertEqual(self.request("POST", CATALOG, "owner", rename)[0], 200)
        self.assertEqual(json.loads(self.request("POST", CATALOG, "owner", legacy)[2]),
                         {"visual": {**visual, "name": "Novo nome"}})
        duplicate = json.loads(self.request("POST", CATALOG, "owner", {**legacy, "occurrence": 1})[2])["visual"]
        self.assertNotEqual(duplicate["id"], visual["id"])
        self.assertEqual(duplicate["cameraIds"], legacy["cameraIds"])
        self.assertEqual(self.request("POST", CATALOG, "owner", {**legacy, "name": "\u0085"})[0], 200)
        for invalid in [{"cameraIds": ["ch-1", "ch-1"]}, {"cameraIds": ["INVALID"]}, {"name": " "},
                        {"occurrence": True}, {"name": "\ud800"}, {"name": "\ufeff"}]:
            with self.subTest(invalid=invalid):
                self.assertEqual(self.request("POST", CATALOG, "owner", {**legacy, **invalid})[0], 400)

    def test_visuals_survive_reopening_the_existing_status_database(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "camera-status.sqlite3"
            store = CameraStatusStore(path)
            visual = {"id": "a" * 32, "name": "Visão geral", "cameraIds": ["ch-2", "ch-1"], "cameraRevision": 0}
            try:
                store.update("ch-1", "online")
                self.assertEqual(store.create_visual("owner", visual["id"], visual["name"], visual["cameraIds"]), visual)
            finally:
                store.close()
            store = CameraStatusStore(path)
            try:
                self.assertEqual(store.list_visuals("owner"), [visual])
                self.assertEqual(store.get("ch-1")["status"], "online")
            finally:
                store.close()

    def test_edit_of_a_visual_from_the_previous_schema_persists_and_preserves_renames(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / "camera-status.sqlite3"
        channels = [{**self.gateway.entries["ch-1"], "id": f"ch-{index}"} for index in range(1, 4)]
        visual_id = "a" * 32
        other = {"id": "b" * 32, "name": "Entrada", "cameraIds": ["ch-1"]}
        with closing(sqlite3.connect(path)) as connection, connection:
            connection.execute("""
                CREATE TABLE camera_visuals (
                    viewer TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
                    camera_ids TEXT NOT NULL, UNIQUE (viewer, id)
                )
            """)
            connection.execute("INSERT INTO camera_visuals(viewer, id, name, camera_ids) VALUES (?, ?, ?, ?)",
                               ("owner", visual_id, "Portão", '[ "ch-1","ch-2" ]'))
        store = CameraStatusStore(path)
        self.start_gateway(channels, status_store=store)
        status, _, payload = self.request("POST", CATALOG, "owner", {"action": "list-visuals"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload), {"visuals": [{"id": visual_id, "name": "Portão",
                                                           "cameraIds": ["ch-1", "ch-2"], "cameraRevision": 0}]})
        self.assertEqual(self.request("POST", CATALOG, "owner", {"action": "create-visual", **other})[0], 200)
        store.update("ch-1", "online")

        edit = {"action": "edit-visual-cameras", "id": visual_id, "cameraRevision": 0,
                "previousCameraIds": ["ch-1", "ch-2"], "cameraIds": ["ch-3", "ch-1"]}
        rename = {"action": "rename-visual", "id": visual_id, "name": "Obra", "previousName": "Portão"}
        self.assertEqual(self.request("POST", CATALOG, "owner", rename)[0], 200)
        status, _, payload = self.request("POST", CATALOG, "owner", edit)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload), {"visual": {"id": visual_id, "name": "Obra",
                                                          "cameraIds": ["ch-3", "ch-1"], "cameraRevision": 1}})
        self.assertEqual(self.request("POST", CATALOG, "owner", {**rename, "name": "Acesso", "previousName": "Obra"})[0], 200)
        store.close()
        reopened = CameraStatusStore(path)
        self.start_gateway(channels[:2], status_store=reopened)

        status, _, payload = self.request("POST", CATALOG, "OWNER", edit)
        self.assertEqual(status, 200)
        expected = {"id": visual_id, "name": "Acesso", "cameraIds": ["ch-3", "ch-1"], "cameraRevision": 1}
        self.assertEqual(json.loads(payload), {"visual": expected})
        status, _, payload = self.request("POST", CATALOG, "owner", {"action": "list-visuals"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload), {"visuals": [expected, {**other, "cameraRevision": 0}]})
        self.assertEqual(reopened.get("ch-1")["status"], "online")

    def test_edit_compares_the_ordered_previous_selection_and_only_updates_the_owner(self):
        self.gateway.users.add("other-owner")
        for channel in ["ch-2", "ch-3"]:
            self.gateway.entries[channel] = {**self.gateway.entries["ch-1"], "id": channel}
        visual = {"id": "a" * 32, "name": "Portão", "cameraIds": ["ch-1", "ch-2"]}
        self.assertEqual(self.request("POST", CATALOG, "owner", {"action": "create-visual", **visual})[0], 200)
        reorder = {"action": "edit-visual-cameras", "id": visual["id"], "cameraRevision": 0,
                   "previousCameraIds": ["ch-1", "ch-2"], "cameraIds": ["ch-2", "ch-1"]}
        self.assertEqual(self.request("POST", CATALOG, body=reorder)[0], 401)
        self.assertEqual(self.request("POST", CATALOG, "other-owner", {**reorder, "viewer": "owner"})[0], 404)
        self.assertEqual(self.request("POST", CATALOG, "owner", {**reorder, "id": "b" * 32})[0], 404)
        self.assertEqual(self.request("POST", CATALOG, "owner", reorder)[0], 200)
        conflict = {**reorder, "cameraIds": ["ch-1", "ch-3"]}
        self.assertEqual(self.request("POST", CATALOG, "OWNER", conflict)[0], 409)
        listing = self.request("POST", CATALOG, "owner", {"action": "list-visuals"})[2]
        self.assertEqual(json.loads(listing), {"visuals": [{**visual, "cameraIds": ["ch-2", "ch-1"],
                                                           "cameraRevision": 1}]})

    def test_edit_allows_retaining_and_removing_a_missing_legacy_channel(self):
        imported = {"action": "import-visual", "name": "Visão antiga", "occurrence": 0,
                    "cameraIds": ["old-channel", "ch-1"]}
        status, _, payload = self.request("POST", CATALOG, "owner", imported)
        self.assertEqual(status, 200)
        visual = json.loads(payload)["visual"]
        self.assertEqual(len(visual["id"]), 64)
        edit = {"action": "edit-visual-cameras", "id": visual["id"], "cameraRevision": 0,
                "previousCameraIds": ["old-channel", "ch-1"], "cameraIds": ["ch-1", "old-channel"]}
        status, _, payload = self.request("POST", CATALOG, "owner", edit)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload), {"visual": {**visual, "cameraIds": ["ch-1", "old-channel"],
                                                          "cameraRevision": 1}})
        remove = {**edit, "cameraRevision": 1, "previousCameraIds": ["ch-1", "old-channel"], "cameraIds": ["ch-1"]}
        self.assertEqual(self.request("POST", CATALOG, "owner", remove)[0], 200)
        self.assertEqual(self.request("POST", CATALOG, "owner", edit)[0], 409)
        self.assertEqual(self.request("POST", CATALOG, "owner",
                                      {**edit, "cameraRevision": 2, "previousCameraIds": ["ch-1"]})[0], 400)
        listing = self.request("POST", CATALOG, "owner", {"action": "list-visuals"})[2]
        self.assertEqual(json.loads(listing), {"visuals": [{**visual, "cameraIds": ["ch-1"], "cameraRevision": 2}]})

    def test_edit_validates_both_selections_and_accepts_the_maximum_ordered_payload(self):
        channels = [f"{'a' * 46}{index:02}" for index in range(20)]
        for channel in channels:
            self.gateway.entries[channel] = {**self.gateway.entries["ch-1"], "id": channel}
        visual = {"id": "a" * 32, "name": "Visão geral", "cameraIds": channels}
        self.assertEqual(self.request("POST", CATALOG, "owner", {"action": "create-visual", **visual})[0], 200)
        edit = {"action": "edit-visual-cameras", "id": visual["id"], "cameraRevision": 0,
                "previousCameraIds": channels, "cameraIds": channels[::-1]}
        for field in ["cameraIds", "previousCameraIds"]:
            for invalid in [None, "ch-1", [], ["ch-1"] * 2, ["CH-1"], ["a" * 49], [{}], ["ch-1", *channels]]:
                with self.subTest(field=field, invalid=invalid):
                    self.assertEqual(self.request("POST", CATALOG, "owner", {**edit, field: invalid})[0], 400)
        for invalid in [None, "g" * 32, "a" * 31, "a" * 63]:
            with self.subTest(id=invalid):
                self.assertEqual(self.request("POST", CATALOG, "owner", {**edit, "id": invalid})[0], 400)
        for invalid in [None, True, -1, 0.0, "0", 9_007_199_254_740_992]:
            with self.subTest(revision=invalid):
                self.assertEqual(self.request("POST", CATALOG, "owner", {**edit, "cameraRevision": invalid})[0], 400)
        without_revision = {key: value for key, value in edit.items() if key != "cameraRevision"}
        self.assertEqual(self.request("POST", CATALOG, "owner", without_revision)[0], 400)

        self.assertGreater(len(json.dumps(edit)), 2048)
        status, _, payload = self.request("POST", CATALOG, "owner", edit)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload), {"visual": {**visual, "cameraIds": channels[::-1], "cameraRevision": 1}})

    def test_edit_retry_does_not_overwrite_an_intervening_edit_that_restores_the_original_selection(self):
        self.gateway.entries["ch-2"] = {**self.gateway.entries["ch-1"], "id": "ch-2"}
        visual = {"id": "a" * 32, "name": "Entrada", "cameraIds": ["ch-1"]}
        self.assertEqual(self.request("POST", CATALOG, "owner", {"action": "create-visual", **visual})[0], 200)
        first_edit = {"action": "edit-visual-cameras", "id": visual["id"], "cameraRevision": 0,
                      "previousCameraIds": ["ch-1"], "cameraIds": ["ch-2"]}
        second_edit = {**first_edit, "cameraRevision": 1, "previousCameraIds": ["ch-2"], "cameraIds": ["ch-1"]}
        self.assertEqual(self.request("POST", CATALOG, "owner", first_edit)[0], 200)
        self.assertEqual(self.request("POST", CATALOG, "owner", second_edit)[0], 200)
        self.assertEqual(self.request("POST", CATALOG, "owner", first_edit)[0], 409)
        listing = self.request("POST", CATALOG, "owner", {"action": "list-visuals"})[2]
        self.assertEqual(json.loads(listing), {"visuals": [{**visual, "cameraRevision": 2}]})
        self.assertEqual(self.request("POST", CATALOG, "owner", {**first_edit, "cameraRevision": 2})[0], 200)
        self.assertEqual(self.request("POST", CATALOG, "owner", first_edit)[0], 409)

    def test_edit_noop_requires_the_current_revision_and_previous_selection(self):
        visual = {"id": "a" * 32, "name": "Entrada", "cameraIds": ["ch-1"]}
        status, _, payload = self.request("POST", CATALOG, "owner", {"action": "create-visual", **visual})
        self.assertEqual(status, 200)
        noop = {"action": "edit-visual-cameras", "id": visual["id"], "cameraRevision": 0,
                "previousCameraIds": ["ch-1"], "cameraIds": ["ch-1"]}
        status, _, payload = self.request("POST", CATALOG, "owner", noop)
        self.assertEqual(status, 200)
        self.assertEqual(self.request("POST", CATALOG, "owner", {**noop, "cameraRevision": 1})[0], 409)
        self.assertEqual(self.request("POST", CATALOG, "owner", {**noop, "previousCameraIds": ["ch-2"]})[0], 409)
        self.assertEqual(json.loads(payload), {"visual": {**visual, "cameraRevision": 0}})

    def test_catalog_identifies_channels_from_the_same_physical_camera(self):
        sources = [
            ("patio-1", "Pátio · canal 1", {"cloudId": "17", "channel": 0}),
            ("other", "Pátio · canal 1", {"cloudId": "private-icsee-18", "channel": 0}),
            ("patio-2", "Pátio - canal 2", {"cloudId": "17", "channel": 1}),
            ("yoosee-1", "Entrada (Yoosee)", {"deviceId": 17}),
            ("yoosee-2", "Entrada (Yoosee)", {"deviceId": "17"}),
            ("unidentified", "Pátio · canal 3", {}),
            ("no-label", None, {"cloudId": "private-icsee-19", "channel": 0}),
            ("garden", "Jardim · canal 2", {"cloudId": "private-icsee-19", "channel": 1}),
            ("garage", "Garagem", {"deviceId": 42}),
        ]
        sample_password = secrets.token_urlsafe(16)
        self.start_gateway([
            {"id": channel, "label": label, "format": "hevc",
             "command": ["/unused", "/opt/energetico-cameras/v380/source.py"] if channel == "garage" else ["/unused"],
             "input": {"password": sample_password, **settings},
             **({"supportsPtz": True} if channel == "patio-1" else {})}
            for channel, label, settings in sources
        ])
        status, _, response = self.request("POST", CATALOG, "owner", {"action": "list"})
        self.assertEqual(status, 200)
        catalog = json.loads(response)
        for channel in catalog["channels"]:
            self.assertIs(channel.pop("supportsQuality"), True)
        self.assertEqual(catalog, {"channels": [
            {"id": "patio-1", "label": "Pátio · canal 1", "status": "unknown", "lastOnlineAt": None,
             "cameraGroup": "patio-1", "cameraLabel": "Pátio", "cameraApp": "icsee", "supportsPtz": True},
            {"id": "other", "label": "Pátio · canal 1", "status": "unknown", "lastOnlineAt": None,
             "cameraApp": "icsee", "supportsPtz": False},
            {"id": "patio-2", "label": "Pátio - canal 2", "status": "unknown", "lastOnlineAt": None,
             "cameraGroup": "patio-1", "cameraLabel": "Pátio", "cameraApp": "icsee", "supportsPtz": False},
            {"id": "yoosee-1", "label": "Entrada (Yoosee)", "status": "unknown", "lastOnlineAt": None,
             "cameraGroup": "yoosee-1", "cameraLabel": "Entrada (Yoosee)", "cameraApp": "yoosee", "supportsPtz": False},
            {"id": "yoosee-2", "label": "Entrada (Yoosee)", "status": "unknown", "lastOnlineAt": None,
             "cameraGroup": "yoosee-1", "cameraLabel": "Entrada (Yoosee)", "cameraApp": "yoosee", "supportsPtz": False},
            {"id": "unidentified", "label": "Pátio · canal 3", "status": "unknown", "lastOnlineAt": None, "supportsPtz": False},
            {"id": "no-label", "label": None, "status": "unknown", "lastOnlineAt": None,
             "cameraGroup": "no-label", "cameraLabel": "Jardim", "cameraApp": "icsee", "supportsPtz": False},
            {"id": "garden", "label": "Jardim · canal 2", "status": "unknown", "lastOnlineAt": None,
             "cameraGroup": "no-label", "cameraLabel": "Jardim", "cameraApp": "icsee", "supportsPtz": False},
            {"id": "garage", "label": "Garagem", "status": "unknown", "lastOnlineAt": None,
             "cameraApp": "v380", "supportsPtz": False},
        ]})

    def test_request_cannot_choose_a_source_or_access_files_without_a_capability(self):
        self.assertEqual(self.request("POST", CATALOG, "owner",
                                      {"action": "play", "channelId": "https://example.com"})[0], 404)
        self.assertEqual(self.request("GET", MEDIA + "/" + "a" * 43 + "/index.m3u8")[0], 404)
        self.assertEqual(self.request("GET", MEDIA + "/" + "a" * 43 + "/../gateway.py")[0], 404)
        self.assertEqual(self.request("OPTIONS", CATALOG, origin="https://example.com")[0], 403)

    def test_live_stream_copies_the_source_codec_when_the_client_can_play_it(self):
        entry = self.gateway.entries["ch-1"]
        cases = [
            ("h264", True, "live", "copy", "h264.m3u8"),
            ("hevc", True, "live", "copy", "hevc.m3u8"),
            ("hevc", False, "live", "libx264", "index.m3u8"),
            ("h264", False, "playback", "libx264", "index.m3u8"),
        ]
        for codec, direct, operation, encoder, playlist in cases:
            with self.subTest(codec=codec, direct=direct, operation=operation):
                with patch("gateway.subprocess.Popen") as spawn:
                    stream = Stream({**entry, "format": codec, "input": {"operation": operation}},
                                    "/unused", "owner", preview=True, direct=direct)
                    self.addCleanup(stream.close)
                    stream.launch()
                    command = spawn.call_args.args[0]
                    self.assertEqual(command[command.index("-c:v") + 1], encoder)
                    self.assertEqual(command[-1], playlist)
                    self.assertEqual("-vf" in command, encoder != "copy")
                    if playlist == "hevc.m3u8":
                        self.assertIn("hvc1", command)
                        (Path(stream.directory.name) / playlist).write_bytes(b"#EXTINF:2")
                        self.assertTrue(stream.ready())

    def test_playback_endpoints_reject_unknown_quality_values(self):
        for action in ("play", "play-grid"):
            for quality in (None, [], "auto", "FHD"):
                with self.subTest(action=action, quality=quality):
                    status, _, _ = self.request("POST", CATALOG, "owner", {
                        "action": action, "channelId": "ch-1", "channelIds": ["ch-1"], "quality": quality,
                    })
                    self.assertEqual(status, 400)

    def test_explicit_live_quality_caps_output_after_cropping_and_selects_the_icsee_main_stream(self):
        entry = self.gateway.entries["ch-1"]
        for app, settings, lens in (("icsee", {"cloudId": "camera", "channel": 0}, "bottom"),
                                    ("yoosee", {"deviceId": 42}, None),
                                    ("icsee", {"cloudId": "camera", "channel": 0, "quality": "hd"}, None)):
            self.gateway.static_entries["ch-1"] = {
                **entry, "cameraApp": app, "input": settings, "stackedLens": lens,
            }
            self.gateway.update_channel_catalog()
            for quality, width, height in (("sd", 640, 360), ("fhd", 1920, 1080)):
                with self.subTest(app=app, quality=quality, lens=lens), patch("gateway.subprocess.Popen") as spawn:
                    result = self.gateway.start_grid(["ch-1"], "owner", codecs=("hevc",), quality=quality)
                    path = result["paths"]["ch-1"]
                    stream = self.gateway.streams.pop(("owner", "ch-1", quality))
                    try:
                        stream.launch()
                        self.assertTrue(path.endswith("/index.m3u8"))
                        source = json.loads(spawn.return_value.stdin.write.call_args.args[0])
                        expected = {**settings, "quality": "hd"} if app == "icsee" and quality == "fhd" else settings
                        self.assertEqual(source, expected)
                        self.assertEqual(self.gateway.entries["ch-1"]["input"], settings)
                        command = spawn.call_args.args[0]
                        self.assertEqual(command[command.index("-c:v") + 1], "libx264")
                        filters = [command[index + 1] for index, flag in enumerate(command) if flag == "-vf"]
                        self.assertEqual(len(filters), 2 if lens else 1)
                        for output in filters:
                            self.assertIn(f"min(iw,{width})", output)
                            self.assertIn(f"min(ih,{height})", output)
                            self.assertIn("force_original_aspect_ratio=decrease", output)
                        if lens:
                            self.assertTrue(filters[0].startswith("crop=iw:ih/2:0:0,setsar=1,"))
                            self.assertTrue(filters[1].startswith("crop=iw:ih/2:0:ih/2,setsar=1,"))
                    finally:
                        stream.close()

    def test_stacked_lenses_render_the_selected_half_for_live_grid_and_recordings(self):
        for lens, top in (("top", "0"), ("bottom", "ih/2")):
            entry = {**self.gateway.entries["ch-1"], "stackedLens": lens}
            self.gateway.entries["ch-1"] = entry
            for preview, operation in ((False, "live"), (True, "live"), (False, "playback")):
                with self.subTest(lens=lens, preview=preview, operation=operation), patch("gateway.subprocess.Popen") as spawn:
                    _, _, direct = self.gateway._stream_key("ch-1", "owner", [entry["format"]])
                    self.assertFalse(direct)
                    stream = Stream({**entry, "input": {"operation": operation}}, "/unused", "owner", preview=preview, direct=direct)
                    self.addCleanup(stream.close)
                    if preview:
                        stream.launch()
                    command = spawn.call_args.args[0]
                    self.assertEqual(command[command.index("-vf") + 1], f"crop=iw:ih/2:0:{top},setsar=1")
                    self.assertEqual(command[command.index("-c:v") + 1], "libx264")
                    if operation == "live":
                        self.assertEqual(command[command.index("-preset") + 1], "ultrafast")
                        self.assertEqual(command[command.index("-tune") + 1], "zerolatency")
                    else:
                        self.assertEqual(command[command.index("-preset") + 1], "veryfast")
                        self.assertNotIn("-tune", command)
                    self.assertEqual(command[-1], "index.m3u8")

    def test_lens_views_share_a_live_capture_and_close_it_after_the_last_view(self):
        from gateway import StackedLensStream
        entry = self.gateway.entries["ch-1"]
        pool = {}
        with patch("gateway.subprocess.Popen") as spawn:
            spawn.return_value.poll.return_value = None
            views = [StackedLensStream({**entry, "stackedLens": lens}, "/unused", "owner",
                                       preview=True, pool=pool, key=("owner", "camera", 0))
                     for lens in ("top", "bottom")]
            for view in views:
                self.addCleanup(view.close)
                view.launch()
            self.assertEqual(spawn.call_count, 2)
            capture = views[0].capture
            self.assertIs(capture, views[1].capture)
            cmd = spawn.call_args.args[0]
            for lens, view in zip(("top", "bottom"), views):
                self.assertIn(lens + "/index.m3u8", cmd)
                (Path(capture.directory.name)/lens/"index.m3u8").write_text(lens)
                self.assertEqual(view.read("index.m3u8"), lens.encode())
            views[0].close()
            spawn.return_value.terminate.assert_not_called()
            self.assertTrue(views[1].alive())
            views[1].close()
            self.assertFalse(pool)
            self.assertFalse(Path(capture.directory.name).exists())

    def test_fixed_lens_opened_first_keeps_low_delay_for_the_ptz_sibling(self):
        entry = {**self.gateway.entries["ch-1"], "format": "h264", "input": {"cloudId": "stacked", "channel": 0}}
        self.gateway.static_entries = {
            "top": {**entry, "id": "top", "stackedLens": "top", "supportsPtz": False},
            "bottom": {**entry, "id": "bottom", "stackedLens": "bottom", "supportsPtz": True},
        }
        self.gateway.update_channel_catalog()
        with patch("gateway.subprocess.Popen") as spawn:
            spawn.return_value.poll.return_value = None
            for channel in ("top", "bottom"):
                stream = self.gateway._open_stream(("owner", channel, False))
                self.addCleanup(stream.close)
            self.assertEqual(spawn.call_count, 2, "as lentes compartilham a captura")
            command = spawn.call_args.args[0]
            durations = [command[i + 1] for i, part in enumerate(command) if part == "-hls_time"]
            self.assertEqual(durations, ["0.6", "0.6"])
            with self.assertRaises(PlaybackError) as blocked:
                self.gateway.move("top", "owner", "left")
            self.assertEqual(blocked.exception.status, 404)

    def test_fragmented_mp4_media_uses_scoped_paths_and_correct_mime(self):
        capability = secrets.token_urlsafe(32)
        stream = MagicMock(capability=capability, playlist="hevc.m3u8", startup_deadline=1)
        stream.read.return_value = b"fixture"
        self.gateway.streams[("owner", "ch-1", True)] = stream
        stream.last_request = stream.expires = float("inf")
        base = f"{MEDIA}/{capability}/"
        for filename in ("init.mp4", "segment-00000001.m4s"):
            status, headers, body = self.request("GET", base + filename)
            self.assertEqual((status, body), (200, b"fixture"))
            self.assertIn(("Content-Type", "video/mp4"), headers)
        self.assertEqual(self.request("GET", base + "hevc.m3u8?ready=1")[0], 204)
        self.assertEqual(self.request("GET", base + "index.m3u8?ready=1")[0], 404)
        self.assertEqual(self.request("GET", base + "../another.mp4")[0], 404)

    def test_live_uses_one_second_segments_with_the_same_retention_window(self):
        entry = self.gateway.entries["ch-1"]
        for preview, direct, operation, duration, keyframe_interval in (
            (False, False, "live", "1", "10"),
            (False, True, "live", "1", None),
            (True, True, "live", "1", None),
            (True, False, "live", "1", "6"),
            (False, False, "playback", "2", "20"),
        ):
            with self.subTest(preview=preview, direct=direct, operation=operation):
                with patch("gateway.subprocess.Popen") as spawn:
                    stream = Stream({**entry, "input": {"operation": operation}},
                                    "/unused", "owner", preview=preview, direct=direct)
                    self.addCleanup(stream.close)
                    if preview:
                        stream.launch()
                    command = spawn.call_args.args[0]
                    self.assertEqual(command[command.index("-hls_time") + 1], duration)
                    self.assertNotIn("-hls_init_time", command)
                    if preview:
                        self.assertEqual(command[command.index("-hls_list_size") + 1], "24")
                        self.assertEqual(command[command.index("-hls_delete_threshold") + 1], "32")
                        if not direct:
                            self.assertEqual(command[command.index("-vf") + 1], "fps=6,scale=384:-2")
                    interval = command[command.index("-g") + 1] if "-g" in command else None
                    self.assertEqual(interval, keyframe_interval)

    def test_ptz_encodes_short_segments_without_frame_lookahead(self):
        entry = {**self.gateway.entries["ch-1"], "supportsPtz": True}
        for preview, lens, operation, segment_seconds, low_delay in (
            (True, "bottom", "live", 0.6, True),
            (False, None, "live", 0.6, True),
            (True, None, "live", 0.6, True),
            (False, "bottom", "playback", 2.0, False),
        ):
            with self.subTest(preview=preview, lens=lens, operation=operation):
                stream = Stream({**entry, "input": {"operation": operation}},
                                "/unused", "owner", preview=True)
                stream.preview = preview
                output = stream._hls_output(lens, "")
                self.assertEqual(float(output[output.index("-hls_time") + 1]), segment_seconds)
                self.assertEqual("-tune" in output, low_delay)
                if low_delay:
                    self.assertEqual(output[output.index("-tune") + 1], "zerolatency")
                    self.assertGreater(int(output[output.index("-hls_list_size") + 1]) * segment_seconds, 7)

    def test_raw_live_input_uses_a_shorter_probe_than_recordings_or_transport_streams(self):
        entry = self.gateway.entries["ch-1"]
        for codec, mode, expected in (
            ("h264", "live", "500000"),
            ("hevc", "live", "500000"),
            ("mpegts", "live", "1500000"),
            ("hevc", "playback", "1500000"),
        ):
            with self.subTest(codec=codec, mode=mode), patch("gateway.subprocess.Popen") as spawn:
                stream = Stream({**entry, "format": codec, "input": {"operation": mode}}, "/unused", "owner")
                self.addCleanup(stream.close)
                command = spawn.call_args.args[0]
                self.assertEqual(command[command.index("-analyzeduration") + 1], expected)

    def test_compatible_preview_does_not_displace_direct_playback_for_the_same_viewer(self):
        channel = "ch-1"
        _, _, direct = self.request("POST", CATALOG, "owner",
                                    {"action": "play-grid", "channelIds": [channel], "codecs": ["hevc"]})
        _, _, compatible = self.request("POST", CATALOG, "owner",
                                        {"action": "play-grid", "channelIds": [channel]})
        self.assertEqual(len(self.gateway.streams), 2)
        self.assertTrue(json.loads(direct)["paths"][channel].endswith("/hevc.m3u8"))
        self.assertTrue(json.loads(compatible)["paths"][channel].endswith("/index.m3u8"))

    def test_grid_authorizes_once_and_checks_each_preview_without_authenticating_again(self):
        import gateway
        from time import monotonic

        for index in range(2, 21):
            channel = f"{'a' * 46}{index:02}"
            self.gateway.entries[channel] = {**self.gateway.entries["ch-1"], "id": channel}
        channels = list(self.gateway.entries)
        authorize = self.gateway.identity
        with patch.object(self.gateway, "identity", wraps=authorize) as identity, patch.object(gateway, "Stream") as source:
            def preview(entry, _ffmpeg, viewer, *, preview, direct, quality):
                stream = MagicMock()
                stream.mode = "live"
                stream.channel, stream.viewer = entry["id"], viewer
                stream.preview = preview
                stream.capability = secrets.token_urlsafe(32)
                stream.direct, stream.quality = direct, quality
                stream.playlist = "index.m3u8"
                stream.path = f"{MEDIA}/{stream.capability}/{stream.playlist}"
                stream.last_request = monotonic()
                stream.started_at = None
                stream.startup_deadline = None if preview else stream.last_request + 40
                def launch():
                    stream.started_at = monotonic()
                    stream.startup_deadline = monotonic() + 40
                stream.launch.side_effect = launch
                stream.expires = stream.last_request + 60
                stream.alive.return_value = True
                stream.ready.return_value = False
                stream.ready_to_play.side_effect = stream.ready
                return stream
            source.side_effect = preview
            status, _, result = self.request("POST", CATALOG, "owner",
                                             {"action": "play-grid", "channelIds": channels})
            self.assertEqual(status, 200)
            grid = json.loads(result)
            self.assertEqual(grid["busy"], [])
            paths = grid["paths"]
            self.assertEqual(list(paths), channels)
            self.assertTrue(all(call.kwargs["preview"] for call in source.call_args_list))
            for channel in channels[:7]:
                self.assertEqual(self.request("GET", paths[channel] + "?ready=1")[0], 202)
            for channel in channels[:6]:
                self.gateway.streams[("owner", channel, False)].launch.assert_called_once()
            seventh = self.gateway.streams[("owner", channels[6], False)]
            seventh.launch.assert_not_called()
            stream = self.gateway.streams[("owner", channels[0], False)]
            stream.ready.return_value = True
            stream.read.return_value = b"#EXTM3U\n#EXTINF:2"
            self.assertEqual(self.request("GET", paths[channels[0]] + "?ready=1")[0], 204)
            self.assertEqual(self.request("GET", paths[channels[6]] + "?ready=1")[0], 202)
            seventh.launch.assert_called_once()
            self.assertEqual(self.request("GET", paths[channels[0]])[0], 200)
            self.assertEqual(identity.call_count, 1)
            self.gateway.entries["ch-21"] = {**self.gateway.entries["ch-1"], "id": "ch-21"}
            self.assertEqual(self.request("POST", CATALOG, "owner",
                                          {"action": "play-grid", "channelIds": [*channels, "ch-21"]})[0], 400)
            self.assertEqual(self.request("POST", CATALOG, "owner",
                                          {"action": "play-grid", "channelIds": ["ch-21"]})[0], 429)
            self.assertEqual(self.gateway.start(channels[0], "owner"), paths[channels[0]])
            stream.last_request -= 13
            self.assertEqual(self.request("GET", paths[channels[0]])[0], 200)
            for channel in channels[1:]:
                self.gateway.streams.pop(("owner", channel, False))
            another_grid = self.gateway.start_grid(channels, "another")
            self.assertEqual(list(another_grid["paths"]), channels[:-1])
            self.assertEqual(another_grid["busy"], channels[-1:])
            self.assertEqual(self.request("GET", paths[channels[0]])[0], 200)
            self.assertEqual(self.request("POST", CATALOG, "owner",
                                          {"action": "play-grid", "channelIds": [*channels[:-1], channels[0]]})[0], 400)

    def test_slow_previews_leave_room_for_the_next_wave_and_expire_without_their_own_poll(self):
        import gateway
        from types import SimpleNamespace

        now = 100
        names = [f"ch-{index}" for index in range(1, 14)]
        streams = {}
        for name in names:
            self.gateway.entries[name] = {**self.gateway.entries["ch-1"], "id": name}

        def open_stream(entry, _ffmpeg, viewer, *, preview, direct, quality):
            name = entry["id"]
            stream = SimpleNamespace(
                viewer=viewer, channel=name, direct=direct, quality=quality, preview=preview, mode="live",
                last_request=now, expires=300, startup_deadline=None, started_at=None, has_video=False,
                capability=secrets.token_urlsafe(32), playlist="index.m3u8",
                alive=lambda: True, ready=lambda: False,
                ready_to_play=lambda: False, close=MagicMock(),
            )
            stream.path = f"{MEDIA}/{stream.capability}/{stream.playlist}"

            def launch():
                stream.started_at = now
                stream.startup_deadline = now + 75

            stream.launch = launch
            streams[name] = stream
            return stream

        with (patch.object(gateway.time, "monotonic", side_effect=lambda: now),
              patch("gateway.Stream", side_effect=open_stream)):
            self.gateway.start_grid(names, "owner")
            poll = lambda name: self.gateway.preview_ready(streams[name].capability)
            for name in names:
                self.assertFalse(poll(name))
            self.assertEqual([streams[name].started_at for name in names], [100] * 6 + [None] * 7)
            now = 104
            for name in names[6:]:
                self.assertFalse(poll(name))
            self.assertEqual([streams[name].started_at for name in names], [100] * 6 + [104] * 6 + [None])
            for now in (120, 132, 145, 158, 170, 174):
                for name in names[:-1]:
                    streams[name].last_request = now - 2
                    streams[name].close.assert_not_called()
                self.assertFalse(poll(names[-1]))
                self.assertIsNone(streams[names[-1]].started_at)
            now = 175
            self.assertFalse(poll(names[-1]))
            self.assertEqual(streams[names[-1]].started_at, now)
            for name in names[:6]:
                streams[name].close.assert_called_once()
            for name in names[6:12]:
                streams[name].close.assert_not_called()

    def test_frozen_playlist_expires_while_manifest_downloads_keep_the_session_active(self):
        entry = self.gateway.entries["ch-1"]
        stream = Stream(entry, "/unused", "owner", preview=True)
        stream.directory = tempfile.TemporaryDirectory()
        self.addCleanup(stream.close)
        stream.startup_deadline = 145
        stream.alive = lambda: True
        stream.expires = 300
        self.gateway.streams[("owner", "ch-1", False)] = stream
        manifest = Path(stream.directory.name) / stream.playlist
        with patch("gateway.time.monotonic") as clock:
            clock.return_value = 100
            manifest.write_text("#EXTM3U\n#EXTINF:2\nsegment-00000010.ts\n")
            self.assertTrue(stream.ready())
            self.gateway.expire(check_progress=True)
            clock.return_value = 140
            manifest.write_text("#EXTM3U\n#EXTINF:2\nsegment-00000011.ts\n")
            self.gateway.expire(check_progress=True)
            clock.return_value = 260
            stream.last_request = 260
            self.assertTrue(self.gateway.get(stream.capability, stream.playlist))
            self.gateway.expire(check_progress=True)
            self.assertTrue(self.gateway.streams)
            clock.return_value = 270
            self.gateway.expire(check_progress=True)
            self.assertFalse(self.gateway.streams)

    def test_preview_recovery_waits_for_fresh_segments_from_a_stalled_source(self):
        entry = self.gateway.entries["ch-1"]
        stream = Stream(entry, "/unused", "owner", preview=True)
        stream.directory = tempfile.TemporaryDirectory()
        self.addCleanup(stream.close)
        stream.startup_deadline = 175
        stream.alive = lambda: True
        self.gateway.streams[("owner", "ch-1", False)] = stream
        manifest = Path(stream.directory.name) / stream.playlist
        with patch("gateway.time.monotonic") as clock:
            clock.return_value = 100
            manifest.write_text("#EXTM3U\n#EXTINF:2\nsegment-00000010.ts\n")
            self.assertTrue(self.gateway.preview_ready(stream.capability))
            clock.return_value = 125
            stream.last_request = 124
            self.assertFalse(self.gateway.preview_ready(stream.capability))
            manifest.write_text("#EXTM3U\n#EXTINF:2\nsegment-00000011.ts\n")
            self.assertTrue(self.gateway.preview_ready(stream.capability))

    def test_active_live_encoder_survives_capability_expiry_and_renews_with_authentication(self):
        entry = self.gateway.entries["ch-1"]
        for action in ("play", "play-grid"):
            with self.subTest(action=action), patch("gateway.time.monotonic") as clock:
                clock.return_value = 100
                stream = Stream(entry, "/unused", "owner", preview=True)
                stream.preview = action == "play-grid"
                stream.directory = tempfile.TemporaryDirectory()
                stream.alive = lambda: True
                stream.startup_deadline = 175
                key = ("owner", "ch-1", False)
                self.gateway.streams[key] = stream
                try:
                    manifest = Path(stream.directory.name) / stream.playlist
                    manifest.write_text("#EXTM3U\n#EXTINF:2\nsegment-00000001.ts\n")
                    self.assertTrue(stream.ready_to_play())
                    old_path = stream.path
                    clock.return_value = stream.expires - 1
                    stream.last_request = clock.return_value - 2
                    manifest.write_text("#EXTM3U\n#EXTINF:2\nsegment-00000002.ts\n")
                    self.assertEqual(self.request("GET", old_path)[0], 200)
                    clock.return_value += 2
                    self.assertEqual(self.request("GET", old_path)[0], 404)
                    self.assertIs(self.gateway.streams.get(key), stream)
                    self.assertEqual(self.request("POST", CATALOG, "another", {"action": action})[0], 403)
                    body = {"action": action, "channelId": "ch-1", "channelIds": ["ch-1"]}
                    status, _, payload = self.request("POST", CATALOG, "owner", body)
                    self.assertEqual(status, 200)
                    refreshed = json.loads(payload)
                    new_path = refreshed["paths"]["ch-1"] if stream.preview else refreshed["path"]
                    self.assertIs(self.gateway.streams[key], stream)
                    self.assertNotEqual(new_path, old_path)
                    self.assertEqual(self.request("GET", new_path)[0], 200)
                    self.assertEqual(self.request("GET", old_path)[0], 404)
                    clock.return_value += 46
                    self.assertEqual(self.request("GET", new_path)[0], 404)
                    self.assertNotIn(key, self.gateway.streams)
                finally:
                    self.gateway.streams.pop(key, None)
                    stream.close()

    def test_authenticated_renewal_keeps_the_live_url_and_does_not_keep_an_idle_source(self):
        entry = self.gateway.entries["ch-1"]
        self.gateway.users.add("another")
        with patch("gateway.time.monotonic", return_value=100) as clock:
            stream = Stream(entry, "/unused", "owner", preview=True)
            stream.directory = tempfile.TemporaryDirectory()
            stream.alive = lambda: True
            stream.startup_deadline = 175
            self.addCleanup(stream.close)
            self.gateway.streams[("owner", "ch-1", False)] = stream
            manifest = Path(stream.directory.name) / stream.playlist
            manifest.write_text("#EXTM3U\n#EXTINF:2\nsegment-00000001.ts\n")
            self.assertTrue(stream.ready())
            request = {"action": "renew-live", "paths": [stream.path]}
            expiration = stream.expires
            clock.return_value = expiration - 1
            stream.last_request = expiration - 3
            self.assertEqual(self.request("GET", stream.path)[0], 200)
            self.assertEqual(self.request("POST", CATALOG, body=request)[0], 401)
            self.assertEqual(self.request("POST", CATALOG, "another", request)[0], 200)
            self.assertEqual(stream.expires, expiration)
            stream.mode = "playback"
            self.assertEqual(self.request("POST", CATALOG, "owner", request)[0], 200)
            self.assertEqual(stream.expires, expiration)
            stream.mode = "live"
            self.assertEqual(self.request("POST", CATALOG, "owner", request)[0], 200)
            self.assertEqual(stream.last_request, expiration - 1)
            clock.return_value = expiration + 1
            self.assertEqual(self.request("GET", stream.path)[0], 200)
            clock.return_value += 25
            self.assertEqual(self.request("POST", CATALOG, "owner", request)[0], 200)
            self.assertEqual(self.request("GET", stream.path)[0], 404)

    def test_full_grid_can_be_renewed_in_one_authenticated_request(self):
        paths = [f"{MEDIA}/{index:043d}/index.m3u8" for index in range(21)]
        with patch.object(self.gateway, "renew_live", wraps=self.gateway.renew_live) as renew:
            body = {"action": "renew-live", "paths": paths[:20]}
            self.assertGreater(len(json.dumps(body)), 1024)
            self.assertEqual(self.request("POST", CATALOG, body=body)[0], 401)
            self.assertEqual(self.request("POST", CATALOG, "owner", body)[0], 200)
            renew.assert_called_once_with(paths[:20], "owner")
            self.assertEqual(self.request("POST", CATALOG, "owner", {**body, "paths": paths})[0], 400)

    def test_authenticated_renewal_only_accepts_live_playlist_paths(self):
        for paths in (["https://example.com/live.m3u8"], ["x"] * 21, "playlist"):
            with self.subTest(paths=paths):
                self.assertEqual(self.request("POST", CATALOG, "owner",
                                              {"action": "renew-live", "paths": paths})[0], 400)

    def test_reconnect_replaces_only_a_stale_source_with_the_same_live_path(self):
        from gateway import PlaybackError

        entry = self.gateway.entries["ch-1"]
        key = ("owner", "ch-1", False)
        for action in ("play", "play-grid"):
            with self.subTest(action=action), patch("gateway.time.monotonic", return_value=100) as clock:
                stream = Stream(entry, "/unused", "owner", preview=True)
                stream.preview = action == "play-grid"
                stream.directory = tempfile.TemporaryDirectory()
                stream.alive = lambda: True
                stream.startup_deadline = 175
                self.addCleanup(stream.close)
                self.gateway.streams[key] = stream
                manifest = Path(stream.directory.name) / stream.playlist
                manifest.write_text("#EXTM3U\n#EXTINF:2\nsegment-00000001.ts\n")
                self.assertTrue(stream.ready_to_play())
                old_path = stream.path
                body = {"action": action, "channelId": "ch-1", "channelIds": ["ch-1"],
                        "replacePath": old_path}
                self.assertEqual(self.request("POST", CATALOG, "owner", body)[0], 200)
                self.assertIs(self.gateway.streams[key], stream)
                clock.return_value = 121
                stream.last_request = 120
                wrong_path = f"{MEDIA}/{secrets.token_urlsafe(32)}/index.m3u8"
                replacement = MagicMock(mode="live", expires=200, startup_deadline=175,
                                        capability=secrets.token_urlsafe(32))
                replacement.path = f"{MEDIA}/{replacement.capability}/index.m3u8"
                replacement.ready_to_play.return_value = True
                if action == "play-grid":
                    self.gateway.start_grid(["ch-1"], "owner", replace_path=wrong_path)
                    self.assertIs(self.gateway.streams[key], stream)
                def elapse(seconds):
                    clock.return_value += seconds

                with (patch("gateway.Stream", return_value=replacement),
                      patch("gateway.time.sleep", side_effect=elapse)):
                    status, _, payload = self.request("POST", CATALOG, "owner", body)
                self.assertEqual(status, 200)
                result = json.loads(payload)
                self.assertEqual(result["paths"]["ch-1"] if action == "play-grid" else result["path"], replacement.path)
                self.assertRaises(PlaybackError, self.gateway.get, stream.capability, stream.playlist)
                self.assertIs(self.gateway.streams.pop(key), replacement)

    def test_full_grid_changes_only_the_requested_camera_and_honors_the_idle_grace(self):
        channels = [f"ch-{index}" for index in range(1, 21)]
        for channel in channels[1:]:
            self.gateway.entries[channel] = {**self.gateway.entries["ch-1"], "id": channel}
        with patch("gateway.time.monotonic", return_value=100) as clock:
            grid = self.gateway.start_grid(channels, "owner", codecs=("hevc",))
            previous = grid["paths"]["ch-1"]
            unchanged = {channel: grid["paths"][channel] for channel in channels[1:]}
            for quality in ("sd", "fhd", None):
                with self.subTest(quality=quality):
                    body = {"action": "play-grid", "channelIds": ["ch-1"], "replacePath": previous, "codecs": ["hevc"]}
                    if quality is not None:
                        body["quality"] = quality
                    status, _, result = self.request("POST", CATALOG, "owner", body)
                    self.assertEqual(status, 200)
                    self.assertEqual(json.loads(result), {"paths": {}, "busy": ["ch-1"], "retryAfterMs": 5000})
                    clock.return_value += 5
                    status, _, result = self.request("POST", CATALOG, "owner", body)
                    self.assertEqual(status, 200)
                    updated = json.loads(result)["paths"]["ch-1"]
                    self.assertNotEqual(updated, previous)
                    self.assertEqual(len(self.gateway.streams), 20)
                    actual = {stream.channel: stream.path for stream in self.gateway.streams.values()}
                    self.assertEqual(actual, {**unchanged, "ch-1": updated})
                    previous = updated

    def test_quality_handoff_does_not_close_a_shared_stream_or_accept_another_channels_path(self):
        self.gateway.entries["ch-2"] = {**self.gateway.entries["ch-1"], "id": "ch-2"}
        self.gateway.users.add("second-owner")
        with (patch("gateway.MAX_STREAMS", 2), patch("gateway.time.monotonic", return_value=100) as clock):
            paths = self.gateway.start_grid(["ch-1", "ch-2"], "owner", quality="sd")["paths"]
            clock.return_value += 5
            for viewer, path in (("owner", paths["ch-2"]), ("second-owner", paths["ch-1"])):
                with self.assertRaises(PlaybackError) as blocked:
                    self.gateway.start_grid(["ch-1"], viewer, quality="fhd", replace_path=path)
                self.assertEqual(blocked.exception.status, 429)
            self.gateway.start_grid(["ch-1"], "owner", quality="sd")
            clock.return_value += 5
            with self.assertRaises(PlaybackError) as busy:
                self.gateway.start_grid(["ch-1"], "owner", quality="fhd", replace_path=paths["ch-1"])
            self.assertEqual(busy.exception.status, 429)
            self.assertEqual({stream.path for stream in self.gateway.streams.values()}, set(paths.values()))

    def test_full_gateway_hands_off_a_single_live_stream_to_an_explicit_quality(self):
        def launch(stream):
            stream.startup_deadline = 175
            stream.alive = lambda: True
            stream.ready_to_play = lambda: True

        with (patch("gateway.MAX_STREAMS", 1), patch("gateway.time.monotonic", return_value=100) as clock,
              patch.object(Stream, "launch", launch)):
            previous = self.gateway.start("ch-1", "owner", codecs=("hevc",))
            body = {"action": "play", "channelId": "ch-1", "quality": "fhd", "replacePath": previous}
            status, _, result = self.request("POST", CATALOG, "owner", body)
            self.assertEqual(status, 429)
            self.assertEqual(json.loads(result), {"retryAfterMs": 5000})
            clock.return_value += 5
            status, _, result = self.request("POST", CATALOG, "owner", body)
            self.assertEqual(status, 200)
            current = json.loads(result)["path"]
            self.assertTrue(current.endswith("/index.m3u8"))
            self.assertNotEqual(current, previous)
            self.assertEqual([stream.path for stream in self.gateway.streams.values()], [current])

    def test_full_gateway_hands_off_between_explicit_live_and_recordings_in_both_directions(self):
        with (patch("gateway.MAX_STREAMS", 1), patch("gateway.time.monotonic", return_value=100) as clock,
              patch("gateway.subprocess.Popen") as spawn, patch.object(Stream, "ready_to_play", return_value=True)):
            spawn.return_value.poll.return_value = None
            self.gateway.recording_tokens[("owner", "ch-1", "saved")] = (200, {"file_name": "recorded"})
            live = self.gateway.start_grid(["ch-1"], "owner", quality="fhd")["paths"]["ch-1"]
            self.assertEqual(self.gateway.start("ch-1", "owner", quality="fhd", replace_path=live), live)
            recording = {"action": "play-recording", "channelId": "ch-1", "recordingId": "saved", "replacePath": live}
            status, _, result = self.request("POST", CATALOG, "owner", recording)
            self.assertEqual(status, 429)
            self.assertEqual(result, b'{"retryAfterMs": 5000}')
            clock.return_value += 5
            status, _, result = self.request("POST", CATALOG, "owner", recording)
            self.assertEqual(status, 200)
            recorded = json.loads(result)["path"]
            self.assertNotEqual(recorded, live)
            self.assertEqual([(stream.path, stream.mode) for stream in self.gateway.streams.values()],
                             [(recorded, "playback")])
            reopen = {"action": "play-grid", "channelIds": ["ch-1"], "quality": "fhd", "replacePath": recorded}
            status, _, result = self.request("POST", CATALOG, "owner", reopen)
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(result), {"paths": {}, "busy": ["ch-1"], "retryAfterMs": 5000})
            clock.return_value += 5
            status, _, result = self.request("POST", CATALOG, "owner", reopen)
            self.assertEqual(status, 200)
            reopened = json.loads(result)["paths"]["ch-1"]
            self.assertNotIn(reopened, (live, recorded))
            self.assertEqual([(stream.path, stream.mode) for stream in self.gateway.streams.values()],
                             [(reopened, "live")])

    def test_opening_recordings_from_explicit_quality_preserves_the_other_live_path(self):
        for shared in (False, True):
            with (self.subTest(shared=shared), patch("gateway.MAX_STREAMS", 2),
                  patch("gateway.time.monotonic", return_value=100) as clock,
                  patch("gateway.subprocess.Popen") as spawn, patch.object(Stream, "ready_to_play", return_value=True)):
                spawn.return_value.poll.return_value = None
                regular = self.gateway.start_grid(["ch-1"], "owner")["paths"]["ch-1"]
                explicit = self.gateway.start_grid(["ch-1"], "owner", quality="sd")["paths"]["ch-1"]
                if shared:
                    self.gateway.start_grid(["ch-1"], "owner", quality="sd")
                    self.assertEqual(self.gateway.start("ch-1", "owner", quality="sd", replace_path=explicit), explicit)
                clock.return_value += 5
                try:
                    if shared:
                        with self.assertRaises(PlaybackError) as error:
                            self.gateway.start("ch-1", "owner", {"file_name": "recorded"}, replace_path=explicit)
                        self.assertEqual(error.exception.status, 429)
                        self.assertEqual({stream.path for stream in self.gateway.streams.values()}, {regular, explicit})
                    else:
                        recorded = self.gateway.start("ch-1", "owner", {"file_name": "recorded"}, replace_path=explicit)
                        self.assertEqual({(stream.path, stream.mode) for stream in self.gateway.streams.values()},
                                         {(regular, "live"), (recorded, "playback")})
                        next_recording = self.gateway.start("ch-1", "owner", {"file_name": "next"}, replace_path=recorded)
                        self.assertNotEqual(next_recording, recorded)
                        self.assertEqual({stream.path for stream in self.gateway.streams.values()}, {regular, next_recording})
                finally:
                    for stream in self.gateway.streams.values():
                        stream.close()
                    self.gateway.streams.clear()

    def test_decoder_fallback_reuses_only_an_inactive_preview_from_the_same_account(self):
        import gateway

        entry = self.gateway.entries["ch-1"]
        previous = MagicMock(preview=True, mode="live", last_request=98, expires=200,
                             startup_deadline=None, shared=False,
                             path=f"{MEDIA}/{secrets.token_urlsafe(32)}/hevc.m3u8")
        previous.alive.return_value = True
        others = {("owner", f"ch-{index}", True): MagicMock(preview=True, last_request=99, expires=200,
                                                          startup_deadline=None)
                  for index in range(2, gateway.MAX_STREAMS + 1)}
        self.gateway.streams = {("owner", "ch-1", True): previous, **others}
        with patch("gateway.time.monotonic", return_value=100):
            with self.assertRaises(gateway.PlaybackError) as denied:
                self.gateway.start_grid(["ch-1"], "another", replace_path=previous.path)
            self.assertEqual(denied.exception.status, 429)
            result = self.gateway.start_grid(["ch-1"], "owner", replace_path=previous.path)
            self.assertEqual(result, {"paths": {}, "busy": ["ch-1"], "retryAfterMs": 3000})
            previous.close.assert_not_called()
        with (patch("gateway.time.monotonic", return_value=103),
              patch("gateway.Stream", return_value=MagicMock(path=f"{MEDIA}/compatible/index.m3u8"))):
            result = self.gateway.start_grid(["ch-1"], "owner", replace_path=previous.path)
            self.assertEqual(result["paths"], {"ch-1": f"{MEDIA}/compatible/index.m3u8"})
            self.assertEqual(len(self.gateway.streams), gateway.MAX_STREAMS)
            previous.close.assert_called_once()
            for stream in others.values():
                stream.close.assert_not_called()

    def test_decoder_fallback_preserves_a_preview_opened_in_a_second_tab(self):
        import gateway

        previous = MagicMock(preview=True, mode="live", last_request=98, expires=200,
                             startup_deadline=None, shared=False,
                             path=f"{MEDIA}/{secrets.token_urlsafe(32)}/hevc.m3u8")
        self.gateway.streams[("owner", "ch-1", True)] = previous
        with (patch.object(gateway, "MAX_STREAMS", 1),
              patch("gateway.time.monotonic") as clock):
            clock.return_value = 100
            self.gateway.start_grid(["ch-1"], "owner", codecs=("hevc",))
            self.assertTrue(previous.shared)
            clock.return_value = 106
            with self.assertRaises(gateway.PlaybackError) as busy:
                self.gateway.start_grid(["ch-1"], "owner", replace_path=previous.path)
            self.assertEqual(busy.exception.status, 429)
        previous.close.assert_not_called()

    def test_twenty_streams_remain_available_until_individually_expired(self):
        import gateway
        from concurrent.futures import ThreadPoolExecutor
        names = [f"camera-{index}" for index in range(1, 21)]
        overflow = "camera-21"
        config = {"origins": [], "viewers": ["owner"], "ffmpeg": "/unused", "channels": [
            {"id": name, "label": name, "format": "hevc", "command": ["/unused"]}
            for name in [*names, overflow]
        ]}
        class FakeStream:
            def __init__(self, entry, ffmpeg, viewer, *, preview=False, direct=False, quality=None):
                self.channel, self.viewer = entry["id"], viewer
                self.mode = entry.get("input", {}).get("operation", "live")
                self.preview = preview
                self.capability = self.channel
                self.direct = direct
                self.path = f"{MEDIA}/{self.capability}/index.m3u8"
                self.startup_deadline = 1
                self.last_request, self.expires = gateway.time.monotonic(), gateway.time.monotonic() + 60
                self.has_video = True
                self.closed = False
            def alive(self): return not self.closed
            def ready(self): return True
            def ready_to_play(self): return self.ready()
            def read(self, filename): return b"#EXTINF" if filename.endswith(".m3u8") else b"video"
            def close(self): self.closed = True
        with patch.object(gateway, "Stream", FakeStream):
            server = Gateway(config)
            with ThreadPoolExecutor(max_workers=8) as pool:
                list(pool.map(lambda name: server.start(name, "owner"), names))
            for name in names:
                self.assertEqual(server.get(name, "segment-1.ts"), b"video")
            with self.assertRaises(gateway.PlaybackError) as error:
                server.start(overflow, "owner")
            self.assertEqual(error.exception.status, 429)
            server.streams[("owner", names[0], False)].last_request -= 13
            server.start(overflow, "owner")
            with self.assertRaises(gateway.PlaybackError) as expired:
                server.get(names[0], "segment-1.ts")
            self.assertEqual(expired.exception.status, 404)
            self.assertEqual(server.get(overflow, "segment-1.ts"), b"video")

    def test_only_the_latest_idle_single_live_stream_is_retained_and_yields_to_a_grid(self):
        import gateway

        def mock_stream(name, used_at, *, preview=False):
            stream = MagicMock(mode="live", preview=preview, has_video=True,
                               last_request=used_at, expires=160, startup_deadline=1,
                               path=f"{MEDIA}/{name}/index.m3u8")
            stream.alive.return_value = stream.ready.return_value = True
            return stream

        server = self.gateway
        for index in range(2, gateway.MAX_STREAMS + 2):
            channel = f"ch-{index}"
            server.entries[channel] = {**server.entries["ch-1"], "id": channel}
        older, recent = mock_stream("older", 80), mock_stream("recent", 83)
        recent_channel = f"ch-{gateway.MAX_STREAMS + 1}"
        older_key, recent_key = ("owner", "ch-1", False), ("owner", recent_channel, False)
        server.streams.update({older_key: older, recent_key: recent})
        with patch.object(gateway.time, "monotonic", return_value=100):
            self.assertEqual(server.start(recent_channel, "owner"), recent.path)
            self.assertNotIn(older_key, server.streams)
            older.close.assert_called_once()
            recent.close.assert_not_called()

        with (patch.object(gateway.time, "monotonic", return_value=113),
              patch("gateway.Stream", side_effect=lambda entry, *args, **kwargs:
                    mock_stream(entry["id"], 113, preview=kwargs["preview"]))):
            grid = server.start_grid([f"ch-{index}" for index in range(1, gateway.MAX_STREAMS + 1)], "owner")
            self.assertEqual(len(grid["paths"]), gateway.MAX_STREAMS)
            self.assertEqual(grid["busy"], [])
            self.assertNotIn(recent_key, server.streams)
            recent.close.assert_called_once()
        expired = mock_stream("expired", 100)
        server.streams = {recent_key: expired}
        with patch.object(gateway.time, "monotonic", return_value=146):
            server.expire()
        self.assertFalse(server.streams)
        expired.close.assert_called_once()

    def test_a_reopened_stream_is_claimed_before_a_contending_grid_can_evict_it(self):
        import gateway

        server = self.gateway
        server.entries["ch-2"] = {**server.entries["ch-1"], "id": "ch-2"}
        stream = MagicMock(mode="live", preview=False, has_video=True, last_request=80,
                           expires=160, startup_deadline=1, path=f"{MEDIA}/existing/index.m3u8")
        stream.alive.return_value = stream.ready.return_value = True
        server.streams[("owner", "ch-1", False)] = stream
        lock = server.lock
        grid_status = []

        class ContendingGrid:
            def __enter__(self):
                lock.acquire()

            def __exit__(self, *_):
                lock.release()
                if grid_status:
                    return
                grid_status.append(None)
                try:
                    server.start_grid(["ch-2"], "owner")
                except gateway.PlaybackError as error:
                    grid_status[0] = error.status

        with (patch.object(gateway, "MAX_STREAMS", 1),
              patch.object(gateway.time, "monotonic", return_value=100),
              patch.object(server, "lock", ContendingGrid())):
            self.assertEqual(server.start("ch-1", "owner"), stream.path)
        self.assertEqual(grid_status, [429])
        stream.close.assert_not_called()

    def test_motion_requires_the_viewers_own_live_stream_and_a_valid_direction(self):
        import gateway
        class FakeStream:
            channel, viewer, mode = "ch-1", "owner", "live"
            startup_deadline = 1
            def __init__(self): self.moves = []
            def alive(self): return True
            def control(self, direction): self.moves.append(direction)
        config = {"origins": [], "viewers": ["owner"], "ffmpeg": "/unused", "channels": [
            {"id": "ch-1", "label": "Camera", "format": "hevc", "command": ["/unused"], "supportsPtz": True},
            {"id": "ch-2", "label": "Canal fixo", "format": "hevc", "command": ["/unused"], "supportsPtz": False},
        ]}
        instance = Gateway(config)
        instance.expire = lambda: None
        stream = FakeStream()
        instance.streams[("owner", "ch-1", False)] = stream
        instance.move("ch-1", "owner", "left")
        self.assertEqual(stream.moves, ["left"])
        for viewer, direction in [("other", "left"), ("owner", "reboot")]:
            with self.assertRaises(gateway.PlaybackError):
                instance.move("ch-1", viewer, direction)
        fixed_stream = FakeStream()
        instance.streams[("owner", "ch-2", False)] = fixed_stream
        with self.assertRaises(gateway.PlaybackError) as denied:
            instance.move("ch-2", "owner", "left")
        self.assertEqual(denied.exception.status, 404)
        self.assertEqual(fixed_stream.moves, [])

    def test_http_motion_checks_identity_and_rejects_untrusted_directions(self):
        self.assertEqual(self.request("POST", CATALOG, body={"action": "move", "channelId": "ch-1", "direction": "up"})[0], 401)
        self.assertEqual(self.request("POST", CATALOG, "another", {"action": "move", "channelId": "ch-1", "direction": "up"})[0], 403)
        self.assertEqual(self.request("POST", CATALOG, "owner", {"action": "move", "channelId": [], "direction": "up"})[0], 400)

    def test_motion_can_target_the_owned_live_profile_by_playlist_path(self):
        self.gateway.entries["ch-1"]["supportsPtz"] = True
        self.gateway.users.add("second-owner")
        with patch("gateway.subprocess.Popen") as spawn:
            spawn.return_value.poll.return_value = None
            paths = {quality: self.gateway.start_grid(["ch-1"], "owner", quality=quality)["paths"]["ch-1"]
                     for quality in ("sd", "fhd")}
            for stream in self.gateway.streams.values():
                stream.launch()
                stream.control = MagicMock()
                self.addCleanup(stream.close)
            body = {"action": "move", "channelId": "ch-1", "direction": "up", "path": paths["sd"]}
            self.assertEqual(self.request("POST", CATALOG, "second-owner", body)[0], 404)
            self.assertEqual(self.request("POST", CATALOG, "owner", body)[0], 200)
            self.gateway.streams[("owner", "ch-1", "sd")].control.assert_called_once_with("up")
            self.gateway.streams[("owner", "ch-1", "fhd")].control.assert_not_called()
        self.assertEqual(self.request("POST", CATALOG, "owner", {"action": "move", "channelId": "ch-1", "direction": "reboot"})[0], 400)

    def test_recordings_are_opaque_scoped_to_user_and_channel(self):
        import gateway
        from types import SimpleNamespace
        secret = secrets.token_urlsafe(16)
        config = {"origins": [], "viewers": ["owner"], "ffmpeg": "/unused", "channels": [
            {"id": "ch-1", "label": "Camera", "format": "hevc", "command": ["/unused"],
             "input": {"password": secret}}]}
        instance = Gateway(config)
        records = [{"start_time": "2026-11-23 10:00:00", "end_time": "2026-11-23 10:05:00",
                    "file_name": "/private/camera-file", "channel": 0}]
        result = SimpleNamespace(returncode=0, stdout=json.dumps(records).encode())
        with patch.object(gateway.subprocess, "run", return_value=result):
            listed = instance.recordings("ch-1", "owner", "2026-11-23")
        self.assertEqual(len(listed), 1)
        self.assertNotIn("file_name", listed[0])
        self.assertNotIn("private", json.dumps(listed))
        self.assertNotIn(secret, json.dumps(listed))
        token = listed[0]["id"]
        with self.assertRaises(gateway.PlaybackError):
            instance.recording_entry("ch-1", "other", token)
        self.assertEqual(instance.recording_entry("ch-1", "owner", token)["file_name"], "/private/camera-file")
        with self.assertRaises(gateway.PlaybackError):
            instance.recordings("ch-1", "owner", "invalid")
        with patch.object(gateway.subprocess, "run", return_value=result) as run:
            instance.recordings("ch-1", "owner", "2026-11-23", "14")
            sent = json.loads(run.call_args.kwargs["input"])
            self.assertEqual(sent["hour"], 14)
        with self.assertRaises(gateway.PlaybackError):
            instance.recordings("ch-1", "owner", "2026-11-23", "24")

    def test_camera_status_probe_copies_video_without_transcoding(self):
        import gateway
        config = {"origins": [], "viewers": ["owner"], "ffmpeg": "/unused", "channels": [
            {"id": "ch-1", "label": "Camera", "format": "hevc", "command": ["/unused"],
             "input": {"channel": 2}}]}
        instance = Gateway(config)
        entry = instance.entries["ch-1"]
        with patch.object(gateway, "Stream") as stream_type:
            stream = stream_type.return_value
            stream.alive.return_value = True
            stream.ready_to_play.return_value = True
            self.assertEqual(instance.probe_icsee_channel(entry), "online")
            stream_type.assert_called_once_with(
                {**entry, "input": {"channel": 2, "statusProbe": True}},
                "/unused", gateway.STATUS_PROBE_VIEWER, preview=True, direct=True,
            )
            stream.close.assert_called_once_with()
        self.assertEqual(entry["input"], {"channel": 2})
        self.assertEqual(instance.streams, {})

    def test_recording_query_does_not_overload_several_live_streams(self):
        import gateway
        config = {"origins": [], "viewers": ["owner"], "ffmpeg": "/unused", "channels": [
            {"id": "ch-1", "label": "Camera", "format": "hevc", "command": ["/unused"]}]}
        instance = Gateway(config)
        instance.expire = lambda: None
        now = gateway.time.monotonic()
        instance.streams = {
            ("owner", name, False): MagicMock(last_request=now)
            for name in ("one", "two")
        }
        with patch.object(gateway.subprocess, "run") as runner:
            with self.assertRaises(gateway.PlaybackError) as error:
                instance.recordings("ch-1", "owner", "2026-11-23")
            self.assertEqual(error.exception.status, 429)
            runner.assert_not_called()
        instance.streams.clear()
        instance.query_active = True
        with self.assertRaises(gateway.PlaybackError) as error:
            instance.start("ch-1", "owner")
        self.assertEqual(error.exception.status, 429)


if __name__ == "__main__":
    unittest.main()

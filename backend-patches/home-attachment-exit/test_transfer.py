"""Exercise the installed transfer methods with a disposable conversation."""
import ast
import copy
import hashlib
import json
from pathlib import Path
import re
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import patch


STAGE = "confirming_portal_transfer"
BRIDGE_METHODS = {"portal_home_attachment_transfer", "_portal_saved_context", "_portal_attachment_id"}
WORKFLOW_METHODS = {"_finish_portal_transfer_exit", "_all_state_attachments"}


def load_methods(bridge_path, workflow_path, baseline):
    namespace = {
        "copy": copy, "hashlib": hashlib, "json": json, "Path": Path, "re": re,
        "normalize_channel_events": lambda event: [event],
        "portal_channel_payload": lambda payload, identity: {"message_id": payload["messageId"]},
    }
    bridge, workflow = [path.read_bytes() for path in (bridge_path, workflow_path)]
    if not baseline:
        from patch_transfer import patch_bridge, patch_workflow
        bridge, workflow = patch_bridge(bridge), patch_workflow(workflow)
    for source, class_name, methods, helpers in (
        (bridge, "ChannelBridge", BRIDGE_METHODS, {"AttachmentUnavailableError"}),
        (workflow, "WorkflowEngine", WORKFLOW_METHODS, {"_supply_payroll_split_frozen"}),
    ):
        nodes = ast.parse("from __future__ import annotations").body
        for node in ast.parse(source).body:
            if isinstance(node, (ast.ClassDef, ast.FunctionDef)) and node.name in helpers:
                nodes.append(node)
            if isinstance(node, ast.ClassDef) and node.name == class_name:
                node.bases = []
                node.body = [method for method in node.body
                             if isinstance(method, ast.FunctionDef) and method.name in methods]
                nodes.append(node)
        exec(compile(ast.Module(body=nodes, type_ignores=[]), class_name, "exec"), namespace)
    return namespace


class Store:
    def __init__(self, state):
        self.state = state
        self.writes = 0

    def load(self, key):
        return copy.deepcopy(self.state), self.writes

    def save(self, state, etag):
        assert etag == self.writes
        self.state = copy.deepcopy(state)
        self.writes += 1
        return self.writes


class TransferTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        path = Path(self.temp.name)
        (path / "owner").mkdir()
        (path / "owner/new.pdf").write_bytes(b"original")
        new = {"object_name": "owner/new.pdf", "message_id": "new"}
        old = {"object_name": "owner/old.pdf", "message_id": "old", "existing_attachment": True}
        other = {"object_name": "owner/other.pdf", "message_id": "other"}
        (path / other["object_name"]).write_bytes(b"unselected")
        self.attachment = new
        self.identity = {"oid": "test-account"}
        self.bridge = MODULE["ChannelBridge"]()
        self.bridge.lock = threading.Lock()
        self.bridge.portal_owners = types.SimpleNamespace(authorize=lambda *args, **kwargs: None)
        self.engine = self.bridge.engine = MODULE["WorkflowEngine"]()
        self.store = self.engine.state_store = Store({
            "key": "owner", "flow": "asset_registration", "stage": "selecting_fields",
            "batch_id": "draft-batch", "step_index": 2, "attachments": [new, old, other],
        })
        self.engine.media_repository = types.SimpleNamespace(directory=path)
        self.engine.active_flow_status = lambda state: state.get("flow")
        self.engine._new_state = lambda event, key: {"stage": "choosing_group", "batch_id": "menu-batch"}
        self.engine._queue_draft_exit = lambda state, draft: self.assertIsNone(draft)
        self.engine._mark_processed = lambda state, mid: state.setdefault("processed_message_ids", []).append(mid)
        self.engine._save = self.store.save
        self.engine._draft_transition_result = lambda state, draft: {}
        self.engine._send_start_group_menu = lambda state, text: self.messages.append(text)
        self.engine._send_portal_transfer_exit_prompt = lambda state: self.messages.append("transfer prompt")
        self.engine._prompt_portal_transfer_exit = self.stage_transfer
        self.bridge._portal_state = lambda identity: ("owner", self.store.load("owner")[0])
        self.messages = []
        self.bridge.messenger = types.SimpleNamespace(reset=self.messages.clear, drain=self.messages.copy)
        self.attachment_id = self.bridge._portal_attachment_id(self.identity, self.store.state, new)
        self.context = self.bridge._portal_saved_context(self.store.state)[0]
        mocked_modules = patch.dict(sys.modules, {
            "workflow_drafts": types.SimpleNamespace(DRAFT_BUSY_STAGES={"committing"}),
            "workflow": types.SimpleNamespace(PORTAL_TRANSFER_EXIT_STAGE=STAGE),
        })
        mocked_modules.start()
        self.addCleanup(mocked_modules.stop)

    def stage_transfer(self, event, state, etag, *, selected_attachments, home_receipt):
        state["pending_portal_transfer"] = {"resume_stage": state["stage"],
                                             "selected_attachments": selected_attachments, **home_receipt}
        state["stage"] = STAGE
        self.store.save(state, etag)
        return {"status": "awaiting_portal_transfer"}

    def request(self, **body):
        return self.bridge.portal_home_attachment_transfer(
            self.identity, {"messageId": "new-click", "attachmentIds": [self.attachment_id],
                            "expectedContextId": self.context, **body}, allowed_emails=set())

    def pending(self, *, legacy=False):
        self.store.state["stage"] = STAGE
        pending = {"resume_stage": "selecting_fields"}
        if not legacy:
            pending.update(home_message_id="first-click", home_context_id=self.context,
                           home_attachment_ids=[self.attachment_id], selected_attachments=[self.attachment])
        self.store.state["pending_portal_transfer"] = pending

    def assert_menu(self, response):
        result, = response["results"]
        self.assertTrue(result["returned_to_main_menu"])
        self.assertEqual(result["portal_transfer_decision"], "transfer")
        self.assertEqual(self.store.state["attachments"], [self.attachment])
        self.assertEqual(self.store.state["stage"], "choosing_group")
        self.assertNotIn("pending_portal_transfer", self.store.state)
        self.assertEqual((Path(self.temp.name) / self.attachment["object_name"]).read_bytes(), b"original")
        self.assertEqual(self.store.state["processed_message_ids"], ["new-click"])
        self.assertIn("QUAL ÁREA VOCÊ DESEJA ACESSAR?", response["messages"][0])

    def test_existing_client_can_confirm_new_transfer(self):
        staged = self.request(messageId="first-click")
        self.assertEqual(staged["results"][0]["status"], "awaiting_portal_transfer")
        self.assert_menu(self.request(operation="confirm", homeTransferReceipt={
            "requestId": "first-click", "contextId": self.context, "attachmentIds": [self.attachment_id],
        }))
        self.assertEqual(self.store.writes, 2)

    def test_home_recovers_interrupted_transfer_from_original_or_reopened_screen(self):
        for reopened in (False, True):
            with self.subTest(reopened=reopened):
                self.pending()
                self.store.writes = 0
                expected = self.bridge._portal_saved_context(self.store.state)[0] if reopened else self.context
                self.assert_menu(self.request(expectedContextId=expected))
                with self.assertRaisesRegex(ValueError, "O fluxo mudou"):
                    self.request(expectedContextId=expected)
                self.assertEqual(self.store.writes, 1)
                self.store.state.update(flow="asset_registration", stage="selecting_fields",
                                        batch_id="draft-batch", step_index=2)

    def test_home_recovers_legacy_pending_transfer_only_for_selected_file(self):
        self.pending(legacy=True)
        self.assert_menu(self.request())
        self.assertEqual(self.store.writes, 1)

    def test_stale_context_and_changed_selection_never_finish_pending_transfer(self):
        self.pending()
        before = copy.deepcopy(self.store.state)
        with self.assertRaisesRegex(ValueError, "O fluxo mudou"):
            self.request(expectedContextId="stale-context")
        with self.assertRaisesRegex(ValueError, "Retome a transferência"):
            self.request(attachmentIds=["a" * 64])
        self.assertEqual(self.store.state, before)
        self.assertEqual(self.store.writes, 0)

    def test_incomplete_selection_and_payroll_write_remain_protected(self):
        self.pending()
        self.store.state["pending_launch_payroll"] = {"supplies_split": {"write": {"status": "frozen"}}}
        before = copy.deepcopy(self.store.state)
        with self.assertRaisesRegex(ValueError, "conferência do rateio"):
            self.request()
        self.assertEqual(self.store.state, before)
        self.store.state.pop("pending_launch_payroll")
        (Path(self.temp.name) / self.attachment["object_name"]).unlink()
        with self.assertRaises(MODULE["AttachmentUnavailableError"]):
            self.request()
        self.assertEqual(self.store.writes, 0)


if __name__ == "__main__":
    bridge_file, workflow_file = map(Path, sys.argv[1:3])
    MODULE = load_methods(bridge_file, workflow_file, "--baseline" in sys.argv)
    unittest.main(argv=sys.argv[:1], verbosity=2)

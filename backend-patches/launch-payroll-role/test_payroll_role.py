"""Run the private workflow's payroll entry points and portal menu handoff."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import RLock
import unittest
from unittest.mock import Mock, patch

from channel_bridge import (
    ChannelBridge,
    ChannelMessenger,
    PortalMediaStore,
    normalize_channel_events,
    portal_channel_payload,
    portal_public_result,
)
from logic import conversation_key
from test_workflow import WorkflowTests


NOTICE = (
    "O fornecedor em questão não tem cargo atribuído em folha pagamento. "
    "Caso necessário realize a atribuição e depois vincule esse pagamento a folha."
)


class PayrollRoleTests(unittest.TestCase):
    def setUp(self):
        WorkflowTests.setUp(self)
        self.config["limits"]["inactivity_expiration_enabled"] = False
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.state.directory = temporary.name
        self.engine.messenger = self.messenger = ChannelMessenger()
        self.identity = {"oid": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "name": "Teste"}
        self.media_store = PortalMediaStore(data_root=Path(temporary.name))
        event = self.event("submit-original", "confirm_yes")
        self.key = conversation_key(event)
        self.current = self.engine._new_state(event, self.key)
        self.current.update(
            flow="launch",
            stage="notifying",
            sharepoint={"item_id": 701, "attachment_names": ["teste.pdf"]},
            processed_message_ids=["submit-original"],
            completion_trigger_message_id="submit-original",
        )
        self.etag = self.engine._save(self.current, None)
        self.receipt = deepcopy(self.current["sharepoint"])
        self.gallery = Mock()
        self.gallery._field.side_effect = lambda _, label: {"InternalName": label}
        self.gallery._rows.side_effect = self.get_rows
        self.roles = {"10": [], "20": ["PEDREIRO I"]}
        sheet_patch = patch.object(
            self.engine, "_prompt_launch_payroll_sheet_for_current_supplier",
            return_value={"status": "awaiting_launch_payroll_sheet"},
        )
        gallery_patch = patch("launch_gallery.LaunchGalleryService", return_value=self.gallery)
        self.enter_sheet = sheet_patch.start()
        self.addCleanup(sheet_patch.stop)
        gallery_patch.start()
        self.addCleanup(gallery_patch.stop)

    def get_rows(self, name, fields, query):
        _, _, value = query.split(" ", 2)
        value = value.strip("'")
        if name == "FORNECEDORES":
            supplier_id = {"PESSOA A": "10", "PESSOA B": "20"}[value]
            return [{"ID": supplier_id, "CADASTRO": value}]
        self.assertEqual(name, "FUNCIONARIOSRH")
        return [{"IDFORNECEDORORIGEM": value, "CARGO": role} for role in self.roles[value]]

    def event(self, message_id, reply_id):
        payload = portal_channel_payload(
            {"messageId": message_id, "replyId": reply_id}, self.identity,
        )
        return normalize_channel_events(payload)[0]

    @staticmethod
    def launch(item_id, supplier):
        return {
            "item_id": item_id,
            "supplier_source_values": {"EMPREITEIRO": "SIM"},
            "fields": {"FORNECEDOR": supplier},
        }

    def begin(self, *items):
        return self.engine._maybe_prompt_launch_payroll(self.current, self.etag, list(items))

    def assert_warning_and_menu(self, result, notice=NOTICE):
        response = portal_public_result(
            {"status": "processed", "results": [result], "messages": self.messenger.drain()},
            identity=self.identity, media_store=self.media_store, attachments=[],
        )
        self.assertEqual([(item["type"], item["text"]) for item in response["messages"]],
                         [("text", notice)])
        self.assertTrue(response["resetConversation"])
        self.assertEqual(response["deferredMenu"]["delaySeconds"], 1.5)
        self.assertEqual(response["results"][0]["sharepoint_item_id"], 701)
        bridge = ChannelBridge.__new__(ChannelBridge)
        bridge.lock = RLock()
        bridge.engine = self.engine
        bridge.messenger = self.messenger
        bridge.portal_owners = Mock()
        menu = bridge.portal_completion_menu(
            self.identity, response["deferredMenu"]["completionId"], allowed_emails=set(),
        )
        self.assertEqual(menu["results"], [{"status": "sent"}])
        (poll,) = menu["messages"]
        self.assertIn("QUAL ÁREA VOCÊ DESEJA ACESSAR?", poll["question"])
        state, _ = self.state.load(self.key)
        self.assertNotIn("pending_launch_payroll", state)
        self.assertEqual(state["sharepoint"], self.receipt)
        self.assertEqual(self.sharepoint.items, {})
        self.enter_sheet.assert_not_called()

    def test_no_rh_record_returns_to_main_menu(self):
        self.assert_warning_and_menu(self.begin(self.launch(701, "PESSOA A")))

    def test_existing_blank_cargo_returns_to_main_menu(self):
        self.roles["10"] = ["  "]
        self.assert_warning_and_menu(self.begin(self.launch(701, "PESSOA A")))

    def test_registered_cargo_opens_existing_assignment(self):
        result = self.begin(self.launch(701, "PESSOA B"))
        self.assertEqual(result["status"], "awaiting_launch_payroll_sheet")
        self.enter_sheet.assert_called_once()
        self.assertNotIn("launch_payroll_role_notice", self.current)

    def test_checks_only_selected_payroll_suppliers_in_batch(self):
        result = self.begin(self.launch(701, "PESSOA A"), self.launch(702, "PESSOA B"))
        self.assertEqual(result["status"], "awaiting_launch_payroll_selection")
        self.messenger.drain()
        result = self.engine._handle_launch_payroll_entries_reply(
            self.event("select-702", "launch_payroll_selected:702"), self.current, result["etag"],
        )
        self.assertEqual(result["status"], "awaiting_launch_payroll_sheet")
        self.enter_sheet.assert_called_once()

    def test_selected_batch_with_missing_role_skips_sheet(self):
        result = self.begin(self.launch(701, "PESSOA A"), self.launch(702, "PESSOA B"))
        self.messenger.drain()
        result = self.engine._handle_launch_payroll_entries_reply(
            self.event("select-both", "launch_payroll_selected:701,702"), self.current, result["etag"],
        )
        self.assert_warning_and_menu(result)

    def test_replay_of_payment_confirmation_preserves_warning_and_menu(self):
        self.begin(self.launch(701, "PESSOA A"))
        self.messenger.drain()
        self.assert_warning_and_menu(self.engine.handle(self.event("submit-original", "confirm_yes")))

    def test_lookup_failure_does_not_claim_role_is_missing(self):
        self.gallery._rows.side_effect = TimeoutError("SharePoint indisponível")
        self.assert_warning_and_menu(
            self.begin(self.launch(701, "PESSOA A")),
            "Não foi possível consultar o cargo em folha de pagamento. "
            "Tente vincular este pagamento à folha depois.",
        )


if __name__ == "__main__":
    unittest.main()

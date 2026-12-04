"""Exercise the actual portal chat poll and the post-launch payment branch."""
from contextlib import nullcontext
import itertools
import unittest
from unittest.mock import patch

from workflow import LAUNCH_PAYROLL_SHEET_STAGE, WorkflowEngine
from channel_bridge import ChannelMessenger


class MeasurementLinkTests(unittest.TestCase):
    def setUp(self):
        engine = self.engine = WorkflowEngine.__new__(WorkflowEngine)
        engine.config = {"limits": {"max_visible_options": 10}}
        engine.messenger = ChannelMessenger()
        engine.sharepoint = self
        engine._save = lambda state, etag: "checkpoint"
        engine._continue_launch_after_payroll = lambda state, etag: {"status": "completed"}
        engine._launch_payroll_sheets_for_supplier = lambda supplier: [
            {"id": 32, "value": "32", "title": "32 - 12/2026",
             "source_values": {"Id": 32, "FORNECEDOR": supplier}},
            {"id": 22, "value": "22", "title": "22 - 11/2026"}]
        self.ids = itertools.count(1)
        self.entry = {"item_id": 701, "supplier": "EMPREITEIRO A",
                      "fields": {"FORNECEDOR": "EMPREITEIRO A", "FILIAL": "OBRA A", "VALOR UNITÁRIO": "12", "QUANTIDADE": "1"}}
        self.state = {"batch_id": "synthetic", "flow": "launch", "key": "test",
                      "phone_number_id": "portal-admin", "processed_message_ids": [],
                      "stage": LAUNCH_PAYROLL_SHEET_STAGE,
                      "pending_launch_payroll": {"selected_entries": [self.entry], "sheet_entry_index": 0}}
        self.launch = {"ID": "701", "FORNECEDOR": "EMPREITEIRO A", "FILIAL": "OBRA A",
                       "DATA PGTO EFETUADO": "2026-12-04", "_etag": "version",
                       "CONTRATO": None, "MEDICAOPARCIAL": None, "IDFOLHA": None}
        self.contract = {"FORNECEDOR": "EMPREITEIRO A", "FILIAL": "OBRA A", "STATUS": "ATIVO"}
        self.measurement = {"NUMEROCONTRATO": "237", "STATUS": "ATIVO"}
        self.writes = []
        self.payroll = []
        self.after_write_failure = False
        self.before_write_failure = False
        self.addCleanup(patch.stopall)
        patch("launch_gallery.LaunchGalleryService", return_value=self).start()
        patch("payroll_pending.origin_write_lock", return_value=nullcontext()).start()
        patch("payroll_pending.has_unresolved_application", return_value=False).start()
        patch("payroll_pending.load_payroll", side_effect=lambda *_: self.payroll).start()

    def _get(self, name, item_id, fields):
        self.assertEqual((name, item_id), ("LANCAMENTOS", "701"))
        return dict(self.launch)

    def _etag(self, item):
        return item["_etag"]

    def get_item_fields(self, item_id, fields, name):
        rows = {("EMPREITEIRO", 237): self.contract, ("DESCRICAOMEDICOES", 98): self.measurement}
        return dict(rows[(name, item_id)])

    def get_options(self, step, context):
        source = step["source"]
        rows = ([(237, self.contract), (238, {**self.contract, "FILIAL": "OBRA B"}),
                 (239, {**self.contract, "STATUS": "INATIVO"})] if source["list"] == "EMPREITEIRO"
                else [(98, self.measurement), (99, {**self.measurement, "NUMEROCONTRATO": "238"}),
                      (100, {**self.measurement, "STATUS": "INATIVO"})])
        return [{"id": identifier, "title": str(identifier), "source_values": row}
                for identifier, row in rows]

    def update_item_with_etag(self, item_id, changes, etag, name):
        self.assertEqual((item_id, etag, name), (701, "version", "LANCAMENTOS"))
        if self.before_write_failure:
            raise TimeoutError("simulated conditional failure")
        self.writes.append(dict(changes))
        self.launch.update(changes)
        if self.after_write_failure:
            raise TimeoutError("simulated response lost")

    def poll(self):
        return next(message for message in reversed(self.engine.messenger.messages) if message["type"] == "poll")

    def reply(self, reply, *, text=""):
        return self.engine._handle_launch_payroll_sheet_reply(
            {"reply_id": reply, "text": text, "message_id": str(next(self.ids))}, self.state, None)

    def prompt(self):
        self.engine._prompt_launch_payroll_sheet_for_current_supplier(self.state, None)

    def choose_target(self):
        self.prompt()
        self.reply("launch_measurement:701")
        self.assertEqual([item["id"] for item in self.state["options"]], [237])
        self.reply("choice:launch_measurement_contract_701:237")
        self.assertEqual([item["id"] for item in self.state["options"]], [98])
        self.reply("choice:launch_measurement_target_701_237:98")
        self.assertEqual(self.writes, [])
        return "launch_measurement_confirm:701:237:98"

    def test_button_is_immediately_above_the_payroll_decline(self):
        self.prompt()
        options = self.poll()["options"]
        replies = [item["reply"] for item in options]
        index = replies.index("launch_measurement:701")
        self.assertEqual(options[index]["label"], "🏗️ ADICIONAR A UMA MEDIÇÃO")
        self.assertEqual(replies[index + 1], "launch_payroll_no")

    def test_confirms_existing_measurement_with_one_atomic_write(self):
        result = self.reply(self.choose_target())
        self.assertEqual(result["status"], "completed")
        self.assertEqual(self.writes, [{"CONTRATO": "237", "MEDICAOPARCIAL": "98"}])
        self.assertIsNone(self.launch["IDFOLHA"])

    def test_uncertain_save_resumes_without_duplicate_write(self):
        command = self.choose_target()
        self.before_write_failure = True
        self.reply(command)
        self.assertEqual(self.writes, [])
        self.before_write_failure = False
        self.after_write_failure = True
        result = self.reply(command)
        self.assertEqual(result["status"], "completed")
        self.assertEqual(len(self.writes), 1)

    def test_inactive_measurement_and_payroll_conflicts_are_rejected(self):
        command = self.choose_target()
        self.measurement["STATUS"] = "INATIVO"
        self.reply(command)
        self.assertEqual(self.writes, [])
        self.measurement["STATUS"] = "ATIVO"
        self.reply("choice:launch_measurement_target_701_237:98")
        self.payroll.append({"ID": 1000, "IDFOLHA": "32"})
        self.reply(command)
        self.assertEqual(self.writes, [])

    def test_back_and_text_filter_do_not_write(self):
        self.prompt()
        self.reply("launch_measurement:701")
        self.reply("filter_query", text="237")
        self.assertEqual(self.writes, [])
        self.assertNotIn("contract_id", self.state["pending_launch_payroll"]["measurement_link"])
        self.reply("navigation_back")
        self.assertNotIn("measurement_link", self.state["pending_launch_payroll"])

    def test_shared_choice_applies_to_one_payment_and_keeps_the_next(self):
        pending = self.state["pending_launch_payroll"]
        pending.update(sheet_assignment_mode="shared")
        pending["selected_entries"].append({**self.entry, "item_id": 702})
        self.prompt()
        self.reply("launch_measurement:shared")
        self.reply("choice:launch_measurement_contract_701:237")
        self.reply("choice:launch_measurement_target_701_237:98")
        result = self.reply("launch_measurement_confirm:701:237:98")
        self.assertEqual(result["launch_id"], 702)
        self.assertEqual(len(self.writes), 1)
        self.assertNotIn("IDFOLHA", self.entry)


if __name__ == "__main__":
    unittest.main()

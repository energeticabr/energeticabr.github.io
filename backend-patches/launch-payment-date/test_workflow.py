"""Exercise the configured worker without posting real payment data."""

import os
from copy import deepcopy
from datetime import datetime, timedelta
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch
from zoneinfo import ZoneInfo

SOURCE = Path(os.environ["LAUNCH_DATE_SOURCE"])
RUNTIME = Path(os.environ["LAUNCH_DATE_RUNTIME"])
sys.path[:0] = [str(RUNTIME), str(RUNTIME / "worker")]

import worker

worker.__path__.insert(0, str(SOURCE / "worker"))
from worker.config import load_workflow_config
from worker.clients import SharePointClient
from worker.workflow import WorkflowEngine


PLANNED = "DATA PGTO PREVISTO"
PAID = "DATA PGTO EFETUADO"
DUE = "DATA PREVISTO PGTO"
OLD_STEP = "data_pgto_previsto_lancamento"
PAID_STEP = "data_pgto_efetuado_lancamento"


class LaunchPaymentDateTests(unittest.TestCase):
    def setUp(self):
        config = load_workflow_config(SOURCE / "worker/workflow_config.json")
        self.sharepoint = Mock()
        self.sharepoint.ensure_item.side_effect = (81, 82)
        self.sharepoint.verify_item.return_value = {"fields": True, "attachments": True}
        self.sharepoint._same_sharepoint_value.side_effect = SharePointClient._same_sharepoint_value
        store = Mock()
        store.load.return_value = (None, None)
        self.engine = WorkflowEngine(config, store, None, Mock(), self.sharepoint)
        self.engine._save = Mock(return_value="new-etag")
        self.state = {
            "flow": "launch", "key": "qa", "stage": "selecting_fields", "batch_id": "qa",
            "fields": {}, "display_values": {}, "answers": {}, "selections": {},
            "attachments": [], "options": [], "processed_message_ids": [],
        }
        self.steps = self.engine._flow_config(self.state)["steps"]
        self.old_index = next(i for i, step in enumerate(self.steps) if step["key"] == OLD_STEP)
        self.paid_index = next(i for i, step in enumerate(self.steps) if step["key"] == PAID_STEP)

    def test_only_the_effective_date_is_requested(self):
        self.state["step_index"] = self.old_index
        self.assertEqual(self.engine._current_step(self.state)["key"], PAID_STEP)
        self.assertEqual(self.state["step_index"], self.paid_index)

    def test_reply_to_old_card_reissues_effective_date(self):
        self.state["step_index"] = self.old_index
        self.state["attachments"] = [{"sharepoint_name": "qa.pdf"}]
        self.engine._prompt_next_or_summary = lambda state, etag: (
            state["step_index"], self.engine._current_step(state)["key"]
        )
        field = self.engine._handle_step_reply(
            {"text": "29/11/2026", "message_id": "old-card"}, self.state, "etag"
        )
        self.assertEqual(field, (self.old_index, PAID_STEP))
        self.assertNotIn(PAID, self.state["fields"])
        self.assertEqual(self.state["attachments"], [{"sharepoint_name": "qa.pdf"}])

    def test_dates_and_status_come_from_the_effective_answer(self):
        today = datetime.now(ZoneInfo("America/Sao_Paulo")).date()
        for reply, expected in (
            ("launch_paid_today", today.isoformat()),
            ("launch_paid_yesterday", (today - timedelta(days=1)).isoformat()),
            ("23/11/2026", "2026-11-23"),
            ("launch_paid_blank", None),
        ):
            with self.subTest(reply=reply):
                state = deepcopy(self.state)
                state.update(step_index=self.paid_index)
                state["fields"].update({PLANNED: "2026-11-19", PAID: "2026-11-20"})
                self.engine._prompt_next_or_summary = lambda state, etag: (
                    self.engine._current_launch_line_snapshot(state)
                )
                snapshot = self.engine._handle_step_reply(
                    {"text": reply, "message_id": reply}, state, "etag"
                )
                self.assertEqual(snapshot["fields"].get(PAID), expected)
                self.assertEqual(snapshot["fields"].get(PLANNED), expected)
                self.assertEqual(snapshot["display_values"][PLANNED], snapshot["display_values"][PAID])
                self.assertEqual(
                    snapshot["fields"].get("CONCLUÍDO"), "PEDIDO FINALIZADO" if expected else None
                )

    def test_variation_and_summary_edit_keep_only_the_effective_date(self):
        self.state["fields"].update({PLANNED: "2026-11-19", PAID: "2026-11-20"})
        options = self.engine._launch_variation_options(self.state)
        self.assertNotIn(self.old_index, {row["value"] for row in options})
        self.assertIn({"id": 3, "title": "📆 DATA PGTO EFETUADO", "value": self.paid_index}, options)
        editable = {row["value"] for row in self.engine._editable_options(self.state)}
        self.assertNotIn(self.old_index, editable)
        self.assertIn(self.paid_index, editable)

    def test_confirmation_of_an_open_draft_applies_default_before_posting(self):
        self.state["stage"] = "awaiting_confirmation"
        self.state["fields"].update({PLANNED: "2026-11-19", PAID: "2026-11-23"})
        self.engine._commit = lambda state, etag: self.engine._current_launch_line_snapshot(state)
        result = self.engine._handle_confirmation_reply(
            {"reply_id": "confirm_yes", "message_id": "confirmed"}, self.state, "etag"
        )
        self.assertEqual(result["fields"][PLANNED], "2026-11-23")
        self.assertEqual(result["fields"][PAID], "2026-11-23")

    def test_reopened_review_displays_the_same_date_for_both_fields(self):
        self.state["stage"] = "awaiting_confirmation"
        self.state["fields"].update({PLANNED: "2026-11-19", PAID: "2026-11-23"})
        self.state["display_values"][PAID] = "23/11/2026"
        rows = {row["label"]: row["value"] for row in self.engine._summary_rows(self.state)}
        self.assertEqual(rows[PLANNED], "23/11/2026")
        self.assertEqual(rows[PAID], "23/11/2026")

    def test_stale_variation_poll_cannot_reopen_the_old_question(self):
        self.state.update(
            stage="choosing_launch_line_variation",
            options=[{"id": 2, "title": PLANNED, "value": self.old_index}],
        )
        self.engine._send_options = Mock()
        result = self.engine._handle_launch_line_variation_reply(
            {"reply_id": "variacao_linha_lancamento:2", "message_id": "variation-stale"},
            self.state, "etag"
        )
        self.assertEqual(result["status"], "invalid_launch_line_variation")
        self.assertFalse(self.state.get("edit_step_indices"))
        self.assertNotIn(self.old_index, {row["value"] for row in self.state["options"]})

    def test_stale_summary_edit_poll_drops_the_old_choice(self):
        self.state.update(
            stage="editing_field_choice",
            options=[{"id": self.old_index + 1, "title": PLANNED, "value": self.old_index}],
        )
        self.engine._send_filtered_options = Mock()
        result = self.engine._handle_edit_field_reply(
            {"text": "sem correspondência", "message_id": "edit-stale"}, self.state, "etag"
        )
        self.assertEqual(result["status"], "invalid_edit_field")
        self.assertEqual(self.state["options"], [])

    def test_pagination_reissues_a_stale_summary_edit_list(self):
        self.state.update(
            stage="editing_field_choice",
            option_pagination={"step": {"key": "edit_field"}, "options": [
                {"id": self.old_index + 1, "title": PLANNED, "value": self.old_index},
            ]},
        )
        self.state["fields"][PAID] = "2026-11-23"
        self.engine._send_options = Mock()
        self.engine._send_filtered_options = Mock()
        self.engine._send_next_option_page(self.state, "etag")
        self.assertIn(self.paid_index, {row["value"] for row in self.state["options"]})
        self.assertNotIn(self.old_index, {row["value"] for row in self.state["options"]})

    def test_multiple_launch_payload_uses_each_lines_own_effective_date(self):
        self.state["stage"] = "awaiting_confirmation"
        self.state["launch_lines"] = [
            {
                "fields": {PLANNED: "2026-11-19", PAID: paid, "AGRUPAR": "80",
                           "QUANTIDADE": "1", "VALOR UNITÁRIO": "10", "FRETE": "0"},
                "display_values": {}, "answers": {"pedido_lancamento": "PEDIDO EXISTENTE"},
            }
            for paid in ("2026-11-23", "2026-11-24")
        ]
        self.engine._ensure_related_item = Mock(return_value=None)
        self.engine._continue_confirmed_launch = Mock()
        self.engine._commit_multiple_launch(self.state, "etag", self.engine._flow_config(self.state))
        payloads = [call.args[1] for call in self.sharepoint.ensure_item.call_args_list]
        self.assertEqual([(fields[PLANNED], fields[PAID]) for fields in payloads], [
            ("2026-11-23", "2026-11-23"), ("2026-11-24", "2026-11-24"),
        ])

    def test_legacy_cash_recovery_keeps_the_journal_payload(self):
        self.state["stage"] = "committing"
        self.state["launch_cash_writes"] = {"token": {"fields": {PLANNED: "2026-11-19"}}}
        self.state["fields"].update({PLANNED: "2026-11-19", PAID: "2026-11-23"})
        self.engine._apply_derived_fields(self.state)
        self.assertEqual(self.state["fields"][PLANNED], "2026-11-19")

    def prepare_settlement(self):
        self.state.update(flow="payment_settlement", stage="committing")
        self.state["answers"]["submeter_lancamentos"] = "SIM"
        self.state["fields"].update({
            "ID PROVISÃO": "77", DUE: "2026-11-19", PAID: "2026-11-23",
            "FORMAPGTO": "PIX", "QTD": "1", "VALOR TOTAL": "10", "FRETE": "0",
            "FILIAL": "QA", "FORNECEDOR": "QA", "PRODUTO": "QA", "ETAPA": "QA",
        })
        self.engine._provision_refresh_linked_parent_due = Mock()
        self.engine._notify_completed = Mock()

    def commit_settlement(self):
        with patch("worker.workflow.propagate_payroll_row_attachments", return_value=[]):
            return self.engine._commit_payment_settlement(self.state, "etag", self.engine._flow_config(self.state))

    def test_settlement_creates_launch_using_the_paid_date_and_keeps_provision_due(self):
        self.prepare_settlement()
        self.state["launch_payment_date_version"] = 1
        self.commit_settlement()
        self.sharepoint._find_item.assert_not_called()
        payload = self.sharepoint.ensure_item.call_args_list[1].args[1]
        self.assertEqual(payload[PLANNED], "2026-11-23")
        self.assertEqual(payload[PAID], "2026-11-23")
        self.assertEqual(payload["DATA"], "2026-11-19")
        self.assertEqual(self.state["fields"][DUE], "2026-11-19")
        self.assertNotIn(DUE, self.sharepoint.update_item.call_args.args[1])

    def test_settlement_retry_verifies_a_legacy_launch_using_its_stored_date(self):
        self.prepare_settlement()
        self.sharepoint._find_item.return_value = {"Id": 82}
        self.sharepoint.get_item_fields.return_value = {PLANNED: "2026-11-20T02:30:00Z"}
        self.commit_settlement()
        self.assertEqual(self.sharepoint.ensure_item.call_count, 1)
        launch = self.state["sharepoint"]["launch_item"]
        self.assertEqual(launch["item_id"], 82)
        self.assertEqual(launch["expected_fields"][PLANNED], "2026-11-19")
        self.assertEqual(launch["expected_fields"][PAID], "2026-11-23")


if __name__ == "__main__":
    unittest.main()

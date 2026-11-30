"""Use the real workflow and synthetic data. No SharePoint calls are made."""
from copy import deepcopy
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

SOURCE = Path(os.environ["PROVISION_TEST_SOURCE"])
RUNTIME = Path(os.environ["PROVISION_TEST_RUNTIME"])
sys.path[:0] = [str(RUNTIME), str(RUNTIME / "worker")]

import worker

worker.__path__.insert(0, str(SOURCE / "worker"))
from worker.config import load_workflow_config
from worker.payment_provision_group import provision_preview
from worker.workflow import WorkflowEngine


class StopBeforeSharePoint(Exception):
    pass


class ProvisionBlankPaymentMethodTests(unittest.TestCase):
    def setUp(self):
        config = load_workflow_config(SOURCE / "worker/workflow_config.json")
        self.engine = WorkflowEngine(config, None, None, Mock(), object())
        self.state = {
            "flow": "payment", "stage": "selecting_fields", "batch_id": "qa",
            "fields": {"FORNECEDOR": "QA", "FILIAL": "QA", "IMOVEL": "QA"},
            "answers": {"tipo_provisao_pagamento": "UNICO"},
            "display_values": {}, "selections": {}, "processed_message_ids": [],
            "attachments": [],
        }
        self.steps = self.engine._flow_config(self.state)["steps"]
        self.index = next(i for i, step in enumerate(self.steps) if step["key"] == "forma_pagamento")

    def test_creation_skips_the_old_slot_in_both_modes(self):
        for mode in ("UNICO", "MULTIPLOS"):
            with self.subTest(mode=mode):
                state = deepcopy(self.state)
                state["answers"]["tipo_provisao_pagamento"] = mode
                state["step_index"] = self.index
                self.assertEqual(self.engine._current_step(state)["key"], "produto_pagamento")
                self.assertEqual(state["fields"]["FORMAPGTO"], "")

    def test_stale_reply_is_not_used_to_select_a_product(self):
        self.state.update(step_index=self.index, options=[{"id": 17, "value": "SWILE"}])
        self.state["option_pagination"] = {"page": 2}
        self.engine._prompt_next_or_summary = Mock(return_value={"status": "prompt"})
        self.engine._handle_selection_reply = Mock()
        self.engine._handle_step_reply(
            {"reply_id": "17", "message_id": "stale-account"}, self.state, "etag")
        self.engine._handle_selection_reply.assert_not_called()
        self.engine._prompt_next_or_summary.assert_called_once_with(self.state, "etag")
        self.assertIn("stale-account", self.state["processed_message_ids"])
        self.assertEqual(self.state["options"], [])
        self.assertNotIn("option_pagination", self.state)

    def test_stale_draft_resumes_at_product(self):
        self.state.update(step_index=self.index, options=[{"id": 17, "value": "SWILE"}])
        self.engine._save = Mock(return_value="next-etag")
        self.engine._prompt_next_or_summary = lambda state, etag: {
            "field": self.engine._current_step(state)["key"]}
        result = self.engine._resume_draft_prompt(self.state, "etag")
        self.assertEqual(result["field"], "produto_pagamento")
        self.assertEqual(self.state["options"], [])

    def test_variation_keeps_option_identity_and_rejects_old_payment_option(self):
        self.state.update(stage="choosing_provision_variation",
                          options=[{"id": 6, "value": "forma_pagamento", "title": "FORMA DE PAGAMENTO"}])
        options = self.engine._provision_question(self.state)["source"]["options"]
        self.assertNotIn("forma_pagamento", {item["value"] for item in options})
        self.assertEqual(next(item["id"] for item in options
                              if item["value"] == "tem_observacao_pagamento"), 7)
        self.engine._save = Mock(return_value="next-etag")
        self.engine._send_options = Mock()
        self.engine._handle_provision_choice(
            {"reply_id": "6", "message_id": "stale-variation"}, self.state, "etag")
        self.assertEqual(self.state["stage"], "choosing_provision_variation")
        self.assertNotIn("edit_step_indices", self.state)
        self.assertNotIn("forma_pagamento", {item["value"] for item in self.state["options"]})

    def test_review_has_no_payment_method_edit(self):
        self.state["answers"]["forma_pagamento"] = "SWILE"
        self.assertNotIn(self.index, {item["value"] for item in self.engine._editable_options(self.state)})

    def test_stale_edit_does_not_reset_the_discount(self):
        self.state.update(stage="editing_field_choice",
                          options=[{"id": self.index + 1, "value": self.index, "title": "FORMAPGTO"}])
        self.engine._prompt_edit_field = Mock(return_value={"status": "prompt"})
        self.engine._provision_prepare_discount_edit = Mock()
        self.engine._handle_edit_field_reply(
            {"reply_id": str(self.index + 1), "message_id": "stale-edit"}, self.state, "etag")
        self.engine._prompt_edit_field.assert_called_once_with(self.state, "etag")
        self.engine._provision_prepare_discount_edit.assert_not_called()

    def test_progress_summary_omits_a_legacy_payment_method_without_writing(self):
        self.state["answers"]["forma_pagamento"] = "SWILE"
        self.state["fields"]["FORMAPGTO"] = "SWILE"
        original = deepcopy(self.state)
        self.engine._current_flow_title = Mock(return_value="NOVA PROVISÃO")
        rows = self.engine._progress_summary_rows(self.state)
        self.assertNotIn("SWILE", {row["value"] for row in rows})
        self.assertEqual(self.state, original)

    def test_line_preview_only_exposes_a_method_for_a_frozen_or_completed_provision(self):
        self.state["provision_lines"] = [{"fields": {
            "PRODUTO": "QA", "QTD": "1", "VALOR TOTAL": "15", "FORMAPGTO": "SWILE"}}]
        original = deepcopy(self.state)
        self.assertEqual(provision_preview(self.state)["lines"][0]["details"]["paymentMethod"],
                         "Em branco")
        self.assertEqual(self.state, original)
        self.state["provision_commit"] = {"parent_id": "1"}
        self.assertEqual(provision_preview(self.state)["lines"][0]["details"]["paymentMethod"],
                         "SWILE")

    def test_new_payload_blanks_payment_for_parent_and_each_child(self):
        for mode, count in (("UNICO", 1), ("MULTIPLOS", 2)):
            with self.subTest(mode=mode):
                state = deepcopy(self.state)
                state["answers"]["tipo_provisao_pagamento"] = mode
                state["provision_discount"] = {"decision_complete": True, "enabled": False}
                state["provision_lines"] = [
                    {"fields": {"PRODUTO": f"PRODUTO {i}", "FORNECEDOR": "QA", "QTD": "1",
                                "DATA PREVISTO PGTO": "2026-12-02",
                                "VALOR TOTAL": "15", "FORMAPGTO": "SWILE", "FORMA PGTO": "SWILE"}}
                    for i in range(count)
                ]
                self.engine._save = Mock(side_effect=StopBeforeSharePoint)
                with self.assertRaises(StopBeforeSharePoint):
                    self.engine._persist_provision_group(state, "etag", self.engine._flow_config(state))
                progress = state["provision_commit"]
                self.assertEqual(progress["parent_fields"]["FORMAPGTO"], "")
                self.assertEqual(len(progress["children"]), count)
                for item in progress["children"]:
                    self.assertEqual(item["fields"]["FORMAPGTO"], "")
                    self.assertNotIn("FORMA PGTO", item["fields"])
                    self.assertEqual(item["fields"]["VALOR TOTAL"], "15")

    def test_frozen_parent_request_is_reused_verbatim(self):
        parent = {"FORMAPGTO": "SWILE"}
        progress = {"parent_id": None, "parent_fields": parent}
        self.state["provision_commit"] = progress
        self.engine._provision_ensure_once = Mock(side_effect=StopBeforeSharePoint)
        with self.assertRaises(StopBeforeSharePoint):
            self.engine._persist_provision_group(self.state, "etag", self.engine._flow_config(self.state))
        self.assertIs(self.engine._provision_ensure_once.call_args.args[4], parent)
        self.assertEqual(parent["FORMAPGTO"], "SWILE")

    def test_settlement_keeps_the_payment_catalog(self):
        self.state["flow"] = "payment_settlement"
        steps = self.engine._flow_config(self.state)["steps"]
        self.state["step_index"] = next(i for i, step in enumerate(steps)
                                        if step["key"] == "forma_pgto_baixa")
        step = self.engine._current_step(self.state)
        self.assertEqual(step["key"], "forma_pgto_baixa")
        self.assertEqual(step["source"]["list"], "CADASTROCONTA")
        self.assertEqual(step["target_field"], "FORMAPGTO")


if __name__ == "__main__":
    unittest.main()

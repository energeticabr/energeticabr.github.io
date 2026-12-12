"""Exercise the diary flow against an on-host workflow source and configuration."""

import importlib.util
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock


root, source = map(Path, sys.argv[1:3])
sys.argv[1:3] = []
sys.path[:0] = [str(root), str(root / "worker")]
spec = importlib.util.spec_from_file_location("worker.diary_under_test", source)
workflow = importlib.util.module_from_spec(spec)
spec.loader.exec_module(workflow)
config = json.loads((root / "worker/workflow_config.json").read_text())


class DefaultDiaryTypeTest(unittest.TestCase):
    def setUp(self):
        self.event = {
            "kind": "text",
            "sender": "diary-test",
            "conversation_id": "diary-test",
            "message_id": "diary-test-first",
            "trusted_portal": True,
        }
        self.store = Mock()
        self.engine = workflow.WorkflowEngine(config, self.store, None, Mock(), Mock())
        self.engine._save = Mock(return_value="test-etag")
        self.engine._send_options = Mock()
        self.engine._load_existing_item_attachments = Mock()
        self.engine._event_allowed = Mock(return_value=True)
        self.state = self.engine._new_state(self.event, "diary-test")
        self.state.update(flow="construction_diary_fill", stage="selecting_fields")
        self.store.load.return_value = (self.state, "test-etag")
        self.steps = self.engine._flow_config(self.state)["steps"]
        self.engine._selection_options = Mock(
            side_effect=lambda state, step: (
                step["source"]["options"] if step["source"]["type"] == "static"
                else [{"id": 2, "title": "ETAPA TESTE", "value": "ETAPA TESTE"}]
            )
        )

    def select_diary(self, diary_type=None):
        self.engine._apply_selected_option(self.state, self.steps[0], {
            "id": 15,
            "title": "15 - FILIAL TESTE",
            "value": "15",
            "source_values": {
                "Id": 15,
                "FILIAL": "FILIAL TESTE",
                "DATA": "2026-12-11",
                "STATUS": "PENDENTE",
                "TIPO": diary_type,
            },
        })

    def assert_stage_question(self, result):
        self.assertEqual(result["field"], "etapas_diario_obra")
        self.engine._send_options.assert_called_once()
        self.assertEqual(self.engine._send_options.call_args.args[1]["key"], "etapas_diario_obra")

    def test_new_fill_defaults_and_advances_without_posting(self):
        self.select_diary()
        self.assert_stage_question(self.engine._prompt_next_or_summary(self.state, "test-etag"))
        self.assertEqual(self.state["fields"]["TIPO"], "IN LOCO")
        self.assertEqual(self.state["display_values"]["TIPO"], "IN LOCO")
        self.assertEqual(self.state["answers"]["tipo_diario_obra"], "IN LOCO")
        self.assertIsNone(self.state["selected_item_original_fields"]["TIPO"])
        self.assertFalse(self.engine._should_offer_diary_partial_save(self.state))
        self.assertEqual(self.engine.sharepoint.mock_calls, [])

    def test_confirmed_submission_includes_in_loco_for_the_selected_record(self):
        self.select_diary()
        self.engine._prompt_next_or_summary(self.state, "test-etag")
        self.engine.sharepoint.update_item.side_effect = RuntimeError("stop after payload capture")
        with self.assertRaisesRegex(RuntimeError, "stop after payload capture"):
            self.engine._commit_selected_item_update(self.state, "test-etag", self.engine._flow_config(self.state))
        self.engine.sharepoint.update_item.assert_called_once_with(
            15, {"TIPO": "IN LOCO"}, target_list=self.engine._flow_config(self.state)["target_list"]
        )

    def test_existing_remote_type_is_preserved(self):
        self.select_diary("REMOTO")
        self.assert_stage_question(self.engine._prompt_next_or_summary(self.state, "test-etag"))
        self.assertEqual(self.state["fields"]["TIPO"], "REMOTO")
        self.assertEqual(self.state["selected_item_original_fields"]["TIPO"], "REMOTO")

    def test_existing_prompt_resume_uses_default(self):
        self.select_diary()
        self.state["options"] = self.steps[1]["source"]["options"]
        self.assert_stage_question(self.engine._resend_current_prompt(self.state, "test-etag"))
        self.assertEqual(self.state["fields"]["TIPO"], "IN LOCO")

    def test_stale_numeric_reply_does_not_select_stage_with_the_same_id(self):
        self.select_diary()
        self.state["options"] = self.steps[1]["source"]["options"]
        event = {**self.event, "message_id": "stale-type-reply", "text": "2"}
        self.assert_stage_question(self.engine.handle(event))
        self.assertEqual(self.state["fields"]["TIPO"], "IN LOCO")
        self.assertNotIn("ETAPA", self.state["fields"])
        self.assertIn(event["message_id"], self.state["processed_message_ids"])
        self.assertEqual(self.state["navigation_history"], [])

    def test_explicit_edit_from_summary_still_offers_remote_type(self):
        self.select_diary()
        self.state["edit_step_indices"] = [1]
        result = self.engine._prompt_next_or_summary(self.state, "test-etag")
        self.assertEqual(result["field"], "tipo_diario_obra")
        self.assertEqual([item["value"] for item in self.state["options"]], ["IN LOCO", "REMOTO"])

    def test_diary_creation_keeps_type_question(self):
        self.state["flow"] = "construction_diary_create"
        steps = self.engine._flow_config(self.state)["steps"]
        self.state["step_index"] = next(
            index for index, step in enumerate(steps) if step["key"] == "tipo_diario_obra"
        )
        result = self.engine._prompt_next_or_summary(self.state, "test-etag")
        self.assertEqual(result["field"], "tipo_diario_obra")
        self.assertNotIn("TIPO", self.state["fields"])


if __name__ == "__main__":
    unittest.main()

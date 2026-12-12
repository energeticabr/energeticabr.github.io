"""Exercise the completion decision against the patched workflow and fake reads."""
import unittest
from unittest.mock import Mock

from workflow import WorkflowEngine


class AttendanceCompletionTests(unittest.TestCase):
    def setUp(self):
        self.engine = WorkflowEngine.__new__(WorkflowEngine)
        self.engine._attendance_validation_config = Mock(return_value={
            "steps": [{}, {"key": "registro_presenca_pendente", "source": {
                "list": "DESCRITIVOPRESENCA",
                "filters": [
                    {"field": "PRESENCA", "equals": "PENDENTE"},
                    {"field": "DATA", "value_from": "DATA FILTRO PRESENÇA"},
                ],
            }}],
        })
        self.engine._pending_attendance_record_options = Mock(return_value=[])
        self.engine._pending_attendance_date_options = Mock(return_value=[])
        self.engine._send_pending_attendance_validation_report = Mock()
        self.engine._send_options = Mock()
        self.engine._send_text = Mock()
        self.engine._save = Mock(return_value="current-etag")
        self.engine.messenger = Mock()
        self.engine.sharepoint = Mock()
        self.engine.sharepoint.get_options.return_value = []
        self.state = {
            "batch_id": "test-batch",
            "key": "test-conversation",
            "pending_attendance_date_value": "2026-12-11",
        }

    def finish(self):
        return self.engine._pending_attendance_return_to_records(
            self.state, "initial-etag", submitted_count=10
        )

    def test_empty_queue_confirms_the_batch_and_schedules_the_menu(self):
        completion = self.finish()
        self.assertEqual(completion["status"], "pending_attendance_completed")
        self.assertEqual(completion["attendance_submitted_count"], 10)
        self.assertEqual(self.state["stage"], "choosing_group")
        step, context = self.engine.sharepoint.get_options.call_args.args
        self.assertEqual(context, {})
        self.assertEqual(step["source"]["list"], "DESCRITIVOPRESENCA")
        self.assertEqual(step["source"]["filters"], [{"field": "PRESENCA", "equals": "PENDENTE"}])
        self.assertTrue(step["source"]["fetch_all_pages"])
        self.engine.messenger.schedule_deferred.assert_called_once()

    def test_other_date_remains_selectable(self):
        options = [{"id": "pending_attendance_date:1", "value": "2026-12-10"}]
        self.engine._pending_attendance_date_options.return_value = options
        self.assertEqual(self.finish()["status"], "awaiting_pending_attendance_date")
        self.assertEqual(self.state["options"], options)
        self.engine.messenger.schedule_deferred.assert_not_called()

    def test_pending_record_without_selectable_date_blocks_the_menu(self):
        self.engine.sharepoint.get_options.return_value = [{"id": 42}]
        self.assertEqual(self.finish()["status"], "awaiting_pending_attendance_date")
        self.engine.messenger.schedule_deferred.assert_not_called()

    def test_failed_or_invalid_global_read_blocks_the_menu(self):
        for failure in (RuntimeError("SharePoint indisponível"), None):
            with self.subTest(failure=failure):
                self.engine.sharepoint.get_options.side_effect = failure
                self.engine.sharepoint.get_options.return_value = None
                self.assertEqual(self.finish()["status"], "awaiting_pending_attendance_date")
                self.engine.messenger.schedule_deferred.assert_not_called()


if __name__ == "__main__":
    unittest.main()

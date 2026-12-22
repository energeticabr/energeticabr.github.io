import unittest
from unittest.mock import Mock

from workflow import WorkflowEngine
from launch_gallery import LaunchGalleryService, LaunchGalleryError


class ClosedMeasurementTests(unittest.TestCase):
    def test_chat_only_offers_open_measurements(self):
        engine = WorkflowEngine.__new__(WorkflowEngine)
        engine.sharepoint = Mock()
        rows = [
            {"NUMEROCONTRATO": "237", "STATUS": "ATIVO", "DATA FIM": "2026-08-21"},
            {"NUMEROCONTRATO": "237", "STATUS": "INATIVO"},
            {"NUMEROCONTRATO": "237", "STATUS": "ATIVO"},
        ]
        engine.sharepoint.get_options.return_value = [
            {"id": i, "source_values": row} for i, row in enumerate(rows, 97)
        ]
        options = engine._launch_measurement_options({"item_id": 1}, 237)
        self.assertEqual([option["id"] for option in options], [99])

    def test_gallery_options_exclude_closed_measurements(self):
        gallery = LaunchGalleryService.__new__(LaunchGalleryService)
        gallery._catalog = Mock(return_value=[
            {"ID": 98, "STATUS": "ATIVO", "DATA FIM": "2026-08-21"},
            {"ID": 97, "STATUS": "INATIVO"},
            {"ID": 99, "STATUS": "ATIVO"},
        ])
        options = gallery._options("LANCAMENTOS", "MEDICAOPARCIAL", {}, {})
        self.assertEqual([option["value"] for option in options], ["99"])

    def test_stale_gallery_selection_is_revalidated(self):
        gallery = LaunchGalleryService.__new__(LaunchGalleryService)
        gallery._get = Mock(return_value={"NUMEROCONTRATO": "237", "STATUS": "ATIVO", "DATA FIM": "2026-08-21"})
        with self.assertRaises(LaunchGalleryError):
            gallery._check_measurement_pair({"MEDICAOPARCIAL": "98"}, {"CONTRATO": "237"})
        gallery._check_measurement_pair({"MEDICAOPARCIAL": "98"}, {"CONTRATO": "237", "MEDICAOPARCIAL": "98"})


if __name__ == "__main__":
    unittest.main()


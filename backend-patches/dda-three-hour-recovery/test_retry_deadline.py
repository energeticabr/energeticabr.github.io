from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import tempfile
import unittest

from server_worker import retry_due


class RetryDeadlineTests(unittest.TestCase):
    def test_exact_boundary_and_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            now = datetime(2026, 12, 12, 21, 0, 4, tzinfo=timezone.utc)
            self.assertFalse(retry_due(root, now))
            path = root / "collection-retry.json"
            path.write_text(json.dumps({"notBeforeUtc": "2026-12-12T21:00:04.0000000Z"}))
            self.assertFalse(retry_due(root, now - timedelta(microseconds=1)))
            self.assertTrue(retry_due(root, now))
            self.assertTrue(retry_due(root, now + timedelta(days=1)))
            path.unlink()
            self.assertFalse(retry_due(root, now + timedelta(days=1)))

import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import server_worker


class HourlyRetryReceiptTest(unittest.TestCase):
    def test_only_scheduled_tempfail_requests_a_restart(self):
        with TemporaryDirectory() as directory:
            for origin, exit_code, expected in (
                ("Scheduled", os.EX_TEMPFAIL, "retry_scheduled"),
                ("Manual", os.EX_TEMPFAIL, "failed"),
                ("Scheduled", 1, "failed"),
            ):
                with self.subTest(origin=origin, exit_code=exit_code):
                    with patch.object(server_worker, "ROOT", Path(directory)):
                        with patch.object(server_worker.subprocess, "Popen") as start:
                            start.return_value.poll.return_value = exit_code
                            start.return_value.returncode = exit_code
                            self.assertEqual(server_worker.collect(origin)["status"], expected)
                            self.assertEqual(start.call_args.kwargs["env"]["DDA_DEFER_LIST_503"],
                                             "1" if origin == "Scheduled" else "0")

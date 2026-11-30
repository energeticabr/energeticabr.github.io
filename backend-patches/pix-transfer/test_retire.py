import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from retire import BASE_ROUTE, FAVORITES_ROUTE, active_files, patch_bridge


class RetirePixTest(unittest.TestCase):
    def test_old_actions_are_rejected_without_reaching_dda_or_the_bank(self):
        for previous in (BASE_ROUTE, FAVORITES_ROUTE):
            base = ('def dispatch(action, self, origin):\n'
                    + previous
                    + '                if action.startswith("dda_schedule_"):\n'
                    + '                    return "dda"\n')
            namespace = {}
            candidate = patch_bridge(base.encode())
            self.assertEqual(patch_bridge(candidate), candidate)
            exec(candidate, namespace)
            dispatch = namespace['dispatch']

            class Response:
                def _send_json(self, status, body, *, cors_origin):
                    return status, body, cors_origin

            for operation in ('list', 'quote', 'confirm', 'status', 'favorite_save',
                              'favorite_remove', 'schedule'):
                with self.subTest(operation=operation, previous=previous):
                    self.assertEqual(
                        dispatch(f'pix_transfer_{operation}', Response(), 'origin'),
                        (410, {'error': 'Transferências Pix desativadas.'}, 'origin'),
                    )
            self.assertEqual(dispatch('dda_schedule_confirm', Response(), ''), 'dda')

    def test_unknown_or_additional_routes_fail_the_preflight(self):
        for source in (b'pass\n', (BASE_ROUTE + FAVORITES_ROUTE).encode()):
            with self.assertRaises(ValueError):
                patch_bridge(source)

    def test_partial_retirement_can_resume_but_rejects_symlinks(self):
        with TemporaryDirectory() as folder, patch('retire.BACKUPS', Path(folder)):
            missing = Path(folder) / 'retired'
            present = Path(folder) / 'worker'
            present.touch()
            self.assertEqual(active_files({'gone': missing, 'worker': present}), {'worker': present})
            missing.symlink_to('missing-target')
            with self.assertRaises(ValueError):
                active_files({'symlink': missing})


if __name__ == '__main__':
    unittest.main()

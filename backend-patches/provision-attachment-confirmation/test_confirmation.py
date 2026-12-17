"""Exercise the settlement propagator against synthetic SharePoint responses."""
import importlib.util
import os
from unittest import TestCase
from unittest.mock import patch

from requests import Response
from requests.exceptions import ChunkedEncodingError, HTTPError

from test_propagation import CHILD, Fixture
import payroll_row_attachments as settlement

if candidate := os.environ.get('SETTLEMENT_ATTACHMENT_SOURCE'):
    spec = importlib.util.spec_from_file_location('candidate_attachments', candidate)
    settlement = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(settlement)

LAUNCH, ORDER = settlement.LAUNCH, settlement.ORDER


def http_error(status):
    response = Response()
    response.status_code = status
    return HTTPError(response=response)


class AttachmentConfirmationTests(TestCase):
    def setUp(self):
        self.fixture = Fixture(grouped=False, launch=False)
        self.fixture.existing(11, launch=41, order=42)
        self.client = self.fixture.client
        self.client.files[CHILD, 11] = {
            f'proof-{index}.pdf': f'evidence-{index}'.encode()
            for index in range(6)
        }
        sleep = patch.object(settlement, 'sleep', create=True)
        sleep.start()
        self.addCleanup(sleep.stop)

    def copy(self):
        return settlement.propagate(self.client, 11, self.fixture.state['fields'], {})

    def fail_one_destination_read(self, error, *, repeated=False):
        request = self.client._request
        calls = []
        def read(method, endpoint, **kwargs):
            if endpoint.startswith(f'{LAUNCH}/items(41)/AttachmentFiles/getByFileName(') and 'proof-4.pdf' in endpoint:
                calls.append(method)
                if repeated or len(calls) == 1:
                    raise error
            return request(method, endpoint, **kwargs)
        self.client._request = read
        return calls

    def test_new_proof_not_readable_yet_completes_all_twelve_copies(self):
        calls = self.fail_one_destination_read(http_error(404))
        receipt = self.copy()
        self.assertGreaterEqual(len(calls), 2)
        self.assertEqual(len(receipt), 12)
        self.assertEqual(len(self.client.uploads), 12)
        for kind, item in ((LAUNCH, 41), (ORDER, 42)):
            self.assertEqual(self.client.files[kind, item], self.client.files[CHILD, 11])

    def test_lost_upload_response_checks_bytes_even_while_file_is_pending(self):
        upload = self.client._ensure_attachment_local
        def interrupted(item, name, data, **kwargs):
            upload(item, name, data, **kwargs)
            if item == 41 and name == 'proof-4.pdf':
                raise ChunkedEncodingError('upload response interrupted')
        self.client._ensure_attachment_local = interrupted
        calls = self.fail_one_destination_read(http_error(404))
        self.assertEqual(len(self.copy()), 12)
        self.assertEqual(len(self.client.uploads), 12)
        self.assertGreaterEqual(len(calls), 2)

    def test_interrupted_read_of_financial_link_can_be_retried(self):
        verify = self.client.verify_item
        failed = []
        def verify_link(item, fields, names, target_list=None):
            if target_list == ORDER and not failed:
                failed.append(item)
                raise http_error(503)
            return verify(item, fields, names, target_list=target_list)
        self.client.verify_item = verify_link
        self.assertEqual(len(self.copy()), 12)
        self.assertEqual(failed, [42])

    def test_forbidden_reads_are_not_retried(self):
        calls = self.fail_one_destination_read(http_error(403), repeated=True)
        with self.assertRaises(HTTPError):
            self.copy()
        self.assertEqual(calls, ['GET'])

    def test_missing_file_uses_bounded_reads_and_does_not_resubmit(self):
        calls = self.fail_one_destination_read(http_error(404), repeated=True)
        with self.assertRaises(HTTPError):
            self.copy()
        self.assertEqual(len(calls), 4)
        self.assertEqual(self.client.uploads.count((LAUNCH, 41, 'proof-4.pdf')), 1)
        self.assertFalse(self.client.files.get((ORDER, 42)))

"""Exercise the real chat handler without contacting Graph or mutating a draft."""
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import sys
from unittest import TestCase
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError


root = Path(os.environ['ENERGETICA_BACKEND_TEST_ROOT'])
sys.path[:0] = [str(root), str(root / 'worker')]
source = Path(os.environ.get('BRIDGE_SOURCE', root / 'channel_bridge.py'))
spec = importlib.util.spec_from_file_location('bridge_under_test', source)
bridge = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = bridge
spec.loader.exec_module(bridge)

ORIGIN = 'https://www.energeticabr.com'
PROFILE = {
    'id': 'synthetic-user',
    'userPrincipalName': 'user@example.test',
    'displayName': 'Synthetic User',
    'userType': 'Member',
}


def graph_error(status):
    return HTTPError('https://graph.microsoft.com/v1.0/me', status, 'Synthetic failure', {}, io.BytesIO())


class PortalGraphTests(TestCase):
    def request(self, failure=None, *, body=None, bearer='Bearer synthetic', profile=PROFILE):
        payload = json.dumps(body if body is not None else {'action': 'diary_evidence_pending'}).encode()
        handler = bridge.BridgeHandler.__new__(bridge.BridgeHandler)
        handler.path = '/portal/chat'
        handler.headers = {'Origin': ORIGIN, 'Authorization': bearer, 'Content-Length': str(len(payload))}
        handler.rfile = io.BytesIO(payload)
        handler.portal_origins = {ORIGIN}
        handler.max_body_bytes = 1024
        handler.bridge = Mock()
        graph = Mock(side_effect=failure, return_value=profile)
        handler.portal_authenticator = bridge.PortalMicrosoftAuthenticator(
            allowed_emails=set(), allowed_domains={'example.test'}, request_json=graph)
        handler._send_json = Mock(side_effect=lambda status, value, **headers: (status, value, headers))
        with patch.object(bridge, 'log'), patch.object(bridge.REGISTRY, 'pending', return_value={'status': 'empty'}) as pending:
            result = handler.do_POST()
        return result, handler, graph, pending

    def test_network_and_graph_availability_errors_can_retry_before_any_chat_action(self):
        failures = (
            URLError(socket.gaierror(-2, 'synthetic DNS error')),
            TimeoutError('synthetic Graph timeout'),
            socket.timeout('synthetic socket timeout'),
            ConnectionResetError('synthetic connection reset'),
            *(graph_error(status) for status in (408, 429, 500, 502, 503, 504)),
        )
        for failure in failures:
            with self.subTest(failure=type(failure).__name__, status=getattr(failure, 'code', None)):
                (status, body, headers), handler, graph, pending = self.request(failure)
                self.assertEqual(handler.rfile.tell(), 0)
                self.assertEqual(handler.bridge.mock_calls, [])
                pending.assert_not_called()
                graph.assert_called_once()
                self.assertEqual(status, 503)
                self.assertEqual(body['code'], 'microsoft_identity_unavailable')
                self.assertNotIn('synthetic', body['error'])
                self.assertEqual(headers['cors_origin'], ORIGIN)

    def test_real_graph_rejection_still_requests_renewal(self):
        (status, body, _), handler, _, pending = self.request(graph_error(401))
        self.assertEqual((status, body['code']), (401, 'microsoft_token_rejected'))
        self.assertEqual(handler.rfile.tell(), 0)
        pending.assert_not_called()

    def test_missing_token_and_guest_are_still_rejected(self):
        for kwargs in ({'bearer': ''}, {'profile': {**PROFILE, 'userType': 'Guest'}}):
            with self.subTest(kwargs=kwargs):
                (status, _, _), handler, _, pending = self.request(**kwargs)
                self.assertEqual(status, 401)
                self.assertEqual(handler.rfile.tell(), 0)
                pending.assert_not_called()

    def test_valid_corporate_token_still_reaches_read_only_recovery(self):
        (status, body, _), _, graph, pending = self.request()
        self.assertEqual((status, body), (200, {'status': 'empty'}))
        graph.assert_called_once()
        pending.assert_called_once()

    def test_draft_validation_remains_a_non_retryable_error(self):
        (status, _, _), _, _, pending = self.request(body={'action': 'diary_evidence_pending', 'unexpected': 1})
        self.assertEqual(status, 422)
        pending.assert_not_called()

    def test_graph_permission_rejection_remains_non_retryable(self):
        (status, _, _), handler, _, pending = self.request(graph_error(403))
        self.assertEqual(status, 422)
        self.assertEqual(handler.rfile.tell(), 0)
        pending.assert_not_called()

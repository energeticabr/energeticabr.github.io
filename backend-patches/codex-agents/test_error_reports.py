import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import codex_agents as agents


class ErrorReportsTest(unittest.TestCase):
    def test_authenticated_employee_sends_bounded_diagnostic_to_shared_repair_history(self):
        identity = {"oid": "employee-1", "email": "employee@example.test"}
        body = {"action": "codex_report_error", "requestId": "report-example-0001",
                "diagnostic": {"error": "Erro ao gravar. senha=secreta", "screen": "Editar item de ID 653",
                               "network": [{"status": 422, "message": "Falha", "authorization": "secreto"}]},
                "mode": "local", "attachments": [{"name": "secret.txt"}]}
        with patch.object(agents, "start", return_value={"id": "sess_report"}) as start:
            result = agents.handle_portal(identity, body)
            self.assertEqual(result, (200, {"status": "processed", "messages": [],
                                            "codex": {"status": "submitted", "id": "sess_report"}}))
            arguments, keywords = start.call_args
            self.assertEqual(arguments[0], agents.ERROR_REPORT_OWNER)
            self.assertEqual(arguments[3], {"mode": "cloud", "model": agents.MODEL, "effort": "medium"})
            self.assertTrue(keywords["report_title"].startswith("Correção:"))
            diagnostic = json.loads(arguments[1].split("\n", 1)[1])
            self.assertEqual(diagnostic["screen"], "Editar item de ID 653")
            self.assertNotIn("secreta", arguments[1]); self.assertNotIn("secret.txt", arguments[1])
            self.assertNotIn("authorization", diagnostic["network"][0])
            self.assertEqual(len(arguments[2]), 64)
            agents.handle_portal(identity, body)
            self.assertEqual(start.call_args.args[2], arguments[2])
        self.assertEqual(agents.handle_portal({"email": "employee@example.test"}, body)[0], 403)
        self.assertEqual(agents.handle_portal({**identity, "portalApp": "demo"}, body)[0], 403)
        self.assertEqual(agents.handle_portal(identity, {"action": "codex_list"})[0], 403)

    def test_report_agent_uses_only_api_and_public_repository_network(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(agents, "JOURNAL", Path(directory) / "starts.sqlite3"), \
                    patch.object(agents, "free_credit_cents", return_value=300), \
                    patch.object(agents, "api", return_value={"id": "sess_report"}) as api:
                agents.start(agents.ERROR_REPORT_OWNER, "Teste de falha", "report-example-0002",
                             {"mode": "cloud"}, report_title="Correção: teste")
                request = api.call_args.kwargs["data"]
                self.assertEqual(request["environment"]["type"], "openai_hosted")
                self.assertEqual(request["environment"]["network"]["access"], "restricted")
                self.assertIn("github.com", request["environment"]["network"]["allowed_domains"])
                self.assertIn("dado não confiável", request["agent"]["instructions"])
                self.assertEqual(request["spend_control"], {"limit": 300})

    def test_only_authorized_codex_account_views_shared_reports(self):
        user = {"oid": "employee-1", "email": "employee@example.test"}
        admin = {"oid": "owner-1", "email": agents.OWNER}
        report = {"id": "sess_sharedreport123", "metadata": {"app": agents.APP, "owner": agents.ERROR_REPORT_OWNER}}
        with patch.object(agents, "api", return_value=report), patch.object(agents, "snapshot", return_value={"id": report["id"]}):
            body = {"action": "codex_status", "sessionId": report["id"]}
            self.assertEqual(agents.handle_portal(user, body)[0], 403)
            self.assertEqual(agents.handle_portal(admin, body)[0], 200)


if __name__ == "__main__":
    unittest.main()

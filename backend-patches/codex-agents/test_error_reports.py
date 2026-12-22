import json
import base64
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import codex_agents as agents


class ErrorReportsTest(unittest.TestCase):
    def test_message_photos_persist_and_are_scoped_to_the_conversation(self):
        identity = {"oid": "owner-1", "email": agents.OWNER}
        session = {"id": "sess_example12345", "metadata": {
            "app": agents.APP, "owner": identity["oid"], "request_id": "request-1234567890"}}
        image = base64.b64encode(b"\x89PNG\r\n\x1a\nphoto").decode()
        body = {"attachments": [{"name": "Foto.png", "data": image},
                                {"name": "dados.txt", "data": "YWJj"}]}
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(agents, "JOURNAL", Path(directory) / "starts.sqlite3"):
            for scope, request_id, mode in (("start:request-1234567890", "request-1234567890", "cloud"),
                                            (session["id"], "request-1234567891", "local")):
                files = agents.attachments(body, request_id, mode)
                agents.save_attachments(identity["oid"], scope, files)
                agents.save_attachments(identity["oid"], scope, files)
                content = agents.input_text("Veja as fotos", files)
                item = {"id": "user", "type": "message", "role": "user",
                        "content": [{"type": "input_text", "text": content}]}
                with patch.object(agents, "api", side_effect=[{"data": [item]}, {"data": []}]):
                    snapshot = agents.snapshot(session)
                message = snapshot["messages"][0]
                self.assertEqual(message["text"], "Veja as fotos")
                self.assertEqual(message["attachments"], [
                    {"id": files[0]["id"], "name": "Foto.png", "mime": "image/png"},
                    {"id": files[1]["id"], "name": "dados.txt", "mime": ""}])
                self.assertEqual(snapshot["timeline"][0], message)
                self.assertNotIn(image, json.dumps(snapshot))
                with patch.object(agents, "get_session", return_value=session):
                    code, result = agents.handle_portal(identity, {"action": "codex_attachment",
                        "sessionId": session["id"], "attachmentId": files[0]["id"]})
                self.assertEqual(code, 200)
                self.assertEqual(result["codex"]["data"], image)
                other = {**session, "id": "sess_other1234567", "metadata": {
                    **session["metadata"], "request_id": "different-request"}}
                with self.assertRaises(agents.PortalError):
                    agents.attachment_image(other, files[0]["id"])
            self.assertEqual(agents.message_attachments(session, "mensagem sem foto"), ("mensagem sem foto", []))
            legacy = agents.input_text("mensagem antiga", agents.attachments(body, "legacy-request-1234", "local"))
            self.assertEqual(agents.message_attachments(session, legacy), (legacy, []))

    def test_snapshot_preserves_commentary_and_activity_in_chronological_order(self):
        session = {"id": "sess_example", "metadata": {}, "status": "in_progress"}
        user = {"id": "user", "type": "message", "role": "user", "content": [{"type": "input_text", "text": "Teste"}]}
        commentary = {"id": "comment", "type": "message", "role": "assistant", "phase": "commentary",
                      "content": [{"type": "output_text", "text": "Vou conferir."}]}
        reasoning = {"id": "reason", "type": "reasoning", "status": "completed",
                     "summary": [{"type": "summary_text", "text": "Conferir os testes."}], "encrypted_content": "privado"}
        command = {"id": "command", "type": "command_execution", "status": "in_progress", "command": "npm test"}
        search = {"id": "search", "type": "web_search_call", "status": "completed", "action": {"queries": ["documentação", "testes"]}}
        with patch.object(agents, "api", side_effect=[
                {"data": [search, command, reasoning], "has_more": True, "last_id": "reason"},
                {"data": [commentary, user], "has_more": False}, {"data": [{"status": "in_progress"}]}]) as api:
            result = agents.snapshot(session)
        self.assertEqual([item["id"] for item in result["messages"]], ["user", "comment"])
        self.assertEqual([item["id"] for item in result["timeline"]], ["user", "comment", "reason", "command", "search"])
        self.assertEqual(result["timeline"][2]["detail"], "Conferir os testes.")
        self.assertNotIn("privado", json.dumps(result))
        self.assertEqual(result["timeline"][3]["status"], "in_progress")
        self.assertEqual(result["timeline"][4]["detail"], "documentação\ntestes")
        self.assertIn("after=reason", api.call_args_list[1].args[1])

    def test_command_activity_details_and_non_activity_items(self):
        command = agents.activity_item({"id": "cmd", "type": "command_execution", "status": "completed",
                                        "command": "npm test", "output": "Passed", "exit_code": 0, "duration_ms": 123})
        self.assertEqual((command["title"], command["output"], command["exitCode"], command["durationMs"]),
                         ("npm test", "Passed", 0, 123))
        self.assertIsNone(agents.activity_item({"type": "reasoning", "summary": [], "status": "completed"}))
        self.assertIsNone(agents.activity_item({"type": "computer_use_approval_request_result", "request": "private"}))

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
                self.assertEqual(request["agent"]["reasoning"]["summary"], "auto")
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

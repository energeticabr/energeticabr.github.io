"""Exercise the worker's recurring expense conversation with in-memory fixtures."""

import os
from pathlib import Path
import sys
import unittest

ROOT = Path(os.environ.get("ENERGETICO_WORKER_ROOT", "/opt/energetica-whatsapp"))
FIXTURES = Path("/home/opc/energetica-build/tests")
sys.path[:0] = [str(ROOT / "worker"), str(ROOT), str(FIXTURES)]
import workflow
import test_workflow as fixtures

RESPONSIBLE = "responsavel_despesa_recorrente"
RECURRENCE = "recorrencia_despesa_recorrente"
TARGET = "RESPONSAVEL LOCACAO"


class RecurringExpenseResponsibleTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.WorkflowTests()
        self.addCleanup(self.fixture.doCleanups)
        self.fixture.setUp()
        self.assertIs(type(self.fixture.engine), workflow.WorkflowEngine)
        self.reply = self.fixture.reply
        self.flow = self.fixture.config["sharepoint"]["recurring_expense_flow"]

    def start_and_enter_details(self):
        self.reply("OPA")
        self.fixture.open_supply_provision_action("CRIAR UMA DESPESA RECORRENTE")
        self.reply("04/10/2026")
        self.reply(reply_id="choice:filial_despesa_recorrente:121")
        self.reply(reply_id="choice:imovel_despesa_recorrente:122")
        self.reply(reply_id="choice:fornecedor_despesa_recorrente:123")
        self.reply(reply_id="choice:forma_pgto_despesa_recorrente:124")
        self.reply(reply_id="choice:produto_despesa_recorrente:125")
        self.reply("Tarifa mensal de energia")
        self.reply(reply_id="recurring_quantity_one")

    def assert_records_bernardo(self, question, recurrence_id="recurrence_monthly"):
        self.assertEqual(question["field"], RECURRENCE)
        self.assertEqual(self.fixture.sharepoint.items, {})
        result = self.reply(reply_id=recurrence_id)
        if recurrence_id == "recurrence_custom_days":
            result = self.reply("15")
        self.assertEqual(result["status"], "awaiting_confirmation")
        self.assertIn("*RESPONSÁVEL PELO PAGAMENTO:* BERNARDO", self.fixture.summary_text())
        completed = self.reply("SIM")
        item = self.fixture.sharepoint.items[completed["sharepoint_item_id"]]
        self.assertEqual(item["target_list"], "LOCACOES")
        self.assertEqual(item["fields"][TARGET], "BERNARDO")
        return item["fields"]

    def test_amount_advances_directly_to_recurrence_and_saves_bernardo(self):
        self.start_and_enter_details()
        fields = self.assert_records_bernardo(self.reply("144,92"))
        self.assertNotIn(RESPONSIBLE, [key for key, _ in self.fixture.sharepoint.option_calls])
        self.assertEqual(fields["VALOR MENSAL"], "144,92")
        self.assertEqual(fields["RECORRENCIA"], "Month")

    def test_handle_tap_on_legacy_poll(self):
        self.start_and_enter_details()
        step = next(step for step in self.flow["steps"] if step["key"] == RESPONSIBLE)
        changed = {key: step.pop(key) for key in (
            "when", "default_value", "default_display_value", "editable"
        ) if key in step}
        self.fixture.sharepoint.options_by_key[RESPONSIBLE].append(
            {"id": 241, "title": "CODEX", "value": "CODEX"}
        )
        try:
            self.assertEqual(self.reply("144,92")["field"], RESPONSIBLE)
        finally:
            step.update(changed)
        question = self.reply(reply_id=f"choice:{RESPONSIBLE}:241")
        fields = self.assert_records_bernardo(question, "recurrence_custom_days")
        self.assertNotIn("RECORRENCIA", fields)
        self.assertEqual(fields["RECORRENCIADIAS"], "15")


if __name__ == "__main__":
    unittest.main()

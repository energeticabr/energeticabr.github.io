"""Verify alternate number entry through actual additional-line transitions."""
from decimal import Decimal, ROUND_HALF_UP
import os
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(os.environ.get("ENERGETICO_WORKER_ROOT", "/opt/energetica-whatsapp"))
FIXTURES = Path(os.environ.get("ENERGETICO_WORKFLOW_TESTS", "/home/opc/energetica-build/tests"))
sys.path[:0] = [str(ROOT / "worker"), str(ROOT), "/opt/energetica-whatsapp", str(FIXTURES)]
if os.environ.get("ENERGETICO_WORKER_OVERLAY"):
    sys.path.insert(0, os.environ["ENERGETICO_WORKER_OVERLAY"])

import workflow
from channel_bridge import ChannelMessenger
import test_workflow as fixtures


class LaunchMultiplePriceTests(unittest.TestCase):
    def setUp(self):
        self.case = fixtures.WorkflowTests()
        self.case.setUp()
        self.addCleanup(self.case.doCleanups)
        self.case.config["limits"]["inactivity_expiration_enabled"] = False
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.case.state.directory = directory.name
        self.case.sharepoint.options_by_key["unidade_padrao_produto_lancamento"] = [
            {"id": 210, "title": "SACO", "value": "SACO"},
        ]
        self.case.engine.messenger = ChannelMessenger()
        event = fixtures.event("seed", "text")
        state = self.case.engine._new_state(event, fixtures.conversation_key(event))
        state.update(flow="launch", stage="selecting_fields")
        state["fields"].update({
            "TIPO DESPESA": "MATERIAL", "PRODUTO": "CIMENTO CP II", "UNIDADE": "SACO",
            "QUANTIDADE": "2", "VALOR UNITÁRIO": "10", "FRETE": "5",
        })
        state["answers"]["tipo_lancamento"] = "LANÇAMENTO MÚLTIPLO"
        state["selections"]["produto_lancamento"] = {
            "id": 210, "title": "CIMENTO CP II", "value": "CIMENTO CP II",
        }
        state["step_index"] = self.case.engine._launch_step_index(
            state, "acrescentar_linha_lancamento")
        self.case.engine._prompt_next_or_summary(state, None)
        self.case.engine.messenger.drain()
        self.sent = []

    @property
    def state(self):
        return next(iter(self.case.state.values.values()))[0]

    def reply(self, text="", reply_id=""):
        result = self.case.reply(text, reply_id=reply_id)
        self.sent = self.case.engine.messenger.drain()
        return result

    def click(self, action_id, label):
        button, = [
            option for message in self.sent for option in message.get("options", [])
            if option["id"] == action_id
        ]
        self.assertEqual(button, {"id": action_id, "label": label, "reply": action_id})
        return self.reply(reply_id=button["reply"])

    def start_next_line(self):
        self.assertEqual(self.reply(reply_id="choice:acrescentar_linha_lancamento:1")["status"],
                         "awaiting_launch_line_variation")
        self.assertEqual(self.reply(reply_id="choice:variacao_linha_lancamento:1")["field"],
                         "produto_lancamento")
        result = self.reply(reply_id="choice:produto_lancamento:210")
        if result["field"] == "unidade_lancamento":
            result = self.reply(reply_id="choice:unidade_lancamento:220")
        self.assertEqual(result["field"], "quantidade_lancamento")
        self.assertTrue(self.state["collecting_additional_launch_line"])

    def assert_last_line(self, quantity, unit, count, total):
        lines = self.state["launch_lines"]
        self.assertEqual(len(lines), count)
        fields = lines[-1]["fields"]
        self.assertEqual(fields["QUANTIDADE"], quantity)
        self.assertEqual(fields["VALOR UNITÁRIO"], unit)
        self.assertEqual(lines[0]["fields"]["QUANTIDADE"], "2")
        self.assertEqual(lines[0]["fields"]["VALOR UNITÁRIO"], "10")
        self.assertNotIn("launch_quantity_input", self.state)
        self.assertNotIn("edit_step_indices", self.state)
        amount = self.case.engine._multi_launch_accumulated_total(self.state)
        self.assertEqual(amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), Decimal(total))
        self.assertFalse(self.case.sharepoint.items)

    def test_additional_lines_allow_both_orders_and_total(self):
        self.start_next_line()
        self.click(workflow.LAUNCH_UNIT_FIRST_ID, "INDICAR VALOR UNITÁRIO PRIMEIRO")
        self.reply("25")
        self.click(workflow.LAUNCH_QUANTITY_FROM_TOTAL_ID, "INDICAR VALOR TOTAL")
        self.assertEqual(self.reply("0")["status"], "invalid_number")
        self.assertEqual(self.reply("62,50")["field"], "acrescentar_linha_lancamento")
        self.assert_last_line("2,5", "25", 2, "87.50")

        self.start_next_line()
        self.assertEqual(self.reply("4")["field"], "valor_unitario_lancamento")
        self.click(workflow.LAUNCH_TOTAL_ID, "INDICAR VALOR TOTAL")
        self.assertEqual(self.reply("50")["field"], "acrescentar_linha_lancamento")
        self.assert_last_line("4", "12,5", 3, "137.50")

    def test_unit_first_manual_quantity_with_back_navigation(self):
        self.start_next_line()
        self.click(workflow.LAUNCH_UNIT_FIRST_ID, "INDICAR VALOR UNITÁRIO PRIMEIRO")
        self.reply("12,50")
        self.click(workflow.LAUNCH_QUANTITY_FROM_TOTAL_ID, "INDICAR VALOR TOTAL")
        self.reply(reply_id=workflow.NAVIGATION_BACK_ID)
        self.assertEqual(self.reply("4")["field"], "acrescentar_linha_lancamento")
        self.assert_last_line("4", "12,5", 2, "75.00")

    def test_additional_line_repeating_quotient(self):
        self.start_next_line()
        self.click(workflow.LAUNCH_UNIT_FIRST_ID, "INDICAR VALOR UNITÁRIO PRIMEIRO")
        self.reply("3")
        self.click(workflow.LAUNCH_QUANTITY_FROM_TOTAL_ID, "INDICAR VALOR TOTAL")
        self.assertEqual(self.reply("100")["field"], "acrescentar_linha_lancamento")
        fields = self.state["launch_lines"][-1]["fields"]
        quantity = Decimal(fields["QUANTIDADE"].replace(",", "."))
        self.assertEqual((quantity * 3).quantize(Decimal("0.01")), Decimal("100.00"))
        self.assert_last_line(fields["QUANTIDADE"], "3", 2, "125.00")


if __name__ == "__main__":
    unittest.main()

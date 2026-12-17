"""Exercise the shared launch workflow and its real chat button payloads."""
from decimal import Decimal, ROUND_HALF_UP
import os
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(os.environ.get("ENERGETICO_WORKER_ROOT", "/opt/energetica-whatsapp"))
FIXTURES = Path(os.environ.get("ENERGETICO_WORKFLOW_TESTS", "/home/opc/energetica-build/tests"))
OVERLAY = os.environ.get("ENERGETICO_WORKER_OVERLAY")
sys.path[:0] = [str(ROOT / "worker"), str(ROOT), "/opt/energetica-whatsapp", str(FIXTURES)]
if OVERLAY:
    sys.path.insert(0, OVERLAY)
import config
import logic
import workflow
from channel_bridge import ChannelMessenger
import test_workflow as fixtures


class LaunchUnitFirstTests(unittest.TestCase):
    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.config["limits"]["inactivity_expiration_enabled"] = False
        self.engine.messenger = ChannelMessenger()
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.state.directory = temp.name
        event = fixtures.event("seed", "text")
        self.key = fixtures.conversation_key(event)
        self.current = self.engine._new_state(event, self.key)
        self.attachment = {"object_name": "qa/invoice", "sharepoint_name": "nota.pdf"}
        self.current.update(flow="launch", stage="selecting_fields",
                            fields={"TIPO DESPESA": "MATERIAL"},
                            attachments=[self.attachment])
        steps = self.engine._flow_config(self.current)["steps"]
        self.current["step_index"] = next(
            i for i, step in enumerate(steps) if step["key"] == "quantidade_lancamento")
        self.number = 0

    def open(self):
        self.engine._prompt_next_or_summary(self.current, None)
        self.sent = self.engine.messenger.drain()

    def reply(self, text="", reply_id=""):
        self.number += 1
        event = fixtures.event(f"reply-{self.number}", "text", text=text, reply_id=reply_id)
        result = self.engine.handle(event)
        self.current = self.state.load(self.key)[0]
        self.sent = self.engine.messenger.drain()
        return result

    def question(self, phrase):
        return next(message for message in self.sent
                    if phrase in str(message.get("question") or message.get("text") or message.get("body")))

    def click(self, question, action_id, label):
        option, = [item for item in self.question(question)["options"] if item["id"] == action_id]
        self.assertEqual(option, {"id": action_id, "label": label, "reply": action_id})
        return self.reply(reply_id=option["reply"])

    def open_unit_first(self):
        self.open()
        self.click("QUAL É A QUANTIDADE?", workflow.LAUNCH_UNIT_FIRST_ID,
                   "INDICAR VALOR UNITÁRIO PRIMEIRO")
        self.question("QUAL É O VALOR UNITÁRIO?")

    def open_total(self, unit="3"):
        self.open_unit_first()
        self.reply(unit)
        self.click("QUAL É A QUANTIDADE?", workflow.LAUNCH_QUANTITY_FROM_TOTAL_ID,
                   "INDICAR VALOR TOTAL")
        self.question("QUAL É O VALOR TOTAL SEM FRETE?")

    def assert_line(self, quantity, unit):
        for field, answer, expected in (
            ("QUANTIDADE", "quantidade_lancamento", quantity),
            ("VALOR UNITÁRIO", "valor_unitario_lancamento", unit),
        ):
            self.assertEqual(self.current["fields"][field], expected)
            self.assertEqual(self.current["answers"][answer], expected)
        self.assertEqual(self.current["attachments"], [self.attachment])
        self.assertNotIn("launch_quantity_input", self.current)
        self.assertFalse(self.sharepoint.items)

    def test_unit_and_total_keep_fractional_quantity_and_freight_separate(self):
        self.open_total()
        result = self.reply("R$ 500,00")
        self.assertEqual(result["field"], "tem_frete_lancamento")
        quantity = self.current["fields"]["QUANTIDADE"]
        self.assert_line(quantity, "3")
        amount = Decimal(quantity.replace(",", "."))
        self.assertEqual(amount.quantize(Decimal("0.000001")), Decimal("166.666667"))
        self.assertEqual((amount * 3).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
                         Decimal("500.00"))
        self.assertNotIn("FRETE", self.current["fields"])
        self.reply(reply_id="choice:tem_frete_lancamento:1")
        self.reply("25,50")
        self.assertEqual(self.current["fields"]["FRETE"], "25,5")

    def test_manual_quantity_after_unit_price(self):
        self.open_unit_first()
        self.reply("R$ 1.234,50")
        self.assertEqual(self.reply("2,5")["field"], "tem_frete_lancamento")
        self.assert_line("2,5", "1234,5")

    def test_original_quantity_then_unit_still_works(self):
        self.open()
        self.assertEqual(self.reply("2,5")["field"], "valor_unitario_lancamento")
        self.assertEqual(self.reply("12,50")["field"], "tem_frete_lancamento")
        self.assert_line("2,5", "12,5")

    def test_invalid_numbers_and_resuming_preserve_the_current_question(self):
        self.open_unit_first()
        self.assertEqual(self.reply("0")["status"], "invalid_number")
        self.question("DIGITE UM VALOR UNITÁRIO VÁLIDO")
        self.reply("25")
        self.assertEqual(self.reply("-5")["status"], "invalid_number")
        self.click("QUAL É A QUANTIDADE?", workflow.LAUNCH_QUANTITY_FROM_TOTAL_ID,
                   "INDICAR VALOR TOTAL")
        self.assertEqual(self.reply("zero")["status"], "invalid_number")
        self.question("DIGITE UM VALOR TOTAL VÁLIDO")
        self.reply(reply_id=workflow.INPUT_CONTINUE_ID)
        self.question("QUAL É O VALOR TOTAL SEM FRETE?")
        self.assertNotIn("QUANTIDADE", self.current["fields"])
        self.assertNotIn("VALOR UNITÁRIO", self.current["fields"])
        self.reply("62,50")
        self.assert_line("2,5", "25")

    def test_back_restores_each_question_and_keeps_attachments(self):
        self.open_total()
        self.reply("100")
        self.reply(reply_id=workflow.NAVIGATION_BACK_ID)
        self.question("QUAL É O VALOR TOTAL SEM FRETE?")
        self.reply(reply_id=workflow.NAVIGATION_BACK_ID)
        self.question("QUAL É A QUANTIDADE?")
        self.reply(reply_id=workflow.NAVIGATION_BACK_ID)
        self.question("QUAL É O VALOR UNITÁRIO?")
        self.reply(reply_id=workflow.NAVIGATION_BACK_ID)
        self.question("QUAL É A QUANTIDADE?")
        self.assertEqual(self.current["attachments"], [self.attachment])
        self.assertNotIn("launch_quantity_input", self.current)
        self.assertEqual(self.reply("4")["field"], "valor_unitario_lancamento")

    def test_quantity_only_edit_preserves_the_original_unit_price(self):
        self.current["edit_step_indices"] = [self.current["step_index"]]
        self.current["fields"]["VALOR UNITÁRIO"] = "18"
        self.open()
        question = self.question("QUAL É A QUANTIDADE?")
        self.assertFalse(any(item["id"] == workflow.LAUNCH_UNIT_FIRST_ID
                             for item in question.get("options", [])))
        self.reply("4")
        self.assertEqual(self.current["fields"]["QUANTIDADE"], "4")
        self.assertEqual(self.current["fields"]["VALOR UNITÁRIO"], "18")


if __name__ == "__main__":
    unittest.main()

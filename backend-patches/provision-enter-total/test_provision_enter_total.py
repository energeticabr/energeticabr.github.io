"""Test total-to-unit entry through the shared payment provision wizard."""
from decimal import Decimal, ROUND_HALF_UP
import os
from pathlib import Path
import sys
import unittest

runtime = Path(os.environ["PROVISION_TOTAL_RUNTIME"])
sys.path[:0] = [str(runtime / "worker"), str(runtime / "tests")]
import test_workflow as fixtures
from payment_provision_group import provision_preview
from workflow import INPUT_CONTINUE_ID, NAVIGATION_BACK_ID


class ProvisionEnterTotalTests(unittest.TestCase):
    def setUp(self):
        self.case = fixtures.WorkflowTests()
        self.case.setUp()
        self.addCleanup(self.case.doCleanups)

    @property
    def message(self):
        return self.case.messenger.sent[-1]

    @property
    def state(self):
        event = fixtures.event("lookup", "text")
        return self.case.state.load(fixtures.conversation_key(event))[0]

    def open_price(self, quantity="2,5", *, multiple=False):
        self.case.reply("OLÁ")
        result = self.case.open_supply_provision_action("CRIAR UMA PROVISÃO DE PAGAMENTO")
        self.assertEqual(result["status"], "awaiting_provision_choice")
        result = self.case.reply("2" if multiple else "1")
        self.assertEqual(result.get("field"), "data_vencimento_pagamento", result)
        result = self.case.accept_payment_due_date("15/08/2026")
        for answer in ("90", "1", "100", "120"):
            result = self.case.reply(reply_id=f"choice:{result['field']}:{answer}")
        self.assertEqual(result["field"], "quantidade_pagamento")
        self.assertEqual(self.case.reply(quantity)["field"], "valor_unitario_pagamento")
        self.assertIn("QUAL É O VALOR UNITÁRIO?", self.message["body"])
        return self.total_button()

    def total_button(self):
        actions = [action for action in self.message.get("actions", [])
                   if action["title"] == "INDICAR VALOR TOTAL"]
        self.assertEqual(len(actions), 1)
        return actions[0]["reply"]

    def test_total_uses_quantity_and_freight_remains_separate(self):
        button = self.open_price()
        self.case.attachment("staged", "nota.pdf")
        selected = self.case.reply("INDICAR VALOR TOTAL", reply_id=button)
        self.assertEqual(selected["field"], "valor_unitario_pagamento")
        self.assertIn("VALOR TOTAL SEM FRETE", self.message["body"])
        self.assertNotIn("VALOR TOTAL", self.state["fields"])
        self.assertEqual(self.case.reply("R$ 1.234,50")["field"], "tem_frete_pagamento")
        self.assertEqual(self.state["answers"]["valor_unitario_pagamento"], "493,8")
        self.assertEqual(self.state["fields"]["VALOR TOTAL"], "493,8")
        self.assertNotIn("FRETE", self.state["fields"])
        self.assertEqual(len(self.state["attachments"]), 1)
        self.assertEqual(self.case.reply(reply_id="choice:tem_frete_pagamento:1")["field"], "frete_pagamento")
        self.assertEqual(self.case.reply("25,50")["field"], "tem_observacao_pagamento")
        self.case.reply(reply_id="choice:tem_observacao_pagamento:2")
        self.assertEqual(provision_preview(self.state)["totalDisplay"], "R$ 1.260,00")
        self.assertFalse(self.case.sharepoint.items)

    def test_repeating_quotient_rounds_to_entered_cents(self):
        self.case.reply(reply_id=self.open_price("3"))
        self.assertEqual(self.case.reply("100")["field"], "tem_frete_pagamento")
        price = Decimal(self.state["fields"]["VALOR TOTAL"].replace(",", "."))
        self.assertEqual((price * 3).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
                         Decimal("100.00"))
        self.case.reply(reply_id="choice:tem_frete_pagamento:2")
        self.case.reply(reply_id="choice:tem_observacao_pagamento:2")
        self.assertEqual(provision_preview(self.state)["totalDisplay"], "R$ 100,00")

    def test_invalid_total_retry_and_back_keep_the_draft(self):
        button = self.open_price("5")
        self.case.reply(reply_id=button)
        self.case.attachment("while-entering", "nota.pdf")
        for invalid in ("0", "R$ -10,00", "cinquenta"):
            self.assertEqual(self.case.reply(invalid)["status"], "invalid_number")
            self.assertIn("VALOR TOTAL SEM FRETE", self.message["body"])
            self.assertNotIn("VALOR TOTAL", self.state["fields"])
        self.case.reply(reply_id=INPUT_CONTINUE_ID)
        self.assertIn("VALOR TOTAL SEM FRETE", self.message["body"])
        self.case.reply(reply_id=NAVIGATION_BACK_ID)
        self.assertEqual(self.total_button(), button)
        self.assertEqual(self.state["fields"]["QTD"], "5")
        self.assertEqual(len(self.state["attachments"]), 1)
        self.assertEqual(self.case.reply("12,50")["field"], "tem_frete_pagamento")
        self.assertEqual(self.state["fields"]["VALOR TOTAL"], "12,5")

    def test_back_from_freight_returns_to_direct_unit_entry(self):
        button = self.open_price("2")
        self.case.reply(reply_id=button)
        self.assertEqual(self.case.reply("50")["field"], "tem_frete_pagamento")
        self.case.reply(reply_id=NAVIGATION_BACK_ID)
        self.assertEqual(self.total_button(), button)
        self.assertEqual(self.case.reply("20")["field"], "tem_frete_pagamento")
        self.assertEqual(self.state["fields"]["VALOR TOTAL"], "20")

    def test_old_draft_without_quantity_does_not_store_a_unit_price(self):
        button = self.open_price("2")
        state = self.state
        state["fields"].pop("QTD")
        _, etag = self.case.state.load(state["key"])
        self.case.state.save(state["key"], state, etag)
        self.case.reply(reply_id=button)
        self.assertEqual(self.case.reply("50")["status"], "invalid_number")
        self.assertIn("QUANTIDADE VÁLIDA", self.message["body"])
        self.assertNotIn("VALOR TOTAL", self.state["fields"])

    def test_direct_unit_price_still_works_after_invalid_input(self):
        button = self.open_price("4")
        self.assertEqual(self.case.reply("valor inválido")["status"], "invalid_number")
        self.assertEqual(self.total_button(), button)
        self.assertEqual(self.case.reply("25")["field"], "tem_frete_pagamento")
        self.assertEqual(self.state["fields"]["VALOR TOTAL"], "25")

    def test_button_title_remains_valid_text_in_the_observation(self):
        self.open_price()
        self.case.reply("25")
        self.case.reply(reply_id="choice:tem_frete_pagamento:2")
        result = self.case.reply("Indicar valor total")
        self.assertEqual(result["status"], "awaiting_provision_choice")
        self.case.reply(reply_id=NAVIGATION_BACK_ID)
        self.assertEqual(self.message["field"], "tem_observacao_pagamento")

    def test_multiple_provision_uses_each_items_quantity(self):
        self.case.reply(reply_id=self.open_price("2", multiple=True))
        self.assertEqual(self.case.reply("100")["field"], "tem_frete_pagamento")
        self.case.reply(reply_id="choice:tem_frete_pagamento:2")
        self.case.reply(reply_id="choice:tem_observacao_pagamento:2")
        self.case.reply(reply_id="1")  # adicionar produto
        self.case.reply(reply_id="1")  # manter os demais dados
        self.case.reply(reply_id="choice:produto_pagamento:120")
        self.assertEqual(self.case.reply("4")["field"], "valor_unitario_pagamento")
        self.case.reply(reply_id=self.total_button())
        self.assertEqual(self.case.reply("80")["status"], "awaiting_provision_choice")
        preview = provision_preview(self.state)
        self.assertEqual([line["unitPrice"] for line in preview["lines"]], ["50", "20"])
        self.assertEqual(preview["totalDisplay"], "R$ 180,00")


if __name__ == "__main__":
    unittest.main()

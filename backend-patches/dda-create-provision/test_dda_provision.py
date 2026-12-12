"""Run the existing provision wizard with synthetic DDA and catalog data."""
import unittest

import test_workflow as fixtures
from dda_provision_start import DOCUMENT, LINK_FIELDS, PAYMENT_STAGE, SOURCE, _supplier_choice


KEY = "a" * 64


class DdaProvisionTests(unittest.TestCase):
    def setUp(self):
        self.case = fixtures.WorkflowTests()
        self.case.setUp()
        self.addCleanup(self.case.doCleanups)
        self.engine = self.case.engine
        self.sp = self.case.sharepoint
        self.number = 0
        self.dda = {"CHAVE_DDA": KEY, "Title": "RAZÃO NO BOLETO", "CNPJ_FORNECEDOR": "01.234.567/0001-89",
                    "VENCIMENTO": "2099-12-28T03:00:00Z", "SITUACAO": "Em aberto"}
        self.sp.items[31] = {"fields": self.dda, "attachments": {}}
        self.sp.options_by_key.update({
            "fornecedor_pagamento": [
                {"id": 2, "title": "RAZÃO NO BOLETO", "value": "RAZÃO NO BOLETO",
                 "source_values": {DOCUMENT: "11000123000199"}},
                {"id": 3, "title": "FORNECEDOR CERTO", "value": "FORNECEDOR CERTO",
                 "source_values": {DOCUMENT: "01234567000189"}},
            ],
            "filial_pagamento": [{"id": 4, "title": "⭐ 004 - OBRA · PADRÃO DO FORNECEDOR",
                                  "value": "004 - OBRA", "recommended": True}],
            "imovel_pagamento": [{"id": 100, "title": "CASA", "value": "CASA"}],
            PAYMENT_STAGE: [{"id": 8, "title": "FUNDAÇÃO", "value": "FUNDAÇÃO"},
                    {"id": 9, "title": "ESTRUTURA", "value": "ESTRUTURA"}],
            "dda_recent_supplier_stages": [
                {"id": 29, "value": "ESTRUTURA", "source_values": {"Created": "2026-10-20T00:00:00Z"}},
                {"id": 30, "value": "ETAPA ARQUIVADA", "source_values": {"Created": "2026-10-22T00:00:00Z"}},
                {"id": 28, "value": "FUNDAÇÃO", "source_values": {"Created": "2026-10-19T00:00:00Z"}},
            ],
        })

    def event(self, kind="text", **kwargs):
        self.number += 1
        return fixtures.event(f"dda-case-{self.number}", kind, sender="portal:dda-qa",
                              conversation_id="portal:dda-qa", phone_number_id="portal-admin",
                              **kwargs)

    @property
    def state(self):
        key = fixtures.conversation_key(self.event())
        return self.case.state.load(key)[0]

    def reply(self, reply_id=None, text="", trusted=True):
        return self.engine.handle(self.event(reply_id=reply_id, text=text, trusted_portal=trusted))

    def open_dda(self, key=KEY, trusted=True):
        return self.reply(f"dda_create_provision:31:{key}", trusted=trusted)

    def select(self, field, item):
        return self.reply(f"choice:{field}:{item}")

    def test_recommendations_and_additional_line_through_the_normal_workflow(self):
        self.assertEqual(self.open_dda()["status"], "dda_provision_started")
        self.assertEqual(self.open_dda()["status"], "dda_provision_started")
        self.assertEqual(self.state["answers"]["tipo_provisao_pagamento"], "MULTIPLOS")
        self.assertEqual(self.state[SOURCE]["item_id"], 31)
        self.assertEqual(self.reply("dda_due_date")["field"], "fornecedor_pagamento")
        self.assertEqual(self.state["fields"]["DATA PREVISTO PGTO"][:10], "2099-12-28")
        self.assertTrue(self.state["options"][0]["recommended"])
        self.assertEqual(self.state["options"][0]["id"], 3)
        self.assertEqual(self.open_dda()["status"], "dda_provision_flow_busy")
        self.assertEqual(self.select("fornecedor_pagamento", 3)["field"], "filial_pagamento")
        self.assertTrue(self.state["options"][0]["recommended"])
        self.assertEqual(self.select("filial_pagamento", 4)["field"], PAYMENT_STAGE)
        self.assertEqual(self.state["options"][0]["id"], 9)
        self.assertTrue(self.state["options"][0]["recommended"])
        history = [context for step, context in self.sp.option_calls if step == "dda_recent_supplier_stages"]
        self.assertTrue(all(ctx["FORNECEDOR"] == "FORNECEDOR CERTO" and ctx["FILIAL"] == "004 - OBRA"
                            for ctx in history), history)
        self.assertEqual(self.select(PAYMENT_STAGE, 9)["field"], "imovel_pagamento")
        self.assertEqual(self.select("imovel_pagamento", 100)["field"], "produto_pagamento")
        self.assertEqual(self.select("produto_pagamento", 120)["field"], "quantidade_pagamento")
        self.reply(text="1")
        self.reply(text="100")
        self.select("tem_frete_pagamento", 2)
        self.select("tem_observacao_pagamento", 2)
        self.assertEqual(self.state["stage"], "asking_provision_more")
        self.assertEqual(self.state["provision_lines"][0]["fields"]["ETAPA"], "ESTRUTURA")
        self.select("acrescentar_linha_provisao", 1)
        self.assertEqual(self.select("variacao_linha_provisao", 1)["field"], "produto_pagamento")
        self.assertEqual(self.state["fields"]["ETAPA"], "ESTRUTURA")
        self.assertEqual(list(self.sp.items), [31], "opening and filling the draft must not post")

    def test_live_link_and_recusal_block_the_entry(self):
        for field, value in (*[(field, "99") for field in LINK_FIELDS], ("DDA_RECUSADO", True)):
            with self.subTest(field=field):
                self.dda[field] = value
                self.assertEqual(self.open_dda()["status"], "dda_provision_unavailable")
                self.dda.pop(field)
        self.assertEqual(self.open_dda(key="b" * 64)["status"], "dda_provision_unavailable")
        self.assertEqual(self.open_dda(trusted=False)["status"], "ignored")
        self.assertIsNone(self.state)

    def test_original_payment_entry_still_asks_for_provision_type(self):
        self.case.reply("OLÁ")
        self.case.open_supply_provision_action("CRIAR UMA PROVISÃO DE PAGAMENTO")
        event = fixtures.event("lookup", "text")
        state = self.case.state.load(fixtures.conversation_key(event))[0]
        self.assertEqual(state["stage"], "choosing_provision_type")
        self.assertNotIn(SOURCE, state)

    def test_short_trade_name_requires_a_unique_match_without_document_conflict(self):
        source = {"name": "MATERIAIS PONTUAL COMERCIAL LTDA", "document": "01234567000189"}
        short = {"id": 1, "value": "MATERIAIS PONTUAL"}
        competing = {"id": 2, "value": "MATERIAIS PONTUAL COMERCIAL"}
        conflict = {**short, "source_values": {DOCUMENT: "11000123000199"}}
        self.assertEqual(_supplier_choice([short], source), short)
        self.assertIsNone(_supplier_choice([short, competing], source))
        self.assertIsNone(_supplier_choice([conflict], source))


if __name__ == "__main__":
    unittest.main()

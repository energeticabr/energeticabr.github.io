"""Exercise creation and payment against synthetic SharePoint records."""
import copy
import unittest
import test_workflow as fixtures
import test_batch_review as grouped_fixtures


class ProvisionStageTests(unittest.TestCase):
    def setUp(self):
        self.h = fixtures.WorkflowTests()
        self.h.setUp()
        self.addCleanup(self.h.doCleanups)
        self.sp = self.h.sharepoint

    def state(self):
        return next(state for state, _ in self.h.state.values.values()
                    if state.get("flow") in {"payment", "payment_settlement"})

    def test_creation_asks_for_stage_immediately_after_branch_and_filters_catalog(self):
        self.sp.options_by_key["filial_pagamento"] = [
            {"id": 4, "title": "004 - OBRA", "value": "004 - OBRA"},
            {"id": 1, "title": "000 - CENTRAL", "value": "000 - CENTRAL"},
        ]
        get_options = self.sp.get_options

        def options(step, context=None):
            if step["key"] != "etapa_pagamento":
                return get_options(step, context)
            self.assertEqual(step["source"]["list"], "LANCAMENTOOBRA")
            self.assertEqual(step["source"]["filters"], [{"field": "FILIAL", "value_from": "FILIAL"}])
            if context["FILIAL"] == "004 - OBRA":
                return [{"id": 48, "title": "ALVENARIA", "value": "ALVENARIA"}]
            return [{"id": 143, "title": "CONTABILIDADE", "value": "CONTABILIDADE"}]

        self.sp.get_options = options
        self.h.reply("OPA")
        self.h.open_supply_provision_action("CRIAR UMA PROVISÃO DE PAGAMENTO")
        self.h.reply("1")
        self.h.accept_payment_due_date("15/08/2026")
        self.h.reply(reply_id="choice:fornecedor_pagamento:90")
        result = self.h.reply(reply_id="choice:filial_pagamento:4")
        self.assertEqual(result["field"], "etapa_pagamento")
        self.assertEqual([option["value"] for option in self.state()["options"]], ["ALVENARIA"])
        self.h.reply(reply_id="choice:etapa_pagamento:143")
        self.assertNotIn("ETAPA", self.state()["fields"])
        result = self.h.reply(reply_id="choice:etapa_pagamento:48")
        self.assertEqual(result["field"], "imovel_pagamento")
        self.assertEqual(self.state()["fields"]["ETAPA"], "ALVENARIA")

    def prepare_settlement(self, stage, branch="004 - OBRA"):
        source = self.sp.options_by_key["provisao_para_baixa"][0]["source_values"]
        source.update(ETAPA=stage, FILIAL=branch)
        self.sp.items[370] = {"fields": copy.deepcopy(source), "attachments": {},
                              "target_list": "PROVISÃO PGTOS"}
        self.h.reply("OPA")
        self.h.open_supply_provision_action("BAIXAR PAGAMENTO AGENDADO")
        self.h.reply(reply_id="370")
        self.h.reply(reply_id="validar_qtd_baixa_keep")
        self.h.reply(reply_id="validar_valor_total_baixa_keep")
        self.h.reply(reply_id="date_today")
        result = self.h.reply(reply_id="371")
        self.assertEqual(result["field"], "submeter_lancamentos")

    def finish_settlement(self, result):
        if result["status"] == "awaiting_attachment_decision":
            result = self.h.reply("NÃO")
        self.assertEqual(result["status"], "awaiting_confirmation", result)
        result = self.h.reply("SIM")
        self.assertEqual(result["status"], "completed", result)
        self.assertEqual(self.sp.items[370]["fields"]["PGTOAGENDADO"], "PAGO")

    def test_saved_stage_passes_to_new_launch_without_showing_stage_options(self):
        self.prepare_settlement("ESTRUTURA")
        grouped_fixtures.add_rest_boundary(self.sp)
        result = self.h.reply(reply_id="1")
        self.assertNotEqual(result.get("field"), "etapa_baixa")
        self.assertFalse(any(key == "etapa_baixa" for key, _ in self.sp.option_calls))
        self.finish_settlement(result)
        launches = [item["fields"] for item in self.sp.items.values()
                    if item["target_list"] == "LANCAMENTOS"]
        self.assertEqual([item["ETAPA"] for item in launches], ["ESTRUTURA"])

    def test_blank_stage_is_required_and_written_even_without_a_launch(self):
        self.prepare_settlement("  ")
        result = self.h.reply(reply_id="2")
        self.assertEqual(result.get("field"), "etapa_baixa")
        self.assertEqual(self.h.reply("NÃO").get("field"), "etapa_baixa")
        self.assertEqual(self.sp.items[370]["fields"]["ETAPA"], "  ")
        self.finish_settlement(self.h.reply(reply_id="372"))
        self.assertEqual(self.sp.items[370]["fields"]["ETAPA"], "FUNDAÇÃO")
        self.assertEqual(set(self.sp.items), {370})

    def test_blank_branch_is_filled_before_querying_stages(self):
        self.sp.options_by_key["preencher_filial_baixa"] = [
            {"id": 4, "title": "004 - OBRA", "value": "004 - OBRA"},
        ]
        self.prepare_settlement(None, branch=None)
        self.assertEqual(self.h.reply(reply_id="2").get("field"), "preencher_filial_baixa")
        self.assertEqual(self.h.reply(reply_id="4").get("field"), "etapa_baixa")
        stage_context = [context for key, context in self.sp.option_calls if key == "etapa_baixa"]
        self.assertEqual({context["FILIAL"] for context in stage_context}, {"004 - OBRA"})


class GroupedProvisionStageTests(unittest.TestCase):
    def test_existing_stages_are_preserved_and_only_blank_lines_are_asked(self):
        group = grouped_fixtures.BatchReviewTests()
        group.setUp()
        self.addCleanup(group.doCleanups)
        sp = group.h.sharepoint
        sp.items[11]["fields"]["ETAPA"] = "ESTRUTURA"
        sp.items[12]["fields"]["ETAPA"] = "ACABAMENTO"
        self.assertEqual(group.open().get("field"), "description_review")
        self.assertEqual(group.h.reply(reply_id="description_review_submit")["field"],
                         "data_pgto_efetuado_baixa")
        group.h.reply(reply_id="date_today")
        group.choose_value("ENERGÉTICA - CAIXA")
        result = group.h.reply(reply_id="description_observation_blank")
        self.assertEqual(result.get("field"), "etapa_baixa", result)
        self.assertEqual(group.state()["fields"]["ID PROVISÃO"], "13")
        result = group.choose_value("FUNDAÇÃO")
        self.assertEqual(result.get("field"), "submeter_lancamentos", result)
        result = group.choose_value("SIM")
        if result["status"] == "awaiting_attachment_decision":
            result = group.h.reply("NÃO")
        self.assertEqual(result["status"], "awaiting_confirmation", result)
        result = group.h.reply("SIM")
        self.assertEqual(result["status"], "completed", result)
        self.assertEqual([sp.items[i]["fields"]["ETAPA"] for i in (11, 12, 13)],
                         ["ESTRUTURA", "ACABAMENTO", "FUNDAÇÃO"])
        launches = [item["fields"] for item in sp.items.values() if item["target_list"] == "LANCAMENTOS"]
        self.assertCountEqual([item["ETAPA"] for item in launches], ["ESTRUTURA", "ACABAMENTO", "FUNDAÇÃO"])
        self.assertNotIn("ETAPA", sp.items[14]["fields"])


if __name__ == "__main__":
    unittest.main()

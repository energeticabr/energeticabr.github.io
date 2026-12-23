import copy
import unittest

from whatsapp_catalog_recommendations import CatalogSnapshot, CatalogClarification, recommend


class FixtureService:
    def __init__(self):
        self.data = {
            "CADASTROPRODUTO": [
                {"ID": 1, "PRODUTO": "GEODRENO 4''", "UNIDADE": "m", "SATUS": "ATIVO", "TIPO": "DESPESA"},
                {"ID": 2, "PRODUTO": "DENVERTEC 540", "UNIDADE": "CAIXA", "SATUS": "ATIVO", "TIPO": "DESPESA"},
                {"ID": 3, "PRODUTO": "ARGAMASSA IMPERMEABILIZANTE DENVERTEC 1000", "UNIDADE": "CAIXA", "SATUS": "ATIVO", "TIPO": "DESPESA"},
                {"ID": 4, "PRODUTO": "CAMISA GEOTEXTIL", "UNIDADE": "m", "SATUS": "ATIVO", "TIPO": "DESPESA"},
                {"ID": 5, "PRODUTO": "ANTIGO", "UNIDADE": "m", "SATUS": "INATIVO", "TIPO": "DESPESA"},
            ],
            "FORNECEDORES": [
                {"ID": 10, "CADASTRO": "IMPERMATEX", "FILIAL": "004 - XAVANTE", "STATUS": "ATIVO"},
                {"ID": 11, "CADASTRO": "VEDAR", "FILIAL": "004 - XAVANTE", "STATUS": "ATIVO"},
                {"ID": 12, "CADASTRO": "OUTRO", "FILIAL": "001", "STATUS": "INATIVO"},
            ],
            "FILIAIS": [{"ID": 20, "FILIAL": "004 - XAVANTE", "STATUS": "ATIVO"},
                        {"ID": 21, "FILIAL": "001", "STATUS": "ATIVO"}],
            "LANCAMENTOOBRA": [
                {"ID": 30, "ETAPA": "ALVENARIA", "FILIAL": "004 - XAVANTE", "STATUS": "INICIADO"},
                {"ID": 31, "ETAPA": "FUNDAÇÃO", "FILIAL": "004 - XAVANTE", "STATUS": "FINALIZADO"},
                {"ID": 32, "ETAPA": "OUTRA", "FILIAL": "001", "STATUS": "INICIADO"},
            ],
            "CADASTROUNIDADEMEDIDA": [
                {"ID": 40, "UNIDADE MEDIDA": "m", "STATUS": "ATIVO"},
                {"ID": 41, "UNIDADE MEDIDA": "CAIXA", "STATUS": "ATIVO"},
                {"ID": 42, "UNIDADE MEDIDA": "m²", "STATUS": "ATIVO"},
            ],
            "CADASTROCONTA": [{"ID": 50, "CONTA": "SICOOB", "STATUS": "ATIVO"}],
            "IMOVEL CADASTRADO": [],
            "LANCAMENTOS": [
                {"ID": 100, "PRODUTO": "GEODRENO 4''", "FORNECEDOR": "VEDAR", "FILIAL": "004 - XAVANTE",
                 "ETAPA": "ALVENARIA", "DATA": "2026-08-29", "UN": "m", "VALOR UNITÁRIO": 16.7},
                {"ID": 101, "PRODUTO": "DENVERTEC 540", "FORNECEDOR": "IMPERMATEX", "FILIAL": "004 - XAVANTE",
                 "ETAPA": "ALVENARIA", "DATA": "2026-11-23", "UN": "CX", "VALOR UNITÁRIO": 200, "CONTA": "SICOOB"},
                {"ID": 102, "PRODUTO": "DENVERTEC 540", "FORNECEDOR": "IMPERMATEX", "FILIAL": "004 - XAVANTE",
                 "ETAPA": "ALVENARIA", "DATA": "2026-11-18", "UN": "CAIXA", "VALOR UNITÁRIO": 200, "CONTA": "SICOOB"},
                {"ID": 103, "PRODUTO": "DENVERTEC 540", "FORNECEDOR": "IMPERMATEX", "FILIAL": "004 - XAVANTE",
                 "ETAPA": "ALVENARIA", "DATA": "2026-12-01", "UN": "KG", "VALOR UNITÁRIO": 4, "CONTA": "SICOOB"},
            ],
        }

    def _rows(self, name, fields):
        return copy.deepcopy(self.data[name])


class RecommendationTests(unittest.TestCase):
    def setUp(self):
        self.service = FixtureService()
        self.snapshot = CatalogSnapshot(self.service)

    def provision(self, lines, fields=None, clues=None):
        return {"kind": "provision_create", "fields": fields or {},
                "lines": lines, "supplier_clues": clues or {}}

    def test_invoice_alias_and_50_meter_conversion_keep_amount_and_match_history(self):
        plan = self.provision([
            {"product": 'GEODRENO 4"m ROLO 50 METROS', "unit": "RL", "quantity": 1, "unit_price": 500},
            {"product": "DENVERTEC 540 FIBRAS 18KG", "unit": "1/CX", "quantity": 2, "unit_price": 200}],
            {"FORNECEDOR": "DIVINOPOLIS IMPERMEABILIZANTES LTDA", "FRETE": 0}, {"alias": "IMPERMATEX"})
        result = recommend(plan, self.snapshot)
        self.assertEqual(result["fields"]["FORNECEDOR"], "IMPERMATEX")
        self.assertEqual(result["fields"]["FILIAL"], "004 - XAVANTE")
        self.assertEqual(result["fields"]["ETAPA"], "ALVENARIA")
        self.assertEqual(result["lines"][0]["product"], "GEODRENO 4''")
        self.assertEqual((result["lines"][0]["quantity"], result["lines"][0]["unit_price"]), ("50", "10"))
        self.assertEqual(result["lines"][1]["unit"], "CAIXA")
        self.snapshot.check_refs(result)

    def test_catalog_model_code_and_distinct_product_are_not_silently_substituted(self):
        plan = self.provision([
            {"product": "DENVERTEC 100 18kg", "unit": "CX", "quantity": 4, "unit_price": 50},
            {"product": "GEOTEXTIL 2,15 X 100 - 180G/M²", "unit": "M2", "quantity": 64.5, "unit_price": 4.5}],
            {"FORNECEDOR": "IMPERMATEX"})
        with self.assertRaises(CatalogClarification) as error:
            recommend(plan, self.snapshot)
        self.assertIn("DENVERTEC 1000", str(error.exception))
        self.assertIn("CAMISA GEOTEXTIL", str(error.exception))
        self.assertIsNone(error.exception.request)

    def test_missing_product_invites_explicit_creation_and_inactive_does_not_resolve(self):
        for name in ("PARAFUSO XYZ", "ANTIGO"):
            plan = self.provision([{"product": name, "unit": "UN", "quantity": 1, "unit_price": 2}],
                                  {"FORNECEDOR": "IMPERMATEX", "FILIAL": "004 - XAVANTE"})
            with self.assertRaises(CatalogClarification) as error:
                recommend(plan, self.snapshot)
            self.assertEqual(error.exception.request["kind"], "product")
            self.assertEqual(error.exception.request["name"], name)

    def test_supplier_recommended_from_history_and_price_uses_matching_unit(self):
        plan = {"kind": "launch_create", "fields": {"PRODUTO": "DENVERTEC 540", "QUANTIDADE": 2, "UN": "CX", "FRETE": 0}}
        result = recommend(plan, self.snapshot)
        self.assertEqual(result["fields"]["FORNECEDOR"], "IMPERMATEX")
        self.assertEqual(result["fields"]["CONTA"], "SICOOB")
        self.assertEqual(result["fields"]["VALOR UNITÁRIO"], "200")
        self.assertTrue(any("ID 101" in note for note in result["recommendation_notes"]))

    def test_explicit_branch_must_have_stage_and_explicit_supplier_is_not_replaced(self):
        plan = self.provision([{"product": "DENVERTEC 540", "unit": "CX", "quantity": 2, "unit_price": 190}],
                              {"FORNECEDOR": "VEDAR", "FILIAL": "001", "ETAPA": "ALVENARIA"})
        with self.assertRaises(CatalogClarification):
            recommend(plan, self.snapshot)
        plan["fields"].update(FILIAL="004 - XAVANTE", ETAPA="FUNDAÇÃO")
        result = recommend(plan, self.snapshot)
        self.assertEqual(result["fields"]["FORNECEDOR"], "VEDAR")
        self.assertEqual(result["fields"]["ETAPA"], "FUNDAÇÃO")
        self.assertEqual(result["lines"][0]["unit_price"], "190")

    def test_deactivated_or_changed_catalog_data_blocks_old_confirmation(self):
        plan = self.provision([{"product": "DENVERTEC 540", "unit": "CX", "quantity": 1, "unit_price": 200}],
                              {"FORNECEDOR": "IMPERMATEX"})
        prepared = recommend(plan, self.snapshot)
        self.service.data["CADASTROPRODUTO"][1]["UNIDADE"] = "m"
        with self.assertRaises(CatalogClarification):
            CatalogSnapshot(self.service, with_history=False).check_refs(prepared)
        self.service.data["CADASTROPRODUTO"][1]["SATUS"] = "INATIVO"
        with self.assertRaises(CatalogClarification):
            CatalogSnapshot(self.service, with_history=False).check_refs(prepared)


if __name__ == "__main__":
    unittest.main()

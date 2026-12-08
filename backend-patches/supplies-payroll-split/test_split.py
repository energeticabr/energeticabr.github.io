"""Run against the shared worker and chat bridge with synthetic SharePoint rows."""
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "launch-payroll-salary-cap"))
import test_salary_cap as fixtures
import payroll_pending as payroll
from logic import conversation_key
from workflow import LAUNCH_PAYROLL_SHEET_STAGE, LAUNCH_PAYROLL_TYPE_STAGE


class SplitTests(fixtures.SalaryCapTests):
    def get_options(self, step, context):
        if step["source"]["list"] == "IDFOLHA":
            return [{"id": row["ID"], "value": row["MESREFERENCIA"],
                     "source_values": {**row, "Id": row["ID"]}} for row in self.sheets]
        return super().get_options(step, context) + [
            {"id": 4, "value": "GRATIFICAÇÃO TESTE"},
            {"id": 5, "value": "VALE REFEIÇÃO TESTE"},
            {"id": 6, "value": "VALE TRANSPORTE TESTE"},
            {"id": 7, "value": "13 SALÁRIO TESTE"},
        ]

    def setup_sheet(self, *, unpaid=False):
        self.entry.pop("IDFOLHA")
        self.state["stage"] = LAUNCH_PAYROLL_SHEET_STAGE
        self.state["pending_launch_payroll"]["sheet_entry_index"] = 0
        if unpaid:
            self.launches["701"]["DATA PGTO EFETUADO"] = None
        self.engine._prompt_launch_payroll_sheet_for_current_supplier(self.state, "etag")

    def response(self, *, label=None, value=None):
        if label is not None:
            value = next(row["reply"] for row in self.poll()["options"] if label in row["label"])
        event = {"text": value, "message_id": str(next(self.ids))}
        handler = (self.engine._handle_launch_payroll_sheet_reply if self.state["stage"] == LAUNCH_PAYROLL_SHEET_STAGE
                   else self.engine._handle_launch_payroll_type_reply)
        return handler(event, self.state, "etag")

    def navigate_back(self):
        return self.engine._navigate_back(self.state, "etag")

    def handle_navigation_back(self):
        key = "split-back-test"
        self.engine.config["whatsapp"] = {"accept_private_chats": True}
        self.engine.state_store.save(key, self.state, None)
        self.engine._save = lambda state, etag: self.engine.state_store.save(key, state, etag)
        event = {"kind": "text", "reply_id": "navigation_back", "text": "↩️ VOLTAR",
                 "message_id": str(next(self.ids)), "trusted_portal": True}
        with patch("workflow.conversation_key", return_value=key):
            result = self.engine.handle(event)
        self.state, _ = self.engine.state_store.load(key)
        return result

    def split_sheet(self):
        self.response(label="MAIS DE UM IDFOLHA")
        self.response(label="IDFOLHA 31")
        self.response(label="IDFOLHA 32")
        self.response(value="110,10")
        self.assertIn("190,15", self.poll()["question"])
        self.assertTrue(any(row["reply"].endswith(":amount:19015") for row in self.poll()["options"]))
        self.response(label="CONFIRMAR R$ 190,15")

    def split_rubrics(self):
        self.response(label="MAIS DE UMA RUBRICA")
        self.response(label="AJUDA DE CUSTO")
        self.response(value="40,05")
        self.response(label="GRATIFICAÇÃO TESTE")
        self.response(label="CONFIRMAR R$ 70,05")

    def test_back_from_split_amount_returns_to_second_sheet_question_and_keeps_first_choice(self):
        self.setup_sheet()
        self.response(label="MAIS DE UM IDFOLHA")
        self.response(label="IDFOLHA 31")
        self.response(label="IDFOLHA 32")
        self.assertEqual(self.state["pending_launch_payroll"][payroll.SPLIT_KEY]["phase"], "sheet_amount_first")

        self.navigate_back()

        draft = self.state["pending_launch_payroll"][payroll.SPLIT_KEY]
        self.assertEqual(draft["phase"], "sheet_second")
        self.assertEqual([sheet["sheetId"] for sheet in draft["sheets"]], ["31"])
        self.assertIn("ESCOLHA O SEGUNDO IDFOLHA", self.poll()["question"])
        self.assertTrue(any("IDFOLHA 32" in row["label"] for row in self.poll()["options"]))
        self.assertEqual(self.payments(), [])

    def test_back_from_second_split_amount_restores_first_amount_question(self):
        self.setup_sheet()
        self.response(label="MAIS DE UM IDFOLHA")
        self.response(label="IDFOLHA 31")
        self.response(label="IDFOLHA 32")
        self.response(value="110,10")
        self.assertEqual(self.state["pending_launch_payroll"][payroll.SPLIT_KEY]["phase"], "sheet_amount_second")

        self.navigate_back()

        draft = self.state["pending_launch_payroll"][payroll.SPLIT_KEY]
        self.assertEqual(draft["phase"], "sheet_amount_first")
        self.assertEqual([sheet["sheetId"] for sheet in draft["sheets"]], ["31", "32"])
        self.assertNotIn("first_amount", draft)
        self.assertIn("TOTAL A DIVIDIR", self.poll()["question"])
        self.assertEqual(self.payments(), [])

    def test_back_from_idfolha_rubric_amount_keeps_the_rubric_choice(self):
        self.state["stage"] = LAUNCH_PAYROLL_TYPE_STAGE
        self.state["pending_launch_payroll"]["type_index"] = 0
        self.engine._prompt_launch_payroll_type(self.state, "etag")
        self.response(label="MAIS DE UMA RUBRICA")
        self.response(label="AJUDA DE CUSTO")
        self.assertEqual(self.state["pending_launch_payroll"][payroll.SPLIT_KEY]["phase"], "rubric_amount_first")
        self.response(value="40,05")
        self.assertEqual(self.state["pending_launch_payroll"][payroll.SPLIT_KEY]["phase"], "rubric_second")

        self.navigate_back()

        draft = self.state["pending_launch_payroll"][payroll.SPLIT_KEY]
        self.assertEqual(draft["phase"], "rubric_amount_first")
        self.assertEqual(draft["first_rubric"], "AJUDA DE CUSTO")
        self.assertNotIn("first_amount", draft)
        self.assertIn("AJUDA DE CUSTO", self.poll()["question"])
        self.assertEqual(self.payments(), [])

    def test_back_before_first_split_question_restores_normal_sheet_prompt(self):
        self.setup_sheet()
        launch_entry = self.state["pending_launch_payroll"]["selected_entries"][0]["item_id"]
        self.response(label="MAIS DE UM IDFOLHA")

        result = self.navigate_back()

        self.assertEqual(result["status"], "awaiting_launch_payroll_sheet")
        self.assertNotIn(payroll.SPLIT_KEY, self.state["pending_launch_payroll"])
        self.assertEqual(self.state["pending_launch_payroll"]["selected_entries"][0]["item_id"], launch_entry)
        self.assertEqual(self.payments(), [])

    def test_handle_routes_toolbar_back_to_the_previous_split_question(self):
        self.setup_sheet()
        self.response(label="MAIS DE UM IDFOLHA")
        self.response(label="IDFOLHA 31")

        self.handle_navigation_back()

        draft = self.state["pending_launch_payroll"][payroll.SPLIT_KEY]
        self.assertEqual(draft["phase"], "sheet_first")
        self.assertEqual(draft["sheets"], [])
        self.assertIn("ESCOLHA O PRIMEIRO IDFOLHA", self.poll()["question"])
        self.assertEqual(self.payments(), [])

    def test_back_during_retry_preserves_pending_write(self):
        self.setup_sheet()
        self.response(label="MAIS DE UM IDFOLHA")
        self.response(label="IDFOLHA 31")
        self.response(label="IDFOLHA 32")
        draft = self.state["pending_launch_payroll"][payroll.SPLIT_KEY]
        write = {"payload": {"requestId": "suprimentos-rateio:resume-test", "lines": []}}
        draft.update(phase="retry", write=write)

        self.handle_navigation_back()

        draft = self.state["pending_launch_payroll"][payroll.SPLIT_KEY]
        self.assertEqual(draft["phase"], "retry")
        self.assertEqual(draft["write"], write)
        self.assertIn("DESEJA CONFERIR NOVAMENTE", self.poll()["question"])
        self.assertEqual(self.payments(), [])

    def test_restart_choice_still_discards_entire_split_draft(self):
        self.setup_sheet()
        self.response(label="MAIS DE UM IDFOLHA")
        self.response(label="IDFOLHA 31")

        self.response(label="RECOMEÇAR ESCOLHA")

        self.assertNotIn(payroll.SPLIT_KEY, self.state["pending_launch_payroll"])
        self.assertEqual(self.state["pending_launch_payroll"]["selected_entries"][0]["item_id"], 701)
        self.assertEqual(self.payments(), [])

    def test_rubric_choices_show_full_catalog_without_pages(self):
        self.setup_sheet()
        self.split_sheet()

        expected = {"SALÁRIO", "PREMIAÇÃO", "AJUDA DE CUSTO", "GRATIFICAÇÃO TESTE",
                    "VALE REFEIÇÃO TESTE", "VALE TRANSPORTE TESTE", "13 SALÁRIO TESTE"}
        options = self.poll()["options"]
        rubrics = [row for row in options if ":rubric:" in row["reply"]]
        self.assertEqual({row["label"] for row in rubrics}, expected)
        self.assertTrue(any("USAR MAIS DE UMA RUBRICA" in row["label"] for row in options))
        self.assertTrue(any("RECOMEÇAR ESCOLHA" in row["label"] for row in options))
        self.assertFalse(any("MAIS OPÇÕES" in row["label"] or "OPÇÕES ANTERIORES" in row["label"]
                             for row in options))

        # A message already open on another device can still submit the old page action.
        prefix = rubrics[0]["reply"].split(":rubric:", 1)[0]
        self.response(value=prefix + ":page:1")
        refreshed = self.poll()["options"]
        self.assertEqual({row["label"] for row in refreshed if ":rubric:" in row["reply"]}, expected)
        self.assertFalse(any("MAIS OPÇÕES" in row["label"] or "OPÇÕES ANTERIORES" in row["label"]
                             for row in refreshed))

    def test_sheet_choices_keep_pagination(self):
        self.sheets.extend({"ID": str(i), "FORNECEDOR": "PESSOA A", "MESREFERENCIA": self.reference,
                            "STATUS": "ATIVO"} for i in range(34, 39))
        self.setup_sheet()
        self.response(label="MAIS DE UM IDFOLHA")

        options = self.poll()["options"]
        sheet_choices = [row for row in options if ":sheet:" in row["reply"]]
        self.assertEqual(len(sheet_choices), 6)
        self.assertTrue(any("MAIS OPÇÕES" in row["label"] for row in options))
        self.assertFalse(any("OPÇÕES ANTERIORES" in row["label"] for row in options))

    def test_two_sheets_and_two_rubrics_wait_for_payment_and_keep_exact_values(self):
        self.setup_sheet(unpaid=True)
        self.split_sheet()
        self.split_rubrics()
        self.response(label="PREMIAÇÃO")
        self.assertEqual(self.payments(), [])
        self.response(label="CONFIRMAR RATEIO")
        self.assertEqual(self.payments(), [])
        self.assertIn("REGISTRE A DATA DO PAGAMENTO", str(self.engine.messenger.messages[-3:]).upper())
        self.launches["701"]["DATA PGTO EFETUADO"] = self.paid_date
        self.assertEqual(self.response(label="CONFIRMAR RATEIO")["status"], "completed")
        lines = [(row["IDFOLHA"], row["TIPOPGTO"], row["VALORUNITARIO"]) for row in self.rows
                 if row["IDLANCAMENTO"] == "701"]
        self.assertEqual(lines, [("31", "AJUDA DE CUSTO", "40.05"), ("31", "GRATIFICAÇÃO TESTE", "70.05"),
                                 ("32", "PREMIAÇÃO", "190.15")])
        self.assertEqual(self.launches["701"]["DATA PGTO EFETUADO"], self.paid_date)
        self.assertEqual(len(self.copies), 3)

    def test_one_sheet_leads_directly_to_rubric_and_retry_is_idempotent(self):
        self.setup_sheet()
        normal = next(row["reply"] for row in self.poll()["options"] if "MÊS VIGENTE" in row["label"])
        self.assertEqual(self.response(value=normal)["status"], "awaiting_launch_payroll_type")
        self.response(label="MAIS DE UMA RUBRICA")
        self.response(label="AJUDA DE CUSTO")
        self.response(value="300,25")
        self.assertEqual(self.payments(), [])
        self.response(value="110,10")
        self.response(label="PREMIAÇÃO")
        self.response(label="CONFIRMAR R$ 190,15")
        self.drop_response_for_type = "PREMIAÇÃO"
        self.response(label="CONFIRMAR RATEIO")
        self.assertEqual(len(self.payments()), 2)
        event = {"kind": "text", "sender": "user", "conversation_id": "portal-test", "message_id": "exit",
                 "reply_id": "navigation_main_menu"}
        key = conversation_key(event)
        self.engine.state_store.save(key, self.state, None)
        self.engine._event_allowed = lambda event: True
        self.assertEqual(self.engine.handle(event)["status"], "awaiting_launch_payroll_split")
        self.assertEqual(len(self.payments()), 2)
        self.assertEqual(self.response(label="TENTAR NOVAMENTE")["status"], "completed")
        self.assertEqual(self.payments(), [("AJUDA DE CUSTO", "110.10"), ("PREMIAÇÃO", "190.15")])

    def test_salary_limit_validates_all_lines_in_a_month_before_writes(self):
        self.setup_sheet()
        self.split_sheet()
        self.response(label="SALÁRIO")
        self.response(label="SALÁRIO")
        self.response(label="CONFIRMAR RATEIO")
        self.assertEqual(self.payments(), [])
        self.assertIn("SALDO DE SALÁRIO", str(self.engine.messenger.messages[-3:]).upper())

    def test_supplier_change_before_confirmation_blocks_every_write(self):
        self.setup_sheet()
        self.split_sheet()
        self.response(label="AJUDA DE CUSTO")
        self.response(label="PREMIAÇÃO")
        self.launches["701"]["FORNECEDOR"] = "OUTRA PESSOA"
        self.response(label="CONFIRMAR RATEIO")
        self.assertEqual(self.payments(), [])
        self.assertIn("FORNECEDOR DO LANÇAMENTO MUDOU", str(self.engine.messenger.messages[-3:]).upper())

    def test_recovery_rechecks_salary_before_writing_the_remaining_line(self):
        self.setup_sheet()
        self.split_sheet()
        self.response(label="AJUDA DE CUSTO")
        self.response(label="SALÁRIO")
        self.drop_response_for_type = "AJUDA DE CUSTO"
        self.response(label="CONFIRMAR RATEIO")
        self.assertEqual(self.payments(), [("AJUDA DE CUSTO", "110.10")])
        self.rates[0]["SALARIO"] = "950,00"
        self.response(label="TENTAR NOVAMENTE")
        self.assertEqual(self.payments(), [("AJUDA DE CUSTO", "110.10")])
        self.assertIn("R$ 150,00", str(self.engine.messenger.messages[-3:]))
        self.rates[0]["SALARIO"] = "1.000,00"
        self.response(label="TENTAR NOVAMENTE")
        self.assertEqual(self.payments(), [("AJUDA DE CUSTO", "110.10"), ("SALÁRIO", "190.15")])


# The existing salary-cap suite is run separately.
for name in dir(fixtures.SalaryCapTests):
    if name.startswith("test_") and name not in SplitTests.__dict__:
        setattr(SplitTests, name, None)

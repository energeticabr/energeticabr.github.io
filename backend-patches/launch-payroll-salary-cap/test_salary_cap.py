"""Exercise the real type reply, monthly calculation, and durable allocation writer."""
from datetime import date, datetime
from itertools import count
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from channel_bridge import ChannelMessenger
from local_app import LocalStateStore
from workflow import LAUNCH_PAYROLL_TYPE_STAGE, WorkflowEngine
from launch_gallery import LaunchGalleryService, TZ
import payroll_pending as payroll


class SalaryCapTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.engine = engine = WorkflowEngine.__new__(WorkflowEngine)
        engine.config = {"limits": {"max_visible_options": 10}}
        engine.messenger = ChannelMessenger()
        engine.sharepoint = self
        engine.state_store = LocalStateStore(Path(temp.name) / "state")
        engine._save = lambda state, etag: "checkpoint"
        engine._continue_launch_after_payroll = lambda state, etag: {"status": "completed"}
        engine._record_launch_payroll_type = self.legacy_write
        self.sharepoint = self
        self.site_url = "https://test.invalid/sites/folha"
        now = datetime.now(TZ)
        self.reference = now.strftime("%m/%Y")
        self.paid_date = now.date().isoformat()
        self.sheets = [{"ID": str(i), "FORNECEDOR": "PESSOA A", "MESREFERENCIA": self.reference, "STATUS": "ATIVO"}
                       for i in (31, 32)]
        self.sheets.append({**self.sheets[0], "ID": "33", "MESREFERENCIA": "01/2000"})
        self.people = [{"ID": "81", "IDFORNECEDORORIGEM": "10", "CARGO": "TÉCNICO", "VINCULO": "INFORMAL"}]
        self.rates = [
            {"ID": "80", "CARGO": "Técnico", "SALARIO": "R$ 1.000,00", "DATAREFERENCIA": "2020-01-01T00:00:00Z"},
            {"ID": "82", "CARGO": "Técnico", "SALARIO": "9900", "DATAREFERENCIA": "2099-01-01T00:00:00Z"},
        ]
        self.launches = {"701": self.launch("701", "300.25"), "702": self.launch("702", "800"),
                         "703": self.launch("703", "200"), "704": self.launch("704", "200")}
        self.rows = []
        self.previous("702")
        self.previous("703", sheet="33")
        self.entry = {"item_id": 701, "supplier": "PESSOA A", "fields": self.launches["701"], "IDFOLHA": 31}
        self.state = {"batch_id": "synthetic-a", "flow": "launch", "key": "test", "phone_number_id": "portal-admin",
                      "stage": LAUNCH_PAYROLL_TYPE_STAGE, "processed_message_ids": [],
                      "pending_launch_payroll": {"selected_entries": [self.entry], "sheet_entry_index": 1}}
        self.ids = count(1)
        self.copies = []
        self.fail_copy = False
        self.drop_response_for_type = ""
        self.reject_type = ""
        self.hidden_once = False
        self.addCleanup(patch.stopall)
        patch("launch_gallery.LaunchGalleryService", return_value=self).start()
        patch("workflow.copy_launch_to_payroll", side_effect=self.copy_attachment).start()

    def launch(self, item_id, amount):
        return {"ID": item_id, "FORNECEDOR": "PESSOA A", "FILIAL": "OBRA TESTE", "DATA": self.paid_date,
                "DATA PGTO EFETUADO": self.paid_date, "IDFOLHA": None, "VALOR UNITÁRIO": amount,
                "QUANTIDADE": "1", "FRETE": "0"}

    def previous(self, item_id, sheet="32"):
        self.rows.append({"ID": str(900 + len(self.rows)), "Title": "previous-" + item_id, "IDFOLHA": sheet,
                          "TIPOPGTO": "SALÁRIO", "IDLANCAMENTO": item_id, "FORNECEDOR": "PESSOA A"})

    @staticmethod
    def _field(name, label):
        return {"InternalName": label, "TypeAsString": "DateTime" if label == "DATA" else "Text", "Indexed": True}

    @staticmethod
    def _writable(field):
        return True

    @staticmethod
    def _required(name, body):
        pass

    @staticmethod
    def _list_endpoint(name):
        return name

    _payroll_month = staticmethod(LaunchGalleryService._payroll_month)
    _amount = staticmethod(LaunchGalleryService._amount)

    def _rows(self, name, labels, query=None):
        if name == "FOLHAPGTO":
            rows = self.rows
            if self.hidden_once:
                self.hidden_once = False
                rows = rows[:-1]
            if query:
                return [row for row in rows if row["IDLANCAMENTO"] == query.split("'")[1]]
            return list(rows)
        return list({"IDFOLHA": self.sheets, "FORNECEDORES": [{"ID": "10", "CADASTRO": "PESSOA A"}],
                     "FUNCIONARIOSRH": self.people, "CARGOS": self.rates, "PROVISÃO PGTOS": [],
                     "CADASTROTIPOPAGAMENTO": [{"ID": "2", "TIPOPGTO": "PREMIAÇÃO"}]}[name])

    def _get(self, name, item_id, labels):
        if name == "LANCAMENTOS":
            return dict(self.launches[item_id])
        return next(dict(sheet) for sheet in self.sheets if sheet["ID"] == item_id)

    def _request(self, method, endpoint, **kwargs):
        self.assertEqual((method, endpoint), ("POST", "FOLHAPGTO/items"))
        body = kwargs["json"]
        if self.reject_type == body["TIPOPGTO"]:
            response = payroll.requests.Response()
            response.status_code = 422
            raise payroll.requests.HTTPError("rejected", response=response)
        self.rows.append({"ID": str(900 + len(self.rows)), **body})
        if self.drop_response_for_type == body["TIPOPGTO"]:
            self.drop_response_for_type = ""
            self.hidden_once = True
            raise payroll.requests.ConnectionError("response lost")

    def get_options(self, step, context):
        self.assertEqual(step["source"]["list"], "CADASTROTIPOPAGAMENTO")
        return [{"id": 1, "value": "SALÁRIO"}, {"id": 2, "value": "PREMIAÇÃO"}, {"id": 3, "value": "AJUDA DE CUSTO"}]

    def legacy_write(self, state, entry, selected_type):
        item_id = str(entry["item_id"])
        self.previous(item_id, str(entry["IDFOLHA"]))
        self.rows[-1]["TIPOPGTO"] = selected_type
        self.rows[-1]["Title"] = f"WA-launch-payroll-{state['batch_id']}-{item_id}"
        entry["FOLHAPGTO_ID"] = self.rows[-1]["ID"]

    def copy_attachment(self, client, launch, item, expected, fields):
        self.assertIs(client, self)
        self.assertEqual(str(launch), expected["IDLANCAMENTO"])
        if self.fail_copy:
            self.fail_copy = False
            raise TimeoutError("attachment not visible yet")
        self.copies.append(str(item))
        return []

    def reply(self, value):
        return self.engine._handle_launch_payroll_type_reply(
            {"reply_id": value, "message_id": str(next(self.ids))}, self.state, "etag")

    def poll(self):
        return next(message for message in reversed(self.engine.messenger.messages) if message["type"] == "poll")

    def prompt_salary(self):
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "awaiting_launch_payroll_salary_confirmation")
        self.assertEqual(self.payments(), [])
        options = self.poll()["options"]
        return options[0]["reply"], options[1]["reply"]

    def payments(self):
        return [(row["TIPOPGTO"], row.get("VALORUNITARIO")) for row in self.rows if row["IDLANCAMENTO"] == "701"]

    def test_partial_salary_asks_before_saving_and_uses_two_amounts(self):
        yes, _ = self.prompt_salary()
        self.assertIn("200,00", str(self.poll()))
        self.assertIn("100,25", str(self.poll()))
        self.assertEqual(self.reply(yes)["status"], "completed")
        self.assertEqual(self.payments(), [("SALÁRIO", "200.00"), ("PREMIAÇÃO", "100.25")])
        self.assertEqual(len(self.copies), 2)

    def test_employee_inss_reduces_salary_and_increases_award_before_the_post(self):
        for sheet in self.sheets[:2]:
            sheet["MESREFERENCIA"] = "12/2026"
        old_yes, _ = self.prompt_salary()
        self.people[0].update(VINCULO="CLT", DATAADMISSAO="2026-09-23T03:00:00Z")
        self.assertEqual(self.reply(old_yes)["status"], "awaiting_launch_payroll_salary_confirmation")
        self.assertEqual(self.payments(), [])
        self.assertIn("125,00", str(self.poll()))
        self.assertIn("175,25", str(self.poll()))
        yes = self.poll()["options"][0]["reply"]
        self.assertNotEqual(old_yes, yes)
        self.assertEqual(self.reply(yes)["status"], "completed")
        self.assertEqual(self.payments(), [("SALÁRIO", "125.00"), ("PREMIAÇÃO", "175.25")])

    def test_employee_inss_is_capped_and_uses_the_competence_and_admission(self):
        for gross, end, admission, expected in (
            (493300, date(2026, 12, 31), "2026-09-23", 444088),
            (493300, date(2026, 12, 31), "2026-12-16T03:00:00Z", 472818),
            (1200000, date(2026, 12, 31), "2026-09-23", 1101193),
            (162101, date(2026, 12, 31), "2026-09-23", 149944),
            (493300, date(2025, 12, 31), "2025-09-23", 443280),
        ):
            with self.subTest(end=end, admission=admission, gross=gross):
                employee = {"VINCULO": "CLT", "DATAADMISSAO": admission}
                self.assertEqual(payroll.salary_after_employee_inss(gross, employee, end), expected)

    def test_missing_employee_inss_table_does_not_write_or_offer_award(self):
        for sheet in self.sheets[:2]:
            sheet["MESREFERENCIA"] = "01/2027"
        self.people[0].update(VINCULO="CLT", DATAADMISSAO="2026-09-23")
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "awaiting_launch_payroll_type")
        self.assertNotIn("salary_cap_offer", self.state["pending_launch_payroll"])
        self.assertEqual(self.payments(), [])

    def test_full_salary_routes_the_entire_payment_to_the_confirmed_award(self):
        self.previous("704")
        yes, _ = self.prompt_salary()
        self.assertEqual(self.reply(yes)["status"], "completed")
        self.assertEqual(self.payments(), [("PREMIAÇÃO", "300.25")])

    def test_declining_keeps_both_payroll_rows_unwritten(self):
        yes, no = self.prompt_salary()
        self.assertEqual(self.reply(no)["status"], "awaiting_launch_payroll_type")
        self.assertEqual(self.payments(), [])
        self.reply(yes)
        self.assertEqual(self.payments(), [])

    def test_unpaid_launch_accepts_approval_and_finishes_after_payment(self):
        self.launches["701"]["DATA PGTO EFETUADO"] = None
        yes, _ = self.prompt_salary()
        self.assertEqual(self.reply(yes)["status"], "awaiting_launch_payroll_salary_payment")
        self.assertEqual(self.payments(), [])
        self.launches["701"]["DATA PGTO EFETUADO"] = self.paid_date
        self.assertEqual(self.reply(yes)["status"], "completed")
        self.assertEqual(self.payments(), [("SALÁRIO", "200.00"), ("PREMIAÇÃO", "100.25")])

    def test_balance_change_requires_a_fresh_confirmation(self):
        self.launches["704"]["VALOR UNITÁRIO"] = "50.50"
        yes, _ = self.prompt_salary()
        self.previous("704")
        self.assertEqual(self.reply(yes)["status"], "awaiting_launch_payroll_salary_confirmation")
        self.assertEqual(self.payments(), [])
        fresh_yes = self.poll()["options"][0]["reply"]
        self.assertNotEqual(yes, fresh_yes)
        self.reply(fresh_yes)
        self.assertEqual(self.payments(), [("SALÁRIO", "149.50"), ("PREMIAÇÃO", "150.75")])

    def test_existing_allocation_is_counted_and_lost_post_is_reconciled(self):
        self.rows[0].update(Title="IDFOLHA-PENDENTE:" + "a" * 64 + ":" + "b" * 64,
                            VALORUNITARIO="850.00", QTD="1", DATA=self.paid_date)
        yes, _ = self.prompt_salary()
        self.drop_response_for_type = "PREMIAÇÃO"
        self.assertEqual(self.reply(yes)["status"], "awaiting_launch_payroll_salary_retry")
        retry = self.poll()["options"][0]["reply"]
        self.assertEqual(self.reply(retry)["status"], "completed")
        self.assertEqual(self.payments(), [("SALÁRIO", "150.00"), ("PREMIAÇÃO", "150.25")])

    def test_attachment_retry_does_not_create_another_financial_row(self):
        yes, _ = self.prompt_salary()
        self.fail_copy = True
        self.assertEqual(self.reply(yes)["status"], "awaiting_launch_payroll_salary_retry")
        retry = self.poll()["options"][0]["reply"]
        self.assertEqual(self.reply(retry)["status"], "completed")
        self.assertEqual(self.payments(), [("SALÁRIO", "200.00"), ("PREMIAÇÃO", "100.25")])

    def test_definitive_award_rejection_preserves_and_copies_salary_line(self):
        yes, _ = self.prompt_salary()
        self.reject_type = "PREMIAÇÃO"
        self.assertEqual(self.reply(yes)["status"], "awaiting_launch_payroll_type")
        self.assertEqual(self.payments(), [("SALÁRIO", "200.00")])
        self.assertEqual(len(self.copies), 1)
        self.assertNotIn("salary_cap_write", self.state["pending_launch_payroll"])

    def test_source_revision_conflict_before_first_post_clears_stale_approval(self):
        yes, _ = self.prompt_salary()
        apply_batch = payroll.apply_batch
        def changed_source(*args):
            self.launches["701"]["VALOR UNITÁRIO"] = "350.00"
            return apply_batch(*args)
        with patch.object(payroll, "apply_batch", side_effect=changed_source):
            self.assertEqual(self.reply(yes)["status"], "awaiting_launch_payroll_type")
        self.assertNotIn("salary_cap_write", self.state["pending_launch_payroll"])
        self.assertEqual(self.payments(), [])
        self.prompt_salary()
        self.assertIn("150,00", str(self.poll()))

    def test_fitting_salary_uses_the_original_single_write(self):
        self.launches["701"]["VALOR UNITÁRIO"] = "200"
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "completed")
        self.assertEqual(self.payments(), [("SALÁRIO", None)])

    def test_distinct_sessions_cannot_spend_a_monthly_salary_under_uncertain_write(self):
        self.launches["701"]["VALOR UNITÁRIO"] = "200"
        legacy_write = self.engine._record_launch_payroll_type
        def uncertain_write(state, entry, payment_type):
            key = payroll.store_key(self, "701")
            self.engine.state_store.save(key, {"status": "pending", "kind": "legacy",
                                               "token": "WA-launch-payroll-synthetic-a-701"}, None)
            raise TimeoutError
        with patch.object(self.engine, "_record_launch_payroll_type", side_effect=uncertain_write):
            self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "awaiting_launch_payroll_type")
        self.state["batch_id"] = "competing-session"
        self.state["pending_launch_payroll"]["selected_entries"] = [
            {**self.entry, "item_id": 704, "fields": self.launches["704"]}]
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "awaiting_launch_payroll_type")
        self.assertFalse(any(row["IDLANCAMENTO"] == "704" for row in self.rows))
        self.state["batch_id"] = "synthetic-a"
        self.state["pending_launch_payroll"]["selected_entries"] = [self.entry]
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "completed")
        self.assertIs(self.engine._record_launch_payroll_type, legacy_write)

    def test_removed_verified_salary_does_not_block_a_later_payment(self):
        self.launches["701"]["VALOR UNITÁRIO"] = "200"
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "completed")
        self.rows.pop()
        self.state["batch_id"] = "new-session"
        self.state["pending_launch_payroll"].update(type_index=0, selected_entries=[
            {**self.entry, "FOLHAPGTO_ID": None, "item_id": 704, "fields": self.launches["704"]}])
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "completed")

    def test_failure_before_post_releases_the_month_for_another_payment(self):
        self.launches["701"]["VALOR UNITÁRIO"] = "200"
        with patch.object(self.engine, "_record_launch_payroll_type", side_effect=ValueError):
            self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "awaiting_launch_payroll_type")
        self.state["batch_id"] = "new-session"
        self.state["pending_launch_payroll"]["selected_entries"] = [
            {**self.entry, "item_id": 704, "fields": self.launches["704"]}]
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "completed")

    def test_shared_selection_checks_each_launch_in_order(self):
        pending = self.state["pending_launch_payroll"]
        pending.update(type_assignment_mode="shared", sheet_entry_index=2)
        self.launches["704"]["VALOR UNITÁRIO"] = "50"
        pending["selected_entries"].append({**self.entry, "item_id": 704, "fields": self.launches["704"]})
        yes, _ = self.prompt_salary()
        self.assertEqual(self.reply(yes)["status"], "awaiting_launch_payroll_salary_confirmation")
        self.assertEqual(self.payments(), [("SALÁRIO", "200.00"), ("PREMIAÇÃO", "100.25")])
        self.assertFalse(any(row["IDLANCAMENTO"] == "704" for row in self.rows))
        second_yes = self.poll()["options"][0]["reply"]
        self.assertNotEqual(yes, second_yes)
        self.assertEqual(self.reply(second_yes)["status"], "completed")
        self.assertEqual([(r["TIPOPGTO"], r["VALORUNITARIO"]) for r in self.rows if r["IDLANCAMENTO"] == "704"],
                         [("PREMIAÇÃO", "50.00")])

    def test_missing_salary_blocks_the_write_and_keeps_rubric_selection(self):
        self.people.clear()
        self.assertEqual(self.reply("launch_payroll_type_salary")["status"], "awaiting_launch_payroll_type")
        self.assertEqual(self.payments(), [])


if __name__ == "__main__":
    unittest.main()

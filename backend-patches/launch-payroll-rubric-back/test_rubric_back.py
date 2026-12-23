"""Exercise ordinary sheet/rubric navigation with the existing shared worker fixtures."""
from copy import deepcopy
from datetime import datetime
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "supplies-payroll-split"))
from test_split import SplitTests


class RubricBackTests(SplitTests):
    def setUp(self):
        super().setUp()
        today = datetime.now(ZoneInfo("America/Sao_Paulo"))
        year, month = self.engine._shift_launch_payroll_month((today.year, today.month), -1)
        self.sheets[1]["MESREFERENCIA"] = f"{month:02d}/{year}"
        self.state["sharepoint"] = {"item_id": 701, "verified": True}
        self.pending = self.state["pending_launch_payroll"]

    def _find_item(self, token, target_list, idempotency_field):
        self.assertEqual((target_list, idempotency_field), ("FOLHAPGTO", "Title"))
        return next((row for row in self.rows if row["Title"] == token), None)

    def select_sheet(self, sheet):
        reply = next(row["reply"] for row in self.poll()["options"]
                     if row["reply"].endswith(f":{sheet}"))
        return self.response(value=reply)

    def test_toolbar_back_reopens_month_and_accepts_different_sheet(self):
        self.setup_sheet()
        self.assertEqual(self.select_sheet(31)["status"], "awaiting_launch_payroll_type")
        receipt = deepcopy(self.state["sharepoint"])
        self.assertEqual(self.handle_navigation_back()["status"], "awaiting_launch_payroll_sheet")
        self.engine._save = lambda state, etag: "checkpoint"
        self.assertEqual(self.state["sharepoint"], receipt)
        self.assertNotIn("IDFOLHA", self.state["pending_launch_payroll"]["selected_entries"][0])
        self.assertEqual(self.payments(), [])
        self.assertEqual(self.select_sheet(32)["status"], "awaiting_launch_payroll_type")
        self.assertEqual(self.response(label="AJUDA DE CUSTO")["status"], "completed")
        self.assertEqual([row["IDFOLHA"] for row in self.rows if row["IDLANCAMENTO"] == "701"], ["32"])

    def test_direct_type_handler_back_uses_same_navigation(self):
        self.setup_sheet()
        self.select_sheet(31)
        self.assertEqual(self.response(value="navigation_back")["status"], "awaiting_launch_payroll_sheet")
        self.assertEqual(self.select_sheet(32)["status"], "awaiting_launch_payroll_type")
        self.assertEqual(self.pending["selected_entries"][0]["IDFOLHA"], 32)
        self.assertEqual(self.payments(), [])

    def test_confirmed_group_settlement_back_preserves_receipt(self):
        self.setup_sheet()
        self.select_sheet(31)
        self.state["flow"] = "payment_settlement"
        self.state["settlement_payroll_batch"] = self.state["batch_id"]
        self.state["sharepoint"]["line_items"] = [{"item_id": 17, "verified": True}]
        self.state["provision_description"] = {"journal": {"intent": {"payment": "confirmed"}}}
        self.pending.update(settlement_links_checked=True, settlement_tax_checked=True)
        self.entry["provision_id"] = 17
        receipt = deepcopy(self.state["sharepoint"])
        journal = deepcopy(self.state["provision_description"])
        self.assertEqual(self.handle_navigation_back()["status"], "awaiting_launch_payroll_sheet")
        self.assertEqual(self.state["sharepoint"], receipt)
        self.assertEqual(self.state["provision_description"], journal)
        self.assertNotIn("IDFOLHA", self.state["pending_launch_payroll"]["selected_entries"][0])

    def test_back_in_partial_batch_preserves_confirmed_line(self):
        self.setup_sheet()
        self.select_sheet(31)
        self.entry["FOLHAPGTO_ID"] = "999"
        other = {"item_id": 704, "supplier": "PESSOA A", "fields": self.launches["704"], "IDFOLHA": 31}
        self.pending["selected_entries"].append(other)
        self.pending.update(type_index=1, sheet_entry_index=2, sheet_assignment_mode="individual")
        self.assertEqual(self.navigate_back()["status"], "awaiting_launch_payroll_sheet")
        self.assertEqual(self.entry["IDFOLHA"], 31)
        self.assertEqual(self.entry["FOLHAPGTO_ID"], "999")
        self.assertNotIn("IDFOLHA", other)
        self.select_sheet(32)
        self.assertEqual(other["IDFOLHA"], 32)

    def test_shared_month_back_reopens_month_for_all_unposted_entries(self):
        self.setup_sheet()
        other = {**deepcopy(self.entry), "item_id": 704, "fields": self.launches["704"]}
        self.pending["selected_entries"].append(other)
        self.pending["sheet_assignment_mode"] = "shared"
        self.engine._prompt_launch_payroll_sheet_for_current_supplier(self.state, "etag")
        self.assertEqual(self.response(value="choice:launch_payroll_shared_month:0")["status"],
                         "awaiting_launch_payroll_type_mode")
        self.assertEqual(self.navigate_back()["status"], "awaiting_launch_payroll_shared_month")
        self.assertFalse(any(entry.get("IDFOLHA") for entry in self.pending["selected_entries"]))
        self.assertEqual(self.response(value="choice:launch_payroll_shared_month:-1")["status"],
                         "awaiting_launch_payroll_type_mode")
        self.assertEqual([entry["IDFOLHA"] for entry in self.pending["selected_entries"]], [32, 32])

    def test_unconfirmed_existing_payment_cannot_be_reassigned(self):
        self.setup_sheet()
        self.select_sheet(31)
        self.rows.append({"ID": "999", "Title": "WA-launch-payroll-synthetic-a-701",
                          "IDLANCAMENTO": "701", "IDFOLHA": "31", "TIPOPGTO": "AJUDA DE CUSTO"})
        self.assertEqual(self.navigate_back()["status"], "awaiting_launch_payroll_type")
        self.assertEqual(self.entry["IDFOLHA"], 31)
        self.assertEqual(self.rows[-1]["IDFOLHA"], "31")

    def test_failed_lookup_keeps_sheet_and_can_retry_back(self):
        self.setup_sheet()
        self.select_sheet(31)
        lookup = self._find_item
        def unavailable(*args):
            raise TimeoutError("synthetic outage")
        self._find_item = unavailable
        self.assertEqual(self.navigate_back()["status"], "awaiting_launch_payroll_type")
        self.assertEqual(self.entry["IDFOLHA"], 31)
        self._find_item = lookup
        self.assertEqual(self.navigate_back()["status"], "awaiting_launch_payroll_sheet")


for name in dir(SplitTests):
    if name.startswith("test_") and name not in RubricBackTests.__dict__:
        setattr(RubricBackTests, name, None)

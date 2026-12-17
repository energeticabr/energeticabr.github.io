"""Exercise the paid launch offer against the private workflow and chat polls."""
import unittest
from unittest.mock import patch

import test_measurement_link
from workflow import LAUNCH_PAYROLL_SHEET_STAGE


class MeasurementOfferTests(test_measurement_link.MeasurementLinkTests):
    def offer(self):
        self.entry["fields"]["DATA PGTO EFETUADO"] = self.launch["DATA PGTO EFETUADO"]
        self.state["stage"] = "notifying"
        with patch("payroll_pending.supplier_payroll_role", return_value=""):
            return self.engine._maybe_prompt_launch_payroll(self.state, None, [{
                **self.entry, "supplier_source_values": {"EMPREITEIRO": "SIM"},
            }])

    def assert_offer(self):
        self.assertEqual(self.offer()["status"], "awaiting_launch_measurement_link")
        self.assertEqual(self.state["stage"], LAUNCH_PAYROLL_SHEET_STAGE)
        self.assertIn("DESEJA VINCULAR ESTE PAGAMENTO A UMA MEDIÇÃO?", self.poll()["question"])
        replies = {item["reply"] for item in self.poll()["options"]}
        self.assertTrue({"launch_measurement_yes:701", "launch_measurement_no:701"} <= replies)
        self.assertNotIn("launch_payroll_role_notice", self.state)

    def test_paid_supplier_without_role_selects_the_measurement_directly(self):
        self.assert_offer()
        self.reply("launch_measurement_yes:701")
        self.assertIn("A QUAL MEDIÇÃO", self.poll()["question"])
        self.assertEqual([item["id"] for item in self.state["options"]], [98])
        self.assertIn("Contrato 237", self.state["options"][0]["title"])
        self.reply("choice:launch_measurement_direct_701:98")
        self.assertEqual(self.writes, [])
        result = self.reply("launch_measurement_confirm:701:237:98")
        self.assertEqual(result["status"], "completed")
        self.assertEqual(self.writes, [{"CONTRATO": "237", "MEDICAOPARCIAL": "98"}])
        self.assertIsNone(self.launch["IDFOLHA"])

    def test_no_completes_with_no_write(self):
        self.assert_offer()
        result = self.reply("launch_measurement_no:701")
        self.assertEqual(result["status"], "completed")
        self.assertEqual(self.writes, [])
        self.assertNotIn("measurement_link", self.state["pending_launch_payroll"])

    def test_back_preserves_the_direct_picker(self):
        self.assert_offer()
        self.reply("", text="Sim")
        self.reply("choice:launch_measurement_direct_701:98")
        self.reply("navigation_back")
        self.assertIn("A QUAL MEDIÇÃO", self.poll()["question"])
        self.reply("navigation_back")
        self.assertIn("DESEJA VINCULAR", self.poll()["question"])
        self.assertEqual(self.reply("navigation_back")["status"], "completed")
        self.assertEqual(self.writes, [])

    def test_each_measurement_keeps_its_own_contract(self):
        get_options = self.get_options

        def options(step, context):
            rows = get_options(step, context)
            if step["source"]["list"] == "EMPREITEIRO":
                return rows + [{"id": 240, "source_values": self.contract}]
            contract = next(item["equals"] for item in step["source"]["filters"]
                            if item["field"] == "NUMEROCONTRATO")
            if contract == "240":
                return [{"id": 101, "source_values": {**self.measurement, "NUMEROCONTRATO": contract}}]
            return rows

        with patch.object(self.engine.sharepoint, "get_options", side_effect=options):
            self.assert_offer()
            self.reply("launch_measurement_yes:701")
            self.assertEqual([(item["id"], item["contract_id"]) for item in self.state["options"]],
                             [(98, 237), (101, 240)])
            self.reply("choice:launch_measurement_direct_701:101")
            self.assertIn("CONTRATO 240, MEDIÇÃO 101", self.poll()["question"])
            self.assertEqual(self.writes, [])

    def test_no_compatible_measurement_retains_the_payroll_notice(self):
        self.measurement["STATUS"] = "INATIVO"
        self.assertEqual(self.offer()["status"], "completed")
        self.assertIn("não tem cargo", self.state["launch_payroll_role_notice"])
        self.assertEqual(self.writes, [])

    def test_catalog_error_reports_failure_without_claiming_no_measurement(self):
        with patch.object(self.engine.sharepoint, "get_options", side_effect=TimeoutError):
            self.assertEqual(self.offer()["status"], "completed")
        self.assertIn("Não foi possível consultar as medições", self.state["launch_payroll_role_notice"])
        self.assertEqual(self.writes, [])

    def test_changed_catalog_cannot_write_a_stale_measurement(self):
        self.assert_offer()
        self.reply("launch_measurement_yes:701")
        self.reply("choice:launch_measurement_direct_701:98")
        self.measurement["STATUS"] = "INATIVO"
        self.reply("launch_measurement_confirm:701:237:98")
        self.assertEqual(self.writes, [])
        self.assertIn("NÃO HÁ MEDIÇÕES ATIVAS", self.poll()["question"])


if __name__ == "__main__":
    unittest.main()

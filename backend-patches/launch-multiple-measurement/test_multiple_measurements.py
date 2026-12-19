"""Regression coverage for measurement routing at the end of a launch batch."""
from copy import deepcopy
from unittest.mock import patch

import test_measurement_link


class MultipleMeasurementTests(test_measurement_link.MeasurementLinkTests):
    def setUp(self):
        super().setUp()
        self.second_launch = {**self.launch, "ID": "702"}

    def _get(self, name, item_id, fields):
        if item_id == "702":
            self.assertEqual(name, "LANCAMENTOS")
            return dict(self.second_launch)
        return super()._get(name, item_id, fields)

    def update_item_with_etag(self, item_id, updates, etag, name):
        if item_id == 702:
            self.assertEqual((etag, name), ("version", "LANCAMENTOS"))
            self.second_launch.update(updates)
            self.writes.append(dict(updates))
        else:
            super().update_item_with_etag(item_id, updates, etag, name)

    def begin(self, *, mixed=False, legacy=False):
        entry = deepcopy(self.entry)
        entry["fields"]["DATA PGTO EFETUADO"] = self.launch["DATA PGTO EFETUADO"]
        entry["supplier_source_values"] = {"EMPREITEIRO": "SIM"}
        second = deepcopy(entry)
        second["item_id"] = 702
        if mixed:
            second["fields"]["FORNECEDOR"] = "EMPREITEIRO COM CARGO"
        self.state["stage"] = "notifying"
        with patch("payroll_pending.supplier_payroll_role", side_effect=self.role):
            if legacy:
                with patch.object(self.engine, "_start_launch_multiple_measurements", return_value=None):
                    return self.engine._maybe_prompt_launch_payroll(self.state, None, [entry, second])
            return self.engine._maybe_prompt_launch_payroll(self.state, None, [entry, second])

    @staticmethod
    def role(gallery, supplier):
        return "PEDREIRO" if supplier == "EMPREITEIRO COM CARGO" else ""

    def assert_offer_for(self, launch_id):
        self.assertIn("DESEJA VINCULAR ESTE PAGAMENTO A UMA MEDIÇÃO?", self.poll()["question"])
        replies = {option["reply"] for option in self.poll()["options"]}
        self.assertIn(f"launch_measurement_yes:{launch_id}", replies)
        self.assertIn(f"launch_measurement_no:{launch_id}", replies)

    def confirm_measurement(self, launch_id):
        self.reply(f"launch_measurement_yes:{launch_id}")
        self.assertEqual([option["id"] for option in self.state["options"]], [98])
        self.reply(f"choice:launch_measurement_direct_{launch_id}:98")
        return self.reply(f"launch_measurement_confirm:{launch_id}:237:98")

    def test_two_measurement_payments_are_offered_and_written_individually(self):
        self.assertEqual(self.begin()["status"], "awaiting_launch_measurement_link")
        self.assert_offer_for(701)
        self.confirm_measurement(701)
        self.assert_offer_for(702)
        self.assertEqual(self.confirm_measurement(702)["status"], "completed")
        self.assertEqual(len(self.writes), 2)
        for launch in (self.launch, self.second_launch):
            self.assertEqual((launch["CONTRATO"], launch["MEDICAOPARCIAL"], launch["IDFOLHA"]),
                             ("237", "98", None))

    def test_decline_advances_to_next_payment(self):
        self.begin()
        self.reply("launch_measurement_no:701")
        self.assert_offer_for(702)
        self.confirm_measurement(702)
        self.assertIsNone(self.launch["MEDICAOPARCIAL"])
        self.assertEqual(self.second_launch["MEDICAOPARCIAL"], "98")

    def test_mixed_batch_keeps_only_payroll_supplier_in_checklist(self):
        self.begin(mixed=True)
        self.assert_offer_for(701)
        with patch("payroll_pending.supplier_payroll_role", side_effect=self.role):
            self.assertEqual(self.confirm_measurement(701)["status"], "awaiting_launch_payroll_selection")
        self.assertIn("INCLUIR NA FOLHA", self.poll()["question"])
        self.assertEqual([option["id"] for option in self.state["options"]], [702])
        self.assertEqual(self.state["pending_launch_payroll"]["eligible_ids"], ["702"])

    def test_existing_checklist_can_resume_into_measurement_offers(self):
        self.assertEqual(self.begin(legacy=True)["status"], "awaiting_launch_payroll_selection")
        with patch("payroll_pending.supplier_payroll_role", side_effect=self.role):
            result = self.engine._handle_launch_payroll_entries_reply({
                "message_id": "old-checklist", "reply_id": "launch_payroll_selected:701,702",
            }, self.state, None)
        self.assertEqual(result["status"], "awaiting_launch_measurement_link")
        self.assert_offer_for(701)
        self.reply("launch_measurement_no:701")
        self.assert_offer_for(702)
        self.assertEqual(self.reply("launch_measurement_no:702")["status"], "completed")
        self.assertEqual(self.writes, [])

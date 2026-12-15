"""Exercise launch discount choices against the real worker and bridge."""
from copy import deepcopy
from decimal import Decimal
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "signed-global-discount/tests"))
import test_launch_signed_discount as signed
from launch_line_controls import can_act
from channel_bridge import ChannelMessenger


class SelectedLaunchDiscountTests(unittest.TestCase):
    def setUp(self):
        self.h = signed.LaunchSignedDiscountTests()
        self.h.setUp()
        self.engine, self.state = self.h.engine, self.h.state
        first, second = self.state["launch_lines"]
        third = self.h.line("4", "125", "30")
        self.state["launch_lines"] = [first, second, third]
        self.engine._apply_multi_launch_freight_distribution(self.state)
        self.engine._apply_launch_lines_derived_fields(self.state)
        self.original = deepcopy(self.state["launch_lines"])
        self.messenger = ChannelMessenger()

    def options(self):
        return [option for message in self.messenger.drain() if message["type"] == "poll"
                for option in message["options"] if option["reply"].startswith("launch_discount:")]

    def begin(self, amount):
        self.engine.messenger = self.messenger
        self.assertEqual(self.send(text=amount)["status"], "awaiting_launch_discount_distribution")
        options = self.options()
        self.assertEqual([item["label"].casefold() for item in options], [
            "distribuir o desconto igualmente", "distribuir o desconto apenas em algumas linhas",
        ])
        self.assertEqual(self.state["launch_lines"], self.original)
        self.assertFalse(can_act(self.state))
        return [item["reply"] for item in options]

    def send(self, *, reply_id=None, text=None):
        return self.engine._handle_number_reply({"reply_id": reply_id, "text": text}, self.state,
                                                self.h.fixture.etag(), self.h.steps[self.h.step_index])

    def lines(self, amount):
        _, scoped = self.begin(amount)
        self.send(reply_id=scoped)
        options = self.options()
        self.assertEqual(len(options), len(self.state["launch_lines"]) + 1)
        self.assertIn("LINHA 1", options[0]["label"])
        return options

    def apply(self, command):
        # The real summary builder sees the calculated rows through the fixture;
        # its synthetic PNG should stay out of the bridge's file pipeline.
        self.engine.messenger = self.h.fixture.messenger
        self.assertEqual(self.send(reply_id=command)["status"], "awaiting_confirmation")
        self.assertNotIn("pending_launch_discount_distribution", self.state)

    def allocations(self):
        return [signed.number(row.get("discount_adjustment", {}).get("allocated_discount", "0"))
                for row in self.state["launch_lines"]]

    def prices_and_notes(self, rows):
        return [{key: [row[key].get(field) for field in ("VALOR UNITÁRIO", "DESCRIÇÃO", "FRETE")]
                 for key in ("fields", "display_values")} for row in rows]

    def test_one_line_pays_entire_discount_and_commit_keeps_other_prices(self):
        options = self.lines("60")
        self.apply(f"{options[-1]['reply']}:1")
        self.assertEqual(self.allocations(), [0, 60, 0])
        self.assertEqual(self.prices_and_notes(self.state["launch_lines"][::2]),
                         self.prices_and_notes(self.original[::2]))
        self.assertEqual(self.h.commit()["status"], "synthetic_persisted")
        rows = self.state["sharepoint"]["line_items"]
        self.assertEqual([row["fields"]["VALOR UNITÁRIO"] for row in rows], ["100", "180", "125"])
        self.assertEqual([row["fields"]["FRETE"] for row in rows], ["0", "0", "30"])

    def test_two_lines_weight_by_product_subtotal_with_no_freight_weight(self):
        options = self.lines("7,01")
        self.apply(f"{options[-1]['reply']}:0,2")
        self.assertEqual(self.allocations(), [Decimal("2.00"), 0, Decimal("5.01")])
        self.assertEqual(self.h.total(), Decimal("1322.99"))
        self.assertEqual(self.prices_and_notes(self.state["launch_lines"][1:2]),
                         self.prices_and_notes(self.original[1:2]))
        before = deepcopy(self.state["launch_lines"])
        self.engine._apply_multi_launch_global_discount(self.state)
        self.assertEqual(self.state["launch_lines"], before)

    def test_legacy_choice_uses_original_gross_weights_and_metadata(self):
        expected = deepcopy(self.state)
        expected = self.engine._launch_discount_proposed(expected, self.h.steps[self.h.step_index], Decimal("12"))
        self.engine._apply_multi_launch_global_discount(expected)
        all_lines, _ = self.begin("12")
        self.apply(all_lines)
        self.assertTrue(all(value > 0 for value in self.allocations()))
        self.assertEqual(self.prices_and_notes(self.state["launch_lines"]),
                         self.prices_and_notes(expected["launch_lines"]))
        self.assertNotIn("selected_indices", self.state["multi_launch_discount"])

    def test_whole_cent_discount_is_distributed_even_with_tiny_shares(self):
        options = self.lines("0,01")
        self.apply(f"{options[-1]['reply']}:0,1,2")
        self.assertEqual(sorted(self.allocations()), [0, 0, Decimal("0.01")])
        self.assertEqual(self.h.total(), Decimal("1329.99"))

    def test_fractional_quantity_closes_at_the_half_cent_after_numeric_transport(self):
        self.state["launch_lines"][0] = self.h.line("1,5", "0,67")
        self.engine._apply_launch_lines_derived_fields(self.state)
        self.original = deepcopy(self.state["launch_lines"])
        self.h.catalog.numeric = True
        options = self.lines("0,01")
        self.apply(f"{options[-1]['reply']}:0")
        self.assertEqual(self.allocations(), [Decimal("0.01"), 0, 0])
        self.assertEqual(self.h.total(), Decimal("1131.00"))
        self.assertEqual(self.h.commit()["status"], "synthetic_persisted")
        rows = [row["fields"] for (target, _), row in self.h.catalog.rows.items() if target == "LANCAMENTOS"]
        self.assertEqual(self.h.total(rows), Decimal("1131.00"))
        self.assertEqual([row["VALOR UNITÁRIO"] for row in rows[1:]], [200.0, 125.0])

    def test_invalid_empty_obsolete_and_insufficient_selections_do_not_apply(self):
        options = self.lines("201")
        apply = options[-1]["reply"]
        for reply in (apply, apply + ":99", "launch_discount:ffffffffffffffff:apply:0", apply + ":0"):
            self.send(reply_id=reply)
            self.assertEqual(self.state["launch_lines"], self.original)
            self.assertEqual(self.h.catalog.creates, [])
        self.assertIn("excede", self.messenger.messages[-1]["question"].casefold())
        self.assertIn(":line:0:1", self.options()[-4]["reply"])
        self.apply(apply + ":0,1")
        self.assertEqual(sum(self.allocations()), Decimal("201"))

    def test_back_resume_and_fallback_toggle_preserve_pending_choice(self):
        options = self.lines("5")
        self.send(reply_id=options[1]["reply"])
        self.engine._resume_draft_prompt(self.state, self.h.fixture.etag())
        self.assertIn(":line:1:1", self.options()[-3]["reply"])
        self.engine._navigate_back(self.state, self.h.fixture.etag())
        self.assertTrue(self.options()[0]["reply"].endswith(":all"))
        self.engine._navigate_back(self.state, self.h.fixture.etag())
        self.assertNotIn("pending_launch_discount_distribution", self.state)
        self.assertEqual(self.state["step_index"], self.h.step_index)

    def test_deletion_never_moves_the_discount_to_an_unselected_row(self):
        options = self.lines("20")
        self.apply(f"{options[-1]['reply']}:1")
        self.engine._remove_multi_launch_discount_adjustments(self.state)
        self.engine._remove_launch_discount_line(self.state, 0)
        self.engine._apply_multi_launch_global_discount(self.state)
        self.assertEqual(self.allocations(), [20, 0])
        self.engine._remove_multi_launch_discount_adjustments(self.state)
        self.engine._remove_launch_discount_line(self.state, 0)
        with self.assertRaisesRegex(ValueError, "Selecione"):
            self.engine._apply_multi_launch_global_discount(self.state)
        self.assertEqual(self.allocations(), [0])


if __name__ == "__main__":
    unittest.main()

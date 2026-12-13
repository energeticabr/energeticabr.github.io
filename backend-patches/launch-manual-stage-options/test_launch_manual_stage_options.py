"""Check manual launch stage choices with synthetic SharePoint data."""

from copy import deepcopy
import unittest

import test_workflow as fixtures
from channel_bridge import ChannelMessenger


FIELD = "etapa_lancamento"
DEPRECIATION = {
    "id": 148,
    "title": "148 - DEPRECIAÇÃO E AMORTIZAÇÃO",
    "value": "DEPRECIAÇÃO E AMORTIZAÇÃO",
}
STRUCTURE = {
    "id": 48,
    "title": "48 - ALVENARIA E ESTRUTURAS",
    "value": "ALVENARIA E ESTRUTURAS",
}


class LaunchManualStageOptionsTests(unittest.TestCase):
    def setUp(self):
        self.h = fixtures.WorkflowTests()
        self.h.setUp()
        self.addCleanup(self.h.doCleanups)
        self.event_index = 0
        self.messenger = ChannelMessenger()
        self.h.sharepoint.options_by_key["fornecedor_lancamento"][0]["source_values"] = {
            "Id": 170, "CADASTRO": "FORNECEDOR TESTE", "FILIAL": "001 - OURO PRETO",
        }

    def reply(self, text="", reply_id=None):
        self.event_index += 1
        return self.h.engine.handle(fixtures.event(
            f"launch-manual-stage-{self.event_index}", "text", text=text,
            reply_id=reply_id, phone_number_id="portal-admin",
        ))

    def start(self, *, multiple=False, catalog=None):
        if catalog is None:
            catalog = [DEPRECIATION, STRUCTURE]
        self.h.sharepoint.options_by_key[FIELD] = deepcopy(catalog)
        for label in ("OPA", "SUPRIMENTOS", "EFETUAR LANÇAMENTO", "EFETUAR LANÇAMENTO"):
            self.reply(text=label)
        self.reply(reply_id="choice:pedido_lancamento:1")
        self.reply(reply_id=f"choice:tipo_lancamento:{2 if multiple else 1}")
        self.reply(reply_id="launch_paid_today")
        self.reply(reply_id="choice:fornecedor_lancamento:170")
        if not multiple:
            confirm = next(action["id"] for action in self.h.messenger.sent[-1]["actions"]
                           if action["id"].startswith("single_order_supplier_yes:"))
            self.reply(reply_id=confirm)
        self.h.engine.messenger = self.messenger
        self.assertEqual(self.reply(reply_id="choice:filial_lancamento:180")["field"], FIELD)

    def choices(self):
        poll = next(message for message in reversed(self.messenger.messages)
                    if message["type"] == "poll")
        return [option["reply"] for option in poll["options"]
                if option["reply"].startswith(f"choice:{FIELD}:")]

    def state_key(self):
        return next(key for key, (state, _) in self.h.state.values.items()
                    if state.get("flow") == "launch")

    def inject_old_choices(self):
        state, etag = self.h.state.load(self.state_key())
        state["options"].insert(0, deepcopy(DEPRECIATION))
        state["option_pagination"]["options"].insert(0, deepcopy(DEPRECIATION))
        self.h.state.save(self.state_key(), state, etag)
        return state

    def test_single_launch_filters_initial_list_and_search_without_changing_catalog(self):
        self.start()
        allowed_reply = f"choice:{FIELD}:48"
        self.assertEqual(self.choices(), [allowed_reply])
        self.assertEqual(self.reply("depreciacao", "filter_query")["status"], "invalid_option")
        self.assertEqual(self.choices(), [allowed_reply])
        self.assertEqual(self.reply("ALVENARIA", "filter_query")["status"], "filtered_options")
        self.assertEqual(self.reply(reply_id=allowed_reply)["field"], "conta_lancamento")
        self.assertEqual(self.h.sharepoint.options_by_key[FIELD], [DEPRECIATION, STRUCTURE])

    def test_multiple_launch_filters_accentless_variant_from_branch_fallback(self):
        old_variant = {**DEPRECIATION, "value": "  depreciacao  e amortizacao  "}
        self.h.sharepoint.options_by_key["etapa_lancamento_fallback"] = [
            old_variant, deepcopy(STRUCTURE),
        ]
        self.start(multiple=True, catalog=[])
        self.assertEqual(self.choices(), [f"choice:{FIELD}:48"])

    def test_saved_page_and_old_button_cannot_restore_the_automatic_stage(self):
        self.start()
        state = self.inject_old_choices()
        state["option_pagination"].update(offset=1, previous_offsets=[0])
        self.h.engine._emit_option_page(state)
        self.assertEqual(self.choices(), [f"choice:{FIELD}:48"])
        self.assertEqual(state["option_pagination"]["offset"], 0)
        self.assertNotIn("previous_offsets", state["option_pagination"])
        self.assertEqual(self.reply(reply_id=f"choice:{FIELD}:148")["status"], "invalid_option")
        persisted, _ = self.h.state.load(self.state_key())
        self.assertNotIn("ETAPA", persisted["fields"])
        self.assertEqual(self.choices(), [f"choice:{FIELD}:48"])

    def test_other_workflow_can_still_read_the_same_stage(self):
        self.start()
        state, _ = self.h.state.load(self.state_key())
        state["flow"] = "payment_settlement"
        self.h.sharepoint.options_by_key["etapa_baixa"] = deepcopy([DEPRECIATION, STRUCTURE])
        step = {"key": "etapa_baixa", "source": {"type": "sharepoint_list"}}
        choices = self.h.engine._selection_options(state, step)
        self.assertEqual({option["id"] for option in choices}, {148, 48})


if __name__ == "__main__":
    unittest.main()

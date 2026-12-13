"""Exercise the launch wizard against synthetic SharePoint records."""

import copy
import unittest

import test_workflow as fixtures


BRANCH = "filial_lancamento"
EDIT = "filial_padrao_fornecedor_lancamento"
EDIT_ACTION = "EDITAR_FILIAL_PADRAO_FORNECEDOR"
BRANCHES = [
    {"id": 9, "title": "999 - DEMANDAS PESSOAIS", "value": "999 - DEMANDAS PESSOAIS"},
    {"id": 5, "title": "004 - EDIFÍCIO XAVANTE", "value": "004 - EDIFÍCIO XAVANTE"},
    {"id": 4, "title": "003 - CONGONHAS", "value": "003 - CONGONHAS"},
    {"id": 3, "title": "002 - OURO PRETO", "value": "002 - OURO PRETO"},
    {"id": 2, "title": "001 - OURO PRETO", "value": "001 - OURO PRETO"},
    {"id": 1, "title": "000 - ESCRITÓRIO CENTRAL", "value": "000 - ESCRITÓRIO CENTRAL"},
]


class LaunchBranchesTests(unittest.TestCase):
    def setUp(self):
        self.h = fixtures.WorkflowTests()
        self.h.setUp()
        self.addCleanup(self.h.doCleanups)
        for key in (BRANCH, EDIT):
            self.h.sharepoint.options_by_key[key] = copy.deepcopy(BRANCHES)

    def start(self, default, *, multiple=False):
        self.h.sharepoint.options_by_key["fornecedor_lancamento"][0]["source_values"] = {
            "Id": 170, "CADASTRO": "FORNECEDOR TESTE", "FILIAL": default,
        }
        self.h.reply("OPA")
        self.h.open_supply_launch_action()
        self.h.reply(reply_id="choice:pedido_lancamento:1")
        mode = 2 if multiple else 1
        self.h.reply(reply_id=f"choice:tipo_lancamento:{mode}")
        self.h.reply(reply_id="launch_paid_today")
        result = self.h.reply(reply_id="choice:fornecedor_lancamento:170")
        if not multiple:
            confirm = next(action["id"] for action in self.h.messenger.sent[-1]["actions"]
                           if action["id"].startswith("single_order_supplier_yes:"))
            result = self.h.reply(reply_id=confirm)
        self.assertEqual(result["field"], BRANCH)

    def visible(self):
        return self.h.messenger.sent[-1]["options"]

    def state_key(self):
        return next(key for key, (state, _) in self.h.state.values.items()
                    if state.get("flow") == "launch")

    def state(self):
        return self.h.state.load(self.state_key())[0]

    def restore_old_options(self):
        key = self.state_key()
        state, etag = self.h.state.load(key)
        state["options"][:0] = copy.deepcopy(BRANCHES[:1] + BRANCHES[2:3])
        state["option_pagination"]["options"] = copy.deepcopy(state["options"])
        self.h.state.save(key, state, etag)
        return state

    def assert_visible_branches(self, ids):
        self.assertEqual(
            [option["id"] for option in self.visible() if option["id"] in {1, 2, 3, 4, 5, 9}],
            ids,
        )

    def test_single_launch_keeps_starred_default_and_edits_with_original_ids(self):
        self.start(BRANCHES[1]["value"])
        self.assert_visible_branches([5, 3, 2, 1])
        self.assertTrue(self.visible()[0]["title"].startswith("⭐ 004"))
        self.assertIn(EDIT_ACTION, [option["id"] for option in self.visible()])
        result = self.h.reply(reply_id=f"choice:{BRANCH}:3")
        self.assertEqual(result["field"], "etapa_lancamento")
        self.assertEqual(self.state()["fields"]["FILIAL"], BRANCHES[3]["value"])

    def test_multiple_launch_hides_retired_supplier_default_and_search_matches(self):
        self.start(BRANCHES[0]["value"], multiple=True)
        self.assert_visible_branches([5, 3, 2, 1])
        self.assertFalse(any(option.get("recommended") for option in self.visible()))
        for query in ("CONGONHAS", "PESSOAIS"):
            self.assertEqual(self.h.reply(query)["status"], "invalid_option")
            self.assert_visible_branches([5, 3, 2, 1])
        self.assertEqual(self.h.reply("OURO PRETO")["status"], "filtered_options")
        self.assert_visible_branches([3, 2])

    def test_previous_pages_and_stale_button_ids_cannot_restore_retired_choices(self):
        self.start(BRANCHES[1]["value"])
        state = self.restore_old_options()
        self.h.engine._emit_option_page(state)
        self.assert_visible_branches([5, 3, 2, 1])
        for choice in (4, 9):
            self.restore_old_options()
            self.assertEqual(self.h.reply(reply_id=f"choice:{BRANCH}:{choice}")["status"],
                             "invalid_option")
            self.assertNotIn("FILIAL", self.state()["fields"])
            self.assert_visible_branches([5, 3, 2, 1])

    def test_supplier_default_editor_filters_stale_buttons_and_saves_allowed_branch(self):
        current = BRANCHES[2]["value"]
        self.h.sharepoint.items[170] = {
            "fields": {"CADASTRO": "FORNECEDOR TESTE", "FILIAL": current},
            "attachments": {}, "target_list": "FORNECEDORES",
        }
        self.start(current)
        self.assertEqual(self.h.reply(reply_id=EDIT_ACTION)["field"], EDIT)
        self.assert_visible_branches([5, 3, 2, 1])
        self.restore_old_options()
        self.assertEqual(self.h.reply(reply_id=f"choice:{EDIT}:4")["status"],
                         "invalid_launch_supplier_default_branch")
        self.assertEqual(self.h.sharepoint.update_calls, [])
        self.assertEqual(self.h.reply(reply_id=f"choice:{EDIT}:3")["field"], BRANCH)
        self.assertEqual(self.h.sharepoint.items[170]["fields"]["FILIAL"], BRANCHES[3]["value"])
        self.assertTrue(self.visible()[0]["title"].startswith("⭐ 002"))


if __name__ == "__main__":
    unittest.main()

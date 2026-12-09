"""Exercise inline function registration in the shared workflow engine."""
import copy
import os
from pathlib import Path
import sys

runtime = Path(os.environ["ASSET_FUNCTION_RUNTIME"]).resolve()
sys.path[:0] = [str(runtime / "tests"), str(runtime)]
import test_workflow as fixtures

STEP = "funcao_produto_imobilizado"
CREATE = "financial_catalog_create"
CATALOG = "FUNCAOIMOBILIZADO"
NEW_NAME = "FUNÇÃO NOVA FICTÍCIA"


def open_function_question():
    fixture = fixtures.WorkflowTests()
    fixture.setUp()
    fixture.config["limits"]["inactivity_expiration_enabled"] = False
    fixture.config["limits"]["attachment_restart_on_inactivity_enabled"] = False
    fixture.sharepoint.options_by_key.update({
        "grupo_produto_imobilizado": [{"id": 4, "title": "GRUPO TESTE", "value": "GRUPO TESTE"}],
        STEP: [{"id": i, "title": f"FUNÇÃO FICTÍCIA {i:02}", "value": f"FUNÇÃO FICTÍCIA {i:02}"}
               for i in range(1, 25)],
    })
    for selection in ("OPA", "SUPRIMENTOS", "IMOBILIZADOS", "CADASTRAR PRODUTO IMOBILIZADO"):
        fixture.reply(selection)
    fixture.reply(reply_id="choice:grupo_produto_imobilizado:4")
    assert fixture.reply("PRODUTO TESTE")["field"] == STEP
    return fixture


def state_of(fixture):
    return next(iter(fixture.state.values.values()))[0]


def assert_create_first(fixture):
    poll = next(message for message in reversed(fixture.engine.messenger.sent)
                if message.get("field") == STEP)
    choices = [option for option in poll["options"]
               if not (option.get("navigation_back") or option.get("navigation_main_menu"))]
    assert (choices[0]["id"], choices[0]["title"]) == (CREATE, "➕ CADASTRAR FUNÇÃO DO IMOBILIZADO")
    assert sum(choice["id"] == CREATE for choice in choices) == 1


def test_first_button_survives_pagination_filters_and_existing_selection():
    fixture = open_function_question()
    try:
        assert_create_first(fixture)
        fixture.reply(reply_id="option_next")
        assert_create_first(fixture)
        for query in ("FICTÍCIA 03", "SEM CORRESPONDÊNCIA"):
            fixture.reply(query)
            assert_create_first(fixture)
        fixture.reply(reply_id="filter_clear")
        assert_create_first(fixture)
        assert fixture.reply(reply_id=f"choice:{STEP}:1")["status"] == "awaiting_confirmation"
        assert state_of(fixture)["fields"]["FUNCAO"] == "FUNÇÃO FICTÍCIA 01"
        assert not fixture.sharepoint.items
    finally:
        fixture.doCleanups()


def test_active_draft_with_an_old_poll_gets_the_button_when_resent():
    fixture = open_function_question()
    try:
        state, etag = next(iter(fixture.state.values.values()))
        state["options"] = [option for option in state["options"] if option["id"] != CREATE]
        step = state["option_pagination"]["step"]
        step.pop("terminal_options_first", None)
        step["terminal_options"] = [option for option in step["terminal_options"] if option["id"] != CREATE]
        fixture.engine._resend_current_prompt(state, etag)
        assert_create_first(fixture)
        assert fixture.reply(reply_id=CREATE)["field"] == "funcao_imobilizado_cadastro"
    finally:
        fixture.doCleanups()


def review_actions(fixture):
    return next(message["actions"] for message in reversed(fixture.engine.messenger.sent)
                if message["type"] == "actions")



def test_confirmed_function_is_selected_in_preserved_product_review():
    fixture = open_function_question()
    try:
        parent = state_of(fixture)
        attachment = fixture.media.stage(fixtures.event("parent-photo", "attachment",
            original_filename="foto.jpg", content=b"synthetic"), parent["batch_id"], parent["key"])
        parent.update(attachments=[attachment], idempotency_token="product-draft-token")
        assert fixture.reply(reply_id=CREATE)["field"] == "funcao_imobilizado_cadastro"
        fixture.reply(reply_id="option_next")
        fixture.reply(reply_id=f"choice:{STEP}:1")
        fixture.reply(text="CADASTRAR ITEM", reply_id="register_fixed_asset_item")
        fixture.reply(text="SIM", reply_id="confirm_yes")
        assert not state_of(fixture)["fields"]
        assert fixture.reply(NEW_NAME)["status"] == "awaiting_confirmation"
        assert fixture.reply("SIM")["status"] == "invalid_confirmation"
        assert not fixture.sharepoint.items

        actions = {action["title"]: action for action in review_actions(fixture)}
        confirm = actions["CADASTRAR FUNÇÃO"]
        confirmation = fixtures.event("confirm-function", "text", reply_id=confirm["id"])
        result = fixture.engine.handle(confirmation)
        assert result["status"] == "awaiting_confirmation"
        assert result["financial_catalog_registered"] is True
        parent = state_of(fixture)
        assert parent["flow"] == "fixed_asset_product_registration"
        assert parent["fields"] == {"GRUPOIMOBILIZADO": "GRUPO TESTE", "IMOBILIZADO": "PRODUTO TESTE",
                                    "FUNCAO": NEW_NAME}
        assert parent["attachments"] == [attachment]
        assert attachment["object_name"] in fixture.media.content
        assert parent["idempotency_token"] == "product-draft-token"
        fixture.engine.handle(confirmation)
        for title in ("CADASTRAR FUNÇÃO", "EDITAR", "❌ CANCELAR"):
            stale_reply = fixture.reply(reply_id=actions[title]["id"], text=title)
            assert stale_reply["status"] == "invalid_confirmation"
        assert state_of(fixture)["stage"] == "awaiting_confirmation"
        created = list(fixture.sharepoint.items.values())
        assert len(created) == 1
        assert created[0]["target_list"] == CATALOG
        assert created[0]["fields"]["FUNCAO"] == NEW_NAME
    finally:
        fixture.doCleanups()


def test_back_cancels_function_registration_and_preserves_product_draft():
    fixture = open_function_question()
    try:
        before = copy.deepcopy(state_of(fixture)["fields"])
        fixture.reply(reply_id=CREATE)
        result = fixture.reply(reply_id="navigation_back")
        assert result["field"] == STEP
        assert state_of(fixture)["fields"] == before
        assert_create_first(fixture)
        assert not fixture.sharepoint.items
    finally:
        fixture.doCleanups()


def test_cancel_at_function_confirmation_reopens_the_parent_question():
    fixture = open_function_question()
    try:
        before = copy.deepcopy(state_of(fixture)["fields"])
        fixture.reply(reply_id=CREATE)
        fixture.reply(NEW_NAME)
        cancel = next(action for action in review_actions(fixture) if "CANCELAR" in action["title"])
        assert fixture.reply(reply_id=cancel["id"])["financial_catalog_cancelled"] is True
        assert state_of(fixture)["fields"] == before
        assert_create_first(fixture)
        assert not fixture.sharepoint.items
    finally:
        fixture.doCleanups()

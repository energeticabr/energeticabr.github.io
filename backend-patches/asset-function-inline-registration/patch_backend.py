"""Add inline asset-function registration to the shared chat backend."""
from pathlib import Path
import sys


def replace_once(source, original, replacement):
    if source.count(original) != 1:
        raise RuntimeError("Source drift at " + original.splitlines()[0])
    return source.replace(original, replacement, 1)


def financial_catalog_registration(data):
    source = data.decode("utf-8")
    source = replace_once(source, "import copy\n", "import copy\nimport hashlib\n")
    anchor = "\n\ndef catalog(engine, state, step):\n"
    source = replace_once(source, anchor, """

ASSET_FUNCTION_REVIEW = 'asset_function_review_'


def asset_function_review_prefix(state):
    if (state.get('flow') != 'fixed_asset_function_registration'
            or (state.get('embedded_return') or {}).get('type') != RETURN_TYPE):
        return ''
    token = state['idempotency_token']
    name = state.get('fields', {}).get('FUNCAO', '')
    identity = hashlib.sha256(f'{token}:{name}'.encode()).hexdigest()[:24]
    return ASSET_FUNCTION_REVIEW + identity + '_'
""" + anchor)
    anchor = "    if (state.get('flow') not in FINANCIAL_FLOWS or step.get('kind') != 'selection'\n"
    source = replace_once(source, anchor, """    if (state.get('flow') == 'fixed_asset_product_registration'
            and step.get('key') == 'funcao_produto_imobilizado'
            and step.get('kind') == 'selection'
            and source.get('type') == 'sharepoint_list'
            and source.get('list') == 'FUNCAOIMOBILIZADO'
            and source.get('label_field') == source.get('value_field') == 'FUNCAO'):
        child = engine.config['sharepoint'].get('fixed_asset_function_registration_flow', {})
        if child.get('target_list') == source['list']:
            return {'flow': 'fixed_asset_function_registration', 'label': 'Função do imobilizado',
                    'label_field': 'FUNCAO', 'value_field': 'FUNCAO', 'first': True}
""" + anchor)
    compile(source, "financial_catalog_registration.py", "exec")
    return source.encode("utf-8")


def workflow(data):
    source = data.decode("utf-8")
    anchor = '        document_result = document_batch.handle_text(self, event, state, etag)\n'
    source = replace_once(source, anchor, """        reply = str(event.get("reply_id") or "")
        if ((reply.startswith(financial_catalog.ASSET_FUNCTION_REVIEW)
                and state["stage"] != "awaiting_confirmation")
                or (state["stage"] == "selecting_fields"
                    and financial_catalog.asset_function_review_prefix(state)
                    and reply and not self._is_navigation_back(reply)
                    and not self._is_navigation_main_menu(reply))):
            self._mark_processed(state, event.get("message_id"))
            return self._resend_current_prompt(state, etag)
""" + anchor)
    anchor = '        if state.get("flow") == "stale_stage_completion":\n            if command == STALE_STAGE_MAIN_MENU_ID:\n'
    source = replace_once(source, anchor, """        prefix = financial_catalog.asset_function_review_prefix(state)
        if prefix:
            reply = str(event.get("reply_id") or "")
            command = reply[len(prefix):] if reply.startswith(prefix) else ""
            if not reply and _control_command(event.get("text")) == "cadastrar funcao":
                command = "confirm_yes"
            if command == "confirm_cancel":
                self._mark_processed(state, event["message_id"])
                return financial_catalog.cancel(self, state, etag)
""" + anchor)
    anchor = '        self._send_actions(state, prompt, actions, allow_back=False)\n\n    def _send_cancelled_confirmation_actions'
    source = replace_once(source, anchor, """        prefix = financial_catalog.asset_function_review_prefix(state)
        if prefix:
            actions[0]["title"] = "CADASTRAR FUNÇÃO"
            actions = [{**action, "id": prefix + action["id"]} for action in actions]
""" + anchor)
    order = '        options = document_batch.order_document_type_options(self, state, step, options)\n'
    restriction = '        if self._restricted_provision_branch_step(state, step):\n'
    source = replace_once(source, order + restriction, order + """        # Also refresh function polls from product drafts saved before this control existed.
        if (financial_catalog.catalog(self, state, step) or {}).get("flow") == "fixed_asset_function_registration":
            step = financial_catalog.step_with_create(self, state, step)
            pagination["step"] = copy.deepcopy(step)
            state["options"] = self._include_terminal_option(step, state.get("options", []))
""" + restriction)
    compile(source, "workflow.py", "exec")
    return source.encode("utf-8")


if __name__ == "__main__":
    worker = Path(sys.argv[1]) / "worker"
    candidates = {}
    for transform in (financial_catalog_registration, workflow):
        path = worker / (transform.__name__ + ".py")
        candidates[path] = transform(path.read_bytes())
    for path, content in candidates.items():
        path.write_bytes(content)

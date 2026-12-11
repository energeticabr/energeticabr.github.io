"""Extend the shared unit-price prompt on the deployed workflow."""
from pathlib import Path
import sys


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError(f"Unexpected workflow source at {old.splitlines()[0]}")
    return source.replace(old, new, 1)


def workflow(data):
    source = data.decode("utf-8")
    source = replace_once(source, '''LAUNCH_TOTAL_TITLE = "INDICAR VALOR TOTAL"
''','''LINE_TOTAL_TITLE = "INDICAR VALOR TOTAL"
PROVISION_PRICE_FIELD = "valor_unitario_pagamento"
PROVISION_TOTAL_ID = "provision_enter_total"
PROVISION_TOTAL_REPLIES = {
    normalize_text(PROVISION_TOTAL_ID), normalize_text(LINE_TOTAL_TITLE),
}
LINE_TOTAL_INPUTS = {
    LAUNCH_PRICE_FIELD: (LAUNCH_TOTAL_ID, "launch_entering_total", "QUANTIDADE"),
    PROVISION_PRICE_FIELD: (PROVISION_TOTAL_ID, "provision_entering_total", "QTD"),
}
''')
    source = replace_once(source, '''                and not state.get("launch_entering_total")
''','''                and not state.get("launch_entering_total")
                and not (
                    self._is_provision_price_step(state)
                    and (state.get("provision_entering_total")
                         or normalize_text(reply) in PROVISION_TOTAL_REPLIES)
                )
''')
    source = replace_once(source, '''        provision_edit = self._provision_line_edit_back(state, etag)
''','''        if (self._is_provision_price_step(state)
                and state.pop("provision_entering_total", None)):
            # Changing how the price is entered must retain the current draft.
            return self._prompt_next_or_summary(state, etag)
        provision_edit = self._provision_line_edit_back(state, etag)
''')
    source = replace_once(source, '''        elif kind == "number" and step["key"] == LAUNCH_PRICE_FIELD:
            state["options"] = []
            self._send_launch_price_question(state, step)
''','''        elif kind == "number" and step["key"] in LINE_TOTAL_INPUTS:
            state["options"] = []
            self._send_line_price_question(state, step)
''')
    source = replace_once(source, '''    def _send_launch_price_question(self, state, step, error=None):
        if state.get("launch_entering_total"):
            question = "QUAL É O VALOR TOTAL SEM FRETE?"
            actions = []
        else:
            question = step["prompt"]
            actions = [{"id": LAUNCH_TOTAL_ID, "title": LAUNCH_TOTAL_TITLE, "reply": LAUNCH_TOTAL_ID}]
''','''    def _is_provision_price_step(self, state):
        if state.get("flow") != "payment" or state.get("stage") != "selecting_fields":
            return False
        steps = self._flow_config(state)["steps"]
        index = state["step_index"]
        return 0 <= index < len(steps) and steps[index]["key"] == PROVISION_PRICE_FIELD

    def _send_line_price_question(self, state, step, error=None):
        action_id, mode_key, _ = LINE_TOTAL_INPUTS[step["key"]]
        if state.get(mode_key):
            question = "QUAL É O VALOR TOTAL SEM FRETE?"
            actions = []
        else:
            question = step["prompt"]
            actions = [{"id": action_id, "title": LINE_TOTAL_TITLE, "reply": action_id}]
''')
    source = replace_once(source, '''        launch_price = step["key"] == LAUNCH_PRICE_FIELD
        if launch_price and normalize_text(event.get("reply_id") or raw) in {
            normalize_text(LAUNCH_TOTAL_ID), normalize_text(LAUNCH_TOTAL_TITLE),
        }:
            state["launch_entering_total"] = True
            return self._prompt_next_or_summary(state, etag)
''','''        total_input = LINE_TOTAL_INPUTS.get(step["key"])
        entering_total = False
        if total_input:
            action_id, mode_key, quantity_field = total_input
            if normalize_text(event.get("reply_id") or raw) in {
                normalize_text(action_id), normalize_text(LINE_TOTAL_TITLE),
            }:
                state[mode_key] = True
                return self._prompt_next_or_summary(state, etag)
            entering_total = state.get(mode_key, False)
''')
    source = replace_once(source, '''        if launch_price and state.get("launch_entering_total"):
            quantity = _parse_positive_decimal(state["fields"].get("QUANTIDADE"))
''','''        if entering_total:
            quantity = _parse_positive_decimal(state["fields"].get(quantity_field))
''')
    source = replace_once(source, '''                self._send_launch_price_question(state, step, error)
''','''                self._send_line_price_question(state, step, error)
''')
    source = replace_once(source, '''        if value is None and launch_price:
            self._send_launch_price_question(state, step, step.get("invalid_message"))
''','''        if value is None and total_input:
            self._send_line_price_question(state, step, step.get("invalid_message"))
''')
    source = replace_once(source, '''        if launch_price:
            state.pop("launch_entering_total", None)
''','''        if entering_total:
            state.pop(mode_key, None)
            if step["key"] == PROVISION_PRICE_FIELD:
                # Back from freight restores the usual unit-price question.
                self._push_navigation_state(state)
''')
    compile(source, "workflow.py", "exec")
    return source.encode("utf-8")


if __name__ == "__main__":
    path = Path(sys.argv[1]) / "worker" / "workflow.py"
    path.write_bytes(workflow(path.read_bytes()))

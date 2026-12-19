"""Enable existing quantity and price alternatives for additional launch lines."""
from pathlib import Path
import sys


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError(f"Unexpected workflow anchor: {old.strip().splitlines()[0]}")
    return source.replace(old, new, 1)


def restore_mirror_total_entry(source):
    """The older build mirror lacks the quantity-first total input in production."""
    anchor = 'LAUNCH_QUANTITY_FROM_TOTAL_TITLE = "INDICAR VALOR TOTAL"\n'
    source = replace_once(source, anchor, anchor + '''LAUNCH_PRICE_FIELD = "valor_unitario_lancamento"
LAUNCH_TOTAL_ID = "launch_enter_total"
''')
    anchor = '                and not self._is_same_question_control(reply)\n'
    source = replace_once(source, anchor, anchor +
                          '                and not state.get("launch_entering_total")\n')
    anchor = '        elif kind == "number" and self._launch_quantity_price_step(state, step):\n'
    source = replace_once(source, anchor, '''        elif kind == "number" and step["key"] == LAUNCH_PRICE_FIELD:
            state["options"] = []
            self._send_launch_price_question(state, step)
''' + anchor)
    anchor = '    def _handle_number_reply(self, event, state, etag, step) -> dict:\n'
    source = replace_once(source, anchor, '''    def _send_launch_price_question(self, state, step, error=None):
        if state.get("launch_entering_total"):
            question = "QUAL É O VALOR TOTAL SEM FRETE?"
            actions = []
        else:
            question = step["prompt"]
            actions = [{"id": LAUNCH_TOTAL_ID, "title": LAUNCH_QUANTITY_FROM_TOTAL_TITLE,
                        "reply": LAUNCH_TOTAL_ID}]
        if error:
            question = f"{error}\\n{question}"
        self._send_actions(state, f"{question}\\n\\n⌨️ RESPONDA DIGITANDO NA CONVERSA.", actions)

''' + anchor)
    start = source.index(anchor)
    prefix, handler = source[:start], source[start:]
    end = handler.index('    def _send_number_mismatch_prompt(')
    handler, suffix = handler[:end], handler[end:]
    anchor = '        normalized = normalize_text(raw)\n'
    handler = replace_once(handler, anchor, anchor + '''        launch_price = step["key"] == LAUNCH_PRICE_FIELD
        if launch_price and normalize_text(event.get("reply_id") or raw) in {
            normalize_text(LAUNCH_TOTAL_ID), normalize_text(LAUNCH_QUANTITY_FROM_TOTAL_TITLE),
        }:
            state["launch_entering_total"] = True
            return self._prompt_next_or_summary(state, etag)
''')
    anchor = '        value = _parse_decimal(raw, allow_zero=bool(step.get("allow_zero")))\n'
    handler = replace_once(handler, anchor, anchor + '''        if launch_price and state.get("launch_entering_total"):
            quantity = _parse_positive_decimal(state["fields"].get("QUANTIDADE"))
            if value is None or quantity is None:
                error = ("VOLTE E INFORME UMA QUANTIDADE VÁLIDA MAIOR QUE ZERO."
                         if quantity is None else "DIGITE UM VALOR TOTAL VÁLIDO MAIOR QUE ZERO.")
                self._send_launch_price_question(state, step, error)
                self._save(state, etag)
                return {"status": "invalid_number", "field": step["key"]}
            value /= quantity
        if value is None and launch_price:
            self._send_launch_price_question(state, step, step.get("invalid_message"))
            self._save(state, etag)
            return {"status": "invalid_number", "field": step["key"]}
''')
    anchor = '        stored, display = self._store_number_answer(state, step, value)\n'
    handler = replace_once(handler, anchor, '''        if launch_price:
            state.pop("launch_entering_total", None)
''' + anchor)
    return prefix + handler + suffix


def workflow(data):
    source = data.decode("utf-8")
    old = '''        if (state.get("flow") != "launch" or step["key"] != LAUNCH_QUANTITY_FIELD
                or state.get("edit_step_indices") is not None):
            return None
        steps = self._flow_config(state)["steps"]
        next_index = state["step_index"] + 1
'''
    new = '''        if state.get("flow") != "launch" or step["key"] != LAUNCH_QUANTITY_FIELD:
            return None
        steps = self._flow_config(state)["steps"]
        next_index = state["step_index"] + 1
        edit_indices = state.get("edit_step_indices")
        # Additional lines use the edit-step route, but collect both numbers.
        # Keep isolated quantity edits from changing the existing unit price.
        if edit_indices is not None and not (
            state.get("collecting_additional_launch_line") and next_index in edit_indices
        ):
            return None
'''
    source = replace_once(source, old, new)
    if 'LAUNCH_TOTAL_ID = "launch_enter_total"' not in source:
        source = restore_mirror_total_entry(source)
    compile(source, "workflow.py", "exec")
    return source.encode("utf-8")


if __name__ == "__main__":
    path = Path(sys.argv[1]) / "worker" / "workflow.py"
    path.write_bytes(workflow(path.read_bytes()))

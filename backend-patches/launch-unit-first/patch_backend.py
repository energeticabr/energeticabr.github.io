"""Apply unit-price-first entry to the private launch workflow."""
from pathlib import Path
import sys


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError(f"Unexpected workflow anchor: {old.strip().splitlines()[0]}")
    return source.replace(old, new, 1)


def workflow(data):
    source = data.decode("utf-8")
    anchor = 'INPUT_CONTINUE_ID = "input_continue"\n'
    source = replace_once(source, anchor, anchor + '''LAUNCH_QUANTITY_FIELD = "quantidade_lancamento"
LAUNCH_UNIT_FIRST_ID = "launch_enter_unit_first"
LAUNCH_UNIT_FIRST_TITLE = "INDICAR VALOR UNITÁRIO PRIMEIRO"
LAUNCH_QUANTITY_FROM_TOTAL_ID = "launch_calculate_quantity"
LAUNCH_QUANTITY_FROM_TOTAL_TITLE = "INDICAR VALOR TOTAL"
''')
    anchor = '        elif kind == "number" and step.get("presets"):\n'
    source = replace_once(source, anchor, '''        elif kind == "number" and self._launch_quantity_price_step(state, step):
            state["options"] = []
            self._send_launch_quantity_question(state, step)
''' + anchor)
    anchor = '    def _handle_number_reply(self, event, state, etag, step) -> dict:\n'
    source = replace_once(source, anchor, '''    def _launch_quantity_price_step(self, state, step):
        if (state.get("flow") != "launch" or step["key"] != LAUNCH_QUANTITY_FIELD
                or state.get("edit_step_indices") is not None):
            return None
        steps = self._flow_config(state)["steps"]
        next_index = state["step_index"] + 1
        if next_index < len(steps) and steps[next_index]["key"] == "valor_unitario_lancamento":
            return steps[next_index]
        return None

    def _send_launch_quantity_question(self, state, step, error=None):
        mode = state.get("launch_quantity_input", {}).get("mode")
        action = None
        if mode == "unit_price":
            question = "QUAL É O VALOR UNITÁRIO?"
        elif mode == "total":
            question = "QUAL É O VALOR TOTAL SEM FRETE?"
        else:
            question = step["prompt"]
            action = ((LAUNCH_QUANTITY_FROM_TOTAL_ID, LAUNCH_QUANTITY_FROM_TOTAL_TITLE)
                      if mode == "quantity" else (LAUNCH_UNIT_FIRST_ID, LAUNCH_UNIT_FIRST_TITLE))
        if error:
            question = f"{error}\\n{question}"
        actions = [{"id": action[0], "title": action[1], "reply": action[0]}] if action else []
        self._send_actions(state, f"{question}\\n\\n⌨️ RESPONDA DIGITANDO NA CONVERSA.", actions)

    def _handle_launch_quantity_reply(self, event, state, etag, step, price_step):
        entry = state.get("launch_quantity_input", {})
        mode = entry.get("mode")
        raw = (event.get("text") or event.get("reply_id") or "").strip()
        action = normalize_text(event.get("reply_id") or raw)
        if mode is None and action in {LAUNCH_UNIT_FIRST_ID, normalize_text(LAUNCH_UNIT_FIRST_TITLE)}:
            state["launch_quantity_input"] = {"mode": "unit_price"}
            return self._prompt_next_or_summary(state, etag)
        if mode == "quantity" and action in {
            LAUNCH_QUANTITY_FROM_TOTAL_ID, normalize_text(LAUNCH_QUANTITY_FROM_TOTAL_TITLE),
        }:
            entry["mode"] = "total"
            return self._prompt_next_or_summary(state, etag)

        value = _parse_positive_decimal(raw)
        if value is None:
            error = {
                "unit_price": price_step["invalid_message"],
                "total": "DIGITE UM VALOR TOTAL VÁLIDO MAIOR QUE ZERO.",
            }.get(mode, step["invalid_message"])
            self._send_launch_quantity_question(state, step, error)
            self._save(state, etag)
            return {"status": "invalid_number", "field": step["key"]}
        if mode == "unit_price":
            entry.update(mode="quantity", unit_price=_decimal_storage(value))
            return self._prompt_next_or_summary(state, etag)

        if mode in {"quantity", "total"}:
            unit_price = _parse_positive_decimal(entry["unit_price"])
            if mode == "total":
                # Retain the quotient precision so the product recovers the entered cents.
                value /= unit_price
            self._store_number_answer(state, price_step, unit_price)
            state.pop("launch_quantity_input")
            state["step_index"] += 1
        self._store_number_answer(state, step, value)
        state["step_index"] += 1
        return self._prompt_next_or_summary(state, etag)

''' + anchor + '''        price_step = self._launch_quantity_price_step(state, step)
        if price_step:
            return self._handle_launch_quantity_reply(event, state, etag, step, price_step)
''')
    # Use the same persisted fields and formatting as regular numeric replies.
    start = source.index('        stored = _decimal_storage(value)\n',
                         source.index(anchor))
    end = source.index('        compare_field = step.get("compare_field")\n', start)
    store_answer = source[start:end]
    source = source[:start] + '        stored, display = self._store_number_answer(state, step, value)\n' + source[end:]
    source = replace_once(source, anchor, '''    @staticmethod
    def _store_number_answer(state, step, value):
''' + store_answer + '        return stored, display\n\n' + anchor)
    compile(source, "workflow.py", "exec")
    return source.encode("utf-8")


if __name__ == "__main__":
    path = Path(sys.argv[1]) / "worker" / "workflow.py"
    path.write_bytes(workflow(path.read_bytes()))

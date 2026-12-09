"""Apply the launch price action to the private shared backend source."""
from pathlib import Path
import sys


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError(f'Unexpected workflow source at {old.splitlines()[0]}')
    return source.replace(old, new, 1)


def workflow(data):
    source = data.decode('utf-8')
    source = replace_once(source,
        'INPUT_CONTINUE_ID = "input_continue"\n',
        '''INPUT_CONTINUE_ID = "input_continue"
LAUNCH_PRICE_FIELD = "valor_unitario_lancamento"
LAUNCH_TOTAL_ID = "launch_enter_total"
LAUNCH_TOTAL_TITLE = "INDICAR VALOR TOTAL"
''')
    source = replace_once(source,
        '                and not self._is_same_question_control(reply)\n',
        '''                and not self._is_same_question_control(reply)
                # The unit-price snapshot already covers this alternate input.
                and not state.get("launch_entering_total")
''')
    source = replace_once(source,
        '        elif kind == "number" and step.get("presets"):\n',
        '''        elif kind == "number" and step["key"] == LAUNCH_PRICE_FIELD:
            state["options"] = []
            self._send_launch_price_question(state, step)
        elif kind == "number" and step.get("presets"):
''')
    source = replace_once(source,
        '    def _handle_number_reply(self, event, state, etag, step) -> dict:\n',
        '''    def _send_launch_price_question(self, state, step, error=None):
        if state.get("launch_entering_total"):
            question = "QUAL É O VALOR TOTAL SEM FRETE?"
            actions = []
        else:
            question = step["prompt"]
            actions = [{"id": LAUNCH_TOTAL_ID, "title": LAUNCH_TOTAL_TITLE, "reply": LAUNCH_TOTAL_ID}]
        if error:
            question = f"{error}\\n{question}"
        self._send_actions(state, f"{question}\\n\\n⌨️ RESPONDA DIGITANDO NA CONVERSA.", actions)

    def _handle_number_reply(self, event, state, etag, step) -> dict:
''')
    source = replace_once(source,
        '''        if step.get("key") == "valor_desconto_global_lancamento":
            return self._handle_launch_global_discount_reply(event, state, etag, step)
        raw = (event.get("text") or event.get("reply_id") or "").strip()
        normalized = normalize_text(raw)
''',
        '''        if step.get("key") == "valor_desconto_global_lancamento":
            return self._handle_launch_global_discount_reply(event, state, etag, step)
        raw = (event.get("text") or event.get("reply_id") or "").strip()
        normalized = normalize_text(raw)
        launch_price = step["key"] == LAUNCH_PRICE_FIELD
        if launch_price and normalize_text(event.get("reply_id") or raw) in {
            normalize_text(LAUNCH_TOTAL_ID), normalize_text(LAUNCH_TOTAL_TITLE),
        }:
            state["launch_entering_total"] = True
            return self._prompt_next_or_summary(state, etag)
''')
    source = replace_once(source,
        '''        value = _parse_decimal(raw, allow_zero=bool(step.get("allow_zero")))
        if value is None:
''',
        '''        value = _parse_decimal(raw, allow_zero=bool(step.get("allow_zero")))
        if launch_price and state.get("launch_entering_total"):
            quantity = _parse_positive_decimal(state["fields"].get("QUANTIDADE"))
            if value is None or quantity is None:
                error = ("VOLTE E INFORME UMA QUANTIDADE VÁLIDA MAIOR QUE ZERO."
                         if quantity is None else "DIGITE UM VALOR TOTAL VÁLIDO MAIOR QUE ZERO.")
                self._send_launch_price_question(state, step, error)
                self._save(state, etag)
                return {"status": "invalid_number", "field": step["key"]}
            # Keep unit precision so quantity × unit preserves the entered cents.
            value /= quantity
        if value is None and launch_price:
            self._send_launch_price_question(state, step, step.get("invalid_message"))
            self._save(state, etag)
            return {"status": "invalid_number", "field": step["key"]}
        if value is None:
''')
    source = replace_once(source,
        '''        stored = _decimal_storage(value)
        display = (
''',
        '''        if launch_price:
            state.pop("launch_entering_total", None)
        stored = _decimal_storage(value)
        display = (
''')
    compile(source, 'workflow.py', 'exec')
    return source.encode('utf-8')


if __name__ == '__main__':
    path = Path(sys.argv[1]) / 'worker' / 'workflow.py'
    path.write_bytes(workflow(path.read_bytes()))

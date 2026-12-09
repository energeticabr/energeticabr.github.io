"""Apply the reviewed split workflow at exact anchors in live and build roots."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent
IMPORT = """        if __package__:
            from . import payroll_pending
        else:
            import payroll_pending
"""


def replace_once(text, original, updated):
    if text.count(original) != 1:
        raise RuntimeError(f"Unexpected backend anchor: {original[:100]}")
    return text.replace(original, updated, 1)


def update_method(text, name, update):
    start = text.index(f"    def {name}(")
    end = text.index("\n    def ", start + 1)
    return text[:start] + update(text[start:end]) + text[end:]


def prompt_hook():
    return """        split = payroll_pending.split_prompt(self, state, etag, LAUNCH_PAYROLL_TYPE_OPTIONS)
        if split is not None:
            return split
"""


def reply_hook(mode):
    return f"""        if state.get("flow") == "launch" and (
            pending.get(payroll_pending.SPLIT_KEY)
            or str(event.get("reply_id") or event.get("text") or "").startswith(payroll_pending.SPLIT_PREFIX)
        ):
            return payroll_pending.split_reply(
                self, event, state, etag, LAUNCH_PAYROLL_TYPE_OPTIONS, copy_launch_to_payroll, "{mode}"
            )
"""


def sheet_prompt(method):
    anchor = '        pending = state.get("pending_launch_payroll") or {}\n'
    method = replace_once(method, anchor, IMPORT + prompt_hook() + anchor)
    method = replace_once(method,
                          'total = _currency_display(self._launch_payroll_total(entry.get("fields") or {}))',
                          'total = self._launch_payroll_total(entry.get("fields") or {})')
    return replace_once(method, '"terminal_options": self._launch_measurement_action(state, launch_id) +',
                        '"terminal_options": payroll_pending.split_sheet_action(state, entry, options, total) +\n'
                        '                        self._launch_measurement_action(state, launch_id) +')


def type_prompt(method):
    anchor = "        salary_prompt = payroll_pending.salary_prompt(self, state, etag)\n"
    method = replace_once(method, anchor, prompt_hook() + anchor)
    choice_start = method.index("            prompt,\n", method.index("        prompt = self._launch_payroll_assignment_prompt")) + len("            prompt,\n")
    choice_end = method.index("            allow_back=False,", choice_start)
    choices = method[choice_start:choice_end].rstrip().removesuffix(",").strip()
    method = method[:choice_start] + (
        "            payroll_pending.split_type_actions(state, entry, total, " + choices + ", shared),\n"
    ) + method[choice_end:]
    return replace_once(method, "else 'QUAL O TIPO DE PAGAMENTO?'", "else 'QUAL A RUBRICA DO PAGAMENTO?'")


def sheet_reply(method):
    anchor = '        pending = state.get("pending_launch_payroll") or {}\n'
    return replace_once(method, anchor, anchor + IMPORT + reply_hook("sheet"))


def type_reply(method):
    anchor = "        salary_reply = payroll_pending.salary_reply(self, event, state, etag)\n"
    return replace_once(method, anchor, reply_hook("type") + anchor)


def split_navigation_back(method):
    original = ('        if (state.get("pending_launch_payroll") or {}).get("supplies_split"):\n'
                '            return self._resend_current_prompt(state, etag)\n')
    updated = ('        if (state.get("pending_launch_payroll") or {}).get("supplies_split"):\n'
               '            if __package__:\n'
               '                from . import payroll_pending\n'
               '            else:\n'
               '                import payroll_pending\n'
               '            return payroll_pending.split_back(\n'
               '                self, state, etag, LAUNCH_PAYROLL_TYPE_OPTIONS)\n')
    if updated in method:
        return method
    return replace_once(method, original, updated)


def workflow(data):
    text = data.decode("utf-8")
    # Subsequent rollouts preserve the installed integration hooks and refresh
    # only the toolbar back-navigation hook here.
    if "_supply_payroll_split_frozen(state)" in text:
        text = update_method(text, "_navigate_back", split_navigation_back)
        compile(text, "workflow.py", "exec")
        return text.encode("utf-8")
    text = replace_once(text, "class WorkflowEngine(ProvisionDescriptionSettlement, PaymentProvisionFlow):",
                        "def _supply_payroll_split_frozen(state):\n"
                        '    pending = (state or {}).get("pending_launch_payroll") or {}\n'
                        '    return bool((pending.get("supplies_split") or {}).get("write"))\n\n\n'
                        "class WorkflowEngine(ProvisionDescriptionSettlement, PaymentProvisionFlow):")
    for name, update in (
        ("_prompt_launch_payroll_sheet_for_current_supplier", sheet_prompt),
        ("_handle_launch_payroll_sheet_reply", sheet_reply),
        ("_prompt_launch_payroll_type", type_prompt),
        ("_handle_launch_payroll_type_reply", type_reply),
    ):
        text = update_method(text, name, update)
    text = update_method(text, "handle", lambda method: replace_once(
        method, "        state, etag = self.state_store.load(key)\n",
        "        state, etag = self.state_store.load(key)\n"
        '        if _supply_payroll_split_frozen(state):\n'
        '            if event["kind"] != "text":\n'
        "                return self._resend_current_prompt(state, etag)\n"
        '            if state["stage"] == LAUNCH_PAYROLL_SHEET_STAGE:\n'
        "                return self._handle_launch_payroll_sheet_reply(event, state, etag)\n"
        "            return self._handle_launch_payroll_type_reply(event, state, etag)\n"
    ))
    text = replace_once(text, "    def _navigate_back(self, state: dict, etag: str | None) -> dict:\n",
                        "    def _navigate_back(self, state: dict, etag: str | None) -> dict:\n"
                        '        if (state.get("pending_launch_payroll") or {}).get("supplies_split"):\n'
                        '            if __package__:\n'
                        '                from . import payroll_pending\n'
                        '            else:\n'
                        '                import payroll_pending\n'
                        '            return payroll_pending.split_back(\n'
                        '                self, state, etag, LAUNCH_PAYROLL_TYPE_OPTIONS)\n')
    text = update_method(text, "_return_to_main_menu", lambda method: replace_once(
        method, "        if cash_checkpoint_pending(previous_state):",
        '        if _supply_payroll_split_frozen(previous_state):\n'
        "            return self._resend_current_prompt(previous_state, etag)\n"
        "        if cash_checkpoint_pending(previous_state):"
    ))
    for name, state_name in (("_prompt_portal_transfer_exit", "state"),
                             ("_finish_portal_transfer_exit", "previous_state")):
        def protect_transfer(method):
            start = method.index(") -> dict:\n") + len(") -> dict:\n")
            return method[:start] + (
                f"        if _supply_payroll_split_frozen({state_name}):\n"
                '            raise ValueError("Retome a conferência do rateio antes de transferir anexos.")\n'
            ) + method[start:]
        text = update_method(text, name, protect_transfer)
    compile(text, "workflow.py", "exec")
    return text.encode("utf-8")


def payroll_pending(data):
    text = data.decode("utf-8")
    split_marker = '"""Chat allocation by IDFOLHA and rubrica, using the existing FOLHAPGTO journal."""'
    if "SPLIT_PREFIX = \"launch_payroll_split\"" in text:
        if text.count(split_marker) != 1:
            raise RuntimeError("Unexpected installed split module boundary")
        text = text[:text.index(split_marker)] + (ROOT / "split.inc.py").read_text("utf-8")
        compile(text, "payroll_pending.py", "exec")
        return text.encode("utf-8")
    text = replace_once(text, "or payment_type not in PAYMENT_TYPES\n            or populated",
                        "or not 0 < len(payment_type) <= 255\n            or populated")
    text = replace_once(text, 'or line["paymentType"] not in PAYMENT_TYPES):',
                        'or not isinstance(line["paymentType"], str)\n'
                        '                or not 0 < len(line["paymentType"].strip()) <= 255):')
    text = replace_once(text, "def apply_batch(g, item_id, payload):\n",
                        "def apply_batch(g, item_id, payload, *, before_write=None):\n"
                        '    if str(payload.get("requestId")).startswith("suprimentos-rateio:") and before_write is None:\n'
                        '        fail("payroll_chat_resume_required", "Retome o rateio pela conversa de Suprimentos.", 409)\n')
    text = replace_once(text, '    rows_by_id = {str(row["ID"]): row for row in rows}\n',
                        '    if before_write is not None:\n'
                        '        before_write()\n'
                        '    rows_by_id = {str(row["ID"]): row for row in rows}\n')
    text = replace_once(text, '        if "lines" in payload:\n            return apply_batch(gallery, item_id, payload)',
                        '        if "lines" in payload:\n'
                        '            batch_request(payload)\n'
                        '            if any(line["paymentType"] not in PAYMENT_TYPES for line in payload["lines"]):\n'
                        '                fail("invalid_payload", "Selecione uma rubrica disponível no relatório.")\n'
                        '            return apply_batch(gallery, item_id, payload)')
    text += "\n\n" + (ROOT / "split.inc.py").read_bytes().decode("utf-8")
    compile(text, "payroll_pending.py", "exec")
    return text.encode("utf-8")

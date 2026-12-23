"""Return from the ordinary payroll rubric question to the sheet selection."""


BACK_METHOD = '''    def _navigate_launch_payroll_type_back(self, state, etag):
        pending = state["pending_launch_payroll"]
        recovery = self._reconcile_pending_settlement_payroll(state, etag)
        if recovery is not None:
            return recovery
        if any(pending.get(key) for key in ("salary_cap_write", "allowance_retry")):
            return self._prompt_launch_payroll_type(state, etag)
        if pending.pop("salary_cap_offer", None):
            pending.pop("shared_type", None)
            if pending.get("type_assignment_mode") == "shared":
                pending["type_assignment_mode"] = "individual"
            return self._prompt_launch_payroll_type(state, etag)
        if pending.get("shared_type"):
            return self._prompt_launch_payroll_type(state, etag)

        entries = pending.get("selected_entries") or []
        editable = [index for index, entry in enumerate(entries)
                    if entry.get("IDFOLHA") and not entry.get("FOLHAPGTO_ID")]
        if not editable:
            return self._prompt_launch_payroll_type(state, etag)

        shared_month = (pending.get("sheet_assignment_mode") == "shared"
                        and pending.get("shared_month_applied")
                        and pending.get("current_sheet_option_key") == "launch_payroll_shared_month")
        if shared_month:
            affected = editable
        else:
            # Before any writes, return to the last individual sheet question.
            # During a partially posted batch, edit only the current unposted line.
            current = int(pending.get("type_index", 0))
            if any(entry.get("FOLHAPGTO_ID") for entry in entries) and current in editable:
                affected = [current]
            else:
                affected = [editable[-1]]

        # A previous write may have reached SharePoint before its local checkpoint.
        # Check the same idempotency token used by _record_launch_payroll_type.
        try:
            for index in affected:
                entry = entries[index]
                token = (f"WA-provision-payroll-{entry['provision_id']}" if entry.get("provision_id")
                         else f"WA-launch-payroll-{state['batch_id']}-{entry['item_id']}")
                if self.sharepoint._find_item(token, "FOLHAPGTO", "Title"):
                    self._send_text(state, "ESTE VÍNCULO JÁ PODE TER SIDO GRAVADO. CONCLUA A CONFERÊNCIA ANTES DE ALTERAR A FOLHA.")
                    return self._prompt_launch_payroll_type(state, etag)
        except Exception:
            self._send_text(state, "NÃO FOI POSSÍVEL CONFERIR O VÍNCULO. TENTE VOLTAR NOVAMENTE.")
            return self._prompt_launch_payroll_type(state, etag)

        for index in affected:
            entries[index].pop("IDFOLHA", None)
        if shared_month:
            pending.pop("shared_month_applied", None)
        for key in ("awaiting_type_mode", "type_assignment_mode", "awaiting_shared_month"):
            pending.pop(key, None)
        pending["sheet_entry_index"] = affected[0]
        pending["type_index"] = 0
        state["stage"] = LAUNCH_PAYROLL_SHEET_STAGE
        return self._prompt_launch_payroll_sheet_for_current_supplier(state, etag)

'''


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError("Unexpected workflow anchor: " + old[:100])
    return source.replace(old, new, 1)


def change(data):
    source = data.decode("utf-8")
    start = source.index("    def _navigate_back(")
    end = source.index("\n    def ", start + 1)
    method = source[start:end]
    anchor = '''        if has_cash_checkpoint(state):
            return self._cash_checkpoint_blocked(state, etag)
'''
    hook = '''        if (state.get("stage") == LAUNCH_PAYROLL_TYPE_STAGE
                and state.get("pending_launch_payroll")):
            return self._navigate_launch_payroll_type_back(state, etag)
'''
    source = source[:start] + BACK_METHOD + replace_once(method, anchor, anchor + hook) + source[end:]
    # Confirmed grouped settlements dispatch directly to this handler, bypassing
    # generic navigation, so the same helper must also handle that entry point.
    anchor = '        salary_reply = payroll_pending.salary_reply(self, event, state, etag)\n'
    hook = '''        if self._is_navigation_back(event.get("reply_id") or event.get("text")):
            if financial_catalog.payroll_draft(state) is not None:
                return financial_catalog.payroll_handle_draft(self, event, state, etag, LAUNCH_PAYROLL_TYPE_OPTIONS)
            self._mark_processed(state, message_id)
            return self._navigate_launch_payroll_type_back(state, etag)
'''
    source = replace_once(source, anchor, hook + anchor)
    compile(source, "workflow.py", "exec")
    return source.encode("utf-8")

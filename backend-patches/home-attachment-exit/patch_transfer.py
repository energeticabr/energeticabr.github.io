"""Transform only the verified VM methods used by Home with attachments."""


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise ValueError("Unexpected transfer source or patch already installed")
    return source.replace(before, after, 1)


def patch_bridge(data):
    source = data.decode("utf-8")
    source = replace_once(
        source,
        '        """Stage only explicitly selected, unsubmitted user files for Home."""\n'
        '        from workflow_drafts import DRAFT_BUSY_STAGES\n',
        '        """Transfer only explicitly selected, unsubmitted user files for Home."""\n'
        '        from workflow import PORTAL_TRANSFER_EXIT_STAGE\n'
        '        from workflow_drafts import DRAFT_BUSY_STAGES\n',
    )
    source = replace_once(
        source,
        '                receipt = body.get("homeTransferReceipt") or {}\n'
        '                from workflow import PORTAL_TRANSFER_EXIT_STAGE\n',
        '                receipt = body.get("homeTransferReceipt") or {}\n',
    )
    source = replace_once(
        source,
        '''            if pending:
                raise ValueError("Retome a transferência em andamento antes de sair.")
            active = self.engine.active_flow_status(state)
            context_id = self._portal_saved_context(state)[0] if active else ""
            if expected != context_id:
                raise ValueError("O fluxo mudou. Retome a conversa antes de sair.")
''',
        '''            active = self.engine.active_flow_status(state)
            context_id = self._portal_saved_context(state)[0] if active else ""
            valid_contexts = {context_id}
            if pending:
                if state.get("stage") != PORTAL_TRANSFER_EXIT_STAGE or not pending.get("resume_stage"):
                    raise ValueError("Retome a transferência em andamento antes de sair.")
                original = {**state, "stage": pending["resume_stage"]}
                original_context = self._portal_saved_context(original)[0] if self.engine.active_flow_status(original) else ""
                if pending.get("home_message_id") and (
                    pending.get("home_attachment_ids") != ids
                    or pending.get("home_context_id") != original_context
                ):
                    raise ValueError("Retome a transferência em andamento antes de sair.")
                valid_contexts.add(original_context)
            if expected not in valid_contexts:
                raise ValueError("O fluxo mudou. Retome a conversa antes de sair.")
''',
    )
    source = replace_once(
        source,
        '''            self.messenger.reset()
            result = self.engine._prompt_portal_transfer_exit(event, state, etag,
                selected_attachments=[available[value] for value in ids],
''',
        '''            self.messenger.reset()
            selected = [available[value] for value in ids]
            if pending:
                # A fresh Home click can finish the interrupted exit after
                # validating the active draft and the current selection again.
                # Do not carry any unselected files from older transfer prompts.
                state["pending_portal_transfer"] = {**pending, "selected_attachments": selected}
                result = self.engine._finish_portal_transfer_exit(event, state, etag, key, save=False)
                return {"status": "processed", "results": [result], "messages": self.messenger.drain()}
            result = self.engine._prompt_portal_transfer_exit(event, state, etag,
                selected_attachments=selected,
''',
    )
    compile(source, "channel_bridge.py", "exec")
    return source.encode("utf-8")


def patch_workflow(data):
    source = data.decode("utf-8")
    source = replace_once(
        source,
        '''    def _finish_portal_transfer_exit(
        self, event: dict, previous_state: dict, etag: str | None, key: str, *, save: bool
    ) -> dict:
        if _supply_payroll_split_frozen(state):
''',
        '''    def _finish_portal_transfer_exit(
        self, event: dict, previous_state: dict, etag: str | None, key: str, *, save: bool
    ) -> dict:
        if _supply_payroll_split_frozen(previous_state):
''',
    )
    compile(source, "workflow.py", "exec")
    return source.encode("utf-8")

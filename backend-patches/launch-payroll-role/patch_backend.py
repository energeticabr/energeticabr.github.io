"""Apply the payroll-role gate to both copies of the private worker."""


def replace_once(source, original, replacement):
    if source.count(original) != 1:
        raise RuntimeError(f"Unexpected source anchor: {original[:100]!r}")
    return source.replace(original, replacement, 1)


def change(data, edits):
    source = data.decode("utf-8")
    for original, replacement in edits:
        source = replace_once(source, original, replacement)
    compile(source, "<payroll role gate>", "exec")
    return source.encode("utf-8")


def payroll_pending(data):
    return change(data, [
        ('''def salary_rate(g, supplier, month):
    from calendar import monthrange
    from datetime import date

    employee_fields = ("IDFORNECEDORORIGEM", "CARGO")
    rate_fields = ("CARGO", "SALARIO", "DATAREFERENCIA")
    read_schema(g, ((SUPPLIERS, ("CADASTRO",)), ("FUNCIONARIOSRH", employee_fields), ("CARGOS", rate_fields)))
''', '''def supplier_payroll_role(g, supplier):
    employee_fields = ("IDFORNECEDORORIGEM", "CARGO")
    read_schema(g, ((SUPPLIERS, ("CADASTRO",)), ("FUNCIONARIOSRH", employee_fields)))
'''),
        ('''    role = folded(employees[0].get("CARGO")) if len(employees) == 1 else ""
    if not role:
        fail("salary_unavailable", "O cargo do funcionário não está confirmado no cadastro de RH.", 409)
    last_day = date(*month, monthrange(*month)[1])
''', '''    if len(employees) > 1:
        fail("salary_unavailable", "O cargo do funcionário não está confirmado no cadastro de RH.", 409)
    return folded(employees[0].get("CARGO")) if employees else ""


def salary_rate(g, supplier, month):
    from calendar import monthrange
    from datetime import date

    role = supplier_payroll_role(g, supplier)
    if not role:
        fail("salary_unavailable", "O cargo do funcionário não está confirmado no cadastro de RH.", 409)
    rate_fields = ("CARGO", "SALARIO", "DATAREFERENCIA")
    read_schema(g, (("CARGOS", rate_fields),))
    last_day = date(*month, monthrange(*month)[1])
'''),
    ])


def workflow(data):
    edits = [
        ('''    def _begin_launch_payroll_linking(self, state, etag):
''', '''    def _complete_launch_if_payroll_role_missing(self, state, etag, entries):
        if __package__:
            from .launch_gallery import LaunchGalleryService
            from .payroll_pending import supplier_payroll_role
        else:
            from launch_gallery import LaunchGalleryService
            from payroll_pending import supplier_payroll_role

        gallery = LaunchGalleryService(self)
        suppliers = dict.fromkeys(self._launch_payroll_sheet_supplier(entry) for entry in entries)
        try:
            has_role = all(supplier_payroll_role(gallery, supplier) for supplier in suppliers)
        except Exception:
            notice = (
                "Não foi possível consultar o cargo em folha de pagamento. "
                "Tente vincular este pagamento à folha depois."
            )
        else:
            if has_role:
                return None
            notice = (
                "O fornecedor em questão não tem cargo atribuído em folha pagamento. "
                "Caso necessário realize a atribuição e depois vincule esse pagamento a folha."
            )
        state["launch_payroll_role_notice"] = notice
        return self._continue_launch_after_payroll(state, etag)

    def _begin_launch_payroll_linking(self, state, etag):
'''),
        ('''        entries = pending.get("entries") or []
        if len(entries) > 1 or any(entry.get("payroll_supplier") for entry in entries):
''', '''        entries = pending.get("entries") or []
        if len(entries) == 1 and entries[0].get("eligible"):
            completion = self._complete_launch_if_payroll_role_missing(state, etag, entries)
            if completion is not None:
                return completion
        if len(entries) > 1 or any(entry.get("payroll_supplier") for entry in entries):
'''),
        ('''        if not selected_ids:
            pending["decision"] = "sem_lancamentos_selecionados"
            return self._continue_launch_after_payroll(state, etag)
        pending["sheet_entry_index"] = 0
''', '''        if not selected_ids:
            pending["decision"] = "sem_lancamentos_selecionados"
            return self._continue_launch_after_payroll(state, etag)
        completion = self._complete_launch_if_payroll_role_missing(state, etag, pending["selected_entries"])
        if completion is not None:
            return completion
        pending["sheet_entry_index"] = 0
'''),
        ('''            "post_completion_menu_scheduled_at", "draft_completion_receipt",
            "launch_cash_writes",''', '''            "post_completion_menu_scheduled_at", "draft_completion_receipt",
            "launch_payroll_role_notice",
            "launch_cash_writes",'''),
        ('''    def _send_completion_notice(
        self, state: dict, recorded_at: datetime | None = None
    ) -> None:
        if recorded_at is None:''', '''    def _send_completion_notice(
        self, state: dict, recorded_at: datetime | None = None
    ) -> None:
        if notice := state.get("launch_payroll_role_notice"):
            self._send_text(state, notice)
            return
        if recorded_at is None:'''),
        ('''            and self.config.get("limits", {}).get(
                "post_completion_menu_enabled", False
            )
            and not state.get("post_completion_menu_scheduled_at")
''', '''            and (
                state.get("launch_payroll_role_notice")
                or self.config.get("limits", {}).get("post_completion_menu_enabled", False)
            )
            and not state.get("post_completion_menu_scheduled_at")
'''),
    ]
    if b"    def _schedule_post_completion_menu(" not in data:
        # The build mirror predates portal completion replay. Reissue only the
        # payroll notice's original menu control when its confirmation retries.
        edits.append(('''            return {
                "status": "completion_replayed",
''', '''            if (event.get("trusted_portal") is True
                    and state.get("launch_payroll_role_notice")
                    and state.get("post_completion_menu_scheduled_at")):
                self.messenger.schedule_deferred(
                    state,
                    {
                        "kind": "post_completion_menu",
                        "conversation_key": state["key"],
                        "batch_id": state["batch_id"],
                        "completion_id": state["completion_id"],
                    },
                    2,
                )
                return self._completion_result(state)
            return {
                "status": "completion_replayed",
'''))
    return change(data, edits)



def channel_bridge(data):
    return change(data, [
        ('''    def schedule_deferred(self, state, payload, delay_seconds):
        self.messages.append(
''', '''    def schedule_deferred(self, state, payload, delay_seconds):
        if payload.get("kind") == "post_completion_menu" and state.get("launch_payroll_role_notice"):
            payload = {**payload, "payroll_role_notice": True}
            delay_seconds = 2
        self.messages.append(
'''),
        ('''                    safe["deferredMenu"] = {"completionId": completion_id.strip(), "delaySeconds": 3}
''', '''                    safe["deferredMenu"] = {
                        "completionId": completion_id.strip(),
                        "delaySeconds": 1.5 if control.get("payroll_role_notice") is True else 3,
                    }
'''),
    ])

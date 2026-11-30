"""Apply the scoped changes to a pinned copy of the private workflow."""
import json


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"Expected exactly one source anchor: {old.splitlines()[0]}")
    return source.replace(old, new, 1)


def change_config(source):
    config = json.loads(source)
    flow = config["sharepoint"]["payment_flow"]
    payment_step = next(step for step in flow["steps"] if step["key"] == "forma_pagamento")
    if payment_step["target_field"] != "FORMAPGTO" or "when" in payment_step:
        raise ValueError("Unexpected creation payment method step")
    source = replace_once(source, '          "key": "forma_pagamento",\n',
        '          "key": "forma_pagamento",\n'
        '          "when": {"any": []},\n'
        '          "default_value": "",\n'
        '          "editable": false,\n')
    start = source.index('    "payment_flow": {')
    end = source.index('    "payment_provision_attachment_flow": {', start)
    updated = replace_once(source[start:end],
        '        {\n          "field": "FORMAPGTO",\n          "label": "FORMAPGTO"\n        },\n', '')
    return source[:start] + updated + source[end:]


def change_provision(source):
    source = replace_once(source, '    def _provision_reissue_skipped_freight',
        '''    def _provision_reissue_payment_method(self, state, etag, event=None):
        if state.get("flow") != "payment" or state["stage"] != "selecting_fields":
            return None
        steps = self._flow_config(state)["steps"]
        index = state["step_index"]
        if not (0 <= index < len(steps) and steps[index]["key"] == "forma_pagamento"):
            return None
        # Never interpret a stale account option as a product on the next step.
        if event:
            self._mark_processed(state, event["message_id"])
        state["options"] = []
        state.pop("option_pagination", None)
        return self._prompt_next_or_summary(state, etag)

    def _provision_reissue_skipped_freight''')
    source = replace_once(source,
        '("IMOVEL", "IMÓVEL"), ("FORMA PGTO", "FORMA DE PAGAMENTO"),',
        '("IMOVEL", "IMÓVEL"),')
    source = replace_once(source, '''        keys = (
            ("data_vencimento_pagamento","📅 DATA DE VENCIMENTO"),
            ("fornecedor_pagamento","👤 FORNECEDOR"),
            ("filial_pagamento","🏢 FILIAL"), ("imovel_pagamento","🏠 IMÓVEL"),
            ("forma_pagamento","💳 FORMA DE PAGAMENTO"),
            ("tem_observacao_pagamento","📝 OBSERVAÇÃO"),
        )''', '''        # Keep the existing IDs for choices on open clients.
        fields = (
            (2, "data_vencimento_pagamento", "📅 DATA DE VENCIMENTO"),
            (3, "fornecedor_pagamento", "👤 FORNECEDOR"),
            (4, "filial_pagamento", "🏢 FILIAL"),
            (5, "imovel_pagamento", "🏠 IMÓVEL"),
            (7, "tem_observacao_pagamento", "📝 OBSERVAÇÃO"),
        )''')
    source = replace_once(source, 'for i,(key,label) in enumerate(keys,2)]}',
        'for i,key,label in fields]}')
    source = replace_once(source, '''    def _provision_snapshot(self, state):
        self._provision_first_freight_only(state)
        self._apply_fixed_fields(state)
        self._apply_derived_fields(state)
''', '''    @staticmethod
    def _provision_blank_payment_method(snapshot):
        fields = snapshot["fields"]
        fields.pop("FORMA PGTO", None)
        fields["FORMAPGTO"] = ""
        for key in ("answers", "selections"):
            snapshot.get(key, {}).pop("forma_pagamento", None)
        display = snapshot.get("display_values", {})
        display.pop("FORMAPGTO", None)
        display.pop("FORMA PGTO", None)

    def _provision_snapshot(self, state):
        self._provision_first_freight_only(state)
        self._apply_fixed_fields(state)
        self._apply_derived_fields(state)
        self._provision_blank_payment_method(state)
''')
    source = replace_once(source, '''        step = self._provision_question(state)
        selected = resolve_option(event.get("reply_id") or event.get("text") or "",
                                  state["options"], step["key"])
''', '''        step = self._provision_question(state)
        options = (step["source"]["options"] if state["stage"] == "choosing_provision_variation"
                   else state["options"])
        selected = resolve_option(event.get("reply_id") or event.get("text") or "",
                                  options, step["key"])
''')
    return replace_once(source,
        '            parent_fields = provision_parent_fields(lines, state.get("provision_reference_supplier"))',
        '            for line in lines:\n'
        '                self._provision_blank_payment_method(line)\n'
        '            parent_fields = provision_parent_fields(lines, state.get("provision_reference_supplier"))')


def change_workflow(source):
    source = replace_once(source,
        '        provision_result = self._provision_reissue_skipped_freight(state, etag)\n',
        '        provision_result = self._provision_reissue_payment_method(state, etag)\n'
        '        if provision_result is None:\n'
        '            provision_result = self._provision_reissue_skipped_freight(state, etag)\n')
    source = replace_once(source,
        '        provision_result = self._provision_reissue_skipped_freight(state, etag, event)\n',
        '        provision_result = self._provision_reissue_payment_method(state, etag, event)\n'
        '        if provision_result is None:\n'
        '            provision_result = self._provision_reissue_skipped_freight(state, etag, event)\n')
    source = replace_once(source, '''            if option_next and state.get("option_pagination"):
                self._mark_processed(state, message_id)
''', '''            if option_next and state.get("option_pagination"):
                provision_result = self._provision_reissue_payment_method(state, etag, event)
                if provision_result is not None:
                    return provision_result
                self._mark_processed(state, message_id)
''')
    source = replace_once(source, '''        snapshot.setdefault("answers", {})
        flow = self._flow_config(snapshot)
''', '''        snapshot.setdefault("answers", {})
        if snapshot.get("flow") == "payment" and not snapshot.get("provision_commit"):
            self._provision_blank_payment_method(snapshot)
        flow = self._flow_config(snapshot)
''')
    return replace_once(source, '''        self._provision_prepare_discount_edit(state)
        target_index = int(selected["value"])
        steps = self._flow_config(state)["steps"]
        steps = document_batch.edit_steps(self, state, steps)
        edited_step = steps[target_index]
''', '''        target_index = int(selected["value"])
        steps = self._flow_config(state)["steps"]
        steps = document_batch.edit_steps(self, state, steps)
        edited_step = steps[target_index]
        if state.get("flow") == "payment" and edited_step["key"] == "forma_pagamento":
            return self._prompt_edit_field(state, etag)
        self._provision_prepare_discount_edit(state)
''')


def change_preview(source):
    return replace_once(source,
        '                "paymentMethod": _display(fields, display, "FORMAPGTO", "FORMA PGTO"),',
        '                "paymentMethod": (\n'
        '                    _display(fields, display, "FORMAPGTO", "FORMA PGTO")\n'
        '                    if state.get("provision_commit") or state.get("stage") == "completed"\n'
        '                    else "Em branco"\n'
        '                ),')


CHANGES = {
    "worker/workflow_config.json": change_config,
    "worker/payment_provision_flow.py": change_provision,
    "worker/workflow.py": change_workflow,
    "worker/payment_provision_group.py": change_preview,
}


def change(relative, data):
    # Leave line endings and all untouched flow definitions as found.
    source = data.decode("utf-8")
    newline = "\r\n" if "\r\n" in source else "\n"
    changed = CHANGES[relative](source.replace(newline, "\n"))
    return changed.replace("\n", newline).encode("utf-8")

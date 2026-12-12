"""Apply the DDA entry point to an isolated copy of the shared workflow."""
from pathlib import Path
import shutil
import sys


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise RuntimeError(f"Workflow anchor drift: {before.splitlines()[0]}")
    return source.replace(before, after, 1)


def workflow(source):
    for prefix, provision_import in ((".", "from . import dda_provision_start"), ("", "import dda_provision_start")):
        previous = f"    from {prefix}payment_provision_flow import PaymentProvisionFlow, PROVISION_STAGES, PROVISION_STATE_KEYS\n"
        source = replace_once(source, previous, previous + f"    {provision_import}\n")
    source = replace_once(source, '''        if _is_retired_hr_context(state):
            return self._leave_retired_hr_context(state, etag, event)
        reply = str(event.get("reply_id") or "").strip().lower()
''', '''        if (event["kind"] == "text"
                and str(event.get("reply_id") or "").startswith(dda_provision_start.PREFIX)):
            return dda_provision_start.start(self, event, key, state, etag)
        if _is_retired_hr_context(state):
            return self._leave_retired_hr_context(state, etag, event)
        reply = str(event.get("reply_id") or "").strip().lower()
''')
    source = replace_once(source, '''            return self.config["sharepoint"]["payment_flow"]
''', '''            return dda_provision_start.flow_config(
                self.config["sharepoint"], state.get(dda_provision_start.SOURCE))
''')
    source = replace_once(source, '''        for provision_key in PROVISION_STATE_KEYS:
            state.pop(provision_key, None)
''', '''        for provision_key in PROVISION_STATE_KEYS:
            state.pop(provision_key, None)
        if selected.get(dda_provision_start.SOURCE):
            state[dda_provision_start.SOURCE] = selected[dda_provision_start.SOURCE]
''')
    source = replace_once(source, '''            return self._prompt_provision_question(state, etag, "choosing_provision_type")
''', '''            if state.get(dda_provision_start.SOURCE):
                state["answers"]["tipo_provisao_pagamento"] = "MULTIPLOS"
            else:
                return self._prompt_provision_question(state, etag, "choosing_provision_type")
''')
    source = replace_once(source, '''        return self._rank_settlement_payment_method_options(state, step, normalized)
''', '''        normalized = dda_provision_start.recommend(self.sharepoint, state, step, normalized)
        return self._rank_settlement_payment_method_options(state, step, normalized)
''')
    return replace_once(source, '''            result.append(item)
        return result

    def _handle_date_reply''', '''            result.append(item)
        return dda_provision_start.due_presets(state, step, result)

    def _handle_date_reply''')


def provision_flow(source):
    source = replace_once(source, '''    "editing_provision_line_index", "provision_line_edit_return",
)
''', '''    "editing_provision_line_index", "provision_line_edit_return",
    "dda_provision_source",
)
''')
    return replace_once(source, '''        changes = self._provision_variation_changes(state)
''', '''        if state.get("dda_provision_source"):
            fields += ((8, "etapa_pagamento_dda", "ETAPA"),)
        changes = self._provision_variation_changes(state)
''')


def apply(runtime):
    worker = runtime / "worker"
    changes = {}
    for name, transform in (("workflow.py", workflow), ("payment_provision_flow.py", provision_flow)):
        path = worker / name
        result = transform(path.read_bytes().decode("utf-8"))
        compile(result, name, "exec")
        changes[path] = result
    module = Path(__file__).with_name("dda_provision_start.py")
    compile(module.read_bytes(), module.name, "exec")
    shutil.copyfile(module, worker / module.name)
    for path, candidate in changes.items():
        path.write_bytes(candidate.encode("utf-8"))


if __name__ == "__main__":
    apply(Path(sys.argv[1]))

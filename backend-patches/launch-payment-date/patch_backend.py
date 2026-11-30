"""Apply the payment date rule to the private workflow sources."""

import argparse
import json
from pathlib import Path


OLD_DATE_STEP = "data_pgto_previsto_lancamento"


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"Expected one source anchor: {old.strip().splitlines()[0]}")
    return source.replace(old, new, 1)


def change_config(source):
    flow = json.loads(source)["sharepoint"]["launch_flow"]
    old_step = next(step for step in flow["steps"] if step["key"] == OLD_DATE_STEP)
    if old_step["target_field"] != "DATA PGTO PREVISTO" or "when" in old_step:
        raise ValueError("Unexpected planned payment date step")
    # The persisted step index and edit option ID must continue to point here.
    source = replace_once(source, f'          "key": "{OLD_DATE_STEP}",\n',
        f'          "key": "{OLD_DATE_STEP}",\n'
        '          "when": {"any": []},\n'
        '          "editable": false,\n')
    status = next(item for item in flow["derived_fields"] if item["target_field"] == "CONCLUÍDO")
    status_anchor = json.dumps(status, indent=2, ensure_ascii=False).replace("\n", "\n        ")
    return replace_once(source, status_anchor, '''{
          "target_field": "DATA PGTO PREVISTO",
          "calculation": "copy_value",
          "operand": "DATA PGTO EFETUADO"
        },
        {
          "target_field": "CONCLUÍDO",
          "rules": [
            {
              "when": {
                "field": "DATA PGTO EFETUADO",
                "is_blank": false
              },
              "value": "PEDIDO FINALIZADO"
            }
          ]
        }''')


def change_workflow(source):
    source = replace_once(source, '''    def _apply_derived_fields(self, state: dict) -> None:
        context = self._context(state)
''', '''    @staticmethod
    def _launch_dates_frozen(state: dict) -> bool:
        # Previously submitted payloads can already exist in SharePoint.
        return (
            has_cash_checkpoint(state)
            or state.get("stage") in {"notifying", "completed"}
            or (state.get("stage") in {"committing", "submission_failed"}
                and not state.get("launch_payment_date_version"))
        )

    def _apply_derived_fields(self, state: dict) -> None:
        if state.get("flow") == "launch" and self._launch_dates_frozen(state):
            return
        context = self._context(state)
''')
    start = source.index("    def _handle_step_reply(")
    end = source.index("    def _send_payment_settlement_relink_password_prompt(", start)
    reply = replace_once(source[start:end], '''        previous_index = state["step_index"]
''', f'''        previous_index = state["step_index"]
        if state.get("flow") == "launch":
            steps = self._flow_config(state)["steps"]
            if 0 <= previous_index < len(steps) and steps[previous_index]["key"] == "{OLD_DATE_STEP}":
                self._mark_processed(state, event["message_id"])
                state["options"] = []
                state.pop("option_pagination", None)
                return self._prompt_next_or_summary(state, etag)
''')
    source = source[:start] + reply + source[end:]
    source = replace_once(source, '''    def _current_launch_line_snapshot(self, state: dict) -> dict:
''', '''    def _apply_launch_lines_derived_fields(self, state: dict) -> None:
        if self._launch_dates_frozen(state):
            return
        for line in state.get("launch_lines", []):
            self._apply_derived_fields({**line, "flow": "launch"})

    def _current_launch_line_snapshot(self, state: dict) -> dict:
''')
    # Keep all the other IDs stable for open variation menus.
    source = replace_once(source, '''            for option_id, key in enumerate(self._launch_variation_keys(), start=2)
''', f'''            for option_id, key in enumerate(self._launch_variation_keys(), start=2)
            if key != "{OLD_DATE_STEP}"
''')
    source = replace_once(source, '''        selected = resolve_option(
            raw_reply, state["options"], "variacao_linha_lancamento"
        )
''', '''        state["options"] = self._launch_variation_options(state)
        selected = resolve_option(
            raw_reply, state["options"], "variacao_linha_lancamento"
        )
''')
    source = replace_once(source, '''        if state.get("flow") == "launch" and state.get("launch_lines"):
            return self._multiple_launch_summary_rows(state)
''', '''        if state.get("flow") == "launch":
            if state.get("launch_lines"):
                return self._multiple_launch_summary_rows(state)
            self._apply_derived_fields(state)
''')
    source = replace_once(source, '''    def _multiple_launch_summary_rows(self, state: dict) -> list[dict]:
''', '''    def _multiple_launch_summary_rows(self, state: dict) -> list[dict]:
        self._apply_launch_lines_derived_fields(state)
''')
    source = replace_once(source, '''            state["stage"] = "committing"
            etag = self._save(state, etag)
            return self._commit(state, etag)
        if command in {"editar", "confirm_edit"}:
''', '''            if state.get("flow") in {"launch", "payment_settlement"}:
                state["launch_payment_date_version"] = 1
            state["stage"] = "committing"
            etag = self._save(state, etag)
            return self._commit(state, etag)
        if command in {"editar", "confirm_edit"}:
''')
    source = replace_once(source, '''        selected = resolve_option(raw_reply, state["options"], "edit_field")
''', f'''        if state.get("flow") == "launch":
            retired_index = self._launch_step_index(state, "{OLD_DATE_STEP}")
            state["options"] = [item for item in state["options"] if item["value"] != retired_index]
        selected = resolve_option(raw_reply, state["options"], "edit_field")
''')
    source = replace_once(source, '''    def _commit_multiple_launch(
        self, state: dict, etag: str | None, flow: dict
    ) -> dict:
''', '''    def _commit_multiple_launch(
        self, state: dict, etag: str | None, flow: dict
    ) -> dict:
        self._apply_launch_lines_derived_fields(state)
''')
    source = replace_once(source, '''    def _send_next_option_page(
        self, state: dict, etag: str | None
    ) -> dict:
        pagination = state.get("option_pagination") or {}
''', f'''    def _send_next_option_page(
        self, state: dict, etag: str | None
    ) -> dict:
        pagination = state.get("option_pagination") or {{}}
        if state.get("flow") == "launch":
            reissue = {{
                "edit_field": self._prompt_edit_field,
                "variacao_linha_lancamento": self._prompt_launch_line_variations,
            }}.get((pagination.get("step") or {{}}).get("key"))
            if reissue:
                retired_index = self._launch_step_index(state, "{OLD_DATE_STEP}")
                if any(item.get("value") == retired_index for item in pagination.get("options", [])):
                    return reissue(state, etag)
''')
    source = replace_once(source,
        '                    "DATA PGTO PREVISTO": context["DATA PREVISTO PGTO"],\n',
        '                    "DATA PGTO PREVISTO": context["DATA PGTO EFETUADO"],\n')
    return replace_once(source, '''                launch_id = self.sharepoint.ensure_item(
                    f"WA-BAIXA-LANCAMENTO-{state['batch_id']}",
                    launch_fields,
                    target_list="LANCAMENTOS",
                    idempotency_field="__PowerAppsId__",
                    merge_existing=False,
                )
''', '''                launch_token = f"WA-BAIXA-LANCAMENTO-{state['batch_id']}"
                launch_id = None
                planned = "DATA PGTO PREVISTO"
                due = context["DATA PREVISTO PGTO"]
                if (not state.get("launch_payment_date_version")
                        and self._selection_date_key(due) != self._selection_date_key(launch_fields[planned])):
                    existing = self.sharepoint._find_item(launch_token, "LANCAMENTOS", "__PowerAppsId__")
                    if existing:
                        launch_id = existing["Id"]
                        recorded = self.sharepoint.get_item_fields(launch_id, [planned], "LANCAMENTOS")
                        # Allow an older posted launch to verify in place on retry.
                        if self.sharepoint._same_sharepoint_value(
                            recorded.get(planned), self._selection_date_key(due), field_type="DateTime"
                        ):
                            launch_fields[planned] = due
                if launch_id is None:
                    launch_id = self.sharepoint.ensure_item(
                        launch_token,
                        launch_fields,
                        target_list="LANCAMENTOS",
                        idempotency_field="__PowerAppsId__",
                        merge_existing=False,
                    )
''')


CHANGES = {
    "worker/workflow.py": change_workflow,
    "worker/workflow_config.json": change_config,
}


def change(relative, data):
    source = data.decode("utf-8")
    newline = "\r\n" if "\r\n" in source else "\n"
    changed = CHANGES[relative](source.replace(newline, "\n"))
    return changed.replace("\n", newline).encode("utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    for relative in CHANGES:
        output = args.candidate / relative
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(change(relative, (args.source / relative).read_bytes()))

"""Set Bernardo as the default payment responsible in recurring expenses."""

import json


def patch(relative, source):
    if relative == "worker/workflow_config.json":
        anchor = b'''          "key": "responsavel_despesa_recorrente",
          "kind": "selection",
          "target_field": "RESPONSAVEL LOCACAO",
'''
        replacement = anchor + b'''          "when": {"any": []},
          "default_value": "BERNARDO",
          "default_display_value": "BERNARDO",
          "editable": false,
'''
        # Keep the hidden step at its original index for saved drafts.
        candidate = replace_once(source, anchor, replacement)
        json.loads(candidate)
        return candidate
    if relative == "worker/workflow.py":
        anchor = b'''            state.get("flow") == "construction_stage_demonstrative_create"
            and state["step_index"] != previous_index
'''
        replacement = b'''            state.get("flow") in {"construction_stage_demonstrative_create", "recurring_expense"}
            and state["step_index"] != previous_index
'''
        candidate = replace_once(source, anchor, replacement)
        compile(candidate, relative, "exec")
        return candidate
    raise ValueError(f"Unexpected source: {relative}")


def replace_once(source, anchor, replacement):
    if b"\r\n" in source:
        anchor = anchor.replace(b"\n", b"\r\n")
        replacement = replacement.replace(b"\n", b"\r\n")
    if source.count(anchor) != 1 or replacement in source:
        raise ValueError(f"Expected one unmodified recurring expense anchor: {anchor!r}")
    return source.replace(anchor, replacement, 1)

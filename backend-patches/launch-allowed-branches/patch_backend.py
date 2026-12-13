"""Remove two branch choices from the shared launch workflow."""

from pathlib import Path
import sys


def patch_workflow(source: str) -> str:
    edits = (
        (
            '    def _selection_options(self, state: dict, step: dict) -> list[dict]:\n',
            '''    @staticmethod
    def _restricted_launch_branch_step(state: dict, step: dict) -> bool:
        return state.get("flow") == "launch" and step.get("key") in {
            "filial_lancamento", "filial_padrao_fornecedor_lancamento",
        }

    def _allowed_launch_branch_options(self, options: list[dict]) -> list[dict]:
        return [
            option for option in options
            if self._launch_branch_code(option.get("value")) not in {"003", "999"}
        ]

    def _selection_options(self, state: dict, step: dict) -> list[dict]:
''',
        ),
        (
            '            normalized = self._allowed_provision_branch_options(normalized)\n',
            '''            normalized = self._allowed_provision_branch_options(normalized)
        if self._restricted_launch_branch_step(state, step):
            normalized = self._allowed_launch_branch_options(normalized)
''',
        ),
        (
            '        if (refresh_descriptions\n',
            '''        if self._restricted_launch_branch_step(state, step):
            state["options"] = self._allowed_launch_branch_options(state.get("options", []))
        if (refresh_descriptions
''',
        ),
        (
            '''        edit_step = self._launch_supplier_branch_edit_step(state)
        selected = resolve_option(
''',
            '''        edit_step = self._launch_supplier_branch_edit_step(state)
        state["options"] = self._allowed_launch_branch_options(state.get("options", []))
        selected = resolve_option(
''',
        ),
        (
            '        options = copy.deepcopy(pagination.get("options") or [])\n',
            '''        options = copy.deepcopy(pagination.get("options") or [])
        if self._restricted_launch_branch_step(state, step):
            # Saved pages may still contain choices from before the restriction.
            options = self._allowed_launch_branch_options(options)
            pagination["options"] = copy.deepcopy(options)
''',
        ),
    )
    for before, after in edits:
        if source.count(before) != 1:
            raise ValueError(f"Expected one workflow anchor: {before.strip().splitlines()[0]}")
        source = source.replace(before, after, 1)
    return source


if __name__ == "__main__":
    source_path, candidate_path = map(Path, sys.argv[1:])
    candidate = patch_workflow(source_path.read_text(encoding="utf-8"))
    compile(candidate, str(candidate_path), "exec")
    candidate_path.write_text(candidate, encoding="utf-8")

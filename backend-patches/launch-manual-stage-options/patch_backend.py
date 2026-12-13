"""Limit the manual launch stage selector in the shared worker."""

from pathlib import Path
import sys


def patch_workflow(source: str) -> str:
    edits = (
        (
            "    def _selection_options(self, state: dict, step: dict) -> list[dict]:\n",
            '''    @staticmethod
    def _manual_launch_stage_step(state: dict, step: dict) -> bool:
        return state.get("flow") == "launch" and step.get("key") == "etapa_lancamento"

    @staticmethod
    def _manual_launch_stage_options(options: list[dict]) -> list[dict]:
        return [
            option for option in options
            if normalize_text(str(option.get("value") or "")) != "depreciacao e amortizacao"
        ]

    def _selection_options(self, state: dict, step: dict) -> list[dict]:
''',
        ),
        (
            '            normalized = self._allowed_launch_branch_options(normalized)\n',
            '''            normalized = self._allowed_launch_branch_options(normalized)
        if self._manual_launch_stage_step(state, step):
            normalized = self._manual_launch_stage_options(normalized)
''',
        ),
        (
            '            state["options"] = self._allowed_launch_branch_options(state.get("options", []))\n',
            '''            state["options"] = self._allowed_launch_branch_options(state.get("options", []))
        if self._manual_launch_stage_step(state, step):
            state["options"] = self._manual_launch_stage_options(state.get("options", []))
''',
        ),
        (
            '        options = document_batch.order_document_type_options(self, state, step, options)\n',
            '''        if self._manual_launch_stage_step(state, step):
            allowed = self._manual_launch_stage_options(options)
            if len(allowed) != len(options):
                options = allowed
                pagination.update(options=copy.deepcopy(options), offset=0)
                pagination.pop("previous_offsets", None)
            state["options"] = self._manual_launch_stage_options(state.get("options", []))
        options = document_batch.order_document_type_options(self, state, step, options)
''',
        ),
    )
    for before, after in edits:
        if source.count(before) != 1:
            raise ValueError(f"Expected one workflow anchor: {before.strip()}")
        source = source.replace(before, after, 1)
    return source


if __name__ == "__main__":
    source_path, candidate_path = map(Path, sys.argv[1:])
    candidate = patch_workflow(source_path.read_text(encoding="utf-8"))
    compile(candidate, str(candidate_path), "exec")
    candidate_path.write_text(candidate, encoding="utf-8")

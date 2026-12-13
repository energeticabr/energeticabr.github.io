"""Add backward navigation to the launch stage selector in the shared worker."""

from pathlib import Path
import sys


def patch_workflow(source: str) -> str:
    edits = (
        (
            'OPTION_NEXT_TITLE = "➡️ VER OUTRAS OPÇÕES"\n',
            '''OPTION_NEXT_TITLE = "➡️ VER OUTRAS OPÇÕES"
LAUNCH_STAGE_PREVIOUS_PREFIX = "option_previous:etapa_lancamento:"
LAUNCH_STAGE_PREVIOUS_TITLE = "⬅️ VER AS OPÇÕES ANTERIORES"
''',
        ),
        (
            '            option_next = self._is_option_next(reply)\n',
            '''            option_next = self._is_option_next(reply)
            launch_stage_previous = str(event.get("reply_id") or "").startswith(LAUNCH_STAGE_PREVIOUS_PREFIX)
''',
        ),
        (
            '                    or option_next\n                    or embedded_return_flow_menu\n',
            '                    or option_next\n                    or launch_stage_previous\n                    or embedded_return_flow_menu\n',
        ),
        (
            '            if option_next and state.get("option_pagination"):\n',
            '''            if launch_stage_previous:
                pagination = state.get("option_pagination") or {}
                offset = pagination.get("offset", 0)
                if (self._is_launch_stage_pagination(state, pagination) and offset > 0
                        and reply == f"{LAUNCH_STAGE_PREVIOUS_PREFIX}{offset}"):
                    self._mark_processed(state, message_id)
                    previous_offsets = pagination.get("previous_offsets") or []
                    pagination["offset"] = previous_offsets[-1] if previous_offsets else 0
                    pagination["previous_offsets"] = previous_offsets[:-1]
                    self._emit_option_page(state)
                    etag = self._save(state, etag)
                    return {"status": "previous_option_page", "batch_id": state.get("batch_id"), "etag": etag}
                return {"status": "stale_option_page", "batch_id": state.get("batch_id")}
            if option_next and state.get("option_pagination"):
''',
        ),
        (
            '        offset: int,\n    ) -> tuple[list[dict], dict]:\n',
            '        offset: int,\n        *,\n        allow_previous: bool = False,\n    ) -> tuple[list[dict], dict]:\n',
        ),
        (
            '        base_controls = [*terminal_controls, *navigation_controls]\n',
            '''        previous_controls = []
        if allow_previous and 0 < safe_offset < len(regular):
            reply = f"{LAUNCH_STAGE_PREVIOUS_PREFIX}{safe_offset}"
            previous_controls.append({
                "id": reply,
                "title": LAUNCH_STAGE_PREVIOUS_TITLE,
                "value": reply,
                "terminal_option": True,
            })
        base_controls = [*terminal_controls, *previous_controls, *navigation_controls]
''',
        ),
        (
            '''        controls = [
            *terminal_controls,
            *next_control,
            *navigation_controls,
''',
            '''        controls = [
            *terminal_controls,
            *previous_controls,
            *next_control,
            *navigation_controls,
''',
        ),
        (
            '            controls = [*next_control, *navigation_controls]\n',
            '            controls = [*previous_controls, *next_control, *navigation_controls]\n',
        ),
        (
            '    def _emit_option_page(self, state: dict) -> None:\n',
            '''    @staticmethod
    def _is_launch_stage_pagination(state: dict, pagination: dict) -> bool:
        return (state.get("phone_number_id") == "portal-admin"
                and state.get("flow") == "launch"
                and state.get("stage") == "selecting_fields"
                and (pagination.get("step") or {}).get("key") == "etapa_lancamento"
                and not pagination.get("filtered"))

    def _emit_option_page(self, state: dict) -> None:
''',
        ),
        (
            '            pagination.get("offset", 0),\n        )\n        pagination["offset"]',
            '''            pagination.get("offset", 0),
            allow_previous=self._is_launch_stage_pagination(state, pagination),
        )
        pagination["offset"]''',
        ),
        (
            '        pagination["offset"] = next_offset\n',
            '''        if self._is_launch_stage_pagination(state, pagination):
            pagination.setdefault("previous_offsets", []).append(current_offset)
        pagination["offset"] = next_offset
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

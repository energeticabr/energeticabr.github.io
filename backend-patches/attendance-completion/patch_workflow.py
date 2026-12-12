"""Require an unscoped pending-attendance read before completing validation."""
from pathlib import Path
import sys


def patch_workflow(source):
    changes = [
        (
            '''    def _send_pending_attendance_dates(self, state: dict) -> None:
        options = self._pending_attendance_date_options()''',
            '''    def _send_pending_attendance_dates(
        self, state: dict, *, options: list[dict] | None = None
    ) -> None:
        if options is None:
            options = self._pending_attendance_date_options()''',
        ),
        (
            '''        if pending_origin:
            state["flow"] = None
            result = self._pending_attendance_return_to_records(state, etag)
            return {**result, "updated_count": count}''',
            '''        if pending_origin:
            state["flow"] = None
            result = self._pending_attendance_return_to_records(
                state, etag, submitted_count=count
            )
            return {**result, "updated_count": count}''',
        ),
        (
            '''    def _pending_attendance_return_to_records(
        self, state: dict, etag: str | None
    ) -> dict:''',
            '''    def _has_pending_attendance_on_any_date(self) -> bool:
        record_step = self._attendance_validation_config()["steps"][1]
        source = record_step["source"]
        status_filters = [
            item for item in source.get("filters", [])
            if item.get("field") == "PRESENCA" and item.get("equals") == "PENDENTE"
        ]
        if len(status_filters) != 1:
            raise ValueError("Filtro de presenças pendentes indisponível.")
        pending = self.sharepoint.get_options({
            **record_step,
            "source": {
                "type": "sharepoint_list",
                "list": source["list"],
                "id_field": "Id",
                "label_field": "Id",
                "value_field": "Id",
                "filters": status_filters,
                "top": 100,
                "fetch_all_pages": True,
            },
        }, {})
        if not isinstance(pending, list):
            raise ValueError("A consulta de presenças pendentes retornou um resultado inválido.")
        return bool(pending)

    def _pending_attendance_return_to_records(
        self, state: dict, etag: str | None, *, submitted_count: int = 0
    ) -> dict:''',
        ),
        (
            '''        state["options"] = []
        result = self._prompt_next_or_summary(state, etag)
        return {**result, "status": "attendance_batch_completed", "updated_count": count}''',
            '''        state["options"] = []
        result = self._prompt_next_or_summary(
            state, etag, submitted_attendance_ids={str(item_id) for item_id in completed}
        )
        if result["status"] in {"awaiting_pending_attendance_date", "pending_attendance_completed"}:
            return {**result, "updated_count": count}
        return {**result, "status": "attendance_batch_completed", "updated_count": count}''',
        ),
        (
            '''    def _prompt_next_or_summary(self, state: dict, etag: str | None) -> dict:''',
            '''    def _prompt_next_or_summary(
        self, state: dict, etag: str | None, *,
        submitted_attendance_ids: set[str] | None = None,
    ) -> dict:''',
        ),
        (
            '''            only_terminal_options = bool(state["options"]) and all(''',
            '''            if submitted_attendance_ids and step.get("key") == "registro_presenca_pendente":
                state["options"] = [
                    option for option in state["options"]
                    if str(option.get("value")) not in submitted_attendance_ids
                ]
                if not any(not option.get("terminal_option") for option in state["options"]):
                    return self._pending_attendance_after_day(
                        state, etag, submitted_count=len(submitted_attendance_ids)
                    )
            only_terminal_options = bool(state["options"]) and all(''',
        ),
        (
            '''        if not record_options:
            # Depois de apontar o último fornecedor da data, a lista daquela
            # data deixa de ter opções. Volte ao seletor de datas para que o
            # usuário possa continuar em outro dia pendente.
            self._send_pending_attendance_validation_report(state)
            date_options = self._pending_attendance_date_options()
            if not date_options:
                return self._pending_attendance_finish_and_return_to_menu(
                    state, etag
                )
            state["stage"] = PENDING_ATTENDANCE_DATE_STAGE
            state["flow"] = None
            state["pending_attendance_date_value"] = None
            state.pop("pending_attendance_open_record_id", None)
            state.pop("pending_attendance_record_options", None)
            state["options"] = []
            self._send_pending_attendance_dates(state)
            etag = self._save(state, etag)
            return {
                "status": "awaiting_pending_attendance_date",
                "batch_id": state["batch_id"],
                "etag": etag,
            }
        state["stage"] = PENDING_ATTENDANCE_RECORD_STAGE
        state["options"] = []
        self._send_pending_attendance_records(state, options=record_options)
        etag = self._save(state, etag)
        return {
            "status": "awaiting_pending_attendance_record",
            "batch_id": state["batch_id"],
            "etag": etag,
        }''',
            '''        if not record_options:
            self._send_pending_attendance_validation_report(state)
            return self._pending_attendance_after_day(
                state, etag, submitted_count=submitted_count
            )
        state["stage"] = PENDING_ATTENDANCE_RECORD_STAGE
        state["options"] = []
        self._send_pending_attendance_records(state, options=record_options)
        etag = self._save(state, etag)
        return {
            "status": "awaiting_pending_attendance_record",
            "batch_id": state["batch_id"],
            "etag": etag,
        }

    def _pending_attendance_after_day(
        self, state: dict, etag: str | None, *, submitted_count: int
    ) -> dict:
        date_options = self._pending_attendance_date_options()
        if not date_options:
            try:
                has_pending = self._has_pending_attendance_on_any_date()
            except Exception:
                self._send_text(
                    state,
                    "⚠️ NÃO FOI POSSÍVEL CONFERIR AS PRESENÇAS PENDENTES DE TODAS AS DATAS.",
                )
            else:
                if not has_pending:
                    return self._pending_attendance_finish_and_return_to_menu(
                        state, etag, submitted_count=submitted_count
                    )
                self._send_text(
                    state,
                    "⚠️ AINDA HÁ PRESENÇAS PENDENTES SEM DATA DISPONÍVEL PARA SELEÇÃO.",
                )
        state["stage"] = PENDING_ATTENDANCE_DATE_STAGE
        state["flow"] = None
        state["pending_attendance_date_value"] = None
        state.pop("pending_attendance_open_record_id", None)
        state.pop("pending_attendance_record_options", None)
        state["options"] = []
        self._send_pending_attendance_dates(state, options=date_options)
        etag = self._save(state, etag)
        return {
            "status": "awaiting_pending_attendance_date",
            "batch_id": state["batch_id"],
            "etag": etag,
        }''',
        ),
        (
            '''    def _pending_attendance_finish_and_return_to_menu(
        self, state: dict, etag: str | None
    ) -> dict:''',
            '''    def _pending_attendance_finish_and_return_to_menu(
        self, state: dict, etag: str | None, *, submitted_count: int
    ) -> dict:''',
        ),
        (
            '''            "status": "pending_attendance_completed",
            "batch_id": state["batch_id"],''',
            '''            "status": "pending_attendance_completed",
            "attendance_submitted_count": submitted_count,
            "batch_id": state["batch_id"],''',
        ),
        (
            '''        state["pending_attendance_quick"] = True
        return self._pending_attendance_return_to_records(state, etag)

    def _handle_pending_attendance_choice''',
            '''        state["pending_attendance_quick"] = True
        return self._pending_attendance_return_to_records(
            state, etag, submitted_count=1
        )

    def _handle_pending_attendance_choice''',
        ),
        (
            '''    def _prompt_remaining_attendance(
        self, state: dict, etag: str | None
    ) -> dict:''',
            '''    def _prompt_remaining_attendance(
        self, state: dict, etag: str | None, *, submitted_count: int = 0
    ) -> dict:''',
        ),
        (
            '''            result = self._pending_attendance_return_to_records(state, etag)
            return {**self._completion_result(state), **result}''',
            '''            result = self._pending_attendance_return_to_records(
                state, etag, submitted_count=submitted_count
            )
            return {**self._completion_result(state), **result}''',
        ),
        (
            '''            for _attempt in range(3):
                try:
                    return self._prompt_remaining_attendance(state, etag)''',
            '''            presence = normalize_text(str(state.get("fields", {}).get("PRESENCA") or ""))
            submitted_count = int(
                presence in {"presente", "ausente"}
                and state.get("submission_operation") != "attendance_delete"
            )
            for _attempt in range(3):
                try:
                    return self._prompt_remaining_attendance(
                        state, etag, submitted_count=submitted_count
                    )''',
        ),
        (
            '''            result = self._notify_completed(state, etag)
            return {**result, "updated_count": count}''',
            '''            result = self._notify_completed(state, etag)
            if result.get("attendance_submitted_count"):
                result["attendance_submitted_count"] = count
            return {**result, "updated_count": count}''',
        ),
    ]
    for before, after in changes:
        if source.count(before) != 1:
            raise ValueError(f"Workflow drift: {before}")
        source = source.replace(before, after, 1)
    compile(source, "workflow.py", "exec")
    return source


if __name__ == "__main__":
    original, candidate = map(Path, sys.argv[1:])
    newline = "\r\n" if b"\r\n" in original.read_bytes() else "\n"
    with candidate.open("x", encoding="utf-8", newline=newline) as output:
        output.write(patch_workflow(original.read_text(encoding="utf-8")))

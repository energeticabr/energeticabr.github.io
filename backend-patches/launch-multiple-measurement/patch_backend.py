"""Route measurement contractors before the payroll selection in a launch batch."""


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise RuntimeError('Unexpected workflow baseline: ' + before[:80])
    return source.replace(before, after, 1)


def workflow(data):
    source = data.decode('utf-8')
    before = '''    def _send_launch_payroll_entry_selection(
'''
    after = '''    def _start_launch_multiple_measurements(self, state, etag, entries, *, after_selection=False):
        if state.get("flow") != "launch":
            return None
        if __package__:
            from .launch_gallery import LaunchGalleryService
            from .payroll_pending import populated, supplier_payroll_role
        else:
            from launch_gallery import LaunchGalleryService
            from payroll_pending import populated, supplier_payroll_role

        gallery = LaunchGalleryService(self)
        measurements, remaining = [], []
        roles = {}
        for entry in entries:
            fields = entry.get("fields") or {}
            if (entry.get("eligible") and not entry.get("payroll_supplier")
                    and fields.get("DATA PGTO EFETUADO") and fields.get("FORNECEDOR")
                    and fields.get("FILIAL") and not any(
                        populated(fields.get(key)) for key in
                        ("CONTRATO", "MEDICAOPARCIAL", "IDFOLHA", "VINCULOEMPREITEIROS")
                    )):
                supplier = self._launch_payroll_sheet_supplier(entry)
                try:
                    if supplier not in roles:
                        roles[supplier] = supplier_payroll_role(gallery, supplier)
                    if not roles[supplier] and self._launch_direct_measurement_options(entry):
                        measurements.append(copy.deepcopy(entry))
                        continue
                except Exception:
                    # Keep the established role/catalog error handling available on selection.
                    pass
            remaining.append(entry)
        if not measurements:
            return None

        pending = state["pending_launch_payroll"]
        pending["measurement_followup"] = {
            "remaining_entries": remaining, "after_selection": after_selection,
        }
        pending["selected_entries"] = measurements
        pending["sheet_entry_index"] = 0
        pending["measurement_link"] = {"index": 0, "direct": True, "offer": True}
        state["stage"] = LAUNCH_PAYROLL_SHEET_STAGE
        return self._prompt_launch_measurement_link(state, etag)

    def _advance_launch_multiple_measurements(self, state, etag, index):
        pending = state["pending_launch_payroll"]
        next_index = index + 1
        if next_index < len(pending["selected_entries"]):
            pending["sheet_entry_index"] = next_index
            pending["measurement_link"] = {"index": next_index, "direct": True, "offer": True}
            return self._prompt_launch_measurement_link(state, etag)

        followup = pending.pop("measurement_followup")
        remaining = followup["remaining_entries"]
        pending["selected_entries"] = remaining if followup["after_selection"] else []
        pending["sheet_entry_index"] = 0
        if not any(entry.get("eligible") for entry in remaining):
            return self._continue_launch_after_payroll(state, etag)
        if followup["after_selection"]:
            completion = self._complete_launch_if_payroll_role_missing(state, etag, remaining)
            if completion is not None:
                return completion
            return self._prompt_launch_payroll_sheet_for_current_supplier(state, etag)
        pending["entries"] = remaining
        pending["eligible_ids"] = [str(entry["item_id"]) for entry in remaining if entry.get("eligible")]
        return self._send_launch_payroll_entry_selection(state, etag)

    def _send_launch_payroll_entry_selection(
'''
    source = replace_once(source, before, after)
    source = replace_once(source, '''        self._enable_launch_payroll_order_supplier(state, pending)
        options = []
        has_allowances = False
''', '''        self._enable_launch_payroll_order_supplier(state, pending)
        if len(pending.get("entries") or []) > 1:
            measurement = self._start_launch_multiple_measurements(state, etag, pending["entries"])
            if measurement is not None:
                return measurement
        options = []
        has_allowances = False
''')
    source = replace_once(source, '''        completion = self._complete_launch_if_payroll_role_missing(state, etag, pending["selected_entries"])
''', '''        # A batch may already have been waiting at the old payroll checklist during a deployment.
        if len(pending.get("entries") or []) > 1:
            measurement = self._start_launch_multiple_measurements(
                state, etag, pending["selected_entries"], after_selection=True,
            )
            if measurement is not None:
                return measurement
        completion = self._complete_launch_if_payroll_role_missing(state, etag, pending["selected_entries"])
''')
    source = replace_once(source, '''                pending.pop("measurement_link")
                pending["decision"] = "medicao_recusada"
''', '''                pending.pop("measurement_link")
                if pending.get("measurement_followup"):
                    return self._advance_launch_multiple_measurements(state, etag, link["index"])
                pending["decision"] = "medicao_recusada"
''')
    source = replace_once(source, '''                    pending.pop("measurement_link")
                    if pending.pop("awaiting_shared_month", None):
''', '''                    pending.pop("measurement_link")
                    if pending.get("measurement_followup"):
                        return self._advance_launch_multiple_measurements(state, etag, link["index"])
                    if pending.pop("awaiting_shared_month", None):
''')
    return source.encode('utf-8')

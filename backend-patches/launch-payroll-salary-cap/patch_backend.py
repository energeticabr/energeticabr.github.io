"""Apply the salary-cap workflow at reviewed anchors in both backend roots."""
from pathlib import Path


ROOT = Path(__file__).resolve().parent


def replace_once(text, before, after):
    if text.count(before) != 1:
        raise RuntimeError("Unexpected backend anchor: " + before[:100])
    return text.replace(before, after, 1)


def workflow(data):
    text = data.decode("utf-8")
    start = text.index("    def _prompt_launch_payroll_type(")
    end = text.index("    def _record_launch_payroll_type(", start)
    section = text[start:end]
    imports = """        if __package__:
            from . import payroll_pending
        else:
            import payroll_pending
"""
    section = replace_once(section, '''        self, state: dict, etag: str | None
    ) -> dict:
''', '''        self, state: dict, etag: str | None
    ) -> dict:
''' + imports + '''        salary_prompt = payroll_pending.salary_prompt(self, state, etag)
        if salary_prompt is not None:
            return salary_prompt
''')
    section = replace_once(section, '''        if pending.get("allowance_retry"):
''', imports + '''        salary_reply = payroll_pending.salary_reply(self, event, state, etag)
        if salary_reply is not None:
            return salary_reply
        if pending.get("allowance_retry"):
''')
    section = replace_once(section, "    def _apply_launch_payroll_type(self, state, etag, selected_type):\n",
                           "    def _apply_launch_payroll_type(self, state, etag, selected_type, *, salary_approval=None):\n" + imports)
    section = replace_once(section, '''                    self._record_launch_payroll_type(state, entry, selected_type)
''', '''                    if payroll_pending.folded(selected_type) == "salario":
                        etag, prompt = payroll_pending.post_capped_salary(
                            self, state, etag, entry, selected_type, copy_launch_to_payroll, salary_approval)
                        if prompt is not None:
                            return prompt
                        salary_approval = None
                    else:
                        self._record_launch_payroll_type(state, entry, selected_type)
''')
    section = replace_once(section, '''                    if exc.code != "payroll_allocation_locked":
''', '''                    if pending.get("salary_cap_offer") or exc.code != "payroll_allocation_locked":
                        if exc.code.startswith("salary_") and not pending.get("salary_cap_offer"):
                            pending.pop("shared_type", None)
                            if shared:
                                pending["type_assignment_mode"] = "individual"
''')
    text = text[:start] + section + text[end:]
    text = replace_once(text, '''            guard = legacy_origin_write(LaunchGalleryService(self), str(payroll_fields["IDLANCAMENTO"]), token)
''', '''            guard = legacy_origin_write(
                LaunchGalleryService(self), str(payroll_fields["IDLANCAMENTO"]), token,
                reject_other=normalize_text(selected_type) == "salario")
''')
    result = text.encode("utf-8")
    compile(result, "workflow.py", "exec")
    return result


def payroll_pending(data):
    if b"SALARY_CAP_TYPE" in data:
        raise RuntimeError("Salary cap already installed")
    text = data.decode("utf-8")
    text = replace_once(text, "def legacy_origin_write(g, item_id, token, *, existing_row_id=None):",
                        "def legacy_origin_write(g, item_id, token, *, existing_row_id=None, reject_other=False):")
    text = replace_once(text, '''        if existing_row_id is not None and any(identifier(row.get("ID")) != existing_row_id for row in rows):
''', '''        if reject_other and any(row.get("Title") != token and populated(row.get("IDFOLHA")) for row in rows):
            fail("payroll_allocation_locked", "O lançamento já está vinculado a outra linha da folha.", 409)
        if existing_row_id is not None and any(identifier(row.get("ID")) != existing_row_id for row in rows):
''')
    result = text.rstrip().encode("utf-8") + b"\n\n\n" + (ROOT / "salary_cap.inc.py").read_bytes()
    compile(result, "payroll_pending.py", "exec")
    return result

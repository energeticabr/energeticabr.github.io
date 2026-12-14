"""Update the installed salary cap, preserving the chat and reservation logic."""
import json
from pathlib import Path
import sys


def patch_payroll_pending(data, brackets_path):
    text = data.decode("utf-8")
    brackets = json.loads(Path(brackets_path).read_text(encoding="utf-8"))
    helper = '''
EMPLOYEE_INSS_BRACKETS = {brackets}


def salary_after_employee_inss(gross, employee, end):
    from datetime import date, datetime

    employment = folded(employee.get("VINCULO"))
    if employment == "informal":
        return gross
    brackets = EMPLOYEE_INSS_BRACKETS.get(str(end.year))
    if employment != "clt" or not brackets:
        fail("salary_unavailable", "Confira o vínculo de RH e a tabela do INSS do empregado para a competência.", 409)
    admission_text = text(employee.get("DATAADMISSAO"))
    try:
        admission = (datetime.strptime(admission_text, "%d/%m/%Y").date()
                     if "/" in admission_text else date.fromisoformat(admission_text[:10]))
    except ValueError:
        fail("salary_unavailable", "Confira a data de admissão do funcionário no RH.", 409)
    if admission > end:
        fail("salary_unavailable", "A competência da folha é anterior à admissão do funcionário.", 409)

    days = end.day
    base = gross if admission <= end.replace(day=1) else (gross * (days - admission.day + 1) + days // 2) // days
    previous, withholding = 0, 0
    for limit, rate in brackets:
        width = max(0, min(base, limit) - previous)
        withholding += width * rate // 10_000
        previous = limit
    return gross - withholding


'''.format(brackets=repr(brackets)).lstrip()
    edits = (
        (
            'def supplier_payroll_role(g, supplier):\n    employee_fields = ("IDFORNECEDORORIGEM", "CARGO")',
            'def supplier_payroll_employee(g, supplier, extra_fields=()):\n'
            '    employee_fields = ("IDFORNECEDORORIGEM", "CARGO") + extra_fields',
        ),
        (
            '    return folded(employees[0].get("CARGO")) if employees else ""\n\n\n',
            '''    return employees[0] if employees else {}


def supplier_payroll_role(g, supplier):
    return folded(supplier_payroll_employee(g, supplier).get("CARGO"))


''' + helper,
        ),
        (
            '    role = supplier_payroll_role(g, supplier)\n',
            '    employee = supplier_payroll_employee(g, supplier, ("VINCULO", "DATAADMISSAO"))\n'
            '    role = folded(employee.get("CARGO"))\n',
        ),
        (
            '    return amount\n\n\ndef salary_legacy_amount',
            '    return salary_after_employee_inss(amount, employee, last_day)\n\n\ndef salary_legacy_amount',
        ),
    )
    for old, new in edits:
        if text.count(old) != 1:
            raise RuntimeError("Unexpected backend anchor: " + old)
        text = text.replace(old, new, 1)
    result = text.encode("utf-8")
    compile(result, "payroll_pending.py", "exec")
    return result


if __name__ == "__main__":
    source, target, brackets = map(Path, sys.argv[1:])
    target.write_bytes(patch_payroll_pending(source.read_bytes(), brackets))

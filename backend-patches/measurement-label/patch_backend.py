def workflow(data):
    source = data.decode("utf-8")
    start = source.index("    def _launch_measurement_step(")
    end = source.index("    def _prompt_launch_measurement_link(", start)
    section = source[start:end]
    edits = [
        ('activity, "DATA FIM"]', 'activity, "DATA FIM", "OBSERVACAO"]'),
        ('                options.append({"id": option["id"], "value": option["id"], "title": title})',
         '''                if contract_id:
                    note = " ".join(str(values.get("OBSERVACAO") or "").split())
                    title = f"{contract_id} - {option['id']}"
                    if note:
                        title += f" ({note})"
                options.append({"id": option["id"], "value": option["id"], "title": title})'''),
        ('''                    "title": f"{measurement['title']} — Contrato {contract_id}",
''', ""),
    ]
    for old, new in edits:
        if section.count(old) != 1:
            raise ValueError("Unexpected measurement workflow")
        section = section.replace(old, new)
    result = source[:start] + section + source[end:]
    compile(result, "workflow.py", "exec")
    return result.encode("utf-8")

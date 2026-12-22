"""Keep measurement closure and cost selection consistent in the shared backend."""


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise RuntimeError("Unexpected measurement baseline: " + before[:100])
    return source.replace(before, after, 1)


def workflow(data):
    source = data.decode("utf-8")
    source = replace_once(source,
        'and normalize_text(measurement.get("STATUS") or "") == "ativo")',
        'and normalize_text(measurement.get("STATUS") or "") == "ativo"\n'
        '                and not measurement.get("DATA FIM"))')
    source = replace_once(source,
        'measurement_id, ["NUMEROCONTRATO", "STATUS"], "DESCRICAOMEDICOES")',
        'measurement_id, ["NUMEROCONTRATO", "STATUS", "DATA FIM"], "DESCRICAOMEDICOES")')
    source = replace_once(source,
        '''                if contract_id and values.get("DATA FIM"):
                    date = str(values["DATA FIM"])[:10].split("-")
                    if len(date) == 3:
                        details.append("/".join(reversed(date)))
''', '')
    return source.encode("utf-8")


def launch_gallery(data):
    source = data.decode("utf-8")
    source = replace_once(source,
        '''            rows = self._catalog(source, ["FORNECEDOR", "FILIAL", "STATUS", "NUMEROCONTRATO", "ATIVIDADEEXECUTADA", "IMOVEL"])
            if name == MEASUREMENTS''',
        '''            columns = ["FORNECEDOR", "FILIAL", "STATUS", "NUMEROCONTRATO", "ATIVIDADEEXECUTADA", "IMOVEL"]
            if source == MEASUREMENTS:
                columns.append("DATA FIM")
            rows = self._catalog(source, columns)
            if source == MEASUREMENTS:
                rows = [r for r in rows if r.get("STATUS") == "ATIVO" and _blank(r.get("DATA FIM"))]
            if name == MEASUREMENTS''')
    source = replace_once(source,
        '            result[label] = self._value(name, label, value, meta, context)',
        '''            historical_measurement = (label == "MEDICAOPARCIAL" and
                                      str(value or "") == str(current.get(label) or ""))
            result[label] = self._value(name, label, value, meta, context,
                                        check_options=not historical_measurement)''')
    source = replace_once(source,
        'row = self._get(MEASUREMENTS, _id(combined["MEDICAOPARCIAL"]), ["NUMEROCONTRATO"])',
        'row = self._get(MEASUREMENTS, _id(combined["MEDICAOPARCIAL"]), ["NUMEROCONTRATO", "STATUS", "DATA FIM"])')
    source = replace_once(source,
        '''                _fail("invalid_relationship", "Medição parcial não pertence ao contrato informado.")''',
        '''                _fail("invalid_relationship", "Medição parcial não pertence ao contrato informado.")
            changed = any(str(combined.get(key) or "") != str(current.get(key) or "")
                          for key in ("MEDICAOPARCIAL", "CONTRATO"))
            if changed and (row.get("STATUS") != "ATIVO" or not _blank(row.get("DATA FIM"))):
                _fail("inactive_measurement", "A medição foi finalizada ou está inativa. Atualize a seleção.", 409)''')
    source = replace_once(source,
        '''        values = {label: value for label, value in values.items() if value is not None}
        defaults = {"IDLANCAMENTO":''',
        '''        values = {label: value for label, value in values.items() if value is not None}
        if values.get("DATA FIM"):
            values["STATUS"] = "INATIVO"
        defaults = {"IDLANCAMENTO":''')
    return source.encode("utf-8")


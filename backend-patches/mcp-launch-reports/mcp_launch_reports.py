"""Read-only, server-side summaries of the authorized launch gallery.

Never accepts a list, field name, query, or identity from a caller.
"""
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re
import unicodedata
from zoneinfo import ZoneInfo

LIST = "LANCAMENTOS"
TZ = ZoneInfo("America/Sao_Paulo")
PAGE_SIZE = 50
MONEY = Decimal("0.01")
MODES = {
    "prices": {"product", "branch", "unit"},
    "contract_payments": {"contract"},
    "project_costs": {"branch"},
}


def _string(value, name):
    if (not isinstance(value, str) or not value.strip() or len(value) > 256
            or any(unicodedata.category(c) in ("Cc", "Cf", "Cs") for c in value)):
        raise ValueError(f"Informe {name} como texto válido de até 256 caracteres.")
    return value.strip()


def _norm(value):
    return unicodedata.normalize("NFC", str(value or "")).strip().casefold()


def _day(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("Datas devem estar no formato AAAA-MM-DD.")
    day = date.fromisoformat(value)
    if day == date.max:
        raise ValueError("Data fora do intervalo permitido.")
    return day


def _civil(value):
    if value in (None, ""):
        return None
    raw = str(value)
    if len(raw) == 10:
        return date.fromisoformat(raw)
    instant = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=TZ)
    return instant.astimezone(TZ).date()


def _midnight(day):
    return datetime.combine(day, time.min, TZ).astimezone(timezone.utc).isoformat(
        timespec="seconds").replace("+00:00", "Z")


def _num(value, blank_zero=False):
    if value in (None, ""):
        return Decimal(0) if blank_zero else None
    if isinstance(value, bool):
        return None
    try:
        raw = str(value).strip()
        if "," in raw:
            if not re.fullmatch(r"[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+", raw):
                return None
            raw = raw.replace(".", "").replace(",", ".")
        elif not re.fullmatch(r"[+-]?\d+(?:\.\d+)?", raw):
            return None
        result = Decimal(raw)
        return result if result.is_finite() and abs(result) <= Decimal("1e15") else None
    except InvalidOperation:
        return None


def _money(value):
    return float(value.quantize(MONEY, rounding=ROUND_HALF_UP)) if value is not None else None


def _amount(row):
    qty, price = _num(row["QUANTIDADE"]), _num(row["VALOR UNITÁRIO"])
    freight = _num(row["FRETE"], True)
    if qty is None or price is None or freight is None:
        return None
    return qty * price + freight


def _sum(rows):
    values = [_amount(r) for r in rows]
    known = sum((v for v in values if v is not None), Decimal(0))
    missing = sum(v is None for v in values)
    return {"quantidade_lancamentos": len(rows),
            "valor_total": _money(known) if not missing else None,
            "subtotal_confirmado": _money(known), "lancamentos_sem_valor": missing}


def _group(rows, fields, summarize):
    groups = defaultdict(list)
    for row in rows:
        groups[tuple(_norm(row.get(field)) for field in fields)].append(row)
    result = []
    for key, values in groups.items():
        # Preserve catalog names, not the normalized matching key.
        labels = {field: str(values[0].get(field) or "") for field in fields}
        result.append({**labels, **summarize(values)})
    return sorted(result, key=lambda r: (r["valor_total"] is None,
        -r["valor_total"] if r["valor_total"] is not None else 0,
        tuple(_norm(r[field]) for field in fields)))


def _price_group(rows):
    result = _sum(rows)
    pairs = []
    for row in rows:
        qty, price = _num(row["QUANTIDADE"]), _num(row["VALOR UNITÁRIO"])
        if _norm(row["UN"]) and qty is not None and qty > 0 and price is not None and price >= 0:
            pairs.append((qty, price))
    total_qty = sum((q for q, _ in pairs), Decimal(0))
    weighted = sum((q * p for q, p in pairs), Decimal(0))
    prices = [p for _, p in pairs]
    complete = len(pairs) == len(rows)
    result.update({"quantidade": float(total_qty) if complete else None,
                   "preco_unitario_minimo_sem_frete": float(min(prices)) if prices and complete else None,
                   "preco_unitario_maximo_sem_frete": float(max(prices)) if prices and complete else None,
                   "preco_unitario_medio_ponderado_sem_frete": float((weighted / total_qty).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)) if total_qty and complete else None,
                   "lancamentos_sem_preco_comparavel": len(rows) - len(pairs)})
    latest = sorted(rows, key=lambda r: (_civil(r.get("DATA")) or date.min, int(r["ID"])), reverse=True)[:3]
    result["ultimos_lancamentos"] = [
        {"id": str(r["ID"]), "data": str(_civil(r.get("DATA")) or ""),
         "quantidade": float(qty) if (qty := _num(r["QUANTIDADE"])) is not None else None,
         "valor_unitario": float(price) if (price := _num(r["VALOR UNITÁRIO"])) is not None else None, "frete": _money(_num(r["FRETE"], True)),
         "total": _money(_amount(r))} for r in latest]
    return result


def _cost_group(rows):
    return {**_sum(rows), "pagos": _sum([r for r in rows if _civil(r["DATA PGTO EFETUADO"])]),
            "sem_data_pagamento": _sum([r for r in rows if not _civil(r["DATA PGTO EFETUADO"])])}


def _validate(payload):
    if not isinstance(payload, dict):
        raise ValueError("Os parâmetros devem ser um objeto.")
    mode = payload.get("kind")
    if not isinstance(mode, str) or mode not in MODES or set(payload) - (MODES[mode] | {"kind", "start", "end", "page"}):
        raise ValueError("Consulta ou parâmetros inválidos.")
    filters = {}
    required = {"prices": "product", "contract_payments": "contract", "project_costs": "branch"}[mode]
    if required not in payload:
        raise ValueError(f"Informe {required}.")
    for field in MODES[mode]:
        if field not in payload:
            continue
        value = payload[field]
        if field == "contract":
            if isinstance(value, bool) or not re.fullmatch(r"[1-9]\d{0,9}", str(value)) or int(value) > 2147483647:
                raise ValueError("Informe o ID numérico positivo do contrato.")
            filters[field] = str(value)
        else:
            filters[field] = _string(value, field)
    start = _day(payload["start"]) if "start" in payload else None
    end = _day(payload["end"]) if "end" in payload else None
    if start and end and start > end:
        raise ValueError("A data inicial não pode ser posterior à final.")
    page = payload.get("page", 1)
    if isinstance(page, bool) or not isinstance(page, int) or page < 1:
        raise ValueError("Informe uma página inteira positiva.")
    return mode, filters, start, end, page


def _literal(value):
    return "'" + value.replace("'", "''") + "'"


def read_report(service, payload):
    """Filter in SharePoint; consume every page once; aggregate before pagination."""
    mode, filters, start, end, page = _validate(payload)
    date_field = "DATA PGTO EFETUADO" if mode == "contract_payments" else "DATA"
    fields = ("ID", date_field, "QUANTIDADE", "VALOR UNITÁRIO", "FRETE")
    if mode == "prices":
        fields += ("PRODUTO", "FORNECEDOR", "UN", "TIPO TRANSAÇÃO")
        if "branch" in filters:
            fields += ("FILIAL",)
    elif mode == "contract_payments":
        fields += ("CONTRATO", "MEDICAOPARCIAL", "FORNECEDOR", "TIPO TRANSAÇÃO")
    else:
        fields += ("FILIAL", "ETAPA", "TIPO TRANSAÇÃO", "DATA PGTO EFETUADO")
    projection = service._projection(LIST, fields)
    if set(fields) - projection.keys():
        raise ValueError("O SharePoint não disponibilizou todos os campos necessários à consulta.")
    labels = {"product": "PRODUTO", "branch": "FILIAL", "unit": "UN", "contract": "CONTRATO"}
    conditions = []
    for name, value in filters.items():
        label = labels[name]
        internal = projection[label]
        metadata = service._field(LIST, label)
        numeric = metadata.get("TypeAsString") in {"Number", "Currency", "Counter", "Lookup"}
        if numeric and name != "contract":
            raise ValueError("O catálogo mudou; o campo informado exige revisão antes de consultar.")
        conditions.append(f"{internal} eq {int(value) if numeric else _literal(value)}")
    if start:
        conditions.append(f"{projection[date_field]} ge datetime'{_midnight(start)}'")
    if end:
        conditions.append(f"{projection[date_field]} lt datetime'{_midnight(end + timedelta(days=1))}'")
    params = {"$select": ",".join(dict.fromkeys(projection.values())), "$top": "5000",
              "$orderby": "Id asc", "$filter": " and ".join(conditions)}
    selected = []
    seen = set()
    for raw in service._pages(f"{service._list_endpoint(LIST)}/items", params):
        if any(key not in raw for key in projection.values()):
            raise ValueError("O SharePoint devolveu um registro incompleto.")
        row = {label: raw.get(internal) for label, internal in projection.items()}
        row_id = str(row["ID"])
        if not re.fullmatch(r"[1-9]\d*", row_id) or row_id in seen:
            raise ValueError("ID ausente, inválido ou duplicado na consulta; consolidação interrompida.")
        seen.add(row_id)
        if any((_num(row.get(labels[name])) != Decimal(value) if name == "contract"
                else _norm(row.get(labels[name])) != _norm(value)) for name, value in filters.items()):
            continue
        when = _civil(row[date_field])
        if (start and (not when or when < start)) or (end and (not when or when > end)):
            continue
        transaction = _norm(row["TIPO TRANSAÇÃO"])
        if mode in ("prices", "contract_payments") and transaction not in ("custo", "despesa"):
            continue
        if mode == "contract_payments" and not when:
            continue
        if mode == "project_costs" and transaction != "custo":
            continue
        selected.append(row)

    if mode == "prices":
        # Separate product and measurement units, never merge incompatible packages.
        groups = _group(selected, ["PRODUTO", "UN", "FORNECEDOR"], _price_group)
        summary = _sum(selected)
        note = "Preços históricos registrados, sem frete no unitário; unidade cadastral é preservada. Não são cotações atuais. Sem conversão de embalagens."
    elif mode == "contract_payments":
        groups = _group(selected, ["MEDICAOPARCIAL", "FORNECEDOR"], _sum)
        summary = _sum(selected)
        note = "Somente lançamentos de custo/despesa com pagamento efetuado e vínculo direto ao ID do contrato. Valores registrados, sem inferir retenções, saldo contratual ou pagamentos não vinculados."
    else:
        groups = _group(selected, ["ETAPA"], _cost_group)
        summary = _cost_group(selected)
        note = "Somente registros do tipo CUSTO da filial, pela data de lançamento. Valores pagos e sem data de pagamento separados; não inclui previsões/provisões externas nem despesas ou receitas."
    offset = (page - 1) * PAGE_SIZE
    return {"consulta": mode, "filtros": filters, "inicio": payload.get("start"), "fim": payload.get("end"),
            "campo_data": date_field, "origem": LIST, "resumo": summary, "quantidade_grupos": len(groups),
            "pagina": page, "paginas": (len(groups) + PAGE_SIZE - 1) // PAGE_SIZE,
            "grupos": groups[offset:offset + PAGE_SIZE],
            "observacao": note + " Escopo: lista ativa LANCAMENTOS autorizada; não consulta anexos nem altera dados."}

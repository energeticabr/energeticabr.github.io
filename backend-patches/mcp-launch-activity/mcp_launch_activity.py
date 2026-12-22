"""Read-only daily activity for the existing authenticated launch gallery."""

from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from zoneinfo import ZoneInfo


TZ = ZoneInfo("America/Sao_Paulo")
LIST = "LANCAMENTOS"
FIELDS = (
    "ID", "Criado", "Modificado", "FILIAL", "FORNECEDOR", "PRODUTO", "ETAPA",
    "QUANTIDADE", "VALOR UNITÁRIO", "FRETE", "DATA PGTO EFETUADO", "APROVACAO",
    "CONCLUÍDO", "NOTA", "AGRUPAR",
)
USER_FIELDS = (
    "Author/Id", "Author/Title", "Author/EMail", "Editor/Id", "Editor/Title", "Editor/EMail",
)
PAGE_SIZE = 50


def _day(value):
    if value is None:
        return datetime.now(TZ).date()
    if not isinstance(value, str):
        raise ValueError("Informe a data no formato AAAA-MM-DD.")
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise ValueError("Informe a data no formato AAAA-MM-DD.") from None
    if parsed.isoformat() != value or parsed == date.max:
        raise ValueError("Informe a data no formato AAAA-MM-DD.")
    return parsed


def _instant(value):
    if not value:
        return None
    try:
        instant = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return instant.astimezone(TZ) if instant.tzinfo else instant.replace(tzinfo=timezone.utc).astimezone(TZ)
    except (TypeError, ValueError):
        return None


def _utc_midnight(day):
    return datetime.combine(day, time.min, TZ).astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _user(raw):
    raw = raw if isinstance(raw, dict) else {}
    return {"id": raw.get("Id"), "nome": str(raw.get("Title") or ""), "email": str(raw.get("EMail") or "").strip().casefold()}


def _email(value):
    value = str(value or "").strip().casefold()
    if not value or value.count("@") != 1 or any(c.isspace() for c in value):
        raise ValueError("Informe o e-mail do usuário ou todos=true.")
    return value


def _money(value):
    return float(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def read_activity(service, identity, payload):
    """Use indexed date filters and expand the real SharePoint users in the same reads."""
    if not isinstance(payload, dict) or set(payload) - {"date", "user", "allUsers", "page"}:
        raise ValueError("Parâmetros inválidos na consulta de lançamentos do dia.")
    day = _day(payload.get("date"))
    all_users = payload.get("allUsers", False)
    if not isinstance(all_users, bool) or (all_users and payload.get("user")):
        raise ValueError("Escolha um usuário ou todos os usuários.")
    user = None if all_users else _email(payload.get("user") or identity.get("email"))
    page = payload.get("page", 1)
    if isinstance(page, bool) or not isinstance(page, int) or page < 1:
        raise ValueError("Informe uma página inteira positiva.")

    projection = service._projection(LIST, FIELDS)
    if not {"ID", "Criado", "Modificado"}.issubset(projection):
        raise ValueError("O SharePoint não disponibilizou os campos de auditoria.")
    begin = _utc_midnight(day)
    end = _utc_midnight(day + timedelta(days=1))
    select = ",".join(dict.fromkeys([*projection.values(), *USER_FIELDS]))
    endpoint = f"{service._list_endpoint(LIST)}/items"

    # Independent indexed queries also cover historical items created on the day
    # and edited on a later date. Pagination is provided by the gallery service.
    rows = {}
    for label in ("Criado", "Modificado"):
        internal = projection[label]
        params = {"$select": select, "$expand": "Author,Editor", "$top": "5000",
                  "$filter": f"{internal} ge datetime'{begin}' and {internal} lt datetime'{end}'",
                  "$orderby": "Id asc"}
        for raw in service._pages(endpoint, params):
            fields = {key: raw.get(internal) for key, internal in projection.items()}
            if fields.get("ID") is None:
                raise ValueError("O SharePoint devolveu um lançamento sem ID.")
            rows[str(fields["ID"])] = (fields, _user(raw.get("Author")), _user(raw.get("Editor")))

    groups = {"criados": [], "editados": [], "criados_sem_autoria_confirmada": []}
    for fields, author, editor in rows.values():
        created = _instant(fields.get("Criado"))
        modified = _instant(fields.get("Modificado"))
        created_today = created is not None and created.date() == day
        modified_today = modified is not None and modified.date() == day
        author_matches = all_users or author["email"] == user
        editor_matches = all_users or editor["email"] == user
        attribution = ""
        if created_today and author_matches:
            group = "criados"
            attribution = "autor_registrado" if author["email"] else "autor_sem_email"
        elif created_today and not author["email"] and modified_today and editor_matches:
            group = "criados"
            attribution = "criado_pelo_aplicativo_e_editado_pelo_usuario"
        elif created_today and not author["email"]:
            group = "criados_sem_autoria_confirmada"
            attribution = "autor_sem_email_e_sem_edicao_confirmada_do_usuario"
        elif modified_today and editor_matches:
            group = "editados"
            attribution = "ultima_edicao_registrada"
        else:
            continue

        groups[group].append({
            "id": str(fields["ID"]), "fornecedor": fields.get("FORNECEDOR"),
            "produto": fields.get("PRODUTO"), "filial": fields.get("FILIAL"),
            "etapa": fields.get("ETAPA"), "valor": _money(service._amount(fields)),
            "quantidade": fields.get("QUANTIDADE"), "nota": fields.get("NOTA"),
            "agrupamento": fields.get("AGRUPAR"), "data_pagamento": fields.get("DATA PGTO EFETUADO"),
            "aprovacao": fields.get("APROVACAO"), "situacao": fields.get("CONCLUÍDO"),
            "criado_em": created.isoformat() if created else None,
            "modificado_em": modified.isoformat() if modified else None,
            "criado_por": author, "modificado_por": editor, "atribuicao": attribution,
        })

    result = {"data": day.isoformat(), "fuso": str(TZ), "usuario": user or "todos", "pagina": page,
              "observacao": "Criado e Modificado são os campos atuais do registro. Uma edição posterior pode substituir o editor anterior; a criação por aplicativo não identifica necessariamente quem iniciou a operação."}
    for name, records in groups.items():
        time_key = "modificado_em" if name == "editados" else "criado_em"
        records.sort(key=lambda row: (row[time_key] or "", int(row["id"])), reverse=True)
        offset = (page - 1) * PAGE_SIZE
        result[name] = {"quantidade": len(records), "valor_total": _money(sum((Decimal(str(row["valor"])) for row in records), Decimal(0))),
                        "paginas": (len(records) + PAGE_SIZE - 1) // PAGE_SIZE, "registros": records[offset:offset + PAGE_SIZE]}
    return result

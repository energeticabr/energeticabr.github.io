"""Publish one email incident per unreadable fiscal distribution response."""

import hashlib
import json
import re
from datetime import datetime
from zoneinfo import ZoneInfo

PREFIX = "FISCAL-PARSE-"
SOURCES = {"NFSE": "NFS-e", "CTE": "CT-e"}
BRASILIA = ZoneInfo("America/Sao_Paulo")


def observation(source, state, raw):
    if state.get("status") != "AUX_PARSE_FAILED":
        return None
    pending = json.loads(raw)
    nsu = pending["previousNsu"]
    if not re.fullmatch(r"[0-9]{15,19}", nsu) or nsu != state["lastNsu"]:
        raise ValueError("Fiscal response cursor does not match collector state")
    timestamp = re.sub(r"(\.\d{6})\d+", r"\1", pending["requestedAt"])
    requested = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    if requested.tzinfo is None:
        raise ValueError("Fiscal response timestamp is missing a time zone")
    identity = hashlib.sha256(raw).hexdigest()
    label = SOURCES[source]
    start = requested.isoformat(timespec="seconds")
    return {
        "Title": f"{PREFIX}{source}-{identity}",
        "TIPO": "Agendada",
        "STATUS": "Pending",
        "INICIADO_EM": start,
        "ULTIMO_PROGRESSO_EM": start,
        "FONTES_PENDENTES": label,
        "DETALHES": (
            f"{label}: o coletor não conseguiu interpretar uma resposta da distribuição fiscal "
            f"(AUX_PARSE_FAILED). Último NSU confirmado: {int(nsu)}. "
            f"Resposta recebida em {requested.astimezone(BRASILIA):%d/%m/%Y às %H:%M} (Brasília). "
            "O lote foi preservado para reprocessamento."
        ),
        "progress": {"response": identity},
    }


def update(repository, auxiliary_path, now):
    count = 0
    for source in SOURCES:
        path = auxiliary_path / source
        try:
            state = json.loads((path / "state.json").read_bytes())
            if state.get("status") != "AUX_PARSE_FAILED":
                continue
            raw = (path / "pending-response.json").read_bytes()
        except FileNotFoundError:
            # A completed batch can disappear while the monitor reads its state.
            continue
        record = observation(source, state, raw)
        if record:
            # Leave the email engine's reservation and receipt intact, including
            # when a worker retries the same response after the alert was sent.
            title = record["Title"]
            rows = repository.req("GET", repository.endpoint + "/items", params={
                "$filter": f"Title eq '{title}'", "$select": "Id", "$top": 1,
            })["value"]
            if not rows:
                repository.upsert(record, now)
            count += 1
    return count

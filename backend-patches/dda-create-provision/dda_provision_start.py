"""Prepare the ordinary payment provision workflow from an unlinked DDA."""
from datetime import date
import logging
import re

from requests import HTTPError

try:
    from .logic import normalize_text
except ImportError:
    from logic import normalize_text


PREFIX = "dda_create_provision:"
SOURCE = "dda_provision_source"
STAGE = "etapa_pagamento_dda"
PAYMENT_STAGE = "etapa_pagamento"
DOCUMENT = "DOCUMENTO FORNECEDOR"
LINK_FIELDS = ("DESCRITIVOPROVIS_x00c3_O", "IDPEDIDO")
MENU_STAGES = {
    "choosing_group", "choosing_action", "choosing_subaction",
    "choosing_pending", "completed", "cancelled",
}


def _text(value):
    return str(value or "").strip()


def _document(value):
    cleaned = re.sub(r"[. /-]", "", _text(value)).upper()
    return cleaned if re.fullmatch(r"(?:[0-9]{11}|[A-Z0-9]{12}[0-9]{2})", cleaned) else ""


def start(engine, event, key, state, etag):
    if (event.get("trusted_portal") is not True or event.get("group_id")
            or event.get("phone_number_id") != "portal-admin"
            or engine._nb_portal_session(event)):
        return {"status": "ignored"}
    match = re.fullmatch(PREFIX + r"([1-9][0-9]{0,9}):([a-fA-F0-9]{64})", event["reply_id"])
    if not match:
        return {"status": "dda_provision_unavailable"}
    item_id, dda_key = int(match[1]), match[2]
    prior = state or {}
    source = prior.get(SOURCE) or {}
    retry = (prior.get("flow") == "payment" and prior.get("stage") == "selecting_fields"
             and prior.get("step_index") == 0 and source.get("item_id") == item_id
             and source.get("key") == dda_key)
    if not retry and prior and prior.get("stage") not in MENU_STAGES:
        return {"status": "dda_provision_flow_busy"}
    if not retry and event["message_id"] in prior.get("processed_message_ids", []):
        return {"status": "duplicate"}
    try:
        fields = engine.sharepoint.get_item_fields(
            item_id, ("CHAVE_DDA", "Title", "CNPJ_FORNECEDOR", "VENCIMENTO",
                      "SITUACAO", "DDA_RECUSADO", *LINK_FIELDS), target_list="DDAS SICOOB",
        )
    except HTTPError as error:
        if error.response is None or error.response.status_code != 404:
            raise
        return {"status": "dda_provision_unavailable"}
    if (_text(fields.get("CHAVE_DDA")) != dda_key or fields.get("DDA_RECUSADO") is True
            or normalize_text(_text(fields.get("SITUACAO"))) == "recusado"
            or any(re.fullmatch(r"[1-9][0-9]*", _text(fields.get(field))) for field in LINK_FIELDS)):
        return {"status": "dda_provision_unavailable"}
    if retry:
        engine._mark_processed(state, event["message_id"])
        result = engine._resend_current_prompt(state, etag)
    else:
        if not state or prior.get("stage") in {"completed", "cancelled"}:
            state = engine._new_state(event, key)
            state["processed_message_ids"] = list(prior.get("processed_message_ids", []))
        engine._mark_processed(state, event["message_id"])
        result = engine._begin_action(state, etag, {
            "flow": "payment", "group": "group_supplies",
            "title": "CRIAR UMA PROVISÃO DE PAGAMENTO",
            SOURCE: {"item_id": item_id, "key": dda_key, "name": _text(fields.get("Title")),
                     "document": _document(fields.get("CNPJ_FORNECEDOR")),
                     "due": _text(fields.get("VENCIMENTO"))[:10]},
        })
    return {**result, "status": "dda_provision_started"}


def flow_config(config, source, *, stage_after_branch=False):
    flow = config["payment_flow"]
    if not source and not stage_after_branch:
        return flow
    stage_step = next(step for step in config["launch_flow"]["steps"] if step["key"] == "etapa_lancamento")
    stage_step = {**stage_step, "key": STAGE, "allow_blank": not stage_after_branch,
                  "confirm_recommended": True}
    if stage_after_branch:
        stage_step["empty_message"] = "NÃO HÁ ETAPAS CADASTRADAS PARA ESTA FILIAL."
    steps = []
    for step in flow["steps"]:
        key = step["key"]
        if source and key == "fornecedor_pagamento":
            supplier_source = {**step["source"], "fetch_all_pages": True, "distinct": False,
                               "fields": [DOCUMENT]}
            step = {**step, "source": supplier_source, "confirm_recommended": True}
        if source and key == "filial_pagamento":
            step = {**step, "confirm_recommended": True}
        if not stage_after_branch and key == "produto_pagamento":
            steps.append(stage_step)
        steps.append(step)
        if stage_after_branch and key == "filial_pagamento":
            steps.append({**stage_step, "key": PAYMENT_STAGE})
    return {**flow, "steps": steps, "summary_fields": [
        *flow.get("summary_fields", []), {"field": "ETAPA", "label": "ETAPA"},
    ]}


def due_presets(state, step, presets):
    source = (state or {}).get(SOURCE)
    if not source or step["key"] != "data_vencimento_pagamento":
        return presets
    try:
        day = date.fromisoformat(source["due"])
    except ValueError:
        return presets
    return [{"id": "dda_due_date", "date": day.isoformat(),
             "title": f"📅 {day:%d/%m/%Y} · VENCIMENTO DO DDA"}, *presets]


def _supplier_choice(options, source):
    expected = normalize_text(source["name"])
    document = source["document"]
    matches = [item for item in options if document
               and _document((item.get("source_values") or {}).get(DOCUMENT)) == document]
    if len(matches) == 1:
        return matches[0]
    if matches:
        candidates = matches
    else:
        candidates = [item for item in options if not document
                      or not _document((item.get("source_values") or {}).get(DOCUMENT))]
    same_name = [item for item in candidates if expected and normalize_text(_text(item.get("value"))) == expected]
    if same_name:
        return same_name[0] if len(same_name) == 1 else None
    # The register may use a short trade name while the bank reports the legal
    # name. Offer a unique prefix as a suggestion only when the IDs do not conflict.
    if matches:
        return None
    words = re.findall(r"[a-z0-9]+", expected)
    prefixes = []
    for item in options:
        name = re.findall(r"[a-z0-9]+", normalize_text(_text(item.get("value"))))
        if name and len(name[0]) >= 6 and len(name) < len(words) and words[:len(name)] == name:
            prefixes.append(item)
    return prefixes[0] if len(prefixes) == 1 and prefixes[0] in candidates else None


def _stage_choice(sharepoint, options, fields):
    if not fields.get("FORNECEDOR") or not fields.get("FILIAL") or not options:
        return None
    history = []
    for list_name in ("PROVISÃO PGTOS", "LANCAMENTOS"):
        try:
            history.extend(sharepoint.get_options({
                "key": "dda_recent_supplier_stages",
                "source": {"type": "sharepoint_list", "list": list_name,
                           "id_field": "Id", "label_field": "Id", "value_field": "ETAPA",
                           "fields": ["Created"], "top": 20, "sort_field": "Created",
                           "sort_direction": "desc", "preserve_source_order": True,
                           "filters": [{"field": field, "value_from": field}
                                       for field in ("FORNECEDOR", "FILIAL")]},
            }, fields))
        except Exception:
            logging.getLogger(__name__).warning("Histórico de etapas indisponível em %s", list_name)
    available = {normalize_text(_text(item.get("value"))): item for item in options}
    for row in sorted(history, key=lambda item: _text((item.get("source_values") or {}).get("Created")), reverse=True):
        value = normalize_text(_text(row.get("value")))
        if value and value in available:
            return available[value]
    return None


def recommend(sharepoint, state, step, options):
    source = state.get(SOURCE)
    if not source or state.get("flow") != "payment":
        return options
    if step["key"] == "fornecedor_pagamento":
        selected = _supplier_choice(options, source)
        note = "FORNECEDOR DO DDA"
        # Document numbers are needed only to pick the recommendation.
        options = [{key: value for key, value in item.items() if key != "source_values"} for item in options]
        selected = next((item for item in options if selected and item["id"] == selected["id"]), None)
    elif step["key"] in {STAGE, PAYMENT_STAGE}:
        selected = _stage_choice(sharepoint, options, state["fields"])
        note = "ETAPA RECENTE DO FORNECEDOR"
    else:
        return options
    if selected is None:
        return options
    return [{**selected, "title": f"⭐ {selected['title']} · {note}", "recommended": True},
            *(item for item in options if item is not selected)]

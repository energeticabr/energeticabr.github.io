"""Read-only portal entry point. Never route through WhatsApp's workflow dispatcher."""
import json
import logging
import re
import threading
import uuid

import whatsapp_mcp as assistant
from codex_agents import PortalError, owner_id
from whatsapp_tables import normalized_report_text, requested_formats

gate = threading.Lock()


def handle(bridge, identity, body):
    status, result = consult(bridge, identity, body)
    if status == 200:
        if result.get("answer") == assistant.UNAVAILABLE:
            return 503, {"error": "O assistente está indisponível. Tente novamente em instantes."}
        result.update(status="processed", messages=[])
    return status, result


def consult(bridge, identity, body):
    try:
        owner = owner_id(identity)
    except PortalError:
        return 403, {"error": "Esta conta não tem acesso às consultas do assistente."}
    question = body.get("question")
    conversation = body.get("conversation")
    if not (isinstance(question, str) and 0 < len(question.strip()) <= 4000
            and isinstance(conversation, str) and re.fullmatch("[a-f0-9-]{36}", conversation)):
        return 400, {"error": "Pergunta ou conversa inválida."}
    if not gate.acquire(blocking=False):
        return 429, {"error": "Já há uma consulta em andamento. Tente novamente em instantes."}
    try:
        config = json.loads(assistant.CONFIG.read_text(encoding="utf-8"))
        if not config.get("sender_ids"):
            return 403, {"error": "Assistente desativado."}
        # Use an isolated journal namespace, never a WhatsApp address.
        event = {"sender": f"portal:{owner}:{conversation}", "message_id": uuid.uuid4().hex,
                 "text": question.strip()}
        from product_lookup import product_answer
        result = product_answer(bridge, event, assistant)
        if result is not None:
            return 200, {"answer": result}
        plan = assistant.cached_answer(event, config, database_client=bridge.engine.sharepoint,
                                       database_lock=bridge.lock)
        if isinstance(plan, str):
            return 200, {"answer": plan}
        kind = plan.get("kind")
        if kind == "database_lookup":
            if (plan.get("operation") == "buscar" and requested_formats(question)
                    and re.search(r"\b(?:todos|todas|lista completa|lista integral)\b", normalized_report_text(question))):
                event["report_all_records"] = True
            messages = assistant.database_lookup_response(bridge, event, plan)
        elif kind == "provision_lookup":
            messages = assistant.provision_lookup_response(bridge, event, plan)
        elif kind == "dda_lookup":
            messages = assistant.dda_lookup_response(event, plan)
        elif kind == "scheduled_status":
            messages = assistant.scheduled_status_response(event, plan)
        elif kind in {"task_answer", "clarification", "attachment_answer"}:
            return 200, {"answer": plan["text"]}
        else:
            return 200, {"answer": "Aqui posso responder perguntas e consultar dados. Para cadastros e alterações, use o menu do Energético."}
        text = "\n".join(m["text"] for m in messages if m.get("text"))
        return 200, {"answer": text or "A consulta gerou um arquivo. Peça os dados em texto para consultar aqui."}
    except Exception as exc:
        logging.warning("portal_assistant_failed type=%s", type(exc).__name__)
        return 503, {"error": "Não consegui consultar o assistente agora. Tente novamente."}
    finally:
        gate.release()

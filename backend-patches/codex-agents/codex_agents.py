"""Authenticated Energético access to the OpenAI-managed coding agent."""

import hashlib
import json
import re
import sqlite3
import threading
from contextlib import closing
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

BASE = "https://api.openai.com/v1/agents/sessions"
KEY = Path("/etc/energetica-codex/agents-api.key")
JOURNAL = Path("/var/lib/energetica-whatsapp/codex/starts.sqlite3")
OWNER = "bernardonotini@energeticabr.com"
MODEL = "gpt-6.2-sol"
APP = "energetico-codex"
MUTATION_LOCK = threading.Lock()
SESSION_ID = re.compile(r"sess_[A-Za-z0-9_-]{10,200}")
REQUEST_ID = re.compile(r"[A-Za-z0-9-]{16,100}")


class PortalError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def api(method, path="", data=None, idempotency=None):
    key = KEY.read_text(encoding="ascii").strip()
    headers = {
        "Authorization": f"Bearer {key}",
        "OpenAI-Beta": "agents=v1",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if idempotency:
        headers["Idempotency-Key"] = idempotency
    request = Request(BASE + path, headers=headers, method=method,
                      data=json.dumps(data).encode() if data is not None else None)
    try:
        with urlopen(request, timeout=18) as response:
            if response.status == 202 and path.endswith("/events"):
                return {}
            return json.load(response)
    except HTTPError as error:
        status = error.code
        error.close()
        if status == 429:
            raise PortalError(429, "Limite ou créditos da OpenAI indisponíveis. Tente novamente mais tarde.") from None
        if status == 404:
            raise PortalError(404, "A conversa não está mais disponível.") from None
        if status in (401, 403):
            raise PortalError(503, "A credencial do Codex precisa ser verificada.") from None
        if status == 409:
            raise PortalError(409, "O Codex ainda está processando a conversa.") from None
        if status == 400:
            raise PortalError(400, "A OpenAI não aceitou a operação solicitada.") from None
        raise PortalError(502, "A OpenAI não confirmou a operação. Atualize a conversa antes de reenviar.") from None
    except (URLError, TimeoutError, ConnectionError):
        raise PortalError(503, "A conexão com o Codex foi interrompida. Atualize a conversa antes de reenviar.") from None


def owner_id(identity):
    oid = str(identity.get("oid") or "").strip()
    if identity.get("email", "").casefold() != OWNER or not oid or identity.get("portalApp"):
        raise PortalError(403, "O Codex está disponível somente na conta autorizada.")
    return oid


def matches_owner(session, owner):
    metadata = session.get("metadata") or {}
    return metadata.get("app") == APP and metadata.get("owner") == owner


def list_sessions(owner, request_id=None):
    parameters = {"metadata[app]": APP, "metadata[owner]": owner, "limit": 100}
    if request_id:
        parameters["metadata[request_id]"] = request_id
    return [item for item in api("GET", "?" + urlencode(parameters)).get("data", [])
            if matches_owner(item, owner)]


def get_session(owner, session_id):
    if not isinstance(session_id, str) or not SESSION_ID.fullmatch(session_id):
        raise PortalError(400, "Conversa inválida.")
    session = api("GET", "/" + session_id)
    if not matches_owner(session, owner):
        raise PortalError(404, "Conversa não encontrada.")
    return session


def chat_summary(session):
    return {
        "id": session["id"],
        "title": (session.get("metadata") or {}).get("title") or "Conversa Codex",
        "status": session.get("status"),
        "updatedAt": session.get("last_active_at") or session.get("created_at"),
    }


def snapshot(session):
    path = "/" + session["id"]
    items = api("GET", path + "/items?order=desc&limit=100").get("data", [])
    messages = []
    for item in reversed(items):
        if item.get("type") != "message" or item.get("role") not in ("user", "assistant"):
            continue
        text = "\n".join(part["text"] for part in item.get("content", [])
                         if part.get("type") in ("input_text", "output_text") and isinstance(part.get("text"), str))
        if text:
            messages.append({"id": item["id"], "role": item["role"], "text": text,
                             "phase": item.get("phase"), "status": item.get("status")})
    turn = api("GET", path + "/turns?order=desc&limit=1").get("data", [])
    result = {**chat_summary(session), "messages": messages,
              "turnStatus": turn[0].get("status") if turn else None}
    if turn and turn[0].get("status") == "failed":
        result["turnError"] = "O Codex não conseguiu concluir esta solicitação."
    return result


def validated_message(body):
    text = body.get("text")
    request_id = body.get("requestId")
    if not isinstance(text, str) or not text.strip() or len(text) > 32000:
        raise PortalError(400, "Digite uma mensagem de até 32.000 caracteres.")
    if not isinstance(request_id, str) or not REQUEST_ID.fullmatch(request_id):
        raise PortalError(400, "Identificador de envio inválido.")
    return text.strip(), request_id


def start(owner, text, request_id):
    fingerprint = hashlib.sha256(text.encode()).hexdigest()
    with closing(sqlite3.connect(JOURNAL)) as db:
        db.execute("CREATE TABLE IF NOT EXISTS starts (owner TEXT, request_id TEXT, fingerprint TEXT, "
                   "session_id TEXT, PRIMARY KEY(owner, request_id))")
        saved = db.execute("SELECT fingerprint, session_id FROM starts WHERE owner=? AND request_id=?",
                           (owner, request_id)).fetchone()
        if saved:
            if saved[0] != fingerprint:
                raise PortalError(409, "Este envio já foi utilizado.")
            if saved[1]:
                return get_session(owner, saved[1])
            found = list_sessions(owner, request_id)
            if len(found) == 1:
                db.execute("UPDATE starts SET session_id=? WHERE owner=? AND request_id=?",
                           (found[0]["id"], owner, request_id))
                db.commit()
                return found[0]
            raise PortalError(409, "O início da conversa ainda está sem confirmação. Atualize a lista de conversas.")
        db.execute("INSERT INTO starts VALUES (?, ?, ?, NULL)", (owner, request_id, fingerprint))
        db.commit()
        try:
            session = api("POST", data={
                "agent": {"model": MODEL, "service_tier": "default", "reasoning": {"effort": "medium"},
                          "instructions": "Responda em português por padrão. Ajude com programação e execute testes "
                                          "no workspace quando pertinente. Declare com precisão o que executou."},
                "environment": {"type": "openai_hosted"},
                "metadata": {"app": APP, "owner": owner, "request_id": request_id,
                             "title": " ".join(text.split())[:100]},
                "input": text,
            })
        except PortalError as error:
            if error.status in (400, 429):
                db.execute("DELETE FROM starts WHERE owner=? AND request_id=?", (owner, request_id))
                db.commit()
            raise
        db.execute("UPDATE starts SET session_id=? WHERE owner=? AND request_id=?",
                   (session["id"], owner, request_id))
        db.commit()
        return session


def handle_portal(identity, body):
    try:
        owner = owner_id(identity)
        operation = body["action"]
        if operation == "codex_list":
            chats = [chat_summary(item) for item in list_sessions(owner)]
            return success({"chats": chats})
        if operation == "codex_status":
            return success(snapshot(get_session(owner, body.get("sessionId"))))
        if operation == "codex_start":
            text, request_id = validated_message(body)
            with MUTATION_LOCK:
                session = start(owner, text, request_id)
            return success(chat_summary(session))
        if operation in ("codex_send", "codex_cancel"):
            with MUTATION_LOCK:
                session = get_session(owner, body.get("sessionId"))
                path = "/" + session["id"] + "/events"
                if operation == "codex_send":
                    text, request_id = validated_message(body)
                    if session.get("status") != "idle":
                        raise PortalError(409, "Aguarde o Codex concluir a solicitação atual.")
                    api("POST", path, {"events": [{"type": "agent.session.input.message", "input": [
                        {"role": "user", "content": [{"type": "input_text", "text": text}]}
                    ]}]}, idempotency=request_id)
                elif session.get("status") in ("in_progress", "requires_action"):
                    api("POST", path, {"events": [{"type": "agent.session.input.cancel"}]})
            return success({**chat_summary(session), "status": "in_progress"})
        raise PortalError(400, "Operação Codex inválida.")
    except PortalError as error:
        return error.status, {"error": str(error)}
    except (OSError, sqlite3.Error, ValueError):
        return 503, {"error": "O Codex está temporariamente indisponível. Atualize a conversa."}


def success(result):
    return 200, {"status": "processed", "messages": [], "codex": result}

"""Private, read-only assistant for the existing Energético WhatsApp gateway.

The gateway must authenticate the event and resolve phone-number identities
itself (never extract a phone from message text or treat a LID as a phone).
The backend must independently verify the bound Microsoft identity using
its existing authorization path. Neither WhatsApp credentials nor personal
phone numbers are stored in this source.
"""
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
import re
from zoneinfo import ZoneInfo

TZ = ZoneInfo("America/Sao_Paulo")
PHONE = re.compile(r"[1-9][0-9]{7,14}")
ID = re.compile(r"[1-9][0-9]{0,9}")
MAX_INPUT = 2000
MAX_REPLY = 3500
READ_TOOLS = {
    "conexao_energetico": ({}, ()),
    "consultar_lancamentos_do_dia": ({"data": "date", "pagina": "page"}, ()),
    "consultar_lancamentos": ({"busca": "text", "inicio": "date", "fim": "date", "pagina": "page"}, ()),
    "detalhar_lancamento": ({"id": "id"}, ("id",)),
    "consultar_notas_pendentes": ({"busca": "text", "pagina": "page"}, ()),
    "consultar_provisoes_pendentes": ({"busca": "text", "pagina": "page"}, ()),
    "consultar_saldo_sicoob": ({}, ()),
    "consultar_presencas": ({"data": "date"}, ("data",)),
    "comparar_precos_fornecedores": (
        {"produto": "text", "produto_exato": "bool", "obra": "text", "unidade": "text",
         "inicio": "date", "fim": "date", "pagina": "page"}, ("produto",)),
    "totalizar_pagamentos_contrato": (
        {"id_contrato": "id", "inicio": "date", "fim": "date", "pagina": "page"}, ("id_contrato",)),
    "consolidar_custos_obra": (
        {"obra": "text", "inicio": "date", "fim": "date", "pagina": "page"}, ("obra",)),
}
HELP = (
    "Assistente privado Energético — consultas (somente leitura).\n"
    "Exemplos:\n"
    "• Quais lançamentos fiz hoje?\n"
    "• Quanto gastei na obra Xavante?\n"
    "• Comparar preços de prego\n"
    "• Quanto paguei no contrato 123?\n"
    "• Qual o saldo do Sicoob?\n"
    "• Notas fiscais pendentes\n"
    "• Provisões pendentes\n"
    "• /buscar fornecedor ou produto\n"
    "• /detalhar 123\n"
    "• /presencas hoje\n"
    "Não efetuo pagamentos, aprovações, exclusões ou alterações por este assistente."
)


def phone(value):
    """Canonical digits only: no suffix aliases, DDD guessing or fuzzy matching."""
    if not isinstance(value, str):
        raise ValueError("Telefone inválido.")
    canonical = value.removeprefix("+")
    if not PHONE.fullmatch(canonical):
        raise ValueError("Telefone inválido.")
    return canonical


@dataclass(frozen=True)
class Binding:
    assistant_phone: str
    owner_phone: str
    owner_oid: str
    owner_email: str

    def __post_init__(self):
        object.__setattr__(self, "assistant_phone", phone(self.assistant_phone))
        object.__setattr__(self, "owner_phone", phone(self.owner_phone))
        if self.assistant_phone == self.owner_phone:
            raise ValueError("O telefone do assistente deve ser distinto do proprietário.")
        if (not isinstance(self.owner_oid, str) or not self.owner_oid.strip() or
                not isinstance(self.owner_email, str) or "@" not in self.owner_email):
            raise ValueError("Vínculo Microsoft incompleto.")


@dataclass(frozen=True)
class TrustedInbound:
    # These values come from the authenticated gateway/device session, not JSON
    # or text provided by the sender. Unresolved LIDs must be rejected upstream.
    transport_verified: bool
    incoming: bool
    private_chat: bool
    assistant_phone: str
    sender_phone: str
    chat_phone: str
    message_id: str
    text: str


def authorized(binding, event):
    if (not isinstance(event, TrustedInbound) or event.transport_verified is not True
            or event.incoming is not True or event.private_chat is not True
            or not isinstance(event.message_id, str) or not event.message_id
            or len(event.message_id) > 200):
        return False
    try:
        return (phone(event.assistant_phone) == binding.assistant_phone
                and phone(event.sender_phone) == binding.owner_phone
                and phone(event.chat_phone) == binding.owner_phone)
    except ValueError:
        return False


def validate_args(tool, args):
    """Allow only official read tools and their explicitly supported parameters."""
    if tool not in READ_TOOLS or not isinstance(args, dict):
        raise ValueError("Ferramenta não autorizada.")
    allowed, required = READ_TOOLS[tool]
    if set(args) - set(allowed) or set(required) - set(args):
        raise ValueError("Parâmetros inválidos.")
    for key, value in args.items():
        kind = allowed[key]
        if kind == "text":
            if (not isinstance(value, str) or not value.strip() or len(value) > 512
                    or any(ord(char) < 32 for char in value)):
                raise ValueError("Texto inválido.")
        elif kind in ("id", "page"):
            if type(value) is not int or not 1 <= value <= 2147483647:
                raise ValueError("Identificador inválido.")
        elif kind == "bool":
            if type(value) is not bool:
                raise ValueError("Valor booleano inválido.")
        elif kind == "date":
            if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
                raise ValueError("Data inválida.")
            if date.fromisoformat(value).isoformat() != value:
                raise ValueError("Data inválida.")
    if args.get("inicio") and args.get("fim") and args["inicio"] > args["fim"]:
        raise ValueError("Período inválido.")
    return tool, dict(args)


def civil_day(value, today):
    normalized = value.strip().casefold()
    if normalized == "hoje":
        return today.isoformat()
    if normalized == "ontem":
        return (today - timedelta(days=1)).isoformat()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", normalized):
        return date.fromisoformat(normalized).isoformat()
    if re.fullmatch(r"\d{2}/\d{2}/\d{4}", normalized):
        return datetime.strptime(normalized, "%d/%m/%Y").date().isoformat()
    raise ValueError("Use hoje, ontem ou uma data válida.")


def intent(text, today):
    """Deterministic Portuguese routing for common questions; not a free-form LLM."""
    message = text.strip().rstrip("?!").strip()
    match = re.fullmatch(r"/(?:assistente|ajuda|help)", message, re.I)
    if match:
        return None
    for pattern, tool, field in (
        (r"/(?:obra|custos)\s+(.+)", "consolidar_custos_obra", "obra"),
        (r"(?:quanto (?:já )?gastei|quais (?:são|sao) os custos|total de custos) (?:na|da) obra\s+(.+)", "consolidar_custos_obra", "obra"),
        (r"/pre[cç]os\s+(.+)", "comparar_precos_fornecedores", "produto"),
        (r"compar(?:ar|e) (?:os )?pre[cç]os (?:de|do|da)\s+(.+)", "comparar_precos_fornecedores", "produto"),
        (r"qual fornecedor vendeu\s+(.+?)\s+mais barato", "comparar_precos_fornecedores", "produto"),
        (r"/buscar\s+(.+)", "consultar_lancamentos", "busca"),
        (r"/notas\s+(.+)", "consultar_notas_pendentes", "busca"),
        (r"/provis[oõ]es\s+(.+)", "consultar_provisoes_pendentes", "busca"),
    ):
        if match := re.fullmatch(pattern, message, re.I):
            return tool, {field: match.group(1).strip()}
    for pattern, tool, field in (
        (r"(?:/contrato|quanto (?:já )?paguei (?:no|ao|pelo) contrato)\s+(\d+)", "totalizar_pagamentos_contrato", "id_contrato"),
        (r"/detalhar\s+(\d+)", "detalhar_lancamento", "id"),
    ):
        if match := re.fullmatch(pattern, message, re.I):
            if not ID.fullmatch(match.group(1)):
                raise ValueError("ID inválido.")
            return tool, {field: int(match.group(1))}
    if match := re.fullmatch(r"(?:/lan[cç]amentos|quais lan[cç]amentos (?:eu )?fiz)\s+(.+)", message, re.I):
        return "consultar_lancamentos_do_dia", {"data": civil_day(match.group(1), today)}
    if match := re.fullmatch(r"/presen[cç]as(?:\s+(.+))?", message, re.I):
        return "consultar_presencas", {"data": civil_day(match.group(1) or "hoje", today)}
    if re.fullmatch(r"/saldo|(?:qual\s+(?:(?:é|e)\s+)?)?(?:o\s+)?saldo (?:do )?sicoob", message, re.I):
        return "consultar_saldo_sicoob", {}
    if re.fullmatch(r"/notas|(?:quais )?notas (?:fiscais )?(?:estão )?pendentes", message, re.I):
        return "consultar_notas_pendentes", {}
    if re.fullmatch(r"/provis[oõ]es|(?:quais )?provis[oõ]es (?:estão )?pendentes", message, re.I):
        return "consultar_provisoes_pendentes", {}
    if re.fullmatch(r"/conex[aã]o", message, re.I):
        return "conexao_energetico", {}
    return None


def brl(value):
    if value is None or isinstance(value, bool):
        return "não confirmado"
    try:
        amount = Decimal(str(value))
        if not amount.is_finite():
            return "não confirmado"
        return "R$ " + format(amount, ",.2f").translate(str.maketrans(",.", ".,"))
    except (InvalidOperation, ValueError):
        return "não confirmado"


def item_label(value):
    if isinstance(value, (str, int, float)):
        return re.sub(r"[\x00-\x1f\x7f]", " ", str(value))[:160]
    return ""


def render(tool, result):
    if not isinstance(result, dict) or result.get("isError") or result.get("error"):
        return "O Energético não confirmou esta consulta. Tente novamente no aplicativo."
    if result.get("notice"):
        return item_label(result["notice"])
    if tool == "conexao_energetico":
        return "Conexão Microsoft verificada." if result.get("conectado") is True else "Conexão Microsoft não confirmada."
    if tool == "consultar_saldo_sicoob":
        return f"Saldo Sicoob: {brl(result.get('saldo'))}\nReferência: {item_label(result.get('referencia')) or 'não confirmada'}"
    if tool == "consultar_lancamentos_do_dia":
        lines = ["Atividade de lançamentos: " + item_label(result.get("data"))]
        for key, label in [("criados", "Criados"), ("editados", "Editados"),
                           ("criados_sem_autoria_confirmada", "Sem autoria confirmada")]:
            group = result.get(key, {})
            lines.append(f"{label}: {group.get('quantidade', 'não confirmado')} — {brl(group.get('valor_total'))}")
        return "\n".join(lines)
    if tool in ("comparar_precos_fornecedores", "totalizar_pagamentos_contrato", "consolidar_custos_obra"):
        summary = result.get("resumo")
        if not isinstance(summary, dict):
            return "O Energético não confirmou a consolidação."
        lines = [f"Total registrado: {brl(summary.get('valor_total'))}",
                 f"Lançamentos: {summary.get('quantidade_lancamentos', 'não confirmado')}"]
        if summary.get("lancamentos_sem_valor"):
            lines.append(f"Subtotal confirmado: {brl(summary.get('subtotal_confirmado'))}; há registros sem valor.")
        if tool == "consolidar_custos_obra":
            lines += [f"Pago: {brl(summary.get('pagos', {}).get('valor_total'))}",
                      f"Sem data de pagamento: {brl(summary.get('sem_data_pagamento', {}).get('valor_total'))}"]
        groups = result.get("grupos") or []
        for group in groups[:8]:
            if not isinstance(group, dict):
                continue
            if tool == "comparar_precos_fornecedores":
                name = " / ".join(item_label(group.get(field)) for field in ("PRODUTO", "UN", "FORNECEDOR"))
                value = brl(group.get("preco_unitario_medio_ponderado_sem_frete")) + " por unidade (sem frete)"
            else:
                name = " / ".join(item_label(group.get(field)) for field in ("ETAPA", "MEDICAOPARCIAL", "FORNECEDOR") if group.get(field))
                value = brl(group.get("valor_total"))
            lines.append(name + ": " + value)
        if len(groups) > 8 or result.get("quantidade_grupos", 0) > len(groups):
            lines.append("Mais grupos disponíveis no relatório completo.")
        if result.get("observacao"):
            lines.append(item_label(result["observacao"]))
        return "\n".join(lines)
    if tool == "detalhar_lancamento":
        row = result.get("item")
        if not isinstance(row, dict):
            return "Lançamento não confirmado."
        fields = row.get("fields") or {}
        return ("Lançamento " + item_label(row.get("id")) + "\n"
                + item_label(fields.get("FORNECEDOR")) + " — " + item_label(fields.get("PRODUTO"))
                + "\nTotal: " + brl(row.get("total")))
    rows = result.get("rows")
    if isinstance(rows, list):
        count = result.get("count", result.get("resultados", len(rows)))
        lines = [f"Registros encontrados: {count}"]
        for row in rows[:8]:
            if not isinstance(row, dict):
                continue
            fields = row.get("fields") or row
            label = " / ".join(item_label(v) for v in (
                row.get("id"), fields.get("FORNECEDOR") or fields.get("fornecedor") or fields.get("supplier"),
                fields.get("PRODUTO") or fields.get("produto") or fields.get("nome") or fields.get("name")) if v)
            if row.get("total") is not None:
                label += ": " + brl(row.get("total"))
            if label:
                lines.append(label)
        if count != len(rows) or len(rows) > 8:
            lines.append("Resultado resumido. Consulte a galeria para todos os registros.")
        return "\n".join(lines)
    return "A resposta recebida não pôde ser validada. Consulte o aplicativo."


def handle(binding, event, verify_microsoft, claim_message, invoke_read_tool,
           resolve_intent=None, today=None):
    """Return text or None. Caller may send ONLY to the verified private chat.

    verify_microsoft must validate the existing private account binding, not
    construct a new identity from the phone or from a caller-supplied email.
    claim_message must atomically deduplicate within the gateway's durable
    authenticated event journal. invoke_read_tool uses the verified Microsoft
    session and existing authorization on each request, never a master token.
    An optional model resolver sees only the owner's text, after authorization;
    its output must still pass the same strict read-only validation.
    """
    if not authorized(binding, event):
        return None
    # No state changes, model calls, SharePoint reads or replies for untrusted
    # senders, groups, historical unresolved identities, or unverified sessions.
    try:
        identity = verify_microsoft()
    except Exception:
        return None
    try:
        if (not isinstance(identity, dict) or identity.get("oid") != binding.owner_oid
                or str(identity.get("email", "")).casefold() != binding.owner_email.casefold()):
            return None
        if not claim_message(event.message_id):
            return None
        if not isinstance(event.text, str) or not event.text.strip() or len(event.text) > MAX_INPUT:
            return "Envie uma consulta por texto com até 2.000 caracteres."
        try:
            query = intent(event.text, today or datetime.now(TZ).date())
            if query is None and resolve_intent is not None and event.text.strip().casefold() not in ("/assistente", "/ajuda", "/help"):
                query = resolve_intent(event.text, {name: (dict(spec), tuple(required))
                                                    for name, (spec, required) in READ_TOOLS.items()})
            if query is None:
                return HELP
            tool, args = validate_args(*query)
        except (TypeError, ValueError, KeyError):
            return "Consulta não reconhecida ou não autorizada. " + HELP
        result = invoke_read_tool(identity, tool, args)
        return render(tool, result)[:MAX_REPLY]
    except Exception:
        # Never return arbitrary backend exceptions, token material, or raw
        # SharePoint responses to WhatsApp.
        return "Não foi possível confirmar a consulta no Energético. Tente novamente pelo aplicativo."

def dispatch_message(binding, event, verify_microsoft, claim_message, invoke_read_tool,
                     send_private_reply, resolve_intent=None, today=None):
    """Gateway hook; reply destination is never taken from a model or a query."""
    answer = handle(binding, event, verify_microsoft, claim_message, invoke_read_tool,
                    resolve_intent, today)
    if answer is None:
        return False
    # Recheck trusted routing immediately before handing the reply to WhatsApp.
    if not authorized(binding, event):
        return False
    # The gateway must resolve this canonical phone to the same direct chat,
    # and report its own send acknowledgement; no selectable destination.
    send_private_reply(binding.owner_phone, event.message_id, answer)
    return True

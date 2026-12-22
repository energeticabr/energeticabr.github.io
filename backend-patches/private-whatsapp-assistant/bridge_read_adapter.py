"""Map the private assistant's read tools to the existing Energético bridge.

The transport callback MUST enforce the normal Microsoft authorization for
the verified owner and return the actual bridge response. This module does
not construct bearer tokens, call private HTTP endpoints, or elevate access.
"""
import json
import unicodedata

from private_whatsapp_assistant import validate_args


def _norm(value):
    return "".join(c for c in unicodedata.normalize("NFKD", str(value or ""))
                   if not unicodedata.combining(c)).casefold()


def _section(response, key):
    if (not isinstance(response, dict) or response.get("status") not in
            {"processed", "processed_with_recovery"} or response.get("error")):
        raise ValueError("A VM não confirmou a consulta.")
    result = response.get(key)
    if not isinstance(result, dict):
        raise ValueError("A VM não devolveu os dados solicitados.")
    return result


def make_dispatcher(call_authorized_bridge):
    """The caller supplies a verified, existing identity + authorization path."""
    def invoke(identity, tool, args):
        tool, args = validate_args(tool, args)
        def call(action, key, **extra):
            return _section(call_authorized_bridge(identity, {"action": action, **extra}), key)
        def gallery(operation, payload):
            return call("launch_gallery", "launchGallery", operation=operation, payload=payload)
        page = args.get("pagina", 1)
        if tool == "conexao_energetico":
            # The assistant entry has already verified the live Microsoft binding.
            return {"conectado": True}
        if tool == "consultar_lancamentos_do_dia":
            return gallery("activity", {"page": page, **({"date": args["data"]} if "data" in args else {})})
        if tool == "consultar_lancamentos":
            filters = {source: args[key] for key, source in
                       (("busca", "search"), ("inicio", "dateStart"), ("fim", "dateEnd")) if key in args}
            return gallery("snapshot", {"filters": filters, "page": page, "pageSize": 25})
        if tool == "detalhar_lancamento":
            return gallery("detail", {"id": args["id"]})
        if tool == "consultar_saldo_sicoob":
            balance = call("sicoob_balance", "sicoobBalance")
            cents = balance.get("balanceCents")
            if type(cents) is not int:
                raise ValueError("Saldo inválido.")
            return {"saldo": cents / 100, "referencia": balance.get("asOf")}
        if tool == "consultar_presencas":
            return call("rhid_attendance_report", "attendanceReport", date=args["data"])
        if tool in {"consultar_notas_pendentes", "consultar_provisoes_pendentes"}:
            snapshot = (call("pending_notes_snapshot", "pendingNotes") if tool == "consultar_notas_pendentes"
                        else call("pending_provisions_snapshot", "pendingProvisions", sourceKind="provision-description"))
            rows = snapshot.get("rows")
            if not isinstance(rows, list):
                raise ValueError("Lista não confirmada.")
            search = _norm(args.get("busca", ""))
            selected = [r for r in rows if not search or search in _norm(json.dumps(r, ensure_ascii=False))]
            return {"rows": selected[(page-1)*40:page*40], "count": len(selected)}
        # Reuses the native consolidation route prepared in MCP change #1737.
        common = {"page": page, **{target: args[key] for key, target in
                   (("inicio", "start"), ("fim", "end")) if key in args}}
        if tool == "totalizar_pagamentos_contrato":
            return gallery("report", {"kind": "contract_payments", "contract": str(args["id_contrato"]), **common})
        if tool == "consolidar_custos_obra":
            return gallery("report", {"kind": "project_costs", "branch": args["obra"], **common})
        if tool == "comparar_precos_fornecedores":
            product = args["produto"]
            # The native report requires an exact product name. Resolve an
            # unambiguous catalog value from a bounded current snapshot;
            # never compare unlike products or silently truncate a search.
            if not args.get("produto_exato"):
                snap = gallery("snapshot", {"filters": {"search": product, **({"branch": args["obra"]} if "obra" in args else {})},
                                            "page": 1, "pageSize": 50})
                rows = snap.get("rows")
                if not isinstance(rows, list):
                    raise ValueError("Catálogo não confirmado.")
                matches = set()
                for row in rows:
                    fields = row.get("fields", {}) if isinstance(row, dict) else {}
                    name = fields.get("PRODUTO")
                    if isinstance(name, str) and all(term in _norm(name) for term in _norm(product).split()):
                        matches.add(name)
                exact = {name for name in matches if _norm(name) == _norm(product)}
                if len(exact) == 1:
                    product = next(iter(exact))
                elif len(matches) == 1 and snap.get("count") == len(rows):
                    product = next(iter(matches))
                else:
                    return {"notice": "Informe o nome exato do produto cadastrado. Produtos encontrados na primeira página: "
                            + ", ".join(sorted(matches)[:8])}
            return gallery("report", {"kind": "prices", "product": product, **common,
                                      **{target: args[key] for key, target in
                                         (("obra", "branch"), ("unidade", "unit")) if key in args}})
        raise ValueError("Ferramenta não autorizada.")
    return invoke

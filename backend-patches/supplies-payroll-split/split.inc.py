"""Chat allocation by IDFOLHA and rubrica, using the existing FOLHAPGTO journal."""

from contextlib import ExitStack
from copy import deepcopy
from secrets import token_hex

SPLIT_PREFIX = "launch_payroll_split"
SPLIT_KEY = "supplies_split"
SPLIT_PAGE = 6
SPLIT_HISTORY_LIMIT = 32


def split_action(reply, title):
    return {"id": reply, "reply": reply, "title": title}


def split_enabled(state, entry):
    return (state.get("flow") == "launch" and bool(entry)
            and not any(entry.get(key) for key in ("FOLHAPGTO_ID", "provision_id", "payroll_supplier")))


def split_sheet_action(state, entry, options, total):
    if not split_enabled(state, entry) or total < Decimal(".02") or len({option["id"] for option in options}) < 2:
        return []
    return [split_action(f"{SPLIT_PREFIX}_sheets:{entry['item_id']}", "➕ VINCULAR A MAIS DE UM IDFOLHA")]


def split_type_actions(state, entry, total, actions, shared):
    if not split_enabled(state, entry) or shared or total < Decimal(".02"):
        return actions
    return actions + [split_action(f"{SPLIT_PREFIX}_rubrics:{entry['item_id']}", "➕ USAR MAIS DE UMA RUBRICA")]


def split_step(draft, phase):
    draft.update(phase=phase, nonce=token_hex(6), page=0)


def split_history_snapshot(draft):
    snapshot = deepcopy(draft)
    snapshot.pop("back_history", None)
    return snapshot


def split_available_sheets(engine, entry):
    supplier = engine._launch_payroll_sheet_supplier(entry)
    return {
        str(option["id"]): {
            "sheetId": str(option["id"]),
            "supplier": supplier,
            "reference": engine._launch_payroll_month_label(
                engine._launch_payroll_month_key(option["source_values"]["MESREFERENCIA"])),
        }
        for option in engine._launch_payroll_sheets_for_supplier(supplier)
    }


def split_catalog(engine, legacy):
    if __package__:
        from . import financial_catalog_registration as catalog
    else:
        import financial_catalog_registration as catalog
    if hasattr(catalog, "payroll_choices"):
        return dict(catalog.payroll_choices(engine, legacy))
    # The build mirror predates the inline catalog editor. Read the same list
    # so both roots offer identical rubrics for a split.
    rows = engine.sharepoint.get_options({"key": "launch_payroll_types", "source": {
        "type": "sharepoint_list", "list": "CADASTROTIPOPAGAMENTO", "id_field": "Id",
        "label_field": "TIPOPGTO", "value_field": "TIPOPGTO", "fetch_all_pages": True, "top": 5000,
    }}, {})
    aliases = {folded(title): key for key, title in legacy}
    return {aliases.get(folded(row["value"]), f"launch_payroll_type_catalog_{row['id']}"): text(row["value"])
            for row in rows if text(row.get("value")) and identifier(row.get("id"))}


def split_prompt(engine, state, etag, legacy):
    pending = state.get("pending_launch_payroll") or {}
    draft = pending.get(SPLIT_KEY)
    if not draft:
        return None
    prefix = f"{SPLIT_PREFIX}:{draft['nonce']}:"
    phase = draft["phase"]
    sheets = draft["sheets"]
    if phase == "retry":
        question = "O RATEIO FOI CONFIRMADO. DESEJA CONFERIR NOVAMENTE AS LINHAS E OS ANEXOS?"
        actions = [split_action(prefix + "confirm", "🔄 TENTAR NOVAMENTE")]
    else:
        actions = []
        choices = []
        if phase in {"sheet_first", "sheet_second"}:
            ordinal = "PRIMEIRO" if phase == "sheet_first" else "SEGUNDO"
            question = f"ESCOLHA O {ordinal} IDFOLHA"
            choices = [(f"sheet:{sheet['sheetId']}", f"IDFOLHA {sheet['sheetId']} • {sheet['reference']}")
                       for sheet in draft["destinations"].values()
                       if not sheets or sheet["sheetId"] != sheets[0]["sheetId"]]
        elif phase in {"rubric", "rubric_first", "rubric_second"}:
            sheet = sheets[draft["sheet_index"]]
            ordinal = {"rubric": "A RUBRICA", "rubric_first": "A PRIMEIRA RUBRICA", "rubric_second": "A SEGUNDA RUBRICA"}[phase]
            question = f"ESCOLHA {ordinal} PARA O IDFOLHA {sheet['sheetId']} ({sheet['reference']}) • {salary_money(sheet['amountCents'])}"
            try:
                choices = [(f"rubric:{key}", value) for key, value in split_catalog(engine, legacy).items()
                           if folded(value) != folded(draft.get("first_rubric"))]
            except Exception:
                engine._send_text(state, "NÃO FOI POSSÍVEL CONSULTAR AS RUBRICAS. TENTE NOVAMENTE.")
                actions.append(split_action(prefix + "refresh", "🔄 TENTAR NOVAMENTE"))
            if phase == "rubric" and len(choices) > 1 and sheet["amountCents"] >= 2:
                actions.append(split_action(prefix + "multiple", "➕ USAR MAIS DE UMA RUBRICA"))
        elif phase == "review":
            lines = "\n".join(f"IDFOLHA {line['sheetId']} ({line['reference']}) • {line['paymentType']} • {salary_money(line['amountCents'])}"
                              for line in draft["lines"])
            question = f"CONFIRA O RATEIO DO LANÇAMENTO {draft['origin']}\n{lines}\nTOTAL: {salary_money(draft['total'])}"
            actions.append(split_action(prefix + "confirm", "✅ CONFIRMAR RATEIO"))
        else:
            first = phase.endswith("_first")
            sheet_amount = phase.startswith("sheet_")
            sheet = sheets[int(not first) if sheet_amount else draft["sheet_index"]]
            limit = (draft["total"] if sheet_amount else sheet["amountCents"])
            value = 0 if first else limit - draft["first_amount"]
            target = (f"IDFOLHA {sheet['sheetId']} ({sheet['reference']})" if sheet_amount
                      else draft["first_rubric"] if first else draft["second_rubric"])
            question = f"QUAL O VALOR PARA {target}? {'TOTAL A DIVIDIR' if first else 'SALDO'}: {salary_money(limit if first else value)}"
            label = f"CONFIRMAR {salary_money(value)}" if value else "DIGITE O VALOR EM REAIS"
            actions.append(split_action(prefix + f"amount:{value}", label))
        if choices:
            if phase in {"rubric", "rubric_first", "rubric_second"}:
                actions += [split_action(prefix + key, label) for key, label in choices]
            else:
                last_page = (len(choices) - 1) // SPLIT_PAGE
                page = min(draft["page"], last_page)
                actions += [split_action(prefix + key, label)
                            for key, label in choices[page * SPLIT_PAGE:(page + 1) * SPLIT_PAGE]]
                if page:
                    actions.append(split_action(prefix + f"page:{page - 1}", "⬅️ OPÇÕES ANTERIORES"))
                if page < last_page:
                    actions.append(split_action(prefix + f"page:{page + 1}", "➡️ MAIS OPÇÕES"))
        actions.append(split_action(prefix + "cancel", "↩️ RECOMEÇAR ESCOLHA"))
    etag = engine._save(state, etag)
    engine._send_actions(state, question, actions, allow_back=False, include_draft=False)
    return {"status": "awaiting_launch_payroll_split", "batch_id": state["batch_id"], "etag": etag}


def split_normal_prompt(engine, state, etag, mode):
    if mode == "sheet":
        return engine._prompt_launch_payroll_sheet_for_current_supplier(state, etag)
    return engine._prompt_launch_payroll_type(state, etag)


def split_back(engine, state, etag, legacy):
    pending = state.get("pending_launch_payroll") or {}
    draft = pending.get(SPLIT_KEY)
    if not draft:
        return None
    if draft.get("write") or draft.get("phase") == "retry":
        return split_prompt(engine, state, etag, legacy)
    history = draft.get("back_history")
    if isinstance(history, list) and history:
        previous = history.pop()
        if isinstance(previous, dict):
            previous["back_history"] = history
            previous["nonce"] = token_hex(6)
            pending[SPLIT_KEY] = previous
            return split_prompt(engine, state, etag, legacy)
    pending.pop(SPLIT_KEY)
    return split_normal_prompt(engine, state, etag, draft.get("mode", "type"))


def split_start(engine, state, etag, mode, raw, legacy):
    pending = state.get("pending_launch_payroll") or {}
    entries = pending.get("selected_entries") or []
    index = int(pending.get("sheet_entry_index" if mode == "sheet" else "type_index", 0))
    entry = entries[index] if 0 <= index < len(entries) else None
    if (not split_enabled(state, entry)
            or raw != f"{SPLIT_PREFIX}_{'sheets' if mode == 'sheet' else 'rubrics'}:{entry['item_id']}"
            or pending.get("awaiting_sheet_mode") or pending.get("awaiting_shared_month")
            or pending.get("awaiting_type_mode") or pending.get("shared_type") or pending.get("allowance_retry")
            or pending.get("salary_cap_offer") or pending.get("salary_cap_write") or pending.get("measurement_link")
            or mode == "type" and pending.get("type_assignment_mode") == "shared"):
        return split_normal_prompt(engine, state, etag, mode)
    try:
        total = cents(engine._launch_payroll_total(entry["fields"]))
        if total < 2:
            fail("invalid_amount", "O valor precisa permitir duas parcelas positivas.")
        destinations = split_available_sheets(engine, entry)
        if mode == "sheet":
            if len(destinations) < 2:
                fail("payroll_sheet_unavailable", "O fornecedor precisa ter dois IDFOLHA disponíveis.")
            sheets = []
        else:
            selected = destinations.get(str(entry.get("IDFOLHA")))
            if not selected:
                fail("payroll_sheet_unavailable", "A folha selecionada não está disponível.")
            sheets = [dict(selected, amountCents=total)]
    except Exception as exc:
        engine._send_text(state, str(exc) if isinstance(exc, LaunchGalleryError) else "NÃO FOI POSSÍVEL CONFERIR AS FOLHAS. TENTE NOVAMENTE.")
        return split_normal_prompt(engine, state, etag, mode)
    draft = {"mode": mode, "index": index, "origin": str(entry["item_id"]), "total": total,
             "destinations": destinations, "sheets": sheets, "sheet_index": 0, "lines": []}
    split_step(draft, "sheet_first" if mode == "sheet" else "rubric_first")
    pending[SPLIT_KEY] = draft
    state["options"] = []
    state.pop("option_pagination", None)
    return split_prompt(engine, state, etag, legacy)


def split_money(raw):
    value = str(raw).strip()
    if re.fullmatch(r"(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}", value):
        value = value.replace(".", "").replace(",", ".")
    if not re.fullmatch(r"\d{1,16}(?:\.\d{1,2})?", value):
        return 0
    return int(Decimal(value) * 100)


def split_finish_sheet(draft, rubrics):
    sheet = draft["sheets"][draft["sheet_index"]]
    for rubric, amount in rubrics:
        draft["lines"].append(dict(sheet, paymentType=rubric, amountCents=amount))
    draft["sheet_index"] += 1
    split_step(draft, "rubric" if draft["sheet_index"] < len(draft["sheets"]) else "review")


def split_reply(engine, event, state, etag, legacy, copy_attachment, mode):
    pending = state.get("pending_launch_payroll") or {}
    draft = pending.get(SPLIT_KEY)
    raw = str(event.get("reply_id") or event.get("text") or "").strip()
    if not draft and not raw.startswith(SPLIT_PREFIX):
        return None
    engine._mark_processed(state, event.get("message_id"))
    if not draft:
        return split_start(engine, state, etag, mode, raw, legacy)
    prefix = f"{SPLIT_PREFIX}:{draft['nonce']}:"
    verb, _, value = raw.removeprefix(prefix).partition(":") if raw.startswith(prefix) else ("", "", "")
    phase = draft["phase"]
    if raw == "navigation_back":
        return split_back(engine, state, etag, legacy)
    before = split_history_snapshot(draft)
    before_nonce = draft.get("nonce")
    if verb == "cancel" and phase != "retry":
        pending.pop(SPLIT_KEY)
        return split_normal_prompt(engine, state, etag, mode)
    if verb == "confirm" and phase in {"review", "retry"}:
        return split_write(engine, state, etag, legacy, copy_attachment)
    if verb == "page" and value.isdigit() and len(value) <= 3:
        draft["page"] = int(value)
    elif phase in {"sheet_first", "sheet_second"} and verb == "sheet":
        selected = draft["destinations"].get(value)
        if selected and selected not in draft["sheets"]:
            draft["sheets"].append(dict(selected))
            split_step(draft, "sheet_second" if phase == "sheet_first" else "sheet_amount_first")
    elif phase == "rubric" and verb == "multiple" and draft["sheets"][draft["sheet_index"]]["amountCents"] >= 2:
        split_step(draft, "rubric_first")
    elif phase in {"rubric", "rubric_first", "rubric_second"} and verb == "rubric":
        try:
            rubric = split_catalog(engine, legacy).get(value)
        except Exception:
            rubric = None
        if not rubric or folded(rubric) == folded(draft.get("first_rubric")):
            engine._send_text(state, "ESCOLHA UMA RUBRICA DISPONÍVEL E DIFERENTE DA PRIMEIRA.")
        elif phase == "rubric":
            split_finish_sheet(draft, [(rubric, draft["sheets"][draft["sheet_index"]]["amountCents"])])
        elif phase == "rubric_first":
            draft["first_rubric"] = rubric
            split_step(draft, "rubric_amount_first")
        else:
            draft["second_rubric"] = rubric
            split_step(draft, "rubric_amount_second")
    elif "_amount_" in phase and (verb in {"amount", "money"} or not event.get("reply_id") and not raw.startswith(SPLIT_PREFIX)):
        split_amount(engine, state, draft, phase, verb, value if verb else raw)
    if (draft.get("phase") != "retry" and not draft.get("write")
            and (draft.get("phase") != phase or draft.get("nonce") != before_nonce)):
        history = draft.get("back_history")
        if not isinstance(history, list):
            history = []
        history.append(before)
        draft["back_history"] = history[-SPLIT_HISTORY_LIMIT:]
    return split_prompt(engine, state, etag, legacy)


def split_amount(engine, state, draft, phase, verb, value):
    sheet_amount = phase.startswith("sheet_")
    first = phase.endswith("_first")
    sheet = draft["sheets"][draft["sheet_index"]]
    limit = draft["total"] if sheet_amount else sheet["amountCents"]
    amount = int(value) if verb == "amount" and re.fullmatch(r"\d{1,16}", value) else split_money(value)
    if first and not 0 < amount < limit:
        engine._send_text(state, f"INFORME UM VALOR POSITIVO MENOR QUE {salary_money(limit)}.")
    elif not first and amount != limit - draft["first_amount"]:
        engine._send_text(state, f"O SEGUNDO VALOR DEVE SER {salary_money(limit - draft['first_amount'])} PARA FECHAR O TOTAL.")
    elif first:
        draft["first_amount"] = amount
        split_step(draft, "sheet_amount_second" if sheet_amount else "rubric_second")
    elif sheet_amount:
        draft["sheets"][0]["amountCents"] = draft.pop("first_amount")
        draft["sheets"][1]["amountCents"] = amount
        split_step(draft, "rubric")
    else:
        rubrics = [(draft.pop("first_rubric"), draft.pop("first_amount")), (draft.pop("second_rubric"), amount)]
        split_finish_sheet(draft, rubrics)


def split_salary_groups(g, lines, tokens):
    groups = defaultdict(list)
    for line, token in zip(lines, tokens):
        if folded(line["paymentType"]) != "salario":
            continue
        month, year = (int(part) for part in line["reference"].split("/"))
        key = f"salary:{salary_identity(line['supplier'])}:{year}-{month}"
        groups[key].append((line, token, (year, month)))
    return groups


def split_write_locked(g, engine, state, checkpoint, entry, draft, legacy, copy_attachment):
    origin = draft["origin"]
    lines = draft["lines"]
    write = draft.get("write")
    if not write:
        catalog = set(split_catalog(engine, legacy).values())
        if not all(line["paymentType"] in catalog for line in lines):
            fail("rubric_unavailable", "Uma rubrica deixou de estar disponível. Recomece a escolha.", 409)
        by_origin, historical = history(g)
        launch = read_launch(g, origin)
        if any(salary_identity(launch.get("FORNECEDOR")) != salary_identity(line["supplier"]) for line in lines):
            fail("split_source_changed", "O fornecedor do lançamento mudou. Recomece a escolha da folha.", 409)
        if not launch.get("DATA PGTO EFETUADO"):
            fail("split_unpaid", "O RATEIO ESTÁ GUARDADO NESTA CONVERSA. REGISTRE A DATA DO PAGAMENTO E CONFIRME O RATEIO NOVAMENTE.", 409)
        item = summarize(g, launch, origin_rows(g, origin, by_origin.get(origin, ())), historical)
        if (not item or item.get("applicationPending") or item["remainingCents"] != draft["total"]
                or sum(line["amountCents"] for line in lines) != draft["total"]):
            fail("split_source_changed", "O lançamento mudou ou já tem vínculo. Confira o IDFOLHA e o valor atual.", 409)
        write = {"paidAt": item["paidAt"], "payload": {"id": origin, "confirm": True, "lines": lines,
                 "requestId": f"suprimentos-rateio:{token_hex(12)}", "revision": item["revision"]}}
    payload = write["payload"]
    prefix, fingerprint = batch_request(payload)
    tokens = [prefix + digest(["batch", fingerprint, index]) for index in range(len(lines))]
    groups = split_salary_groups(g, lines, tokens)
    with ExitStack() as locks:
        for key in sorted(groups):
            locks.enter_context(origin_write_lock(g, key))
        locks.enter_context(origin_write_lock(g, origin))
        existing = load_payroll(g, origin)
        current_titles = {row["Title"] for row in existing}
        for key, group in groups.items():
            needed = sum(line["amountCents"] for line, token, _ in group if token not in current_titles)
            if not needed:
                continue
            line, token, month = group[-1]
            rows = salary_reserved_rows(g, key, token)
            known = {row["Title"] for row in rows}
            rows.extend(row for row in existing if row["Title"] not in known)
            available = salary_available(g, line["sheetId"], line["supplier"], month, rows)
            if needed > available:
                fail("salary_split_limit", f"O SALDO DE SALÁRIO EM {line['reference']} É {salary_money(available)}. CONFIRA AS RUBRICAS DO RATEIO.", 409)
        if not draft.get("write"):
            draft["write"] = write
            split_step(draft, "retry")
            checkpoint[0] = engine._save(state, checkpoint[0])
        def hold_salary():
            for key, group in groups.items():
                if group[-1][1] not in current_titles:
                    salary_hold(g, key, group[-1][1], origin)

        partial = False
        try:
            apply_batch(g, origin, payload, before_write=hold_salary)
        except Exception as exc:
            if isinstance(exc, LaunchGalleryError) and exc.code == "payroll_batch_incomplete":
                partial = True
            else:
                for key, group in groups.items():
                    salary_release_hold(g, key, group[-1][1], origin, failed=True)
                raise
        for key, group in groups.items():
            salary_release_hold(g, key, group[-1][1], origin, failed=partial)
        saved = salary_read_written_lines(g, engine, entry, write, tokens, copy_attachment, complete=not partial)
        if not saved:
            uncertain()
        return saved, partial


def split_write(engine, state, etag, legacy, copy_attachment):
    if __package__:
        from .launch_gallery import LaunchGalleryService
    else:
        from launch_gallery import LaunchGalleryService

    pending = state["pending_launch_payroll"]
    draft = pending[SPLIT_KEY]
    entry = pending["selected_entries"][draft["index"]]
    gallery = LaunchGalleryService(engine)
    checkpoint = [etag]
    try:
        saved, partial = split_write_locked(gallery, engine, state, checkpoint, entry, draft, legacy, copy_attachment)
    except Exception as exc:
        etag = checkpoint[0]
        if draft.get("write") and isinstance(exc, LaunchGalleryError) and exc.code in {
                "payroll_sheet_unavailable", "payroll_not_pending", "payroll_existing_link_conflict",
                "payroll_write_rejected", "salary_split_limit", "conflict"}:
            payload = draft["write"]["payload"]
            prefix, _ = batch_request(payload)
            try:
                _, journal, _ = load_reservation(gallery, draft["origin"])
                if not (journal or {}).get("status") == "pending" and not any(
                        row.get("Title", "").startswith(prefix) for row in load_payroll(gallery, draft["origin"])):
                    draft.pop("write")
                    split_step(draft, "review")
            except Exception:
                pass
        if not draft.get("write") or isinstance(exc, LaunchGalleryError) and exc.code == "salary_split_limit":
            engine._send_text(state, str(exc) if isinstance(exc, LaunchGalleryError) else "NÃO FOI POSSÍVEL CONFERIR O RATEIO. TENTE NOVAMENTE.")
        else:
            engine._send_text(state, "NÃO FOI POSSÍVEL CONFERIR TODAS AS LINHAS OU OS ANEXOS. TENTE NOVAMENTE.")
        return split_prompt(engine, state, etag, legacy)

    rows = state.setdefault("sharepoint", {}).setdefault("folhapgto_rows", [])
    rows.extend(row for row in saved if not any(str(existing["item_id"]) == str(row["item_id"]) for existing in rows))
    entry["FOLHAPGTO_ID"] = saved[0]["item_id"]
    entry["IDFOLHA"] = int(saved[0]["fields"]["IDFOLHA"])
    pending.pop(SPLIT_KEY)
    index_key = "sheet_entry_index" if draft["mode"] == "sheet" else "type_index"
    pending[index_key] = draft["index"] + 1
    etag = engine._save(state, checkpoint[0])
    if partial:
        engine._send_text(state, "O SHAREPOINT CONFIRMOU PARTE DO RATEIO. CONFIRA AS LINHAS GRAVADAS E O SALDO NO RELATÓRIO IDFOLHA.")
    else:
        engine._send_text(state, f"✅ RATEIO DO LANÇAMENTO {draft['origin']} GRAVADO EM {len(saved)} LINHA(S).")
    return split_normal_prompt(engine, state, etag, draft["mode"])

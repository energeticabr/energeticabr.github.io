# The chat uses the same cent-based allocations as the IDFOLHA report.
SALARY_CAP_TYPE = "SALÁRIO"
SALARY_CAP_AWARD = "PREMIAÇÃO"
SALARY_CAP_REPLY = "launch_payroll_salary_"


def salary_identity(value):
    return unicodedata.normalize("NFC", text(value)).casefold()


def salary_reference(g, entry):
    sheet_id = input_id(str(entry.get("IDFOLHA", "")))
    labels = ("FORNECEDOR", "MESREFERENCIA")
    read_schema(g, ((SHEET, labels),))
    sheet = g._get(SHEET, sheet_id, labels)
    supplier = text(sheet.get("FORNECEDOR"))
    month = g._payroll_month(sheet.get("MESREFERENCIA"))
    if not supplier or not month or salary_identity(supplier) != salary_identity(
            g.engine._launch_payroll_sheet_supplier(entry)):
        fail("salary_sheet_unavailable", "Confira o funcionário e a competência da folha.", 409)
    return sheet_id, supplier, month


def salary_rate(g, supplier, month):
    from calendar import monthrange
    from datetime import date

    employee_fields = ("IDFORNECEDORORIGEM", "CARGO")
    rate_fields = ("CARGO", "SALARIO", "DATAREFERENCIA")
    read_schema(g, ((SUPPLIERS, ("CADASTRO",)), ("FUNCIONARIOSRH", employee_fields), ("CARGOS", rate_fields)))
    supplier_column = g._field(SUPPLIERS, "CADASTRO")["InternalName"]
    suppliers = [row for row in g._rows(SUPPLIERS, ("CADASTRO",), f"{supplier_column} eq {_literal(supplier)}")
                 if salary_identity(row.get("CADASTRO")) == salary_identity(supplier)]
    origin = identifier(suppliers[0].get("ID")) if len(suppliers) == 1 else ""
    if not origin:
        fail("salary_unavailable", "Não foi possível identificar o cadastro do funcionário.", 409)
    employee_column = g._field("FUNCIONARIOSRH", "IDFORNECEDORORIGEM")["InternalName"]
    employees = [row for row in g._rows("FUNCIONARIOSRH", employee_fields, f"{employee_column} eq '{origin}'")
                 if identifier(row.get("IDFORNECEDORORIGEM")) == origin]
    role = folded(employees[0].get("CARGO")) if len(employees) == 1 else ""
    if not role:
        fail("salary_unavailable", "O cargo do funcionário não está confirmado no cadastro de RH.", 409)
    last_day = date(*month, monthrange(*month)[1])
    candidates = []
    for row in g._rows("CARGOS", rate_fields):
        if folded(row.get("CARGO")) != role:
            continue
        try:
            effective = date.fromisoformat(text(row.get("DATAREFERENCIA"))[:10])
        except ValueError:
            fail("salary_unavailable", "Confira as datas de referência do salário no cadastro de cargos.", 409)
        if effective <= last_day:
            candidates.append((effective, row.get("SALARIO")))
    latest = max((day for day, _ in candidates), default=None)
    rates = [value for day, value in candidates if day == latest]
    if len(rates) != 1:
        fail("salary_unavailable", "O salário mensal do funcionário não está confirmado para essa competência.", 409)
    value = text(rates[0])
    if re.fullmatch(r"R\$\s*\d{1,3}(?:\.\d{3})+", value):
        value = value.replace(".", "")
    elif re.fullmatch(r"\d{1,3}(?:\.\d{3}){2,}", value):
        value = value.replace(".", "")
    elif re.fullmatch(r"\d{1,3}\.\d{3}", value):
        fail("salary_unavailable", "Confira o formato do salário no cadastro de cargos.", 409)
    amount = cents(_number(value))
    if amount <= 0:
        fail("salary_unavailable", "Confira o valor do salário no cadastro de cargos.", 409)
    return amount


def salary_legacy_amount(g, row):
    title = text(row.get("Title"))
    provision = identifier(row.get("IDPROVISAO"))
    if title.startswith("APP-folha-provisao-"):
        provision = identifier(title.removeprefix("APP-folha-provisao-"))
    elif origin := identifier(row.get("IDLANCAMENTO")):
        return cents(g._amount(read_launch(g, origin)))
    if provision:
        fields = ("VALOR TOTAL", "QTD", "FRETE")
        read_schema(g, ((PROVISION, fields),))
        source = g._get(PROVISION, provision, fields)
        return cents(_number(source.get("VALOR TOTAL")) * _number(source.get("QTD"))
                     + _number(source.get("FRETE"), True))
    return cents(_number(row.get("VALORUNITARIO")) * _number(row.get("QTD")))


def salary_available(g, sheet_id, supplier, month, rows):
    limit = salary_rate(g, supplier, month)
    owner = salary_identity(supplier)
    sheets = {identifier(sheet.get("ID")) for sheet in g._rows(SHEET, ("FORNECEDOR", "MESREFERENCIA"))
              if salary_identity(sheet.get("FORNECEDOR")) == owner
              and g._payroll_month(sheet.get("MESREFERENCIA")) == month}
    if sheet_id not in sheets:
        fail("salary_sheet_unavailable", "Não foi possível confirmar a competência atual da folha.", 409)
    used = 0
    for row in rows:
        if identifier(row.get("IDFOLHA")) not in sheets or folded(row.get("TIPOPGTO")) != "salario":
            continue
        if text(row.get("FORNECEDOR")) and salary_identity(row["FORNECEDOR"]) != owner:
            fail("salary_sheet_unavailable", "Há um vínculo de salário com funcionário divergente nesta competência.", 409)
        amount = (allocation(row, identifier(row.get("IDLANCAMENTO")))["amountCents"]
                  if is_application_title(row.get("Title")) else salary_legacy_amount(g, row))
        used += max(amount, 0)
    return max(0, limit - used)


def salary_reserved_rows(g, month_key, own_title):
    rows = load_payroll(g)
    _, hold, _ = load_reservation(g, month_key)
    if not hold or not hold.get("title") or hold["title"] == own_title:
        return rows
    if find_application(rows, hold["title"]):
        return rows
    origin = hold["origin"]
    if origin:
        if row := find_application(load_payroll(g, origin), hold["title"]):
            return rows + [row]
        _, operation, _ = load_reservation(g, origin)
        if operation and (operation.get("status") == "rejected" and hold["title"] not in confirmed_tokens(operation)
                          or hold["title"] in operation.get("reversed", ())):
            return rows
        legacy_id = (operation or {}).get("legacyRows", {}).get(hold["title"])
        if legacy_id:
            try:
                row = g._get(PAYROLL, legacy_id, PAYROLL_FIELDS)
            except requests.HTTPError as exc:
                if exc.response is not None and exc.response.status_code == 404:
                    return rows
                raise
            return rows + [row] if populated(row.get("IDFOLHA")) else rows
    fail("salary_payroll_pending", "Outro vínculo de salário desta competência está aguardando conferência.", 409)


def salary_hold(g, month_key, title, origin):
    store, hold, etag = load_reservation(g, month_key)
    if not hold or hold.get("title") != title:
        save_reservation(store, store_key(g, month_key), {"title": title, "origin": origin}, etag)


def salary_release_hold(g, month_key, title, origin, *, failed=False):
    store, hold, etag = load_reservation(g, month_key)
    if not hold or hold.get("title") != title:
        return
    if not find_application(load_payroll(g), title):
        if not failed or not origin:
            return
        _, operation, _ = load_reservation(g, origin)
        if operation and (operation.get("status") == "pending" or title in confirmed_tokens(operation)):
            return
    save_reservation(store, store_key(g, month_key), {}, etag)


def salary_post_legacy(g, engine, state, entry, selected_type, month_key, title, origin):
    salary_hold(g, month_key, title, origin)
    try:
        engine._record_launch_payroll_type(state, entry, selected_type)
    except Exception:
        salary_release_hold(g, month_key, title, origin, failed=True)
        raise
    salary_release_hold(g, month_key, title, origin)


def salary_money(amount):
    return f"R$ {Decimal(amount) / 100:,.2f}".translate(str.maketrans(",.", ".,"))


def salary_prompt(engine, state, etag):
    pending = state.get("pending_launch_payroll") or {}
    write = pending.get("salary_cap_write")
    offer = write or pending.get("salary_cap_offer")
    if not offer:
        return None
    if write:
        message = "O RATEIO JÁ FOI AUTORIZADO. CONFIRME A RETOMADA PARA CONFERIR AS LINHAS E OS ANEXOS."
        choices = [("retry", "🔄 TENTAR NOVAMENTE")]
        status = "awaiting_launch_payroll_salary_retry"
    elif offer.get("approved"):
        message = (f"O RATEIO DE SALÁRIO E {SALARY_CAP_AWARD} FOI AUTORIZADO. "
                   "APÓS REGISTRAR A DATA DO PAGAMENTO NO LANÇAMENTO, CONFIRA PARA CONCLUIR O VÍNCULO.")
        choices = [("yes", "🔄 CONFERIR PAGAMENTO"), ("no", "❌ VOLTAR À ESCOLHA DE RUBRICA")]
        status = "awaiting_launch_payroll_salary_payment"
    else:
        salary, award = offer["amounts"]
        message = (f"{offer['supplier']} • {offer['reference']}\n"
                   f"SALÁRIO NESTE LANÇAMENTO: {salary_money(salary)}\n"
                   f"EXCEDENTE: {salary_money(award)}\n\n"
                   f"DESEJA VINCULAR O EXCEDENTE EM UMA NOVA LINHA DE {SALARY_CAP_AWARD}?")
        choices = [("yes", f"✅ VINCULAR EXCEDENTE A {SALARY_CAP_AWARD}"), ("no", "❌ VOLTAR À ESCOLHA DE RUBRICA")]
        status = "awaiting_launch_payroll_salary_confirmation"
    actions = [{"id": reply, "reply": reply, "title": label} for action, label in choices
               for reply in [f"{SALARY_CAP_REPLY}{action}:{offer['nonce']}"]]
    etag = engine._save(state, etag)
    engine._send_actions(state, message, actions, allow_back=False)
    return {"status": status, "batch_id": state["batch_id"], "etag": etag}


def salary_reply(engine, event, state, etag):
    pending = state.get("pending_launch_payroll")
    if not pending:
        return None
    offer = pending.get("salary_cap_offer")
    write = pending.get("salary_cap_write")
    reply = str(event.get("reply_id") or event.get("text") or "").strip()
    if not (offer or write or reply.startswith(SALARY_CAP_REPLY)):
        return None
    engine._mark_processed(state, event.get("message_id"))
    if write and reply == f"{SALARY_CAP_REPLY}retry:{write['nonce']}":
        return engine._apply_launch_payroll_type(state, etag, SALARY_CAP_TYPE)
    if offer and reply == f"{SALARY_CAP_REPLY}yes:{offer['nonce']}":
        return engine._apply_launch_payroll_type(state, etag, SALARY_CAP_TYPE, salary_approval=offer)
    if offer and reply == f"{SALARY_CAP_REPLY}no:{offer['nonce']}":
        pending.pop("salary_cap_offer")
        pending.pop("shared_type", None)
        if pending.get("type_assignment_mode") == "shared":
            pending["type_assignment_mode"] = "individual"
    return engine._prompt_launch_payroll_type(state, etag)


def salary_read_written_lines(g, engine, entry, write, tokens, copy_attachment, *, complete):
    payload = write["payload"]
    origin = payload["id"]
    rows = load_payroll(g, origin)
    saved_rows = []
    for line, token in zip(payload["lines"], tokens):
        row = find_application(rows, token)
        if not row:
            if complete:
                uncertain()
            continue
        body = application_body(g, {"id": origin, "paidAt": write["paidAt"]},
                                token, line["sheetId"], line["supplier"], line["paymentType"], line["amountCents"])
        validate_saved(row, body)
        row_id = int(row["ID"])
        files = copy_attachment(engine.sharepoint, int(origin), row_id, body, entry["fields"])
        saved_rows.append({"item_id": row_id, "launch_item_id": int(origin), "fields": body,
                           "verified": True, "attachments": files})
    return saved_rows


def salary_origin(entry):
    return identifier(entry.get("launch_id") if entry.get("provision_id") else entry.get("item_id"))


def salary_finish_write(g, engine, state, etag, entry, write, copy_attachment, month_key, *, retry=False):
    pending = state["pending_launch_payroll"]
    payload = write["payload"]
    origin = payload["id"]
    if salary_origin(entry) != origin or str(entry.get("IDFOLHA")) != write["sheet"]:
        fail("salary_sheet_unavailable", "Retome o lançamento e a folha selecionados na confirmação do rateio.", 409)
    prefix, fingerprint = batch_request(payload)
    tokens = [prefix + digest(["batch", fingerprint, index]) for index in range(len(payload["lines"]))]
    try:
        saved = load_payroll(g, origin)
        salary_line = payload["lines"][0]
        has_salary = salary_line["paymentType"] == SALARY_CAP_TYPE
        known_salary = has_salary and find_application(saved, tokens[0])
        if retry and has_salary and not known_salary:
            sheet_id, supplier, month = salary_reference(g, entry)
            current_rows = salary_reserved_rows(g, month_key, tokens[0])
            if salary_line["amountCents"] > salary_available(g, sheet_id, supplier, month, current_rows):
                # A pending request may carry an uncertain remote write. Keep its
                # reservation until SharePoint confirms which lines are present.
                _, reservation, _ = load_reservation(g, origin)
                if reservation and reservation.get("status") == "pending":
                    uncertain()
                pending.pop("salary_cap_write")
                pending.pop("shared_type", None)
                if pending.get("type_assignment_mode") == "shared":
                    pending["type_assignment_mode"] = "individual"
                engine._send_text(state, "O SALDO DO SALÁRIO MUDOU. ESCOLHA A RUBRICA NOVAMENTE.")
                return etag, engine._prompt_launch_payroll_type(state, etag)
        if has_salary and not known_salary:
            salary_hold(g, month_key, tokens[0], origin)
        with origin_write_lock(g, origin):
            try:
                apply_batch(g, origin, payload)
            except LaunchGalleryError as exc:
                if exc.code != "payroll_batch_incomplete":
                    raise
                saved_rows = salary_read_written_lines(g, engine, entry, write, tokens, copy_attachment, complete=False)
                if not saved_rows:
                    uncertain()
                state.setdefault("sharepoint", {}).setdefault("folhapgto_rows", []).extend(saved_rows)
                raise
            if has_salary:
                salary_release_hold(g, month_key, tokens[0], origin)
            saved_rows = salary_read_written_lines(g, engine, entry, write, tokens, copy_attachment, complete=True)
            state.setdefault("sharepoint", {}).setdefault("folhapgto_rows", []).extend(saved_rows)
            entry["FOLHAPGTO_ID"] = saved_rows[0]["item_id"]
            entry["TIPOPGTO"] = payload["lines"][0]["paymentType"]
    except Exception as exc:
        terminal = False
        try:
            if payload["lines"][0]["paymentType"] == SALARY_CAP_TYPE:
                salary_release_hold(g, month_key, tokens[0], origin, failed=True)
            if isinstance(exc, LaunchGalleryError):
                terminal = exc.code in {"payroll_sheet_unavailable", "payroll_write_rejected",
                                        "payroll_batch_incomplete", "payroll_not_pending", "payroll_existing_link_conflict"}
                if exc.code == "conflict":
                    _, reservation, _ = load_reservation(g, origin)
                    posted = any(row.get("Title") in tokens for row in load_payroll(g, origin))
                    terminal = not posted and not (reservation and reservation.get("status") == "pending")
        except Exception:
            terminal = False
        if terminal:
            pending.pop("salary_cap_write")
            pending.pop("shared_type", None)
            if pending.get("type_assignment_mode") == "shared":
                pending["type_assignment_mode"] = "individual"
            engine._send_text(state, str(exc))
            return etag, engine._prompt_launch_payroll_type(state, etag)
        engine._send_text(state, "❌ AINDA NÃO FOI POSSÍVEL CONFERIR TODAS AS LINHAS OU OS ANEXOS DO RATEIO.")
        return etag, salary_prompt(engine, state, etag)
    pending.pop("salary_cap_write")
    return etag, None


def post_capped_salary(engine, state, etag, entry, selected_type, copy_attachment, approval=None):
    from secrets import token_hex

    if __package__:
        from .launch_gallery import LaunchGalleryService
    else:
        from launch_gallery import LaunchGalleryService

    g = LaunchGalleryService(engine)
    pending = state["pending_launch_payroll"]
    sheet_id, supplier, month = salary_reference(g, entry)
    month_key = f"salary:{salary_identity(supplier)}:{month[0]}-{month[1]}"
    with origin_write_lock(g, month_key):
        if write := pending.get("salary_cap_write"):
            return salary_finish_write(g, engine, state, etag, entry, write, copy_attachment, month_key, retry=True)
        origin = salary_origin(entry)
        launch = read_launch(g, origin) if origin else None
        total = cents(g._amount(launch) if launch else engine._launch_payroll_total(entry["fields"]))
        if total <= 0:
            fail("invalid_amount", "O lançamento precisa ter um valor positivo para entrar como salário.", 409)
        legacy_title = (f"WA-provision-payroll-{entry['provision_id']}" if entry.get("provision_id")
                        else f"WA-launch-payroll-{state['batch_id']}-{origin}")
        rows = salary_reserved_rows(g, month_key, legacy_title)
        history_rows = [row for row in rows if identifier(row.get("IDLANCAMENTO")) == origin] if origin else []
        existing = origin_rows(g, origin, history_rows) if origin else []
        if find_application(existing or rows, legacy_title):
            pending.pop("salary_cap_offer", None)
            salary_post_legacy(g, engine, state, entry, selected_type, month_key, legacy_title, origin)
            return etag, None
        if (launch and populated(launch.get("IDFOLHA"))
                or any(populated(row.get("IDFOLHA")) for row in existing)):
            fail("payroll_allocation_locked", "Este lançamento já tem vínculo ou rateio. Confira o relatório IDFOLHA.", 409)
        available = salary_available(g, sheet_id, supplier, month, rows)
        if total <= available:
            pending.pop("salary_cap_offer", None)
            salary_post_legacy(g, engine, state, entry, selected_type, month_key, legacy_title, origin)
            return etag, None
        if not launch:
            fail("salary_origin_unavailable", "O excedente precisa de um lançamento de origem para entrar como premiação.", 409)
        catalog = "CADASTROTIPOPAGAMENTO"
        read_schema(g, ((catalog, ("TIPOPGTO",)),))
        if not any(row.get("TIPOPGTO") == SALARY_CAP_AWARD for row in g._rows(catalog, ("TIPOPGTO",))):
            fail("salary_award_unavailable", "A rubrica PREMIAÇÃO não está disponível no cadastro de tipos de pagamento.", 409)
        item = None
        if launch.get("DATA PGTO EFETUADO"):
            item = summarize(g, launch, existing, linked_provisions(g, rows))
            if not item or item.get("applicationPending") or item["remainingCents"] != total:
                fail("payroll_allocation_locked", "Este lançamento já tem vínculo ou rateio. Confira o relatório IDFOLHA.", 409)
        year, month_number = month
        reference = f"{month_number:02d}/{year}"
        destination_sheet(g, sheet_id, supplier, reference, datetime.now(TZ))
        offer = {"origin": origin, "sheet": sheet_id, "supplier": supplier, "reference": reference,
                 "amounts": [available, total - available]}
        revision = item["revision"] if item else None
        if (not approval or any(approval.get(key) != value for key, value in offer.items())
                or approval.get("revision") is not None and approval["revision"] != revision):
            pending["salary_cap_offer"] = offer | {"nonce": token_hex(12), "revision": revision}
            return etag, salary_prompt(engine, state, etag)
        nonce = approval["nonce"]
        if not item:
            pending["salary_cap_offer"] = offer | {"nonce": nonce, "approved": True, "revision": None}
            return etag, salary_prompt(engine, state, etag)
        lines = [{"sheetId": sheet_id, "supplier": supplier, "reference": reference,
                  "paymentType": rubric, "amountCents": amount}
                 for rubric, amount in zip((SALARY_CAP_TYPE, SALARY_CAP_AWARD), offer["amounts"]) if amount]
        write = offer | {"nonce": nonce, "paidAt": item["paidAt"], "payload": {"id": origin, "confirm": True, "lines": lines,
                    "requestId": f"suprimentos-salario:{nonce}", "revision": item["revision"]}}
        pending.pop("salary_cap_offer", None)
        pending["salary_cap_write"] = write
        etag = engine._save(state, etag)
        return salary_finish_write(g, engine, state, etag, entry, write, copy_attachment, month_key)

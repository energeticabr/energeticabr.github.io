"""Live catalog resolution and nearest-neighbor recommendations for financial proposals."""
from __future__ import annotations

import copy
import math
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal


CATALOGS = {
    "product": ("CADASTROPRODUTO", "PRODUTO", ("UNIDADE", "SATUS", "TIPO")),
    "supplier": ("FORNECEDORES", "CADASTRO", ("FILIAL", "CPF", "DOCUMENTO FORNECEDOR", "EMAIL", "E-MAIL", "STATUS", "TIPO")),
    "branch": ("FILIAIS", "FILIAL", ("Title", "STATUS")),
    "stage": ("LANCAMENTOOBRA", "ETAPA", ("FILIAL", "STATUS")),
    "unit": ("CADASTROUNIDADEMEDIDA", "UNIDADE MEDIDA", ("STATUS",)),
    "account": ("CADASTROCONTA", "CONTA", ("STATUS",)),
    "property": ("IMOVEL CADASTRADO", "IMOVEL", ("FILIAL", "STATUS")),
}
LABELS = {"product": "produto", "supplier": "fornecedor", "branch": "filial", "stage": "etapa",
          "unit": "unidade", "account": "conta", "property": "imóvel"}
REGISTRATIONS = {
    "product": ("group_supplies", "action_register_supply_product", "supply_product_registration", "PRODUTO"),
    "supplier": ("group_supplies", "action_register_supply_supplier", "supply_supplier_registration", "CADASTRO"),
    "unit": ("group_supplies", "action_register_supply_measurement_unit", "supply_measurement_unit_registration", "UNIDADE MEDIDA"),
    "account": ("group_supplies", "action_register_supply_account", "supply_account_registration", "CONTA"),
    "stage": ("group_construction_stage", "action_register_construction_stage", "construction_stage_registration", "ETAPA"),
}
UNIT_ALIASES = {
    "cx": "caixa", "1cx": "caixa", "cxs": "caixa", "caixas": "caixa", "rl": "rolo",
    "rol": "rolo", "rolos": "rolo", "metro": "m", "metros": "m", "mt": "m", "ml": "m",
    "m2": "m2", "mˆ2": "m2", "m^2": "m2", "metroquadrado": "m2", "metrosquadrados": "m2",
    "m3": "m3", "metro cubico": "m3", "und": "un", "unid": "un", "unidade": "un",
    "sacos": "saco", "quilo": "kg", "quilos": "kg", "kgs": "kg",
}
STOPWORDS = {"de", "da", "do", "das", "dos", "e", "para", "com"}


def normalize(value):
    value = str(value or "").casefold()
    value = "".join(c for c in unicodedata.normalize("NFKD", value) if not unicodedata.combining(c))
    return " ".join(re.findall(r"[a-z0-9]+", value))


def unit_key(value):
    compact = normalize(value).replace(" ", "")
    return UNIT_ALIASES.get(compact, compact)


def digits(value):
    return re.sub(r"\D", "", str(value or ""))


def tokens(value):
    return set(normalize(value).split()) - STOPWORDS


def features(value):
    text = normalize(value)
    words = tokens(value)
    # TF-IDF character n-grams and words retain spelling variants while
    # emphasizing rare product codes. No catalog mutations are involved.
    padded = " " + text + " "
    return {"w:" + word for word in words} | {"c:" + padded[i:i+3] for i in range(max(0, len(padded)-2))}


class NearestCatalog:
    """A nonparametric nearest-neighbor model trained on the current catalog."""
    def __init__(self, rows, key):
        self.rows, self.key = rows, key
        self.vectors = [features(row[key]) for row in rows]
        counts = Counter(feature for vector in self.vectors for feature in vector)
        self.idf = {feature: 1 + math.log((len(rows) + 1) / (frequency + 1))
                    for feature, frequency in counts.items()}
        self.norms = [math.sqrt(sum(self.idf[f] ** 2 for f in vec)) for vec in self.vectors]

    def neighbors(self, value, limit=4):
        query = features(value)
        if not query:
            return []
        norm = math.sqrt(sum(self.idf.get(f, 1 + math.log(len(self.rows) + 1)) ** 2 for f in query))
        ranked = []
        for row, vector, length in zip(self.rows, self.vectors, self.norms):
            if not length:
                continue
            similarity = sum(self.idf[f] ** 2 for f in query & vector) / (norm * length)
            ranked.append((similarity, row))
        return sorted(ranked, key=lambda pair: (-pair[0], str(pair[1]["ID"])))[:limit]


class CatalogClarification(ValueError):
    def __init__(self, message, *, request=None):
        super().__init__(message)
        self.request = request


def active(row, kind):
    status = normalize(row.get("SATUS" if kind == "product" else "STATUS"))
    if kind == "product":
        return status == "ativo"
    if kind == "stage":
        return status not in {"inativo", "cancelado", "excluido", "bloqueado"}
    return status in {"", "ativo"}


class CatalogSnapshot:
    def __init__(self, service, *, with_history=True):
        self.data = {}
        for kind, (name, label, extra) in CATALOGS.items():
            rows = service._rows(name, [label, *extra])
            self.data[kind] = [row for row in rows if row.get("ID") and row.get(label) and active(row, kind)]
        self.history = service._rows("LANCAMENTOS", [
            "PRODUTO", "FORNECEDOR", "FILIAL", "ETAPA", "CONTA", "DATA", "UN", "QUANTIDADE", "VALOR UNITÁRIO"
        ]) if with_history else []

    @classmethod
    def from_engine(cls, engine, *, with_history=True):
        from launch_gallery import LaunchGalleryService
        return cls(LaunchGalleryService(engine), with_history=with_history)

    def rows(self, kind, *, branch=None, launch=False):
        rows = self.data[kind]
        if kind in {"stage", "property"} and branch:
            rows = [row for row in rows if normalize(row.get("FILIAL")) == normalize(branch)]
        if kind == "product" and launch:
            rows = [row for row in rows if normalize(row.get("TIPO")) == "despesa"]
        return rows

    def exact(self, kind, value, *, branch=None, launch=False):
        label = CATALOGS[kind][1]
        key = unit_key if kind == "unit" else normalize
        matches = [row for row in self.rows(kind, branch=branch, launch=launch) if key(row[label]) == key(value)]
        if len(matches) == 1:
            return matches[0]
        # Unit aliases such as m² and mˆ2 can both be registered. Preserve an exact
        # catalog spelling if supplied, instead of silently selecting a duplicate.
        literal = [row for row in matches if str(row[label]).casefold() == str(value).casefold()]
        return literal[0] if len(literal) == 1 else None

    def product_candidates(self, value, *, launch=False):
        return NearestCatalog(self.rows("product", launch=launch), "PRODUTO").neighbors(value)

    def history_for(self, product):
        target = normalize(product)
        return [row for row in self.history if normalize(row.get("PRODUTO")) == target]

    def ref(self, kind, row, branch=None):
        value = row[CATALOGS[kind][1]]
        return {"kind": kind, "id": str(row["ID"]), "value": value, **({"branch": branch} if branch else {})}

    def check_refs(self, plan):
        if not plan.get("catalog_validated") or not plan.get("catalog_refs"):
            raise CatalogClarification("Esta proposta precisa ser conferida nos cadastros atuais. Solicite uma nova proposta.")
        for ref in plan["catalog_refs"]:
            row = next((row for row in self.rows(ref["kind"], branch=ref.get("branch"),
                       launch=plan["kind"] == "launch_create") if str(row["ID"]) == ref["id"]), None)
            if row is None or row[CATALOGS[ref["kind"]][1]] != ref["value"]:
                raise CatalogClarification(
                    f"O cadastro de {LABELS[ref['kind']]} {ref['value']} mudou ou está indisponível. Solicite uma nova proposta.")
            if ref["kind"] == "product" and ref.get("unit") and row.get("UNIDADE") != ref["unit"]:
                raise CatalogClarification(
                    f"A unidade cadastrada de {ref['value']} mudou. Solicite uma nova proposta.")


def history_weight(row):
    try:
        days = max(0, (date.today() - date.fromisoformat(str(row.get("DATA"))[:10])).days)
    except (TypeError, ValueError):
        return 0.25
    return 0.25 + 0.75 * (0.5 ** (days / 180))


def ranked_vote(rows, field, allowed):
    by_value = {normalize(value): value for value in allowed}
    scores, counts, ids = defaultdict(float), Counter(), defaultdict(list)
    for row in rows:
        canonical = by_value.get(normalize(row.get(field)))
        if not canonical:
            continue
        scores[canonical] += history_weight(row)
        counts[canonical] += 1
        if row.get("ID"):
            ids[canonical].append(str(row["ID"]))
    return [(value, scores[value], counts[value], ids[value])
            for value in sorted(scores, key=lambda value: (-scores[value], -counts[value], normalize(value)))]


def best_vote(votes):
    if not votes:
        return None
    # A close competing category is material. Ask instead of guessing.
    if len(votes) > 1 and votes[1][1] >= votes[0][1] * 0.85:
        return None
    return votes[0]


def history_note(vote):
    value, _, count, ids = vote
    return f"{value} · {count} lançamento(s)" + (f" · IDs {', '.join(ids[-3:])}" if ids else "")


def product_match(snapshot, raw, *, launch):
    exact = snapshot.exact("product", raw, launch=launch)
    if exact:
        return exact, None
    candidates = snapshot.product_candidates(raw, launch=launch)
    raw_tokens = tokens(raw)
    # A catalog name contained in the original description may include a
    # package size or detail on the invoice. A different numeric product code
    # or a different product noun never qualifies as an automatic match.
    contained = [(score, row) for score, row in candidates if score >= 0.30
                 and tokens(row["PRODUTO"]) <= raw_tokens
                 and any(len(word) >= 4 and word.isalpha() for word in tokens(row["PRODUTO"]))]
    if len(contained) == 1:
        row = contained[0][1]
        return row, f"{raw} → {row['PRODUTO']} (cadastro semelhante)"
    # Suggest meaningful alternatives without treating a different numeric
    # code or package as the same item.
    similar = [row["PRODUTO"] for score, row in candidates if score >= 0.30
               and any(len(word) >= 4 and word.isalpha() for word in tokens(row["PRODUTO"]) & raw_tokens)]
    # A near-prefix numeric model code is a more relevant alternative than
    # unrelated models of the same brand, but still requires confirmation.
    raw_codes = {word for word in raw_tokens if word.isdigit()}
    near_codes = [name for name in similar if any(
        source.startswith(code) or code.startswith(source)
        for source in raw_codes for code in tokens(name) if code.isdigit()
        if min(len(source), len(code)) >= 2)]
    if near_codes:
        similar = near_codes
    if similar:
        options = [f"{name} ({snapshot.exact('product', name, launch=launch).get('UNIDADE') or 'sem unidade'})"
                   if snapshot.exact('product', name, launch=launch) else name for name in similar[:3]]
        raise CatalogClarification(f"{raw}: encontrei {', '.join(options)}. O nome/código difere. Qual produto cadastrado corresponde ao item?")
    raise CatalogClarification(f"Não encontrei produto semelhante a {raw}. Deseja cadastrar esse novo produto?",
                               request={"kind": "product", "name": raw})


def supplier_match(snapshot, raw, clues):
    document = digits(clues.get("document"))
    alias = clues.get("alias")
    rows = snapshot.rows("supplier")
    if document and len(document) in {11, 14}:
        matches = [row for row in rows if document in {
            digits(row.get("CPF")), digits(row.get("DOCUMENTO FORNECEDOR"))
        }]
        if len(matches) == 1:
            return matches[0], "Documento fiscal conferido no cadastro"
        if len(matches) > 1:
            raise CatalogClarification("Há mais de um fornecedor com o documento informado. Qual cadastro deve ser utilizado?")
    for candidate in (raw, alias):
        if not candidate:
            continue
        row = snapshot.exact("supplier", candidate)
        if row:
            registered = {digits(row.get("CPF")), digits(row.get("DOCUMENTO FORNECEDOR"))} - {""}
            if document and registered and document not in registered:
                raise CatalogClarification("O documento informado diverge do fornecedor cadastrado. Qual fornecedor é o correto?")
            reason = "Fornecedor informado" if candidate == raw else "Nome comercial do documento"
            return row, reason
    if raw:
        similar = NearestCatalog(rows, "CADASTRO").neighbors(raw)
        options = [row["CADASTRO"] for score, row in similar if score >= 0.45]
        if options:
            raise CatalogClarification(f"Fornecedor {raw}: encontrei {', '.join(options)}. Qual cadastro é o correto?")
        raise CatalogClarification(f"Não encontrei fornecedor semelhante a {raw}. Deseja cadastrar esse novo fornecedor?",
                                   request={"kind": "supplier", "name": raw})
    return None, None


def convert_line(snapshot, line, row, *, launch):
    source = line.get("unit")
    target = row.get("UNIDADE")
    unit = snapshot.exact("unit", target) if target else None
    if not unit:
        raise CatalogClarification(f"O produto {row['PRODUTO']} não tem unidade válida no cadastro. Qual unidade cadastrada deve ser utilizada?")
    quantity = Decimal(str(line["quantity"]))
    price = Decimal(str(line["unit_price"])) if line.get("unit_price") is not None else None
    if not quantity.is_finite() or quantity <= 0 or (price is not None and (not price.is_finite() or price <= 0)):
        raise CatalogClarification(f"Confirme a quantidade e o valor unitário de {line['product']}.")
    unit_ref = snapshot.ref("unit", unit)
    source_key, target_key = unit_key(source), unit_key(target)
    note = None
    if source_key and source_key != target_key:
        # A roll with an explicit length can be priced per registered meter.
        match = re.search(r"\brolo\s+(\d+(?:[.,]\d+)?)\s*(?:m\b|metros?\b)", str(line["product"]), re.I)
        if source_key == "rolo" and target_key == "m" and match:
            factor = Decimal(match.group(1).replace(",", "."))
            if factor <= 0:
                raise CatalogClarification(f"Qual o comprimento do rolo de {line['product']}?")
            original_quantity, original_price = quantity, price
            quantity = quantity * factor
            if price is not None:
                price /= factor
                note = f"{original_quantity} rolo(s) de {factor} m × R$ {original_price} → {quantity} m × R$ {price}"
            else:
                note = f"{original_quantity} rolo(s) de {factor} m → {quantity} m"
        else:
            raise CatalogClarification(f"{line['product']} foi informado em {source}, mas {row['PRODUTO']} é cadastrado em {target}. "
                                       "Qual quantidade e preço unitário correspondem à unidade cadastrada?")
    result = {**line, "product": row["PRODUTO"], "unit": unit["UNIDADE MEDIDA"],
              "quantity": format(quantity, "f"), "unit_price": format(price, "f") if price is not None else None}
    return result, note, unit_ref


def choose_field(snapshot, kind, raw, refs, *, branch=None, launch=False):
    row = snapshot.exact(kind, raw, branch=branch, launch=launch)
    if not row:
        candidates = NearestCatalog(snapshot.rows(kind, branch=branch, launch=launch), CATALOGS[kind][1]).neighbors(raw)
        similar = [candidate[CATALOGS[kind][1]] for score, candidate in candidates if score >= 0.45]
        message = f"{LABELS[kind].capitalize()} {raw} não foi encontrado no cadastro válido"
        if branch:
            message += f" da filial {branch}"
        if similar:
            raise CatalogClarification(message + f". Encontrei {', '.join(similar[:3])}. Qual devo utilizar?")
        if kind in REGISTRATIONS:
            raise CatalogClarification(message + ". Deseja cadastrar esse novo item?",
                                       request={"kind": kind, "name": raw, "branch": branch})
        raise CatalogClarification(message + ". Qual cadastro existente devo utilizar?")
    refs.append(snapshot.ref(kind, row, branch))
    return row[CATALOGS[kind][1]]


def recommend(plan, snapshot):
    plan = copy.deepcopy(plan)
    fields = plan["fields"]
    refs, notes, issues = [], [], []
    launch = plan["kind"] == "launch_create"
    if plan["kind"] not in {"launch_create", "provision_create"}:
        return plan
    if launch:
        if not fields.get("PRODUTO") or fields.get("QUANTIDADE") is None:
            raise CatalogClarification("Qual é o produto e a quantidade deste lançamento?")
        lines = [{"product": fields["PRODUTO"], "unit": fields.get("UN"),
                  "quantity": fields["QUANTIDADE"], "unit_price": fields.get("VALOR UNITÁRIO")}]
    else:
        lines = plan["lines"]
    resolved, histories = [], []
    for line in lines:
        try:
            row, identification = product_match(snapshot, line["product"], launch=launch)
            item, conversion, unit_ref = convert_line(snapshot, line, row, launch=launch)
            product_ref = snapshot.ref("product", row)
            product_ref["unit"] = row["UNIDADE"]
            refs.extend([product_ref, unit_ref])
            resolved.append(item)
            histories.append(snapshot.history_for(item["product"]))
            if identification:
                notes.append(identification)
            if conversion:
                notes.append(conversion)
        except CatalogClarification as issue:
            issues.append(issue)
    supplier = None
    try:
        supplier, reason = supplier_match(snapshot, fields.get("FORNECEDOR"), plan.get("supplier_clues") or {})
    except CatalogClarification as issue:
        issues.append(issue)
    if supplier is None and not fields.get("FORNECEDOR") and histories:
        # Each product contributes its recency-weighted supplier votes;
        # an explicitly supplied supplier is never silently replaced.
        votes = ranked_vote([row for history in histories for row in history], "FORNECEDOR",
                            [row["CADASTRO"] for row in snapshot.rows("supplier")])
        best = best_vote(votes)
        if best:
            supplier = snapshot.exact("supplier", best[0])
            reason = f"Recomendado pelo histórico: {history_note(best)}"
        else:
            issues.append(CatalogClarification("Qual fornecedor cadastrado deseja utilizar?"
                                               + (" Sugestões do histórico: " + ", ".join(v[0] for v in votes[:3]) if votes else "")))
    if supplier:
        fields["FORNECEDOR"] = supplier["CADASTRO"]
        refs.append(snapshot.ref("supplier", supplier))
        notes.append(f"Fornecedores: {supplier['CADASTRO']} · {reason}")
    combined_history = [row for history in histories for row in history]
    supplier_vote = best_vote(ranked_vote(combined_history, "FORNECEDOR",
                             [row["CADASTRO"] for row in snapshot.rows("supplier")]))
    if supplier_vote:
        notes.append("Fornecedor recomendado pelo histórico: " + history_note(supplier_vote))
    contextual = [row for row in combined_history if supplier and normalize(row.get("FORNECEDOR")) == normalize(supplier["CADASTRO"])]
    branch = None
    try:
        if fields.get("FILIAL"):
            branch = choose_field(snapshot, "branch", fields["FILIAL"], refs)
        elif supplier and supplier.get("FILIAL") and snapshot.exact("branch", supplier["FILIAL"]):
            branch = choose_field(snapshot, "branch", supplier["FILIAL"], refs)
            notes.append(f"Filial padrão do fornecedor: {branch}")
        else:
            votes = ranked_vote(contextual or combined_history, "FILIAL",
                                [row["FILIAL"] for row in snapshot.rows("branch")])
            best = best_vote(votes)
            if best:
                branch = choose_field(snapshot, "branch", best[0], refs)
                notes.append("Filial pelo histórico: " + history_note(best))
            else:
                issues.append(CatalogClarification("Qual filial cadastrada deve receber esta operação?"))
    except CatalogClarification as issue:
        issues.append(issue)
    if branch:
        fields["FILIAL"] = branch
        stages = [row["ETAPA"] for row in snapshot.rows("stage", branch=branch)]
        for item, history in zip(resolved, histories):
            try:
                if fields.get("ETAPA"):
                    stage = choose_field(snapshot, "stage", fields["ETAPA"], refs, branch=branch)
                else:
                    in_branch = [row for row in history if normalize(row.get("FILIAL")) == normalize(branch)]
                    preferred = [row for row in in_branch if supplier and normalize(row.get("FORNECEDOR")) == normalize(supplier["CADASTRO"])]
                    vote = best_vote(ranked_vote(preferred or in_branch, "ETAPA", stages))
                    if vote is None:
                        # The basket can supply a suggestion for a new item,
                        # provided the same active branch has a clear consensus.
                        vote = best_vote(ranked_vote([row for row in combined_history if
                            normalize(row.get("FILIAL")) == normalize(branch)], "ETAPA", stages))
                        if vote:
                            notes.append(f"Etapa de {item['product']} pelo histórico do conjunto: {history_note(vote)}")
                    elif vote:
                        notes.append(f"Etapa de {item['product']}: {history_note(vote)}")
                    if not vote:
                        raise CatalogClarification(f"Qual etapa cadastrada de {branch} deve receber {item['product']}?")
                    stage = choose_field(snapshot, "stage", vote[0], refs, branch=branch)
                item["stage"] = stage
            except CatalogClarification as issue:
                issues.append(issue)
        if resolved and resolved[0].get("stage"):
            fields["ETAPA"] = resolved[0]["stage"]
        if fields.get("IMOVEL"):
            try:
                fields["IMOVEL"] = choose_field(snapshot, "property", fields["IMOVEL"], refs, branch=branch)
            except CatalogClarification as issue:
                issues.append(issue)
    # An absent unit price may be estimated from comparable actual launches.
    # A price supplied in a document is never overridden.
    for item, history in zip(resolved, histories):
        if item.get("unit_price") is not None:
            continue
        comparable = []
        for row in history:
            if unit_key(row.get("UN")) != unit_key(item["unit"]):
                continue
            try:
                price = Decimal(str(row.get("VALOR UNITÁRIO")))
                if price.is_finite() and price > 0:
                    comparable.append((row, price))
            except Exception:
                continue
        local = [(row, price) for row, price in comparable
                 if supplier and normalize(row.get("FORNECEDOR")) == normalize(supplier["CADASTRO"])
                 and (not branch or normalize(row.get("FILIAL")) == normalize(branch))]
        recent = local or comparable
        if not recent:
            issues.append(CatalogClarification(f"Qual valor unitário de {item['product']}? Não há preço histórico com unidade comparável."))
            continue
        row, price = max(recent, key=lambda pair: (str(pair[0].get("DATA") or ""), int(pair[0]["ID"])))
        item["unit_price"] = format(price, "f")
        notes.append(f"Preço unitário estimado de {item['product']}: R$ {price} · último lançamento comparável ID {row['ID']}")
    if launch and fields.get("CONTA"):
        try:
            fields["CONTA"] = choose_field(snapshot, "account", fields["CONTA"], refs)
        except CatalogClarification as issue:
            issues.append(issue)
    elif launch and branch:
        votes = ranked_vote([row for row in contextual or combined_history if
                            normalize(row.get("FILIAL")) == normalize(branch)], "CONTA",
                            [row["CONTA"] for row in snapshot.rows("account")])
        best = best_vote(votes)
        if best:
            fields["CONTA"] = choose_field(snapshot, "account", best[0], refs)
            notes.append("Conta pelo histórico: " + history_note(best))
    if issues:
        context = []
        if supplier:
            context.append(f"Fornecedor cadastrado: {supplier['CADASTRO']}")
        if branch:
            context.append(f"Filial sugerida: {branch}")
        if fields.get("ETAPA"):
            context.append(f"Etapa sugerida pelo histórico: {fields['ETAPA']}")
        prefix = "\n".join(context)
        request = next((issue.request for issue in issues if issue.request), None)
        question = (f"\nResponda SIM ou NÃO especificamente para cadastrar {request['name']}." if request else "")
        raise CatalogClarification((prefix + "\n\n" if prefix else "") + "\n".join(str(issue) for issue in issues)
                                   + question, request=request)
    if launch:
        item = resolved[0]
        fields.update(PRODUTO=item["product"], UN=item["unit"], QUANTIDADE=item["quantity"],
                      **{"VALOR UNITÁRIO": item["unit_price"]})
    else:
        plan["lines"] = resolved
    plan.update(catalog_validated=True, catalog_refs=refs, recommendation_notes=notes)
    return plan

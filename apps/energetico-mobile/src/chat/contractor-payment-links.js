import Decimal from "decimal.js";
import { contractorPaymentContext, DIRECT_CONTRACT_LINK, formatReportDate, normalizeContractorRow } from "./contractor-report-model.js";
import { contractorLaunchColumn } from "./contractor-order-measurements.js";

const SITE = "personal";
const REVIEW = "VINCULOEMPREITEIROS";
const ORIGIN = "VINCULOEMPREITEIROSORIGEM";
const DISCARDED = "DESCARTADO";
const LINKED = "VINCULADO";
const MAX_LINES = 20;
const NORMAL = value => String(value ?? "").trim().normalize("NFC").toLocaleUpperCase("pt-BR");
const ids = value => String(value ?? "").split(/[;,\s]+/).filter(part => /^[1-9]\d*$/.test(part));
const etag = row => row?.eTag ?? row?.["@odata.etag"] ?? row?.fields?.["@odata.etag"];
const day = value => {
  const raw = String(value ?? "").trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(raw);
  const br = /^(\d{2})\/(\d{2})\/(\d{4})(?:$| )/.exec(raw);
  const date = iso?.[1] ?? (br ? `${br[3]}-${br[2]}-${br[1]}` : "");
  if (!date) return "";
  const stamp = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === date ? date : "";
};

function paymentKey(payment) {
  return JSON.stringify([NORMAL(payment.supplier), NORMAL(payment.branch)]);
}

function pendingRow(item, columns, matchesContract, linkedIds, includeLaunches = false) {
  const row = contractorPaymentContext(item, columns);
  const state = item.fields[REVIEW];
  if (row.contract && row.contract !== "0" || !includeLaunches && (!day(row.paidDate) || !(row.total > 0)
    || row.transaction === "RECEITA" || row.disbursement === "NAO")
    || !matchesContract(row) || [DISCARDED, LINKED, DIRECT_CONTRACT_LINK].includes(state)) return null;
  if (state) {
    const recipe = JSON.parse(state);
    return { ...row, inProgress: true, contractId: recipe.contractId };
  }
  return linkedIds.has(row.id) ? null : { ...row, inProgress: false };
}

function amount(value) {
  const raw = String(value ?? "").trim();
  if (!/^(?:\d+(?:[,.]\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{1,2})$/.test(raw)) return null;
  const n = new Decimal(raw.includes(",") ? raw.replaceAll(".", "").replace(",", ".") : raw);
  return n.isPositive() ? n : null;
}

function buildRecipe(lines, contractId, payment, measurementId) {
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) throw new Error("Informe de 1 a 20 linhas de medição.");
  const recipe = lines.map(line => {
    const activity = String(line.activity ?? "").trim();
    const value = amount(line.amount);
    if (!activity || activity.length > 255 || !value) throw new Error("Preencha a atividade e um valor positivo em cada linha.");
    return { activity, value: value.toFixed(2).replace(".", ",") };
  });
  const total = recipe.reduce((sum, line) => sum.plus(amount(line.value)), new Decimal(0));
  if (!total.eq(new Decimal(payment.total).toDecimalPlaces(2))) throw new Error("A soma das linhas deve ser igual ao total do lançamento.");
  return { contractId, measurementId: measurementId || "", paymentTotal: total.toFixed(2), lines: recipe };
}

function verifyRecipe(recipe, contractId, payment) {
  if (recipe?.contractId !== contractId || !Array.isArray(recipe.lines)) throw new Error("Este pagamento já está em processamento em outro contrato.");
  if (new Decimal(payment.total).toFixed(2) !== recipe.paymentTotal) {
    throw new Error("O valor do pagamento mudou durante a vinculação.");
  }
  return buildRecipe(recipe.lines.map(line => ({ activity: line.activity, amount: line.value })), contractId, payment, recipe.measurementId);
}

export function createContractorPaymentLinks({ repository, graph, resolve, allItems, queryFor, fieldValue, columnNamed, isBadFilter }) {
  const columns = (list, signal) => repository.getColumns(SITE, list, { signal });
  const getItem = (list, id, signal) => repository.getItem(SITE, list, id, "$expand=fields", { signal });
  const update = (list, item, state, signal, fields = {}) =>
    repository.updateItem(SITE, list, item.id, { [REVIEW]: state, ...fields }, { eTag: etag(item), signal });

  async function rowsMatching(list, filter, signal) {
    try { return await allItems(list, queryFor(filter), signal); }
    catch (error) {
      if (!filter || !isBadFilter(error)) throw error;
      return allItems(list, queryFor(), signal);
    }
  }

  async function linkedReferences(signal) {
    const [lines, descriptions] = await Promise.all([resolve("lines", signal), resolve("measurements", signal)]);
    const [lineRows, descriptionRows] = await Promise.all([
      allItems(lines, queryFor(), signal), allItems(descriptions, queryFor(), signal),
    ]);
    const references = new Map();
    for (const [rows,field] of [[lineRows,"IDPGTO"],[descriptionRows,"IDLANCAMENTO"]]) {
      for (const {fields} of rows) {
        const contracts = ids(fields.NUMEROCONTRATO);
        for (const id of ids(fields[field])) {
          if (!references.has(id)) references.set(id,new Set());
          for (const contract of contracts) references.get(id).add(contract);
        }
      }
    }
    return references;
  }

  const groupId = (item, group) => {
    const value = String(group ? item.fields[group.name] ?? "" : "").trim();
    return /^[1-9]\d{0,14}$/.test(value) ? value : "";
  };

  async function linkedOrders(rows, schema, group, signal) {
    const grouped = rows.filter(item => groupId(item, group) && item.fields[REVIEW] !== DIRECT_CONTRACT_LINK);
    if (!grouped.length) return new Set();
    const list = await resolve("orders", signal);
    const orders = await allItems(list, queryFor(), signal);
    const linked = new Set(orders.filter(item => ids(item.fields.CONTRATOGLOBALMEDICAO).length).map(item => String(item.id)));
    const existing = new Set(orders.map(item => String(item.id)));
    const contract = contractorLaunchColumn(schema, "CONTRATO");
    for (const item of grouped) {
      const orderId = groupId(item, group);
      if (existing.has(orderId) && ids(fieldValue(item, contract)).length) linked.add(orderId);
    }
    return linked;
  }

  async function listPending(contracts, signal, { overview = false, includeLaunches = false } = {}) {
    const valid = contracts.filter(row => row.supplier && (overview || row.branch));
    if (!valid.length) return includeLaunches ? {pending:[],linkedByContract:{}} : [];
    const list = await resolve("launches", signal);
    const schema = await columns(list, signal);
    const field = columnNamed(schema, ["FORNECEDOR"]);
    const suppliers = [...new Set(valid.map(row => row.supplier))];
    async function readLaunches() {
      if (!includeLaunches && field.text && suppliers.length <= 6) {
        try {
          const groups = await Promise.all(suppliers.map(supplier => allItems(list,
            queryFor(`fields/${field.name} eq '${supplier.replaceAll("'", "''")}'`), signal)));
          return [...new Map(groups.flat().map(row => [row.id, row])).values()];
        } catch (error) {
          if (!isBadFilter(error)) throw error;
        }
      }
      return allItems(list, queryFor(), signal);
    }
    const [rows, linked] = await Promise.all([readLaunches(), linkedReferences(signal)]);
    const group = includeLaunches ? contractorLaunchColumn(schema,"AGRUPAR") : null;
    const linkedGroups = await linkedOrders(rows, schema, group, signal);
    const bySupplier = new Map(), byBranch = new Map(), activeSuppliers = new Set();
    for (const row of valid) {
      const supplier = NORMAL(row.supplier), key = paymentKey(row);
      if (!bySupplier.has(supplier)) bySupplier.set(supplier, row.id);
      if (NORMAL(row.status) === "ATIVO") activeSuppliers.add(supplier);
      if (row.branch && (!includeLaunches || NORMAL(row.status) === "ATIVO")) {
        if (!byBranch.has(key)) byBranch.set(key, []);
        byBranch.get(key).push(row.id);
      }
    }
    const matches = row => overview ? bySupplier.has(NORMAL(row.supplier)) : byBranch.has(paymentKey(row));
    const allowed = new Set(valid.map(row => row.id));
    const available = rows.map(item => {
      const row = pendingRow(item, schema, matches, linked, includeLaunches);
      return row && (row.inProgress || !linkedGroups.has(groupId(item, group))) ? row : null;
    })
      .filter(row => row && (!row.contractId || allowed.has(row.contractId)))
      .sort((a, b) => (day(b.paidDate) || (includeLaunches ? day(b.date) : "")).localeCompare(
        day(a.paidDate) || (includeLaunches ? day(a.date) : "")) || Number(b.id) - Number(a.id));
    if (!overview) return available;
    const pending = available.map(row => {
      const compatible = byBranch.get(paymentKey(row)) ?? [];
      const contractIds = row.inProgress
        ? (includeLaunches ? compatible.filter(id=>id===row.contractId) : [row.contractId])
        : compatible;
      return { ...row, contractIds, discardContractId: contractIds[0] ?? bySupplier.get(NORMAL(row.supplier)),
        ...(includeLaunches ? {activeSupplier: activeSuppliers.has(NORMAL(row.supplier))} : {}) };
    });
    if (!includeLaunches) return pending;
    const linkedByContract = Object.create(null);
    for (const item of rows) {
      const references = linked.get(String(item.id));
      if (!references?.size) continue;
      const launch = contractorPaymentContext(item,schema);
      if (launch.contract && launch.contract!=="0") continue;
      for (const contractId of references) {
        if (allowed.has(contractId)) (linkedByContract[contractId] ??= []).push(launch);
      }
    }
    return {pending,linkedByContract};
  }

  async function loadContracts(signal) {
    const list = await resolve("contractors", signal);
    const [schema, rows] = await Promise.all([columns(list, signal), allItems(list, queryFor(), signal)]);
    return rows.map(row => normalizeContractorRow(row, schema));
  }

  async function descriptor(contractId, paymentId, signal, supplierScope = false, includeLaunches = false) {
    if (![contractId, paymentId].every(id => /^[1-9]\d*$/.test(id))) throw new Error("Contrato ou lançamento inválido.");
    const [launches, contractors] = await Promise.all([resolve("launches", signal), resolve("contractors", signal)]);
    const [launchColumns, contractorColumns, item, record] = await Promise.all([
      columns(launches, signal), columns(contractors, signal), getItem(launches, paymentId, signal), getItem(contractors, contractId, signal),
    ]);
    if (!item?.fields || !record?.fields) throw new Error("Contrato ou lançamento não encontrado.");
    const contract = normalizeContractorRow(record, contractorColumns);
    const linked = await linkedReferences(signal);
    const payment = pendingRow(item, launchColumns, row => supplierScope && NORMAL(contract.status) === "ATIVO"
      ? NORMAL(row.supplier) === NORMAL(contract.supplier) : paymentKey(row) === paymentKey(contract), linked, includeLaunches);
    return { launches, launchColumns, item, contract, payment };
  }

  async function ensureColumn(list, name, exists, definition, signal) {
    const verify = async () => exists((await columns(list, signal)).find(column => column.name === name));
    if (await verify()) return;
    if (!graph) throw new Error(`Coluna ${name} indisponível no SharePoint.`);
    const { personal } = await repository.resolveSites();
    let failure;
    try {
      await graph.request(`/sites/${personal.id}/lists/${encodeURIComponent(list)}/columns`, {
        method: "POST", scopes: ["Sites.Manage.All"], signal,
        body: { name, displayName: name, required: false, ...definition },
      });
    } catch (error) { failure = error; }
    repository.clearCache();
    if (!await verify()) throw failure || new Error(`O SharePoint não confirmou a coluna ${name}.`);
  }

  function reviewField(column) {
    return Boolean(column?.text && !column.readOnly && !column.required);
  }

  async function discardPayment(contractId, paymentId, { signal, supplierScope = false } = {}) {
    const current = await descriptor(contractId, paymentId, signal, supplierScope === true);
    if (current.item.fields[REVIEW] === DISCARDED) return;
    if (!current.payment || current.payment.inProgress) throw new Error("Este pagamento não está disponível para descarte.");
    await ensureColumn(current.launches, REVIEW, reviewField, { text: { allowMultipleLines: true } }, signal);
    const saved = await update(current.launches, current.item, DISCARDED, signal);
    if (saved?.fields?.[REVIEW] !== DISCARDED) throw new Error("O SharePoint não confirmou o descarte.");
  }

  async function createPaymentLines(contractId, paymentId, lines, { signal, measurementId = "" } = {}) {
    const current = await descriptor(contractId, paymentId, signal);
    if (current.item.fields[REVIEW] === LINKED) return;
    if (!current.payment) throw new Error("Este pagamento não está disponível para vinculação.");
    const linkColumn = columnNamed(current.launchColumns, ["CONTRATO"]);
    if (linkColumn.readOnly || !(linkColumn.number || linkColumn.text)) throw new Error("A coluna CONTRATO não permite vincular o pagamento.");
    const target = await resolve("lines", signal);
    await ensureColumn(current.launches, REVIEW, reviewField, { text: { allowMultipleLines: true } }, signal);
    await ensureColumn(target, ORIGIN, column => Boolean(column?.text && column.enforceUniqueValues && column.indexed && !column.readOnly),
      { indexed: true, enforceUniqueValues: true, text: { maxLength: 255 } }, signal);
    const { payment, contract } = current;
    const recipe = payment.inProgress
      ? verifyRecipe(JSON.parse(current.item.fields[REVIEW]), contractId, payment)
      : buildRecipe(lines, contractId, payment, measurementId);
    if (recipe.measurementId) {
      if (!/^[1-9]\d*$/.test(recipe.measurementId)) throw new Error("Medição inválida.");
      const measurement = await getItem(await resolve("measurements", signal), recipe.measurementId, signal);
      if (!measurement || String(measurement.fields.NUMEROCONTRATO) !== contractId) throw new Error("A medição não pertence ao contrato.");
    }
    const targetColumns = await columns(target, signal);
    const field = name => targetColumns.find(column => NORMAL(column.name) === NORMAL(name));
    const writableField = name => {
      const column = field(name);
      if (!column || column.readOnly) throw new Error(`Coluna ${name} indisponível em LINHASMEDICAO.`);
      return column;
    };
    const titleColumn = field("Title");
    const activityColumn = writableField("ATIVIDADEEXECUTADA");
    const valueColumn = writableField("VALORUNITARIO");
    const totalColumn = field("VALORTOTAL");
    const valueFor = (column, value) => column.number || column.currency ? Number(value.replace(",", ".")) : value;
    const lineFields = Object.fromEntries([
      ...(titleColumn && !titleColumn.readOnly ? [["Title", `Pagamento ${paymentId}`]] : []),
      ["NUMEROCONTRATO", contractId], ["FORNECEDOR", payment.supplier],
      ["FILIAL", payment.branch], ["IMOVEL", "TODOS"], ["ETAPA", payment.stage || contract.stage],
      ["TIPOMEDICAO", "MEDIÇÃO VALOR GLOBAL"], ["TIPO", "ACRÉSCIMO"], ["QTD", "1"],
      ["STATUS", "PAGO"], ["DATAMEDICAO", day(payment.paidDate) + "T03:00:00Z"],
      ["DATAPGTO", formatReportDate(day(payment.paidDate)) + " 00:00"], ["IDPGTO", paymentId],
      ...(recipe.measurementId ? [["IDMEDICAO", recipe.measurementId]] : []),
    ].filter(([, value]) => value).map(([name, value]) => {
      const column = writableField(name);
      return [column.name, valueFor(column, value)];
    }));
    const serialized = JSON.stringify(recipe);
    let reservation = current.item;
    if (!payment.inProgress) {
      reservation = await update(current.launches, reservation, serialized, signal);
      if (reservation?.fields?.[REVIEW] !== serialized) throw new Error("O SharePoint não confirmou o início da vinculação.");
    }
    for (const [index, line] of recipe.lines.entries()) {
      const origin = `${paymentId}:${index + 1}`;
      const find = async () => (await rowsMatching(target, `fields/${ORIGIN} eq '${origin}'`, signal))
        .find(row => row.fields[ORIGIN] === origin);
      let saved = await find();
      if (!saved) {
        const payload = { ...lineFields, [activityColumn.name]: line.activity, [ORIGIN]: origin,
          [valueColumn.name]: valueFor(valueColumn, line.value),
          ...(totalColumn && !totalColumn.readOnly && !totalColumn.calculated ? { [totalColumn.name]: valueFor(totalColumn, line.value) } : {}) };
        try { saved = await repository.createItem(SITE, target, payload, { signal }); }
        catch (error) { saved = await find(); if (!saved) throw error; }
        if (!saved?.fields?.[ORIGIN]) saved = await find();
      }
      if (saved?.fields?.[ORIGIN] !== origin || String(saved.fields.IDPGTO) !== paymentId
        || String(saved.fields.NUMEROCONTRATO) !== contractId) throw new Error("O SharePoint não confirmou uma linha da medição.");
    }
    const saved = await update(current.launches, reservation, LINKED, signal, {
      [linkColumn.name]: linkColumn.number ? Number(contractId) : contractId,
    });
    if (saved?.fields?.[REVIEW] !== LINKED || String(saved.fields[linkColumn.name]) !== contractId) {
      throw new Error("O SharePoint não confirmou a conclusão da vinculação.");
    }
  }

  async function linkLaunch(contractId, launchId, {signal, expected} = {}) {
    const {launches, launchColumns, item, contract, payment} = await descriptor(contractId, launchId, signal, false, true);
    const source = contractorPaymentContext(item, launchColumns);
    if (source.contract === contractId && item.fields[REVIEW] === DIRECT_CONTRACT_LINK) return;
    if (NORMAL(contract.status) !== "ATIVO" || !contract.branch || !contract.supplier ||
      paymentKey(source) !== paymentKey(contract)) {
      throw new Error("O fornecedor e a filial do lançamento devem corresponder a um contrato ativo.");
    }
    if (!payment || payment.inProgress) throw new Error("Este lançamento não está disponível para vinculação.");
    if (expected && ["supplier","branch","total","product","date","paidDate"].some(name => source[name] !== expected[name])) {
      throw new Error("O lançamento mudou desde a consulta. Atualize o relatório e confirme novamente.");
    }
    const group = contractorLaunchColumn(launchColumns,"AGRUPAR");
    const orderId = groupId(item, group);
    if (orderId) {
      const filter = `fields/${group.name} eq ${group.number ? orderId : `'${orderId}'`}`;
      const siblings = (await rowsMatching(launches, filter, signal)).filter(row => groupId(row, group) === orderId);
      if ((await linkedOrders(siblings, launchColumns, group, signal)).has(orderId)) {
        throw new Error("Este lançamento já está vinculado por um pedido.");
      }
    }
    const linkColumn = columnNamed(launchColumns, ["CONTRATO"]);
    if (linkColumn.readOnly || !(linkColumn.text || linkColumn.number)) {
      throw new Error("A coluna CONTRATO não permite vincular o lançamento.");
    }
    const version = etag(item);
    if (!version || version === "*") throw new Error("Não foi possível verificar a versão do lançamento.");
    await ensureColumn(launches, REVIEW, reviewField, {text:{allowMultipleLines:true}}, signal);
    const saved = await update(launches, item, DIRECT_CONTRACT_LINK, signal, {
      [linkColumn.name]: linkColumn.number ? Number(contractId) : contractId,
    });
    if (saved?.fields?.[REVIEW] !== DIRECT_CONTRACT_LINK || String(saved.fields[linkColumn.name]) !== contractId) {
      throw new Error("O SharePoint não confirmou a vinculação do lançamento.");
    }
  }

  async function loadPendingPayments({ signal, includeLaunches = false } = {}) {
    const contracts = await loadContracts(signal);
    const eligible = includeLaunches ? contracts : contracts.filter(row => NORMAL(row.status) === "ATIVO");
    return listPending(eligible, signal, { overview: true, includeLaunches });
  }
  return { listPending, loadPendingPayments, hasPendingPayments: async options => (await loadPendingPayments(options)).length > 0,
    createPaymentLines, discardPayment, linkLaunch };
}

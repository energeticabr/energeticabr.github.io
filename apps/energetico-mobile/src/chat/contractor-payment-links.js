import Decimal from "decimal.js";
import { contractorPaymentContext, formatReportDate, normalizeContractorRow } from "./contractor-report-model.js";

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

function pendingRow(item, columns, contractKeys, linkedIds) {
  const row = contractorPaymentContext(item, columns);
  const state = item.fields[REVIEW];
  if (row.contract && row.contract !== "0" || !day(row.paidDate) || !(row.total > 0)
    || row.transaction === "RECEITA" || row.disbursement === "NAO"
    || !contractKeys.has(paymentKey(row)) || state === DISCARDED || state === LINKED) return null;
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

  async function linkedIds(signal) {
    const [lines, descriptions] = await Promise.all([resolve("lines", signal), resolve("measurements", signal)]);
    const [lineRows, descriptionRows] = await Promise.all([
      allItems(lines, queryFor(), signal), allItems(descriptions, queryFor(), signal),
    ]);
    return new Set([...lineRows.flatMap(row => ids(row.fields.IDPGTO)), ...descriptionRows.flatMap(row => ids(row.fields.IDLANCAMENTO))]);
  }

  async function listPending(contracts, signal) {
    const valid = contracts.filter(row => row.supplier && row.branch);
    if (!valid.length) return [];
    const list = await resolve("launches", signal);
    const schema = await columns(list, signal);
    const field = columnNamed(schema, ["FORNECEDOR"]);
    const suppliers = [...new Set(valid.map(row => row.supplier))];
    // A single supplier is the normal detail query. The full scan is shared
    // when computing the indicator for several suppliers.
    const filter = suppliers.length === 1 && field.text
      ? `fields/${field.name} eq '${suppliers[0].replaceAll("'", "''")}'` : "";
    const [rows, linked] = await Promise.all([rowsMatching(list, filter, signal), linkedIds(signal)]);
    const keys = new Set(valid.map(paymentKey));
    const allowed = new Set(valid.map(row => row.id));
    return rows.map(row => pendingRow(row, schema, keys, linked))
      .filter(row => row && (!row.contractId || allowed.has(row.contractId)))
      .sort((a, b) => day(b.paidDate).localeCompare(day(a.paidDate)) || Number(b.id) - Number(a.id));
  }

  async function loadContracts(signal) {
    const list = await resolve("contractors", signal);
    const [schema, rows] = await Promise.all([columns(list, signal), allItems(list, queryFor(), signal)]);
    return rows.map(row => normalizeContractorRow(row, schema));
  }

  async function descriptor(contractId, paymentId, signal) {
    if (![contractId, paymentId].every(id => /^[1-9]\d*$/.test(id))) throw new Error("Contrato ou lançamento inválido.");
    const [launches, contractors] = await Promise.all([resolve("launches", signal), resolve("contractors", signal)]);
    const [launchColumns, contractorColumns, item, record] = await Promise.all([
      columns(launches, signal), columns(contractors, signal), getItem(launches, paymentId, signal), getItem(contractors, contractId, signal),
    ]);
    if (!item?.fields || !record?.fields) throw new Error("Contrato ou lançamento não encontrado.");
    const contract = normalizeContractorRow(record, contractorColumns);
    const linked = await linkedIds(signal);
    const payment = pendingRow(item, launchColumns, new Set([paymentKey(contract)]), linked);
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

  async function discardPayment(contractId, paymentId, { signal } = {}) {
    const current = await descriptor(contractId, paymentId, signal);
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

  return { listPending, hasPendingPayments: async ({ signal } = {}) => (await listPending(await loadContracts(signal), signal)).length > 0,
    createPaymentLines, discardPayment };
}

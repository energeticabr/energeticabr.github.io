import Decimal from "decimal.js";
import { normalizeGalleryItem } from "./orders-gallery-data.js";
import { contractorPaymentContext, DIRECT_CONTRACT_LINK, DISCARDED_CONTRACTOR_PAYMENT as DISCARDED, formatReportDate, hasLegacyContractorPaymentReservation, isActiveMeasurement, normalizeContractorRow, normalizeOrderMeasurement } from "./contractor-report-model.js";
import { contractorLaunchColumn } from "./contractor-order-measurements.js";

const SITE = "personal";
const REVIEW = "VINCULOEMPREITEIROS";
const ORIGIN = "VINCULOEMPREITEIROSORIGEM";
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

function sameBranch(row, contract) {
  const branch = NORMAL(contract.branch);
  return Boolean(branch && NORMAL(row.branch) === branch);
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

export async function readContractorLegacyLinks({resolve,allItems,queryFor},signal) {
  const [lines, descriptions] = await Promise.all([resolve('lines',signal),resolve('measurements',signal)]);
  const [lineRows, descriptionRows] = await Promise.all([
    allItems(lines,queryFor(),signal),allItems(descriptions,queryFor(),signal),
  ]);
  const references = new Map();
  for (const [rows,field] of [[lineRows,'IDPGTO'],[descriptionRows,'IDLANCAMENTO']]) {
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

export function createContractorPaymentLinks({ repository, graph, resolve, allItems, queryFor, fieldValue, columnNamed, isBadFilter, linkOrder, readLegacyLinks }) {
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

  const groupId = (item, group) => {
    const value = String(group ? item.fields[group.name] ?? "" : "").trim();
    return /^[1-9]\d{0,14}$/.test(value) ? value : "";
  };

  async function orderLinks(rows, schema, group, legacyLinks, signal) {
    const grouped = rows.filter(item => groupId(item, group));
    const list = await resolve('orders', signal);
    const orders = await allItems(list, queryFor(), signal);
    const links = new Map(orders.map(item => {
      const orderLinked = Boolean(ids(item.fields.CONTRATOGLOBALMEDICAO).length);
      return [String(item.id),{item,linked:orderLinked,orderLinked,branch:item.fields.FILIAL,processing:false}];
    }));
    if (!grouped.length) return links;
    const contract = contractorLaunchColumn(schema, 'CONTRATO');
    for (const item of grouped) {
      const orderId = groupId(item,group);
      const order = links.get(orderId);
      if (!order) continue;
      if (ids(fieldValue(item,contract)).length || legacyLinks.get(String(item.id))?.size) order.linked = true;
      if (hasLegacyContractorPaymentReservation(item.fields[REVIEW])) order.processing = true;
    }
    return links;
  }

  async function listPending(contracts, signal, { overview = false, includeLaunches = false } = {}) {
    const valid = contracts.filter(row => includeLaunches ? row.supplier || row.branch : row.supplier && (overview || row.branch));
    if (!valid.length) return includeLaunches ? {pending:[],linkedByContract:{},externalOrders:[],launchesByOrder:{}} : [];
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
    const [rows, linked] = await Promise.all([readLaunches(), readLegacyLinks(signal)]);
    const group = includeLaunches ? contractorLaunchColumn(schema,"AGRUPAR") : null;
    const linkedGroups = await orderLinks(rows, schema, group, linked, signal);
    const bySupplier = new Map(), byPayment = new Map(), activeSuppliers = new Set(), activeByBranch = new Map();
    for (const row of valid) {
      const supplier = NORMAL(row.supplier), branch = NORMAL(row.branch), key = paymentKey(row);
      const active = NORMAL(row.status) === "ATIVO";
      if (supplier && !bySupplier.has(supplier)) bySupplier.set(supplier, row.id);
      if (supplier && active) activeSuppliers.add(supplier);
      if (supplier && branch && (!includeLaunches || active)) {
        if (!byPayment.has(key)) byPayment.set(key, []);
        byPayment.get(key).push(row.id);
      }
      if (includeLaunches && active && branch) {
        if (!activeByBranch.has(branch)) activeByBranch.set(branch, []);
        activeByBranch.get(branch).push(row.id);
      }
    }
    const matches = row => overview ? bySupplier.has(NORMAL(row.supplier)) : byPayment.has(paymentKey(row));
    const allowed = new Set(valid.map(row => row.id));
    const available = rows.map(item => {
      const orderId = groupId(item,group);
      const row = pendingRow(item, schema, entry => matches(entry) ||
        (orderId && !item.fields[REVIEW] && activeByBranch.has(NORMAL(entry.branch))), linked, includeLaunches);
      if (!row || !includeLaunches) return row;
      const order = linkedGroups.get(orderId);
      if (row.inProgress) return order?.orderLinked ? null : {...row,orderId};
      if (order?.linked) return null;
      let linkBlocked = '';
      if (!order) linkBlocked = orderId ? 'Pedido não localizado' : 'Lançamento sem pedido';
      else if (order.processing) linkBlocked = 'Pedido com pagamento em processamento';
      else if (!sameBranch(row,order)) linkBlocked = 'Confira a filial do pedido e do lançamento';
      return {...row,orderId,linkBlocked};
    })
      .filter(row => row && (!row.contractId || allowed.has(row.contractId)))
      .sort((a, b) => (day(b.paidDate) || (includeLaunches ? day(b.date) : "")).localeCompare(
        day(a.paidDate) || (includeLaunches ? day(a.date) : "")) || Number(b.id) - Number(a.id));
    if (!overview) return available;
    const pending = available.map(row => {
      const compatible = (includeLaunches && !row.inProgress
        ? (!row.linkBlocked && activeByBranch.get(NORMAL(row.branch)))
        : byPayment.get(paymentKey(row))) || [];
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
    const externalOrders = [...linkedGroups.values()].filter(order=>!order.linked && !order.processing && NORMAL(order.branch))
      .map(({item,branch})=>({...normalizeOrderMeasurement(item),branch,fields:normalizeGalleryItem(item)?.fields ?? item.fields}))
      .sort((a,b)=>day(b.date).localeCompare(day(a.date)) || Number(b.id)-Number(a.id));
    const selectable = new Map(pending.filter(row=>!row.inProgress && !row.linkBlocked && row.orderId).map(row=>[row.id,row]));
    const selectableOrders = new Set([...selectable.values()].map(row=>row.orderId));
    const launchesByOrder = Object.create(null);
    for (const item of rows) {
      const orderId = groupId(item,group);
      if (!selectableOrders.has(orderId)) continue;
      const row = selectable.get(String(item.id));
      (launchesByOrder[orderId] ??= []).push(row ?? {
        ...contractorPaymentContext(item,schema),orderId,contractIds:[],linkBlocked:'Lançamento indisponível para vinculação',
      });
    }
    return {pending,linkedByContract,externalOrders,launchesByOrder};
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
    const legacyLinks = await readLegacyLinks(signal);
    const payment = pendingRow(item, launchColumns, row => {
      if (includeLaunches) return sameBranch(row,contract);
      if (supplierScope && NORMAL(contract.status) === "ATIVO") return NORMAL(row.supplier) === NORMAL(contract.supplier);
      return paymentKey(row) === paymentKey(contract);
    }, legacyLinks, includeLaunches);
    return { launches, launchColumns, item, contract, payment, legacyLinks };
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
    const orderId = groupId(current.item, contractorLaunchColumn(current.launchColumns, "AGRUPAR"));
    if (orderId) {
      const order = await getItem(await resolve("orders", signal), orderId, signal);
      if (ids(order?.fields?.CONTRATOGLOBALMEDICAO).length) {
        throw new Error(`Este lançamento já está vinculado pelo pedido ${orderId}.`);
      }
      if (!current.payment.inProgress) {
        throw new Error(`Este lançamento pertence ao pedido ${orderId}. Vincule o pedido ${orderId} pela fila do contrato.`);
      }
    }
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
      if (!payment.inProgress && !isActiveMeasurement(measurement.fields.STATUS,measurement.fields.DATAFIM)) throw new Error("A medição foi finalizada ou está inativa. Atualize a seleção.");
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

  async function linkLaunch(contractId, launchId, {signal, expected, expectedOrderId, sameSupplierOnly=false, selectedLaunchIds, expectedSelection} = {}) {
    const {launchColumns, item, contract, payment, legacyLinks} = await descriptor(contractId, launchId, signal, false, true);
    const source = contractorPaymentContext(item, launchColumns);
    if (NORMAL(contract.status) !== "ATIVO" || !sameBranch(source,contract)) {
      throw new Error("A filial do lançamento deve ser a mesma de um contrato ativo.");
    }
    if (!payment || payment.inProgress) throw new Error("Este lançamento não está disponível para vinculação.");
    if (expected && ["supplier","branch","total","product","date","paidDate"].some(name => source[name] !== expected[name])) {
      throw new Error("O lançamento mudou desde a consulta. Atualize o relatório e confirme novamente.");
    }
    const group = contractorLaunchColumn(launchColumns,"AGRUPAR");
    const orderId = groupId(item, group);
    if (expectedOrderId !== undefined && orderId !== expectedOrderId) {
      throw new Error('O lançamento mudou de pedido. Atualize o relatório e confirme novamente.');
    }
    if (!orderId) throw new Error('Este lançamento está sem pedido.');
    if (sameSupplierOnly && !NORMAL(contract.supplier)) throw new Error('O fornecedor do contrato precisa estar preenchido.');
    await linkOrder(contractId,orderId,{
      signal,launchId,legacyLinks,selectedLaunchIds,expectedSelection,requiredLaunchSupplier:sameSupplierOnly ? contract.supplier : undefined,
    });
    return {orderId};
  }

  async function loadPendingPayments({ signal, includeLaunches = false } = {}) {
    const contracts = await loadContracts(signal);
    const eligible = includeLaunches ? contracts : contracts.filter(row => NORMAL(row.status) === "ATIVO");
    return listPending(eligible, signal, { overview: true, includeLaunches });
  }
  return { listPending, loadPendingPayments, hasPendingPayments: async options => (await loadPendingPayments(options)).length > 0,
    createPaymentLines, discardPayment, linkLaunch };
}

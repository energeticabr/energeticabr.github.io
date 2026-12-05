import { SHAREPOINT_SITES } from "../../../../portal/config.js";
import { createGraphClient } from "../../../../portal/data/graph-client.js";
import { createSharePointRepository } from "../../../../portal/data/sharepoint-repository.js";
import {
  createSharePointAttachmentTransport,
  validateAttachment,
} from "../../../../portal/data/attachments.js";
import { payrollKey as key, payrollReferenceMonth as monthKey, payrollTotal, supplierPayrollWeek, validatePayrollDraft } from "./supplier-payroll.js";
import { payrollTaxType, payrollCompetenceMonth } from './payroll-tax-competence.js';
import { ensurePayrollTaxLink, assertPayrollTaxStorage } from './payroll-tax-links.js';
import { ensurePayrollProvisionSchema } from "./payroll-provision-schema.js";
import { payrollProvisionDraft } from './payroll-provision-draft.js';
import { payrollProvisionTitle } from "./payroll-provision-source.js";
import { payrollGalleryDay } from './payroll-gallery-filters.js';
import { weeklyPayslipDisplay, weeklyPayslipName } from './weekly-payslip-record.js';
import { weeklyPayslipLines } from './weekly-payslip-lines.js';
import { payrollLaunchReferenceColumn, ensurePayrollLaunchSchema, confirmPayrollLaunchReference, compatiblePayrollLaunchLink,
  payrollLaunchLinkFilter, payrollCreationKey, payrollOriginKey, withPayrollWriteLock, ensurePayrollCreation, assertPayrollCreationStorage } from './payroll-launch-reference.js';
const SITE = "personal";
// Per-call finite work plans. Unknown page totals are reported as counts only.
// Observers are optional UI: they must never change a financial operation's result.
export function createPayrollProgress(onProgress, stages) {
  const values = new Map(stages.map(stage => [stage, 0]));
  function report(stage, percent, detail = {}) {
    if (!values.has(stage)) return;
    if (typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100)
      values.set(stage, Math.max(values.get(stage), percent / 100));
    const units = [...values.values()];
    try { onProgress?.({ ...detail, stage, percent: units.reduce((sum, value) => sum + value, 0) * 100 / units.length,
      completed: units.filter(value => value === 1).length, total: units.length }); } catch { /* Detached progress observer. */ }
  }
  return {
    done: (stage, detail) => report(stage, 100, detail),
    child: stage => event => report(stage, event?.percent, event),
    report,
  };
}
const scalar = (value) =>
  value && typeof value === "object"
    ? String(value.LookupValue ?? value.Value ?? value.value ?? "")
    : String(value ?? "");
const SOURCES = {
  FORNECEDORES: {
    label: ["CADASTRO", "FORNECEDOR"],
    status: ["STATUS"],
    contractor: ["EMPREITEIRO"],
    branch: ["FILIAL"],
    profession: ["PROFISSAO"],
  },
  CADASTROPRODUTO: {
    label: ["PRODUTO"],
    status: ["SATUS", "STATUS"],
    type: ["TIPO"],
    unit: ["UNIDADE"],
    expenseType: ["TIPODESPESA"],
  },
  CADASTROCONTA: { label: ["CONTA"] },
  LANCAMENTOOBRA: { label: ["ETAPA"], branch: ["FILIAL"] },
  IDFOLHA: {
    label: ["MESREFERENCIA", "MES REFERENCIA"],
    supplier: ["FORNECEDOR"],
  },
};
function column(columns, aliases, required = true) {
  const found = aliases.flatMap((alias) =>
    columns.filter((c) =>
      [c.name, c.displayName].some((n) => key(n) === key(alias)),
    ),
  )[0];
  if (!found && required)
    throw new Error(
      `O campo ${aliases[0]} não foi identificado no SharePoint.`,
    );
  return found;
}
function currentMonth(now) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  return `${parts.find((p) => p.type === "year").value}-${parts.find((p) => p.type === "month").value}`;
}
function shiftMonth(value, delta) {
  const [y, m] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}
export function createSupplierPayrollData({
  repository,
  graph,
  tokenProvider,
  siteConfig = SHAREPOINT_SITES,
  fetchImpl = globalThis.fetch,
  loadHoleriteLogo = async () => {
    const response = await fetchImpl(new URL("../../../../assets/logo-energetica-oficial.png", import.meta.url));
    if (!response.ok) throw new Error("Não foi possível carregar o logo da empresa para o holerite.");
    return response.arrayBuffer();
  },
  now = () => new Date(),
  assertSession = () => {},
  storage,
} = {}) {
  if (!repository) {
    if (typeof tokenProvider !== "function")
      throw new TypeError("A folha requer uma sessão Microsoft ativa.");
    graph = createGraphClient(tokenProvider, { fetch: fetchImpl });
    const attachmentTransport = createSharePointAttachmentTransport({
      tokenProvider,
      allowedSites: Object.values(siteConfig),
      fetch: fetchImpl,
    });
    repository = createSharePointRepository(graph, siteConfig, {
      attachmentTransport,
    });
  }
  const descriptions = new Map();
  let posting = false,
    linking = false;
  async function prepare({ weekly = false, provisions = false } = {}) {
    assertSession();
    if (typeof tokenProvider !== "function") return;
    // Consent happens before entering any values or creating financial rows.
    const permissions = [
      ["Sites.Read.All", "Sites.ReadWrite.All"],
      ...(!provisions ? [[
        `https://${siteConfig[SITE].host}/AllSites.Read`,
        `https://${siteConfig[SITE].host}/AllSites.Write`,
      ]] : []),
    ];
    for (const scopes of permissions) {
      const token = await tokenProvider(scopes);
      assertSession();
      if (!token)
        throw new Error(
          "Não foi possível autorizar a folha e seus comprovantes.",
        );
    }
    if (weekly || provisions) await ensurePayrollProvisionSchema({ repository, graph, assertSession, rubric: provisions });
    else {
      await ensurePayrollLaunchSchema({ repository, graph, assertSession, siteKey:SITE });
      descriptions.delete("LANCAMENTOS");
    }
  }
  async function describe(name, { signal, onProgress } = {}) {
    signal?.throwIfAborted();
    assertSession();
    const loading = createPayrollProgress(onProgress, ['list', 'columns']);
    if (descriptions.has(name)) { loading.done('list'); loading.done('columns'); return descriptions.get(name); }
    const list = await repository.resolveList(SITE, [name], { signal });
    signal?.throwIfAborted();
    if (!list?.id) throw new Error(`A lista ${name} não foi encontrada.`);
    loading.done('list');
    const columns = await repository.getColumns(SITE, list.id, { signal });
    signal?.throwIfAborted();
    assertSession();
    const descriptor = { name, id: list.id, columns };
    descriptions.set(name, descriptor);
    loading.done('columns');
    return descriptor;
  }
  async function all(descriptor, filter = "", { signal, onProgress } = {}) {
    const loading = createPayrollProgress(onProgress, ['pages']);
    const items = [];
    let cursor;
    const seen = new Set();
    for (let page = 1; page <= 100; page++) {
      assertSession();
      signal?.throwIfAborted();
      const response = await repository.getItemsPage(
        SITE,
        descriptor.id,
        `$expand=fields&$top=100${filter ? `&$filter=${filter}` : ""}`,
        {
          pageNumber: page,
          maxPages: 100,
          cursor,
          signal,
          headers: { Prefer: "HonorNonIndexedQueriesWarningMayFailRandomly" },
        },
      );
      assertSession();
      signal?.throwIfAborted();
      if (!Array.isArray(response?.items) || typeof response.hasMore !== 'boolean')
        throw new Error('A consulta da folha não pôde ser confirmada.');
      items.push(...response.items);
      const detail = { completedPages: page, completedItems: items.length };
      if (!response.hasMore) { loading.done('pages', detail); return items; }
      loading.report('pages', undefined, detail);
      if (!response.nextLink || seen.has(response.nextLink))
        throw new Error("A consulta da folha não pôde ser concluída.");
      seen.add(response.nextLink);
      cursor = response.nextLink;
    }
    throw new Error("Há mais registros do que o limite da consulta da folha.");
  }
  async function readSource(name, { signal, onProgress }) {
    const loading = createPayrollProgress(onProgress, ['schema', 'items', 'options']);
    const descriptor = await describe(name, { signal, onProgress: loading.child('schema') });
    const definitions = SOURCES[name];
    const resolved = Object.fromEntries(
      Object.entries(definitions).map(([k, aliases]) => [
        k,
        column(
          descriptor.columns,
          aliases,
          !["unit", "expenseType", "profession"].includes(k),
        ),
      ]),
    );
    const rows = await all(descriptor, '', { signal, onProgress: loading.child('items') });
    const result = rows
      .map((item) => ({
        id: String(item.id),
        ...Object.fromEntries(
          Object.entries(resolved).map(([k, c]) => [
            k,
            c ? scalar(item.fields?.[c.name]) : "",
          ]),
        ),
      }))
      .filter((item) => /^[1-9]\d*$/.test(item.id) && item.label);
    loading.done('options', { completedItems: rows.length }); return result;
  }
  function source(name, options = {}) {
    // Panels in the same batch share the catalogs, while posting revalidates from SharePoint.
    const { catalogCache, refreshCatalog } = options;
    if (!catalogCache) return readSource(name, options);
    if (!refreshCatalog && catalogCache.has(name)) return catalogCache.get(name);
    const request = readSource(name, options).catch(cause => {
      if (catalogCache.get(name) === request) catalogCache.delete(name);
      throw cause;
    });
    catalogCache.set(name, request);
    return request;
  }
  const loadSuppliers = async (options) =>
    (await source("FORNECEDORES", options))
      .filter((s) => key(s.status) === "ATIVO" && key(s.contractor) === "SIM")
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  const loadProducts = async (supplier, options) =>
    (await source("CADASTROPRODUTO", options))
      .filter((p) => key(p.status) === "ATIVO" && key(p.type) === "DESPESA")
      .map((p) => ({
        ...p,
        recommended:
          Boolean(supplier.profession) &&
          key(p.label) === key(supplier.profession),
      }))
      .sort(
        (a, b) =>
          Number(b.recommended) - Number(a.recommended) ||
          a.label.localeCompare(b.label, "pt-BR"),
      );
  const loadAccounts = async (options) => source("CADASTROCONTA", options);
  const loadStages = async (supplier, options) =>
    (await source("LANCAMENTOOBRA", options)).filter(
      (s) => key(s.branch) === key(supplier.branch),
    );
  const registeredSheets = async (supplier, options) =>
    (await source("IDFOLHA", options)).filter(
      (s) => key(s.supplier) === key(supplier.label),
    );
  async function loadSheets(supplier, {competence, ...options} = {}) {
    if (competence !== undefined) {
      const month = payrollCompetenceMonth(competence);
      if (!month) throw new Error('Informe uma competência válida.');
      return (await registeredSheets(supplier, options)).filter(s => payrollCompetenceMonth(s.label) === month);
    }
    const current = currentMonth(now());
    const order = [current, shiftMonth(current, 1), shiftMonth(current, -1)];
    return (await registeredSheets(supplier, options))
      .filter((s) => order.includes(monthKey(s.label)))
      .map((s) => ({ ...s, recommended: monthKey(s.label) === current }))
      .sort(
        (a, b) =>
          order.indexOf(monthKey(a.label)) - order.indexOf(monthKey(b.label)),
      );
  }
  async function loadPayrollProvisionSuppliers(competence, options = {}) {
    const month = payrollCompetenceMonth(competence);
    if (!month) throw new Error('Selecione o mês de referência da folha.');
    const [suppliers, sheets] = await Promise.all([loadSuppliers(options), source('IDFOLHA', options)]);
    return suppliers.map(supplier => {
      const matches = sheets.filter(row => key(row.supplier) === key(supplier.label) && payrollCompetenceMonth(row.label) === month);
      const issue = suppliers.filter(row => key(row.label) === key(supplier.label)).length !== 1 ? 'Cadastro de fornecedor duplicado.'
        : matches.length !== 1 ? (matches.length ? 'Há mais de um IDFOLHA para o mês.' : 'Sem IDFOLHA para o mês.')
        : !supplier.branch || !supplier.profession ? 'Confira a filial e a profissão do fornecedor.' : '';
      return { ...supplier, sheet: matches.length === 1 ? matches[0] : null, issue };
    });
  }
  function writableColumn(descriptor, label, required = true) {
    const c = column(descriptor.columns, [label], required);
    if (!c) return null;
    if (c.readOnly || c.calculated)
      throw new Error(`O campo ${label} não permite gravação.`);
    if (c.lookup || c.personOrGroup)
      throw new Error(
        `O campo ${label} requer um vínculo relacional que não foi identificado.`,
      );
    return c;
  }
  function fieldsFor(descriptor, values, optional = []) {
    const result = {};
    for (const [label, value] of Object.entries(values)) {
      const c = writableColumn(descriptor, label, !optional.includes(label));
      if (!c) continue;
      if (
        c.choice?.choices?.length &&
        c.choice.allowTextEntry !== true &&
        !c.choice.choices.some((v) => key(v) === key(value))
      )
        throw new Error(`O valor de ${label} não está cadastrado.`);
      result[c.name] = c.boolean
        ? value === true || ["SIM", "TRUE", "1"].includes(key(value))
        : c.dateTime && /^\d{4}-\d{2}-\d{2}$/.test(String(value))
          ? `${value}T12:00:00Z`
          : c.text ? String(value) : value;
    }
    return result;
  }
  async function findToken(descriptor, tokenColumn, token) {
    const filter = `fields/${tokenColumn.name} eq '${token.replace(/'/g, "''")}'`;
    let rows;
    try {
      rows = await all(descriptor, filter);
    } catch (error) {
      if (error?.status !== 400) throw error;
      rows = await all(descriptor);
    }
    const matches = rows.filter(
      (r) => String(r.fields?.[tokenColumn.name] || "") === token,
    );
    if (matches.length > 1)
      throw new Error(
        "Mais de um registro foi encontrado para a mesma rubrica.",
      );
    return matches[0];
  }
  const originRows=(descriptor,id)=>all(descriptor,payrollLaunchLinkFilter(descriptor.columns,id));
  async function ensure(descriptor, fields, tokenLabel, token, checkpoint, assertExisting) {
    const c = column(descriptor.columns, [tokenLabel]);
    const payroll=descriptor.name==='FOLHAPGTO',launchId=payroll?fields[column(descriptor.columns,['IDLANCAMENTO']).name]:null;
    let origin;
    const saved=await ensurePayrollCreation({storage,assertSession,
      key:payroll?payrollOriginKey(SITE,descriptor.id,launchId):payrollCreationKey(SITE,descriptor.id,token),
      findItem:async()=>{
        let item=await findToken(descriptor,c,token);
        if(payroll){
          origin=compatiblePayrollLaunchLink({columns:descriptor.columns,rows:await originRows(descriptor,launchId),fields});
          if(item&&origin&&String(item.id)!==String(origin.id))throw new Error('O vínculo da operação está associado a outro lançamento.');
          item=origin||item;
        }
        if(!item&&checkpoint?.attempted?.[tokenLabel])throw new Error('O envio anterior ainda não foi confirmado. Confira a galeria antes de iniciar outro cadastro.');
        return item;
      },createItem:()=>repository.createItem(SITE,descriptor.id,{...fields,[c.name]:token}),
      verifyItem:async item=>{
        if(!/^[1-9]\d*$/.test(String(item?.id)))throw new Error('O SharePoint não confirmou o ID do registro.');
        const expected={...fields,...(!origin?{[c.name]:token}:{})};
        let current;
        if(!payroll){
          const links=await describe('FOLHAPGTO');
          current=await withPayrollWriteLock(payrollOriginKey(SITE,links.id,item.id),()=>confirmPayrollLaunchReference({
            columns:descriptor.columns,item,fields:expected,assertSession,assertContext:assertExisting?row=>assertExisting(String(row.id)):undefined,
            readItem:id=>repository.getItem(SITE,descriptor.id,id,'$expand=fields'),
            updateItem:(id,changes,options)=>repository.updateItem(SITE,descriptor.id,id,changes,options) }));
        }else current=await repository.getItem(SITE,descriptor.id,item.id,'$expand=fields');
        assertSession();
        if(String(current?.id)!==String(item.id))throw new Error('O SharePoint não confirmou o registro da rubrica.');
        for(const [name,value] of Object.entries(expected)){
          const actual=current.fields?.[name],date=descriptor.columns.find(c=>c.name===name)?.dateTime;
          if(!(typeof value==='number'?Number(actual)===value:scalar(actual)===scalar(value)||date&&scalar(actual).slice(0,10)===scalar(value).slice(0,10)))
            throw new Error('O SharePoint não confirmou todos os dados da rubrica.');
        }
        return current;
      } });
    return String(saved.id);
  }
  function operation(progress) {
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(String(progress?.operationId || "")))
      throw new Error("A operação da folha não foi identificada.");
  }
  function payrollValues(result, sheet, line) {
    return {
      FORNECEDOR: result.supplier.label,
      TIPOPGTO: line.payrollType,
      VALORUNITARIO: line.unitValue,
      QTD: line.quantity,
      DATA: result.date,
      IDFOLHA: Number(sheet.id),
    };
  }
  async function prepareHolerite(draft, week, progress, { manual = false } = {}) {
    const descriptor = await describe("HOLERITE");
    const keyColumn = writableColumn(descriptor, "CHAVE");
    if (!keyColumn.text || keyColumn.indexed !== true || keyColumn.enforceUniqueValues !== true)
      throw new Error("A chave semanal de HOLERITE deve ser exclusiva e indexada.");
    const stateColumn = writableColumn(descriptor, "SITUACAO").name;
    const operationColumn = writableColumn(descriptor, "OPERACAO").name;
    const provisionsColumn = writableColumn(descriptor, "PROVISOES").name;
    const token = manual ? `manual-${draft.date}-${draft.supplier.id}` : week.start + "-" + draft.supplier.id;
    const paidTotal = payrollTotal(draft.lines.filter(line => line.alreadyPaid));
    const pending = draft.lines.filter(line => !line.alreadyPaid);
    const provisionTotal = payrollTotal(pending);
    const lines = draft.lines.map(line => ({
      rubrica: line.rubric, label: line.label, quantity: line.quantity, unitValue: line.unitValue,
      total: payrollTotal([line]), alreadyPaid: line.alreadyPaid === true,
      formaPgto: line.account?.label || null,
      idFolha: line.alreadyPaid ? null : Number(draft.sheet.id),
      comprovantes: line.files.map(file => ({ nome: file.name, bytes: file.size, modificado: file.lastModified })),
      ...(manual ? { pagamentos: line.sourcePayments } : {}),
    }));
    const fields = fieldsFor(descriptor, {
      Title: (draft.supplier.label + " — " + week.start).slice(0, 255),
      CHAVE: token,
      FORNECEDOR: draft.supplier.label,
      IDFORNECEDOR: Number(draft.supplier.id),
      FILIAL: draft.supplier.branch,
      SEMANA_INICIO: week.start,
      SEMANA_FIM: week.end,
      DATA_PAGAMENTO: draft.date,
      ...(pending.length ? { PRODUTO: draft.product.label, ETAPA: draft.stage.label, IDFOLHA: Number(draft.sheet.id) } : {}),
      RUBRICAS: JSON.stringify(lines),
      TOTAL: draft.total,
      TOTAL_JA_PAGO: paidTotal,
      TOTAL_PROVISOES: provisionTotal,
    });
    const { buildSupplierHoleritePdf } = await import("./supplier-holerite-pdf.js");
    const fileName = "Holerite-" + token + ".pdf";
    const logoBytes = await loadHoleriteLogo();
    const pdfLines = manual ? lines.map(line => ({ ...line, label: line.pagamentos?.some(item => item.description)
      ? [line.label, ...line.pagamentos.filter(item => item.description).map(item => item.description)].join(' — ') : line.label })) : lines;
    const pdf = new File([await buildSupplierHoleritePdf({ ...draft, week, lines: pdfLines }, { logoBytes })],
      fileName, { type: "application/pdf" });
    const receipts = draft.lines.filter(line => line.alreadyPaid).flatMap(line => line.files.map((file, index) => ({
      file, name: line.rubric + "-" + (index + 1) + "-" + file.name.slice(-150),
    })));
    const journal = storage ?? globalThis.localStorage;
    const ownerKey = payrollCreationKey(SITE, descriptor.id, "owner:" + token);
    const owner = manual ? token : journal.getItem(ownerKey) || progress.operationId;
    const verify = async row => {
      const current = await repository.getItem(SITE, descriptor.id, String(row?.id || ""), "$expand=fields");
      assertSession();
      if (!/^[1-9]\d*$/.test(String(current?.id || "")) || !Object.entries(fields).every(([name, expected]) => {
        const actual = current.fields?.[name];
        const date = descriptor.columns.find(column => column.name === name)?.dateTime;
        return typeof expected === "number" ? actual != null && Number(actual) === expected
          : date ? scalar(actual).slice(0, 10) === scalar(expected).slice(0, 10)
          : scalar(actual) === scalar(expected);
      })) throw new Error(manual ? "Já existe um holerite com outros pagamentos para este fornecedor nesta data."
        : "Já existe um holerite com outros dados para este fornecedor nesta semana.");
      const state = current.fields[stateColumn];
      if (state !== "FECHADO" && (state !== "EM PROCESSAMENTO" || current.fields[operationColumn] !== owner))
        throw new Error("Esta folha da semana já está em processamento em outra sessão.");
      return current;
    };
    const find = () => findToken(descriptor, keyColumn, token);
    const reserve = async fingerprint => {
      journal.setItem(ownerKey, owner);
      if (journal.getItem(ownerKey) !== owner) throw new Error("Não foi possível guardar a retomada do holerite.");
      const saved = await ensurePayrollCreation({
        key: payrollCreationKey(SITE, descriptor.id, token), storage, assertSession,
        findItem: find,
        createItem: () => repository.createItem(SITE, descriptor.id, {
          ...fields, [operationColumn]: owner, [stateColumn]: "EM PROCESSAMENTO",
        }),
        verifyItem: verify,
        onAttempt: () => { progress.fingerprint = fingerprint; },
      });
      progress.operationId = owner;
      return saved;
    };
    return { descriptor, find, reserve, stateColumn, provisionsColumn, verify, pdf, receipts, journal, ownerKey };
  }

  async function loadPayslipCatalog(options) {
    const [suppliers, sheets] = await Promise.all([source('FORNECEDORES', options), source('IDFOLHA', options)]);
    return { suppliers, sheets };
  }

  async function loadPayslipRows({ signal } = {}) {
    const descriptor = await describe('FOLHAPGTO', { signal });
    const aliases = { Title: ['Title'], IDFOLHA: ['IDFOLHA'], FORNECEDOR: ['FORNECEDOR'],
      TIPOPGTO: ['TIPOPGTO', 'TIPO PGTO', 'TIPO PAGAMENTO'], VALORUNITARIO: ['VALORUNITARIO', 'VALOR UNITARIO'],
      QTD: ['QTD', 'QUANTIDADE'], DATA: ['DATA'], IDLANCAMENTO: ['IDLANCAMENTO', 'ID LANCAMENTO'], IDPROVISAO: ['IDPROVISAO'],
    };
    const columns = Object.entries(aliases).map(([key, names]) =>
      [key, column(descriptor.columns, names, !['IDPROVISAO', 'Title'].includes(key))?.name]);
    return (await all(descriptor, '', { signal })).map(row => ({
      id: String(row.id), ...Object.fromEntries(columns.map(([key, name]) => [key, scalar(row.fields?.[name]).trim()])),
    }));
  }

  async function assertNoManualHolerite(supplierId, date) {
    if (!/^[1-9]\d{0,14}$/.test(String(supplierId))) return;
    const descriptor = await describe('HOLERITE');
    const keyColumn = writableColumn(descriptor, 'CHAVE');
    if (await findToken(descriptor, keyColumn, `manual-${date}-${supplierId}`))
      throw new Error('Já existe um holerite criado manualmente para este fornecedor nesta data.');
  }

  async function saveManualHolerite({ supplier, date, lines: rawLines }) {
    if (!supplier?.label?.trim() || !supplier?.branch?.trim() || !/^[1-9]\d{0,14}$/.test(String(supplier.id))
      || !date || payrollGalleryDay(date) !== date) throw new Error('Confira o fornecedor, a filial e a data do holerite.');
    const lines = weeklyPayslipLines(rawLines).map((line, index) => ({
      ...line, rubric: line.rubrica, alreadyPaid: true, files: [],
      account: { label: line.formaPgto }, sourcePayments: rawLines[index].sourcePayments,
    }));
    const week = supplierPayrollWeek(date);
    const token = `manual-${date}-${supplier.id}`;
    return withPayrollWriteLock(`energetico:holerite:${token}`, async () => {
      assertSession();
      const descriptor = await describe('HOLERITE');
      const mapped = fieldsFor(descriptor, { IDFORNECEDOR: Number(supplier.id) });
      const [supplierColumn] = Object.keys(mapped);
      let rows;
      try { rows = await all(descriptor, `fields/${supplierColumn} eq ${Number(supplier.id)}`); }
      catch (error) { if (error.status !== 400) throw error; rows = await all(descriptor); }
      const field = (row, label) => row.fields?.[column(descriptor.columns, [label], false)?.name];
      const existing = rows.some(row => {
        if (Number(row.fields?.[supplierColumn]) !== Number(supplier.id) || field(row, 'CHAVE') === token) return false;
        const originalDate = payrollGalleryDay(field(row, 'DATA_PAGAMENTO'));
        const fields = { CHAVE: field(row, 'CHAVE'), IDFORNECEDOR: supplier.id, SEMANA_INICIO: field(row, 'SEMANA_INICIO'),
          HOLERITE_REVISAO: field(row, 'HOLERITE_REVISAO') };
        return (weeklyPayslipDisplay(fields, weeklyPayslipName(fields)).DATA_PAGAMENTO ?? originalDate) === date;
      });
      if (existing) throw new Error('Já existe um holerite para este fornecedor nesta data.');
      const holerite = await prepareHolerite({ supplier, date, lines, total: payrollTotal(lines) }, week,
        { operationId: token }, { manual: true });
      const saved = await finishHolerite(holerite, await holerite.reserve(token));
      return { id: saved.id, date };
    });
  }
  async function finishHolerite(holerite, row, provisions = []) {
    const { descriptor, pdf, receipts, stateColumn, provisionsColumn } = holerite;
    const id = String(row.id);
    const attachments = [{ file: pdf, name: pdf.name }, ...receipts];
    const names = async () => new Set((await repository.listAttachments(SITE, descriptor.id, id))
      .map(item => item.name ?? item.fileName));
    const existing = await names();
    for (const { file, name } of attachments) {
      assertSession();
      if (!existing.has(name)) await repository.uploadAttachment(SITE, descriptor.id, id, file, name);
    }
    const confirmed = await names();
    if (!attachments.every(({ name }) => confirmed.has(name)))
      throw new Error("O SharePoint não confirmou todos os anexos do holerite.");
    if (row.fields[stateColumn] !== "FECHADO") {
      const posted = JSON.stringify(provisions.filter(line => !payrollTaxType(line.payrollType))
        .map(({ rubric, id, parentId }) => ({ rubric, id, parentId })));
      let saved = await holerite.verify({ id });
      let failure;
      if (saved.fields[stateColumn] !== "FECHADO") {
        const eTag = saved.eTag || saved["@odata.etag"];
        try {
          await repository.updateItem(SITE, descriptor.id, id, { [stateColumn]: "FECHADO", [provisionsColumn]: posted }, { eTag });
        } catch (cause) { failure = cause; }
        saved = await holerite.verify({ id });
      }
      if (saved.fields[stateColumn] !== "FECHADO" || saved.fields[provisionsColumn] !== posted)
        throw failure || new Error("O SharePoint ainda não confirmou o fechamento do holerite.");
    }
    holerite.journal.removeItem(holerite.ownerKey);
    return { id, fileName: pdf.name };
  }
  async function describeProvisions() {
    const [parent, child, payroll] = await Promise.all([
      describe("DESCRITIVOPROVISAO"), describe("PROVISÃO PGTOS"), describe("FOLHAPGTO"),
    ]);
    if (new Set([parent.id, child.id, payroll.id]).size !== 3)
      throw new Error("O descritivo, a provisão e o vínculo da folha exigem listas distintas.");
    for (const list of [parent, child]) {
      const token = writableColumn(list, "FOLHAOPERACAO");
      if (!token.text || token.indexed !== true || token.enforceUniqueValues !== true)
        throw new Error(`FOLHAOPERACAO deve ser uma chave exclusiva em ${list.name}.`);
    }
    const link = writableColumn(payroll, "IDPROVISAO");
    if (!link.number || link.indexed !== true || link.enforceUniqueValues !== true || writableColumn(payroll, "IDLANCAMENTO").required)
      throw new Error("FOLHAPGTO precisa aceitar o vínculo exclusivo com a provisão.");
    return { parent, child, payroll, link };
  }
  function prepareProvision({ parent, child, payroll, link }, draft, week, line, sheet) {
    const taxMonth = payrollTaxType(line.payrollType) ? "-" + payrollCompetenceMonth(sheet.label) : "";
    const token = `folha-semanal-${week.start}-${draft.supplier.id}-${line.rubric}${taxMonth}`;
    const common = {
      FILIAL: draft.supplier.branch, FORNECEDOR: draft.supplier.label, FORMAPGTO: line.account.label,
      OBS: `FOLHA DE PAGAMENTO — ${line.label.toUpperCase()}`, DATAPREVISTOPGTO: draft.date, STATUS: "PAGAMENTO PREVISTO",
    };
    const parentFields = fieldsFor(parent, {
      Title: `descritivo:${token}`, FOLHAOPERACAO: token, ...common, VALORTOTAL: payrollTotal([line]),
    });
    const childFields = fieldsFor(child, {
      Title: `provisao:${token}`, FOLHAOPERACAO: token, ...common, DATA: draft.date, PRODUTO: draft.product.label,
      QTD: line.quantity, VALORTOTAL: line.unitValue, FRETE: 0, ETAPA: draft.stage.label,
      PGTOAGENDADO: "PENDENTE", TIPOPGTO: line.payrollType, DESCRITIVOPROVISAO: 1, IDFOLHA: Number(sheet.id),
    });
    const paymentFields = fieldsFor(payroll, { Title: payrollProvisionTitle("1"), ...payrollValues(draft, sheet, line), IDPROVISAO: 1 });
    return { parentFields, childFields, paymentFields, token, parent, child, payroll, link, line };
  }
  function matchesProvisionFields(descriptor, fields, current) {
    return Object.entries(fields).every(([name, expected]) => {
      const metadata = descriptor.columns.find(field => field.name === name);
      if (['STATUS', 'PGTOAGENDADO', 'FORMAPGTO', 'OBS'].includes(key(metadata?.displayName || name))) return true;
      const actual = current[name];
      return typeof expected === 'number' ? actual != null && Number(actual) === expected
        : metadata?.dateTime ? scalar(actual).slice(0, 10) === scalar(expected).slice(0, 10) : scalar(actual) === scalar(expected);
    });
  }
  async function saveProvisionRow(descriptor, field, token, fields, { readOnly = false, inspect = false, onAttempt, checkExisting } = {}) {
    const column = writableColumn(descriptor, field);
    const find = async () => {
      if (!column.number) return findToken(descriptor, column, token);
      const rows = await all(descriptor, `fields/${column.name} eq ${Number(token)}`);
      const matching = rows.filter(row => Number(row.fields?.[column.name]) === Number(token));
      if (matching.length > 1) throw new Error("O ID da provisão possui mais de um vínculo na folha.");
      return matching[0];
    };
    const verify = async row => {
      if (!/^[1-9]\d*$/.test(String(row?.id || ""))) throw new Error("O SharePoint não confirmou o registro da provisão.");
      const current = await repository.getItem(SITE, descriptor.id, String(row.id), "$expand=fields");
      assertSession();
      if (String(current?.id) === String(row.id)) checkExisting?.(current);
      if (String(current?.id) !== String(row.id) || !current.fields || !matchesProvisionFields(descriptor, fields, current.fields))
        throw new Error("A provisão existente possui dados diferentes. Confira o registro antes de retomar.");
      return current;
    };
    if (inspect) {
      const existing = await find();
      return existing ? String((await verify(existing)).id) : '';
    }
    const saved = readOnly ? await verify(await find()) : await ensurePayrollCreation({
      key: payrollCreationKey(SITE, descriptor.id, token), storage, assertSession, onAttempt,
      findItem: find, verifyItem: verify, createItem: () => repository.createItem(SITE, descriptor.id, fields),
    });
    return String(saved.id);
  }
  async function saveProvision(pair, { readOnly = false, loading } = {}) {
    const { parent, child, payroll, link, line, token } = pair;
    const parentId = await saveProvisionRow(parent, "FOLHAOPERACAO", token, pair.parentFields, { readOnly });
    loading?.done(`parent:${line.rubric}`);
    const fields = { ...pair.childFields, ...fieldsFor(child, { DESCRITIVOPROVISAO: parentId }) };
    const id = await saveProvisionRow(child, "FOLHAOPERACAO", token, fields, { readOnly });
    loading?.done(`provision:${line.rubric}`);
    const paymentFields = { ...pair.paymentFields, ...fieldsFor(payroll, { Title: payrollProvisionTitle(id) }), [link.name]: Number(id) };
    await saveProvisionRow(payroll, "IDPROVISAO", id, paymentFields, { readOnly });
    loading?.done(`payroll:${line.rubric}`);
    if (!readOnly && line.files.length) {
      const attachments = await repository.listAttachments(SITE, child.id, id);
      for (const file of line.files) {
        assertSession();
        if (!attachments.some(item => (item.name ?? item.fileName) === file.name)) {
          await repository.uploadAttachment(SITE, child.id, id, file);
          const confirmed = await repository.listAttachments(SITE, child.id, id);
          if (!confirmed.some(item => (item.name ?? item.fileName) === file.name))
            throw new Error("O SharePoint não confirmou o comprovante da provisão.");
        }
        loading?.done(`attachment:${line.rubric}:${file.name}`);
      }
    }
    return { ...line, id, parentId };
  }
  let postingPayrollProvisions = false;
  const assemblingStatus = 'EM CADASTRO';
  const payableStatus = 'PAGAMENTO PREVISTO';
  async function publishPayrollProvision(descriptor, itemId, expected, checkExisting) {
    const status = writableColumn(descriptor, 'STATUS').name;
    const read = async () => {
      assertSession();
      const item = await repository.getItem(SITE, descriptor.id, itemId, '$expand=fields', { includeVersion: true });
      assertSession();
      if (String(item?.id) !== itemId || !item.fields) throw new Error(`A provisão #${itemId} não foi confirmada.`);
      checkExisting?.(item);
      if (!matchesProvisionFields(descriptor, expected, item.fields))
        throw new Error(`A provisão #${itemId} mudou antes da publicação. Confira o registro.`);
      return item;
    };
    const published = item => [key(payableStatus), 'PAGAMENTOEFETUADO'].includes(key(item.fields[status]));
    const row = await read();
    if (published(row)) return;
    const eTag = row.eTag || row['@odata.etag'] || row['odata.etag'];
    if (scalar(row.fields[status]) !== assemblingStatus || !/^(?:W\/)?"[^"\r\n]+"$/.test(eTag || '') || eTag === '"*"')
      throw new Error(`O status ou a versão da provisão #${itemId} mudou. Confira o registro.`);
    let failure;
    try { await repository.updateItem(SITE, descriptor.id, itemId, { [status]: payableStatus }, { eTag }); }
    catch (error) { failure = error; }
    if (!published(await read())) throw failure || new Error(`O SharePoint não confirmou a publicação da provisão #${itemId}.`);
  }
  async function postPayrollProvisions(rawDraft, onProgress, { onStart = () => {} } = {}) {
    if (postingPayrollProvisions) throw new Error('As provisões já estão sendo enviadas.');
    const draft = payrollProvisionDraft(rawDraft);
    postingPayrollProvisions = true;
    try {
      assertSession();
      assertPayrollCreationStorage(storage);
      const loading = createPayrollProgress(onProgress, [
        'validated', ...draft.groups.flatMap(({ supplier, lines }) => [
          `parent:${supplier.id}`, ...lines.map(line => `provision:${supplier.id}:${line.id}`), `publish:${supplier.id}`,
        ]),
      ]);
      const [{ parent, child, payroll }, current] = await Promise.all([
        describeProvisions(), loadPayrollProvisionSuppliers(draft.competence),
      ]);
      const prepared = await Promise.all(draft.groups.map(async ({ supplier, lines, total }) => {
        const live = current.find(record => record.id === supplier.id);
        if (!live || live.issue || live.sheet.id !== supplier.sheet.id
          || ['label', 'branch', 'profession'].some(field => live[field] !== supplier[field]))
          throw new Error(`O cadastro ou IDFOLHA de ${supplier.label} mudou. Confira a folha do fornecedor.`);
        const token = `folha-mensal-${draft.competence}-${draft.date}-${supplier.id}`;
        const contents = JSON.stringify([live.sheet.id, ...lines.map(line => [line.id, line.payrollType, line.unitValue])]);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(contents));
        const signature = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        const [year, month] = draft.competence.split('-');
        const note = `FOLHA DE PAGAMENTO ${month}/${year}`;
        const common = {
          FORNECEDOR: live.label, FILIAL: live.branch, DATAPREVISTOPGTO: draft.date, STATUS: assemblingStatus,
        };
        const parentFields = fieldsFor(parent, {
          Title: `descritivo:${token}:${signature}`, FOLHAOPERACAO: token, ...common, OBS: note, VALORTOTAL: total,
        });
        const provisions = lines.map(line => {
          fieldsFor(payroll, { TIPOPGTO: line.payrollType });
          const tax = payrollTaxType(line.payrollType);
          // The monthly tax automation uses the same unique key in the child list.
          const childToken = tax ? `ENCARGOS:${draft.competence}:${line.payrollType}:${supplier.id}` : `${token}-${line.id}`;
          const fields = fieldsFor(child, {
            Title: `FOLHA-PROVISAO:${draft.competence}:${supplier.id}:${line.id}`,
            FOLHAOPERACAO: childToken, ...common, OBS: `${note} - ${line.payrollType}`, DATA: draft.date,
            PRODUTO: live.profession, QTD: 1, VALORTOTAL: line.unitValue, FRETE: 0, PGTOAGENDADO: 'PENDENTE',
            TIPOPGTO: line.payrollType, IDFOLHA: Number(live.sheet.id), DESCRITIVOPROVISAO: 1,
          });
          return { line, token: childToken, fields, tax };
        });
        return { supplier, token, parentFields, provisions };
      }));
      assertSession();
      let started = false;
      const onAttempt = () => {
        if (!started) { onStart(); started = true; }
      };
      const titleField = writableColumn(parent, 'Title').name;
      for (const group of prepared) {
        const taxes = group.provisions.filter(provision => provision.tax);
        if (taxes.length) await checkPayrollProvisionTaxes(child, payroll, group, taxes);
        group.checkExisting = item => {
          const existing = String(item.fields?.[titleField] || '');
          if (existing !== group.parentFields[titleField]
            && existing.startsWith(`descritivo:${group.token}:`)
            && /:[a-f0-9]{64}$/.test(existing)) {
            const error = new Error(`${group.supplier.label} já tem o descritivo #${item.id} com dados diferentes para esta competência e vencimento.`);
            error.conflictingSupplierId = group.supplier.id;
            throw error;
          }
        };
        const parentId = await saveProvisionRow(parent, 'FOLHAOPERACAO', group.token, group.parentFields,
          { inspect: true, checkExisting: group.checkExisting });
        if (parentId) {
          for (const { token, fields } of group.provisions) {
            await saveProvisionRow(child, 'FOLHAOPERACAO', token, {
              ...fields, ...fieldsFor(child, { DESCRITIVOPROVISAO: parentId }),
            }, { inspect: true });
          }
        }
      }
      loading.done('validated');
      const saved = [];
      for (const group of prepared) {
        const parentId = await saveProvisionRow(parent, 'FOLHAOPERACAO', group.token, group.parentFields,
          { onAttempt, checkExisting: group.checkExisting });
        loading.done(`parent:${group.supplier.id}`);
        const provisions = [];
        for (const { line, token, fields } of group.provisions) {
          const linkedFields = {
            ...fields, ...fieldsFor(child, { DESCRITIVOPROVISAO: parentId }),
          };
          const id = await saveProvisionRow(child, 'FOLHAOPERACAO', token, linkedFields, { onAttempt });
          loading.done(`provision:${group.supplier.id}:${line.id}`);
          provisions.push({ line, id, linkedFields });
        }
        // Stop before exposing any payable line if one of the provisions is missing.
        if (!started) onAttempt();
        for (const { id, linkedFields } of provisions) await publishPayrollProvision(child, id, linkedFields);
        await publishPayrollProvision(parent, parentId, group.parentFields, group.checkExisting);
        loading.done(`publish:${group.supplier.id}`);
        saved.push({ supplier: group.supplier, parentId, provisions: provisions.map(({ line, id }) => ({ ...line, id })) });
      }
      return saved;
    } finally {
      postingPayrollProvisions = false;
    }
  }
  async function checkPayrollProvisionTaxes(child, payroll, group, taxes) {
    const { supplier } = group, sheetId = supplier.sheet.id;
    const rowsForSheet = async descriptor => {
      const field = column(descriptor.columns, ['IDFOLHA']);
      const filter = `fields/${field.name} eq ${field.number ? Number(sheetId) : `'${sheetId}'`}`;
      let rows;
      try { rows = await all(descriptor, filter); }
      catch (error) {
        if (error?.status !== 400) throw error;
        rows = await all(descriptor);
      }
      return rows.filter(row => scalar(row.fields?.[field.name]).trim() === sheetId);
    };
    const [provisions, payments] = await Promise.all([rowsForSheet(child), rowsForSheet(payroll)]);
    const value = (descriptor, row, field) => scalar(row.fields?.[column(descriptor.columns, [field], false)?.name]);
    for (const { line, token, fields } of taxes) {
      const type = key(line.payrollType);
      const own = provisions.find(row => value(child, row, 'FOLHAOPERACAO') === token
        && value(child, row, 'Title') === String(fields[writableColumn(child, 'Title').name]));
      const existingProvision = provisions.find(row => row !== own &&
        (key(value(child, row, 'TIPOPGTO')) === type || key(value(child, row, 'PRODUTO')) === type
          || key(value(child, row, 'OBS')).includes(type)));
      const existingPayment = payments.find(row => key(value(payroll, row, 'TIPOPGTO')) === type
        && (!own || Number(value(payroll, row, 'IDPROVISAO')) !== Number(own.id)));
      if (existingProvision || existingPayment) {
        const existing = existingProvision ? `provisão #${existingProvision.id}` : `pagamento #${existingPayment.id}`;
        throw new Error(`${supplier.label} já tem ${existing} para ${line.payrollType} no IDFOLHA #${sheetId}.`);
      }
    }
  }
  async function post(rawDraft, progress, onProgress, { weekly = false } = {}) {
    const draft = validatePayrollDraft(rawDraft);
    if (!weekly && draft.lines.some(line => line.alreadyPaid))
      throw new Error("Rubricas já pagas devem ser registradas pelo fechamento semanal.");
    if (!weekly) return postDraft(draft, progress, onProgress);
    const week = supplierPayrollWeek(draft.date);
    return withPayrollWriteLock(`energetico:holerite:manual-${draft.date}-${draft.supplier.id}`, () =>
      withPayrollWriteLock(`energetico:holerite:${week.start}:${draft.supplier.id}`, () => postDraft(draft, progress, onProgress, week)));
  }
  async function postDraft(draft, progress, onProgress, week) {
    if (posting) throw new Error("A folha já está sendo postada.");
    operation(progress);
    posting = true;
    try {
      const pending = draft.lines.filter(line => line.alreadyPaid !== true);
      const holeriteLines = week ? draft.lines.filter(line => !payrollTaxType(line.payrollType)) : [];
      const hasNormal = pending.some(line => !payrollTaxType(line.payrollType));
      const hasTax = pending.some(line => payrollTaxType(line.payrollType));
      const loading = createPayrollProgress(onProgress, ['supplier', 'validated',
        ...(pending.length ? ['products', 'accounts', 'stages', 'payrollSchema', ...(!week ? ['launchSchema', 'linked'] : [])] : []),
        ...(hasNormal ? ['sheets'] : []), ...(hasTax ? ['taxSheets'] : []), ...(holeriteLines.length ? ['holerite'] : []),
        ...pending.flatMap(line => [...(week ? [`parent:${line.rubric}`, `provision:${line.rubric}`] : [`launch:${line.rubric}`, `verified:${line.rubric}`]),
          `payroll:${line.rubric}`,
          ...line.files.map(file => `attachment:${line.rubric}:${file.name}`)])]);
      assertSession();assertPayrollCreationStorage(storage);
      const fingerprint = JSON.stringify({
        ...draft,
        lines: draft.lines.map((l) => ({
          ...l,
          files: l.files.map((f) => ({
            name: f.name,
            size: f.size,
            lastModified: f.lastModified,
          })),
        })),
      });
      if (progress.fingerprint && progress.fingerprint !== fingerprint)
        throw new Error(
          "A folha não pode ser alterada depois de iniciar a postagem.",
        );
      const holerite = holeriteLines.length
        ? await prepareHolerite({ ...draft, lines: holeriteLines, total: payrollTotal(holeriteLines) }, week, progress)
        : null;
      const existing = await holerite?.find();
      if (holerite && !existing) await assertNoManualHolerite(draft.supplier.id, draft.date);
      async function recoverClosedHolerite(row) {
        const provisions = JSON.parse(row.fields[holerite.provisionsColumn] || "[]");
        const lines = await Promise.all(draft.lines.map(async line => {
          if (line.alreadyPaid) return line;
          if (payrollTaxType(line.payrollType)) {
            const lists = await describeProvisions();
            try { return await saveProvision(prepareProvision(lists, draft, week, line, draft.taxSheet), { readOnly: true }); }
            catch (cause) { throw new Error("O holerite já está fechado. Confira os registros e poste os tributos em um envio próprio.", { cause }); }
          }
          const provision = provisions.find(provision => provision.rubric === line.rubric);
          if (![provision?.id, provision?.parentId].every(id => /^[1-9]\d*$/.test(String(id || ""))))
            throw new Error("O holerite fechado não contém a provisão e o descritivo da rubrica.");
          return { ...line, id: provision.id, parentId: provision.parentId };
        }));
        const saved = await finishHolerite(holerite, row);
        loading.done('holerite');
        return { ...draft, lines, holerite: saved };
      }
      if (existing) {
        const saved = await holerite.verify(existing);
        if (saved.fields[holerite.stateColumn] === "FECHADO") return await recoverClosedHolerite(saved);
        progress.fingerprint = fingerprint;
      }
      const suppliers = await loadSuppliers({ onProgress: loading.child('supplier') });
      const supplier = suppliers.find((s) => s.id === draft.supplier.id);
      if (
        !supplier ||
        key(supplier.label) !== key(draft.supplier.label) ||
        key(supplier.branch) !== key(draft.supplier.branch)
      )
        throw new Error(
          "O fornecedor ou sua filial foi alterado; revise o cadastro.",
        );
      if (!week && hasTax && !progress.fingerprint) assertPayrollTaxStorage(storage);
      const [products, accounts, stages, sheets, taxSheets] = await Promise.all([
        pending.length ? loadProducts(supplier, { onProgress: loading.child('products') }) : [],
        pending.length ? loadAccounts({ onProgress: loading.child('accounts') }) : [],
        pending.length ? loadStages(supplier, { onProgress: loading.child('stages') }) : [],
        // Once posting starts, keep its validated sheet across month rollover.
        !hasNormal ? [] : progress.fingerprint
          ? registeredSheets(supplier, { onProgress: loading.child('sheets') })
          : loadSheets(supplier, { onProgress: loading.child('sheets') }),
        hasTax ? loadSheets(supplier, {competence:draft.taxCompetence, onProgress: loading.child('taxSheets')}) : [],
      ]);
      const product = products.find((p) => p.id === draft.product?.id),
        stage = stages.find((s) => s.id === draft.stage?.id);
      if (pending.length && (!product || key(product.label) !== key(draft.product.label)))
        throw new Error("O produto selecionado não está ativo.");
      if (pending.length && (!stage || key(stage.label) !== key(draft.stage.label)))
        throw new Error("A etapa não pertence à filial do fornecedor.");
      const normalSheet = hasNormal ? sheets.find((s) => s.id === draft.sheet.id) : null;
      if (hasNormal && (!normalSheet || key(normalSheet.label) !== key(draft.sheet.label)))
        throw new Error("Selecione um IDFOLHA válido desse fornecedor.");
      if (normalSheet && sheets.filter(s => monthKey(s.label) === monthKey(normalSheet.label)).length !== 1)
        throw new Error("O IDFOLHA do fornecedor está ambíguo para o mês selecionado.");
      const taxSheet = hasTax ? taxSheets.find(s => s.id === draft.taxSheet.id) : null;
      if (hasTax && (taxSheets.length !== 1 || !taxSheet || payrollCompetenceMonth(taxSheet.label) !== payrollCompetenceMonth(draft.taxCompetence)))
        throw new Error('Selecione um IDFOLHA único desse fornecedor para a competência de INSS/FGTS.');
      const sheet = normalSheet || taxSheet;
      for (const line of draft.lines) {
        const names = new Set();
        for (const file of line.files) {
          if (names.has(file.name))
            throw new Error("Há comprovantes com nome repetido na rubrica.");
          names.add(file.name);
          const validation = validateAttachment(file);
          if (!validation.valid) throw new Error(validation.message);
        }
      }
      if (week) {
        const lists = pending.length ? await describeProvisions() : null;
        loading.done("payrollSchema");
        const context = { ...draft, supplier, product, stage, sheet, taxSheet };
        const pairs = pending.map(line => {
          const account = accounts.find(account => account.id === line.account.id);
          if (!account || key(account.label) !== key(line.account.label))
            throw new Error("A conta selecionada não está cadastrada.");
          return prepareProvision(lists, context, week, { ...line, account }, payrollTaxType(line.payrollType) ? taxSheet : sheet);
        });
        const reservation = await holerite?.reserve(fingerprint);
        loading.done("validated");
        progress.fingerprint = fingerprint;
        if (reservation?.fields[holerite.stateColumn] === "FECHADO") return await recoverClosedHolerite(reservation);
        const posted = [];
        for (const pair of pairs) {
          const selectedSheet = payrollTaxType(pair.line.payrollType) ? taxSheet : sheet;
          const current = (await registeredSheets(supplier)).filter(option => monthKey(option.label) === monthKey(selectedSheet.label));
          if (current.length !== 1 || current[0].id !== selectedSheet.id)
            throw new Error("O IDFOLHA do fornecedor foi alterado ou está ambíguo. Confira antes de retomar.");
          posted.push(await saveProvision(pair, { loading }));
        }
        const result = { ...context, lines: draft.lines.map(line => posted.find(provision => provision.rubric === line.rubric) || line) };
        if (holerite) {
          result.holerite = await finishHolerite(holerite, reservation, posted);
          loading.done("holerite");
        }
        return result;
      }
      const payrollDescriptor = pending.length ? await describe("FOLHAPGTO", { onProgress: loading.child('payrollSchema') }) : null;
      const descriptor = pending.length ? await describe("LANCAMENTOS", { onProgress: loading.child('launchSchema') }) : null;
      if (pending.length) {
        writableColumn(payrollDescriptor, "Title");
        writableColumn(payrollDescriptor, "IDLANCAMENTO");
        for (const line of pending)
          fieldsFor(payrollDescriptor, payrollValues({ ...draft, supplier }, payrollTaxType(line.payrollType) ? taxSheet : sheet, line));
        if (!payrollLaunchReferenceColumn(descriptor.columns))
          throw new Error('IDFOLHA de LANCAMENTOS não está disponível; nenhum pagamento foi criado.');
        column(descriptor.columns, ["__PowerAppsId__"]);
      }
      const values = pending.map((line) => {
        const account = accounts.find((a) => a.id === line.account.id);
        if (!account || key(account.label) !== key(line.account.label))
          throw new Error("A conta selecionada não está cadastrada.");
        return fieldsFor(
          descriptor,
          {
            FILIAL: supplier.branch,
            "TIPO TRANSAÇÃO": "CUSTO",
            DATA: draft.date,
            "DATA PGTO EFETUADO": draft.date,
            "DATA PGTO PREVISTO": draft.date,
            FORNECEDOR: supplier.label,
            PRODUTO: product.label,
            ETAPA: stage.label,
            QUANTIDADE: line.quantity,
            "VALOR UNITÁRIO": line.unitValue,
            CONTA: account.label,
            UN: product.unit,
            "TIPO DESPESA": product.expenseType,
            GERADESEMBOLSO: "SIM",
            APROVACAO: "PENDENTE DE APROVAÇÃO",
            FRETE: 0,
            IDFOLHA: Number((payrollTaxType(line.payrollType) ? taxSheet : sheet).id),
            OBS: `FOLHA DE PAGAMENTO — ${line.label.toUpperCase()}`,
          },
          ["UN", "TIPO DESPESA", "GERADESEMBOLSO", "APROVACAO", "FRETE", "OBS"],
        );
      });
      loading.done('validated');
      progress.fingerprint = fingerprint;
      progress.lines ??= {};
      const lines = [];
      for (const [index, line] of pending.entries()) {
        const selectedSheet = payrollTaxType(line.payrollType) ? taxSheet : sheet;
        const currentSheets = await registeredSheets(supplier);
        const exact = currentSheets.filter(s=>monthKey(s.label) === monthKey(selectedSheet.label));
        if (exact.length !== 1 || exact[0].id !== selectedSheet.id) throw new Error('O IDFOLHA do fornecedor foi alterado ou está ambíguo; confira antes de retomar.');
        const saved = (progress.lines[line.rubric] ??= {});
        const id = await ensure(
          descriptor,
          values[index],
          "__PowerAppsId__",
          `APP-folha-${progress.operationId}-${line.rubric}`,
          saved,
          async id => {
            compatiblePayrollLaunchLink({ columns:payrollDescriptor.columns, rows:await originRows(payrollDescriptor,id),
              fields:fieldsFor(payrollDescriptor,{...payrollValues({...draft,supplier},selectedSheet,line),IDLANCAMENTO:Number(id)}) });
          },
        );
        saved.id = id;
        loading.done(`launch:${line.rubric}`);
        const postedLine = { ...line, id };
        // A receipt failure must never leave a launch without its payroll link.
        await linkPayroll({ ...draft, supplier, product, stage, sheet, ...(hasTax ? {taxSheet} : {}), lines:[postedLine] }, sheet.id, progress);
        loading.done(`payroll:${line.rubric}`);
        if (line.files.length) {
          const existing = await repository.listAttachments(
            SITE,
            descriptor.id,
            id,
          );
          for (const file of line.files) {
            assertSession();
            if (!existing.some((a) => (a.name ?? a.fileName) === file.name)) {
              await repository.uploadAttachment(SITE, descriptor.id, id, file);
              assertSession();
              const verified = await repository.listAttachments(
                SITE,
                descriptor.id,
                id,
              );
              if (!verified.some((a) => (a.name ?? a.fileName) === file.name))
                throw new Error("O SharePoint não confirmou o comprovante.");
            }
            loading.done(`attachment:${line.rubric}:${file.name}`);
          }
        }
        lines.push(postedLine);
      }
      for (let index = 0; index < lines.length; index++) {
        await confirmPayrollLaunchReference({ columns:descriptor.columns, item:lines[index], assertSession,
          fields:{...values[index],[column(descriptor.columns,['__PowerAppsId__']).name]:`APP-folha-${progress.operationId}-${lines[index].rubric}`},
          readItem:id=>repository.getItem(SITE,descriptor.id,id,'$expand=fields'),
          updateItem:async()=>{throw new Error('A referência IDFOLHA mudou durante o envio; confira antes de concluir.');} });
        loading.done(`verified:${lines[index].rubric}`);
      }
      const result = { ...draft, supplier, product, stage, sheet, ...(hasTax ? {taxSheet} : {}), lines };
      if (pending.length) {
        const linked = await linkPayroll(result, sheet.id, progress);
        result.sheet = linked.sheet;
        loading.done('linked');
      }
      return result;
    } finally {
      posting = false;
    }
  }
  async function linkPayroll(result, sheetId, progress) {
    if (linking) throw new Error("O vínculo da folha está em andamento.");
    operation(progress);
    linking = true;
    try {
      if (
        !result?.lines?.length ||
        result.lines.some((l) => progress.lines?.[l.rubric]?.id !== l.id)
      )
        throw new Error("Os lançamentos da folha não foram confirmados.");
      if (String(sheetId) !== result.sheet?.id)
        throw new Error("O IDFOLHA deve ser o selecionado antes da postagem.");
      const sheets = await registeredSheets(result.supplier);
      const sheet = sheets.find(
        (s) =>
          s.id === String(sheetId) && key(s.label) === key(result.sheet.label),
      );
      if (!sheet) throw new Error("Escolha uma folha válida desse fornecedor.");
      if (sheets.filter(s=>monthKey(s.label) === monthKey(sheet.label)).length !== 1) throw new Error('O IDFOLHA do fornecedor está ambíguo.');
      const taxLines = result.lines.filter(line => payrollTaxType(line.payrollType));
      const taxSheets = sheets.filter(s => payrollCompetenceMonth(s.label) === payrollCompetenceMonth(result.taxCompetence));
      const taxSheet = taxSheets.find(s => s.id === result.taxSheet?.id);
      if (taxLines.length && (taxSheets.length !== 1 || !taxSheet)) throw new Error('O IDFOLHA da competência de INSS/FGTS foi alterado; revise a seleção.');
      const descriptor = await describe("FOLHAPGTO");
      const payloads = result.lines.map((line) =>
        fieldsFor(descriptor, {
          ...payrollValues(result, payrollTaxType(line.payrollType) ? taxSheet : sheet, line),
          IDLANCAMENTO: Number(line.id),
        }),
      );
      if (progress.sheetId && progress.sheetId !== sheet.id)
        throw new Error("O vínculo já começou em outra folha.");
      progress.sheetId = sheet.id;
      for (let i = 0; i < result.lines.length; i++) {
        const line = result.lines[i];
        const launches = await describe('LANCAMENTOS'), reference = payrollLaunchReferenceColumn(launches.columns);
        const source = await repository.getItem(SITE, launches.id, line.id, '$expand=fields'); assertSession();
        const supplierColumn = column(launches.columns, ['FORNECEDOR']);
        const selectedSheet = payrollTaxType(line.payrollType) ? taxSheet : sheet;
        if (!reference || String(source?.id) !== line.id || key(source.fields?.[supplierColumn.name]) !== key(result.supplier.label)
          || Number(source.fields?.[reference.name]) !== Number(selectedSheet.id)) throw new Error('O fornecedor ou IDFOLHA do lançamento foi alterado; confira o vínculo.');
        if (payrollTaxType(line.payrollType)) {
          const fields={...payloads[i],...fieldsFor(descriptor,{Title:`APP-folha-encargo-lancamento-${line.id}-${key(line.payrollType)}`})};
          const saved=await ensurePayrollTaxLink({descriptor,fields,siteKey:SITE,storage,assertSession,matchFinancials:true,
            allRows:()=>originRows(descriptor,line.id),readItem:async id=>{
              const item=await repository.getItem(SITE,descriptor.id,id,'$expand=fields');
              if(String(item?.id)!==id)throw new Error('O vínculo do encargo não foi confirmado.');return item;
            },createItem:fields=>repository.createItem(SITE,descriptor.id,fields),
            assertContext:async()=>{
              const exact=(await registeredSheets(result.supplier)).filter(s=>payrollCompetenceMonth(s.label)===payrollCompetenceMonth(result.taxCompetence));
              if(exact.length!==1||exact[0].id!==result.taxSheet.id)throw new Error('O IDFOLHA da competência de INSS/FGTS foi alterado.');
              const launches=await describe('LANCAMENTOS'),source=await repository.getItem(SITE,launches.id,line.id,'$expand=fields');
              const supplierColumn=column(launches.columns,['FORNECEDOR']);
              const reference=payrollLaunchReferenceColumn(launches.columns);
              if(!reference||String(source?.id)!==line.id||key(source.fields?.[supplierColumn.name])!==key(result.supplier.label)
                ||Number(source.fields?.[reference.name])!==Number(taxSheet.id))throw new Error('O fornecedor ou IDFOLHA do lançamento do encargo foi alterado.');
            }});
          progress.lines[line.rubric].payrollId=String(saved.id);continue;
        }
        progress.lines[line.rubric].payrollId = await ensure(
          descriptor,
          payloads[i],
          "Title",
          `APP-folha-${progress.operationId}-${line.id}`,
          progress.lines[line.rubric],
        );
      }
      return { sheet, lines: result.lines };
    } finally {
      linking = false;
    }
  }
  return Object.freeze({
    prepare,
    loadSuppliers,
    loadPayrollProvisionSuppliers,
    postPayrollProvisions,
    loadProducts,
    loadAccounts,
    loadStages,
    loadSheets,
    loadPayslipCatalog,
    loadPayslipRows,
    saveManualHolerite,
    assertNoManualHolerite,
    post,
    linkPayroll,
  });
}

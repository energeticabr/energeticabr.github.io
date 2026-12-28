import { SHAREPOINT_SITES } from "../../../../portal/config.js";
import { createProvisionDescriptionEditor } from "../../../../portal/forms/provision-description-edit.js";
import { createProvisionPaymentEditor } from "../../../../portal/forms/provision-payment-edit.js";
import { createSharePointAttachmentTransport, validateAttachment } from "../../../../portal/data/attachments.js";
import { createGraphClient } from "../../../../portal/data/graph-client.js";
import { createSharePointRepository } from "../../../../portal/data/sharepoint-repository.js";
import { provisionDateKey, provisionDayOffset, provisionDueState, provisionTotal } from "./pending-provision-dates.js";
import { createOrdersLinkedReportData } from './orders-linked-report-data.js';
import { createPayrollSourceReader } from './payroll-editor-policy.js';
import { filterPayrollRows, payrollFilterOptions, validatePayrollFilters, payrollGalleryDay, weeklyPayslipFriday,
  thirteenthPayslipPeriod, thirteenthPeriodLabel, PAYSLIP_ACCOUNTING_MONTH_FIELD, THIRTEENTH_SETTLEMENT_PERIOD } from './payroll-gallery-filters.js';
import { createRegistrationGalleryFilterData } from './registration-gallery-filter-data.js';
import { loadProvisionDescriptionGroup, provisionDescriptionLinkColumn, publishedProvisionRows } from './provision-description-detail-data.js';
import { PROVISION_FISCAL_DRAFT_STATUS } from '../../../../portal/forms/provision-parent-due.js';
import { createAcquisitionProgress, notifyAcquisitionProgress } from './acquisition-progress.js';
import { createWeeklyPayslipRecord, loadWeeklyPayslipLogo, weeklyPayslipDisplay, weeklyPayslipName } from './weekly-payslip-record.js';

const SITE_KEY = "personal";
const LIST_ALIASES = Object.freeze(["NOTASPENDENTES"]);
const LAUNCH_LIST_ALIASES = Object.freeze(["LANCAMENTOS"]);
const PENDING_PROVISION_LIST_ALIASES = Object.freeze([
  "PROVISÃO PGTOS", "PROVISAO PGTOS", "PROVISAO PAGAMENTOS",
]);
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const LAUNCH_GROUP_PAGE_SIZE = 100;
const LAUNCH_GROUP_MAX_PAGES = 100;
const LAUNCH_GROUP_PREFER = "HonorNonIndexedQueriesWarningMayFailRandomly";
// Internal names confirmed for LANCAMENTOS; the report renders their display labels.
const LAUNCH_GROUP_FIELDS = Object.freeze([
  ["DATA", "field_2"], ["DATA PGTO PREVISTO", "field_3"], ["DATA PGTO EFETUADO", "field_4"],
  ["FORNECEDOR", "field_5"], ["PRODUTO", "field_7"],
  ["QUANTIDADE", "field_8"], ["VALOR UNITÁRIO", "field_9"], ["FRETE", "field_10"],
  ["CONTA", "field_14"], ["CONCLUÍDO", "field_19"],
]);
const LAUNCH_GROUP_SELECT = ["AGRUPAR", "UN", ...LAUNCH_GROUP_FIELDS.map(([, internal]) => internal)].join(",");
const KNOWN_FIELDS = Object.freeze([
  ["FILIAL", ["FILIAL"]],
  ["FORNECEDOR", ["FORNECEDOR"]],
  ["STATUS", ["STATUS"]],
  ["VALORTOTAL", ["VALORTOTAL", "VALOR TOTAL"]],
  ["ID", ["ID"]],
  ["FORMAPGTO", ["FORMAPGTO", "FORMA PGTO", "FORMA DE PAGAMENTO"]],
  ["NOTA FISCAL", ["NOTA FISCAL"]],
  ["OBS", ["OBS"]],
  ["OBS FISCAL", ["OBS FISCAL"]],
  ["DATAPGTOEFETUADO", ["DATAPGTOEFETUADO", "DATA PGTO EFETUADO"]],
  ["Criado", ["CRIADO", "CREATED"]],
  ["Modificado", ["MODIFICADO", "MODIFIED"]],
  ["Criado por", ["CRIADO POR", "AUTHOR", "CREATED BY"]],
  ["Modificado por", ["MODIFICADO POR", "EDITOR", "MODIFIED BY"]],
  ["Tem anexos", ["TEM ANEXOS", "ATTACHMENTS"]],
]);

export class OrdersGalleryDataError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "OrdersGalleryDataError";
    this.code = code;
  }
}

function fieldKey(value) {
  return String(value || "").replace(/_x([0-9a-f]{4})_/gi, (_match, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase("pt-BR").replace(/[^A-Z0-9]/g, "");
}

function scalar(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(scalar).filter(Boolean).join(", ");
  if (typeof value === "object") {
    for (const key of ["LookupValue", "Value", "value", "DisplayName", "displayName", "Title", "title", "Email", "email"]) {
      if (value[key] != null) return scalar(value[key]);
    }
    return "";
  }
  return value;
}

const TASK_COMPLETION_FIELDS = new Set(["DATACONCLUSAO", "FIELD8"]);

function hasTaskCompletionValue(value) {
  return String(scalar(value)).trim() !== "";
}

export function isTaskCompleted(fields) {
  return Object.entries(fields || {}).some(([name, value]) =>
    TASK_COMPLETION_FIELDS.has(fieldKey(name)) && hasTaskCompletionValue(value));
}

function identityDisplayName(identity) {
  const user = identity?.user ?? identity?.User ?? identity;
  if (!user || typeof user !== "object") return "";
  for (const key of ["displayName", "DisplayName", "title", "Title", "email", "EMail", "Email"]) {
    if (user[key] != null && String(user[key]).trim()) return String(user[key]).trim();
  }
  return "";
}

function isUsefulPersonName(value) {
  const name = String(scalar(value) ?? "").trim();
  return Boolean(name)
    && !/^\d+$/.test(name)
    && !/^(?:sharepoint(?: app)?|system account|app|microsoft flow|power automate)$/i.test(name);
}

function fieldValue(fields, aliases) {
  const accepted = new Set(aliases.map(fieldKey));
  const entry = Object.entries(fields || {}).find(([name, value]) => accepted.has(fieldKey(name)) && value != null);
  return entry ? entry[1] : undefined;
}

function truthy(value) {
  if (value === true || value === 1) return true;
  return /^(true|yes|sim|1)$/i.test(String(scalar(value)).trim());
}

function normalizedFields(item) {
  const source = item?.fields && typeof item.fields === "object" ? item.fields : {};
  const fields = { ...source };
  for (const [target, aliases] of KNOWN_FIELDS) {
    let value = fieldValue(source, aliases);
    if (target === "Criado por" || target === "Modificado por") {
      const identity = target === "Criado por" ? item?.createdBy : item?.lastModifiedBy;
      const graphName = identityDisplayName(identity);
      if (isUsefulPersonName(graphName)) value = graphName;
      else if (value != null && !isUsefulPersonName(value)) value = "Usuário não identificado";
      else if (value == null && identity) value = "Usuário não identificado";
    }
    if (value == null && target === "Criado") value = item?.createdDateTime;
    if (value == null && target === "Modificado") value = item?.lastModifiedDateTime;
    if (value != null) fields[target] = target === "Criado por" || target === "Modificado por" ? scalar(value) : value;
  }
  return fields;
}

export { normalizeItem as normalizeGalleryItem };

function normalizeItem(item) {
  const fields = normalizedFields(item);
  const id = String(fieldValue(fields, ["ID"]) ?? item?.id ?? "").trim();
  if (!/^\d{1,15}$/.test(id)) return null;
  const attachmentValue = fieldValue(fields, ["Tem anexos", "ATTACHMENTS"]);
  const embeddedAttachments = fieldValue(fields, ["Anexos"]);
  const embeddedCount = Array.isArray(embeddedAttachments) ? embeddedAttachments.length : 0;
  const attachmentPresenceKnown = attachmentValue != null
    || typeof item?.hasAttachments === "boolean"
    || Array.isArray(embeddedAttachments);
  const hasAttachments = embeddedCount > 0 || truthy(attachmentValue) || item?.hasAttachments === true
    ? true
    : attachmentPresenceKnown ? false : null;
  const eTag = String(item?.eTag || item?.["@odata.etag"] || item?.["odata.etag"] || "").trim();
  return Object.freeze({
    id,
    fields: Object.freeze(fields),
    hasAttachments,
    ...(eTag ? { eTag } : {}),
  });
}

function attachmentMimeType(name, supplied) {
  const mime = String(supplied || "").split(";", 1)[0].toLowerCase();
  if (mime && mime !== "application/octet-stream") return mime;
  const extension = String(name || "").toLowerCase().split(".").at(-1);
  return ({
    pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
    webp: "image/webp", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff", txt: "text/plain", csv: "text/csv",
  })[extension] || "application/octet-stream";
}

function attachmentDescriptor(value) {
  const fileName = String(value?.name || value?.FileName || "").trim();
  if (!fileName) return null;
  return Object.freeze({
    fileName,
    mimeType: attachmentMimeType(fileName, value?.type || value?.ContentType),
    size: Math.max(0, Number(value?.size ?? value?.Length ?? 0) || 0),
    uploadedAt: String(value?.uploadedAt || value?.TimeLastModified || ""),
  });
}

function itemId(value) {
  const id = String(value ?? "").trim();
  if (!/^\d{1,15}$/.test(id)) throw new RangeError("O ID do pedido não é válido.");
  return id;
}

function sharePointDateValue(value) {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new RangeError("Informe a data de vencimento no formato DD/MM/AAAA.");
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  if (month < 1 || month > 12 || day < 1 || date.getFullYear() !== year
    || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new RangeError("A data de vencimento informada não existe.");
  }
  return date.toISOString();
}

function asBlob(value, mimeType) {
  const body = value instanceof Blob ? value : new Blob([value], { type: mimeType });
  return String(body.type || "").toLowerCase() === mimeType.toLowerCase()
    ? body
    : new Blob([body], { type: mimeType });
}

export function createOrdersGalleryData(options = {}) {
  const siteConfig = options.siteConfig || SHAREPOINT_SITES;
  let repository = options.repository;
  if (!repository) {
    if (typeof options.tokenProvider !== "function") throw new TypeError("A consulta SharePoint requer a sessão Microsoft ativa.");
    const graph = createGraphClient(options.tokenProvider, { fetch: options.fetchImpl || globalThis.fetch });
    const attachments = createSharePointAttachmentTransport({
      tokenProvider: options.tokenProvider,
      allowedSites: Object.values(siteConfig),
      fetch: options.fetchImpl || globalThis.fetch,
    });
    repository = createSharePointRepository(graph, siteConfig, { attachmentTransport: attachments });
  }
  const sharedOptions = { ...options, siteConfig, repository };
  const data = createSharePointListData({
    ...sharedOptions,
    siteKey: options.siteKey || SITE_KEY,
    listAliases: options.listAliases || LIST_ALIASES,
    listName: options.listName || "NOTASPENDENTES",
    retrySnapshotReads: fieldKey(options.listName || 'NOTASPENDENTES') === 'NOTASPENDENTES',
  });
  const launchGroups = createLaunchClusterData(sharedOptions);
  const linkedReport = createOrdersLinkedReportData(sharedOptions);
  return Object.freeze({ ...data, loadLaunchGroup: launchGroups.loadGroup, loadLinkedReport: linkedReport.loadLinkedReport,
    invalidateRelatedReports: () => { launchGroups.invalidate(); linkedReport.invalidate(); } });
}

export function createLaunchClusterData({
  tokenProvider,
  repository: suppliedRepository,
  siteConfig = SHAREPOINT_SITES,
  fetchImpl = globalThis.fetch,
  siteKey = SITE_KEY,
  listAliases = LAUNCH_LIST_ALIASES,
} = {}) {
  let repository = suppliedRepository;
  if (!repository) {
    if (typeof tokenProvider !== "function") throw new TypeError("A consulta SharePoint requer a sessão Microsoft ativa.");
    const graph = createGraphClient(tokenProvider, { fetch: fetchImpl });
    repository = createSharePointRepository(graph, siteConfig);
  }
  if (typeof repository.resolveList !== "function" || typeof repository.getItemsPage !== "function") {
    throw new TypeError("A consulta de lançamentos agrupados requer um repositório SharePoint somente leitura.");
  }

  let resolvedList;
  async function resolveList(signal) {
    if (resolvedList) return resolvedList;
    const list = await repository.resolveList(siteKey, listAliases, signal ? { signal } : {});
    if (list?.status !== "resolved" || !list.id) {
      throw new OrdersGalleryDataError("launches_list_missing", "A lista LANCAMENTOS não está disponível nesta conta SharePoint.");
    }
    if (signal?.aborted) throw signal.reason || new DOMException("A consulta foi cancelada.", "AbortError");
    resolvedList = list;
    return list;
  }

  async function loadGroup(rawGroupId, { signal, onProgress } = {}) {
    const groupId = String(rawGroupId ?? "").trim();
    if (!/^\d{1,15}$/.test(groupId)) throw new RangeError("O valor de AGRUPAR deve ser um ID numérico válido.");
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'items', 'normalize']);
    const list = await resolveList(signal);
    progress.step('list');
    const rowsById = new Map();
    const query = `$select=id&$expand=fields($select=${LAUNCH_GROUP_SELECT})&$filter=fields/AGRUPAR eq '${groupId}'&$top=${LAUNCH_GROUP_PAGE_SIZE}`;
    let cursor = "";
    for (let pageNumber = 1; pageNumber <= LAUNCH_GROUP_MAX_PAGES; pageNumber += 1) {
      if (signal?.aborted) throw signal.reason || new DOMException("A consulta foi cancelada.", "AbortError");
      const page = await repository.getItemsPage(
        siteKey,
        list.id,
        query,
        {
          pageNumber,
          maxPages: LAUNCH_GROUP_MAX_PAGES,
          headers: { Prefer: LAUNCH_GROUP_PREFER },
          ...(cursor ? { cursor } : {}),
          ...(signal ? { signal } : {}),
        },
      );
      progress.check();
      for (const item of Array.isArray(page?.items) ? page.items : []) {
        const fields = item?.fields && typeof item.fields === "object" ? item.fields : {};
        if (String(scalar(fieldValue(fields, ["AGRUPAR"])) ?? "").trim() !== groupId) continue;
        const id = String(item?.id ?? fieldValue(fields, ["ID"]) ?? "").trim();
        if (id) {
          const namedFields = { ...fields };
          for (const [label, internal] of LAUNCH_GROUP_FIELDS) {
            if (fieldValue(namedFields, [label]) == null && fields[internal] != null) namedFields[label] = fields[internal];
          }
          rowsById.set(id, Object.freeze({ ...item, id, fields: Object.freeze(namedFields) }));
        }
      }
      progress.report('items', { pages: pageNumber, records: rowsById.size });
      if (!page?.hasMore || !page?.nextLink) {
        progress.step('items', { pages: pageNumber, records: rowsById.size });
        const rows = [...rowsById.values()].sort((left, right) => Number(right.id) - Number(left.id));
        progress.step('normalize');
        return Object.freeze(rows);
      }
      cursor = page.nextLink;
    }
    throw new OrdersGalleryDataError("launches_group_page_limit", "Os lançamentos do pedido ultrapassaram o limite seguro de páginas.");
  }

  return Object.freeze({ loadGroup, invalidate: () => { resolvedList = undefined; } });
}

export function createTasksGalleryData(options = {}) {
  return createSharePointListData({
    ...options,
    siteKey: options.siteKey || SITE_KEY,
    listAliases: options.listAliases || ["LANCAMENTOTAREFAS", "LANCAMENTO TAREFAS"],
    listName: options.listName || "LANCAMENTOTAREFAS",
    listMissingCode: options.listMissingCode || "tasks_list_missing",
    filterKind: "tasks",
  });
}

export function createPaymentProgrammingGalleryData(options = {}) {
  return createSharePointListData({
    ...options,
    provisionPaymentSync: true,
    readOnlyEditFields: ['FILIAL', 'FORNECEDOR'],
    siteKey: options.siteKey || SITE_KEY,
    listAliases: options.listAliases || PENDING_PROVISION_LIST_ALIASES,
    listName: options.listName || "PROVISÃO PGTOS",
    listMissingCode: options.listMissingCode || "payment_programming_list_missing",
  });
}

export function createRecurringExpensesGalleryData(options = {}) {
  return createSharePointListData({
    ...options,
    siteKey: options.siteKey || SITE_KEY,
    listAliases: options.listAliases || ["DESPESASRECORRENTES", "DESPESAS RECORRENTES"],
    listName: options.listName || "DESPESASRECORRENTES",
    listMissingCode: options.listMissingCode || "recurring_expenses_list_missing",
  });
}

// The complete-group reader is shared with the portal. Instrument only this
// invocation's read facade, never the shared repository or mutation methods.
export async function loadDescriptionGroupWithProgress(context, rawId, options = {}) {
  const progress = createAcquisitionProgress(options, ['parentList', 'parent', 'childList', 'schema', 'items', 'confirmation', 'normalize'], context.assertSession);
  let parentReads = 0, records = 0;
  const repository = new Proxy(Object.create(null), {
    get(_target, property) {
      const method = context.repository[property];
      if (typeof method !== 'function') return method;
      if (!['resolveList', 'getItem', 'getColumns', 'getItemsPage'].includes(property)) return method.bind(context.repository);
      return async (...args) => {
        progress.check();
        const value = await method.apply(context.repository, args);
        progress.check();
        if (property === 'resolveList') progress.step(args[1][0] === 'DESCRITIVOPROVISAO' ? 'parentList' : 'childList');
        if (property === 'getItem') progress.step(++parentReads === 1 ? 'parent' : 'confirmation');
        if (property === 'getColumns') progress.step('schema');
        if (property === 'getItemsPage') {
          records += Array.isArray(value?.items) ? value.items.length : 0;
          const details = { pages: args[3]?.pageNumber, records };
          progress.report('items', details);
          if (value?.hasMore === false) progress.step('items', details);
        }
        return value;
      };
    },
  });
  const result = await loadProvisionDescriptionGroup({ ...context, repository }, rawId, options);
  progress.step('normalize');
  return result;
}

const HR_PAYROLL_GALLERIES = Object.freeze({
  HOLERITE: Object.freeze({
    listName: "HOLERITE",
    fields: Object.freeze(["FORNECEDOR", "FILIAL", "SEMANA_INICIO", "SEMANA_FIM", "DATA_PAGAMENTO", PAYSLIP_ACCOUNTING_MONTH_FIELD, "TOTAL"]
      .map(name => [name, [name]])),
  }),
  IDFOLHA: Object.freeze({
    listName: "IDFOLHA",
    fields: Object.freeze([
      ["MESREFERENCIA", ["MESREFERENCIA", "MES REFERENCIA"]],
      ["FORNECEDOR", ["FORNECEDOR"]],
    ]),
  }),
  FOLHAPGTO: Object.freeze({
    listName: "FOLHAPGTO",
    fields: Object.freeze([
      ["FORNECEDOR", ["FORNECEDOR"]],
      ["TIPOPGTO", ["TIPOPGTO", "TIPO PGTO", "TIPO PAGAMENTO"]],
      ["VALORUNITARIO", ["VALORUNITARIO", "VALOR UNITARIO"]],
      ["QTD", ["QTD", "QUANTIDADE"]],
      ["DATA", ["DATA"]],
      ["IDFOLHA", ["IDFOLHA", "ID FOLHA"]],
      ["IDLANCAMENTO", ["IDLANCAMENTO", "ID LANCAMENTO"]],
    ]),
  }),
});

const ACCOUNTING_PAYSLIP_GALLERY = Object.freeze({
  listName: 'HOLERITECONTABILIDADE',
  fields: ['FORNECEDOR', 'SEMANA_INICIO', 'DATA_PAGAMENTO'].map(name => [name, [name]]),
});

const HR_PAYROLL_PAGE_SIZE_MAX = 50;
const HR_PAYROLL_REPORT_PAGE_SIZE = 100;
const HR_PAYROLL_PAGE_COUNT_MAX = 100;

function hrPayrollFieldValue(fields, aliases) {
  const accepted = new Set(aliases.map(fieldKey));
  const entry = Object.entries(fields || {}).find(([name, value]) => accepted.has(fieldKey(name)) && value != null);
  return entry ? scalar(entry[1]) : undefined;
}

function weeklyPayslipSalaryHistory(rows) {
  const history = new Map();
  for (const row of rows) {
    const week = payrollGalleryDay(row.SEMANA_INICIO);
    if (!week || !row.IDFORNECEDOR || !row.salaryUnitValue) continue;
    const key = `${week}-${row.IDFORNECEDOR}`;
    const date = payrollGalleryDay(row.DATA_PAGAMENTO);
    const previous = history.get(key);
    if (!previous || date > previous.date || (date === previous.date && Number(row.id) > Number(previous.id))) {
      history.set(key, { date, id: row.id, value: row.salaryUnitValue });
    }
  }
  return history;
}

export function createHrPayrollGalleryData({
  tokenProvider,
  repository: suppliedRepository,
  siteConfig = SHAREPOINT_SITES,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  assertSession = () => {},
  loadHoleriteLogo = options => loadWeeklyPayslipLogo({ ...options, fetchImpl }),
  sheetCreationAttempts,
  createLockedPayment,
  accounting = false,
} = {}) {
  let repository = suppliedRepository;
  if (!repository) {
    if (typeof tokenProvider !== "function") throw new TypeError("A consulta da folha requer a sessão Microsoft ativa.");
    const graph = createGraphClient(tokenProvider, { fetch: fetchImpl });
    const attachments = createSharePointAttachmentTransport({
      tokenProvider, allowedSites: Object.values(siteConfig), fetch: fetchImpl,
    });
    repository = createSharePointRepository(graph, siteConfig, { attachmentTransport: attachments });
  }
  if (typeof repository.resolveList !== "function" || typeof repository.getItemsPage !== "function") {
    throw new TypeError("A galeria de folha requer um repositório SharePoint somente leitura.");
  }

  const listRequests = new Map();
  const galleryConfig = accounting ? { HOLERITE: ACCOUNTING_PAYSLIP_GALLERY } : HR_PAYROLL_GALLERIES;
  const readPayrollSource = createPayrollSourceReader(repository, SITE_KEY);
  async function currentPayrollRows(rows, signal, sourceCache, progress, stage = 'hydrate') {
    const result = [];
    let completed = 0;
    // Limit concurrent SharePoint requests for larger payroll reports.
    for (let start = 0; start < rows.length; start += 4) {
      progress?.check();
      result.push(...await Promise.all(rows.slice(start, start + 4).map(async row => {
        let source = sourceCache?.get(row.id);
        if(!source) {
          source=readPayrollSource(row,sourceCache ? undefined : signal).catch(error=>{sourceCache?.delete(row.id);throw error;});
          sourceCache?.set(row.id,source);
        }
        const values = await (progress ? progress.wait(source) : source);
        progress?.units(stage, ++completed, rows.length, 'registros');
        return Object.freeze({...row,...values});
      })));
    }
    progress?.step(stage, { records: rows.length });
    return Object.freeze(result);
  }
  async function resolveList(gallery) {
    const config = galleryConfig[gallery];
    if (!config) throw new RangeError("Galeria de folha inválida.");
    if (!listRequests.has(gallery)) {
      const request = Promise.resolve(repository.resolveList(SITE_KEY, [config.listName])).then(list => {
        if (list?.status !== "resolved" || !list.id) {
          throw new Error(`A lista ${config.listName} não está disponível nesta conta SharePoint.`);
        }
        return list;
      }).catch(error => {
        if (listRequests.get(gallery) === request) listRequests.delete(gallery);
        throw error;
      });
      listRequests.set(gallery, request);
    }
    return listRequests.get(gallery);
  }

  async function loadPage(gallery, { page = 1, pageSize = 25, cursor = null, hydrateSource = true, includeSearchFields = false, signal, onProgress } = {}) {
    const config = galleryConfig[gallery];
    if (!config) throw new RangeError("Galeria de folha inválida.");
    if (!Number.isInteger(page) || page < 1 || page > HR_PAYROLL_PAGE_COUNT_MAX
      || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > HR_PAYROLL_PAGE_SIZE_MAX
      || (cursor !== null && (typeof cursor !== "string" || !cursor || cursor.length > 8192))) {
      throw new RangeError("Página ou cursor da galeria de folha inválido.");
    }
    const hydrate = gallery === 'FOLHAPGTO' && hydrateSource;
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'items', ...(hydrate ? ['hydrate'] : []), 'normalize'], assertSession);
    const list = await progress.wait(resolveList(gallery));
    progress.step('list');
    const selectedFields = config.fields.map(([, aliases]) => aliases[0]);
    if (gallery === 'HOLERITE') {
      selectedFields.push('CHAVE', 'IDFORNECEDOR', 'SITUACAO');
      if (!accounting) selectedFields.push('HOLERITE_REVISAO', 'RUBRICAS', 'DISPENSA_ENVIO_SEMANAL');
    }
    // STATUS is optional on IDFOLHA. Read it when available without selecting a possibly missing column.
    const expandedFields = gallery === 'FOLHAPGTO' || gallery === 'IDFOLHA' && includeSearchFields ? 'fields' : `fields($select=${selectedFields})`;
    const result = await repository.getItemsPage(
      SITE_KEY,
      list.id,
      `$select=id&$expand=${expandedFields}&$top=${pageSize}`,
      { pageNumber: page, maxPages: HR_PAYROLL_PAGE_COUNT_MAX, ...(cursor ? { cursor } : {}), ...(signal ? { signal } : {}) },
    );
    progress.step('items', { pages: 1, records: Array.isArray(result?.items) ? result.items.length : 0 });
    const rows = (Array.isArray(result?.items) ? result.items : []).map(item => {
      const fields = item?.fields && typeof item.fields === "object" ? item.fields : {};
      const row = { id: String(item?.id ?? hrPayrollFieldValue(fields, ["ID"]) ?? "") };
      if (gallery === 'HOLERITE') {
        if (fields.SITUACAO !== 'FECHADO' || !/^[1-9]\d{0,14}$/.test(row.id)) return null;
        row.pdfFileName = weeklyPayslipName(fields);
        if (fields.CHAVE) row.CHAVE = fields.CHAVE;
        const supplierId = String(fields.IDFORNECEDOR ?? '');
        if (/^[1-9]\d*$/.test(supplierId)) row.IDFORNECEDOR = supplierId;
      }
      if (gallery === 'FOLHAPGTO' && fields.Title != null) row.Title = fields.Title;
      if (gallery === 'FOLHAPGTO' && fields.IDPROVISAO != null) row.IDPROVISAO = fields.IDPROVISAO;
      const eTag = String(item?.eTag || item?.["@odata.etag"] || item?.["odata.etag"] || "").trim();
      if (eTag && eTag !== "*") row.eTag = eTag;
      for (const [key, aliases] of config.fields) {
        const value = hrPayrollFieldValue(fields, aliases);
        if (value !== undefined) row[key] = value;
      }
      if (gallery === 'HOLERITE' && fields.DISPENSA_ENVIO_SEMANAL === true) row.weeklyWaived = true;
      if (gallery === 'HOLERITE') Object.assign(row, weeklyPayslipDisplay(fields, row.pdfFileName));
      if (gallery === 'IDFOLHA' && includeSearchFields) {
        const status = hrPayrollFieldValue(fields, ['STATUS']);
        if (status !== undefined) row.STATUS = status;
      }
      return Object.freeze(row);
    }).filter(row => row?.id);
    const nextCursor = result?.hasMore === true && typeof result?.nextLink === "string" && result.nextLink
      ? result.nextLink
      : null;
    if(result?.hasMore === true && !nextCursor) throw new Error('A paginação da galeria não retornou o próximo cursor.');
    const response = Object.freeze({
      gallery,
      listName: config.listName,
      page,
      pageSize,
      fields: Object.freeze(config.fields.map(([key]) => key)),
      rows: hydrate ? await currentPayrollRows(rows, signal, undefined, progress) : Object.freeze(rows),
      hasMore: Boolean(nextCursor),
      nextCursor,
    });
    progress.step('normalize');
    return response;
  }

  const filterSnapshots = new Map();
  async function loadFilteredPage(gallery, { page = 1, pageSize = 25, filters = {}, refresh = false, groupByDate = false,
    separateThirteenth = false, weeklyFriday = '', signal, onProgress } = {}) {
    validatePayrollFilters(gallery, filters);
    if (!Number.isInteger(page) || page < 1 || page > 5000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > HR_PAYROLL_PAGE_SIZE_MAX) {
      throw new RangeError('Página da galeria inválida.');
    }
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'items',
      ...(gallery === 'FOLHAPGTO' ? ['candidates'] : []), 'filter', ...(gallery === 'FOLHAPGTO' ? ['hydrate'] : []), 'result'], assertSession);
    let cached = filterSnapshots.get(gallery);
    if (refresh || !cached || (cached.completedAt != null && now().getTime() - cached.completedAt >= 15000)) {
      cached = { completedAt: null, sources: new Map(), progress: new Map(), observers: new Set() };
      filterSnapshots.set(gallery, cached);
      const publish = (stage, done, details = {}) => {
        const value = { stage, done, details };
        cached.progress.set(stage, value);
        for (const observer of cached.observers) notifyAcquisitionProgress(observer, value);
      };
      cached.promise = (async () => {
        const rows = [], seen = new Set(); let cursor = null;
        for (let number=1; number<=HR_PAYROLL_PAGE_COUNT_MAX; number++) {
          assertSession();
          const result = await loadPage(gallery, {page:number,pageSize:HR_PAYROLL_PAGE_SIZE_MAX,cursor,hydrateSource:false,includeSearchFields:true,
            onProgress: value => { if (value.stage === 'list') publish('list', true); }});
          assertSession();
          rows.push(...result.rows);
          publish('items', !result.hasMore, { pages: number, records: rows.length });
          if (!result.hasMore) { cached.completedAt=now().getTime(); return rows; }
          if (!result.nextCursor || seen.has(result.nextCursor)) throw new Error('A paginação dos filtros não retornou um cursor válido.');
          seen.add(result.nextCursor); cursor=result.nextCursor;
        }
        throw new Error('A galeria excedeu o limite seguro de páginas; os filtros não foram truncados.');
      })().catch(error=>{if(filterSnapshots.get(gallery)===cached) filterSnapshots.delete(gallery); throw error;});
    }
    const observe = ({ stage, done, details }) => {
      if (signal?.aborted) return;
      if (done) progress.step(stage, details); else progress.report(stage, details);
    };
    cached.observers.add(observe);
    let all;
    try {
      for (const value of cached.progress.values()) observe(value);
      all = await progress.wait(cached.promise);
      progress.check();
    } finally { cached.observers.delete(observe); }
    if (gallery === 'HOLERITE' && weeklyFriday) {
      const currentWeek = provisionDayOffset(weeklyFriday, -4);
      const history = weeklyPayslipSalaryHistory(all);
      const weeklyRows = all.filter(row => {
        const week = payrollGalleryDay(row.SEMANA_INICIO);
        return week && week <= currentWeek && row.pdfFileName.startsWith(`Holerite-${week}-`);
      });
      // Verify entire historical groups before applying the user's search and filters.
      const pastWeeks = new Map();
      for (const row of weeklyRows) {
        const week = payrollGalleryDay(row.SEMANA_INICIO);
        if (week === currentWeek) continue;
        if (!pastWeeks.has(week)) pastWeeks.set(week, []);
        pastWeeks.get(week).push(row);
      }
      const completedWeeks = new Set();
      for (const [week, group] of pastWeeks) {
        const rows = group.filter(row => !row.weeklyWaived);
        let completed = true;
        for (let start = 0; start < rows.length; start += 4) {
          progress.check();
          const results = await Promise.allSettled(rows.slice(start, start + 4)
            .map(row => payslips.listSignedPayslips(row, { signal })));
          progress.check();
          if (results.some(result => result.status !== 'fulfilled' || !result.value.length)) {
            completed = false;
            break;
          }
        }
        if (completed) completedWeeks.add(week);
      }
      all = weeklyRows.filter(row => !completedWeeks.has(payrollGalleryDay(row.SEMANA_INICIO))).map(row => {
        const previousWeek = provisionDayOffset(payrollGalleryDay(row.SEMANA_INICIO), -7);
        const suggestion = history.get(`${previousWeek}-${row.IDFORNECEDOR}`)?.value;
        return suggestion ? Object.freeze({ ...row, salaryUnitValueSuggestion: suggestion }) : row;
      });
    }
    // Numeric/currency terms can match current launch values even when copied values do not.
    // Prefilter only the remaining words/dates and specific nonfinancial fields before hydration.
    // This conservatively reads all candidates for numeric-only search (including ambiguous IDs),
    // while ordinary text/date search still hydrates only the visible page.
    const searchTerms = String(filters.search ?? '').trim().split(/\s+/).filter(Boolean);
    const nonFinancialTerms = searchTerms.filter(term => !/^(?:r\$|\$)?[+-]?[\d.,]+(?:e[+-]?\d+)?$|^(?:r\$|\$|[+-])$/i.test(term));
    const financialSearch = gallery === 'FOLHAPGTO' && nonFinancialTerms.length !== searchTerms.length;
    const baseFilters=Object.fromEntries(Object.entries(filters)
      .filter(([key])=>!key.startsWith('VALORUNITARIO')&&!key.startsWith('QTD'))
      .map(([key,value])=>[key,key === 'search' && financialSearch ? nonFinancialTerms.join(' ') : value]));
    let candidates=filterPayrollRows(gallery,all,baseFilters);
    const financialFilters=Object.entries(filters).some(([key,value])=>value && (key.startsWith('VALORUNITARIO')||key.startsWith('QTD')));
    if(gallery==='FOLHAPGTO' && (financialFilters || financialSearch)) candidates=await currentPayrollRows(candidates,signal,cached.sources,progress,'candidates');
    else if (gallery === 'FOLHAPGTO') progress.step('candidates', { records: candidates.length });
    const filtered=filterPayrollRows(gallery,candidates,filters);
    progress.step('filter', { records: filtered.length });
    if (gallery === 'HOLERITE' && groupByDate) {
      const byDate = new Map();
      const byId = new Map(filtered.map(row => [row.id, row]));
      for (const row of byId.values()) {
        const date = weeklyFriday ? provisionDayOffset(payrollGalleryDay(row.SEMANA_INICIO), 4)
          : (separateThirteenth && thirteenthPayslipPeriod(row))
            || payrollGalleryDay(accounting ? row.SEMANA_INICIO : row.DATA_PAGAMENTO);
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(row);
      }
      const groupPriority = date => date === THIRTEENTH_SETTLEMENT_PERIOD ? 2 : Number(Boolean(thirteenthPeriodLabel(date)));
      const dates = [...byDate.keys()].sort((a, b) => groupPriority(b) - groupPriority(a) || b.localeCompare(a));
      const offset = (page - 1) * pageSize;
      const dateGroups = (weeklyFriday ? dates : dates.slice(offset, offset + pageSize)).map(date => {
        const rows = byDate.get(date).sort((a, b) =>
          (a.FORNECEDOR || '').localeCompare(b.FORNECEDOR || '', 'pt-BR', { sensitivity: 'base' }) || Number(a.id) - Number(b.id));
        return { date, rows };
      });
      const hasMore = !weeklyFriday && offset + pageSize < dates.length;
      progress.step('result');
      return { gallery, page, pageSize, dateGroups, rows: dateGroups.flatMap(group => group.rows),
        count: byId.size, filterOptions: payrollFilterOptions(gallery, all), hasMore, nextCursor: hasMore ? String(page + 1) : null };
    }
    if (gallery === 'FOLHAPGTO') filtered.sort((a, b) => Number(b.id) - Number(a.id));
    if (gallery === 'HOLERITE') filtered.sort((a, b) =>
      String(b.SEMANA_INICIO || '').localeCompare(String(a.SEMANA_INICIO || '')) || Number(b.id) - Number(a.id));
    const offset=(page-1)*pageSize;
    const hasMore=offset+pageSize<filtered.length;
    const pageRows=filtered.slice(offset,offset+pageSize);
    const rows=gallery==='FOLHAPGTO' ? await currentPayrollRows(pageRows,signal,cached.sources,progress) : Object.freeze(pageRows);
    progress.check();
    const response = Object.freeze({gallery,page,pageSize,rows,
      count:filtered.length,totalCount:all.length,filterOptions:payrollFilterOptions(gallery,all),hasMore,nextCursor:hasMore?String(page+1):null});
    progress.step('result');
    return response;
  }

  async function loadPaymentsForPayrollId(rawId, { signal, onProgress } = {}) {
    const raw = String(rawId ?? "").trim();
    if (!/^\d{1,10}$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < 1) {
      throw new RangeError("IDFOLHA inválido para consultar os pagamentos.");
    }
    const payrollId = Number(raw);
    const gallery = "FOLHAPGTO";
    const config = HR_PAYROLL_GALLERIES[gallery];
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'items', 'hydrate', 'result'], assertSession);
    const list = await progress.wait(resolveList(gallery));
    progress.step('list');
    const selectedFields = config.fields.map(([, aliases]) => aliases[0]).join(",");
    const baseQuery = `$select=id&$expand=fields&$top=${HR_PAYROLL_REPORT_PAGE_SIZE}`;

    async function readPayments(query, headers) {
      const rows = [];
      let cursor = null;
      for (let pageNumber = 1; pageNumber <= HR_PAYROLL_PAGE_COUNT_MAX; pageNumber += 1) {
        if (signal?.aborted) throw signal.reason || new DOMException("A consulta da folha foi cancelada.", "AbortError");
        const result = await repository.getItemsPage(
          SITE_KEY,
          list.id,
          query,
          {
            pageNumber,
            maxPages: HR_PAYROLL_PAGE_COUNT_MAX,
            ...(cursor ? { cursor } : {}),
            ...(headers ? { headers } : {}),
            ...(signal ? { signal } : {}),
          },
        );
        progress.check();
        const items = Array.isArray(result?.items) ? result.items : [];
        for (const item of items) {
          const fields = item?.fields && typeof item.fields === "object" ? item.fields : {};
          const row = { id: String(item?.id ?? hrPayrollFieldValue(fields, ["ID"]) ?? "") };
          if (fields.Title != null) row.Title = fields.Title;
          if (fields.IDPROVISAO != null) row.IDPROVISAO = fields.IDPROVISAO;
          const eTag = String(item?.eTag || item?.["@odata.etag"] || item?.["odata.etag"] || "").trim();
          if (eTag && eTag !== "*") row.eTag = eTag;
          for (const [key, aliases] of config.fields) {
            const value = hrPayrollFieldValue(fields, aliases);
            if (value !== undefined) row[key] = value;
          }
          const linkedPayrollId = Number(String(row.IDFOLHA ?? "").trim());
          if (row.id && Number.isSafeInteger(linkedPayrollId) && linkedPayrollId === payrollId) {
            rows.push(Object.freeze(row));
          }
        }
        progress.report('items', { pages: pageNumber, records: rows.length });
        if (result?.hasMore !== true) {
          progress.step('items', { pages: pageNumber, records: rows.length });
          return rows;
        }
        if (typeof result.nextLink !== "string" || !result.nextLink) {
          throw new Error("A paginação dos pagamentos da folha não retornou o próximo cursor.");
        }
        cursor = result.nextLink;
      }
      throw new Error("A folha excedeu o limite seguro de páginas; o relatório não foi truncado.");
    }

    let rows;
    try {
      rows = await readPayments(`${baseQuery}&$filter=fields/IDFOLHA eq ${payrollId}`,
        { Prefer: LAUNCH_GROUP_PREFER });
    } catch (error) {
      if (error?.status !== 400 || signal?.aborted) throw error;
      rows = await readPayments(baseQuery);
    }
    const result = await currentPayrollRows(rows, signal, undefined, progress);
    progress.step('result');
    return result;
  }

  const editors = new Map();
  let holeriteDeleteData;
  async function deleteHolerite(id, options) {
    const service = await (holeriteDeleteData ||= import('./gallery-record-data.js').then(({ createGalleryRecordData }) =>
      createGalleryRecordData({ repository, siteKey: SITE_KEY, listName: HR_PAYROLL_GALLERIES.HOLERITE.listName, now, assertSession,
        listAliases: [HR_PAYROLL_GALLERIES.HOLERITE.listName], metadataOnly: true, resolveList: () => resolveList('HOLERITE') })));
    const result = await service.deleteItem(id, options);
    filterSnapshots.delete('HOLERITE');
    return result;
  }
  const payslips = createWeeklyPayslipRecord({ repository, siteKey: SITE_KEY, resolveList, assertSession,
    loadLogo: loadHoleriteLogo, onSaved: () => filterSnapshots.delete('HOLERITE'),
    assertDateAvailable: async (supplierId, date) => (await manualPayslips()).assertNoManualHolerite(supplierId, date),
  });
  async function loadWeeklyPendingCount({ signal } = {}) {
    const { rows } = await loadFilteredPage('HOLERITE', {
      groupByDate: true, weeklyFriday: weeklyPayslipFriday(now()), refresh: true, signal,
    });
    const checkable = rows.filter(row => row.pdfFileName && !row.weeklyWaived);
    let pending = 0;
    for (let start = 0; start < checkable.length; start += 4) {
      signal?.throwIfAborted();
      const files = await Promise.all(checkable.slice(start, start + 4)
        .map(row => payslips.listSignedPayslips(row, { signal })));
      pending += files.filter(attachments => attachments.length === 0).length;
    }
    return pending;
  }

  async function payslipRowsForPeriod(period, { signal, separateThirteenth, filters = {} }) {
    const thirteenth = Boolean(thirteenthPeriodLabel(period));
    if (!thirteenth && (!period || payrollGalleryDay(period) !== period)) throw new RangeError('Data da folha inválida.');
    const { dateGroups } = await loadFilteredPage('HOLERITE', {
      pageSize: thirteenth ? 2 : 3,
      filters: thirteenth ? filters : { DATA_PAGAMENTO: period },
      groupByDate: true, separateThirteenth: separateThirteenth || thirteenth, refresh: true, signal,
    });
    return dateGroups.find(group => group.date === period)?.rows ?? [];
  }
  async function downloadPayslipsByDate(date, { signal, onProgress, separateThirteenth } = {}) {
    if (payrollGalleryDay(date) !== date || !date) throw new RangeError('Data da folha inválida.');
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'pdfs', 'result'], assertSession);
    const rows = await payslipRowsForPeriod(date, { signal, separateThirteenth });
    progress.step('list');
    if (!rows.length) throw new Error('Nenhum holerite postado nesta data.');
    const { PDFDocument } = await import('pdf-lib');
    const output = await PDFDocument.create();
    output.setTitle(`Holerites - ${date}`);
    for (const [index, row] of rows.entries()) {
      progress.check();
      try {
        const file = await payslips.downloadPayslip(row, { signal, expectedDate: date,
          ...(separateThirteenth ? { expectedThirteenth: false } : {}) });
        const pdf = await PDFDocument.load(await file.arrayBuffer());
        if (pdf.getPageCount() !== 1) throw new Error('O holerite original precisa ter uma página.');
        const [page] = await output.copyPages(pdf, [0]);
        output.addPage(page);
      } catch (error) {
        progress.check();
        throw new Error(`Não foi possível incluir o holerite de ${row.FORNECEDOR || `ID ${row.id}`}. ${error.message}`, { cause: error });
      }
      progress.units('pdfs', index + 1, rows.length, 'holerites');
    }
    const bytes = await output.save();
    progress.step('result');
    return asBlob(bytes, 'application/pdf');
  }

  async function downloadSignedPayslipsByDate(period, { signal, onProgress, separateThirteenth, filters } = {}) {
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'files', 'pdf', 'verify'], assertSession);
    const label = thirteenthPeriodLabel(period);
    const thirteenth = Boolean(label);
    const rows = await payslipRowsForPeriod(period, { signal, separateThirteenth, filters });
    const readOptions = row => ({ signal, expectedDate: thirteenth ? payrollGalleryDay(row.DATA_PAGAMENTO) : period,
      ...(thirteenth || separateThirteenth ? { expectedThirteenth: thirteenth } : {}),
      ...(thirteenth ? { expectedThirteenthPeriod: period } : {}),
      ...(thirteenth && filters ? { expectedFilters: filters } : {}) });
    progress.step('list');
    const { mergeAttachmentPdf, PDF_COMPOSITION_MAX_BYTES, PDF_COMPOSITION_MAX_PAGES } = await import('../web/append-attachment-pdf.js');
    const entries = [];
    const filesByRow = new Map();
    let totalBytes = 0;
    const exportError = (message, cause) => Object.assign(new Error(message, { cause }), { code: 'SIGNED_PAYSLIP_PDF_ERROR' });
    for (const [index, row] of rows.entries()) {
      progress.check();
      // Only records with a known original can receive a signed submission.
      if (row.pdfFileName) {
        const names = new Set();
        filesByRow.set(row, names);
        try {
          for await (const entry of payslips.downloadSignedPayslips(row, readOptions(row))) {
            totalBytes += entry.blob.size;
            if (totalBytes > PDF_COMPOSITION_MAX_BYTES || entries.length >= PDF_COMPOSITION_MAX_PAGES) {
              throw exportError('O conjunto excede o limite de 60 MB ou 200 páginas.');
            }
            entries.push({ ...entry, label: row.FORNECEDOR || `ID ${row.id}` });
            names.add(entry.name);
          }
        } catch (error) {
          progress.check();
          if (error.code === 'SIGNED_PAYSLIP_PDF_ERROR') throw error;
          throw new Error(`Não foi possível incluir as vias assinadas de ${row.FORNECEDOR || `ID ${row.id}`}. ${error.message}`, { cause: error });
        }
      }
      progress.units('files', index + 1, rows.length, 'holerites');
    }
    if (!entries.length) {
      const error = new Error(thirteenth ? `Nenhuma via assinada encontrada no grupo ${label}.`
        : 'Nenhuma via assinada foi enviada para esta data.');
      error.code = 'NO_SIGNED_PAYSLIPS';
      throw error;
    }
    let pdf;
    try {
      pdf = await mergeAttachmentPdf(entries, `Holerites-assinados-${period}.pdf`, {
        signal, onProgress: percent => progress.units('pdf', percent, 100, '%'),
      });
    } catch (error) {
      progress.check();
      throw exportError(error.message, error);
    }
    progress.step('pdf');
    // The original attachment may have been archived, moved, or replaced
    // while other files were downloading or the PDF was being composed.
    let checked = 0;
    for (const [row, names] of filesByRow) {
      let current;
      try { current = await payslips.listSignedPayslips(row, readOptions(row)); }
      catch (error) {
        progress.check();
        throw exportError('Não foi possível confirmar as vias assinadas. Atualize o relatório e tente novamente.', error);
      }
      const currentNames = new Set(current.map(file => file.name));
      if (current.length !== names.size || currentNames.size !== names.size || [...names].some(name => !currentNames.has(name))) {
        throw exportError('As vias assinadas mudaram durante a preparação. Atualize o relatório e tente novamente.');
      }
      progress.units('verify', ++checked, filesByRow.size, 'holerites');
    }
    return pdf;
  }
  function editor(gallery) {
    const config = HR_PAYROLL_GALLERIES[gallery];
    if (!config || gallery === 'HOLERITE') throw new RangeError("Galeria de folha inválida para edição.");
    if (!editors.has(gallery)) {
      editors.set(gallery, import("./gallery-record-data.js").then(({ createGalleryRecordData }) =>
        createGalleryRecordData({ repository, siteKey: SITE_KEY, listName: config.listName, now, assertSession,
          listAliases: [config.listName], metadataOnly: true, resolveList: () => resolveList(gallery) })));
    }
    return editors.get(gallery);
  }
  const editorContexts = new WeakMap();
  async function loadEditor(gallery, id, options) {
    const service = await editor(gallery), context = await service.loadEditor(id, options);
    editorContexts.set(context, service);
    return context;
  }
  async function saveEditor(context, fields, options) {
    const service = context && editorContexts.get(context);
    if (!service) throw new Error("O contexto de edição não pertence a esta galeria de folha.");
    return service.saveEditor(context, fields, options);
  }
  let paymentData;
  async function payments() {
    return paymentData ||= import('./payroll-payment-data.js').then(({createPayrollPaymentData})=>createPayrollPaymentData({repository,siteKey:SITE_KEY,now,assertSession,createLockedPayment}));
  }
  let sheetData;
  async function sheets() {
    return sheetData ||= import('./payroll-sheet-create-data.js').then(({ createPayrollSheetCreateData }) =>
      createPayrollSheetCreateData({ repository, siteKey: SITE_KEY, now, assertSession, attempts: sheetCreationAttempts }));
  }
  let blankPayslipCatalog;
  async function loadBlankPayslipSuppliers(options) {
    const catalog = await (blankPayslipCatalog ||= import('./supplier-payroll-data.js').then(({ createSupplierPayrollData }) =>
      createSupplierPayrollData({ repository, assertSession })));
    const suppliers = await catalog.loadSuppliers(options);
    return [...new Map(suppliers.map(({ id, label, branch }) => [id, { id, label, branch }])).values()];
  }
  async function downloadBlankPayslips(suppliers, { signal, onProgress } = {}) {
    if (!suppliers.length) throw new Error('Selecione pelo menos um fornecedor.');
    const progress = createAcquisitionProgress({ signal, onProgress }, ['logo', 'pdf'], assertSession);
    progress.check();
    const [{ buildBlankSupplierHoleritesPdf }, logoBytes] = await Promise.all([
      import('./supplier-holerite-pdf.js'), loadHoleriteLogo({ signal }),
    ]);
    progress.step('logo');
    const bytes = await buildBlankSupplierHoleritesPdf(suppliers, { logoBytes, signal,
      onPage: count => progress.units('pdf', count, suppliers.length, 'holerites'),
    });
    progress.step('pdf');
    return asBlob(bytes, 'application/pdf');
  }
  let manualPayslipData;
  async function manualPayslips() {
    return manualPayslipData ||= import('./manual-payslip-data.js').then(({ createManualPayslipData }) =>
      createManualPayslipData({ repository, assertSession, loadHoleriteLogo, readPayrollSource,
        loadPaidLaunches: async (supplier, options) => (await payments()).loadPaidLaunches(supplier, options),
      }));
  }
  if (accounting) {
    const { listSignedPayslips, downloadSignedPayslip, uploadSignedPayslips } = payslips;
    return Object.freeze({ loadPage, loadFilteredPage, listSignedPayslips, downloadSignedPayslip, uploadSignedPayslips });
  }
  return Object.freeze({ loadPage, loadFilteredPage, ...payslips, loadWeeklyPendingCount, downloadPayslipsByDate, downloadSignedPayslipsByDate, loadPaymentsForPayrollId, loadEditor, saveEditor,
    invalidateRelatedReports: () => { filterSnapshots.delete('FOLHAPGTO'); listRequests.delete('FOLHAPGTO'); },
    loadPaymentOptions: async options => (await payments()).loadOptions(options),
    loadBlankPayslipSuppliers, downloadBlankPayslips,
    loadPayslipSuppliers: async options => (await manualPayslips()).loadSuppliers(options),
    loadPayslipPayments: async (id, options) => (await manualPayslips()).loadPayments(id, options),
    async createPayslip(draft, options) {
      const result = await (await manualPayslips()).save(draft, options);
      filterSnapshots.delete('HOLERITE');
      return result;
    },
    savePayment: async (draft, options) => (await payments()).save(draft, options),
    loadSheetOptions: async options => (await sheets()).loadOptions(options),
    saveSheet: async (draft, options) => (await sheets()).save(draft, options),
    deleteItem: async (gallery, id, options) => gallery === 'HOLERITE'
      ? deleteHolerite(id, options)
      : (await editor(gallery)).deleteItem(id, options) });
}

export function createPendingProvisionAttachmentsData(options = {}) {
  const grouped = options.sourceKind === "provision-description";
  const data = createSharePointListData({
    ...options,
    provisionPaymentSync: !grouped,
    siteKey: options.siteKey || SITE_KEY,
    listAliases: grouped ? ["DESCRITIVOPROVISAO"] : options.listAliases || PENDING_PROVISION_LIST_ALIASES,
    listName: grouped ? "DESCRITIVOPROVISAO" : options.listName || "PROVISÃO PGTOS",
    listMissingCode: options.listMissingCode || "pending_provision_list_missing",
  });
  return Object.freeze({
    ...(!grouped ? { loadUpcomingPayments: data.loadUpcomingPayments } : {}),
    listAttachments: data.listAttachments,
    downloadAttachment: data.downloadAttachment,
    uploadAttachment: data.uploadAttachment,
    updateDueDate: data.updateDueDate,
    ...(grouped ? { previewDeletion: data.previewDeletion, deleteDescription: data.deleteDescription,
      previewLaunchLink: data.previewLaunchLink, saveLaunchLink: data.saveLaunchLink } : {}),
  });
}

function createSharePointListData({
  tokenProvider,
  repository: suppliedRepository,
  siteConfig = SHAREPOINT_SITES,
  fetchImpl = globalThis.fetch,
  siteKey = SITE_KEY,
  listAliases = LIST_ALIASES,
  listName = "NOTASPENDENTES",
  listMissingCode = "orders_list_missing",
  preserveSourceOrder = false,
  snapshotColumns = false,
  retrySnapshotReads = false,
  filterKind,
  provisionPaymentSync = false,
  confirmPayrollLink,
  loadHoleriteLogo = options => loadWeeklyPayslipLogo({ ...options, fetchImpl }),
  readOnlyEditFields = [],
  assertSession = () => {},
} = {}) {
  let repository = suppliedRepository;
  if (!repository) {
    if (typeof tokenProvider !== "function") throw new TypeError("A consulta SharePoint requer a sessão Microsoft ativa.");
    const guardedFetch = (...args) => { assertSession(); return fetchImpl(...args); };
    const graph = createGraphClient(tokenProvider, { fetch: guardedFetch });
    const attachments = createSharePointAttachmentTransport({
      tokenProvider,
      allowedSites: Object.values(siteConfig),
      fetch: guardedFetch,
    });
    repository = createSharePointRepository(graph, siteConfig, { attachmentTransport: attachments });
  }
  if (typeof repository.resolveList !== "function" || typeof repository.getItemsPage !== "function") {
    throw new TypeError("A Galeria de Pedidos requer um repositório SharePoint compatível.");
  }
  const filters = filterKind ? createRegistrationGalleryFilterData({ repository, siteKey, kind: filterKind }) : null;

  const { saveFromFinance: syncPayslipAmounts } = createWeeklyPayslipRecord({ repository, siteKey, assertSession, loadLogo: loadHoleriteLogo });
  const descriptionEditor = fieldKey(listName) === 'DESCRITIVOPROVISAO'
    ? createProvisionDescriptionEditor({repository,siteKey,assertSession,syncPayslipAmounts}) : null;
  const paymentEditor = provisionPaymentSync
    ? createProvisionPaymentEditor({ repository, siteKey, assertSession, syncPayslipAmounts }) : null;
  let descriptionLaunchLink;
  function launchLinkService() {
    return descriptionLaunchLink ||= import('./provision-launch-link.js')
      .then(({ createProvisionLaunchLink }) => createProvisionLaunchLink({ repository, siteKey, assertSession, confirmPayrollLink }));
  }
  let descriptionDeletion;
  function deletionService() {
    if (!descriptionEditor && !provisionPaymentSync) throw new Error('A exclusão em conjunto requer uma provisão ou descritivo de provisão.');
    return descriptionDeletion ||= import('../../../../portal/forms/provision-description-delete.js')
      .then(({ createProvisionDescriptionDeletion }) => createProvisionDescriptionDeletion({ repository, siteKey, assertSession }));
  }

  let resolvedList;
  const attachmentCache = new Map();
  let retryBlockedUntil = 0, retryBlockedError;
  async function resolveList(signal) {
    if (resolvedList) return resolvedList;
    const list = await repository.resolveList(siteKey, listAliases, signal ? { signal } : {});
    if (list?.status !== "resolved" || !list.id) {
      throw new OrdersGalleryDataError(listMissingCode, `A lista ${listName} não está disponível nesta conta SharePoint.`);
    }
    if (signal?.aborted) throw signal.reason || new DOMException("A consulta foi cancelada.", "AbortError");
    resolvedList = list;
    return list;
  }

  // Only idempotent snapshot reads may be retried. Mutations and other galleries
  // keep their existing policy; a failed page never restarts completed pages.
  async function readSnapshot(read, signal, resetDiscovery = false) {
    if (!retrySnapshotReads) return read();
    for (let attempt = 0; ; attempt += 1) {
      if (signal?.aborted) throw signal.reason || new DOMException('Consulta cancelada.', 'AbortError');
      assertSession();
      try {
        const result = await read();
        if (signal?.aborted) throw signal.reason || new DOMException('Consulta cancelada.', 'AbortError');
        assertSession();
        return result;
      }
      catch (error) {
        if (signal?.aborted) throw signal.reason || new DOMException('Consulta cancelada.', 'AbortError');
        const status = Number(error?.status) || 0;
        const transient = status ? [408, 502, 503, 504].includes(status)
          : ['request_timeout', 'network_error'].includes(error?.code);
        const retryAfter = Number(error?.retryAfter);
        if (Number.isFinite(retryAfter) && retryAfter > 0 && error !== retryBlockedError) {
          retryBlockedError = error;
          retryBlockedUntil = Date.now() + retryAfter * 1000;
        }
        if (attempt !== 0 || !transient || error?.name === 'AbortError'
          || Number(error?.retryAfter) > 0) throw error;
        // Site discovery caches inaccessible sites; retry must reach Graph again.
        // Page retries never clear metadata or replay already completed pages.
        if (resetDiscovery) repository.clearCache?.();
      }
    }
  }

  async function normalizeDescriptionLinks(rows, listId, signal, onProgress) {
    if (!provisionPaymentSync || !rows.length || typeof repository.getColumns !== 'function') return rows;
    const progress = createAcquisitionProgress({ signal, onProgress }, ['schema', 'links'], assertSession);
    assertSession();
    if (signal?.aborted) throw signal.reason || new DOMException('Consulta cancelada.', 'AbortError');
    const columns = await readSnapshot(() => repository.getColumns(siteKey, listId, signal ? { signal } : {}), signal);
    assertSession();
    if (signal?.aborted) throw signal.reason || new DOMException('Consulta cancelada.', 'AbortError');
    const linkName = provisionDescriptionLinkColumn(columns, { required: false });
    progress.step('schema');
    const result = !linkName ? rows : rows.map(row => Object.freeze({ ...row, fields: Object.freeze({ ...row.fields,
      DESCRITIVOPROVISAO: row.fields[linkName] ?? '',
    }) }));
    const published = await publishedProvisionRows(result, { repository, siteKey, signal });
    progress.check();
    progress.step('links');
    return published;
  }

  async function loadSnapshot({ signal, onProgress, refresh = false } = {}, selectedFields) {
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', ...(snapshotColumns ? ['schema'] : []), 'items', 'normalize'], assertSession);
    if (retrySnapshotReads) {
      if (signal?.aborted) throw signal.reason || new DOMException('Consulta cancelada.', 'AbortError');
      assertSession();
      if (Date.now() < retryBlockedUntil) throw retryBlockedError;
      if (refresh) {
        repository.clearCache?.();
        resolvedList = undefined;
      }
    }
    const list = await readSnapshot(() => resolveList(signal), signal, true);
    progress.step('list');
    // Native registration cards need these same columns to map display names.
    // Their repository shares this promise with the first page, avoiding a read.
    const schema = snapshotColumns ? Promise.resolve(repository.getSnapshotColumns(siteKey, list.id, signal ? { signal } : {}))
      .then(value => { progress.step('schema'); return value; }) : null;
    const rows = [];
    let cursor = "";
    for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
      if (signal?.aborted) throw signal.reason || new DOMException("A consulta foi cancelada.", "AbortError");
      const [page] = await Promise.all([readSnapshot(() => repository.getItemsPage(
        siteKey,
        list.id,
        `$expand=fields${selectedFields ? `($select=${selectedFields.join(",")})` : ""}&$top=${PAGE_SIZE}`,
        { pageNumber, maxPages: MAX_PAGES, ...(cursor ? { cursor } : {}), ...(signal ? { signal } : {}) },
      ), signal), schema]);
      progress.check();
      for (const item of Array.isArray(page?.items) ? page.items : []) {
        const row = normalizeItem(item);
        if (row) rows.push(row);
      }
      progress.report('items', { pages: pageNumber, records: rows.length });
      if (!page?.hasMore || !page?.nextLink) {
        progress.step('items', { pages: pageNumber, records: rows.length });
        if (!preserveSourceOrder) rows.sort((left, right) => Number(right.id) - Number(left.id));
        retryBlockedUntil = 0; retryBlockedError = undefined;
        const visible = descriptionEditor ? rows.filter(row => row.fields.STATUS !== PROVISION_FISCAL_DRAFT_STATUS) : rows;
        const result = Object.freeze({ listName, rows: Object.freeze(await normalizeDescriptionLinks(visible, list.id, signal, progress.forward('normalize'))) });
        progress.step('normalize');
        return result;
      }
      cursor = page.nextLink;
    }
    throw new OrdersGalleryDataError("orders_page_limit", "A lista de pedidos ultrapassou o limite seguro de páginas.");
  }

  async function loadOpenTaskCount({ signal } = {}) {
    const list = await resolveList(signal);
    const columns = await repository.getColumns(siteKey, list.id, { signal });
    const completionFields = columns.filter(column => !column.computed
      && [column.name, column.displayName].some(name => TASK_COMPLETION_FIELDS.has(fieldKey(name)))
      && /^[A-Za-z_][A-Za-z0-9_]*$/.test(column.name)).map(column => column.name);
    if (!completionFields.length) {
      throw new OrdersGalleryDataError("tasks_completion_field_missing", "A coluna de conclusão das tarefas não está disponível.");
    }
    const { rows } = await loadSnapshot({ signal }, completionFields);
    return rows.filter(({ fields }) => !completionFields.some(name => hasTaskCompletionValue(fields[name]))).length;
  }

  async function loadItem(rawId, { signal, onProgress } = {}) {
    const id = itemId(rawId);
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'item', 'normalize'], assertSession);
    const list = await resolveList(signal);
    progress.step('list');
    if (typeof repository.getItem !== "function") throw new Error("A consulta pontual de pedidos do SharePoint não está disponível.");
    if (signal?.aborted) throw signal.reason || new DOMException("A consulta foi cancelada.", "AbortError");
    let item;
    try {
      item = await repository.getItem(siteKey, list.id, id, "$expand=fields", signal ? { signal } : {});
    } catch (error) {
      if (Number(error?.status) === 404 || String(error?.code || "").toLowerCase() === "itemnotfound") {
        progress.step('item', { notFound: true });
        progress.step('normalize', { notFound: true });
        return null;
      }
      throw error;
    }
    if (signal?.aborted) throw signal.reason || new DOMException("A consulta foi cancelada.", "AbortError");
    progress.step('item', { notFound: item == null });
    if (item == null) { progress.step('normalize', { notFound: true }); return null; }
    const row = normalizeItem(item);
    if (!row || row.id !== id) throw new OrdersGalleryDataError("orders_item_invalid", "O SharePoint não devolveu o pedido solicitado.");
    const result = descriptionEditor && row.fields.STATUS === PROVISION_FISCAL_DRAFT_STATUS ? null
      : (await normalizeDescriptionLinks([row], list.id, signal, progress.forward('normalize')))[0] ?? null;
    progress.step('normalize');
    return result;
  }

  async function currentItemForMutation(rawId) {
    const id = itemId(rawId);
    const list = await resolveList();
    if (typeof repository.getItem !== "function") throw new Error("A alteração segura do pedido não está disponível.");
    const item = await repository.getItem(siteKey, list.id, id, "$expand=fields");
    if (provisionPaymentSync && !(await publishedProvisionRows([item], { repository, siteKey })).length) {
      throw new Error('A proposta de provisão ainda está em gravação.');
    }
    const eTag = String(item?.eTag || item?.["@odata.etag"] || item?.["odata.etag"] || "").trim();
    if (!eTag || eTag === "*") throw new Error("Recarregue o pedido antes de alterar; a versão atual não foi identificada.");
    return { id, list, eTag };
  }

  async function updateItem(rawId, fields = {}) {
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
      throw new TypeError("Os campos do pedido precisam ser um objeto.");
    }
    const { id, list, eTag } = await currentItemForMutation(rawId);
    if (typeof repository.updateItem !== "function") throw new Error("A edição segura do pedido não está disponível.");
    const updated = await repository.updateItem(siteKey, list.id, id, fields, { eTag });
    return normalizeItem(updated || { id, fields });
  }

  let editorDataPromise;
  function editorData() {
    return editorDataPromise ||= import("./gallery-record-data.js").then(({ createGalleryRecordData }) =>
      createGalleryRecordData({ repository, siteKey, listAliases, listName, resolveList, assertSession,
        readOnlyEditFields,
        ...(paymentEditor ? { persistEdit: paymentEditor.save, prepareEditColumns: paymentEditor.prepareColumns } : {}) }));
  }
  const loadEditor = async (id, options) => (await editorData()).loadEditor(id, options);
  const saveEditor = async (context, fields, options) => (await editorData()).saveEditor(context, fields, options);
  async function deleteItem(id, options = {}) {
    if (!provisionPaymentSync) return (await editorData()).deleteItem(id, options);
    const service = await deletionService();
    const context = options.deletionContext || await service.previewProvision(id, {eTag: options.eTag});
    if (context.id !== itemId(id)) throw new Error('A confirmação não corresponde à provisão solicitada.');
    return service.removeProvision(context, {confirm: options.deletionContext ? options.confirm === true : true});
  }

  async function listAttachments(rawId, { refresh = false, signal, onProgress } = {}) {
    const id = itemId(rawId);
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'attachments', 'normalize'], assertSession);
    if (refresh) attachmentCache.delete(id);
    let cached = attachmentCache.get(id);
    if (Array.isArray(cached)) {
      progress.step('list', { cached: true });
      progress.step('attachments', { cached: true, records: cached.length });
      progress.step('normalize');
      return cached;
    }
    if (!cached) {
      // Cached reads are independent of any one observer's cancellation.
      cached = { list: resolveList() };
      attachmentCache.set(id, cached);
      cached.promise = cached.list.then(async list => {
        if (typeof repository.listAttachments !== 'function') throw new Error('A consulta de anexos SharePoint não está disponível.');
        const values = await repository.listAttachments(siteKey, list.id, id);
        const result = Object.freeze((Array.isArray(values) ? values : []).map(attachmentDescriptor).filter(Boolean));
        if (attachmentCache.get(id) === cached) attachmentCache.set(id, result);
        return result;
      }).catch(error => { if (attachmentCache.get(id) === cached) attachmentCache.delete(id); throw error; });
    }
    const [, result] = await progress.wait(Promise.all([
      cached.list.then(() => progress.step('list')),
      cached.promise.then(value => { progress.step('attachments', { records: value.length }); return value; }),
    ]));
    progress.step('normalize');
    return result;
  }

  async function downloadAttachment(rawId, rawName, options) {
    const id = itemId(rawId);
    const fileName = String(rawName || "").trim();
    if (!fileName || fileName.length > 400 || /[\\/\u0000-\u001f]/.test(fileName)) {
      throw new RangeError("O nome do anexo não é válido.");
    }
    const list = await resolveList();
    if (typeof repository.downloadAttachment !== "function") throw new Error("A abertura de anexos SharePoint não está disponível.");
    const downloadOptions = options?.onProgress ? { ...options, onProgress: value => {
      if (!options.signal?.aborted) notifyAcquisitionProgress(options.onProgress, value);
    } } : options;
    const payload = await repository.downloadAttachment(siteKey, list.id, id, fileName, ...(downloadOptions ? [downloadOptions] : []));
    const metadata = (await listAttachments(id)).find(entry => entry.fileName === fileName);
    return asBlob(payload, metadata?.mimeType || attachmentMimeType(fileName));
  }

  async function uploadAttachment(rawId, file) {
    const id = itemId(rawId);
    const validation = validateAttachment(file);
    if (!validation.valid) throw new RangeError(validation.message);
    const list = await resolveList();
    if (typeof repository.uploadAttachment !== "function") throw new Error("O envio de anexos SharePoint não está disponível.");
    const result = await repository.uploadAttachment(siteKey, list.id, id, file, validation.name);
    attachmentCache.delete(id);
    return result;
  }

  async function updateDueDate(rawId, rawDate) {
    const id = itemId(rawId);
    const value = sharePointDateValue(rawDate);
    const list = await resolveList();
    if (typeof repository.getItem !== "function" || typeof repository.getColumns !== "function"
      || typeof repository.updateItem !== "function") {
      throw new Error("A atualização segura da provisão não está disponível.");
    }
    const [item, columns] = await Promise.all([
      repository.getItem(siteKey, list.id, id, "$expand=fields"),
      repository.getColumns(siteKey, list.id),
    ]);
    const eTag = String(item?.eTag || item?.["@odata.etag"] || item?.["odata.etag"] || "").trim();
    if (!eTag || eTag === "*") throw new Error("Recarregue a provisão antes de alterar; a versão atual não foi identificada.");
    const dueDateColumns = (Array.isArray(columns) ? columns : []).filter(column => (
      column?.readOnly !== true
      && (fieldKey(column?.name) === "DATAPREVISTOPGTO"
        || fieldKey(column?.displayName) === "DATAPREVISTOPGTO")
    ));
    const uniqueColumns = [...new Map(dueDateColumns.filter(column => column?.name)
      .map(column => [String(column.name), column])).values()];
    if (uniqueColumns.length !== 1) throw new Error("Não foi possível identificar com segurança a coluna DATA PREVISTO PGTO.");
    const fieldName = String(uniqueColumns[0].name);
    assertSession();
    const result = descriptionEditor
      ? await descriptionEditor.save({list,item,fields:{[fieldName]:value}})
      : paymentEditor ? await paymentEditor.save({ list, item, fields: { [fieldName]: value } })
      : await repository.updateItem(siteKey, list.id, id, { [fieldName]: value }, { eTag });
    return result;
  }

  async function loadUpcomingPayments({ now = new Date(), signal, onProgress, includeOverdue = false } = {}) {
    const today = provisionDateKey(now);
    if (!today) throw new RangeError("A data de referência dos vencimentos não é válida.");
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'schema', 'items', 'normalize'], assertSession);
    const list = await resolveList(signal);
    progress.step('list');
    if (typeof repository.getColumns !== "function") throw new Error("Os metadados do vencimento não estão disponíveis.");
    const columns = await repository.getColumns(siteKey, list.id, signal ? { signal } : {});
    progress.step('schema');
    const dueColumns = [...new Set((Array.isArray(columns) ? columns : [])
      .filter(column => [column?.name, column?.displayName].some(name => ["DATAPREVISTOPGTO", "DATAPGTOPREVISTO"].includes(fieldKey(name))))
      .map(column => String(column.name || "")))];
    if (dueColumns.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(dueColumns[0])) {
      throw new Error("Não foi possível identificar com segurança a coluna DATA PREVISTO PGTO.");
    }
    const dateField = dueColumns[0];
    let filter = `fields/${dateField} ge '${provisionDayOffset(today, 1)}T00:00:00Z' and fields/${dateField} lt '${provisionDayOffset(today, 3)}T03:00:00Z'`;
    if (includeOverdue) {
      const statusColumns = [...new Set((Array.isArray(columns) ? columns : [])
        .filter(column => [column?.name, column?.displayName].some(name => fieldKey(name) === "STATUS"))
        .map(column => String(column.name || "")))];
      if (statusColumns.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(statusColumns[0])) {
        throw new Error("Não foi possível identificar com segurança a coluna STATUS das provisões.");
      }
      // Query one field to avoid Graph's multi-index restriction and skip paid history.
      // The Brazilian calendar window is still enforced on every returned row below.
      filter = `fields/${statusColumns[0]} eq 'PAGAMENTO PREVISTO'`;
    }
    const query = `$expand=fields&$top=${PAGE_SIZE}&$filter=${filter}`;
    const rows = new Map();
    const fiscalRows = new Map();
    let cursor = "";
    for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
      if (signal?.aborted) throw signal.reason || new DOMException("A consulta foi cancelada.", "AbortError");
      const page = await repository.getItemsPage(siteKey, list.id, query, {
        pageNumber, maxPages: MAX_PAGES, headers: { Prefer: LAUNCH_GROUP_PREFER },
        ...(cursor ? { cursor } : {}), ...(signal ? { signal } : {}),
      });
      progress.check();
      for (const item of Array.isArray(page?.items) ? page.items : []) {
        const row = normalizeItem(item);
        if (!row) continue;
        const fields = row.fields;
        const value = aliases => {
          const keys = new Set(aliases.map(fieldKey));
          const internalNames = (Array.isArray(columns) ? columns : [])
            .filter(column => keys.has(fieldKey(column?.name)) || keys.has(fieldKey(column?.displayName)))
            .map(column => column.name);
          return scalar(fieldValue(fields, [...aliases, ...internalNames]));
        };
        const dueDate = value([dateField, "DATA PREVISTO PGTO", "DATAPGTOPREVISTO"]);
        const timing = provisionDueState(dueDate, today).kind;
        if (!(timing === "upcoming" || (includeOverdue && timing === "urgent"))
          || fieldKey(value(["STATUS"])) !== "PAGAMENTOPREVISTO"
          || value(["DATA PGTO EFETUADO", "DATAPGTOEFETUADO"])
          || fieldKey(value(["PGTOAGENDADO"])) === "PAGO") continue;
        rows.set(row.id, Object.freeze({
          id: row.id, dueDate,
          total: provisionTotal(value(["VALOR TOTAL", "VALORTOTAL"]), value(["QTD", "QUANTIDADE"]), value(["FRETE"])),
          supplier: value(["FORNECEDOR"]),
          product: value(["DESCRICAOPGTO", "PRODUTO", "DESCRIÇÃO PGTO"]),
          branch: value(["FILIAL"]), property: value(["IMOVEL", "IMÓVEL"]),
        }));
        if (fields.NFELINHA) fiscalRows.set(row.id, row);
      }
      progress.report('items', { pages: pageNumber, records: rows.size });
      if (page?.hasMore !== true) {
        progress.step('items', { pages: pageNumber, records: rows.size });
        if (fiscalRows.size) {
          const linkName = provisionDescriptionLinkColumn(columns, { required:false }) || 'DESCRITIVOPROVISAO';
          const published = await publishedProvisionRows([...fiscalRows.values()], { repository, siteKey, signal, linkName });
          progress.check();
          const ids = new Set(published.map(row => row.id));
          for (const id of fiscalRows.keys()) if (!ids.has(id)) rows.delete(id);
        }
        const result = Object.freeze([...rows.values()].sort((a, b) => provisionDateKey(a.dueDate).localeCompare(provisionDateKey(b.dueDate)) || Number(a.id) - Number(b.id)));
        progress.step('normalize');
        return result;
      }
      if (!page.nextLink) throw new Error("A paginação dos vencimentos não retornou o próximo cursor.");
      cursor = page.nextLink;
    }
    throw new Error("Os vencimentos excederam o limite seguro de páginas; a consulta não foi truncada.");
  }

  return Object.freeze({ loadSnapshot, ...(filterKind === "tasks" ? { loadOpenTaskCount } : {}), loadItem, listAttachments, downloadAttachment, uploadAttachment, updateItem,
    loadEditor, saveEditor, deleteItem, updateDueDate, loadUpcomingPayments,
    ...(provisionPaymentSync ? { previewProvisionDeletion: async id => (await deletionService()).previewProvision(id),
      loadDescriptionGroup: (id, options) => loadDescriptionGroupWithProgress({
      repository, siteKey, normalizeItem, assertSession,
    }, id, options) } : {}),
    ...(descriptionEditor ? { previewDeletion: async id => (await deletionService()).preview(id),
      deleteDescription: async (context, options) => (await deletionService()).remove(context, options),
      previewLaunchLink: async (id, launchId) => (await launchLinkService()).preview(id, launchId),
      saveLaunchLink: async (preview, childId, options) => (await launchLinkService()).save(preview, childId, options) } : {}),
    ...(filters ? { loadFilterOptions: filters.loadFilterOptions } : {}) });
}

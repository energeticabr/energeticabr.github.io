import { bindGallerySearchInput, placeGalleryQuickSearch } from './gallery-quick-search.js';
import { decorateSefazInvoiceCard } from './sefaz-invoice-card.js';
import { fiscalDocumentType, buyerWithholding, SEFAZ_RETENTION_FIELDS } from '../chat/sefaz-withholding.js';
import { matchesGallerySearch } from '../chat/gallery-quick-search.js';
import { applyScreenNavigation } from "./screen-navigation.js";
import { attachGalleryRefreshButton } from './gallery-refresh.js';
import { createGalleryCreationToolbar } from './gallery-create-shortcut.js';
import { createGalleryLoadingScreen } from './gallery-loading-screen.js';
import { createGalleryRecordActions, dismissGalleryOverlay } from './gallery-record-actions.js';
import { bindSearchableFilterSelects } from './searchable-filter-selects.js';
import { REGISTRATION_GALLERY_MODELS, registrationFieldKey, registrationRawField, registrationNumber, registrationDateKey, sortRegistrationRows } from "../chat/registration-gallery-data.js";
import { financialMovementRecipient, financialMovementType, isImportedFinancialMovement } from '../chat/financial-gallery-models.js';
import Decimal from "decimal.js";
import { renderWorkDiaryCardDetails } from './work-diary-card.js';
import { renderAssetGalleryCard } from './asset-gallery-card.js';
import { renderAssetLaunchesCard, assetLaunchesIcon } from './asset-launches-card.js';
import { createAssetReportView } from './asset-report-view.js';
import { renderDdaCard, updateDdaDueTones, ddaTodayKey } from './dda-card.js';
import { DDA_PROVISION_FIELD, DDA_REFUSED_STATUS, ddaLinkId, isDdaOpenStatus } from '../chat/dda-bank-status.js';
import { createDdaSyncReceipt } from './dda-sync-receipt.js';
import { createDdaPaymentConfirmation } from './dda-payment-confirmation.js';
import { createDdaSchedulingDialog } from './dda-scheduling-dialog.js';
import { createDdaGalleryMetrics } from './dda-gallery-metrics.js';
import { renderProvisionDescriptionCard, provisionDescriptionIcon } from './provision-description-card.js';
import { createProvisionDescriptionDetail } from './provision-description-detail-view.js';
import { PDF_ATTACHMENT_ICON } from './report-pdf-attachment-icon.js';
import { field, displayValue, paymentTotal } from './provision-payment-format.js';

const PAGE_SIZE = 20;

function valueText(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join(", ");
  if (typeof value === "object") {
    for (const key of ["LookupValue", "Value", "value", "DisplayName", "displayName", "Title", "title"]) {
      if (value[key] != null) return valueText(value[key]);
    }
    return "";
  }
  return String(value);
}

function isZeroFiscalValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value === 0;
  const text = valueText(value).trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  return /^[-+]?0+(?:[.,]0+)?$/.test(text);
}

function normalizedFieldName(value) {
  return registrationFieldKey(value);
}

function computedValue(fields, calculation, model) {
  const raw = field => valueText(registrationRawField(fields, field, model));
  const dateMillis = value => /^\d{4}-\d{2}-\d{2}$/.test(registrationDateKey(value)) ? Date.parse(registrationDateKey(value)) : NaN;
  if (calculation.priorityScore) {
    const product = calculation.priorityScore.reduce((value, { field, weights }) => value * (weights[raw(field)] ?? 1), 1);
    const score = Math.round(Math.cbrt(product) * 10) / 10;
    return { Value: score, tone: score <= 2.5 ? "success" : score <= 4 ? "warning" : "danger" };
  }
  if (calculation.deadlineNotice || calculation.taskElapsed) {
    const today = new Date();
    const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const days = (start, end) => Math.floor((dateMillis(end) - dateMillis(start)) / 86400000);
    if (calculation.deadlineNotice) {
      const [dueField, completionField] = calculation.deadlineNotice;
      if (raw(completionField)) return null;
      const remaining = days(localToday, raw(dueField));
      if (!Number.isFinite(remaining)) return null;
      return { Value: remaining < 0 ? `VENCIDO HÁ ${Math.abs(remaining)} DIAS` : remaining === 0 ? "VENCE HOJE" : remaining === 1 ? "VENCE AMANHÃ" : `VENCE EM ${remaining} DIAS`,
        tone: remaining < 0 ? "danger" : remaining === 0 ? "today" : remaining < 5 ? "warning" : "success" };
    }
    const [startField, identifiedField, completionField] = calculation.taskElapsed;
    const completed = raw(completionField);
    const elapsed = days(raw(completed ? identifiedField : startField), completed || localToday);
    if (!Number.isFinite(elapsed)) return null;
    const date = registrationDateKey(completed).split("-").reverse().join("/");
    return { Value: completed ? `CONCLUÍDO EM ${date} (${elapsed} DIAS GASTOS)` : `CRIADO HÁ: ${elapsed} DIAS`, tone: completed ? "success" : "danger" };
  }
  if (calculation.when) {
    const condition = calculation.when;
    return computedValue(fields, valueText(registrationRawField(fields, condition.field, model)) === condition.equals ? condition.then : condition.else, model);
  }
  if (calculation.elapsedDays) {
    const [startField, endField] = calculation.elapsedDays;
    const start = Date.parse(registrationDateKey(valueText(registrationRawField(fields, startField, model))));
    const endValue = valueText(registrationRawField(fields, endField, model));
    const today = new Date();
    const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const end = Date.parse(registrationDateKey(endValue || localToday));
    return Number.isFinite(start) && Number.isFinite(end) ? Math.floor((end - start) / 86400000) : null;
  }
  const names = calculation.subtract || calculation.multiply || calculation.ratio;
  const numbers = names.map(field => registrationNumber(valueText(registrationRawField(fields, field, model))));
  if (numbers.some(number => number == null)) return null;
  const values = numbers.map(number => calculation.roundInputs == null ? new Decimal(number) : new Decimal(number).toDecimalPlaces(calculation.roundInputs));
  if (calculation.subtract) return values[0].minus(values[1]).toNumber();
  if (calculation.ratio) return values[1].isZero() ? null : values[0].dividedBy(values[1]).toNumber();
  return values.reduce((product, value) => product.times(value), new Decimal(1)).toNumber();
}

function fieldValue(fields, name, model) {
  let raw = registrationRawField(fields, name, model);
  const calculation = model.computedFields?.[name];
  if (calculation) raw = computedValue(fields, calculation, model);
  if ((raw == null || raw === "") && model.fieldDefaults?.[name]) raw = model.fieldDefaults[name];
  const value = valueText(raw);
  const type = model.fieldTypes?.[name];
  if (type === "url") {
    try {
      const url = new URL(typeof raw === "object" ? raw?.Url || raw?.url : value);
      return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
    } catch { return ""; }
  }
  if (type === "boolean") return raw === true || raw === 1 || value === "true" ? "Sim"
    : raw === false || raw === 0 || value === "false" ? "Não" : value;
  if (type === "datetime") {
    const date = new Date(value);
    return value && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
    }).format(date) : value;
  }
  if (["number", "rounded-number", "currency", "percent", "days"].includes(type)) {
    const number = registrationNumber(value);
    if (number == null) return model.fieldDefaults?.[name] || "";
    if (type === "days") return `${number} dia(s)`;
    return new Intl.NumberFormat("pt-BR", type === "currency" ? { style: "currency", currency: "BRL" }
      : type === "percent" ? { style: "percent", maximumFractionDigits: 2 }
        : { maximumFractionDigits: type === "rounded-number" ? 2 : 6 }).format(number);
  }
  if (!["date", "weekday-date"].includes(type) && !["data", "datavalidade", "datasubmetido", "criado", "modificado"].includes(normalizedFieldName(name))) return value;
  const date = registrationDateKey(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!date) return value;
  const text = `${date[3]}/${date[2]}/${date[1]}`;
  return type === "weekday-date" ? `${text} (${new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(new Date(`${date[1]}-${date[2]}-${date[3]}T00:00:00Z`))})` : text;
}

function identityText(identity) {
  const user = identity?.user ?? identity?.User ?? identity;
  return valueText(user?.displayName ?? user?.DisplayName ?? user?.Title ?? user?.title ?? user?.email ?? user?.EMail ?? user);
}

function usefulPersonName(value) {
  const name = String(valueText(value) || "").trim();
  return Boolean(name)
    && !/^\d+$/.test(name)
    && !/^(?:sharepoint(?: app)?|system account|app|microsoft flow|power automate)$/i.test(name);
}

function isPdfAttachment(attachment) {
  return /\.pdf$/i.test(attachment?.fileName || "") || attachment?.mimeType === "application/pdf";
}

function knownAttachmentCount(row) {
  if (Number.isInteger(row?.attachmentCount) && row.attachmentCount >= 0) return row.attachmentCount;
  for (const [name, value] of Object.entries(row?.fields || {})) {
    const key = normalizedFieldName(name);
    if (["quantidadedeanexos", "attachmentcount", "attachmentscount"].includes(key)) {
      const text = valueText(value).trim();
      if (!text) continue;
      const count = Number(text);
      if (Number.isInteger(count) && count >= 0) return count;
    }
    if (["anexos", "attachments"].includes(key) && Array.isArray(value)) return value.length;
  }
  if (Array.isArray(row?.attachments)) return row.attachments.length;
  if (row?.hasAttachments === false) return 0;
  return null;
}

export function createRegistrationGallery({ document: doc = globalThis.document, kind, data, onHome, onCreate, openMediaCollection, refreshBank, syncMonitor, confirmPayment, schedulePayment, scheduleDevice, onStartLaunch, onStartProvision, descriptionTimeoutMs = 30_000 } = {}) {
  const model = REGISTRATION_GALLERY_MODELS[kind];
  let parentNavigation = null;
  if (!model || !doc?.body || typeof data?.loadSnapshot !== "function") {
    throw new TypeError("Galeria de cadastro, documento e serviço de dados são obrigatórios.");
  }
  const el = (tag, className, label) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (label !== undefined) node.textContent = label;
    return node;
  };
  const option = (label, value) => {
    const node = el("option", "", label);
    node.value = value;
    return node;
  };
  const root = el("section", "rg-overlay");
  root.dataset.galleryKind = kind;
  root.hidden = true;
  root.tabIndex = -1;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", model.title);
  const header = el("header", "rg-header");
  const close = el("button", "rg-button", "Voltar");
  close.type = "button";
  close.dataset.action = "registration-close";
  const title = el("h1", "rg-title", model.title);
  let home;
  if (onHome) {
    home = el("button", "rg-button", "Início");
    home.type = "button";
    home.addEventListener("click", async () => { hide(); await onHome(); });
  }
  applyScreenNavigation({ header, back: close, home, title });
  const filterDisclosure = el("details", "rg-filters");
  filterDisclosure.append(el("summary", "rg-filter-toggle", "Filtros"));
  const createShortcut = createGalleryCreationToolbar({ document: doc, root, disclosure: filterDisclosure, onCreate, close: hide,
    label: `Adicionar registro — ${model.title}`, action: 'create-registration',
    isAvailable: () => !destroyed && !attachmentLoading });
  if (model.readOnly || model.allowCreate === false) createShortcut.button.remove();
  const toolbar = el("div", "rg-toolbar");
  const filterFields = model.filterFields || ["STATUS"];
  if (model.filterFields) toolbar.classList.add("rg-toolbar--documents");
  const search = el("input", "rg-input");
  placeGalleryQuickSearch({ input: search, toolbar: createShortcut.toolbar });
  if (kind === 'assetLaunches') {
    const searchBox = el('div', 'rg-launch-search');
    search.before(searchBox); searchBox.append(assetLaunchesIcon(doc, 'search'), search);
    search.placeholder = 'Pesquisar em todos os campos (ID, nome, etc.)';
    const filters = createShortcut.toolbar.querySelector('.gallery-filter-button');
    filters.replaceChildren(assetLaunchesIcon(doc, 'filter'), doc.createTextNode('Filtros'));
    if (home) { home.append(assetLaunchesIcon(doc, 'home')); home.classList.add('rg-launch-home'); }
  }
  let committedSearch = search.value;
  const filterControls = new Map();
  for (const field of filterFields) {
    const label = el("label", "rg-field", fieldLabel(field));
    const isDate = model.dateFilterFields?.includes(field);
    const control = el(isDate ? "input" : "select", "rg-input");
    if (isDate) control.type = "date";
    else if (model.multiSelectFilters?.includes(field)) control.multiple = true;
    control.dataset.filterField = field;
    control.setAttribute("aria-label", `Filtrar por ${fieldLabel(field)}`);
    if (!isDate) control.append(option("Todos", ""));
    label.append(control);
    toolbar.append(label);
    filterControls.set(field, control);
  }
  const dateBounds = new Map();
  if (model.dateRangeField) {
    for (const [bound, text] of [["start", "Data inicial"], ["end", "Data final"]]) {
      const label = el("label", "rg-field", text);
      const input = el("input", "rg-input");
      input.type = "date";
      input.dataset.dateBound = bound;
      input.setAttribute("aria-label", text);
      label.append(input);
      toolbar.append(label);
      dateBounds.set(bound, input);
    }
  }
  let sortControl;
  let sortBar;
  if (model.sortOptions) {
    const label = el("label", "rg-field", "Ordenar por");
    sortControl = el("select", "rg-input");
    sortControl.dataset.gallerySort = "true";
    sortControl.setAttribute("aria-label", "Ordenar por");
    sortControl.append(...model.sortOptions.map(sort => option(sort.label, sort.value)));
    if (model.defaultSort) sortControl.value = model.defaultSort;
    label.append(sortControl);
    if (model.showSortOutsideFilters) {
      sortBar = el("div", "rg-sort-bar");
      sortBar.append(label);
    } else toolbar.append(label);
  }
  const refresh = el("button", "rg-button", "Atualizar");
  refresh.type = "button";
  refresh.dataset.action = "registration-refresh";
  filterDisclosure.append(toolbar);
  const activeFilterNotice = kind === 'notas_fiscais_sefaz' ? el('div', 'rg-source-notice rg-sefaz-active-filters') : null;
  const activeFilterText = activeFilterNotice ? el('span') : null;
  const clearFilters = activeFilterNotice ? el('button', 'rg-button', 'Limpar filtros') : null;
  if (activeFilterNotice) {
    activeFilterNotice.dataset.sefazActiveFilters = '';
    activeFilterNotice.hidden = true;
    activeFilterText.setAttribute('role', 'status');
    clearFilters.type = 'button';
    activeFilterNotice.append(activeFilterText, clearFilters);
  }
  const fiscalLastSuccess = kind === 'notas_fiscais_sefaz' ? el('div', 'rg-sefaz-last-success') : null;
  const fiscalLastSuccessValue = fiscalLastSuccess ? el('strong', 'rg-sefaz-last-success__value', '—') : null;
  if (fiscalLastSuccess) {
    fiscalLastSuccess.dataset.sefazLastSuccess = '';
    fiscalLastSuccess.setAttribute('role', 'status');
    fiscalLastSuccess.setAttribute('aria-live', 'polite');
    const icon = el('span', 'rg-sefaz-last-success__icon', '◷');
    icon.setAttribute('aria-hidden', 'true');
    const copy = el('span', 'rg-sefaz-last-success__copy');
    fiscalLastSuccessValue.dataset.sefazLastSuccessValue = '';
    copy.append(el('span', 'rg-sefaz-last-success__label', 'Última consulta manual bem-sucedida'), fiscalLastSuccessValue);
    fiscalLastSuccess.append(icon, copy);
  }
  const feedback = el("p", "rg-feedback");
  feedback.setAttribute("role", "status");
  const list = el("div", "rg-list");
  list.setAttribute("role", "list");
  const pagination = el("div", "rg-pagination");
  const previous = el("button", "rg-button", "Anterior"); previous.type = "button";
  const pageText = el("span", "", "Página 1");
  const next = el("button", "rg-button", "Próxima"); next.type = "button";
  pagination.append(previous, pageText, next);
  const ddaMetrics = kind === 'dda' ? createDdaGalleryMetrics(doc) : null;
  root.append(header, ...(fiscalLastSuccess ? [fiscalLastSuccess] : []), createShortcut.toolbar, filterDisclosure, ...(activeFilterNotice ? [activeFilterNotice] : []), ...(sortBar ? [sortBar] : []), ...(ddaMetrics ? [ddaMetrics.root] : []), feedback, list, pagination);
  if (kind === 'assetLaunches') {
    const results = el('div', 'rg-launch-results');
    list.before(results); results.append(feedback, sortBar);
  }
  if (model.sourceNotice) {
    const notice = el('p', 'rg-source-notice', model.sourceNotice);
    notice.dataset.sefazCoverage = 'pending';
    list.before(notice);
  }
  doc.body.append(root);
  const descriptionDetail = kind === 'provisionDescription' ? createProvisionDescriptionDetail({
    document: doc, host: root, background: [header, createShortcut.toolbar, filterDisclosure, sortBar, feedback, list, pagination].filter(Boolean),
    loadGroup: (id, options) => data.loadDescriptionGroup(id, options), field, format: displayValue, lineTotal: paymentTotal,
    timeoutMs: descriptionTimeoutMs,
    resolveTrigger: (id, original) => root.querySelector(`[data-action="description-provisions"][data-description-id="${id}"]`) || original,
  }) : null;
  const loadingScreen = createGalleryLoadingScreen({ root, header, label: 'Carregando registros…' });
  const assetReport = ['asset', 'assetLaunches'].includes(kind) ? createAssetReportView({
    document: doc, host: root, background: [...root.children],
    loadReport: (id, options) => data.loadAssetReport(id, options),
    resolveTrigger: (_id, trigger) => root.querySelector(`[data-asset-report-trigger="${trigger?.dataset.registrationReportRow}"]`) || trigger,
  }) : null;
  const searchableFilters = bindSearchableFilterSelects(toolbar);
  const descriptionDeletion = kind === 'provisionDescription'
    && typeof data.previewDeletion === 'function' && typeof data.deleteDescription === 'function' ? {
      preview: id => data.previewDeletion(id),
      remove: (context, options) => runMutation(() => data.deleteDescription(context, options)),
    } : undefined;
  const recordActions = createGalleryRecordActions({
    document: doc, host: root,
    actions: descriptionDeletion ? ['edit', 'delete'] : model.recordActions,
    descriptionDeletion,
    deleteConfirmedVersion: model.deleteConfirmedVersion,
    galleryTitle: model.title,
    getDeletionSummary: row => model.fields.filter(name => !model.computedFields?.[name])
      .map(name => ({ label: name, value: rowFieldValue(row, name) })),
    loadEditor: (id, options) => data.loadEditor(id, options),
    saveEditor: (context, fields, options) => runMutation(() => data.saveEditor(context, fields, options)),
    deleteItem: (id, options) => runMutation(() => data.deleteItem(id, options)),
    onChanged: () => load({ refresh: true }),
  });

  let rows = [];
  let ddaSnapshot = null;
  let page = 1;
  let request = 0;
  let loadController = null;
  let destroyed = false;
  let hasLoaded = false;
  let loadFailed = false;
  let returnFocus = null;
  let attachmentRequest = 0;
  let attachmentLoading = false;
  let attachmentNotice = "";
  let attachmentCountEpoch = 0;
  let attachmentCountWorkers = 0;
  let attachmentCountQueue = [];
  const attachmentCounts = new Map();
  let filterEpoch = 0;
  const filterRequests = new Map();
  const filterErrors = new Map();
  const filterSources = new Map([...filterControls.keys()].map(field => [field, data.getFilterSource?.(field)]).filter(([, source]) => source));
  let pendingMutations = 0;
  let bankController = null;
  let provisionController = null;
  async function startDdaProvision(row) {
    if (destroyed || root.hidden || provisionController || bankController || attachmentLoading || root.getAttribute('aria-busy') === 'true') return;
    const controller = new AbortController();
    provisionController = controller;
    const isCurrent = () => !destroyed && !root.hidden && provisionController === controller && !controller.signal.aborted;
    const syncButtons = () => {
      for (const button of root.querySelectorAll('[data-dda-create-provision]')) button.disabled = Boolean(provisionController);
    };
    syncButtons();
    attachmentNotice = 'Carregando anexos para criar a provisão…'; updateFeedback();
    try {
      const started = await onStartProvision({ itemId: Number(row.id),
        key: registrationRawField(row.fields, 'CHAVE_DDA', model), signal: controller.signal });
      if (!isCurrent()) return;
      if (!started) throw new Error('Transferência não confirmada.');
      hide();
    } catch {
      if (isCurrent()) {
        attachmentNotice = 'Não foi possível iniciar a provisão com os anexos do DDA. Tente novamente.';
        updateFeedback();
      }
    } finally {
      if (provisionController === controller) { provisionController = null; syncButtons(); }
    }
  }
  const paymentConfirmation = kind === 'dda' ? createDdaPaymentConfirmation({ document: doc, host: root, confirmPayment, onStartLaunch, onLaunchStarted: () => hide(),
    onConfirmed: receipt => {
      if (destroyed || root.hidden) return;
      rows = rows.map(row => String(row.id) === String(receipt.itemId) && registrationRawField(row.fields, 'CHAVE_DDA', model) === receipt.key
        ? { ...row, fields: { ...row.fields, PGTO_CONFIRMADO: true, PGTO_CONFIRMADO_EM: receipt.confirmedAt, PGTO_CONFIRMADO_POR: receipt.confirmedBy } } : row);
      ddaSnapshot = { ...ddaSnapshot, rows };
      populateFilters(); render();
    } }) : null;
  let schedulingAllowed = false;
  let scheduleRevision = 0;
  const scheduleEntries = new Map();
  const scheduleDialog = kind === 'dda' && typeof schedulePayment === 'function'
    ? createDdaSchedulingDialog({ document: doc, host: root, request: schedulePayment, device: scheduleDevice, onResult: receipt => {
      scheduleRevision++;
      const id = String(receipt.itemId);
      if (['none', 'rejected', 'cancelled', 'not_sent'].includes(receipt.status)) scheduleEntries.delete(id);
      else scheduleEntries.set(id, receipt);
      populateFilters();
      render();
    } }) : null;

  function scheduleForRow(row) {
    const entry = scheduleEntries.get(String(row.id));
    if (entry?.key !== registrationRawField(row.fields, 'CHAVE_DDA', model)) return null;
    if (!isDdaOpenStatus(fieldValue(row.fields, 'SITUACAO', model))
      || registrationRawField(row.fields, 'DDA_CICLO_AGENDAMENTO', model) === 'PAGO_AGENDADO') return null;
    return entry;
  }

  function scheduleControl(row) {
    const key = registrationRawField(row.fields, 'CHAVE_DDA', model);
    const itemId = Number(row.id);
    const entry = scheduleForRow(row);
    const canFollow = ['pending', 'approval', 'scheduled'].includes(entry?.status);
    if (!schedulingAllowed || !Number.isSafeInteger(itemId) || itemId < 1 || !/^[a-f0-9]{64}$/.test(key || '')) return {};
    const canSchedule = !entry && rowFieldValue(row, 'SITUACAO') === 'Em aberto'
      && /^[0-9]{44}$/.test(registrationRawField(row.fields, 'CODIGO_BARRAS', model) || '')
      && !/^(sim|s|1|true)$/i.test(String(registrationRawField(row.fields, 'BLOQUEADO', model) || '').trim());
    const scheduleNeedsProvision = canSchedule && !ddaLinkId(registrationRawField(row.fields, DDA_PROVISION_FIELD, model));
    return { scheduleEntry: entry, scheduleNeedsProvision, onSchedule: canFollow || (canSchedule && !scheduleNeedsProvision) ? trigger => {
      if (destroyed || root.hidden || bankController || provisionController || paymentConfirmation?.isOpen
        || root.getAttribute('aria-busy') === 'true') return;
      const due = registrationDateKey(registrationRawField(row.fields, 'VENCIMENTO', model));
      scheduleDialog.show({ itemId, key, due, existing: canFollow ? entry : null }, trigger);
    } : undefined };
  }
  const bankReceipt = kind === 'dda' ? createDdaSyncReceipt({ document: doc, host: root,
    format: (row, name) => rowFieldValue(row, name) || '—', onClose: () => refreshShortcut.sync() }) : null;
  const pendingBankReceipts = [];
  let bankReceiptObserver = null;
  function clearPendingBankReceipts() {
    bankReceiptObserver?.disconnect();
    bankReceiptObserver = null;
    pendingBankReceipts.length = 0;
  }
  function presentBankReceipt() {
    if (destroyed || root.hidden || !root.isConnected) { clearPendingBankReceipts(); return; }
    if (!doc.querySelector('[data-dda-sync-result], [data-sefaz-sync-result]')) {
      const next = pendingBankReceipts.shift();
      if (next) bankReceipt.show(...next);
    }
    if (!pendingBankReceipts.length) clearPendingBankReceipts();
    else if (!bankReceiptObserver && doc.defaultView?.MutationObserver) {
      bankReceiptObserver = new doc.defaultView.MutationObserver(presentBankReceipt);
      bankReceiptObserver.observe(doc.body, { childList: true, subtree: true });
    }
  }
  function showBankReceipt(...args) {
    pendingBankReceipts.push(args);
    presentBankReceipt();
  }
  const bankNotice = kind === 'dda' ? el('p', 'rg-dda-sync-notice') : null;
  if (bankNotice) { bankNotice.hidden = true; bankNotice.setAttribute('role', 'status'); header.after(bankNotice); }
  let manualStartedThisVisit=false,manualStarting=false,manualRequestId=null,returnPending=false,returnedForManual=false,bankState=null,lastManualResult=null;
  const formatManualTime=value=>new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(value));
  const formatFiscalDate=value=>new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'America/Sao_Paulo'}).format(new Date(value));
  const formatFiscalClock=value=>new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/Sao_Paulo'}).format(new Date(value));
  function fiscalSummary(state){
    if(!Number.isFinite(state?.lastSuccessfulAt)||!Number.isSafeInteger(state?.lastSuccessfulCreatedCount)||state.lastSuccessfulCreatedCount<0)return '';
    const count=state.lastSuccessfulCreatedCount,created=count===1?'1 novo cadastro':`${count} novos cadastros`;
    return `ÚLTIMA CONSULTA MANUAL CONCLUÍDA EM ${formatFiscalDate(state.lastSuccessfulAt)} no horário ${formatFiscalClock(state.lastSuccessfulAt)} com ${created}.`;
  }
  function showBankNotice(){
    if(!bankNotice||root.hidden)return;
    const latest=(bankState?.latest?.requestId===manualRequestId?bankState.latest:null)||lastManualResult;
    const active=latest&&['starting','queued','running'].includes(latest.status);
    const terminal=latest?.status==='succeeded'||latest?.status==='failed';
    const visible=Boolean((manualStartedThisVisit&&active)||(returnPending&&returnedForManual&&(active||terminal)));
    bankNotice.hidden=!visible;if(!visible)return;
    bankNotice.dataset.state=active?'running':latest.status;
    bankNotice.setAttribute('role',latest?.status==='failed'&&!active?'alert':'status');
    bankNotice.textContent=active?(bankState.notice||'Consultando o Sicoob e atualizando o SharePoint…')
      :`${latest.status==='succeeded'?'ÚLTIMA ATUALIZAÇÃO MANUAL FINALIZADA':'ÚLTIMA ATUALIZAÇÃO MANUAL FALHOU'} EM ${formatManualTime(latest.completedAt)}.`;
  }
  const fiscalNotice = kind === 'notas_fiscais_sefaz' ? el('p', 'rg-source-notice sefaz-sync-progress') : null;
  if (fiscalNotice) { fiscalNotice.hidden=true; fiscalNotice.dataset.sefazSyncProgress=''; fiscalNotice.setAttribute('role','status'); header.after(fiscalNotice); }
  const movementNotice = kind === 'financial_movement' && syncMonitor ? el('p', 'rg-source-notice') : null;
  if (movementNotice) { movementNotice.hidden=true; movementNotice.setAttribute('role','status'); header.after(movementNotice); }
  const depreciationNotice = kind === 'asset' && typeof data.syncDepreciation === 'function'
    ? el('p', 'rg-source-notice') : null;
  const depreciationController = depreciationNotice ? new AbortController() : null;
  if (depreciationNotice) {
    depreciationNotice.hidden = true;
    depreciationNotice.setAttribute('role', 'status');
    header.after(depreciationNotice);
  }

  async function refreshDepreciation() {
    depreciationNotice.hidden = false;
    depreciationNotice.textContent = 'Verificação de depreciação em andamento…';
    try {
      const status = await data.syncDepreciation({ signal: depreciationController.signal });
      if (destroyed) return;
      if (status === 'pending') {
        depreciationNotice.textContent = 'Solicitação recebida. Toque em sincronizar para verificar o andamento.';
        return;
      }
      const loaded = root.hidden || await load({ refresh: true, preserveRowsOnError: true });
      if (destroyed) return;
      const message = {
        completed: 'Depreciação concluída.',
        empty: 'Nenhum imobilizado com depreciação pendente para a data de hoje.',
        failed: 'O fluxo de depreciação não concluiu. Sincronize novamente para tentar retomar.',
      }[status];
      depreciationNotice.textContent = message + (loaded === false ? ' A galeria ainda exibe a última leitura disponível.' : '');
    } catch {
      if (destroyed) return;
      depreciationNotice.textContent = 'Não foi possível confirmar a solicitação de depreciação. Tente sincronizar novamente.';
      if (!root.hidden) await load({ refresh: true, preserveRowsOnError: true });
    }
  }

  async function manualRefresh() {
    if (depreciationNotice) return refreshDepreciation();
    if (movementNotice) {
      try { await syncMonitor.start(); }
      catch { movementNotice.hidden=false; movementNotice.textContent='Não foi possível iniciar a sincronização. Tente novamente.'; }
      return;
    }
    if (kind === 'notas_fiscais_sefaz') {
      try {
        if (!syncMonitor) throw Error('A consulta fiscal está indisponível nesta versão. Atualize o aplicativo e tente novamente.');
        await syncMonitor.start();
      } catch (error) {
        if (!destroyed && !root.hidden) { fiscalNotice.hidden=false; fiscalNotice.setAttribute('role','alert'); fiscalNotice.textContent=String(error?.message || 'Não foi possível iniciar a consulta fiscal.'); }
      }
      return;
    }
    if (kind !== 'dda') return load({ refresh: true });
    if(syncMonitor){
      manualStarting=true;returnPending=false;returnedForManual=false;lastManualResult=null;manualRequestId=null;
      try{await syncMonitor.start();}
      catch(error){if(!manualRequestId)manualStartedThisVisit=false;showBankReceipt({status:'failed',message:String(error?.message||'Não foi possível iniciar a consulta.')},[],refresh);}
      finally{manualStarting=false;}
      return;
    }
    const controller = bankController = new AbortController();
    const current = () => !controller.signal.aborted && bankController === controller && !destroyed && !root.hidden;
    const notice = (text, state = 'running') => { if (current()) {
      bankNotice.hidden = false; bankNotice.textContent = text; bankNotice.dataset.state = state;
      bankNotice.setAttribute('role', state === 'failed' || state === 'partial' ? 'alert' : 'status');
    } };
    notice('Solicitando atualização ao Sicoob…');
    try {
      if (typeof refreshBank !== 'function') throw new Error('A consulta bancária está indisponível nesta versão.');
      const result = await refreshBank({ signal: controller.signal, onStatus: notice });
      if (!current()) return;
      if (result?.status !== 'succeeded') throw new Error('A consulta bancária não foi confirmada.');
      notice('Consulta ao Sicoob concluída. Carregando a lista do SharePoint…');
      const loaded = await load({ refresh: true, preserveRowsOnError: true });
      const message = loaded === false ? 'O Sicoob foi consultado, mas não foi possível recarregar a galeria. Os cartões continuam mostrando a última leitura disponível. Tente sincronizar novamente.'
        : 'Sicoob e SharePoint atualizados.' + (Number.isInteger(result.created) ? ` ${result.created} novo(s) DDA(s).` : '');
      notice(message, loaded === false ? 'partial' : 'succeeded');
      if (current()) showBankReceipt(loaded === false ? { ...result, status: 'partial', message } : result, loaded === false ? [] : rows, refresh);
    } catch (error) {
      const message = 'Não foi possível concluir a atualização do Sicoob. Os dados exibidos são da última consulta disponível. '
        + (error?.name === 'AbortError' ? 'A conexão demorou demais. Tente novamente.' : String(error?.message || 'Tente novamente.'));
      notice(message, 'failed');
      if (current()) showBankReceipt({ status: 'failed', message }, [], refresh);
    } finally { if (bankController === controller) bankController = null; }
  }
  const refreshShortcut = attachGalleryRefreshButton({ document: doc, root, container: createShortcut.toolbar, header, button: refresh,
    onRefresh: manualRefresh,
    isAvailable: () => !destroyed && !attachmentLoading && !pendingMutations && !syncMonitor?.running });
  if (depreciationNotice) {
    refresh.title = 'Sincronizar e processar depreciações pendentes';
    refresh.setAttribute('aria-label', refresh.title);
  }
  let movementWasRunning=Boolean(syncMonitor?.running);
  const unsubscribeMovements=movementNotice?syncMonitor.subscribe(state=>{
    if(destroyed)return;
    movementNotice.textContent=state.notice||'';movementNotice.hidden=!movementNotice.textContent;
    if(movementWasRunning&&!state.running&&!root.hidden)void load({refresh:true,preserveRowsOnError:true});
    movementWasRunning=state.running;refreshShortcut.sync();
  }):null;
  let managedWasRunning=Boolean(syncMonitor?.running);
  const unsubscribeBank=kind==='dda'&&syncMonitor?syncMonitor.subscribe(state=>{
    if(destroyed)return;
    bankState=state;
    if(manualStarting&&!manualRequestId&&state.latest?.requestId){manualRequestId=state.latest.requestId;manualStartedThisVisit=true;}
    if((manualStartedThisVisit||returnPending)&&state.latest?.requestId===manualRequestId&&(state.latest.status==='succeeded'||state.latest.status==='failed'))lastManualResult=state.latest;
    showBankNotice();
    if(managedWasRunning&&!state.running&&!root.hidden)void load({refresh:true,preserveRowsOnError:true});
    managedWasRunning=state.running;refreshShortcut.sync();
  }):null;
  let fiscalWasRunning=Boolean(syncMonitor?.running);
  const unsubscribeFiscal=fiscalNotice && syncMonitor ? syncMonitor.subscribe(state=>{
    if (destroyed) return;
    const progress=state.notice || (Number.isFinite(state.nextAllowedAt) ? `Próxima tentativa a partir de ${formatManualTime(state.nextAllowedAt)}.` : '');
    const text=state.running
      ? `Consulta manual em andamento.\n${progress}\nO servidor continuará automaticamente. O botão será liberado ao concluir.`
      : state.notice || fiscalSummary(state);
    fiscalNotice.hidden=!text;
    fiscalNotice.textContent=text;
    fiscalNotice.setAttribute('role',state.notice && !state.running ? 'alert' : 'status');
    refresh.title=state.running ? 'Consulta fiscal em andamento; aguardando conclusão automática' : 'Consultar NF-e, CT-e e NFS-e nacional';
    refresh.setAttribute('aria-label',refresh.title);
    fiscalLastSuccessValue.textContent=Number.isFinite(state.lastSuccessfulAt) ? formatManualTime(state.lastSuccessfulAt) : '—';
    if (fiscalWasRunning && !state.running && !root.hidden) void load({refresh:true,preserveRowsOnError:true});
    fiscalWasRunning=state.running; refreshShortcut.sync();
  }) : null;
  if (fiscalNotice && !syncMonitor) { refresh.title='Consultar NF-e, CT-e e NFS-e nacional'; refresh.setAttribute('aria-label',refresh.title); }
  if (kind === 'dda') { refresh.title = 'Consultar Sicoob e sincronizar SharePoint'; refresh.setAttribute('aria-label', refresh.title); }
  if (kind === 'provisionDescription' || kind === 'dda') {
    const searchWrap = el('div', 'rg-provision-search');
    search.before(searchWrap); searchWrap.append(provisionDescriptionIcon(doc, 'search'), search);
    const filter = createShortcut.toolbar.querySelector('.gallery-filter-button');
    filter.replaceChildren(provisionDescriptionIcon(doc, 'filter'), el('span', '', 'Filtros'));
  }
  async function runMutation(operation) {
    pendingMutations++; refreshShortcut.sync();
    try { return await createShortcut.runMutation(operation); }
    finally { pendingMutations--; refreshShortcut.sync(); }
  }

  function fieldLabel(field) {
    return model.fieldLabels?.[field] || ({ TIPOHOMOLOGACAO: "Tipo de homologação", PESSOARELACIONADA: "Pessoa relacionada", TIPODOCUMENTO: "Tipo de documento", STATUS: "Status", FILIAL: "Filial", IMOVEL: "Imóvel", ETAPA: "Etapa", TIPOMARCO: "Tipo marco", ID: "ID", IMOBILIZADO: "Imobilizado", FORNECEDOR: "Fornecedor", DEPRECIAR: "Depreciar", "INFORMAÇÕES CLIMÁTICAS": "Informações climáticas", TIPO: "Tipo" })[field] || field;
  }

  function rowFieldValue(row, field) {
    if (field === "ID") return String(row.id || "");
    if (kind === 'financial_movement' && field === 'DESCRICAO') {
      const description = fieldValue(row.fields, field, model);
      return financialMovementType(description, isImportedFinancialMovement(row.fields) ? 'Pagamento' : description.split('|')[0].trim());
    }
    if (model.nativeCard && ["Criado por", "Modificado por"].includes(field)) return documentAuthorValue(row, field);
    if (kind === 'dda' && field === 'SITUACAO') {
      const status = fieldValue(row.fields, field, model);
      if (status !== DDA_REFUSED_STATUS
        && String(registrationRawField(row.fields, 'DDA_CICLO_AGENDAMENTO', model) ?? '').trim() === 'PAGO_AGENDADO') return 'Pago';
      const schedule = scheduleForRow(row);
      if (schedule?.status === 'scheduled') return 'Agendado';
      if (schedule?.status === 'effective') return 'Pago';
      return status;
    }
    if (kind === 'provisionDescription' && field === 'STATUS') {
      const status = fieldValue(row.fields, field, model);
      // Legacy parents have an empty textual STATUS; execution dates provide
      // their display/filter value only, without adding it to a saved draft.
      return status.trim() ? status : provisionExecuted(row) ? 'PAGAMENTO EFETUADO' : 'PAGAMENTO PREVISTO';
    }
    return fieldValue(row.fields, field, model);
  }

  function provisionExecuted(row) {
    return ['DATAPGTOEFETUADO', 'DATAEXECUCAOAGENDAMENTO'].some(field => valueText(registrationRawField(row.fields, field, model)).trim());
  }

  function retainProvisionStatusFilter(field, control, value) {
    if (kind !== 'provisionDescription' || field !== 'STATUS' || !value || [...control.options].some(option => option.value === value)) return;
    // Retain the requested default/current filter when its source no longer
    // offers it. This disabled entry is not an editable SharePoint choice.
    const retained = option(`${value} (sem opção cadastrada)`, value);
    retained.disabled = true;
    control.prepend(retained);
  }

  function documentAuthorValue(row, field) {
    const identity = field === "Criado por" ? row?.createdBy : row?.lastModifiedBy;
    const name = identityText(identity);
    if (usefulPersonName(name)) return name;
    const stored = fieldValue(row.fields, field, model);
    if (usefulPersonName(stored)) return stored;
    return stored || identity ? "Usuário não identificado" : "";
  }

  function attachmentCountLabel(row) {
    const current = attachmentCounts.get(String(row.id));
    if (kind === 'provisionDescription' && current?.state === 'ready') return `${current.count} ${current.count === 1 ? "anexo" : "anexos"}`;
    const known = knownAttachmentCount(row);
    if (known != null) return `${known} ${known === 1 ? "anexo" : "anexos"}`;
    if (typeof data.listAttachments !== "function") return "Quantidade indisponível";
    if (current?.state === "ready") return `${current.count} ${current.count === 1 ? "anexo" : "anexos"}`;
    if (current?.state === "error") return "Quantidade indisponível";
    return "Contando anexos…";
  }

  function provisionAttachmentState(row) {
    const known = knownAttachmentCount(row);
    const cached = attachmentCounts.get(String(row.id));
    const count = cached?.state === 'ready' ? cached.count : known;
    return count == null ? 'unknown' : count > 0 ? 'present' : 'empty';
  }

  function requestAttachmentCounts(visibleRows) {
    if (!model.showAttachments && !model.showPdfAttachments) return;
    for (const row of visibleRows) {
      const count = knownAttachmentCount(row);
      if (row.hasAttachments === false || (model.showPdfAttachments ? count === 0 : count != null)) continue;
      const id = String(row.id);
      if (attachmentCounts.has(id)) continue;
      attachmentCounts.set(id, { state: "loading" });
      const epoch = attachmentCountEpoch;
      if (typeof data.listAttachments !== "function") {
        attachmentCounts.set(id, { state: "error" });
        continue;
      }
      attachmentCountQueue.push({ row, id, epoch });
    }
    pumpAttachmentCountQueue();
  }

  function pumpAttachmentCountQueue() {
    while (!destroyed && attachmentCountWorkers < 4 && attachmentCountQueue.length) {
      const { row, id, epoch } = attachmentCountQueue.shift();
      attachmentCountWorkers += 1;
      void Promise.resolve().then(() => data.listAttachments(row.id, { refresh: true })).then(items => {
        if (destroyed || epoch !== attachmentCountEpoch) return;
        if ((model.showPdfAttachments || ['provisionDescription', 'taxGuides'].includes(kind)) && !Array.isArray(items)) throw new Error('Consulta de anexos incompleta.');
        const attachments = Array.isArray(items) ? items : [];
        attachmentCounts.set(id, { state: "ready", count: attachments.length,
          hasPdf: model.showPdfAttachments && attachments.some(isPdfAttachment) });
        if (!root.hidden) refreshAttachmentCount(row);
      }).catch(() => {
        if (destroyed || epoch !== attachmentCountEpoch) return;
        attachmentCounts.set(id, { state: "error" });
        if (!root.hidden) refreshAttachmentCount(row);
      }).finally(() => {
        attachmentCountWorkers -= 1;
        pumpAttachmentCountQueue();
      });
    }
  }

  function refreshAttachmentCount(row) {
    if (model.showPdfAttachments) {
      const card = [...list.children].find(node => node.dataset.registrationRow === String(row.id));
      const actions = card?.querySelector(".gallery-record-actions");
      if (actions) appendPdfAction(row, actions);
      if (attachmentCounts.get(String(row.id))?.state === "error") updateFeedback();
      return;
    }
    if (kind !== "workDiary") { render(); return; }
    // Background counts must not replace the disclosure or interrupt its focus.
    const card = [...list.children].find(node => node.dataset.registrationRow === String(row.id));
    const rail = card?.querySelector(".rg-row-file");
    if (!rail) return;
    const label = attachmentCountLabel(row);
    rail.querySelector(".rg-row-file__count").textContent = label;
    if (rail.tagName === "BUTTON") rail.setAttribute("aria-label", `Abrir anexos d${model.recordArticle || "o"} ${model.recordLabel || "documento"} ${row.id}: ${label}`);
  }

  function appendPdfAction(row, actions) {
    if (!model.showPdfAttachments || !attachmentCounts.get(String(row.id))?.hasPdf
      || actions.querySelector('[data-action="registration-pdf"]')) return;
    const button = el("button", "gallery-record-action rg-record-pdf");
    button.type = "button";
    button.dataset.action = "registration-pdf";
    button.setAttribute("aria-label", "Abrir PDF do item de ID " + row.id);
    button.title = button.getAttribute("aria-label");
    button.innerHTML = PDF_ATTACHMENT_ICON;
    button.disabled = attachmentLoading;
    button.addEventListener("click", () => { void openAttachments(row); });
    actions.prepend(button);
  }

  function appendDocumentDetail(details, field, label, value, className = "", icon = "") {
    if (!value) return null;
    const pair = el("div", `rg-detail${className ? ` ${className}` : ""}`);
    pair.dataset.field = field;
    if (icon) {
      const symbol = el("span", "rg-detail__icon", icon);
      symbol.setAttribute("aria-hidden", "true");
      pair.append(symbol);
    }
    pair.append(el("dt", "", label), el("dd", "", value));
    details.append(pair);
    return pair;
  }

  function renderDocumentDetails(container, row, primary) {
    const heading = el("div", "rg-document-heading");
    heading.append(el("strong", "rg-row-title", primary), el("span", "rg-document-id", `ID ${row.id}`));
    container.append(heading);

    const details = el("dl", "rg-details rg-document-table");
    const dateGroup = el("div", "rg-document-dates");
    dateGroup.setAttribute("role", "group");
    dateGroup.setAttribute("aria-label", "Datas do documento");
    const datesTitle = el("strong", "rg-document-dates-title", "DATAS");
    const datesTitleIcon = el("span", "rg-document-dates-title-icon", "▣");
    datesTitleIcon.setAttribute("aria-hidden", "true");
    datesTitle.prepend(datesTitleIcon);
    dateGroup.append(datesTitle);
    const dates = el("dl", "rg-document-date-grid");
    for (const [field, label, className] of [
      ["DATA", "DATA", ""],
      ["DATAVALIDADE", "DATA DE VALIDADE", ""],
      ["DATASUBMETIDO", "DATA SUBMETIDO", ""],
      ["Criado", "CRIADO EM", "rg-document-date--created"],
      ["Modificado", "MODIFICADO EM", "rg-document-date--modified"],
    ]) {
      const value = fieldValue(row.fields, field, model);
      if (!value) continue;
      const pair = el("div", `rg-detail rg-document-date${className ? ` ${className}` : ""}`);
      pair.dataset.field = field;
      const symbol = el("span", "rg-detail__icon", "▣");
      symbol.setAttribute("aria-hidden", "true");
      pair.append(symbol, el("dt", "", label), el("dd", "", value));
      dates.append(pair);
    }
    dateGroup.append(dates);
    if (dates.childElementCount) details.append(dateGroup);

    const status = fieldValue(row.fields, "STATUS", model);
    if (status) {
      const normalizedStatus = normalizedFieldName(status);
      const statusClass = normalizedStatus.includes("submetido") && !normalizedStatus.includes("naosubmetido")
        ? "rg-document-status--submitted"
        : normalizedStatus.includes("pendente") ? "rg-document-status--pending" : "";
      const pair = appendDocumentDetail(details, "STATUS", "STATUS", status, "rg-document-status-cell", statusClass === "rg-document-status--submitted" ? "✓" : "!");
      pair.classList.add(statusClass || "rg-document-status--other");
      const value = pair.querySelector("dd");
      value.replaceChildren(el("strong", `rg-document-status${statusClass ? ` ${statusClass}` : ""}`, status));
    }

    const branch = fieldValue(row.fields, "FILIAL", model);
    const property = fieldValue(row.fields, "IMOVEL", model);
    appendDocumentDetail(details, "FILIAL", "FILIAL", [branch, property ? `(${property})` : ""].filter(Boolean).join(" "), "", "▥");
    for (const [field, label, icon] of [
      ["TIPODOCUMENTO", "TIPO DE DOCUMENTO", "▤"],
      ["TIPOHOMOLOGACAO", "TIPO DE HOMOLOGAÇÃO", "▤"],
      ["ETAPA", "ETAPA", "▦"],
      ["TIPOMARCO", "TIPO MARCO", "▦"],
    ]) appendDocumentDetail(details, field, label, fieldValue(row.fields, field, model), "", icon);

    for (const [field, label] of [["Criado por", "CRIADO POR"], ["Modificado por", "MODIFICADO POR"]]) {
      appendDocumentDetail(details, field, label, documentAuthorValue(row, field), field === "Modificado por" ? "rg-detail--wide" : "", field === "Criado por" ? "♙" : "✎");
    }
    appendDocumentDetail(details, "OBS", "OBS", fieldValue(row.fields, "OBS", model), "rg-detail--observation", "▧");
    container.append(details);
  }

  function renderNativeDetails(container, row, primary, primaryField = model.fields[0]) {
    const heading = el("div", "rg-document-heading");
    heading.append(el("strong", "rg-row-title", primary), el("span", "rg-document-id", `ID ${row.id}`));
    container.append(heading);
    const details = el("dl", "rg-details");
    const fiscalType = kind === 'notas_fiscais_sefaz' ? fiscalDocumentType(row.fields) : '';
    const pdfLabel = {'CT-e':'DACTE','NFS-e':'DANFSe'}[fiscalType] || 'DANFE';
    const fiscalLabel = field => kind === 'notas_fiscais_sefaz' ? ({DANFE_URL: `${pdfLabel} PDF`, XML_URL: fiscalType ? `XML da ${fiscalType}` : 'XML fiscal', ULTIMO_DOCUMENTO_URL: 'Último documento fiscal'}[field] || fieldLabel(field)) : fieldLabel(field);
    const fiscalSections = kind === 'notas_fiscais_sefaz' ? [
      { id: 'notes', label: 'Observações e informações ao fisco', fields: ['OBSERVACOES_NOTA', 'INFORMACOES_FISCO'] },
      { id: 'operation', label: fiscalType === 'NFS-e' ? 'Serviço e tomador' : fiscalType === 'CT-e' ? 'Transporte e tomador' : 'Operação e destinatário', fields: ['NATUREZA_OPERACAO', 'DESTINATARIO', 'CNPJ_DESTINATARIO', 'VALOR_PRODUTOS', 'TOMADOR', 'CNPJ_TOMADOR', 'PAPEL_EMPRESA', 'DESCRICAO_SERVICO', 'MUNICIPIO_PRESTACAO', 'CODIGO_SERVICO', 'VALOR_SERVICOS'] },
      { id: 'taxes', label: 'Tributos e encargos', fields: ['ICMS', 'IPI', 'ISS', 'FRETE', 'SEGURO', 'OUTRAS_DESPESAS', 'STATUS_RETENCOES', ...Object.keys(SEFAZ_RETENTION_FIELDS)] },
    ].map(section => {
      const disclosure = el('details', 'rg-fiscal-section');
      disclosure.dataset.fiscalSection = section.id;
      disclosure.append(el('summary', 'rg-fiscal-section__summary', section.label));
      const content = el('dl', 'rg-details rg-fiscal-section__content');
      disclosure.append(content);
      return { ...section, disclosure, content };
    }) : [];
    for (const field of model.fields) {
      if (field === "ID" || field === primaryField) continue;
      const visibility = model.fieldVisibility?.[field];
      if (visibility) {
        const selector = valueText(registrationRawField(row.fields, visibility.field, model));
        if (visibility.equals && selector !== visibility.equals || visibility.includes && !visibility.includes.includes(selector)) continue;
      }
      const value = rowFieldValue(row, field);
      const absentCompleteNote = kind === 'notas_fiscais_sefaz' && ['OBSERVACOES_NOTA', 'INFORMACOES_FISCO'].includes(field)
        && registrationRawField(row.fields, 'STATUS_IMPORTACAO', model) === 'XML_COMPLETO';
      const absentAnalyzedRetention = kind === 'notas_fiscais_sefaz' && Object.hasOwn(SEFAZ_RETENTION_FIELDS, field)
        && registrationRawField(row.fields, 'STATUS_IMPORTACAO', model) === 'XML_COMPLETO'
        && ['RETENCAO_INFORMADA_XML', 'NAO_INFORMADA_XML'].includes(registrationRawField(row.fields, 'STATUS_RETENCOES', model));
      const zeroRetention = kind === 'notas_fiscais_sefaz' && Object.hasOwn(SEFAZ_RETENTION_FIELDS, field)
        && isZeroFiscalValue(registrationRawField(row.fields, field, model));
      const target = fiscalSections.find(section => section.fields.includes(field))?.content || details;
      const pair = appendDocumentDetail(target, field, fiscalLabel(field), zeroRetention ? '-' : value || (absentCompleteNote ? 'Não consta na nota' : absentAnalyzedRetention ? '-' : model.emptyValue));
      if (pair && value && model.fieldTypes?.[field] === 'url') {
        const link = el('a', 'rg-document-link', `Abrir ${fiscalLabel(field)}`);
        link.href = value;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        if (typeof data.downloadDocument === 'function' && typeof openMediaCollection === 'function') {
          link.addEventListener('click', event => {
            event.preventDefault();
            if (destroyed || root.hidden) return;
            const current = ++attachmentRequest;
            let fileName = new URL(value).pathname.split('/').at(-1) || 'documento';
            try { fileName = decodeURIComponent(fileName); } catch { /* Retain the encoded real file name. */ }
            const isCurrent = () => !destroyed && !root.hidden && current === attachmentRequest;
            const failed = () => { if (isCurrent()) { attachmentNotice = 'Não foi possível abrir o documento. Tente novamente.'; updateFeedback(); } };
            try {
              const original = { fileName, source: options => data.downloadDocument(value, options) };
              if (kind === 'notas_fiscais_sefaz' && field === 'DANFE_URL'
                && typeof data.listAttachments === 'function' && typeof data.downloadAttachment === 'function') {
                void (async () => {
                  // Corrections can arrive after the gallery snapshot. Read this
                  // invoice's current attachments each time its PDF is opened.
                  const attachments = await data.listAttachments(row.id, { refresh: true });
                  if (!isCurrent()) return;
                  if (!Array.isArray(attachments)) throw new Error('Consulta de anexos incompleta.');
                  const seen = new Set([fileName.toLowerCase()]);
                  const others = attachments.filter(item => {
                    const key = String(item?.fileName || '').toLowerCase();
                    if (!key || seen.has(key)) return false;
                    seen.add(key); return true;
                  }).sort((a, b) => Number(/^CCe-.*\.pdf$/i.test(b.fileName)) - Number(/^CCe-.*\.pdf$/i.test(a.fileName))
                    || a.fileName.localeCompare(b.fileName, 'pt-BR', { numeric: true }));
                  await openMediaCollection([original, ...others.map(item => ({
                    fileName: item.fileName,
                    source: options => data.downloadAttachment(row.id, item.fileName, options),
                  }))]);
                })().catch(failed);
              } else void Promise.resolve(openMediaCollection([original])).catch(failed);
            } catch { failed(); }
          });
        }
        pair.querySelector('dd').replaceChildren(link);
      }
      const calculation = model.computedFields?.[field];
      if (pair && calculation) {
        const tone = computedValue(row.fields, calculation, model)?.tone;
        if (tone) pair.dataset.tone = tone;
      }
      if (pair && kind === "supplier" && field === "STATUS") {
        const status = value.trim().toUpperCase();
        if (status === "ATIVO") pair.dataset.tone = "success";
        if (status === "INATIVO") pair.dataset.tone = "danger";
      }
    }
    container.append(details);
    for (const section of fiscalSections) container.append(section.disclosure);
  }

  function filterSelections() {
    return Object.fromEntries([...filterControls].map(([field, control]) => [field, control.multiple ? [...control.selectedOptions].map(option => option.value).filter(Boolean) : control.value]));
  }

  async function populateCatalogFilter(field, { refresh = false } = {}) {
    const source = filterSources.get(field), control = filterControls.get(field);
    const current = (filterRequests.get(field) || 0) + 1;
    filterRequests.set(field, current);
    const epoch = filterEpoch, filters = filterSelections(), selectedValue = control.value;
    const selectedLabel = control.selectedOptions[0]?.textContent || selectedValue;
    const policy = data.getFilterPolicy?.(field);
    const fixedValue = policy?.disabled === true ? policy.defaultValue || "" : "";
    const desiredValue = fixedValue || (!hasLoaded ? policy?.defaultValue || model.defaultFilters?.[field] || selectedValue : selectedValue);
    filterErrors.delete(field);
    if (source.disabledUntil?.some(parent => !filters[parent])) {
      control.replaceChildren(option("Selecione o filtro anterior", ""));
      control.disabled = true;
      control.removeAttribute("aria-busy");
      return;
    }
    // Closing while the request is pending must not turn the selected STATUS
    // into Todos when the same gallery reopens and rejects the old response.
    control.replaceChildren(option("Carregando…", desiredValue));
    control.disabled = true;
    control.setAttribute("aria-busy", "true");
    try {
      if (typeof data.loadFilterOptions !== "function") throw new Error("Fonte de filtro indisponível.");
      const options = await data.loadFilterOptions(field, { filters, refresh });
      if (destroyed || root.hidden || !root.isConnected || epoch !== filterEpoch || current !== filterRequests.get(field)) return;
      if (!Array.isArray(options)) throw new Error("Opções do filtro indisponíveis.");
      control.replaceChildren(option("Todos", ""), ...options.map(item => option(item.label, String(item.value))));
      if (fixedValue && !options.some(item => String(item.value) === fixedValue)) control.append(option(fixedValue, fixedValue));
      retainProvisionStatusFilter(field, control, desiredValue);
      if (desiredValue && ![...control.options].some(item => item.value === desiredValue)) control.append(option(selectedLabel || desiredValue, desiredValue));
      control.value = fixedValue || ([...control.options].some(item => item.value === desiredValue) ? desiredValue : "");
      control.disabled = policy?.disabled === true;
    } catch {
      if (destroyed || root.hidden || !root.isConnected || epoch !== filterEpoch || current !== filterRequests.get(field)) return;
      control.replaceChildren(option("Indisponível", desiredValue));
      if (refresh && selectedValue && selectedValue !== fixedValue) {
        control.append(option(selectedLabel, selectedValue));
        control.value = selectedValue;
      }
      control.disabled = true;
      filterErrors.set(field, `Filtro ${fieldLabel(field)} indisponível. Tente atualizar.`);
    } finally {
      if (!destroyed && !root.hidden && root.isConnected && epoch === filterEpoch && current === filterRequests.get(field)) {
        control.removeAttribute("aria-busy");
      }
    }
  }

  function populateFilters() {
    for (const [field, control] of filterControls) {
      if (filterSources.has(field) || model.dateFilterFields?.includes(field)) continue;
      const selectedValue = control.multiple ? [...control.selectedOptions].map(option => option.value) : control.value;
      const values = [...new Set([...(model.filterChoices?.[field] || []), ...rows.flatMap(row => {
        const value = rowFieldValue(row, field);
        return model.substringFilters?.includes(field) ? value.split(/;|\r?\n|,\s*|\s+\|\s+/).map(part => part.trim()) : [value];
      }).filter(Boolean)])];
      for (const selected of [].concat(selectedValue)) if (selected && !values.includes(selected)) values.push(selected);
      values.sort((left, right) => field === "ID"
        ? Number(right) - Number(left)
        : left.localeCompare(right, "pt-BR", { sensitivity: "base", numeric: true }));
      control.replaceChildren(option("Todos", ""), ...values.map(value =>
        option(kind === 'dda' && field === 'SITUACAO' && value === DDA_REFUSED_STATUS ? 'Recusados' : value, value)));
      if (!hasLoaded) retainProvisionStatusFilter(field, control, model.defaultFilters?.[field]);
      if (control.multiple) {
        const selected = !hasLoaded ? model.defaultFilters?.[field] || [] : selectedValue;
        for (const option of control.options) option.selected = selected.includes(option.value);
        continue;
      }
      control.value = !hasLoaded && [...control.options].some(option => option.value === model.defaultFilters?.[field]) ? model.defaultFilters[field]
        : values.includes(selectedValue) ? selectedValue : "";
    }
  }

  async function populateCatalogFilters(fields, options) {
    const pending = new Set(fields), epoch = filterEpoch;
    for (const field of pending) {
      const control = filterControls.get(field);
      control.disabled = true;
      control.setAttribute("aria-busy", "true");
    }
    while (pending.size && !destroyed && !root.hidden && root.isConnected && epoch === filterEpoch) {
      const ready = [...pending].filter(field => ![...(filterSources.get(field).dependsOn || []), ...(filterSources.get(field).disabledUntil || [])].some(parent => pending.has(parent)));
      if (!ready.length) throw new Error("Não foi possível resolver as dependências dos filtros.");
      await Promise.all(ready.map(field => populateCatalogFilter(field, options)));
      for (const field of ready) pending.delete(field);
    }
  }

  async function refreshDependentFilters(parent) {
    const affected = new Set();
    let parents = [parent];
    while (parents.length) {
      const next = [];
      for (const [field, source] of filterSources) {
        if (affected.has(field) || ![...(source.dependsOn || []), ...(source.disabledUntil || [])].some(dependency => parents.includes(dependency))) continue;
        affected.add(field);
        filterControls.get(field).value = "";
        next.push(field);
      }
      parents = next;
    }
    const pending = populateCatalogFilters([...affected]);
    render();
    await pending;
    if (!destroyed && !root.hidden) render();
  }

  function filteredRows() {
    const query = committedSearch.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const filtered = rows.filter(row => {
      if (kind === 'provisionDescription' && filterControls.get('STATUS').value === model.defaultFilters.STATUS && provisionExecuted(row)) return false;
      if (kind === 'dda' && rowFieldValue(row, 'SITUACAO') === DDA_REFUSED_STATUS
        && filterControls.get('SITUACAO').value !== DDA_REFUSED_STATUS) return false;
      for (const [field, control] of filterControls) {
        if (control.multiple) {
          const selected = [...control.selectedOptions].map(option => option.value).filter(Boolean);
          if (selected.length && !selected.includes(rowFieldValue(row, field))) return false;
          continue;
        }
        if (!control.value) continue;
        if (model.dateFilterFields?.includes(field)) {
          if (registrationDateKey(valueText(registrationRawField(row.fields, field, model))) !== control.value) return false;
          continue;
        }
        const value = rowFieldValue(row, field);
        if (kind === 'dda' && field === 'SITUACAO' && control.value === 'Em aberto') {
          if (!isDdaOpenStatus(value)) return false;
        } else if (model.substringFilters?.includes(field)) {
          if (!value.toLocaleLowerCase("pt-BR").includes(control.value.toLocaleLowerCase("pt-BR"))) return false;
        } else if (value !== control.value) return false;
      }
      if (model.dateRangeField) {
        const date = registrationDateKey(valueText(registrationRawField(row.fields, model.dateRangeField, model)));
        const start = dateBounds.get("start").value, end = dateBounds.get("end").value;
        const applyRange = model.dateRangeBothRequired ? start && end : start || end;
        if (applyRange && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || start && date < start || end && date > end)) return false;
      }
      if (!query) return true;
      const searchFields = new Set([...model.fields, ...(model.filterFields || [])]);
      const searchable = [row.id, ...[...searchFields].map(field => rowFieldValue(row, field))];
      if (kind === 'financial_movement') searchable.push(fieldValue(row.fields, 'DESCRICAO', model));
      return matchesGallerySearch(query, searchable);
    });
    return sortRegistrationRows(filtered, model, model.sortOptions?.find(sort => sort.value === sortControl.value));
  }

  function render() {
    if (destroyed) return;
    if (activeFilterNotice) {
      const active = [...filterControls].filter(([, control]) => control.value)
        .map(([field, control]) => `${fieldLabel(field)}: ${control.selectedOptions[0]?.textContent || control.value}`);
      for (const [bound, control] of dateBounds) if (control.value) {
        const [year, month, day] = control.value.split('-');
        active.push(`${bound === 'start' ? 'Data inicial' : 'Data final'}: ${day}/${month}/${year}`);
      }
      activeFilterNotice.hidden = !active.length;
      activeFilterText.textContent = active.length ? `Filtros ativos — ${active.join('; ')}` : '';
    }
    ddaMetrics?.update(ddaSnapshot, { stale: loadFailed });
    createShortcut.sync();
    refreshShortcut.sync();
    const filtered = filteredRows();
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    page = Math.min(page, pages);
    list.replaceChildren();
    const visibleRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    for (const row of visibleRows) {
      const card = el("article", model.nativeCard ? "rg-row rg-row--native" : model.showAttachments ? "rg-row rg-row--documents rg-row--document" : "rg-row");
      card.dataset.registrationRow = row.id;
      if (kind === 'presenceDescriptions' && fieldValue(row.fields, 'PRESENCA', model).trim().toLocaleUpperCase('pt-BR') === 'AUSENTE') card.classList.add('rg-row--presence-absent');
      if (kind === 'workDiary') card.classList.add('rg-row--work-diary');
      if (kind === 'asset') card.classList.add('rg-row--asset');
      if (kind === 'assetLaunches') card.classList.add('rg-row--asset-launch');
      if (kind === 'dda') card.classList.add('rg-row--dda');
      if (kind === 'provisionDescription') card.classList.add('rg-row--provision-description');
      card.setAttribute("role", "listitem");
      const bankMovement = kind === 'financial_movement' && isImportedFinancialMovement(row.fields);
      const primary = bankMovement ? financialMovementRecipient(row.fields)
        : fieldValue(row.fields, model.fields[0], model) || model.emptyValue || `ID ${row.id}`;
      if (model.showAttachments) {
        const layout = el("div", "rg-row-layout");
        const attachmentState = ['provisionDescription', 'taxGuides'].includes(kind) ? provisionAttachmentState(row) : null;
        const emptyAttachments = attachmentState ? attachmentState === 'empty' : row.hasAttachments === false;
        const fileRail = el(emptyAttachments ? "aside" : "button", "rg-row-file");
        if (attachmentState) {
          fileRail.dataset.attachmentState = attachmentState;
          const symbol = el('span', 'rg-provision-file-icon');
          symbol.append(provisionDescriptionIcon(doc, attachmentState === 'present' ? 'document' : attachmentState === 'empty' ? 'close' : 'clock'));
          fileRail.append(symbol);
        }
        if (!emptyAttachments) {
          const countLabel = attachmentCountLabel(row);
          fileRail.type = "button";
          fileRail.dataset.action = "registration-attachments";
          fileRail.setAttribute("aria-label", `Abrir anexos d${model.recordArticle || "o"} ${model.recordLabel || "documento"} ${row.id}: ${countLabel}`);
          fileRail.title = "Abrir anexos";
          fileRail.disabled = attachmentLoading;
          fileRail.addEventListener("click", () => { void openAttachments(row); });
          if (!attachmentState) {
            const icon = el("span", "rg-row-attachment", "📎");
            icon.setAttribute("aria-hidden", "true");
            fileRail.append(icon);
          }
        }
        fileRail.append(
          el("span", "rg-row-file__label", emptyAttachments ? "SEM ANEXOS" : "ANEXOS"),
          el("span", "rg-row-file__count", attachmentCountLabel(row)),
        );
        const main = el("div", "rg-row-main");
        if (kind === 'workDiary') renderWorkDiaryCardDetails({ document: doc, container: main, rowId: row.id, title: primary, value: field => rowFieldValue(row, field) });
        else if (kind === 'asset') renderAssetGalleryCard({ document: doc, container: main, rowId: row.id, title: primary, value: field => rowFieldValue(row, field) });
        else if (kind === 'dda') renderDdaCard({ document: doc, container: main, rowId: row.id, title: primary, value: field => rowFieldValue(row, field), raw: field => registrationRawField(row.fields, field, model), ...scheduleControl(row),
          onCreateProvision: typeof onStartProvision === 'function' ? () => { void startDdaProvision(row); } : undefined,
          provisionBusy: Boolean(provisionController),
          onConfirmPayment: trigger => {
            if (destroyed || root.hidden || bankController || provisionController || scheduleDialog?.isOpen || root.getAttribute('aria-busy') === 'true') return;
            paymentConfirmation.show({ itemId: row.id, key: registrationRawField(row.fields, 'CHAVE_DDA', model),
              supplier: primary, amount: rowFieldValue(row, 'VALOR'), due: rowFieldValue(row, 'VENCIMENTO') }, trigger);
          } });
        else if (kind === 'provisionDescription') renderProvisionDescriptionCard({ document: doc, container: main, rowId: row.id, title: primary, value: field => rowFieldValue(row, field),
          onDetails: (id, trigger) => {
            if (!destroyed && !root.hidden && !attachmentLoading && !pendingMutations && root.getAttribute('aria-busy') !== 'true') descriptionDetail.open(id, trigger);
          } });
        else if (model.nativeCard) renderNativeDetails(main, row, primary, bankMovement ? 'RAZAOSOCIALRECEBEDOR' : undefined);
        else renderDocumentDetails(main, row, primary);
        if (kind === 'taxGuides') {
          const error = attachmentCounts.get(String(row.id))?.state === 'error';
          const notice = el('p', 'rg-tax-guide-status', error ? 'Não foi possível consultar a guia. Atualize para tentar novamente.'
            : attachmentState === 'present' ? 'Guia anexada'
            : attachmentState === 'empty' ? `Anexar guia ${rowFieldValue(row, 'TIPO')}` : 'Consultando guia…');
          notice.dataset.guideState = error ? 'error' : attachmentState;
          main.append(notice);
        }
        layout.append(fileRail, main);
        card.append(layout);
      } else if (model.nativeCard && (model.readOnly || model.showPdfAttachments || bankMovement)) {
        if (kind === 'notas_fiscais_sefaz') {
          card.classList.add('rg-row--sefaz');
          const layout = el('div', 'rg-row-layout rg-sefaz-layout');
          const main = el('div', 'rg-row-main');
          renderNativeDetails(main, row, primary);
          const fiscalType = fiscalDocumentType(row.fields);
          const pdfLabel = {'CT-e':'DACTE','NFS-e':'DANFSe'}[fiscalType] || 'DANFE';
          const pdf = main.querySelector('[data-field="DANFE_URL"]');
          const rail = el('dl', 'rg-sefaz-pdf-rail');
          const link = pdf?.querySelector('a');
          if (link) {
            link.classList.add('rg-sefaz-pdf-link');
            link.setAttribute('aria-label', `Abrir ${pdfLabel} PDF da nota ${rowFieldValue(row, 'NUMERO_NOTA') || row.id}`);
            const glyph = el('span', 'rg-sefaz-pdf-glyph', 'PDF');
            glyph.setAttribute('aria-hidden', 'true');
            link.replaceChildren(glyph, el('span', '', pdfLabel));
          } else {
            rail.classList.add('rg-sefaz-pdf-rail--pending');
            rail.setAttribute('aria-label', `${pdfLabel} PDF pendente`);
          }
          if (pdf) rail.append(pdf);
          const withholding = buyerWithholding(row.fields);
          card.classList.toggle('rg-row--buyer-withholding', Boolean(withholding));
          decorateSefazInvoiceCard({document: doc, card, container: main, pdfRail: rail, withholding, fiscalType, fields: row.fields});
          layout.append(main);
          card.append(layout);
        } else if (kind === 'assetLaunches') renderAssetLaunchesCard({ document: doc, container: card, rowId: row.id, title: primary, value: field => rowFieldValue(row, field) });
        else renderNativeDetails(card, row, primary, bankMovement ? 'RAZAOSOCIALRECEBEDOR' : undefined);
      } else {
        card.append(el("strong", "rg-row-title", primary));
        const details = el("dl", "rg-details");
        for (const field of model.fields) {
          const value = field === "ID" ? row.id : fieldValue(row.fields, field, model);
          if (!value || field === model.fields[0]) continue;
          const pair = el("div", "rg-detail");
          pair.dataset.field = field;
          pair.append(el("dt", "", field), el("dd", "", value));
          details.append(pair);
        }
        card.append(details);
      }
      const recordMain = el('div', 'gallery-record-main');
      recordMain.append(...card.childNodes);
      if (assetReport) {
        const assetId = kind === 'asset' ? String(row.id) : String(registrationNumber(registrationRawField(row.fields, 'ID IMOBILIZADO', model)) ?? '');
        if (/^[1-9]\d{0,14}$/.test(assetId)) {
          const heading = recordMain.querySelector(kind === 'asset' ? '.rg-asset-heading' : '.rg-document-heading');
          const trigger = el('button', 'rg-asset-report-open'); trigger.type = 'button';
          trigger.append(...heading.childNodes); heading.append(trigger);
          trigger.dataset.assetReportTrigger = row.id; trigger.dataset.registrationReportRow = row.id;
          trigger.setAttribute('role', 'button'); trigger.tabIndex = 0;
          trigger.setAttribute('aria-label', `Abrir cadastro e histórico de depreciação de ${primary}, imobilizado #${assetId}`);
          trigger.setAttribute('aria-haspopup', 'dialog'); trigger.setAttribute('aria-expanded', 'false');
          trigger.append(el('span', 'asset-report-cue', kind === 'asset' ? 'Ver depreciações →' : 'Ver cadastro e depreciações →'));
          const openReport = () => { if (!destroyed && !root.hidden && !attachmentLoading && !pendingMutations && root.getAttribute('aria-busy') !== 'true') assetReport.open(assetId, trigger); };
          trigger.addEventListener('click', openReport);
        }
      }
      if (!model.readOnly && !bankMovement) card.classList.add('gallery-record-card');
      card.append(recordMain);
      if (card.dataset.sefazCancelled === 'true') {
        const cancelledStamp = el('span', 'rg-sefaz-cancelled-stamp', 'CANCELADA');
        cancelledStamp.setAttribute('aria-hidden', 'true');
        card.append(cancelledStamp);
      }
      if (!model.readOnly && !bankMovement) {
        const actions = recordActions.render(row);
        appendPdfAction(row, actions);
        card.append(actions);
      }
      list.append(card);
    }
    updateFeedback(filtered.length);
    pageText.textContent = `Página ${page} de ${pages}`;
    previous.disabled = page <= 1;
    next.disabled = page >= pages;
    requestAttachmentCounts(visibleRows);
  }

  function updateFeedback(count = filteredRows().length) {
    const pdfNotice = model.showPdfAttachments && [...attachmentCounts.values()].some(item => item.state === "error")
      ? "Não foi possível verificar os PDFs de alguns itens. Atualize a galeria para tentar novamente." : "";
    feedback.textContent = loadFailed
      ? `Não foi possível carregar ${model.title.toLowerCase()}. Tente atualizar.`
      : [...filterErrors.values()].join(" ") || attachmentNotice || pdfNotice || (count ? `${count} registro(s)` : "Nenhum registro encontrado.");
  }

  async function openAttachments(row) {
    if (attachmentLoading || root.hidden || destroyed) return;
    const current = ++attachmentRequest;
    attachmentLoading = true;
    attachmentNotice = "";
    render();
    try {
      if (typeof data.listAttachments !== "function" || typeof data.downloadAttachment !== "function") {
        throw new Error("A consulta de anexos não está disponível.");
      }
      const files = await data.listAttachments(row.id, model.showPdfAttachments ? { refresh: true } : undefined);
      if (destroyed || root.hidden || current !== attachmentRequest) return;
      const attachments = model.showPdfAttachments ? files.filter(isPdfAttachment) : files;
      if (model.showPdfAttachments) {
        attachmentCounts.set(String(row.id), { state: "ready", count: files.length, hasPdf: attachments.length > 0 });
      }
      if (kind === 'provisionDescription') {
        if (!Array.isArray(attachments)) throw new Error('Consulta de anexos incompleta.');
        attachmentCounts.set(String(row.id), { state: 'ready', count: attachments.length });
      }
      if (!attachments.length) {
        if (model.showPdfAttachments) {
          attachmentNotice = "O item " + row.id + " não possui PDFs.";
          return;
        }
        attachmentNotice = `${(model.recordArticle || "o").toUpperCase()} ${model.recordLabel || "documento"} ${row.id} não possui anexos.`;
        return;
      }
      if (model.showPdfAttachments && (pendingMutations || root.querySelector(".gallery-record-overlay"))) return;
      if (typeof openMediaCollection !== "function") throw new Error("O visualizador de anexos não está disponível neste aparelho.");
      await openMediaCollection(attachments.map(item => ({
        fileName: item.fileName,
        source: options => data.downloadAttachment(row.id, item.fileName, options),
      })), model.showPdfAttachments ? {
        returnLabel: "Voltar à galeria",
        resolveReturnFocus: () => root.querySelector(
          '[data-registration-row="' + row.id + '"] [data-action="registration-pdf"]:not(:disabled)',
        ) || root,
      } : undefined);
    } catch {
      if (!destroyed && !root.hidden && current === attachmentRequest) {
        attachmentNotice = `Não foi possível abrir os anexos d${model.recordArticle || "o"} ${model.recordLabel || "documento"} ${row.id}. Tente novamente.`;
      }
    } finally {
      if (!destroyed && current === attachmentRequest) {
        attachmentLoading = false;
        render();
      }
    }
  }

  async function load({ refresh = hasLoaded, preserveRowsOnError = false } = {}) {
    const previousRows = rows;
    assetReport?.close();
    descriptionDetail?.close();
    const current = ++request;
    loadController?.abort();
    const activeLoad = loadController = new AbortController();
    filterEpoch += 1;
    filterErrors.clear();
    attachmentCountEpoch += 1;
    attachmentCounts.clear();
    attachmentCountQueue = [];
    loadFailed = false;
    root.setAttribute("aria-busy", "true");
    loadingScreen.sync(true);
    const task = loadingScreen.beginTask({ signal: activeLoad.signal,
      isCurrent: () => !destroyed && !root.hidden && root.isConnected && current === request });
    task.prepared();
    createShortcut.sync();
    refreshShortcut.sync();
    feedback.textContent = '';
    // Catalogs do not determine snapshot completeness. Keep only their controls
    // busy while the complete records, totals and ordinary filters become usable.
    void populateCatalogFilters([...filterSources.keys()], { refresh }).then(() => {
      if (!destroyed && !root.hidden && root.isConnected && current === request && !loadFailed
        && root.getAttribute("aria-busy") === "false") updateFeedback();
    }).catch(() => {
      if (!destroyed && !root.hidden && current === request) {
        filterErrors.set("catalog", "Não foi possível carregar os filtros. Tente atualizar.");
        if (root.getAttribute("aria-busy") === "false") updateFeedback();
      }
    });
    try {
      const snapshot = await data.loadSnapshot({ refresh, signal: activeLoad.signal, onProgress: task.report });
      if (destroyed || root.hidden || !root.isConnected || current !== request) return;
      if (!Array.isArray(snapshot?.rows)) throw new Error('A consulta não retornou uma lista de registros válida.');
      if (kind === 'dda' && (snapshot.hasMore === true || snapshot.complete === false)) throw new Error('A consulta DDA está incompleta.');
      task.acquired();
      rows = snapshot.rows;
      ddaSnapshot = snapshot;
      populateFilters();
      if (destroyed || root.hidden || !root.isConnected || current !== request) return;
      const status = filterControls.get("STATUS");
      if (status && !model.filterFields) {
        const selected = status.value;
        const statuses = [...new Set(rows.map(row => fieldValue(row.fields, "STATUS", model)).filter(Boolean))].sort();
        if (hasLoaded && selected && !statuses.includes(selected)) statuses.push(selected);
        status.replaceChildren(option("Todos", ""), ...statuses.map(value => option(value, value)));
        status.value = hasLoaded ? selected : statuses.includes("ATIVO") ? "ATIVO" : "";
      }
      hasLoaded = true;
      page = 1;
      render();
      task.complete();
      if (scheduleDialog) {
        const revision = scheduleRevision;
        void schedulePayment('list', {}, { signal: activeLoad.signal }).then(result => {
          if (destroyed || root.hidden || current !== request || revision !== scheduleRevision || result.status !== 'available') return;
          schedulingAllowed = true;
          scheduleEntries.clear();
          for (const entry of result.entries) scheduleEntries.set(String(entry.itemId), entry);
          populateFilters();
          render();
        }).catch(() => {});
      }
    } catch (error) {
      if (destroyed || root.hidden || !root.isConnected || current !== request) return;
      loadFailed = true;
      rows = preserveRowsOnError ? previousRows : [];
      if (!preserveRowsOnError) ddaSnapshot = null;
      page = 1;
      render();
      return false;
    } finally {
      task.stop();
      if (!destroyed && !root.hidden && root.isConnected && current === request) { loadingScreen.sync(false); root.setAttribute("aria-busy", "false"); createShortcut.sync(); refreshShortcut.sync(); }
    }
  }

  function hide() {
    if (root.hidden) return;
    searchBinding.cancel();
    if (provisionController) attachmentNotice = '';
    provisionController?.abort();
    provisionController = null;
    assetReport?.close();
    paymentConfirmation?.close();
    scheduleDialog?.close();
    clearPendingBankReceipts();
    bankReceipt?.close();
    bankController?.abort();
    if (bankNotice) {
      if(manualStartedThisVisit){returnPending=true;manualStartedThisVisit=false;}
      else if(returnedForManual&&!['starting','queued','running'].includes(((bankState?.latest?.requestId===manualRequestId?bankState.latest:null)||lastManualResult)?.status)){returnPending=false;}
      returnedForManual=false;bankNotice.hidden=true;
    }
    stopDdaClock();
    descriptionDetail?.close();
    loadController?.abort();
    loadingScreen.sync(false);
    recordActions.close();
    searchableFilters.close();
    root.hidden = true;
    if (model.showPdfAttachments) {
      attachmentCountEpoch += 1;
      attachmentCountQueue = [];
    }
    createShortcut.sync();
    refreshShortcut.sync();
    request += 1;
    filterEpoch += 1;
    attachmentRequest += 1;
    attachmentLoading = false;
    if (returnFocus?.isConnected) returnFocus.focus?.();
    returnFocus = null;
  }
  function navigateBack() {
    if (destroyed || root.hidden) return;
    if (scheduleDialog?.isOpen) { scheduleDialog.dismiss(); return; }
    if (dismissGalleryOverlay(root)) return;
    hide();
    void parentNavigation?.();
  }
  close.addEventListener("click", navigateBack);
  let ddaClock = null, ddaDay = '';
  function refreshDdaDate() {
    if (destroyed || root.hidden || kind !== 'dda') return;
    const day = ddaTodayKey();
    if (day !== ddaDay) { ddaDay = day; updateDdaDueTones(root); ddaMetrics?.update(ddaSnapshot, { stale: loadFailed }); }
  }
  function stopDdaClock() {
    if (ddaClock !== null) doc.defaultView?.clearInterval(ddaClock);
    ddaClock = null;
    doc.removeEventListener('visibilitychange', refreshDdaDate);
    doc.defaultView?.removeEventListener('focus', refreshDdaDate);
  }
  function startDdaClock() {
    if (kind !== 'dda') return;
    stopDdaClock(); ddaDay = ''; refreshDdaDate();
    ddaClock = doc.defaultView?.setInterval(refreshDdaDate, 60_000) ?? null;
    doc.addEventListener('visibilitychange', refreshDdaDate);
    doc.defaultView?.addEventListener('focus', refreshDdaDate);
  }
  function applySearch() {
    if (committedSearch === search.value) return;
    committedSearch = search.value;
    page = 1; attachmentNotice = ""; render();
  }
  const searchBinding = bindGallerySearchInput(search, applySearch);
  clearFilters?.addEventListener('click', () => {
    for (const control of filterControls.values()) control.value = '';
    for (const control of dateBounds.values()) control.value = '';
    searchableFilters.close(); searchableFilters.sync();
    page = 1; attachmentNotice = ''; render();
    search.focus();
  });
  for (const [field, control] of filterControls) control.addEventListener("change", () => { page = 1; attachmentNotice = ""; void refreshDependentFilters(field); });
  for (const control of dateBounds.values()) control.addEventListener("change", () => { page = 1; attachmentNotice = ""; render(); });
  sortControl?.addEventListener("change", () => { page = 1; render(); });
  function changePage(targetPage) {
    page = targetPage;
    render();
    root.scrollTop = 0;
  }
  previous.addEventListener("click", () => { if (!previous.disabled) changePage(page - 1); });
  next.addEventListener("click", () => { if (!next.disabled) changePage(page + 1); });
  root.addEventListener("keydown", event => {
    if (event.key === "Escape") { navigateBack(); return; }
    if (event.key !== "Tab" || root.hidden) return;
    const focusable = [...root.querySelectorAll("summary, button:not(:disabled), input:not(:disabled), select:not(:disabled), [data-asset-report-trigger]")]
      .filter(node => !node.disabled && !node.closest('[hidden], [inert], [aria-hidden="true"]')
        && (node.tagName === "SUMMARY" || !node.closest("details:not([open])")));
    if (!focusable.length) { event.preventDefault(); root.focus(); return; }
    const current = focusable.indexOf(doc.activeElement);
    const next = event.shiftKey
      ? (current <= 0 ? focusable.length - 1 : current - 1)
      : (current < 0 || current === focusable.length - 1 ? 0 : current + 1);
    event.preventDefault();
    focusable[next].focus();
  });
  return {
    async open(options = {}) {
      if (destroyed) return;
      parentNavigation = typeof options.onBack === 'function' ? options.onBack : null;
      if (root.hidden) for (const field of model.resetFiltersOnOpen || []) {
        filterControls.get(field).value = model.defaultFilters[field];
      }
      attachmentRequest += 1; attachmentLoading = false; returnFocus = doc.activeElement;
      searchBinding.cancel(); committedSearch = search.value;
      root.hidden = false; root.focus(); startDdaClock();
      if(returnPending)returnedForManual=true;showBankNotice();await load();showBankNotice();
    },
    close: hide,
    destroy() { searchBinding.destroy(); provisionController?.abort(); provisionController = null; unsubscribeMovements?.(); unsubscribeFiscal?.(); unsubscribeBank?.(); paymentConfirmation?.destroy(); scheduleDialog?.close(); clearPendingBankReceipts(); bankReceipt?.destroy(); bankController?.abort(); depreciationController?.abort(); stopDdaClock(); loadController?.abort(); assetReport?.destroy(); descriptionDetail?.destroy(); loadingScreen.destroy(); createShortcut.destroy(); refreshShortcut.destroy(); recordActions.destroy(); searchableFilters.destroy(); destroyed = true; request += 1; filterEpoch += 1; attachmentCountQueue = []; root.remove(); },
  };
}

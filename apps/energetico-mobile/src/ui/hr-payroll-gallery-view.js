import { placeGalleryQuickSearch } from './gallery-quick-search.js';
import { applyScreenNavigation } from "./screen-navigation.js";
import { attachGalleryRefreshButton } from './gallery-refresh.js';
import { attachGalleryCreateShortcut } from './gallery-create-shortcut.js';
import { createGalleryLoadingScreen } from './gallery-loading-screen.js';
import { createGalleryRecordActions, dismissGalleryOverlay } from './gallery-record-actions.js';
import { createHrPayrollReport } from "./hr-payroll-report-view.js";
import { createMascotReportButton } from "./report-action-button.js";
import { createPayrollPaymentComposer } from './payroll-payment-view.js';
import { bindAutoFilterForm } from './auto-filter-form.js';
import { thirteenthPayslipPeriod, thirteenthPeriodLabel, payrollFilterOptions, validatePayrollFilters, weeklyPayslipFriday,
  PAYSLIP_ACCOUNTING_MONTH_FIELD, PAYSLIP_ACCOUNTING_MONTH_LABEL,
  THIRTEENTH_PAYSLIP_PERIOD } from '../chat/payroll-gallery-filters.js';
import { createWeeklyPayslipActions } from './weekly-payslip-actions.js';
import { weeklyPayslipTotal } from '../chat/weekly-payslip-lines.js';
import { createManualPayslipView } from './manual-payslip-view.js';
import { createBlankPayslipView } from './blank-payslip-view.js';
import { PDF_ATTACHMENT_ICON } from './report-pdf-attachment-icon.js';
import { createGalleryAttachmentCounts } from './gallery-attachment-counts.js';
import { addReportCloseControl } from './report-close-control.js';
import { bindReportLandscape } from './report-landscape.js';

const REPORT_LOGO = new URL('../../../../assets/logo-energetica-oficial.png', import.meta.url).href;

const rubricQuantity = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 12 });
const rubricUnitValue = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 12 });

const GALLERIES = {
  HOLERITE: {
    title: "Galeria Holerites",
    fields: [["FORNECEDOR", "Funcionário"], ["FILIAL", "Filial"], ["SEMANA_INICIO", "Início da semana"],
      ["SEMANA_FIM", "Fim da semana"], ["DATA_PAGAMENTO", "Data da folha"],
      [PAYSLIP_ACCOUNTING_MONTH_FIELD, PAYSLIP_ACCOUNTING_MONTH_LABEL], ["TOTAL", "Total"]],
  },
  IDFOLHA: {
    title: "Galeria IDFOLHA",
    fields: [["MESREFERENCIA", "Mês de referência"], ["FORNECEDOR", "Fornecedor"]],
  },
  FOLHAPGTO: {
    title: "Galeria FOLHA PGTO",
    fields: [
      ["FORNECEDOR", "Fornecedor"], ["TIPOPGTO", "Tipo de pagamento"],
      ["VALORUNITARIO", "Valor unitário"], ["QTD", "Quantidade"],
      ["DATA", "Data"], ["IDFOLHA", "IDFOLHA"],
      ["IDLANCAMENTO", "ID do lançamento"],
      ["PGTOAGENDADO", "Pagamento"],
    ],
  },
};

function displayValue(field, value) {
  if (value == null || value === "") return "—";
  const raw = String(value);
  if (["DATA", "SEMANA_INICIO", "SEMANA_FIM", "DATA_PAGAMENTO"].includes(field) && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const [, year, month, day] = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return `${day}/${month}/${year}`;
  }
  if (["VALORUNITARIO", "TOTAL"].includes(field) && Number.isFinite(Number(raw))) {
    return Number(raw).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }
  return raw;
}

export function createHrPayrollGallery({ document: documentOption,
  root: mountRootOption, gallery, presentation, request, requestReport, invalidateRelatedReports, loadEditor, saveEditor, deleteItem, loadPaymentOptions, savePayment, onClose, onHome, onCreate, getReceiptAttachments, readReceiptAttachment, openPayslip, closePayslip, openDatePayslips,
  openDateSignedPayslips, pickSignedPayslip, listSignedPayslips, uploadSignedPayslips, openSignedPayslip, loadPayslipEditor, savePayslipEditor, savePayslipAccountingMonth,
  waiveWeeklyPayslip, loadDigitalPayslip, saveDigitalPayslip, openDigitalPayslip, deleteSignedPayslip, payslipWhatsAppStatus,
  loadPayslipContact, loadPayslipContacts, savePayslipContact,
  loadPayslipSuppliers, loadPayslipPayments, createPayslip, loadBlankPayslipSuppliers, openBlankPayslips } = {}) {
  const documentRef = documentOption || mountRootOption?.ownerDocument || globalThis.document;
  const mountRoot = mountRootOption || documentRef?.body;
  const config = GALLERIES[gallery];
  if (!documentRef?.createElement || !mountRoot?.append || !config || typeof request !== "function") {
    throw new TypeError("Documento, galeria e consulta são obrigatórios.");
  }
  const doc = documentRef;
  const isPayslip = gallery === "HOLERITE";
  const isReport = isPayslip && presentation === "report";
  const weekly = isPayslip && presentation === "weekly";
  const accounting = isPayslip && presentation === "accounting";
  const documentIntake = weekly || accounting;
  const titleText = accounting ? "Holerite Contabilidade"
    : weekly ? "Holerites Semanais" : isReport ? "Relatório de Holerites" : config.title;
  const payrollReport = gallery === "IDFOLHA" && typeof requestReport === "function"
    ? createHrPayrollReport({ document: doc, root: mountRoot, request: requestReport,
      onHome: onHome ? () => { closeGallery(); onHome(); } : undefined })
    : null;
  let opened = false;
  let destroyed = false;
  let busy = false;
  let pageController = null;
  let page = 1;
  let hasMore = false;
  const pageCursors = [null, null];
  let session = 0;
  let datePreview;
  let rowPreview;
  const expandedPayslipDates = new Set();
  let weeklyContacts = new Map();
  const signedPayslips = isPayslip && typeof listSignedPayslips === 'function'
    ? createGalleryAttachmentCounts({ loadAttachments: async (row, options) => {
      const files = await listSignedPayslips(row, options);
      if (!Array.isArray(files)) throw new Error('Não foi possível consultar as vias assinadas.');
      return files;
    } })
    : null;

  function element(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const root = element("section", "hr-gallery-overlay");
  const backdrop = isReport ? element("div", "hr-payroll-report-backdrop hr-holerite-report-backdrop") : null;
  if (backdrop) {
    backdrop.hidden = true;
    root.classList.add("hr-payroll-report-overlay", "hr-holerite-report");
    backdrop.append(root);
  }
  const landscape = backdrop ? bindReportLandscape(backdrop) : null;
  let reportContext;
  root.hidden = true;
  root.tabIndex = -1;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", titleText);
  const header = element("header", "hr-gallery-header");
  const title = element("h1", "hr-gallery-title", titleText);
  const close = element("button", "hr-gallery-button hr-gallery-close", "Fechar");
  close.type = "button";
  close.dataset.action = isReport ? "close-holerite-report" : "close-hr-gallery";
  const home = !isReport && onHome ? element("button", "hr-gallery-button", "Início") : null;
  if (isReport) {
    const logo = element("img", "hr-holerite-report-logo");
    logo.src = REPORT_LOGO;
    logo.alt = "Energética Construtora";
    header.append(logo, title);
  } else applyScreenNavigation({ header, back: close, home, title });
  const content = element("div", "hr-gallery-content");
  const filterForm = element('form', 'hr-gallery-filter-form');
  filterForm.setAttribute('aria-label', isReport ? 'Filtros dos holerites' : `Filtros de ${config.title}`);
  const toolbar = element('div', 'hr-gallery-toolbar');
  const search = element('input', 'hr-gallery-search');
  search.type='search'; search.name='search';
  search.placeholder=isPayslip ? 'Pesquisar holerites (funcionário, data, ID…)'
    : gallery==='IDFOLHA' ? 'Pesquisar folhas (fornecedor, mês, ID…)': 'Pesquisar pagamentos (fornecedor, tipo, ID…)';
  search.setAttribute('aria-label', 'Pesquisar registros');
  const toggle = element('button','hr-gallery-button hr-gallery-filter-toggle','⚲ Filtros');
  toggle.type='button'; toggle.dataset.action='toggle-payroll-filters'; toggle.setAttribute('aria-expanded','false');
  const filterPanel = element('section','hr-gallery-filter-panel');
  filterPanel.hidden=true; filterPanel.id=`hr-payroll-filters-${gallery}`;
  toggle.setAttribute('aria-controls',filterPanel.id);
  toggle.addEventListener('click',()=>{filterPanel.hidden=!filterPanel.hidden;toggle.setAttribute('aria-expanded',String(!filterPanel.hidden));});
  const filterGrid=element('div','hr-gallery-filter-grid'), filterControls=new Map();
  function addFilter(name, label, type='text') {
    const wrapper=element('label','hr-gallery-filter-field'); wrapper.append(element('span','',label));
    const control=element(type==='select'?'select':'input','hr-gallery-filter-input');
    control.name=name;
    if(type==='select') control.append(Object.assign(element('option','','Todos'),{value:''}));
    else {control.type=type;if(type==='number'){control.step='any';control.inputMode='decimal';}}
    wrapper.append(control);filterGrid.append(wrapper);filterControls.set(name,control);
  }
  addFilter('id','ID','number');
  addFilter('FORNECEDOR',isPayslip && !documentIntake ? 'Funcionário' : 'Fornecedor','select');
  if(gallery==='IDFOLHA') addFilter('MESREFERENCIA','Mês de referência','select');
  else if (!isPayslip) {
    addFilter('TIPOPGTO','Tipo de pagamento','select');
    addFilter('VALORUNITARIOmin','Valor unitário mínimo','number');addFilter('VALORUNITARIOmax','Valor unitário máximo','number');
    addFilter('QTDmin','Quantidade mínima','number');addFilter('QTDmax','Quantidade máxima','number');
    addFilter('DATAfrom','Data inicial','date');addFilter('DATAto','Data final','date');
    addFilter('IDFOLHA','IDFOLHA','number');addFilter('IDLANCAMENTO','ID do lançamento','number');
  }
  const clearFilters=element('button','hr-gallery-button','Limpar filtros');
  clearFilters.type='button';clearFilters.dataset.action='clear-payroll-filters';
  filterPanel.append(filterGrid,clearFilters);toolbar.append(search,toggle);filterForm.append(toolbar,filterPanel);
  placeGalleryQuickSearch({ input: search, toolbar });
  const status = element("p", "hr-gallery-status", "");
  status.setAttribute("aria-live", "polite");
  const cards = element("div", "hr-gallery-cards");
  cards.setAttribute("role", "list");
  const pagination = element("nav", "hr-gallery-pagination");
  pagination.setAttribute("aria-label", isReport ? "Páginas do relatório" : "Páginas da galeria");
  const previous = element("button", "hr-gallery-button", "‹ Anterior");
  previous.type = "button";
  previous.dataset.action = "previous-page";
  const pageLabel = element("span", "hr-gallery-page", "Página 1");
  const next = element("button", "hr-gallery-button", "Próxima ›");
  next.type = "button";
  next.dataset.action = "next-page";
  pagination.append(previous, pageLabel, next);
  const whatsAppNotices = weekly ? element("div", "hr-payslip-whatsapp-notices") : undefined;
  content.append(filterForm, status, cards);
  if (!weekly) content.append(pagination);
  root.append(header);
  if (whatsAppNotices) root.append(whatsAppNotices);
  root.append(content);
  const payslipActions = isPayslip ? createWeeklyPayslipActions({ doc, host: root, weekly, accounting, pick: pickSignedPayslip, list: listSignedPayslips,
    upload: typeof uploadSignedPayslips === 'function' ? (...args) => runMutation(() => uploadSignedPayslips(...args)) : undefined,
    open: openSignedPayslip, loadEditor: documentIntake ? undefined : loadPayslipEditor,
    removeSigned: weekly && typeof deleteSignedPayslip === 'function'
      ? (...args) => runMutation(() => deleteSignedPayslip(...args)) : undefined,
    loadDigital: loadDigitalPayslip, openDigital: openDigitalPayslip, whatsAppStatus: payslipWhatsAppStatus, whatsAppNotices,
    saveDigital: typeof saveDigitalPayslip === 'function' ? (...args) => runMutation(() => saveDigitalPayslip(...args)) : undefined,
    saveEditor: typeof savePayslipEditor === 'function' ? (...args) => runMutation(() => savePayslipEditor(...args)) : undefined,
    saveAccountingMonth: typeof savePayslipAccountingMonth === 'function'
      ? (...args) => runMutation(() => savePayslipAccountingMonth(...args)) : undefined,
    loadContact: loadPayslipContact,
    saveContact: typeof savePayslipContact === 'function'
      ? (...args) => runMutation(() => savePayslipContact(...args)) : undefined,
    onContactSaved: (row, contacts) => weeklyContacts.set(String(row.IDFORNECEDOR), contacts),
    onSaved: async (row, values) => {
      if (!opened || destroyed) return;
      const period = isReport && thirteenthPayslipPeriod({ ...row, rubrics: values.lines ?? row.rubrics });
      expandedPayslipDates.add(period || values.date);
      session += 1;
      busy = false;
      if (await loadPage(period ? 1 : page, { refresh: true })) status.textContent = `Holerite de ${values.supplier} atualizado.`;
    },
  }) : null;
  const loadingScreen = createGalleryLoadingScreen({ root, header, label: 'Carregando registros…' });
  const recordActions = isPayslip ? null : createGalleryRecordActions({
    getReceiptAttachments, readReceiptAttachment,
    document: doc, host: root, loadEditor,
    galleryTitle: config.title,
    getDeletionSummary: row => config.fields.map(([name, label]) => ({ label, value: displayValue(name, row[name]) })),
    saveEditor: (...args) => runMutation(() => saveEditor(...args)),
    deleteItem: (...args) => runMutation(() => deleteItem(...args)),
    onChanged: () => {
      // A pre-save background response must never replace the saved record.
      session += 1;
      busy = false;
      return loadPage(page, { refresh: true });
    },
  });
  const payslipDeleteActions = isPayslip && !documentIntake ? createGalleryRecordActions({
    document: doc, host: root, galleryTitle: titleText, actions: ['trash'],
    getDeletionSummary: row => config.fields.map(([name, label]) => ({ label, value: displayValue(name, row[name]) })),
    deleteItem: (...args) => {
      if (typeof deleteItem !== 'function') throw new Error('A exclusão de holerites não está disponível. Tente novamente.');
      return runMutation(() => deleteItem(...args));
    },
    onChanged: () => {
      session += 1;
      busy = false;
      return loadPage(page, { refresh: true });
    },
  }) : null;
  const paymentComposer = gallery === 'FOLHAPGTO' && typeof loadPaymentOptions === 'function' && typeof savePayment === 'function'
    ? createPayrollPaymentComposer({document:doc,host:root,loadOptions:loadPaymentOptions,
      save: (...args) => runMutation(() => savePayment(...args)), onSaved:async()=>{
      session += 1;busy=false;
      await loadPage(1, { refresh: true });
    }}) : null;
  const manualPayslip = isPayslip && !documentIntake && [loadPayslipSuppliers, loadPayslipPayments, createPayslip].every(fn => typeof fn === 'function')
    ? createManualPayslipView({ document: doc, host: root, loadSuppliers: loadPayslipSuppliers, loadPayments: loadPayslipPayments,
      save: (...args) => runMutation(() => createPayslip(...args)), onSaved: ({ date }, selections) => {
        const thirteenth = isReport && selections.every(({ rubric }) => rubric === 'thirteenth');
        expandedPayslipDates.add(thirteenth ? THIRTEENTH_PAYSLIP_PERIOD : date);
        return loadPage(1, { refresh: true, quiet: true });
      },
    }) : null;
  const blankPayslip = isReport && typeof loadBlankPayslipSuppliers === 'function' && typeof openBlankPayslips === 'function'
    ? createBlankPayslipView({ document: doc, host: root, loadSuppliers: loadBlankPayslipSuppliers, openPdf: openBlankPayslips })
    : null;
  if (blankPayslip) {
    const blank = element('button', 'hr-gallery-button hr-blank-payslip-shortcut', 'Gerar em branco');
    blank.type = 'button';
    blank.dataset.action = 'open-blank-payslips';
    blank.addEventListener('click', () => {
      if (!opened || destroyed) return;
      rowPreview?.abort();
      datePreview?.abort();
      blankPayslip.open(blank);
    });
    header.append(blank);
  }
  const add = element('button', 'hr-gallery-button hr-gallery-add-payment', '+');
  const createShortcut = isPayslip && !manualPayslip ? null : attachGalleryCreateShortcut({ document: doc, root, toolbar, filterToggle: toggle, button: add,
    className: gallery === 'FOLHAPGTO' ? 'hr-gallery-button hr-gallery-add-payment' : 'hr-gallery-button',
    label: isPayslip ? 'Criar holerite' : gallery === 'FOLHAPGTO' ? 'Acrescentar pagamento' : 'Adicionar registro — Galeria IDFOLHA',
    action: isPayslip ? 'create-manual-payslip' : gallery === 'FOLHAPGTO' ? 'add-payroll-payment' : 'create-payroll-record',
    onCreate: manualPayslip ? () => manualPayslip.open(add) : typeof onCreate === 'function' ? onCreate : paymentComposer ? () => {
      recordActions.close(); void paymentComposer.open(add);
    } : undefined,
    close: !isPayslip && typeof onCreate === 'function' ? closeGallery : () => {},
    isAvailable: () => opened && !destroyed && !busy && !paymentComposer?.isOpen() });
  let pendingMutations = 0;
  const refreshShortcut = attachGalleryRefreshButton({ document: doc, root, container: toolbar, header,
    onRefresh: async () => {
      autoFilters.sync();
      invalidateRelatedReports?.();
      await loadPage(page, { refresh: true });
    },
    isAvailable: () => opened && !destroyed && !busy && !pendingMutations && !paymentComposer?.isOpen() && !manualPayslip?.isOpen() });
  if (isReport) {
    refreshShortcut.button.setAttribute("aria-label", "Sincronizar holerites");
    addReportCloseControl({root, toolbar:header, onClose:navigateBack, button:close, inline:true});
    backdrop.addEventListener("click", event => { if (event.target === backdrop) navigateBack(); });
    backdrop.addEventListener("keydown", reportKeyDown);
  }
  async function runMutation(operation) {
    pendingMutations++; refreshShortcut.sync();
    try { return await (createShortcut ? createShortcut.runMutation(operation) : operation()); }
    finally { pendingMutations--; refreshShortcut.sync(); }
  }

  function selectedFilters() { return {search:search.value.trim(),...Object.fromEntries([...filterControls].map(([name,control])=>[name,control.value.trim()]))}; }
  function applyFilters() {
    if(!opened || destroyed) return;
    cancelPage();
    const filters=selectedFilters();
    try {validatePayrollFilters(gallery,filters);}
    catch(error) {session+=1;busy=false;loadingScreen.sync(false);status.textContent=error.message;cards.replaceChildren();hasMore=false;updateControls();return;}
    session+=1;busy=false;pageCursors.splice(0,pageCursors.length,null,null);
    // Filters update atomically without interrupting an in-progress dropdown.
    void loadPage(1, { quiet: true });
  }
  const autoFilters=bindAutoFilterForm(filterForm,applyFilters, { onPendingChange: () => {
    if (!opened || destroyed || !pageController) return;
    cancelPage();
    autoFilters.invalidate();
    busy = false;
    loadingScreen.sync(false);
    updateControls();
  } });
  clearFilters.addEventListener('click',()=>{filterForm.reset();autoFilters.sync();applyFilters();});
  function syncFilterOptions(result) {
    const options=result.filterOptions || payrollFilterOptions(gallery,result.rows);
    for(const [key,values] of Object.entries(options)) {
      const control=filterControls.get(key);
      if(control?.tagName!=='SELECT' || !Array.isArray(values)) continue;
      const selected=control.value;
      const choices=selected && !values.includes(selected) ? [...values,selected]:values;
      const expected=['',...choices];
      if(control.options.length===expected.length &&
        [...control.options].every((option,index)=>option.value===expected[index] && option.textContent===(index ? expected[index]:'Todos'))) continue;
      control.replaceChildren(Object.assign(element('option','','Todos'),{value:''}),
        ...choices.map(value=>Object.assign(element('option','',value),{value})));
      control.value=selected;
    }
  }

  function payslipTotal(row) {
    const details = element('details', 'hr-gallery-field hr-payslip-total');
    const summary = element('summary', 'hr-payslip-total-summary');
    summary.append(element('span', 'hr-payslip-total-label', 'Total'),
      element('strong', '', displayValue('TOTAL', row.TOTAL)));
    details.append(summary);
    if (!row.rubrics?.length) {
      details.append(element('p', 'hr-payslip-rubrics-empty', 'Rubricas indisponíveis para este holerite.'));
      return details;
    }
    const list = element('ul', 'hr-payslip-rubrics');
    for (const rubric of row.rubrics) {
      const item = element('li', 'hr-payslip-rubric');
      const values = element('dl', 'hr-payslip-rubric-values');
      for (const [label, value] of [
        ['Quantidade', rubricQuantity.format(rubric.quantity)],
        ['Valor unitário', rubricUnitValue.format(rubric.unitValue)],
        ...(rubric.freight ? [['Frete', displayValue('TOTAL', rubric.freight)]] : []),
        ['Forma de pagamento', rubric.formaPgto || '—'],
      ]) {
        const pair = element('div');
        pair.append(element('dt', '', label), element('dd', '', value));
        values.append(pair);
      }
      const heading = element('div', 'hr-payslip-rubric-heading');
      const subtotal = displayValue('TOTAL', rubric.total);
      const amount = element('strong', '', subtotal);
      amount.setAttribute('aria-label', `Subtotal ${subtotal}`);
      heading.append(element('strong', '', rubric.label), amount);
      item.append(heading, values);
      list.append(item);
    }
    details.append(list);
    return details;
  }

  function paintWeeklyRubrics(summary, rubrics, total) {
    summary.replaceChildren();
    for (const [id, label] of [['salary', 'Salário'], ['meal', 'Vale alimentação'],
      ['transport', 'Vale transporte'], ['total', 'Total']]) {
      const value = id === 'total' ? total : rubrics?.length
        ? (rubrics.find(line => line.rubrica === id)?.total ?? 0) : null;
      const cluster = element('div', 'hr-payslip-rubric-cluster');
      cluster.dataset.rubric = id;
      cluster.append(element('dt', '', label), element('dd', '', displayValue('TOTAL', value)));
      summary.append(cluster);
    }
  }

  function payslipPreviewButton(row, card, onSigned, { signedOnly = false } = {}) {
    const pdf = element('button', 'hr-gallery-button hr-gallery-payslip-pdf');
    pdf.type = 'button';
    pdf.dataset.action = signedOnly ? 'open-weekly-signed-payslip' : 'open-payslip-pdf';
    const label = signedOnly ? 'Abrir via assinada do holerite' : 'Ver PDF do holerite';
    pdf.title = `${label} de ${row.FORNECEDOR || 'funcionário'}, ID ${row.id}`;
    pdf.setAttribute('aria-label', pdf.title);
    pdf.innerHTML = PDF_ATTACHMENT_ICON;
    pdf.disabled = !row.pdfFileName || typeof openPayslip !== 'function';
    pdf.addEventListener('click', async () => {
      if (!opened || destroyed || busy || rowPreview || pdf.hidden || !card.isConnected) return;
      const controller = rowPreview = new AbortController();
      pdf.setAttribute('aria-busy', 'true');
      try {
        await openPayslip(row, { signal: controller.signal, onSigned, signedOnly,
          resolveReturnFocus: () => {
            if (!pdf.isConnected) return root;
            return pdf.hidden ? card.querySelector('.gallery-record-actions button') || root : pdf;
          } });
      } catch (error) {
        if (!controller.signal.aborted && card.isConnected)
          status.textContent = error?.message || (signedOnly ? 'Não foi possível abrir a via assinada.' : 'Não foi possível abrir o PDF do holerite.');
      } finally {
        if (rowPreview === controller) rowPreview = null;
        pdf.removeAttribute('aria-busy');
      }
    });
    return pdf;
  }

  function drawRows(rows, target = cards, submission, thirteenth = false) {
    const periodLabels = { SEMANA_INICIO: 'Início do período', SEMANA_FIM: 'Fim do período', DATA_PAGAMENTO: 'Data do recibo' };
    for (const row of rows) {
      const card = element("article", "hr-gallery-card");
      card.setAttribute("role", "listitem");
      const cardHeader = element("header", "hr-gallery-card-header");
      if (documentIntake) {
        card.classList.add('gallery-record-card', 'hr-gallery-card--weekly-payslip');
        const supplier = element('strong', 'hr-gallery-id', row.FORNECEDOR || `ID ${row.id}`);
        const badge = element('span', 'hr-payslip-upload-status');
        cardHeader.append(supplier);
        if (weekly && typeof loadPayslipContacts === 'function') {
          card.classList.add('hr-gallery-card--with-contacts');
          cardHeader.append(payslipActions.renderContacts(row, weeklyContacts.get(String(row.IDFORNECEDOR))));
        }
        cardHeader.append(badge);
        const rubricSummary = weekly ? element('dl', 'hr-payslip-rubric-summary') : null;
        if (rubricSummary) {
          const rubrics = row.digitalPayslipRubrics ?? row.rubrics;
          const total = row.digitalPayslipTotal ?? row.TOTAL;
          paintWeeklyRubrics(rubricSummary, rubrics, total);
        }
        const actions = element('div', 'gallery-record-actions');
        let hasDraft = false;
        let signedDeleted = row.digitalPayslipSignedDeleted;
        const markSigned = (signed, deleted = false) => {
          if (deleted) signedDeleted = true;
          submission.update(row, signed ? 'signed' : 'missing');
        };
        const signedPreview = weekly && row.pdfFileName && typeof openPayslip === 'function'
          ? payslipPreviewButton(row, card, markSigned, { signedOnly: true }) : null;
        const digital = payslipActions.render(row, actions, markSigned, card, (value, newDraft, lines) => {
          hasDraft = value;
          if (newDraft) signedDeleted = false;
          if (rubricSummary && lines?.length) paintWeeklyRubrics(rubricSummary, lines, weeklyPayslipTotal(lines));
          submission.repaint(row);
        });
        const waive = weekly && digital && typeof waiveWeeklyPayslip === 'function'
          ? payslipActions.waiverButton(row, (...args) => runMutation(() => waiveWeeklyPayslip(...args)),
            () => submission.update(row, 'waived')) : null;
        if (waive) actions.prepend(waive);
        if (signedPreview) card.append(signedPreview);
        if (digital) card.append(digital.preview);
        card.append(cardHeader, actions);
        if (rubricSummary) card.append(rubricSummary);
        if (digital) card.append(digital.form, digital.message);
        submission.observe(row, state => {
          if (waive) waive.hidden = state !== 'missing';
          card.classList.toggle('hr-gallery-card--payslip-waived', state === 'waived');
          const awaitingSignature = state === 'missing' && hasDraft && !signedDeleted;
          card.classList.toggle('hr-gallery-card--payslip-signed', state === 'signed');
          card.classList.toggle('hr-gallery-card--payslip-awaiting-signature', awaitingSignature);
          card.classList.toggle('hr-gallery-card--payslip-missing', state === 'missing' && !awaitingSignature);
          badge.textContent = { waived: 'Envio dispensado', signed: weekly ? 'Via assinada' : 'Enviado',
            missing: awaitingSignature ? 'Aguardando assinatura' : 'Pendente',
            checking: 'Verificando…', unknown: 'Não verificado' }[state];
          if (signedPreview) signedPreview.hidden = state !== 'signed';
          digital?.setStatus(state === 'signed', awaitingSignature, state === 'waived');
        });
        target.append(card);
        continue;
      }
      cardHeader.append(element("strong", "hr-gallery-id", `ID ${row.id || "—"}`));
      const fields = element("dl", "hr-gallery-fields");
      for (const [key, label] of config.fields) {
        if (isPayslip && key === 'TOTAL') continue;
        const pair = element("div", "hr-gallery-field");
        const value = element("dd");
        const accountingMonth = key === PAYSLIP_ACCOUNTING_MONTH_FIELD && payslipActions?.accountingMonthControl(row);
        if (accountingMonth) value.append(accountingMonth);
        else value.textContent = displayValue(key, row[key]);
        pair.append(element("dt", "", (thirteenth && periodLabels[key]) || label), value);
        fields.append(pair);
      }
      const recordMain = element('div', 'gallery-record-main');
      recordMain.append(cardHeader, fields);
      if (isPayslip) recordMain.append(payslipTotal(row));
      card.classList.add('gallery-record-card');
      if (isPayslip) card.classList.add('hr-gallery-card--payslip');
      const actions = recordActions?.render(row) || element('div', 'gallery-record-actions');
      if (isPayslip) {
        const markSigned = signed => submission.update(row, signed ? 'signed' : 'missing');
        const pdf = payslipPreviewButton(row, card, markSigned);
        const badge = element('span', 'hr-payslip-upload-status');
        cardHeader.append(badge);
        const paintStatus = state => {
          card.classList.toggle('hr-gallery-card--payslip-signed', state === 'signed');
          card.classList.toggle('hr-gallery-card--payslip-missing', state === 'missing');
          pdf.setAttribute('aria-label', state === 'signed' ? `${pdf.title}. Via assinada disponível.` : pdf.title);
          badge.textContent = { signed: 'Enviado', missing: 'Falta enviar', checking: 'Verificando…', unknown: 'Não verificado' }[state];
        };
        submission.observe(row, paintStatus);
        card.append(pdf);
        payslipActions.render(row, actions, markSigned);
        const deleteButton = payslipDeleteActions?.render(row).firstElementChild;
        if (deleteButton) {
          const label = `Excluir holerite de ${row.FORNECEDOR || `ID ${row.id}`}`;
          deleteButton.setAttribute('aria-label', label);
          deleteButton.title = label;
          deleteButton.setAttribute('aria-haspopup', 'dialog');
          actions.append(deleteButton);
        }
      }
      if (payrollReport) {
        actions.append(createMascotReportButton(doc, {
          label: `Consultar pagamentos da folha ID ${row.id || ""}`,
          action: "open-payroll-report",
          onActivate: () => { void payrollReport.open(row); },
        }));
      }
      card.append(recordMain, actions);
      target.append(card);
    }
  }

  function drawPayslipDates(groups, filters) {
    if (accounting && !expandedPayslipDates.size && groups[0]) expandedPayslipDates.add(groups[0].date);
    for (const { date, rows } of groups) {
      const group = element("section", "hr-payslip-date");
      group.setAttribute("role", "listitem");
      const header = element("header", "hr-payslip-date-header");
      const thirteenthLabel = thirteenthPeriodLabel(date);
      const thirteenth = Boolean(thirteenthLabel);
      const label = !date ? "Sem data da folha" : thirteenth ? thirteenthLabel
        : accounting ? `${date.slice(5, 7)}/${date.slice(0, 4)}` : displayValue("DATA_PAGAMENTO", date);
      const toggle = element("button", "hr-gallery-button hr-payslip-date-toggle", label);
      toggle.type = "button";
      toggle.dataset.action = "toggle-payslip-date";
      const expanded = (weekly && date === groups[0]?.date) || expandedPayslipDates.has(date);
      toggle.setAttribute("aria-expanded", String(expanded));
      const count = element('span', 'hr-payslip-date-count');
      toggle.append(count);
      const progress = new Map(rows.map(row => [row, { state: weekly && row.weeklyWaived ? 'waived'
        : signedPayslips && row.pdfFileName ? 'checking' : 'unknown' }]));
      function showProgress() {
        const counts = { signed: 0, waived: 0, missing: 0, checking: 0, unknown: 0 };
        for (const { state } of progress.values()) counts[state]++;
        const percent = Math.round(100 * (counts.signed + counts.waived) / (rows.length || 1));
        count.textContent = counts.checking ? `Verificando ${rows.length}…`
          : `${counts.signed + counts.waived}/${rows.length} (${percent}%) ${counts.waived ? 'resolvidos' : 'enviados'} · ${counts.missing} ${counts.missing === 1 ? 'pendente' : 'pendentes'}`
            + (counts.unknown ? ` · ${counts.unknown} ${counts.unknown === 1 ? 'não verificado' : 'não verificados'}` : '');
      }
      const submission = {
        repaint(row) {
          const entry = progress.get(row);
          entry.paint?.(entry.state);
        },
        observe(row, paint) {
          const entry = progress.get(row);
          entry.paint = paint;
          paint(entry.state);
        },
        update(row, state) {
          if (!group.isConnected || !opened) return;
          const entry = progress.get(row);
          if (entry.state === state || entry.state === 'waived') return;
          entry.state = state;
          entry.paint?.(state);
          showProgress();
        },
      };
      showProgress();
      const list = element("div", "hr-gallery-cards hr-payslip-date-items");
      list.setAttribute("role", "list");
      list.hidden = !expanded;
      if (expanded) drawRows(rows, list, submission, thirteenth);
      toggle.addEventListener("click", () => {
        list.hidden = !list.hidden;
        toggle.setAttribute("aria-expanded", String(!list.hidden));
        if (list.hidden) expandedPayslipDates.delete(date);
        else expandedPayslipDates.add(date);
        if (!list.hidden && !list.childElementCount) drawRows(rows, list, submission, thirteenth);
      });
      header.append(toggle);
      function addDatePdf(openPdf, { action, title, signed = false }) {
        if (!date || typeof openPdf !== "function") return;
        const pdf = element("button", signed
          ? "hr-gallery-button hr-payslip-date-pdf hr-payslip-date-pdf--signed"
          : "hr-gallery-button hr-payslip-date-pdf", signed ? undefined : "PDF");
        if (signed) pdf.innerHTML = PDF_ATTACHMENT_ICON;
        pdf.type = "button";
        pdf.dataset.action = action;
        pdf.setAttribute("aria-label", title);
        pdf.title = title;
        pdf.addEventListener("click", async () => {
          if (!opened || destroyed || busy || datePreview) return;
          const controller = datePreview = new AbortController();
          pdf.setAttribute("aria-busy", "true");
          try {
            await openPdf(date, { signal: controller.signal, resolveReturnFocus: () => pdf.isConnected ? pdf : root,
              ...(thirteenth ? { filters } : {}) });
          } catch (error) {
            if (opened && !destroyed && !controller.signal.aborted && group.isConnected)
              status.textContent = error?.message || `Não foi possível abrir os documentos de ${label}.`;
          } finally {
            if (datePreview === controller) datePreview = null;
            pdf.removeAttribute("aria-busy");
          }
        });
        header.append(pdf);
      }
      if (!documentIntake && !thirteenth) addDatePdf(openDatePayslips, {
        action: "open-payslip-date", title: `Abrir o PDF com todos os holerites de ${label}`,
      });
      if (isReport) addDatePdf(openDateSignedPayslips, {
        action: "open-signed-payslip-date", signed: true,
        title: date === THIRTEENTH_PAYSLIP_PERIOD ? 'Abrir o PDF com os recibos assinados do 13º salário'
          : thirteenth ? `Abrir o PDF com os recibos assinados de ${label}`
          : `Abrir o PDF com os holerites assinados de ${label}`,
      });
      group.append(header, list);
      cards.append(group);
      for (const [row, entry] of progress) {
        if (entry.state !== 'checking') continue;
        const updateFromLookup = state => {
          if (entry.state === 'checking') submission.update(row, state);
        };
        void signedPayslips.load(row, { force: true }).then(files => {
          if (files) updateFromLookup(files.length ? 'signed' : 'missing');
        }, () => updateFromLookup('unknown'));
      }
    }
  }

  function renderRows(result, filters) {
    const { rows } = result;
    payslipActions?.closeDigitalEditor();
    signedPayslips?.reset();
    cards.replaceChildren();
    if (isPayslip) drawPayslipDates(result.dateGroups, filters);
    else drawRows(rows);
    if (!rows.length) status.textContent = accounting ? "Nenhuma competência de holerites disponível."
      : weekly ? "Nenhum holerite semanal encontrado."
      : isPayslip ? "Nenhum holerite postado encontrado." : "Nenhum registro encontrado nesta página.";
    else if (!weekly) status.textContent = `${rows.length} registro(s) nesta página.`;
  }

  function updateControls() {
    root.setAttribute("aria-busy", String(busy));
    previous.disabled = busy || page <= 1;
    next.disabled = busy || !hasMore;
    pageLabel.textContent = `Página ${page}`;
    close.disabled = false;
    createShortcut?.sync();
    refreshShortcut.sync();
  }

  function cancelPage() {
    pageController?.abort();
    pageController = null;
  }
  async function loadPage(targetPage, {
    cursor = pageCursors[targetPage] || null, quiet = false, refresh = false, scrollToTop = false,
  } = {}) {
    if (!opened || destroyed || busy) return;
    cancelPage();
    const controller = pageController = new AbortController();
    busy = true;
    loadingScreen.sync(!quiet);
    if (!quiet) {
      payslipActions?.closeDigitalEditor();
      status.textContent = '';
      signedPayslips?.reset();
      cards.replaceChildren();
    }
    updateControls();
    const epoch = session;
    const filters = selectedFilters();
    const current = () => {
      if (!opened || destroyed || !root.isConnected || epoch !== session || pageController !== controller || controller.signal.aborted) return false;
      if (JSON.stringify(filters) !== JSON.stringify(selectedFilters())) {
        // Discarded results must not suppress a later return to this query.
        autoFilters.invalidate();
        return false;
      }
      return true;
    };
    const task = quiet ? null : loadingScreen.beginTask({ signal: controller.signal, isCurrent: current });
    task?.prepared();
    try {
      let result;
      const options = { filters, refresh, signal: controller.signal, onProgress: task?.report,
        ...(isPayslip ? { groupByDate: true } : {}), ...(isReport ? { separateThirteenth: true } : {}) };
      if (weekly) options.weeklyFriday = weeklyPayslipFriday();
      const pageSize = isPayslip ? 5 : 25;
      try { result = await request(gallery, targetPage, pageSize, cursor, options); }
      catch (error) {
        const invalidCursor = error?.status === 410 || error?.statusCode === 410
          || /cursor|skip.?token/i.test(`${error?.code || ''} ${error?.message || ''}`);
        if (!current() || !refresh || targetPage <= 1 || !invalidCursor) throw error;
        targetPage = 1; cursor = null;
        result = await request(gallery, 1, pageSize, null, options);
      }
      if (!current()) return;
      if (refresh && targetPage > 1 && result?.page > 1 && Array.isArray(result.rows) && !result.rows.length) {
        targetPage = 1; cursor = null;
        result = await request(gallery, 1, pageSize, null, options);
      }
      if (!current()) return;
      if (result?.gallery !== gallery || !Array.isArray(result.rows) || (isPayslip && !Array.isArray(result.dateGroups))) {
        throw new Error("Resposta da galeria inválida.");
      }
      if (weekly && typeof loadPayslipContacts === 'function') {
        const contacts = await loadPayslipContacts(result.rows, { signal: controller.signal });
        if (!current()) return;
        weeklyContacts = contacts;
      }
      task?.acquired();
      const previousPage = page;
      page = result.page;
      if (refresh) pageCursors.splice(page + 1);
      pageCursors[page] = page === 1 ? null : cursor;
      pageCursors[page + 1] = result.nextCursor || null;
      hasMore = result.hasMore === true && Boolean(result.nextCursor);
      if(!quiet || !filterForm.contains(doc.activeElement)) syncFilterOptions(result);
      renderRows(result, filters);
      if (scrollToTop && page !== previousPage) content.scrollTop = 0;
      if (!weekly && Number.isInteger(result.count)) status.textContent=`${result.count} registro(s) encontrado(s) · ${result.rows.length} nesta página.`;
      task?.complete();
      return true;
    } catch(error) {
      if (current()) {
        status.textContent = `Não foi possível carregar os registros. ${error?.message || 'Tente novamente.'}`;
        cards.replaceChildren();
        const retry = element("button", "hr-gallery-button hr-gallery-retry", "Tentar novamente");
        retry.type = "button";
        retry.addEventListener("click", () => { void loadPage(targetPage, { cursor, refresh, scrollToTop }); });
        cards.append(retry);
      }
      return false;
    } finally {
      task?.stop();
      if (opened && !destroyed && root.isConnected && epoch === session && pageController === controller) {
        pageController = null;
        busy = false;
        loadingScreen.sync(false);
        updateControls();
      }
    }
  }

  function releaseReportContext() {
    if (!reportContext) return;
    const { app, inert, overflow, focus } = reportContext;
    reportContext = null;
    if (app && !inert) app.removeAttribute("inert");
    doc.body.style.overflow = overflow;
    const shortcut = doc.querySelector('[data-action="open-holerite-report"]:not(:disabled)');
    (focus?.isConnected && focus !== doc.body ? focus : shortcut)?.focus({ preventScroll: true });
  }

  function reportKeyDown(event) {
    if (event.defaultPrevented || event.target.closest?.(".gallery-record-overlay")) return;
    if (event.key === "Escape") { event.preventDefault(); navigateBack(); return; }
    if (event.key !== "Tab") return;
    const controls = [...root.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, a[href]")]
      .filter(node => !node.closest("[hidden], [inert]") && !node.inert
        && !node.parentElement.closest("details:not([open]) > :not(summary)"));
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && (doc.activeElement === first || doc.activeElement === root)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  function closeGallery() {
    if (!opened || destroyed) return;
    if (payslipActions?.isWriting() || manualPayslip?.isWriting()) return;
    cancelPage();
    payslipActions?.close(true);
    payslipActions?.stopWhatsAppTracking();
    loadingScreen.sync(false);
    recordActions?.close();
    payslipDeleteActions?.close();
    signedPayslips?.reset();
    rowPreview?.abort();
    rowPreview = null;
    datePreview?.abort();
    datePreview = null;
    if (isPayslip) closePayslip?.();
    autoFilters.cancelPending();
    paymentComposer?.close();
    manualPayslip?.close();
    blankPayslip?.close({ restoreFocus: false });
    opened = false;
    session += 1;
    busy = false;
    root.hidden = true;
    if (backdrop) backdrop.hidden = true;
    releaseReportContext();
    createShortcut?.sync();
    refreshShortcut.sync();
    onClose?.();
  }
  function navigateBack() {
    if (!opened || destroyed) return;
    if (payrollReport?.element && !payrollReport.element.hidden) { payrollReport.close(); return; }
    if (dismissGalleryOverlay(root)) return;
    closeGallery();
  }
  if (!isReport) close.addEventListener("click", navigateBack);
  home?.addEventListener("click", () => {
    if (!payslipActions?.isWriting() && !manualPayslip?.isWriting()) { closeGallery(); onHome(); }
  });
  previous.addEventListener("click", () => { if (page > 1) void loadPage(page - 1, { scrollToTop: true }); });
  next.addEventListener("click", () => { if (hasMore) void loadPage(page + 1, { scrollToTop: true }); });
  const refreshSource = () => {
    if (gallery === 'FOLHAPGTO' && opened && !destroyed && doc.visibilityState !== 'hidden' && !recordActions.isEditing() && !paymentComposer?.isOpen()) {
      void loadPage(page, { quiet: true, refresh: true });
    }
  };
  doc.defaultView?.addEventListener('focus', refreshSource);
  doc.addEventListener('visibilitychange', refreshSource);
  const refreshTimer = gallery === 'FOLHAPGTO' ? doc.defaultView?.setInterval(refreshSource, 15000) : null;

  return Object.freeze({
    ...(weekly ? {
      setSigning: signing => { if (opened && !destroyed) root.hidden = signing; },
      confirmPayslipWhatsApp(row, options) {
        if (opened && !destroyed) payslipActions.confirmWhatsApp(row, options);
      },
    } : {}),
    ...(backdrop ? { element: backdrop, canNavigate: () => !payslipActions?.isWriting() && !manualPayslip?.isOpen() && !blankPayslip?.isOpen() } : {}),
    async open() {
      if (destroyed) return false;
      opened = true;
      busy = false;
      session += 1;
      if (!root.isConnected) mountRoot.append(backdrop || root);
      root.hidden = false;
      if (backdrop) {
        if (!reportContext) {
          const app = doc.getElementById("app");
          const background = app && !app.contains(backdrop) ? app : null;
          reportContext = { app:background, inert:background?.hasAttribute("inert"), overflow:doc.body.style.overflow, focus:doc.activeElement };
          background?.setAttribute("inert", "");
          doc.body.style.overflow = "hidden";
        }
        backdrop.hidden = false;
        landscape.update();
        close.focus({ preventScroll: true });
      }
      page = 1;
      hasMore = false;
      pageCursors.splice(0, pageCursors.length, null, null);
      autoFilters.sync();
      await loadPage(1, { refresh: true });
      return true;
    },
    close: closeGallery,
    destroy() {
      cancelPage();
      payslipActions?.close(true);
      payslipActions?.stopWhatsAppTracking();
      signedPayslips?.destroy();
      rowPreview?.abort();
      rowPreview = null;
      datePreview?.abort();
      datePreview = null;
      loadingScreen.destroy();
      createShortcut?.destroy();
      refreshShortcut.destroy();
      doc.defaultView?.clearInterval(refreshTimer);
      doc.defaultView?.removeEventListener('focus', refreshSource);
      doc.removeEventListener('visibilitychange', refreshSource);
      recordActions?.destroy();
      payslipDeleteActions?.destroy();
      if (isPayslip) closePayslip?.();
      autoFilters.destroy();
      paymentComposer?.close();
      manualPayslip?.close(true);
      blankPayslip?.close({ restoreFocus: false });
      destroyed = true;
      opened = false;
      session += 1;
      payrollReport?.destroy();
      (backdrop || root).remove();
      landscape?.destroy();
      releaseReportContext();
    },
  });
}

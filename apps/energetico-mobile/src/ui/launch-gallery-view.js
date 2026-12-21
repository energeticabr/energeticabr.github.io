import { placeGalleryQuickSearch } from './gallery-quick-search.js';
import { applyScreenNavigation } from "./screen-navigation.js";
import { createGalleryCreationToolbar } from './gallery-create-shortcut.js';
import { attachGalleryRefreshButton } from './gallery-refresh.js';
import { createLoadingIndicator } from "./loading-indicator.js";
import { beginLoadingTask } from './loading-task.js';
import { createGalleryLoadingScreen } from './gallery-loading-screen.js';
import { createGalleryRecordActions, dismissGalleryOverlay } from './gallery-record-actions.js';
import { galleryDeletionFields } from './gallery-deletion-receipt.js';
import { bindAutoFilterForm } from './auto-filter-form.js';
import { createGalleryAttachmentCounts, knownGalleryAttachmentCount } from './gallery-attachment-counts.js';
import { bindSearchableFilterSelects } from './searchable-filter-selects.js';
import Decimal from 'decimal.js';
import { launchGalleryIcon } from './launch-gallery-icons.js';

const FILTERS = [
  ['branch', 'Filial'], ['supplier', 'Fornecedor'], ['status', 'Concluído'], ['id', 'ID'],
  ['product', 'Produto'], ['stage', 'Etapa obra'], ['contract', 'Medição'],
  ['pendingApproval', 'Somente pendentes de aprovação'], ['dateStart', 'Data inicial'], ['dateEnd', 'Data final'],
];
const SORTS = ['MAIOR ID', 'MAIOR DATA', 'MAIOR DATA PGTO PREVISTO', 'MAIOR DATA PGTO EFETUADO',
  'CRIADO MAIS RECENTE', 'CRIADO MAIS ANTIGO', 'MODIFICADO MAIS RECENTE', 'MODIFICADO MAIS ANTIGO'];
const TOTALS = [['paid', 'Pago']];
const MAX_SPARSE_ORDER_DETAILS = 8;
// The launch-gallery service accepts 20 MiB per attachment, below the general chat upload limit.
const MAX_GALLERY_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const money = value => Number(value ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const display = value => {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(display).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    for (const name of ['LookupValue', 'Value', 'value', 'DisplayName', 'displayName', 'Title', 'title', 'Name', 'name', 'Email', 'email', 'user', 'application']) {
      if (value[name] != null) return display(value[name]);
    }
    return JSON.stringify(value);
  }
  return String(value);
};
const key = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]/g, '');
const ATTACHMENT_COLLECTION_KEYS = ['attachments', 'anexos', 'files', 'arquivos', 'attachmentList', 'listaAnexos', 'attachmentFiles', 'attachmentfiles'];
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'tif', 'tiff']);

function attachmentValueEntries(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return value.trim() ? [{ fileName: value.trim() }] : []; }
  }
  if (Array.isArray(value)) return value.filter(Boolean).map(entry => typeof entry === 'string' ? { fileName: entry } : entry);
  if (value && typeof value === 'object') {
    if (Array.isArray(value.value)) return attachmentValueEntries(value.value);
    if (Array.isArray(value.results)) return attachmentValueEntries(value.results);
    return [value];
  }
  return [];
}

function attachmentEntries(item) {
  const values = [];
  const sources = [item, item?.fields];
  const names = new Set(ATTACHMENT_COLLECTION_KEYS.map(key));
  for (const source of sources) {
    for (const [name, value] of Object.entries(source ?? {})) {
      if (names.has(key(name))) values.push(...attachmentValueEntries(value));
    }
    for (const name of ['firstAttachment', 'primeiroAnexo', 'firstAnexo']) {
      if (source?.[name]) values.push(...attachmentValueEntries(source[name]));
    }
  }
  const unique = new Map();
  for (const entry of values) {
    const identity = `${attachmentFileName(entry)}|${String(entry?.mediaUrl ?? entry?.Value ?? entry?.value ?? '')}`;
    if (!unique.has(identity)) unique.set(identity, entry);
  }
  return [...unique.values()];
}

function attachmentFileName(attachment) {
  return String(attachment?.fileName ?? attachment?.fileNameDisplay ?? attachment?.displayName
    ?? attachment?.DisplayName ?? attachment?.Name ?? attachment?.FileName ?? attachment?.name
    ?? attachment?.file ?? attachment?.caption ?? attachment?.nome ?? '').trim();
}

function attachmentReference(attachment) {
  return String(attachment?.reference ?? attachment?.source ?? attachment?.Value
    ?? attachment?.value ?? attachment?.url ?? attachment?.Link ?? attachment?.AbsoluteUri ?? '').trim();
}

function attachmentKind(attachment) {
  const mimeType = String(attachment?.mimeType ?? attachment?.type ?? '').toLowerCase().split(';')[0];
  const extension = attachmentFileName(attachment).toLowerCase().split('.').at(-1);
  if (mimeType === 'application/pdf' || extension === 'pdf') return 'pdf';
  if (mimeType.startsWith('image/') || IMAGE_EXTENSIONS.has(extension)) return 'image';
  return null;
}

function recordMedia(item) {
  const attachments = attachmentEntries(item);
  const pdf = attachments.find(attachment => attachmentKind(attachment) === 'pdf');
  if (pdf) return { kind: 'pdf', attachment: pdf };
  const first = attachments[0];
  if (attachmentKind(first) === 'image') return { kind: 'image', attachment: first };
  return attachmentReported(item) ? { kind: 'attachments', attachment: null } : null;
}

function attachmentReported(item) {
  const fields = item?.fields ?? {};
  const read = aliases => Object.entries(fields).find(([name, value]) => aliases.includes(key(name)) && value != null)?.[1];
  const count = read(['QUANTIDADEDEANEXOS', 'QTDANEXOS', 'ANEXOS']);
  const indicator = read(['TEMANEXOS', 'TEMANEXO']);
  return item?.hasAttachments === true || Number(count) > 0
    || (/^(true|sim|yes|1|com anexos)$/i.test(String(indicator ?? '').trim()));
}

function embeddedImageSource(attachment) {
  const source = attachment?.previewUrl ?? attachment?.thumbnailUrl;
  return /^data:image\/(?:png|jpe?g|gif|webp|avif);/i.test(String(source ?? '')) ? String(source) : '';
}
const DATE_FIELD_PATTERN = /(data|date|criad|modific|modified|pgto|pagamento|liquid|rms|deprecia|venc|entrega|inicio|fim|fatal|alter)/i;

function formatGalleryDate(name, value) {
  if (typeof value !== 'string' || !DATE_FIELD_PATTERN.test(String(name ?? ''))) return null;
  const raw = value.trim();
  if (!raw) return null;
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
  const instant = new Date(raw);
  if (Number.isNaN(instant.getTime())) return null;
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo',
  }).format(instant);
}

function parseEditorDate(value) {
  const match = String(value ?? '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return null;
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1
    || date.getUTCDate() !== Number(day)) return null;
  return `${year}-${month}-${day}`;
}

function formatEditorDate(value) {
  const raw = display(value).trim();
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
  return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : formatGalleryDate('DATA', raw) ?? raw;
}

function maskEditorDate(value) {
  const digits = String(value ?? '').replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/');
}

function clusterKey(value) {
  if (Array.isArray(value)) return clusterKey(value[0]);
  if (value && typeof value === 'object') {
    for (const name of ['LookupValue', 'Value', 'value', 'ID', 'Id', 'id', 'Title', 'title']) {
      if (value[name] != null) return clusterKey(value[name]);
    }
    return '';
  }
  return String(value ?? '').trim().replace(/^#\s*/, '').replace(/\s+/g, '').toLocaleUpperCase('pt-BR');
}

function numericAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let raw = String(value ?? '').trim().replace(/\s/g, '').replace(/^R\$/i, '').replace(/[^\d,.-]/g, '');
  if (!raw) return null;
  if (raw.includes(',')) raw = raw.replace(/\./g, '').replace(',', '.');
  const amount = Number(raw);
  return Number.isFinite(amount) ? amount : null;
}
function moneyFieldValue(value) {
  const amount = numericAmount(value);
  return amount == null ? value : money(amount);
}

function quantityFieldValue(value) {
  const amount = numericAmount(typeof value === 'number' ? value : display(value));
  return amount == null ? value : amount.toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function personDisplayName(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    for (const name of ['user', 'application', 'LookupValue', 'DisplayName', 'displayName', 'Title', 'title', 'Name', 'name', 'Email', 'email']) {
      if (value[name] != null) {
        const resolved = personDisplayName(value[name]);
        if (resolved) return resolved;
      }
    }
    return '';
  }
  const raw = String(value).trim();
  return /^\d+$/.test(raw) ? '' : raw;
}

/**
 * Standalone body overlay. The integrator loads launch-gallery.css and supplies
 * naked service results. openMedia may settle as soon as its top-layer dialog
 * loads; captureSignature settles with a File or null after capture/cancel.
 * Nothing here owns the chat, the viewer, or the signature canvas.
 */
export function createLaunchGallery({ document: documentRef = globalThis.document,
  request, upload, openMedia, openMediaCollection, loadMediaPreview, loadOrderSnapshot, loadLaunchGroup, invalidateRelatedReports,
  captureSignature, onClose, onHome, onCreate, clusterTimeoutMs = 30_000 } = {}) {
  if (!documentRef?.body || typeof request !== 'function') throw new TypeError('Documento e request são obrigatórios.');
  const doc = documentRef;
  let opened = false, destroyed = false, suspended = false, busy = false;
  let session = 0, listVersion = 0, detailVersion = 0;
  let listLoading = false, listBlocking = false, detailLoading = false, returnFocus;
  let current = null, selectedId = null, editor = null, review = null;
  let editorOrigin = null, detailAbortController = null, listAbortController = null;
  let page = 1, pages = 0, needsDetailRefresh = false, pendingAttachmentName = null;
  let clusterVersion = 0, clusterReturnFocus = null, clusterAbortController = null, clusterTimer = null;
  const retryIds = new Map();
  const uncertainAttachments = new Set();
  const filterControls = new Map();
  const recordItems = new Map();

  function element(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(text, action, { locked = true, disabled = false, danger = false } = {}) {
    const node = element('button', `lg-button${danger ? ' lg-danger' : ''}`, text);
    node.type = 'button';
    if (locked) node.dataset.lgLock = 'true';
    node.dataset.lgDisabled = String(disabled);
    node.disabled = disabled || (locked && busy);
    node.addEventListener('click', () => {
      if (!opened || destroyed || node.disabled || (locked && busy)) return;
      action();
    });
    return node;
  }
  function label(text, control) {
    const node = element('label', control.type === 'checkbox' ? 'lg-field lg-check' : 'lg-field');
    node.append(element('span', 'lg-label', text), control);
    return node;
  }
  function option(value, text = value) {
    const node = element('option', '', display(text));
    node.value = display(value);
    return node;
  }
  function setOptions(select, values, placeholder, preserveUnknown = true) {
    const value = select.value;
    const options = values.map(item => typeof item === 'object' && item !== null
      ? option(item.value, item.label ?? item.value) : option(item));
    if (placeholder) options.unshift(option('', placeholder));
    // A response may describe older filters. Never erase an in-progress choice.
    if (preserveUnknown && value && !options.some(item => item.value === value)) options.push(option(value));
    select.replaceChildren(...options);
    if (value) select.value = value;
  }
  function field(fields, ...aliases) {
    const wanted = new Set(aliases.map(key));
    for (const [name, value] of Object.entries(fields ?? {})) {
      if (!wanted.has(key(name)) || value == null || display(value).trim() === '') continue;
      return value;
    }
    return undefined;
  }
  function depreciationDate(fields, value) {
    const depreciation = ['ETAPA', 'ETAPA OBRA', 'ETAPA DA OBRA', 'CONTA']
      .some(name => key(display(field(fields, name))) === 'DEPRECIACAOEAMORTIZACAO');
    // Older depreciation flows stored a calendar day at UTC midnight, which
    // otherwise appears as the previous day in São Paulo.
    return depreciation && /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0+)?Z$/i.test(String(value ?? ''))
      ? formatEditorDate(value) : value;
  }
  function summaryField(labelText, value, className = '', iconName = '') {
    if (value == null || display(value).trim() === '') return null;
    const pair = element('div', `lg-record-field${className ? ` ${className}` : ''}`);
    pair.append(element('span', 'lg-record-label', labelText), element('span', 'lg-record-value', fieldText(labelText, value)));
    if (iconName) {
      pair.classList.add('lg-record-field--icon');
      pair.prepend(launchGalleryIcon(doc, iconName));
    }
    return pair;
  }
  function creatorName(item) {
    const fields = item?.fields ?? {};
    const names = [
      field(fields, 'CRIADO POR', 'CREATED BY', 'AUTHOR', 'ADICIONADO POR LOOKUP VALUE', 'CRIADO POR LOOKUP VALUE', 'AUTHOR LOOKUP VALUE'),
      item?.createdBy,
      item?.author,
      item?.Author,
      field(fields, 'ADICIONADO POR'),
    ].map(personDisplayName).filter(Boolean);
    if (names.length) return names[0];
    const raw = field(fields, 'ADICIONADO POR', 'CRIADO POR', 'CREATED BY', 'AUTHOR');
    return raw != null && /^\s*\d+\s*$/.test(String(raw)) ? 'Usuário não identificado' : personDisplayName(raw);
  }
  function notify(text, error = false) {
    notice.textContent = text;
    notice.hidden = !text;
    notice.setAttribute('role', error ? 'alert' : 'status');
    notice.classList.toggle('lg-error', error);
    if (error && opened && !suspended) notice.scrollIntoView?.({ block: 'nearest' });
  }
  function failure(error, context) {
    return `${context}: ${error?.message || 'não foi possível concluir'}. Tente novamente; se persistir, confira a conexão e atualize os dados.`;
  }
  function updateBusy() {
    if (opened && listLoading && listBlocking && !header.contains(doc.activeElement)) focus(back);
    if (opened && listLoading && !listBlocking && (results.contains(doc.activeElement)
      || doc.activeElement === createShortcut.button || doc.activeElement === refreshControl.button)) focus(search);
    loadingScreen.sync(opened && listLoading && listBlocking);
    recalculatingScreen.sync(opened && listLoading && !listBlocking);
    root.setAttribute('aria-busy', String(opened && (listLoading || detailLoading || busy)));
    for (const control of root.querySelectorAll('[data-lg-lock]')) {
      control.disabled = busy || control.dataset.lgDisabled === 'true';
    }
    previous.disabled = listLoading || page <= 1;
    next.disabled = listLoading || page >= pages;
    createShortcut.sync();
    refreshControl.sync();
  }
  function active(epoch) { return opened && !destroyed && root.isConnected && epoch === session; }
  function focus(node) { if (opened && !suspended && node?.isConnected) node.focus({ preventScroll: true }); }
  function reveal(node) { if (opened && !suspended) { node?.scrollIntoView?.({ block: 'start' }); focus(node); } }

  const root = element('section', 'lg-overlay');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Galeria lançamentos');
  root.setAttribute('aria-busy', 'false');
  root.tabIndex = -1;
  const header = element('header', 'lg-header');
  const back = button('Voltar', navigateBack, { locked: false });
  const title = element('h1', 'lg-title', 'Galeria lançamentos');
  const home = button('Início', () => {
    close(); onHome?.();
  }, { locked: false });
  applyScreenNavigation({ header, back, home, title });
  const content = element('div', 'lg-content');
  const filterDisclosure = element('details', 'lg-filters');
  filterDisclosure.append(element('summary', 'lg-filter-toggle', 'Filtros e ordenação'));
  const createShortcut = createGalleryCreationToolbar({ document: doc, root, disclosure: filterDisclosure, onCreate, close,
    label: 'Adicionar um novo lançamento', action: 'create-launch',
    isAvailable: () => opened && !destroyed && !suspended && !busy && !listLoading && !detailLoading && !editor && !review });
  let pendingMutations = 0;
  const refreshControl = attachGalleryRefreshButton({ document: doc, root, container: createShortcut.toolbar, header,
    onRefresh: async () => {
      autoFilters.sync();
      const invalidation = invalidateRelatedReports?.();
      const loading = applyFilters({ refresh: true, preservePage: true });
      await Promise.all([invalidation, loading]);
    },
    isAvailable: () => opened && !destroyed && !suspended && !busy && !listLoading && !detailLoading
      && !pendingMutations && !editor && !review && panel.hidden && clusterPanel.hidden });
  async function runMutation(operation) {
    pendingMutations++; refreshControl.sync();
    try { return await createShortcut.runMutation(operation); }
    finally { pendingMutations--; refreshControl.sync(); }
  }
  const filterForm = element('form', 'lg-filter-form');
  const search = element('input', 'lg-input');
  placeGalleryQuickSearch({ input: search, toolbar: createShortcut.toolbar });
  filterControls.set('search', search);
  filterForm.setAttribute('aria-label', 'Filtros de lançamentos');
  const filterGrid = element('div', 'lg-filter-grid');
  for (const [name, title] of FILTERS) {
    const control = element(['id', 'pendingApproval', 'dateStart', 'dateEnd'].includes(name) ? 'input' : 'select', 'lg-input');
    control.name = name;
    if (control.tagName === 'INPUT') control.type = name === 'pendingApproval' ? 'checkbox' : name.startsWith('date') ? 'date' : 'text';
    else setOptions(control, [], 'Todos');
    filterControls.set(name, control);
    filterGrid.append(label(title, control));
  }
  const sort = element('select', 'lg-input'); sort.name = 'sort'; setOptions(sort, SORTS);
  filterGrid.append(label('Ordenação', sort));
  const filterActions = element('div', 'lg-actions');
  filterActions.append(button('Limpar filtros', () => {
    for (const control of filterControls.values()) { control.value = ''; control.checked = false; }
    sort.selectedIndex = 0; autoFilters.apply();
  }, { locked: false }));
  filterForm.append(filterGrid,
    element('p', 'lg-hint', 'Período de empenho: as datas inicial e final são incluídas.'), filterActions);
  const autoFilters = bindAutoFilterForm(filterForm, applyFilters,
    { externalControls: [search], onPendingChange: () => {
      if (!opened || destroyed || !listLoading) return;
      cancelSnapshot();
      autoFilters.invalidate();
      listBlocking = false;
      updateBusy();
    } });
  const totals = element('dl', 'lg-totals');
  const notice = element('p', 'lg-notice'); notice.hidden = true;
  const listStatus = element('div', 'lg-list-status'); listStatus.setAttribute('aria-live', 'polite');
  const cards = element('div', 'lg-cards'); cards.setAttribute('aria-label', 'Lançamentos');
  const pagination = element('nav', 'lg-pagination'); pagination.setAttribute('aria-label', 'Páginas de lançamentos');
  const previous = button('Página anterior', () => loadSnapshot({ ...applied, page: page - 1 }, { scrollToTop: true }), { locked: false, disabled: true });
  const next = button('Próxima página', () => loadSnapshot({ ...applied, page: page + 1 }, { scrollToTop: true }), { locked: false, disabled: true });
  const pageLabel = element('span', 'lg-page-label');
  pagination.append(previous, pageLabel, next);
  const panel = element('section', 'lg-detail lg-detail-modal'); panel.hidden = true; panel.tabIndex = -1;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Editar lançamento');
  const clusterPanel = element('section', 'lg-detail lg-detail-modal lg-cluster-modal'); clusterPanel.hidden = true; clusterPanel.tabIndex = -1;
  clusterPanel.setAttribute('role', 'dialog'); clusterPanel.setAttribute('aria-modal', 'true');
  clusterPanel.setAttribute('aria-label', 'Detalhes do agrupamento');
  const reviewHost = element('section', 'lg-review'); reviewHost.hidden = true;
  reviewHost.setAttribute('role', 'dialog'); reviewHost.setAttribute('aria-modal', 'true');
  reviewHost.setAttribute('aria-label', 'Revisão e confirmação'); reviewHost.tabIndex = -1;
  filterDisclosure.append(filterForm);
  const results = element('div', 'lg-results');
  results.append(totals, listStatus, cards, pagination);
  content.append(createShortcut.toolbar, filterDisclosure, notice, results);
  root.append(header, content, panel, clusterPanel);
  doc.body.append(root);
  const loadingScreen = createGalleryLoadingScreen({ root, header, label: 'Carregando lançamentos…' });
  root.insertBefore(loadingScreen.element, content);
  const recalculatingScreen = createGalleryLoadingScreen({ root: results, header, viewport: content, label: 'Recalculando a galeria…' });
  const recordActions = createGalleryRecordActions({
    document: doc, host: root, actions: ['edit', 'delete'],
    galleryTitle: 'GALERIA LANÇAMENTOS',
    getDeletionSummary: row => [
      ...galleryDeletionFields(row.fields, (name, value) =>
        /^(VALOR|FRETE)/.test(key(name)) && numericAmount(value) != null ? moneyFieldValue(value) : fieldText(name, value)),
      { label: 'VALOR TOTAL', value: moneyFieldValue(field(row.fields, 'VALOR TOTAL', 'TOTAL') ?? row.total) },
    ],
    onEdit: async row => {
      if (!opened || destroyed || editor || !canChangeDetail()) return;
      editorOrigin = { trigger: doc.activeElement, scrollTop: content.scrollTop, scrollLeft: content.scrollLeft };
      notify('');
      const epoch = session, version = detailVersion + 1;
      await loadDetail(row.id);
      if (!active(epoch) || detailVersion !== version || !current || String(current.item.id) !== String(row.id)) return;
      reveal(editor?.form ?? panel);
      focus(editor?.form?.querySelector('.sfs-trigger, input:not([hidden]), textarea') ?? panel);
    },
    deleteItem: id => runMutation(async () => {
      if (busy || editor || review) throw new Error('Conclua ou cancele a edição aberta antes de deletar.');
      const item = recordItems.get(String(id));
      if (!item) throw new Error('Atualize a galeria antes de deletar este item.');
      let expectedModified = item.expectedModified ?? field(item.fields, 'Modified', 'Modificado');
      if (!expectedModified) {
        const detail = await request('detail', { id });
        if (String(detail?.item?.id) !== String(id)) throw new Error('O registro solicitado não foi identificado.');
        expectedModified = detail.item.expectedModified ?? field(detail.item.fields, 'Modified', 'Modificado');
      }
      if (!expectedModified) throw new Error('A versão atual do registro não foi identificada. Atualize a galeria.');
      return request('delete', { id, confirm: true, expectedModified });
    }),
    onChanged: async ({ id }) => {
      if (String(selectedId) === String(id)) {
        ++detailVersion; current = null; selectedId = null;
        panel.hidden = true; panel.replaceChildren(); needsDetailRefresh = false;
      }
      return loadSnapshot(applied, { refresh: true });
    },
  });
  const attachmentCounts = createGalleryAttachmentCounts({
    // The bridge serializes gallery reads with chat answers. Do not queue four
    // detail requests ahead of the user's next workflow action.
    concurrency: 1,
    loadAttachments: async (item, { signal }) => {
      const result = await request('detail', { id: item.id }, { signal });
      return attachmentDescriptors(item, result);
    },
    onChange: updateAttachmentCount,
  });
  let mediaObserver, previewController;
  const productHeadings = new Map();
  function fitProductHeading(heading) {
    const full = productHeadings.get(heading);
    if (!full || !heading.clientWidth) return;
    const maxHeight = Math.ceil(parseFloat(doc.defaultView.getComputedStyle(heading).lineHeight) * 2);
    heading.textContent = full;
    if (heading.scrollHeight <= maxHeight) return;
    // Measure the actual font and available width, reserving space for both … and ).
    // Start from the original on every resize so widening restores hidden text.
    const characters = Array.from(full.slice(0, -1));
    let low = 0, high = characters.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      heading.textContent = `${characters.slice(0, middle).join('').trimEnd()}…)`;
      if (heading.scrollHeight <= maxHeight) low = middle;
      else high = middle - 1;
    }
    heading.textContent = `${characters.slice(0, low).join('').trimEnd()}…)`;
  }
  const ProductResizeObserver = doc.defaultView?.ResizeObserver;
  const productHeadingObserver = typeof ProductResizeObserver === 'function'
    ? new ProductResizeObserver(entries => entries.forEach(({ target }) => fitProductHeading(target))) : null;
  const fitProductHeadings = () => productHeadings.forEach((_, heading) => fitProductHeading(heading));
  doc.fonts?.ready.then(() => { if (!destroyed) fitProductHeadings(); });
  if (!productHeadingObserver) doc.defaultView?.addEventListener('resize', fitProductHeadings);

  function stopRecordMediaLoads() {
    mediaObserver?.disconnect();
    mediaObserver = null;
    previewController?.abort();
    previewController = null;
  }

  function releaseRecordPreviews() {
    for (const image of cards.querySelectorAll('.lg-record-preview[src^="blob:"]')) {
      doc.defaultView?.URL.revokeObjectURL?.(image.src);
      image.removeAttribute('src');
      image.closest('.lg-record-media')?.classList.remove('lg-record-media-loaded');
    }
  }

  function observeRecordMedia() {
    if (previewController || !active(session)) return;
    // Keep the attachment button independent of background thumbnail and count reads.
    previewController = new AbortController();
    const { signal } = previewController;
    const load = card => {
      if (signal.aborted || !card.isConnected) return;
      const item = recordItems.get(card.dataset.itemId);
      if (!item) return;
      void attachmentCounts.load(item).catch(() => null);
      const image = card.querySelector('.lg-record-preview:not([src])');
      if (image && typeof loadMediaPreview === 'function') void loadRecordPreview(item, image, signal);
    };
    const targets = [...cards.children].filter(card => card.querySelector('.lg-record-media'));
    const Observer = doc.defaultView?.IntersectionObserver;
    if (typeof Observer !== 'function') {
      targets.forEach(load);
      return;
    }
    const pending = new Set(targets);
    const observer = new Observer(entries => {
      for (const { target, isIntersecting } of entries) {
        if (signal.aborted || !isIntersecting || !pending.delete(target)) continue;
        observer.unobserve(target);
        load(target);
      }
    }, { root: content });
    mediaObserver = observer;
    targets.forEach(target => observer.observe(target));
  }

  function updateAttachmentCount(item) {
    if (!active(session)) return;
    const card = [...cards.children].find(node => String(node.dataset.itemId) === String(item.id));
    const count = card?.querySelector('.lg-record-attachment-count');
    const label = attachmentCounts.label(item);
    if (count) count.textContent = label;
    const media = card?.querySelector('.lg-record-media');
    if (media) media.setAttribute('aria-label', `${media.dataset.mediaKind === 'pdf' ? 'Abrir PDF e anexos' : 'Abrir anexos'} do lançamento: ${label}`);
  }
  let applied = query(1);

  function query(targetPage) {
    return { filters: Object.fromEntries([...filterControls].map(([name, control]) =>
      [name, control.type === 'checkbox' ? control.checked : control.value])), sort: sort.value, page: targetPage, pageSize: 20 };
  }
  function cancelSnapshot() {
    ++listVersion;
    listAbortController?.abort();
    listAbortController = null;
  }
  function applyFilters({ refresh = false, preservePage = false, blocking = false } = {}) {
    const data = query(1);
    if (preservePage && data.sort === applied.sort && JSON.stringify(data.filters) === JSON.stringify(applied.filters)) data.page = page;
    if (data.filters.dateStart && data.filters.dateEnd && data.filters.dateStart > data.filters.dateEnd) {
      cancelSnapshot(); listLoading = false; updateBusy();
      observeRecordMedia();
      notify('A data final deve ser igual ou posterior à data inicial.', true); return;
    }
    notify(''); return loadSnapshot(data, { refresh, blocking: refresh || blocking });
  }
  async function loadSnapshot(data = applied, { refresh = false, blocking = true, scrollToTop = false } = {}) {
    if (!opened || destroyed || !root.isConnected) return;
    stopRecordMediaLoads();
    attachmentCounts.reset();
    cancelSnapshot();
    const controller = listAbortController = new AbortController();
    const version = ++listVersion, epoch = session;
    applied = { ...data, filters: { ...data.filters } };
    const matchesCurrentFilters = () => {
      const latest = query(1);
      return data.sort === latest.sort && JSON.stringify(data.filters) === JSON.stringify(latest.filters);
    };
    listBlocking = blocking;
    listLoading = true;
    if (blocking) listStatus.textContent = '';
    updateBusy();
    const task = (blocking ? loadingScreen : recalculatingScreen).beginTask({
      signal: controller.signal,
      isCurrent: () => active(epoch) && version === listVersion && (blocking || matchesCurrentFilters()) });
    task.prepared();
    try {
      const result = await request('snapshot', { ...data, filters: { ...data.filters }, ...(refresh ? { refresh: true } : {}) }, { signal: controller.signal, onProgress: task.report });
      if (!active(epoch) || version !== listVersion) return;
      if (!blocking && !matchesCurrentFilters()) { autoFilters.invalidate(); return; }
      if (!Array.isArray(result?.rows)) throw new Error('Resposta de lançamentos inválida');
      task.acquired();
      const previousPage = page;
      page = result.page ?? data.page; pages = result.pages ?? 1;
      totals.replaceChildren(...TOTALS.map(([totalKey, title]) => {
        const pair = element('div', `lg-total lg-total-${totalKey}`);
        const count = result.totals?.[`${totalKey}Count`] ?? result.totals?.[`${totalKey}Quantity`];
        const value = element('dd', 'lg-total-value');
        if (count != null) value.append(element('span', 'lg-total-count', display(count)), doc.createTextNode(' '),
          element('span', 'lg-total-money', money(result.totals?.[totalKey])));
        else value.append(element('span', 'lg-total-money', money(result.totals?.[totalKey])));
        pair.append(launchGalleryIcon(doc, 'money'), element('dt', '', title), value); return pair;
      }));
      for (const [name, options] of Object.entries(result.filterOptions ?? {})) {
        const control = filterControls.get(name);
        if (control?.tagName === 'SELECT' && Array.isArray(options)) setOptions(control, options, 'Todos');
      }
      if (result.sortOptions?.length) setOptions(sort, result.sortOptions);
      releaseRecordPreviews();
      recordItems.clear();
      productHeadingObserver?.disconnect();
      productHeadings.clear();
      cards.replaceChildren(...result.rows.map(renderCard));
      productHeadings.forEach((_, heading) => { productHeadingObserver?.observe(heading); fitProductHeading(heading); });
      listStatus.replaceChildren(element('p', 'lg-hint', result.rows.length ? `${result.count ?? result.rows.length} lançamento(s)` : 'Nenhum lançamento encontrado para estes filtros.'));
      pageLabel.textContent = `Página ${pages ? page : 0} de ${pages}`;
      if (scrollToTop && page !== previousPage) content.scrollTop = 0;
      task.complete();
      return true;
    } catch (error) {
      if (!active(epoch) || version !== listVersion) return;
      if (controller.signal.aborted) return;
      if (!blocking && !matchesCurrentFilters()) { autoFilters.invalidate(); return; }
      listStatus.replaceChildren(element('p', 'lg-error', failure(error, 'Erro ao carregar lançamentos')),
        button('Tentar novamente', () => {
          autoFilters.sync();
          return matchesCurrentFilters() ? loadSnapshot(data, { refresh, blocking, scrollToTop }) : applyFilters({ refresh, blocking });
        }, { locked: false }));
      return false;
    } finally {
      task.stop();
      if (listAbortController === controller) listAbortController = null;
      if (active(epoch) && version === listVersion) {
        // Keep stale results covered until the newest input has been applied.
        listLoading = autoFilters.hasPendingApplication() && !matchesCurrentFilters(); updateBusy();
        if (!listLoading) observeRecordMedia();
      }
    }
  }

  // Parse in an inert document, walk only text, and never attach parsed nodes.
  // Block boundaries remain readable (including HTML tables from G1).
  function descriptionText(value) {
    const Parser = doc.defaultView?.DOMParser ?? globalThis.DOMParser;
    if (!Parser) return display(value);
    const parsed = new Parser().parseFromString(display(value), 'text/html');
    function walk(node) {
      if (node.nodeType === 3) return node.textContent;
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'SVG', 'MATH'].includes(node.nodeName)) return '';
      const text = [...node.childNodes].map(walk).join('');
      return text + (/^(P|DIV|BR|LI|TR|H[1-6]|SECTION)$/.test(node.nodeName) ? '\n' : /^(TD|TH)$/.test(node.nodeName) ? ' ' : '');
    }
    return walk(parsed.body).replace(/\n[\t ]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function fieldText(name, value) {
    if (/^DESCRI[ÇC][ÃA]O$/i.test(name)) return descriptionText(value);
    if (name === 'CONTA/FORMAPGTO') return display(value) || '—';
    if (name === 'ASSINATURA') return value ? 'Assinatura registrada' : 'Sem assinatura';
    const date = formatGalleryDate(name, value);
    if (date) return date;
    return display(value) || '—';
  }
  function renderRecordMedia(item) {
    const media = recordMedia(item);
    if (!media) return null;
    const host = element('button', 'lg-record-media');
    host.type = 'button';
    host.dataset.lgLock = 'true';
    host.dataset.mediaKind = media.kind;
    host.dataset.itemId = String(item.id);
    const fileName = attachmentFileName(media.attachment);
    host.setAttribute('aria-label', media.kind === 'pdf' ? `Abrir ${fileName || 'arquivo PDF'}`
      : media.kind === 'image' ? `Abrir ${fileName || 'primeiro anexo'}` : 'Abrir anexos do lançamento');
    host.addEventListener('click', () => { if (canChangeDetail()) openRecordAttachments(item); });
    const knownCount = knownGalleryAttachmentCount(item);
    const countLabel = knownCount == null ? attachmentCounts.label(item)
      : `${display(knownCount)} ${Number(knownCount) === 1 ? 'anexo' : 'anexos'}`;
    if (media.kind === 'pdf') {
      host.append(element('span', 'lg-record-pdf-icon', 'PDF'),
        element('span', 'lg-record-media-label', 'ANEXOS'),
        element('span', 'lg-record-attachment-count', countLabel));
      return host;
    }
    if (media.kind === 'attachments') {
      host.append(element('span', 'lg-record-attachment-icon', '📎'),
        element('span', 'lg-record-media-label', 'ANEXOS'),
        element('span', 'lg-record-attachment-count', countLabel));
      return host;
    }
    const image = element('img', 'lg-record-preview');
    image.alt = `Prévia de ${attachmentFileName(media.attachment) || 'imagem anexada'}`;
    image.decoding = 'async';
    const embedded = embeddedImageSource(media.attachment);
    if (embedded) image.src = embedded;
    else if (typeof loadMediaPreview !== 'function' || !fileName) host.classList.add('lg-record-media-unavailable');
    host.append(image, element('span', 'lg-record-attachment-icon', '📎'),
      element('span', 'lg-record-media-label', 'ANEXOS'),
      element('span', 'lg-record-attachment-count', countLabel));
    return host;
  }
  async function loadRecordPreview(item, image, signal) {
    const attachment = recordMedia(item)?.attachment;
    const fileName = attachmentFileName(attachment);
    if (!fileName) return;
    const host = image.parentElement;
    try {
      const reference = attachmentReference(attachment);
      const descriptor = attachment.mediaUrl ? attachment
        : await request('attachment', { id: item.id, fileName, ...(reference ? { source: reference } : {}) }, { signal });
      if (signal.aborted) return;
      const result = await loadMediaPreview(descriptor, { signal });
      const source = typeof result === 'string' ? result : result?.url;
      if (typeof source !== 'string' || !source) return;
      if (signal.aborted || !image.isConnected) {
        if (source.startsWith('blob:')) doc.defaultView?.URL.revokeObjectURL?.(source);
        return;
      }
      image.src = source;
      host.classList.remove('lg-record-media-unavailable');
      host.classList.add('lg-record-media-loaded');
    } catch {
      if (!signal.aborted) host.classList.add('lg-record-media-unavailable');
    }
  }
  function attachmentDescriptors(item, result) {
    const fromRow = attachmentEntries(item);
    if (fromRow.length) return fromRow;
    return attachmentValueEntries(result?.attachments ?? result?.item?.attachments
      ?? result?.item?.fields?.Anexos ?? result?.item?.fields?.ANEXOS);
  }
  function mediaDescriptor(item, attachment, resolved = {}) {
    const source = { ...(attachment && typeof attachment === 'object' ? attachment : {}),
      ...(resolved && typeof resolved === 'object' ? resolved : {}) };
    const fileName = attachmentFileName(source);
    const descriptor = { id: item.id, fileName };
    const mediaUrl = source.mediaUrl ?? source.mediaURL ?? source.downloadUrl ?? source.url;
    if (mediaUrl != null && display(mediaUrl).trim() !== '') descriptor.mediaUrl = mediaUrl;
    for (const name of ['mimeType', 'size', 'type', 'previewUrl', 'thumbnailUrl']) {
      if (source[name] != null && display(source[name]).trim() !== '') descriptor[name] = source[name];
    }
    return descriptor;
  }
  async function resolveMediaDescriptor(item, attachment, epoch) {
    const fileName = attachmentFileName(attachment);
    if (!fileName) return null;
    // Snapshot/detail rows already coming from the authenticated media endpoint
    // can be passed straight through. PowerApps attachment rows usually expose
    // only DisplayName/Value, so resolve those names through the read-only
    // attachment endpoint before handing them to the native viewer.
    if (attachment?.mediaUrl) return mediaDescriptor(item, attachment);
    const reference = attachmentReference(attachment);
    const result = await request('attachment', { id: item.id, fileName,
      ...(reference ? { source: reference } : {}) });
    if (!active(epoch)) return null;
    const resolved = result?.attachment ?? result?.item ?? result;
    const descriptor = mediaDescriptor(item, attachment, resolved);
    if (!descriptor.mediaUrl) throw new Error(`O arquivo ${fileName} não está disponível para visualização`);
    return descriptor;
  }
  function openRecordAttachments(item) {
    external(async epoch => {
      let attachments = attachmentEntries(item);
      if (!attachments.length) attachments = await attachmentCounts.load(item, { force: true, priority: true });
      if (attachments == null) throw new Error('Não foi possível consultar os anexos do lançamento');
      const descriptors = [];
      for (const attachment of attachments) {
        const descriptor = await resolveMediaDescriptor(item, attachment, epoch);
        if (descriptor?.fileName && descriptor.mediaUrl) descriptors.push(descriptor);
      }
      if (!active(epoch)) return;
      if (!descriptors.length) {
        notify('Nenhum anexo disponível para este lançamento.', true);
        return;
      }
      suspended = true; root.hidden = true;
      if (typeof openMediaCollection === 'function') await openMediaCollection(descriptors);
      else if (typeof openMedia === 'function') await openMedia({ ...attachments[0], ...descriptors[0] });
      else throw new Error('Visualizador de anexos indisponível');
    });
  }
  function clusterAction(labelText, value, kind) {
    if (value == null || display(value).trim() === '') return summaryField(labelText, value);
    const pair = element('div', `lg-record-field${kind === 'supplier' ? ' lg-record-supplier' : ' lg-record-order'}`);
    pair.classList.add('lg-record-field--icon', 'lg-record-detail-tile');
    const trigger = button(display(value), () => {
      if (!canChangeDetail()) return;
      void openCluster(kind, value);
    });
    trigger.classList.add('lg-cluster-trigger', 'lg-record-value');
    trigger.dataset.clusterKind = kind;
    trigger.setAttribute('aria-label', `${kind === 'supplier' ? 'Ver lançamentos do fornecedor' : 'Ver pedido agrupado'}: ${display(value)}`);
    pair.append(launchGalleryIcon(doc, kind), element('span', 'lg-record-label', labelText));
    pair.append(trigger);
    pair.append(element('span', 'lg-record-detail-hint', kind === 'order' ? 'Detalhar pedido' : 'Detalhar fornecedor'));
    const chevron = element('span', 'lg-record-chevron', '›');
    chevron.setAttribute('aria-hidden', 'true');
    pair.append(chevron);
    trigger.title = kind === 'order' ? 'Selecionar para detalhar o pedido' : 'Selecionar para detalhar o fornecedor';
    pair.addEventListener('click', event => {
      if (event.target.closest('button') || !opened || destroyed || trigger.disabled || !canChangeDetail()) return;
      focus(trigger);
      trigger.click();
    });
    return pair;
  }
  async function fetchLaunchRows(filters = {}, { signal, parallelPages = 1, onProgress } = {}) {
    const pageSize = 100;
    const concurrency = Math.max(1, Math.min(4, Math.trunc(Number(parallelPages) || 1)));
    // Acquisition stages: discover pagination, read pages, normalize rows.
    // Only a service-declared page total can subdivide the page-reading stage.
    let totalPages = null;
    const pageProgress = new Map();
    const report = value => { try { onProgress?.(value); } catch { /* Progress is optional. */ } };
    const reportPages = () => {
      if (totalPages) report({ percent: (1 + Math.min(1, [...pageProgress.values()].reduce((sum, part) => sum + part, 0) / totalPages)) * 100 / 3 });
    };
    const reportPage = (pageNumber, value) => {
      const percent = value?.percent;
      if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return;
      pageProgress.set(pageNumber, Math.max(pageProgress.get(pageNumber) || 0, percent / 100));
      if (pageNumber === 1 && !totalPages) report({ percent: percent / 3 });
      else reportPages();
    };
    const loadPage = async targetPage => {
      if (targetPage > 100) throw new Error('A consulta ultrapassou o limite seguro de páginas.');
      const result = await request('snapshot', { filters, sort: SORTS[0], page: targetPage, pageSize }, {
        signal, onProgress: value => reportPage(targetPage, value) });
      if (!Array.isArray(result?.rows)) throw new Error('Resposta de lançamentos inválida');
      const reportedPages = Number(result.pages);
      if (Number.isFinite(reportedPages) && reportedPages > 100) throw new Error('A consulta ultrapassou o limite seguro de páginas.');
      reportPage(targetPage, { percent: 100 });
      return result;
    };
    const firstPage = await loadPage(1);
    const pageRows = [firstPage.rows];
    const firstPageCount = Number(firstPage.pages);
    if (Number.isInteger(firstPageCount) && firstPageCount > 0) totalPages = firstPageCount;
    report({ percent: 100 / 3 }); reportPages();
    const reportedCount = Number(firstPage.count);
    let pagesToLoad = Number.isFinite(firstPageCount) && firstPageCount > 0
      ? Math.trunc(firstPageCount)
      : concurrency > 1 && Number.isFinite(reportedCount) && reportedCount > 0
        ? Math.ceil(reportedCount / pageSize)
        : firstPage.rows.length >= pageSize ? 2 : 1;
    if (pagesToLoad > 100) throw new Error('A consulta ultrapassou o limite seguro de páginas.');

    let targetPage = 2;
    while (targetPage <= pagesToLoad) {
      const batch = [];
      while (batch.length < concurrency && targetPage <= pagesToLoad) {
        batch.push(targetPage++);
      }
      const results = await Promise.all(batch.map(loadPage));
      results.forEach((result, index) => {
        const pageNumber = batch[index];
        pageRows[pageNumber - 1] = result.rows;
        const resultPageCount = Number(result.pages);
        if (totalPages && Number.isInteger(resultPageCount) && resultPageCount > totalPages) totalPages = resultPageCount;
        if (Number.isFinite(resultPageCount) && resultPageCount > 0) pagesToLoad = Math.max(pagesToLoad, Math.trunc(resultPageCount));
        else if (result.rows.length >= pageSize) pagesToLoad = Math.max(pagesToLoad, pageNumber + 1);
      });
      if (pagesToLoad > 100) throw new Error('A consulta ultrapassou o limite seguro de páginas.');
      reportPages();
    }

    report({ percent: 200 / 3 });
    const rowsById = new Map();
    for (const rows of pageRows) {
      for (const item of rows ?? []) {
        const id = String(item?.id ?? field(item?.fields, 'ID') ?? '').trim();
        if (id) rowsById.set(id, item);
      }
    }
    const rows = [...rowsById.values()];
    report({ percent: 100 });
    return rows;
  }
  function amountFor(item) {
    const fields = item?.fields;
    const explicit = numericAmount(field(fields, 'VALOR TOTAL', 'TOTAL') ?? item?.total);
    if (explicit != null) return explicit;
    const quantity = numericAmount(field(fields, 'QUANTIDADE', 'QTD'));
    const unitPrice = numericAmount(field(fields, 'VALOR UNITÁRIO', 'VALOR UNITARIO'));
    const freight = numericAmount(field(fields, 'FRETE')) ?? 0;
    if (quantity == null || unitPrice == null) return null;
    return new Decimal(quantity).times(unitPrice).plus(freight)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
  }
  function summarizeLaunchAmounts(rows) {
    let total = 0, missing = 0;
    for (const item of rows) {
      const amount = amountFor(item);
      if (amount == null) missing += 1;
      else total += amount;
    }
    return { total, missing };
  }
  function launchTable(rows, orderId = '') {
    const table = element('table', 'lg-data-table lg-cluster-table');
    const headers = ['ID', 'Data', 'Fornecedor', 'Forma pgto', 'Produto (descrição)', 'Qtd', 'Valor unitário', 'Frete', 'Valor total', 'Valor acumulado', 'Status'];
    const head = element('thead'), heading = element('tr');
    for (const title of headers) heading.append(element('th', '', title));
    head.append(heading);
    const body = element('tbody');
    let accumulated = 0, accumulatedComplete = true;
    for (const item of rows) {
      const fields = item.fields ?? {};
      const amount = amountFor(item);
      if (amount != null) accumulated += amount;
      else accumulatedComplete = false;
      const primaryDate = field(fields, 'DATA DE COMPRA', 'DATA');
      const date = primaryDate ?? depreciationDate(fields, field(fields, 'DATA PGTO EFETUADO'));
      const quantity = field(fields, 'QUANTIDADE', 'QTD');
      const unit = field(fields, 'UNIDADE', 'UN');
      const quantityLabel = [quantityFieldValue(quantity), unit].filter(value => value != null && display(value).trim()).map(display).join(' ');
      const unitPrice = moneyFieldValue(field(fields, 'VALOR UNITÁRIO', 'VALOR UNITARIO')) ?? '—';
      const cells = [item.id, fieldText('DATA', date) || '—', field(fields, 'FORNECEDOR') ?? '—',
          field(fields, 'FORMAPGTO', 'FORMA PGTO', 'FORMA DE PAGAMENTO', 'CONTA') ?? '—',
          field(fields, 'PRODUTO', 'DESCRIÇÃO', 'DESCRICAO') ?? '—', quantityLabel || '—',
          unitPrice,
          fieldText('FRETE', field(fields, 'FRETE')) || '—', amount == null ? fieldText('VALOR TOTAL', field(fields, 'VALOR TOTAL')) || '—' : money(amount),
          accumulatedComplete ? money(accumulated) : '—', field(fields, 'CONCLUÍDO', 'STATUS') ?? '—'];
      const rowNode = element('tr');
      rowNode.dataset.launchId = String(item.id);
      for (const value of cells) rowNode.append(element('td', '', display(value)));
      body.append(rowNode);
    }
    table.append(head, body);
    const wrapper = element('div', 'lg-cluster-table-wrap');
    wrapper.append(table);
    const totals = element('div', 'lg-cluster-summary');
    const amounts = summarizeLaunchAmounts(rows);
    const totalLabel = amounts.missing ? `Total incompleto · parcial ${money(amounts.total)}` : money(amounts.total);
    const countLabel = `${rows.length} lançamento(s)${amounts.missing ? ` · ${amounts.missing} sem valor total` : ''}`;
    totals.append(element('span', '', countLabel), element('strong', '', totalLabel));
    if (orderId) totals.setAttribute('aria-label', `Total dos lançamentos do pedido ${orderId}: ${totalLabel}`);
    return { table: wrapper, totals, ...amounts };
  }
  function supplierOrderGroups(rows) {
    const groups = new Map();
    for (const item of rows) {
      const value = clusterKey(field(item.fields, 'AGRUPAR'));
      const orderId = /^[1-9]\d*$/.test(value) ? value : '';
      if (!groups.has(orderId)) groups.set(orderId, []);
      groups.get(orderId).push(item);
    }
    return groups;
  }
  function supplierClusterField(label, value, tone = '') {
    const tile = element('span', `lg-supplier-cluster-field${tone ? ` lg-supplier-cluster-field--${tone}` : ''}`);
    tile.append(element('span', 'lg-supplier-cluster-label', label),
      element('strong', 'lg-supplier-cluster-value', display(value) || '—'));
    return tile;
  }
  function supplierLaunchCard(item) {
    const fields = item.fields ?? {};
    const card = element('article', 'lg-supplier-launch');
    card.dataset.launchId = String(item.id);
    const date = field(fields, 'DATA DE COMPRA', 'DATA') ?? depreciationDate(fields, field(fields, 'DATA PGTO EFETUADO'));
    const quantity = field(fields, 'QUANTIDADE', 'QTD');
    const unit = field(fields, 'UN', 'UNIDADE');
    const quantityLabel = [quantityFieldValue(quantity), unit].filter(value => value != null && display(value).trim()).map(display).join(' ');
    const amount = amountFor(item);
    const details = element('div', 'lg-supplier-launch-grid');
    details.append(
      supplierClusterField('ID LANÇAMENTO', item.id, 'id'),
      supplierClusterField('DATA', fieldText('DATA', date)),
      supplierClusterField('PRODUTO', field(fields, 'PRODUTO', 'DESCRIÇÃO', 'DESCRICAO'), 'wide'),
      supplierClusterField('VALOR UNITÁRIO', moneyFieldValue(field(fields, 'VALOR UNITÁRIO', 'VALOR UNITARIO'))),
      supplierClusterField('QTD', quantityLabel),
      supplierClusterField('FRETE', moneyFieldValue(field(fields, 'FRETE'))),
      supplierClusterField('VALOR TOTAL', amount == null ? '—' : money(amount), 'total'),
    );
    card.append(details);
    return card;
  }
  function supplierOrderListing(groups, orders, supplier, rows) {
    const container = element('section', 'lg-supplier-orders');
    for (const [orderId, launches] of groups) {
      const order = orders.get(orderId);
      const fields = order?.fields ?? {};
      const amounts = summarizeLaunchAmounts(launches);
      const orderTotal = numericAmount(field(fields, 'VALORTOTAL', 'VALOR TOTAL'));
      const supplierTotal = amounts.missing ? `Parcial ${money(amounts.total)}` : money(amounts.total);
      const orderPaymentDate = field(fields, 'DATAPGTOEFETUADO', 'DATA PGTO EFETUADO');
      const launchPaymentDates = [...new Set(launches.map(item => {
        const paid = field(item.fields, 'DATA PGTO EFETUADO');
        return paid == null ? '' : fieldText('DATA PGTO EFETUADO', depreciationDate(item.fields, paid));
      }).filter(Boolean))];
      const paymentDate = orderPaymentDate != null ? fieldText('DATA PGTO EFETUADO', orderPaymentDate) : launchPaymentDates.join(' · ');
      const cluster = element('details', 'lg-supplier-order');
      cluster.dataset.orderId = orderId;
      const summary = element('summary', 'lg-supplier-order-summary');
      const overview = element('span', 'lg-supplier-order-grid');
      overview.append(
        supplierClusterField('ID PEDIDO', orderId || 'Sem pedido', 'id'),
        supplierClusterField('FORNECEDOR', field(fields, 'FORNECEDOR') ?? supplier),
        supplierClusterField('DATA PGTO EFETUADO', paymentDate),
        supplierClusterField(orderId ? 'VALOR TOTAL DO PEDIDO' : 'VALOR TOTAL DOS LANÇAMENTOS',
          orderId ? (orderTotal == null ? '—' : money(orderTotal)) : supplierTotal, 'total'),
      );
      summary.append(overview, element('span', 'lg-supplier-order-chevron', ''));
      const body = element('div', 'lg-supplier-order-body');
      for (const item of launches) body.append(supplierLaunchCard(item));
      if (orderId && (orderTotal == null || amounts.missing || Math.abs(orderTotal - amounts.total) >= 0.005)) {
        const subtotal = element('div', 'lg-cluster-summary lg-supplier-subtotal');
        subtotal.append(element('span', '', 'Total dos lançamentos deste fornecedor'), element('strong', '', supplierTotal));
        body.append(subtotal);
      }
      cluster.append(summary, body);
      container.append(cluster);
    }
    const amounts = summarizeLaunchAmounts(rows);
    const totals = element('div', 'lg-cluster-summary lg-supplier-subtotal');
    totals.append(element('span', '', `${rows.length} lançamento(s)${amounts.missing ? ` · ${amounts.missing} sem valor total` : ''}`),
      element('strong', '', amounts.missing ? `Total incompleto · parcial ${money(amounts.total)}` : money(amounts.total)));
    return [container, totals];
  }
  function renderOrderHeader(order, orderId, launches) {
    const fields = order?.fields ?? {};
    const overview = element('section', 'lg-order-overview');
    overview.append(element('h3', 'lg-order-overview-title', 'CABEÇALHO DO PEDIDO'));
    const grid = element('div', 'lg-order-overview-grid');
    const entries = [
      ['ID', order?.id ?? orderId, 'id'],
      ['DATA PGTO EFETUADO', field(fields, 'DATAPGTOEFETUADO', 'DATA PGTO EFETUADO') || 'EM BRANCO', 'warning'],
      ['FILIAL', field(fields, 'FILIAL') || 'EM BRANCO', ''],
      ['FORNECEDOR', field(fields, 'FORNECEDOR') || 'EM BRANCO', ''],
      ['FORMA PGTO', field(fields, 'FORMAPGTO', 'FORMA PGTO', 'FORMA DE PAGAMENTO') || 'EM BRANCO', ''],
      ['VALOR TOTAL', field(fields, 'VALORTOTAL', 'VALOR TOTAL') ?? 'EM BRANCO', ''],
      ['OBS', field(fields, 'OBS') || 'SEM OBS', 'warning'],
      ['NOTA FISCAL', field(fields, 'NOTA FISCAL') || 'PENDENTE', 'warning'],
      ['OBS FISCAL', field(fields, 'OBS FISCAL') || 'EM BRANCO', 'warning'],
      ['STATUS', field(fields, 'STATUS') || 'EM BRANCO', 'warning'],
    ];
    for (const [name, value, tone] of entries) {
      const tile = element('div', `lg-order-overview-tile${tone ? ` lg-order-overview-${tone}` : ''}`);
      const formatted = name === 'VALOR TOTAL' && numericAmount(value) != null
        ? money(numericAmount(value)) : fieldText(name, value);
      tile.append(element('span', '', name), element('strong', '', formatted));
      grid.append(tile);
    }
    overview.append(grid);
    const expected = numericAmount(field(fields, 'VALORTOTAL', 'VALOR TOTAL'));
    const amounts = summarizeLaunchAmounts(launches);
    const actual = amounts.total;
    const difference = expected == null || !launches.length || amounts.missing ? null : expected - actual;
    const reconciled = difference != null && Math.abs(difference) < 0.005;
    const reconcile = element('div', `lg-order-reconcile${reconciled ? ' lg-order-reconcile-ok' : ''}`);
    const statusText = !launches.length ? 'Não foi possível comparar: o pedido não possui lançamentos vinculados.'
      : amounts.missing ? `Não foi possível comparar: ${amounts.missing} lançamento(s) sem valor total.`
        : expected == null ? 'Não foi possível comparar: o pedido não informa o valor total.'
      : reconciled ? 'Valores conferem.' : `Diferença de ${money(difference)} entre pedido e lançamentos.`;
    reconcile.append(element('strong', '', statusText),
      element('span', '', `Valor do pedido: ${expected == null ? '—' : money(expected)} · Soma dos lançamentos: ${amounts.missing ? `incompleta (parcial ${money(actual)})` : money(actual)}`));
    return { overview, reconcile };
  }
  function cancelClusterLoad() {
    if (clusterTimer != null) clearTimeout(clusterTimer);
    clusterTimer = null;
    if (clusterAbortController) {
      clusterAbortController.abort();
      clusterAbortController = null;
    }
  }
  async function openCluster(kind, value) {
    if (!opened || destroyed || !canChangeDetail()) return;
    cancelClusterLoad();
    const controller = new AbortController();
    const signal = controller.signal;
    clusterAbortController = controller;
    if (clusterPanel.hidden) clusterReturnFocus = doc.activeElement;
    const epoch = session, version = ++clusterVersion;
    const rawValue = String(value ?? '').trim();
    clusterPanel.hidden = false;
    clusterPanel.setAttribute('aria-busy', 'true');
    const title = kind === 'supplier' ? 'Pedidos do fornecedor' : `Pedido agrupado #${display(value)}`;
    const closeButton = button('Fechar', closeCluster, { locked: false });
    closeButton.classList.add('lg-detail-close');
    const indicator = createLoadingIndicator(doc, "Carregando informações…");
    clusterPanel.replaceChildren(element('div', 'lg-detail-header', ''), indicator);
    const heading = element('h2', 'lg-section-title', title);
    clusterPanel.querySelector('.lg-detail-header').replaceChildren(heading, closeButton);
    focus(closeButton);
    const task = beginLoadingTask(indicator, { signal,
      isCurrent: () => active(epoch) && version === clusterVersion && !clusterPanel.hidden });
    task.prepared();
    const timeout = Math.max(1, Number(clusterTimeoutMs) || 30_000);
    clusterTimer = setTimeout(() => {
      if (!active(epoch) || version !== clusterVersion || clusterPanel.hidden) return;
      controller.abort();
      clusterAbortController = null;
      clusterTimer = null;
      clusterVersion += 1;
      clusterPanel.setAttribute('aria-busy', 'false');
      const retry = button('Tentar novamente', () => { void openCluster(kind, value); }, { locked: false });
      clusterPanel.replaceChildren(clusterPanel.querySelector('.lg-detail-header'),
        element('p', 'lg-error', 'A consulta demorou mais que o esperado. Verifique a conexão e tente novamente.'), retry);
      focus(retry);
    }, timeout);
    try {
      if (kind === 'supplier') {
        const results = await fetchLaunchRows({ supplier: rawValue }, { signal, onProgress: progress => {
          task.report({ ...progress, percent: (progress?.percent ?? 0) * .65 });
        } });
        if (!active(epoch) || version !== clusterVersion || clusterPanel.hidden) return;
        const supplierRows = results.filter(item => clusterKey(field(item.fields, 'FORNECEDOR')) === clusterKey(rawValue));
        const groups = supplierOrderGroups(supplierRows);
        const orderIds = [...groups.keys()].filter(Boolean);
        const orders = new Map();
        let orderWarning;
        if (orderIds.length && typeof loadOrderSnapshot === 'function') {
          try {
            const snapshot = await loadOrderSnapshot({ ...(orderIds.length === 1 ? { id: orderIds[0] } : {}), signal,
              onProgress: progress => task.report({ ...progress, percent: 65 + (progress?.percent ?? 0) * .35 }) });
            if (!Array.isArray(snapshot?.rows)) throw new Error('Pedidos indisponíveis.');
            for (const order of snapshot.rows) {
              const orderId = clusterKey(order.id ?? field(order.fields, 'ID'));
              if (groups.has(orderId)) orders.set(orderId, order);
            }
          } catch (error) {
            if (signal.aborted) throw error;
            orderWarning = element('p', 'lg-hint', 'Não foi possível consultar os cabeçalhos dos pedidos. Os lançamentos encontrados estão disponíveis abaixo.');
          }
        }
        if (!active(epoch) || version !== clusterVersion || clusterPanel.hidden) return;
        task.acquired();
        const introduction = element('p', 'lg-cluster-intro', `Lançamentos de ${display(value)} agrupados por pedido.`);
        const content = supplierRows.length ? [introduction, ...(orderWarning ? [orderWarning] : []), ...supplierOrderListing(groups, orders, rawValue, supplierRows)]
          : [introduction, element('p', 'lg-hint', 'Nenhum lançamento encontrado para este fornecedor.')];
        clusterPanel.replaceChildren(clusterPanel.querySelector('.lg-detail-header'), ...content);
        task.complete();
      } else {
        if (!rawValue || !clusterKey(rawValue)) throw new Error('O valor de AGRUPAR não identifica um pedido válido.');
        if (typeof loadOrderSnapshot !== 'function') throw new Error('A consulta de pedidos do SharePoint não está disponível nesta sessão.');
        if (typeof loadLaunchGroup !== 'function') throw new Error('A consulta filtrada de LANCAMENTOS não está disponível nesta sessão.');
        // Two independent source reads followed by the selected sparse-record batch.
        const parts = [0, 0, 0];
        const partProgress = index => value => {
          const percent = value?.percent;
          if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return;
          parts[index] = Math.max(parts[index], percent / 100);
          task.report({ percent: parts.reduce((sum, part) => sum + part, 0) * 100 / parts.length });
        };
        const orderProgress = partProgress(0), linksProgress = partProgress(1), hydrationProgress = partProgress(2);
        const [orders, launchRows] = await Promise.all([
          Promise.resolve(loadOrderSnapshot({ id: rawValue, signal, onProgress: orderProgress }))
            .then(result => { orderProgress({ percent: 100 }); return result; }),
          Promise.resolve(loadLaunchGroup(rawValue, { signal, onProgress: linksProgress }))
            .then(result => { linksProgress({ percent: 100 }); return result; }),
        ]);
        if (!active(epoch) || version !== clusterVersion || clusterPanel.hidden) return;
        if (!Array.isArray(orders?.rows)) throw new Error('O SharePoint não devolveu os pedidos.');
        const order = orders.rows.find(item => clusterKey(item.id ?? field(item.fields, 'ID')) === clusterKey(rawValue));
        const linkedIds = (Array.isArray(launchRows) ? launchRows : [])
          .filter(item => clusterKey(field(item.fields, 'AGRUPAR')) === clusterKey(rawValue));
        const linked = [...linkedIds];
        const sparse = linkedIds.map((item, index) => ({ item, index })).filter(({ item }) =>
          ['DATA', 'FORNECEDOR', 'PRODUTO', 'QUANTIDADE', 'VALOR UNITÁRIO', 'FRETE']
            .filter(name => field(item.fields, name) != null).length < 3);
        const failedIds = [];
        let sparseCursor = 0;
        let loadMoreError = '';
        const current = () => active(epoch) && version === clusterVersion && !clusterPanel.hidden;
        async function hydrateNext(batchSignal, isLive = current, onProgress) {
          const fallback = sparse.slice(sparseCursor, sparseCursor + MAX_SPARSE_ORDER_DETAILS);
          const progress = fallback.map(() => 0);
          const reportItem = (index, value) => {
            const percent = value?.percent;
            if (!isLive() || typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return;
            progress[index] = Math.max(progress[index], percent / 100);
            onProgress?.({ percent: progress.reduce((sum, part) => sum + part, 0) * 100 / fallback.length });
          };
          if (!fallback.length && isLive()) onProgress?.({ percent: 100 });
          for (let offset = 0; offset < fallback.length; offset += 4) {
            const batch = await Promise.allSettled(fallback.slice(offset, offset + 4).map(({ item }, index) =>
              request('detail', { id: item.id }, { signal: batchSignal, onProgress: value => reportItem(offset + index, value) })));
            if (!isLive()) return;
            batch.forEach((result, index) => {
              const expectedId = String(fallback[offset + index].item.id);
              const item = result.status === 'fulfilled' ? result.value?.item : null;
              if (String(item?.id) !== expectedId
                || clusterKey(field(item?.fields, 'AGRUPAR')) !== clusterKey(rawValue)) {
                failedIds.push(expectedId);
              } else {
                linked[fallback[offset + index].index] = item;
                reportItem(offset + index, { percent: 100 });
              }
            });
          }
          if (isLive()) sparseCursor += fallback.length;
        }
        async function loadMore() {
          if (!current() || clusterPanel.getAttribute('aria-busy') === 'true') return;
          const nextController = new AbortController();
          clusterAbortController = nextController;
          clusterPanel.setAttribute('aria-busy', 'true');
          let timedOut = false;
          const timeoutMarker = Symbol('load-more-timeout');
          const deadline = new Promise(resolve => {
            clusterTimer = setTimeout(() => {
              timedOut = true;
              nextController.abort();
              resolve(timeoutMarker);
            }, timeout);
          });
          try {
            const outcome = await Promise.race([
              hydrateNext(nextController.signal, () => current() && !timedOut), deadline,
            ]);
            loadMoreError = outcome === timeoutMarker
              ? 'A consulta dos próximos lançamentos demorou mais que o esperado. Tente novamente.' : '';
            if (current()) renderOrderPanel();
          } catch (error) {
            loadMoreError = failure(error, 'Não foi possível carregar os próximos lançamentos');
            if (current()) renderOrderPanel();
          } finally {
            if (clusterAbortController === nextController) {
              clearTimeout(clusterTimer);
              clusterTimer = null;
              clusterAbortController = null;
            }
            if (current()) clusterPanel.setAttribute('aria-busy', 'false');
          }
        }
        function renderOrderPanel() {
          const pendingIds = sparse.slice(sparseCursor).map(({ item }) => String(item.id));
          const content = [];
          if (loadMoreError) content.push(element('p', 'lg-error', loadMoreError));
          if (failedIds.length) content.push(element('p', 'lg-error', failedIds.length === 1
            ? `O lançamento ${failedIds[0]} não pôde ser carregado. O total permanece incompleto; reabra o pedido para tentar novamente.`
            : `Os lançamentos ${failedIds.join(', ')} não puderam ser carregados. O total permanece incompleto; reabra o pedido para tentar novamente.`));
          if (pendingIds.length) content.push(element('p', 'lg-hint',
            `Os lançamentos ${pendingIds.join(', ')} ainda não foram carregados. O total permanece incompleto.`));
          if (!order) content.push(element('p', 'lg-error', `Pedido #${rawValue} não encontrado na lista do SharePoint.`));
          if (!linked.length) content.push(element('p', 'lg-hint', `Nenhum lançamento encontrado com AGRUPAR = ${rawValue}.`));
          if (order) {
            const headerData = renderOrderHeader(order, rawValue, linked);
            content.push(headerData.overview, headerData.reconcile);
          }
          if (linked.length) {
            content.push(element('h3', 'lg-cluster-table-title', `Lançamentos vinculados ao pedido ${rawValue}`));
            const listing = launchTable(linked, rawValue);
            content.push(listing.table, listing.totals);
          }
          if (pendingIds.length) content.push(button('Carregar próximos lançamentos', () => { void loadMore(); }, { locked: false }));
          clusterPanel.replaceChildren(clusterPanel.querySelector('.lg-detail-header'), ...content);
        }
        await hydrateNext(signal, current, hydrationProgress);
        if (!current()) return;
        task.acquired();
        renderOrderPanel();
        if (order && !failedIds.length && sparseCursor === sparse.length) task.complete();
      }
      focus(closeButton);
    } catch (error) {
      if (!active(epoch) || version !== clusterVersion || clusterPanel.hidden) return;
      cancelClusterLoad();
      const retry = button('Tentar novamente', () => { void openCluster(kind, value); }, { locked: false });
      clusterPanel.replaceChildren(clusterPanel.querySelector('.lg-detail-header'), element('p', 'lg-error', failure(error, 'Não foi possível carregar o agrupamento')), retry);
      focus(retry);
    } finally {
      task.stop();
      if (clusterAbortController === controller) {
        if (clusterTimer != null) clearTimeout(clusterTimer);
        clusterTimer = null;
        clusterAbortController = null;
      }
      if (active(epoch) && version === clusterVersion && !clusterPanel.hidden) clusterPanel.setAttribute('aria-busy', 'false');
    }
  }
  function closeCluster() {
    cancelClusterLoad();
    ++clusterVersion;
    clusterPanel.hidden = true;
    clusterPanel.setAttribute('aria-busy', 'false');
    clusterPanel.replaceChildren();
    const returnTo = clusterReturnFocus;
    clusterReturnFocus = null;
    if (opened && !destroyed) focus(returnTo?.isConnected ? returnTo : root.querySelector('.lg-cluster-trigger'));
  }
  function renderCard(item) {
    recordItems.set(String(item.id), item);
    const fields = item.fields ?? {};
    const product = field(fields, 'PRODUTO') ?? 'Lançamento';
    const quantity = quantityFieldValue(field(fields, 'QUANTIDADE', 'QTD'));
    const unit = field(fields, 'UN', 'UNIDADE');
    const quantityText = quantity == null ? undefined : `${display(quantity)}${unit == null ? '' : ` ${display(unit)}`}`;
    const totalValue = field(fields, 'VALOR TOTAL', 'TOTAL') ?? money(item.total);
    const card = element('article', 'lg-card lg-record');
    card.dataset.itemId = String(item.id);
    const recordPreview = renderRecordMedia(item);
    if (recordPreview) card.classList.add('lg-record--with-media');
    const identity = element('header', 'lg-record-heading');
    // The launch flow stores “Digite a observação” in DESCRIÇÃO (SharePoint field_16).
    const observation = descriptionText(field(fields, 'DESCRIÇÃO', 'DESCRICAO')).replace(/\s+/g, ' ').trim();
    const productTitle = element('h2', 'lg-record-product', observation ? `${display(product)}(${observation})` : display(product));
    if (observation) {
      productTitle.classList.add('lg-record-product--observed');
      productTitle.setAttribute('aria-label', productTitle.textContent);
      productTitle.title = productTitle.textContent;
      productHeadings.set(productTitle, productTitle.textContent);
    }
    identity.append(element('span', 'lg-record-id', display(field(fields, 'ID') ?? item.id)),
      productTitle);
    const headingSummary = element('div', 'lg-record-heading-summary');
    const stage = field(fields, 'ETAPA') ?? field(fields, 'ETAPA OBRA', 'ETAPA DA OBRA');
    if (stage != null) {
      const stageCluster = element('span', 'lg-record-stage');
      stageCluster.append(element('span', 'lg-record-label', 'Etapa'), element('span', '', display(stage).trim()));
      headingSummary.append(stageCluster);
    }
    const status = field(fields, 'CONCLUÍDO', 'CONCLUIDO', 'STATUS');
    if (status) {
      const normalizedStatus = key(status);
      const statusClass = normalizedStatus.includes('FINALIZADO') || normalizedStatus.includes('PAGO')
        ? 'lg-status-final' : normalizedStatus.includes('PENDENTE') ? 'lg-status-pending' : 'lg-status-other';
      headingSummary.append(element('span', `lg-record-status ${statusClass}`, display(status)));
    }
    const total = summaryField('VALOR TOTAL', display(moneyFieldValue(totalValue)).replace(/\u00a0/g, ' '), '', 'money');
    const paidDate = field(fields, 'DATA PGTO EFETUADO', 'DATA DE PAGAMENTO', 'DATA PAGAMENTO');
    const paymentSummary = element('div', 'lg-record-payment-summary');
    paymentSummary.append(summaryField('DATA PGTO EFETUADO', depreciationDate(fields, paidDate) ?? '—', 'lg-record-payment-date', 'calendar'));
    if (total) { total.classList.add('lg-record-total'); paymentSummary.append(total); }
    const headingActions = recordActions.render(item);
    headingActions.classList.add('lg-record-header-actions');
    identity.append(headingActions, paymentSummary, headingSummary);

    const summary = element('section', 'lg-record-summary');
    const supplier = field(fields, 'FORNECEDOR');
    const group = field(fields, 'AGRUPAR');
    const plannedDate = field(fields, 'DATA PGTO PREVISTO', 'DATA PREVISTO PGTO', 'DATA PREVISTO');
    const summaryFields = element('div', 'lg-record-summary-fields');
    summaryFields.append(...[
      clusterAction('FORNECEDOR', supplier, 'supplier'),
      clusterAction('PEDIDO', group, 'order'),
      !paidDate ? summaryField('PREVISTO', formatGalleryDate('DATA PGTO PREVISTO', depreciationDate(fields, plannedDate)) ?? depreciationDate(fields, plannedDate),
        'lg-record-payment-date', 'calendar') : null,
    ].filter(Boolean));

    const finance = element('section', 'lg-record-group lg-record-finance lg-record-values');
    const values = [
      ['VALOR UNITÁRIO', moneyFieldValue(field(fields, 'VALOR UNITÁRIO', 'VALOR UNITARIO')), 'lg-record-unit-price', 'price'],
      ['QUANTIDADE', quantityText, 'lg-record-quantity', 'quantity'],
      ['FRETE', moneyFieldValue(field(fields, 'FRETE')) ?? '—', 'lg-record-freight', 'freight'],
      // The service's total already includes freight; never add it a second time.
      ['TOTAL COM FRETE', amountFor(item) == null ? '—' : money(amountFor(item)), 'lg-record-total-with-freight', 'calculator'],
    ];
    for (const [name, value, className, iconName] of values) {
      const entry = summaryField(name, value, className, iconName);
      if (entry) finance.append(entry);
    }
    if (!summaryFields.childElementCount) summaryFields.hidden = true;
    if (!finance.childElementCount) finance.hidden = true;

    const main = element('div', 'lg-record-main');
    const branch = field(fields, 'FILIAL');
    const commercial = element('section', 'lg-record-group lg-record-commercial');
    commercial.append(...[
      summaryField('FILIAL', branch),
      summaryField('ETAPA', stage),
    ].filter(Boolean));

    const execution = element('section', 'lg-record-group lg-record-execution lg-record-dates');
    execution.append(element('h3', 'lg-record-section-title', '▦ Datas'));
    const dateEntries = [
      ['DATA DE COMPRA', field(fields, 'DATA DE COMPRA', 'DATA')],
      ['DATA PREVISTO PGTO', depreciationDate(fields, field(fields, 'DATA PGTO PREVISTO', 'DATA PREVISTO PGTO', 'DATA PREVISTO'))],
      ['DATA DE RMS', field(fields, 'DATA DE RMS', 'DATA RMS')],
      ['DATA DE LIQUIDAÇÃO', field(fields, 'DATA DE LIQUIDAÇÃO', 'DATA LIQUIDAÇÃO')],
      ['CRIADO', field(fields, 'CRIADO', 'CREATED')],
      ['MODIFICAÇÕES', field(fields, 'MODIFICAÇÕES', 'MODIFICACOES', 'MODIFICADO')],
    ];
    for (const [name, value] of dateEntries) {
      const date = summaryField(name, value);
      if (date) execution.append(date);
    }
    const meta = element('section', 'lg-record-group lg-record-meta');
    const metaValues = [
      ['TIPO DE OPERAÇÃO', field(fields, 'TIPO DE OPERAÇÃO', 'TIPO OPERACAO')],
      ['ID PEDIDO', field(fields, 'ID PEDIDO', 'PEDIDO')],
      ['ADICIONADO POR', creatorName(item)],
      ['MODIFICAÇÕES', field(fields, 'MODIFICAÇÕES', 'MODIFICACOES', 'MODIFICADO POR', 'MODIFICADO')],
      ['AVALIAÇÃO', field(fields, 'AVALIAÇÃO', 'AVALIACAO')],
    ];
    for (const [name, value] of metaValues) {
      const entry = summaryField(name, value);
      if (entry) meta.append(entry);
    }
    if (execution.children.length <= 1) execution.hidden = true;
    if (!finance.childElementCount) finance.hidden = true;
    if (!meta.childElementCount) meta.hidden = true;
    main.append(commercial, execution, meta);

    const badges = element('div', 'lg-record-badges');
    const badgeValues = [
      ['lg-badge-approval', field(fields, 'APROVAÇÃO', 'APROVACAO', 'STATUS APROVAÇÃO', 'STATUS APROVACAO')],
      ['lg-badge-rating', field(fields, 'AVALIAÇÃO', 'AVALIACAO')],
    ];
    for (const [className, value] of badgeValues) {
      if (value == null || display(value).trim() === '') continue;
      badges.append(element('span', `lg-record-badge ${className}`, display(value)));
    }
    const extra = element('section', 'lg-record-extra');
    extra.id = `lg-launch-extra-${String(item.id).replace(/[^A-Za-z0-9_-]/g, '-')}`;
    extra.hidden = true;
    extra.append(main, badges);
    const expand = button('Ver mais informações', () => {
      const expanded = expand.getAttribute('aria-expanded') === 'true';
      extra.hidden = expanded;
      expand.setAttribute('aria-expanded', String(!expanded));
      expand.textContent = expanded ? 'Ver mais informações' : 'Ver menos informações';
    });
    expand.classList.add('lg-record-expand');
    expand.setAttribute('aria-expanded', 'false');
    expand.setAttribute('aria-controls', extra.id);
    const body = element('div', 'lg-record-content');
    summary.append(identity, summaryFields);
    if (!finance.hidden) summary.append(finance);
    const description = summaryField('DESCRIÇÃO', field(fields, 'DESCRIÇÃO', 'DESCRICAO'), 'lg-record-description');
    if (description?.querySelector('.lg-record-value').textContent.trim()) summary.append(description);
    const account = display(field(fields, 'CONTA')).trim();
    const paymentMethod = display(field(fields, 'FORMAPGTO', 'FORMA PGTO', 'FORMA DE PAGAMENTO')).trim();
    const samePayment = paymentMethod.normalize('NFC').toUpperCase() === account.normalize('NFC').toUpperCase();
    const paymentText = [account, paymentMethod && !samePayment ? paymentMethod : '']
      .filter(Boolean).join(' / ') || '—';
    summary.append(summaryField('CONTA/FORMAPGTO', paymentText, 'lg-record-payment-method', 'payment'));
    summary.append(expand);
    body.append(summary, extra);
    card.classList.add('gallery-record-card');
    card.append(...(recordPreview ? [recordPreview] : []), body);
    return card;
  }
  function canChangeDetail() {
    if (busy) return false;
    if (review || editor?.controls.some(({ control, initial }) => (control.type === 'checkbox' ? control.checked : control.value) !== initial)) {
      notify('Conclua ou cancele a edição/confirmação aberta antes de trocar de lançamento.', true); return false;
    }
    return true;
  }
  async function loadDetail(id) {
    if (!opened || destroyed) return;
    detailAbortController?.abort();
    const controller = detailAbortController = new AbortController();
    selectedId = id;
    const version = ++detailVersion, epoch = session;
    detailLoading = true; panel.hidden = false;
    const indicator = createLoadingIndicator(doc, `Carregando edição de #${id}…`);
    panel.replaceChildren(editorHeader(id), indicator); updateBusy();
    const task = beginLoadingTask(indicator, {
      signal: controller.signal,
      isCurrent: () => active(epoch) && version === detailVersion && !panel.hidden });
    task.prepared();
    try {
      const result = await request('detail', { id }, { signal: controller.signal, onProgress: task.report });
      if (!active(epoch) || version !== detailVersion) return;
      if (!result?.item?.fields) throw new Error('Resposta de edição inválida');
      task.acquired();
      current = result; needsDetailRefresh = false; pendingAttachmentName = null;
      renderDetail(); reveal(panel); focus(editor?.form?.querySelector('.sfs-trigger, input:not([hidden]), textarea') ?? panel);
      task.complete();
    } catch (error) {
      if (!active(epoch) || version !== detailVersion) return;
      current = null;
      panel.replaceChildren(editorHeader(id), element('p', 'lg-error', failure(error, `Erro ao abrir #${id}`)),
        button('Tentar novamente', () => loadDetail(id)), button('Fechar edição', dismissDetail));
    } finally {
      task.stop();
      if (detailAbortController === controller) detailAbortController = null;
      if (active(epoch) && version === detailVersion) { detailLoading = false; updateBusy(); }
    }
  }
  function dismissDetail() {
    if (busy) return;
    detailAbortController?.abort(); detailAbortController = null;
    const origin = editorOrigin; editorOrigin = null;
    clearReview(); clearEditor();
    ++detailVersion; detailLoading = false; current = null; selectedId = null; pendingAttachmentName = null;
    panel.hidden = true; panel.replaceChildren(); updateBusy();
    focus(origin?.trigger);
    if (origin) { content.scrollTop = origin.scrollTop; content.scrollLeft = origin.scrollLeft; }
  }
  function clearEditor() {
    editor?.pickers?.destroy();
    editor?.form?.remove();
    editor = null;
  }
  function clearReview() { review = null; reviewHost.hidden = true; reviewHost.replaceChildren(); }
  function dismissReview() { clearReview(); focus(editor?.form?.querySelector('.lg-editor-review') ?? panel); }
  reviewHost.addEventListener('click', event => {
    event.stopPropagation();
    if (event.target === reviewHost && !reviewHost.hidden && !busy) dismissReview();
  });
  function editorHeader(id) {
    const title = element('h2', 'lg-section-title', `Lançamento #${id}`);
    const close = button('←', dismissDetail);
    close.classList.add('gallery-editor-back');
    close.dataset.galleryEditorBack = '';
    close.setAttribute('aria-label', 'Voltar à galeria sem salvar');
    close.title = 'Voltar à galeria sem salvar';
    const detailHeader = element('div', 'lg-detail-header gallery-editor-header'); detailHeader.append(close, title);
    return detailHeader;
  }
  function renderDetail() {
    clearReview(); clearEditor();
    const item = current.item;
    panel.replaceChildren(editorHeader(item.id));
    panel.append(reviewHost);
    if (current.editFields?.length) beginEditor('update', { fromRender: true });
    else panel.insertBefore(element('p', 'lg-error', 'Os campos de edição deste lançamento não estão disponíveis.'), reviewHost);
    updateBusy();
  }
  function modified() { return current.item.expectedModified ?? current.item.fields.Modified ?? current.item.fields.Modificado; }
  function uuid() {
    const crypto = doc.defaultView?.crypto ?? globalThis.crypto;
    if (crypto?.randomUUID) return crypto.randomUUID();
    if (!crypto?.getRandomValues) throw new Error('Gerador seguro de identificador indisponível');
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  function editorFieldChanged({ definition, control, initial }) {
    if (control.type === 'checkbox') return control.checked !== initial;
    const value = control.value;
    if (['number', 'decimal', 'currency', 'integer'].includes(String(definition.type).toLowerCase())
      && value !== '' && initial !== '' && Number.isFinite(Number(value)) && Number.isFinite(Number(initial))) {
      return Number(value) !== Number(initial);
    }
    return String(value) !== String(initial);
  }
  function beginEditor(operation, { fromRender = false } = {}) {
    if ((busy && !fromRender) || review) return;
    if (editor) {
      if (editor.controls.some(editorFieldChanged)) {
        notify('Reveja ou cancele as alterações antes de iniciar outra operação.', true); return;
      }
      clearEditor();
    }
    if (!fromRender) notify('');
    const definitions = operation === 'payment' ? [{ name: 'date', label: 'Data prevista do pagamento', type: 'date', required: true }]
      : operation === 'measurement' ? current.measurementFields : current.editFields;
    const form = element('form', 'lg-editor');
    const controls = [];
    const schemaState = { version: 0, loading: false };
    async function refreshDependencies(definition, control) {
      const scope = operation === 'update' && definition.name === 'FILIAL' ? 'edit'
        : operation === 'measurement' && definition.name === 'NUMEROCONTRATO' ? 'measurement' : '';
      if (!scope || !control.value) return;
      const version = ++schemaState.version;
      schemaState.loading = true;
      notify('Atualizando opções relacionadas…');
      try {
        const result = await request('schema', {id: current.item.id, scope, fields: {[definition.name]: control.value}});
        if (editor?.form !== form || version !== schemaState.version || !Array.isArray(result?.fields)) return;
        for (const refreshed of result.fields) {
          const entry = controls.find(item => item.definition.name === refreshed.name);
          if (!entry) continue;
          Object.assign(entry.definition, refreshed);
          if (entry.control.tagName === 'SELECT' && Array.isArray(refreshed.options)) {
            setOptions(entry.control, refreshed.options, 'Selecione', entry.control === control);
            entry.markModified();
          }
        }
        clearReview(); notify('Opções relacionadas atualizadas.');
      } catch (error) {
        if (editor?.form === form && version === schemaState.version) notify(failure(error, 'Não foi possível atualizar as opções'), true);
      } finally {
        if (version === schemaState.version) schemaState.loading = false;
      }
    }
    form.append(element('h3', 'lg-section-title', operation === 'payment' ? 'Provisionar pagamento' : operation === 'measurement' ? 'Aplicar medição' : 'Editar lançamento'));
    const grid = element('div', 'lg-editor-grid');
    let attachmentPlaced = false;
    for (const definition of definitions) {
      const type = String(definition.type ?? 'text').toLowerCase();
      const isCheck = ['boolean', 'checkbox', 'bool'].includes(type);
      const control = element(definition.options?.length || ['select', 'choice', 'lookup', 'enum'].includes(type)
        ? 'select' : ['textarea', 'multiline', 'html'].includes(type) ? 'textarea' : 'input', 'lg-input');
      control.name = definition.name; control.required = Boolean(definition.required); control.dataset.lgLock = 'true';
      if (control.tagName === 'INPUT') {
        control.type = isCheck ? 'checkbox' : ['number', 'decimal', 'currency', 'integer'].includes(type) ? 'number'
          : ['email', 'tel', 'url', 'datetime-local'].includes(type) ? type : 'text';
        if (control.type === 'number') control.step = type === 'integer' ? '1' : 'any';
        if (type === 'date') { control.inputMode = 'numeric'; control.placeholder = 'dd/mm/aaaa'; }
      }
      if (control.tagName === 'SELECT') setOptions(control, definition.options ?? [], 'Selecione');
      // Edits round-trip raw values, including existing HTML descriptions.
      // Measurement starts blank: a new measurement is not a copy of the order.
      const value = operation === 'update' ? current.item.fields[definition.name] : '';
      if (isCheck) control.checked = value === true || value === 1 || value === 'true';
      else {
        if (control.tagName === 'SELECT' && value != null && ![...control.options].some(opt => opt.value === display(value))) control.append(option(value));
        control.value = type === 'date' && value ? formatEditorDate(value) : display(value);
      }
      const entry = { definition, control, initial: isCheck ? control.checked : control.value };
      const field = label(`${definition.label ?? definition.name}${definition.required ? ' *' : ''}`, control);
      const markModified = () => control.closest('.lg-field')?.classList.toggle('lg-field-modified', operation === 'update'
        && editorFieldChanged(entry));
      const invalidate = () => { control.setCustomValidity(''); clearReview(); notify(''); markModified(); };
      if (type === 'date') control.addEventListener('input', () => { control.value = maskEditorDate(control.value); });
      control.addEventListener('input', invalidate);
      control.addEventListener('change', () => { invalidate(); void refreshDependencies(definition, control); });
      entry.markModified = markModified; controls.push(entry);
      if (control.tagName === 'TEXTAREA' || ['FILIAL', 'FORNECEDOR', 'PRODUTO'].includes(definition.name)) field.classList.add('lg-field-wide');
      grid.append(field);
      if (operation === 'update' && definition.name === 'UN') {
        grid.append(renderAttachments()); attachmentPlaced = true;
      }
    }
    if (operation === 'update' && !attachmentPlaced) grid.append(renderAttachments());
    const actions = element('div', 'lg-actions lg-editor-actions');
    const cancel = button('CANCELAR', dismissDetail, { danger: true });
    cancel.classList.add('lg-editor-cancel');
    const reviewButton = button('SUBMETER', () => reviewEditor());
    reviewButton.classList.add('lg-editor-review');
    actions.append(cancel, reviewButton);
    form.append(grid, actions); form.addEventListener('submit', event => { event.preventDefault(); if (!busy) reviewEditor(); });
    panel.insertBefore(form, reviewHost);
    editor = { operation, form, controls, schemaState, attachmentsAdded: [], attachmentsRemoved: new Set(), pickers: bindSearchableFilterSelects(form) };
    focus(form.querySelector('.sfs-trigger, input:not([hidden]), textarea') ?? form);
  }
  function reviewEditor() {
    if (!editor || busy) return;
    if (needsDetailRefresh) {
      busy = true; notify('Atualizando dados do lançamento…'); updateBusy();
      void (async () => {
        let refreshed = false;
        try { await refreshAttachmentDetail(); notify(''); refreshed = true; }
        catch (error) { notify(failure(error, 'Não foi possível atualizar os anexos'), true); }
        finally { busy = false; updateBusy(); }
        if (refreshed && editor) reviewEditor();
      })();
      return;
    }
    if (editor.schemaState?.loading) { notify('Aguarde a atualização das opções relacionadas.', true); return; }
    const fieldsChanged = editor.controls.some(editorFieldChanged);
    const removedAttachments = editor.operation === 'update' ? [...editor.attachmentsRemoved] : [];
    if (editor.operation === 'update' && (fieldsChanged || removedAttachments.length)
      && editor.form.querySelector('.lg-attachment-picker')?.files?.[0]) {
      notify('Use ADICIONAR ANEXO para enviar o arquivo selecionado antes de submeter os demais dados. Suas alterações foram preservadas.', true);
      focus(editor.form.querySelector('.lg-attachment-add button'));
      return;
    }
    if (editor.operation === 'update' && !fieldsChanged && !removedAttachments.length) {
      const file = editor.form.querySelector('.lg-attachment-picker')?.files?.[0];
      if (file) { reviewAttachment(file, { completeEditing: true }); return; }
      if (editor.attachmentsAdded.length) {
        showReview('Confirme as alterações', editor.attachmentsAdded.map(fileName => ({
          label: 'Anexo adicionado', before: '—', after: fileName,
        })), 'Confirmar alterações', 'attachment_finish', { id: current.item.id });
        return;
      }
      notify('Nenhuma alteração foi feita no lançamento.', true); return;
    }
    if (!editor.form.reportValidity()) return;
    const fields = {}, changes = editor.attachmentsAdded.map(fileName => ({ label: 'Anexo adicionado', before: '—', after: fileName }));
    for (const { definition, control, initial } of editor.controls) {
      const type = String(definition.type ?? '').toLowerCase();
      let value = control.type === 'checkbox' ? control.checked : control.type === 'number' && control.value !== '' ? Number(control.value) : control.value;
      if (type === 'date' && control.value.trim()) {
        value = parseEditorDate(control.value);
        if (!value) {
          control.setCustomValidity('Informe uma data válida no formato dd/mm/aaaa.');
          control.reportValidity();
          notify('Informe uma data válida no formato dd/mm/aaaa.', true);
          return;
        }
        control.setCustomValidity('');
      }
      const unchanged = !editorFieldChanged({ definition, control, initial });
      if (editor.operation === 'update' && unchanged) continue;
      fields[definition.name] = value;
      const shown = raw => {
        if (raw === '' || raw == null) return '—';
        if (control.type === 'checkbox') return raw ? 'Sim' : 'Não';
        if (control.tagName === 'SELECT') return [...control.options].find(option => option.value === String(raw))?.textContent ?? display(raw);
        if (type === 'date') return formatEditorDate(raw);
        return fieldText(definition.name, raw);
      };
      changes.push({ label: definition.label ?? definition.name,
        before: editor.operation === 'update' ? shown(initial) : '—', after: shown(value) });
    }
    const operation = editor.operation;
    if (operation === 'update' && !Object.keys(fields).length && !removedAttachments.length) {
      notify('Nenhuma alteração foi feita no lançamento.', true); return;
    }
    for (const fileName of removedAttachments) changes.push({ label: 'Anexo', before: fileName, after: 'Excluir ao confirmar' });
    if (operation === 'update' && !Object.keys(fields).length) {
      showReview('Confirme as alterações', changes, 'Confirmar alterações', 'attachment_remove',
        { id: current.item.id, confirm: true, expectedModified: modified() });
      review.deletions = removedAttachments;
      return;
    }
    const payload = { id: current.item.id, ...(operation === 'payment' ? { date: fields.date } : { fields }), confirm: true, expectedModified: modified() };
    let key;
    if (operation === 'update') payload.expectedModified = modified();
    else {
      // The SharePoint version is concurrency control, not operation identity.
      // Keeping it out of the key makes an ambiguous create/link retry reuse
      // the same requestId after detail refresh instead of duplicating records.
      key = JSON.stringify([operation, Object.fromEntries(Object.entries(payload)
        .filter(([name]) => !['confirm', 'expectedModified', 'requestId'].includes(name)))]);
      try { if (!retryIds.has(key)) retryIds.set(key, uuid()); }
      catch (error) { notify(failure(error, 'Erro na revisão'), true); return; }
      payload.requestId = retryIds.get(key);
    }
    showReview('Confirme as alterações', changes, 'Confirmar alterações', operation, payload, undefined, key);
    if (operation === 'update') review.deletions = removedAttachments;
  }
  function showReview(title, changes, confirmText, operation, payload, file, key) {
    clearReview();
    review = { operation, payload, file, key, changes: changes.map(change => ({ ...change })) };
    const card = element('div', 'lg-review-card');
    const intro = element('p', 'lg-review-intro', `Lançamento #${current.item.id} — confirma as informações abaixo?`);
    const table = element('table', 'lg-review-table');
    const heading = element('thead');
    const headings = element('tr');
    headings.append(...['Campo', 'Antes', 'Depois'].map(name => element('th', '', name)));
    heading.append(headings);
    const body = element('tbody');
    for (const change of changes) {
      const row = element('tr');
      row.append(element('th', '', change.label), element('td', '', change.before), element('td', '', change.after));
      body.append(row);
    }
    table.append(heading, body);
    const actions = element('div', 'lg-review-actions');
    const cancel = button('CANCELAR', dismissReview, { danger: true });
    cancel.classList.add('lg-review-cancel');
    const confirm = button(['update', 'attachment_remove', 'attachment_finish'].includes(operation) ? 'SUBMETER' : confirmText, commitReview);
    confirm.classList.add('lg-review-confirm');
    actions.append(cancel, confirm);
    const reviewError = element('p', 'lg-review-error lg-error');
    reviewError.hidden = true; reviewError.tabIndex = -1; reviewError.setAttribute('role', 'alert');
    card.append(element('h3', 'lg-section-title', title), intro, table, reviewError, actions);
    reviewHost.append(card);
    reviewHost.hidden = false; focus(reviewHost);
  }
  async function refreshAttachmentDetail(refreshed) {
    if (!current || !editor?.form) throw new Error('Edição não disponível para atualizar os anexos');
    const original = current;
    const result = refreshed ?? await request('detail', { id: original.item.id });
    if (!result?.item?.fields) throw new Error('Resposta de edição inválida');
    if (pendingAttachmentName && !(result.attachments ?? []).some(file => attachmentFileName(file) === pendingAttachmentName)) {
      throw new Error('O novo anexo ainda não aparece na consulta. Tente atualizar novamente');
    }
    const conflict = editor.controls.some(({ definition, control, initial }) =>
      (control.type === 'checkbox' ? control.checked : control.value) !== initial
      && display(result.item.fields[definition.name]) !== display(original.item.fields[definition.name]));
    if (conflict) throw new Error('Um campo editado mudou no SharePoint. Cancele a edição e abra o lançamento novamente');
    for (const entry of editor.controls) {
      const { definition, control, initial } = entry;
      if ((control.type === 'checkbox' ? control.checked : control.value) !== initial) continue;
      const value = result.item.fields[definition.name];
      if (control.type === 'checkbox') control.checked = value === true || value === 1 || value === 'true';
      else {
        if (control.tagName === 'SELECT' && value != null && ![...control.options].some(opt => opt.value === display(value))) {
          control.append(option(value));
        }
        control.value = String(definition.type ?? '').toLowerCase() === 'date' && value ? formatEditorDate(value) : display(value);
      }
      entry.initial = control.type === 'checkbox' ? control.checked : control.value;
      entry.markModified();
    }
    editor.pickers.sync();
    current = result; pendingAttachmentName = null; needsDetailRefresh = false;
    editor.form.querySelector('.lg-attachments')?.replaceWith(renderAttachments());
  }
  async function finishAttachmentUpload(pending, fileName, refreshed, uncertain = false) {
    if (destroyed) return;
    if (pending.key) { retryIds.delete(pending.key); uncertainAttachments.delete(pending.key); }
    clearReview();
    if (editor && !editor.attachmentsAdded.includes(fileName)) editor.attachmentsAdded.push(fileName);
    pendingAttachmentName = fileName; needsDetailRefresh = true;
    if (!(current.attachments ?? []).some(file => attachmentFileName(file) === fileName)) {
      current.attachments = [...(current.attachments ?? []), { fileName }];
    }
    editor?.form?.querySelector('.lg-attachments')?.replaceWith(renderAttachments());
    try {
      await refreshAttachmentDetail(refreshed);
      notify(uncertain ? 'Arquivo com esse nome encontrado após falha de comunicação. Verifique o conteúdo do anexo.'
        : 'Anexo enviado.', uncertain);
    } catch (error) {
      notify(failure(error, uncertain ? 'Arquivo encontrado; confirme o conteúdo e atualize os dados'
        : 'Anexo enviado, mas não foi possível atualizar os dados'), true);
    }
    if (pending.completeEditing && !uncertain && !needsDetailRefresh) {
      await finishAttachmentEditing(pending.payload.id);
      return;
    }
    if (opened) await loadSnapshot(applied);
  }
  async function finishAttachmentEditing(id) {
    const epoch = session;
    const changes = (editor?.attachmentsAdded || []).map(fileName => ({ label: 'Anexo adicionado', before: '—', after: fileName }));
    const confirmedAt = new Date();
    clearReview(); clearEditor();
    ++detailVersion; detailLoading = false; current = null; selectedId = null;
    pendingAttachmentName = null; needsDetailRefresh = false;
    panel.hidden = true; panel.replaceChildren();
    notify('Anexos salvos. Edição concluída.');
    if (active(epoch)) focus(back);
    const refreshed = opened ? await loadSnapshot(applied) : undefined;
    if (active(epoch)) {
      const card = [...cards.children].find(item => item.dataset.itemId === String(id));
      recordActions.showEditSuccess({ id, changes, confirmedAt, refreshFailed: refreshed === false,
        trigger: card?.querySelector('[data-gallery-action="edit"]') ?? back });
    }
  }
  async function commitReview() {
    if (!review || busy || !opened) return;
    const pending = review, epoch = session;
    const reviewError = reviewHost.querySelector('.lg-review-error');
    if (reviewError) { reviewError.textContent = ''; reviewError.hidden = true; }
    busy = true; notify('Salvando…'); updateBusy();
    try {
      if (pending.operation === 'attachment_finish') {
        await finishAttachmentEditing(pending.payload.id);
        return;
      }
      if (pending.file) {
        if (typeof upload !== 'function') throw new Error('Envio de arquivo indisponível');
        if (pending.operation === 'attachment_add' && pending.uncertain) {
          const fresh = await request('detail', { id: pending.payload.id });
          if (!fresh?.item?.fields) throw new Error('Não foi possível verificar se o anexo já foi enviado');
          if ((fresh.attachments ?? []).some(file => attachmentFileName(file) === pending.file.name)) {
            await finishAttachmentUpload(pending, pending.file.name, fresh, true); return;
          }
          await refreshAttachmentDetail(fresh);
          pending.payload.expectedModified = modified();
        }
        let uploaded;
        try {
          uploaded = await upload(pending.payload.id, pending.file, { operation: pending.operation, confirm: true,
            expectedModified: pending.payload.expectedModified, requestId: pending.payload.requestId });
        } catch (error) {
          if (pending.operation === 'attachment_add') {
            if (error?.status === 409 || /attachment_exists|já existe um anexo/i.test(String(error?.message ?? ''))) throw error;
            pending.uncertain = true;
            if (pending.key) uncertainAttachments.add(pending.key);
            try {
              const fresh = await request('detail', { id: pending.payload.id });
              if ((fresh?.attachments ?? []).some(file => attachmentFileName(file) === pending.file.name)) {
                await finishAttachmentUpload(pending, pending.file.name, fresh, true); return;
              }
            } catch { /* Keep the confirmation; check again before any retry. */ }
          }
          throw error;
        }
        if (pending.operation === 'attachment_add') {
          await finishAttachmentUpload(pending, uploaded?.fileName || pending.file.name);
          return;
        }
      } else if (pending.operation === 'update' || pending.operation === 'attachment_remove') {
        if (pending.operation === 'update' && !pending.fieldsCommitted) {
          await request('update', pending.payload);
          pending.fieldsCommitted = true;
        }
        for (const fileName of pending.deletions || []) {
          const fresh = await request('detail', { id: pending.payload.id });
          if (!fresh?.item?.fields) throw new Error('Não foi possível verificar os anexos antes da exclusão.');
          if (!(fresh.attachments || []).some(file => attachmentFileName(file) === fileName)) continue;
          const freshModified = fresh.item.expectedModified ?? fresh.item.fields.Modified ?? fresh.item.fields.Modificado;
          if (!pending.fieldsCommitted && !pending.deletedAny && freshModified !== pending.payload.expectedModified) {
            throw new Error('O lançamento foi alterado. Reabra o registro antes de excluir anexos.');
          }
          await request('attachment_delete', { id: pending.payload.id, fileName, confirm: true,
            expectedModified: freshModified || pending.payload.expectedModified });
          pending.deletedAny = true;
        }
      } else await request(pending.operation, pending.payload);
      if (destroyed) return;
      const confirmedAt = new Date();
      const edited = ['update', 'attachment_remove'].includes(pending.operation);
      if (pending.key) retryIds.delete(pending.key);
      clearReview(); clearEditor();
      notify('Operação concluída.');
      needsDetailRefresh = true;
      if (pending.operation === 'update' || pending.operation === 'delete' || pending.operation === 'attachment_remove') {
        ++detailVersion; current = null; selectedId = null; panel.hidden = true; panel.replaceChildren(); needsDetailRefresh = false;
      }
      if (pending.operation === 'update' && active(epoch)) focus(back);
      if (opened) {
        const [refreshed] = await Promise.all([loadSnapshot(applied), selectedId != null ? loadDetail(selectedId) : Promise.resolve()]);
        if (edited && active(epoch)) {
          const updatedCard = [...cards.children].find(card => card.dataset.itemId === String(pending.payload.id));
          recordActions.showEditSuccess({ id: pending.payload.id, confirmedAt, refreshFailed: refreshed === false,
            changes: pending.changes.map(change => ({ ...change, after: change.after === 'Excluir ao confirmar' ? 'Removido' : change.after })),
            trigger: doc.activeElement !== back && content.contains(doc.activeElement)
              ? doc.activeElement : updatedCard?.querySelector('[data-gallery-action="edit"]') ?? back });
        }
      }
    } catch (error) {
      if (!destroyed) {
        const message = failure(error, 'Não foi possível salvar');
        notify(message, true);
        if (!reviewHost.hidden && review === pending && reviewError) {
          reviewError.textContent = message; reviewError.hidden = false;
          focus(reviewError);
        }
      }
    } finally { busy = false; if (!destroyed) updateBusy(); }
  }
  function reviewAttachment(file, { completeEditing = false } = {}) {
    if (!file || busy || !editor) return;
    if (review) { notify('Conclua ou cancele a confirmação aberta antes de adicionar um anexo.', true); return; }
    if (needsDetailRefresh) { notify('Atualize os dados do lançamento antes de adicionar outro anexo.', true); return; }
    if ((current.attachments ?? []).some(attachment => attachmentFileName(attachment).toLocaleLowerCase() === file.name.toLocaleLowerCase())) {
      notify('Já existe um anexo com esse nome neste lançamento. Escolha outro nome.', true); return;
    }
    if (!file.size || file.size > MAX_GALLERY_ATTACHMENT_BYTES) {
      notify('Selecione um arquivo não vazio de até 20 MB.', true); return;
    }
    const key = JSON.stringify(['attachment_add', current.item.id, file.name, file.size, file.lastModified ?? null]);
    let requestId;
    try { if (!retryIds.has(key)) retryIds.set(key, uuid()); requestId = retryIds.get(key); }
    catch (error) { notify(failure(error, 'Não foi possível preparar o anexo'), true); return; }
    showReview('Confirme o novo anexo', [{label: 'Arquivo', before: '—', after: file.name}],
      'Enviar anexo', 'attachment_add', { id: current.item.id, expectedModified: modified(), requestId }, file, key);
    review.uncertain = uncertainAttachments.has(key);
    review.completeEditing = completeEditing;
  }
  function renderAttachments() {
    const section = element('section', 'lg-attachments');
    const attachments = current.attachments ?? [];
    section.append(element('h3', 'lg-section-title', 'Anexos'));
    if (!attachments.length) {
      section.append(element('p', 'lg-hint', 'Nenhum anexo neste lançamento.'));
    } else {
      const tray = element('div', 'lg-attachment-tray');
      for (const attachment of attachments) {
        const fileName = attachmentFileName(attachment);
        if (!fileName) continue;
        const row = element('div', 'lg-attachment-row');
        if (editor?.attachmentsRemoved?.has(fileName)) {
          row.classList.add('is-removed');
          row.append(element('span', 'lg-attachment-item', fileName), button('↶ Retornar', () => {
            editor.attachmentsRemoved.delete(fileName); clearReview();
            editor.form.querySelector('.lg-attachments')?.replaceWith(renderAttachments());
          }));
          row.lastChild.dataset.lgAttachmentRestore = fileName;
          tray.append(row); continue;
        }
        const open = button(`📎 ${fileName}`, () => viewAttachment(fileName), { disabled: !openMedia });
        open.classList.add('lg-attachment-item');
        open.setAttribute('aria-label', `Abrir anexo ${fileName}`);
        const remove = button('×', () => {
          editor.attachmentsRemoved.add(fileName); clearReview();
          editor.form.querySelector('.lg-attachments')?.replaceWith(renderAttachments());
        }, { danger: true });
        remove.dataset.lgAttachmentRemove = fileName;
        remove.setAttribute('aria-label', `Excluir anexo ${fileName}`);
        row.append(open, remove); tray.append(row);
      }
      section.append(tray);
    }
    const add = element('div', 'lg-attachment-add');
    add.append(element('h4', 'lg-attachment-add-title', 'Adicionar mais anexos'));
    const picker = element('input', 'lg-attachment-picker');
    picker.type = 'file'; picker.setAttribute('aria-label', 'Selecionar novo anexo');
    picker.dataset.lgLock = 'true';
    const selectedName = element('p', 'lg-file-name', 'Nenhum arquivo selecionado.');
    const addButton = button('Adicionar anexo', () => {
      reviewAttachment(picker.files?.[0]);
    }, { disabled: true });
    picker.addEventListener('change', () => {
      if (review?.operation === 'attachment_add') clearReview();
      const file = picker.files?.[0];
      selectedName.textContent = file?.name || 'Nenhum arquivo selecionado.';
      addButton.dataset.lgDisabled = String(!file);
      updateBusy(); notify('');
    });
    add.append(picker, selectedName, addButton);
    section.append(add);
    return section;
  }
  async function external(work) {
    if (busy || !opened) return;
    const epoch = session, origin = doc.activeElement;
    busy = true; updateBusy();
    try { await work(epoch); }
    catch (error) { if (active(epoch)) notify(failure(error, 'Não foi possível abrir'), true); }
    finally {
      busy = false; suspended = false;
      if (!destroyed) { root.hidden = !opened; updateBusy(); if (active(epoch)) focus(origin); }
    }
  }
  function viewRecordAttachment(id, fileName) {
    external(async epoch => {
      const descriptor = await request('attachment', { id, fileName });
      if (!active(epoch)) return;
      suspended = true; root.hidden = true;
      await openMedia(descriptor);
    });
  }
  function viewAttachment(fileName) {
    viewRecordAttachment(current.item.id, fileName);
  }
  function navigateBack() {
    if (!opened || destroyed || suspended) return;
    if (dismissGalleryOverlay(root)) return;
    if (!reviewHost.hidden) { if (!busy) dismissReview(); return; }
    if (!clusterPanel.hidden) { closeCluster(); return; }
    if (!panel.hidden) { dismissDetail(); return; }
    close();
  }
  function onKeyDown(event) {
    if (!opened || suspended || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      navigateBack(); return;
    }
    if (event.key !== 'Tab') return;
    const activeModal = !reviewHost.hidden ? reviewHost : !clusterPanel.hidden ? clusterPanel : !panel.hidden ? panel : root;
    const controls = [...activeModal.querySelectorAll('button, input, select, textarea, summary, [tabindex="0"]')]
      .filter(node => !node.disabled && !node.closest('[hidden], [inert], [aria-hidden="true"]') && (node.tagName === 'SUMMARY' || !node.closest('details:not([open])')));
    const first = controls[0] ?? activeModal, last = controls.at(-1) ?? activeModal;
    if (event.shiftKey && (doc.activeElement === first || !controls.includes(doc.activeElement))) { event.preventDefault(); focus(last); }
    else if (!event.shiftKey && (doc.activeElement === last || !controls.includes(doc.activeElement))) { event.preventDefault(); focus(first); }
  }
  root.addEventListener('keydown', onKeyDown);
  async function open() {
    if (destroyed || opened) return;
    opened = true; ++session; returnFocus = doc.activeElement;
    root.hidden = suspended; focus(back);
    autoFilters.sync();
    await Promise.all([applyFilters({ preservePage: true, blocking: true }), needsDetailRefresh && selectedId != null && !editor ? loadDetail(selectedId) : Promise.resolve()]);
  }
  function close() {
    if (!opened || destroyed) return;
    cancelSnapshot();
    stopRecordMediaLoads();
    releaseRecordPreviews();
    attachmentCounts.reset();
    recordActions.close();
    autoFilters.cancelPending();
    cancelClusterLoad();
    detailAbortController?.abort(); detailAbortController = null;
    opened = false; ++session; ++listVersion; ++detailVersion; ++clusterVersion;
    if (detailLoading) needsDetailRefresh = true;
    listLoading = false; detailLoading = false; root.hidden = true;
    clusterPanel.hidden = true; clusterPanel.replaceChildren();
    if (!busy) clearReview();
    updateBusy();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    onClose?.();
  }
  function destroy() {
    if (destroyed) return;
    cancelSnapshot();
    productHeadingObserver?.disconnect();
    productHeadings.clear();
    doc.defaultView?.removeEventListener('resize', fitProductHeadings);
    stopRecordMediaLoads();
    releaseRecordPreviews();
    loadingScreen.destroy();
    recalculatingScreen.destroy();
    createShortcut.destroy();
    refreshControl.destroy();
    recordActions.destroy(); recordItems.clear();
    autoFilters.destroy();
    attachmentCounts.destroy();
    cancelClusterLoad();
    detailAbortController?.abort(); detailAbortController = null;
    opened = false; destroyed = true; ++session; ++listVersion; ++detailVersion; ++clusterVersion;
    retryIds.clear(); uncertainAttachments.clear(); root.removeEventListener('keydown', onKeyDown); root.remove();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  }
  return { open, close, destroy };
}

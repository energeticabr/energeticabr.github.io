import { addReportCloseControl } from './report-close-control.js';
import { bindReportLandscape } from './report-landscape.js';
import { captureFilteredReport } from './report-print.js';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const validMonth = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
function currentMonth() {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  return today.getFullYear() + '-' + month;
}
const validDay = value => typeof value === 'string'
  && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value);
const validLoad = load => validDay(load?.date) && Number.isSafeInteger(load.amountCents) && load.amountCents > 0
  && ((load.baseStart == null && load.baseEnd == null)
    || (validDay(load.baseStart) && validDay(load.baseEnd) && load.baseStart < load.baseEnd));
const validRow = (row, month) => validLoad(row) && row.date.slice(0, 7) === month;
const validCard = card => typeof card?.id === 'string' && card.id.length > 0
  && typeof card.name === 'string' && typeof card.cardLast4 === 'string' && /^\d{4}$/.test(card.cardLast4);
const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');

function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(cancelled());
  let abort;
  const cancellation = new Promise((_, reject) => { abort = () => reject(cancelled()); signal.addEventListener('abort', abort, { once: true }); });
  return Promise.race([promise, cancellation]).finally(() => signal.removeEventListener('abort', abort));
}

export function createTrancidReportView({ document: doc = globalThis.document, loadReport, onClose = () => {} } = {}) {
  if (!doc?.body || typeof loadReport !== 'function' || typeof onClose !== 'function') throw new TypeError('O relatório Trancid requer documento e consulta autenticada.');
  const make = (tag, className = '', text) => {
    const node = doc.createElement(tag); node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  };
  const button = (className, label, text) => {
    const node = make('button', className, text); node.type = 'button'; node.setAttribute('aria-label', label); return node;
  };
  const root = make('div', 'trancid-overlay'); root.hidden = true; root.setAttribute('aria-busy', 'false');
  root.toggleAttribute('data-iphone', doc.defaultView.navigator.userAgent.includes('iPhone'));
  const landscape = bindReportLandscape(root);
  const panel = make('section', 'trancid-dialog'); panel.tabIndex = -1;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'trancid-report-title');
  const header = make('header', 'trancid-heading');
  const title = make('h2', '', 'Cartões Trancid'); title.id = 'trancid-report-title';
  title.setAttribute('data-report-screen-only', '');
  header.append(title);
  const dismiss = button('trancid-close', 'Fechar relatório Trancid', '×');
  addReportCloseControl({ root: panel, toolbar: header, onClose: close, button: dismiss, inline: true });

  const toolbar = make('div', 'trancid-toolbar'), dateFilter = make('fieldset', 'trancid-date-filter');
  dateFilter.append(make('legend', '', 'MÊS DO PEDIDO'));
  const month = make('select'), year = make('select'); month.name = 'month'; year.name = 'year';
  month.setAttribute('aria-label', 'Mês do pedido'); year.setAttribute('aria-label', 'Ano do pedido');
  MONTHS.forEach((label, index) => { const option = make('option', '', label); option.value = String(index + 1).padStart(2, '0'); month.append(option); });
  dateFilter.append(month, year);
  const refresh = button('trancid-refresh', 'Atualizar recargas Trancid', '↻');
  refresh.dataset.action = 'refresh-trancid-report'; refresh.title = 'Atualizar recargas';
  toolbar.append(dateFilter, refresh);

  const body = make('div', 'trancid-body'); body.tabIndex = 0; body.setAttribute('role', 'region'); body.setAttribute('aria-label', 'Recargas confirmadas');
  const notice = make('p', 'trancid-notice'); notice.hidden = true; notice.setAttribute('role', 'status');
  notice.setAttribute('data-report-screen-only', '');
  const cards = make('section', 'trancid-card-list'); cards.hidden = true;
  cards.setAttribute('aria-label', 'Recargas por cartão');
  const empty = make('p', 'trancid-empty', 'Nenhuma recarga paga e confirmada neste período.'); empty.hidden = true;
  body.append(notice, cards, empty); panel.append(header, toolbar, body); root.append(panel); doc.body.append(root);

  let loadedMonth = null, controller = null, revision = 0, destroyed = false, returnFocus = null;
  let oldOverflow = '', app = null, oldInert = false;
  let cardViews = new Map();
  const selectedMonth = () => year.value + '-' + month.value;
  function showNotice(text = '', failure = false) { notice.textContent = text; notice.hidden = !text; notice.setAttribute('role', failure ? 'alert' : 'status'); }
  function setBusy(busy) { root.setAttribute('aria-busy', String(busy)); refresh.disabled = busy; }
  function cancel() { revision++; controller?.abort(); controller = null; }

  function selectPeriod(value, availableYears = []) {
    const years = [...new Set([value.slice(0, 4), currentMonth().slice(0, 4),
      ...availableYears.filter(value => Number.isInteger(value) && value >= 1000 && value <= 9999).map(String)])].sort().reverse();
    year.replaceChildren(...years.map(value => { const option = make('option', '', value); option.value = value; return option; }));
    year.value = value.slice(0, 4); month.value = value.slice(5, 7);
  }

  function dateElement(value) {
    const date = make('time', '', value.split('-').reverse().join('/'));
    date.dateTime = value;
    return date;
  }

  function createLoadTable(label) {
    const table = make('table', 'trancid-loads'); table.setAttribute('aria-label', label);
    const thead = make('thead'), heading = make('tr'), tbody = make('tbody');
    for (const column of ['Data do pedido', 'Data-base', 'Valor carregado']) {
      const cell = make('th', '', column); cell.scope = 'col'; heading.append(cell);
    }
    thead.append(heading); table.append(thead, tbody);
    return { table, tbody };
  }

  function renderRows(view, loads) {
    const rows = doc.createDocumentFragment();
    for (const load of loads) {
      const tr = make('tr'), dateCell = make('td'), baseCell = make('td');
      dateCell.append(dateElement(load.date));
      if (load.baseStart) baseCell.append(dateElement(load.baseStart), ' – ', dateElement(load.baseEnd));
      else baseCell.textContent = '—';
      tr.append(dateCell, baseCell, make('td', '', money.format(load.amountCents / 100))); rows.append(tr);
    }
    view.tbody.replaceChildren(rows);
  }

  function createCard() {
    const element = make('details', 'trancid-card-details');
    const summary = make('summary', 'trancid-card-heading'); summary.tabIndex = 0;
    const identity = make('span', 'trancid-card-identity');
    const name = make('strong'), last4 = make('span', 'trancid-card-last4');
    identity.append(name, last4);
    const total = make('span', 'trancid-card-total');
    const amount = make('strong', 'trancid-card-total-amount'), count = make('span', 'trancid-card-count');
    total.append(make('span', 'trancid-card-total-label', 'Total do mês'), amount, count);
    summary.append(identity, total);
    const history = make('div', 'trancid-card-history');
    const loads = createLoadTable('Recargas do cartão');
    const priorNotice = make('p', 'trancid-prior-notice', 'Última recarga do mês anterior');
    priorNotice.hidden = true;
    const noLoads = make('p', 'trancid-empty', 'Nenhuma recarga paga e confirmada para este cartão no mês.');
    history.append(priorNotice, loads.table, noLoads);
    element.append(summary, history);
    return { element, name, last4, amount, count, loads, priorNotice, noLoads };
  }

  function renderCards(records) {
    const active = doc.activeElement;
    const restoreFocus = cards.contains(active);
    const nextViews = new Map();
    // Keep each disclosure attached to its card so filter changes preserve expansion.
    let position = cards.firstElementChild;
    for (const record of records) {
      const view = cardViews.get(record.id) || createCard();
      view.name.textContent = record.name.trim() || 'Titular não informado';
      view.last4.textContent = 'Cartão final ' + record.cardLast4;
      const loads = record.rows;
      view.amount.textContent = money.format(record.totalCents / 100);
      view.count.textContent = loads.length + (loads.length === 1 ? ' recarga' : ' recargas');
      const prior = !loads.length && record.previousMonthLast;
      const displayed = prior ? [prior] : loads;
      renderRows(view.loads, displayed);
      view.loads.table.hidden = !displayed.length;
      view.priorNotice.hidden = !prior;
      view.noLoads.hidden = Boolean(displayed.length);
      if (view.element !== position) cards.insertBefore(view.element, position);
      position = view.element.nextElementSibling;
      nextViews.set(record.id, view);
    }
    while (position) {
      const next = position.nextElementSibling;
      position.remove();
      position = next;
    }
    cardViews = nextViews;
    cards.hidden = !cardViews.size;
    if (restoreFocus && !cards.contains(active)) body.focus({ preventScroll: true });
    else if (restoreFocus && doc.activeElement !== active) active.focus({ preventScroll: true });
  }

  function clearPeriod() {
    loadedMonth = null;
    cards.hidden = true; empty.hidden = true;
    for (const view of cardViews.values()) {
      view.loads.table.hidden = true;
      view.loads.tbody.replaceChildren();
      view.priorNotice.hidden = true;
      view.noLoads.hidden = true;
    }
  }

  function acceptReport(result, requestedMonth) {
    if (result?.basis !== 'paid-credit-v1' || !validMonth(result.month) || (requestedMonth && result.month !== requestedMonth)
      || !Array.isArray(result.years) || !Array.isArray(result.cards)) {
      throw new Error('Resposta inválida para o período.');
    }
    const previousMonth = new Date(result.month + '-01T00:00:00Z');
    previousMonth.setUTCDate(0);
    const priorMonth = previousMonth.toISOString().slice(0, 7);
    const seen = new Set();
    const records = result.cards.map(card => {
      if (!validCard(card) || seen.has(card.id) || !Array.isArray(card.rows) || !card.rows.every(row => validRow(row, result.month))
        || (card.previousMonthLast != null && !validRow(card.previousMonthLast, priorMonth))) {
        throw new Error('As recargas por cartão estão incompletas.');
      }
      seen.add(card.id);
      const totalCents = card.rows.reduce((total, row) => total + row.amountCents, 0);
      if (!Number.isSafeInteger(totalCents)) throw new Error('Total do cartão inválido.');
      return { ...card, totalCents };
    });
    selectPeriod(result.month, result.years);
    renderCards(records);
    loadedMonth = result.month;
    empty.hidden = records.length > 0;
    const messages = [];
    if (result.stale) messages.push('Exibindo as recargas da última consulta disponível.');
    if (result.cardsStale) messages.push('O cadastro dos titulares está temporariamente indisponível.');
    showNotice(messages.join(' '));
  }

  async function load(refreshData = false) {
    if (root.hidden || destroyed) return;
    cancel(); const version = revision, active = new AbortController(); controller = active;
    const requestedMonth = selectedMonth();
    if (loadedMonth !== requestedMonth) { clearPeriod(); body.scrollTop = 0; }
    setBusy(true); showNotice('Consultando recargas…');
    const stale = () => destroyed || root.hidden || active.signal.aborted || version !== revision;
    try {
      const result = await abortable(Promise.resolve().then(() => {
        if (active.signal.aborted) throw cancelled();
        return loadReport({ month: requestedMonth, signal: active.signal, refresh: refreshData });
      }), active.signal);
      if (!stale()) acceptReport(result, requestedMonth);
    } catch {
      if (!stale()) showNotice('Não foi possível consultar as recargas. Use Atualizar para tentar novamente.', true);
    } finally {
      if (!stale()) { controller = null; setBusy(false); }
    }
  }

  function close() {
    if (root.hidden) return;
    cancel(); root.hidden = true; setBusy(false); clearPeriod(); showNotice();
    cards.replaceChildren(); cards.hidden = true; cardViews.clear();
    doc.body.style.overflow = oldOverflow; if (app) app.inert = oldInert;
    const target = returnFocus?.isConnected ? returnFocus : doc.querySelector('[data-action="open-trancid-report"]:not(:disabled)') || app;
    returnFocus = null; target?.focus?.({ preventScroll: true }); onClose();
  }
  refresh.addEventListener('click', () => void load(true));
  for (const control of [month, year]) control.addEventListener('change', () => void load(false));
  root.addEventListener('click', event => { if (event.target === root) close(); });
  root.addEventListener('keydown', event => {
    if (root.hidden || event.defaultPrevented) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...panel.querySelectorAll('button,select,[tabindex="0"]')].filter(node => !node.disabled && !node.closest('[hidden]') && node.tabIndex >= 0);
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && (doc.activeElement === first || doc.activeElement === panel)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && (doc.activeElement === last || doc.activeElement === panel)) { event.preventDefault(); first?.focus(); }
  });
  function capturePrint(options) {
    const closed = [...cardViews.values()].map(view => view.element).filter(card => !card.open);
    const scrollTop = body.scrollTop;
    try {
      for (const card of closed) card.open = true;
      return captureFilteredReport(root, options);
    } finally {
      for (const card of closed) card.open = false;
      body.scrollTop = scrollTop;
    }
  }
  return Object.freeze({ element: root, async open({ initialSnapshot } = {}) {
    if (destroyed) throw new Error('O relatório Trancid foi encerrado.');
    if (!root.hidden) return false;
    returnFocus = doc.activeElement; oldOverflow = doc.body.style.overflow; app = doc.getElementById('app'); oldInert = Boolean(app?.inert);
    doc.body.style.overflow = 'hidden'; if (app) app.inert = true;
    root.hidden = false;
    landscape.update();
    selectPeriod(currentMonth()); body.scrollTop = 0; panel.focus({ preventScroll: true });
    if (initialSnapshot) {
      try { acceptReport(initialSnapshot); } catch { await load(); }
    } else await load();
    return true;
  }, close, capturePrint, destroy() {
    if (destroyed) return;
    close(); destroyed = true; cancel(); landscape.destroy(); root.remove();
  } });
}

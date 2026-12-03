import { addReportCloseControl } from './report-close-control.js';
import { bindReportLandscape } from './report-landscape.js';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const validMonth = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
function currentMonth() {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  return today.getFullYear() + '-' + month;
}
const validRow = (row, month) => typeof row?.date === 'string' && row.date.startsWith(month + '-')
  && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isSafeInteger(row.amountCents);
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
  dateFilter.append(make('legend', '', 'DATA'));
  const month = make('select'), year = make('select'); month.name = 'month'; year.name = 'year';
  month.setAttribute('aria-label', 'Mês do histórico'); year.setAttribute('aria-label', 'Ano do histórico');
  MONTHS.forEach((label, index) => { const option = make('option', '', label); option.value = String(index + 1).padStart(2, '0'); month.append(option); });
  dateFilter.append(month, year);
  const refresh = button('trancid-refresh', 'Atualizar recargas Trancid', '↻');
  refresh.dataset.action = 'refresh-trancid-report'; refresh.title = 'Atualizar recargas';
  toolbar.append(dateFilter, refresh);

  const body = make('div', 'trancid-body'); body.tabIndex = 0; body.setAttribute('role', 'region'); body.setAttribute('aria-label', 'Recargas confirmadas');
  const notice = make('p', 'trancid-notice'); notice.hidden = true; notice.setAttribute('role', 'status');
  notice.setAttribute('data-report-screen-only', '');
  const table = make('table', 'trancid-loads'); table.hidden = true;
  const thead = make('thead'), heading = make('tr'), tbody = make('tbody');
  for (const label of ['Data do pedido', 'Valor carregado']) {
    const cell = make('th', '', label); cell.scope = 'col'; heading.append(cell);
  }
  thead.append(heading); table.append(thead, tbody);
  const empty = make('p', 'trancid-empty', 'Nenhuma recarga confirmada neste período.'); empty.hidden = true;
  empty.setAttribute('data-report-screen-only', '');
  body.append(notice, table, empty); panel.append(header, toolbar, body); root.append(panel); doc.body.append(root);

  let loadedMonth = null, controller = null, revision = 0, destroyed = false, returnFocus = null;
  let oldOverflow = '', app = null, oldInert = false;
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

  function clearReport() {
    loadedMonth = null;
    table.hidden = true; empty.hidden = true; tbody.replaceChildren();
  }

  function acceptReport(result, requestedMonth) {
    if (!validMonth(result?.month) || (requestedMonth && result.month !== requestedMonth)
      || !Array.isArray(result.years) || !Array.isArray(result.rows) || !result.rows.every(row => validRow(row, result.month))) {
      throw new Error('Resposta inválida para o período.');
    }
    selectPeriod(result.month, result.years);
    const rows = doc.createDocumentFragment();
    for (const row of result.rows) {
      const tr = make('tr');
      const date = make('time', '', row.date.split('-').reverse().join('/')); date.dateTime = row.date;
      const dateCell = make('td'); dateCell.append(date);
      tr.append(dateCell, make('td', '', money.format(row.amountCents / 100))); rows.append(tr);
    }
    tbody.replaceChildren(rows);
    loadedMonth = result.month;
    table.hidden = false; empty.hidden = result.rows.length > 0;
    showNotice(result.stale ? 'Exibindo as recargas da última consulta disponível.' : '');
  }

  async function load(refreshData = false) {
    if (root.hidden || destroyed) return;
    cancel(); const version = revision, active = new AbortController(); controller = active;
    const requestedMonth = selectedMonth();
    if (loadedMonth !== requestedMonth) { clearReport(); body.scrollTop = 0; }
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
    cancel(); root.hidden = true; setBusy(false); clearReport(); showNotice();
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
  }, close, destroy() {
    if (destroyed) return;
    close(); destroyed = true; cancel(); landscape.destroy(); root.remove();
  } });
}

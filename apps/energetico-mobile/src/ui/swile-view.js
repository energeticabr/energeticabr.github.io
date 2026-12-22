import { Capacitor } from '@capacitor/core';
import { provisionDescriptionIcon } from './provision-description-card.js';
import { parseBenefitAmount as parseSwileAmount } from './hr-benefit-amount.js';
import { createHrBenefitGalleryHeader } from './hr-benefit-gallery-header.js';

export { parseSwileAmount };

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const reais = cents => money.format(cents / 100);
const wholeMoney = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const rechargeReais = cents => cents % 100 ? reais(cents) : wholeMoney.format(cents / 100);
const amountText = cents => cents % 100 ? (cents / 100).toFixed(2).replace('.', ',') : String(cents / 100);
const dateLabel = value => String(value || '').split('-').reverse().join('/');
const scheduleLabel = ({ creditDate, creditTime }) => `${dateLabel(creditDate)}${creditTime ? ` às ${creditTime}` : ''}`;
const DEFAULT_CREDIT_TIME = '09:00';
const saoPauloDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});
const saoPauloTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dayInSaoPaulo = instant => {
  const parts = saoPauloDate.formatToParts(instant);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
};
const calendarDate = value => new Date(`${value}T00:00:00Z`);
const dateKey = value => value.toISOString().slice(0, 10);
const calendarMonth = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const calendarDay = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: 'UTC' });

function shiftDays(value, days) {
  const date = calendarDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return dateKey(date);
}

function earliestCreditDate(instant, payment) {
  // The Corporate Gateway validates the minimum lead time against UTC.
  let date = dateKey(instant);
  let remaining = payment === 'BANK_SLIP' ? 2 : 1;
  while (remaining) {
    date = shiftDays(date, 1);
    const weekday = calendarDate(date).getUTCDay();
    if (weekday !== 0 && weekday !== 6) remaining--;
  }
  return date;
}

function nextFriday(instant, earliest) {
  const today = dayInSaoPaulo(instant);
  const daysUntilFriday = (5 - calendarDate(today).getUTCDay() + 7) % 7 || 7;
  const friday = shiftDays(today, daysUntilFriday);
  return friday < earliest ? shiftDays(friday, 7) : friday;
}

function suggestedCreditTime(instant, date, payment) {
  if (payment !== 'PIX') return DEFAULT_CREDIT_TIME;
  const minimum = new Date(Math.ceil((instant.getTime() + 86_400_000) / 60_000) * 60_000);
  const day = dayInSaoPaulo(minimum);
  if (date > day || (date === day && saoPauloTime.format(minimum) <= DEFAULT_CREDIT_TIME)) {
    return DEFAULT_CREDIT_TIME;
  }
  const buffered = new Date(instant.getTime() + 86_400_000 + 30 * 60_000);
  return dayInSaoPaulo(buffered) > date ? '23:59' : saoPauloTime.format(buffered);
}
const DEFAULT_INVOICE_TEXT = 'CNO :90.025.44060/72 RUA ANTÔNIO TORRES DOS SANTOS NÚMERO 134';
const documentLabels = new Map([['boleto', 'Boleto'], ['invoice', 'Nota fiscal']]);
const availableDocuments = order => Array.isArray(order.documents)
  ? order.documents.filter(file => documentLabels.has(file?.kind) && typeof file.orderCode === 'string' && file.orderCode)
  : [];
const documentLabel = (groupCode, file) => file.orderCode === groupCode
  ? documentLabels.get(file.kind) : `${documentLabels.get(file.kind)} · ${file.orderCode}`;
const statuses = {
  DRAFT: 'Rascunho',
  CREATED: 'Pedido criado',
  FINANCIALLY_INTEGRATED: 'Faturado',
  WAITING_PAYMENT: 'Aguardando pagamento',
  PAID: 'Pagamento confirmado',
  ON_QUEUE: 'Na fila para creditar',
  PROCESSING: 'Creditando colaboradores',
  APPROVED: 'Crédito concluído',
  APPROVED_PARTIALLY: 'Crédito parcial',
  CANCELED: 'Cancelado',
  PROCESSING_CANCEL: 'Cancelamento em andamento',
  SENT_TO_ACCOUNTING: 'Enviado ao financeiro',
  BILLED_FROM_ACCOUNTING: 'Faturado pelo financeiro',
  PROCESSED_ERROR: 'Falha no crédito',
  CREATION_ERROR: 'Falha na criação',
  UNCONFIRMED: 'Envio sem confirmação',
};
const cancellableOrderStatuses = new Set(['WAITING_PAYMENT', 'PAID']);

const employeeName = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();

function matchMealEmployees(items, directory) {
  const matched = [], used = new Set(), problems = [];
  for (const { name, subtotal } of items) {
    const key = employeeName(name);
    const candidates = directory.filter(row => key && employeeName(row.name) === key);
    const row = candidates.length === 1 ? candidates[0] : null;
    const amountCents = parseSwileAmount(subtotal);
    if (!row || !Number.isSafeInteger(row.id) || row.id < 1 || used.has(row.id)) {
      problems.push(`${name} (cadastro ausente ou ambíguo)`);
    } else if (amountCents === null) {
      problems.push(`${name} (subtotal inválido para recarga)`);
    } else {
      used.add(row.id);
      matched.push({ ...row, amountCents });
    }
  }
  if (problems.length) throw new Error(`Confira os colaboradores do lançamento na Swile: ${problems.join('; ')}.`);
  return matched;
}

export function openSwileView({ document: doc, request, gallery = false, initialGalleryFilter = 'pending', previewDocument, previewDocuments,
  closePreview, onClose, onHome, mealItems, now = () => new Date() }) {
  const controller = new AbortController();
  const { signal } = controller;
  const focus = doc.activeElement;
  const make = (tag, text, className) => {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = (text, action, primary = false) => {
    const node = make('button', text, primary ? 'swile-primary' : '');
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  };
  const field = (text, input) => {
    const label = make('label');
    label.append(make('span', text), input);
    return label;
  };
  const screen = gallery ? make('main', '', 'swile-gallery-page swile-orders-gallery-page') : make('dialog', '', 'swile-dialog');
  screen.setAttribute('aria-labelledby', 'swile-heading');
  if (!gallery) screen.setAttribute('aria-modal', 'true');
  const app = gallery ? doc.getElementById('app') : null;
  const restoreApp = app && !app.hasAttribute('inert');
  const title = make(gallery ? 'h1' : 'h2', gallery ? 'Galeria Swile' : 'Swile');
  title.id = 'swile-heading';
  title.tabIndex = -1;
  const galleryHeader = gallery ? createHrBenefitGalleryHeader({
    root: screen, title, onBack: close,
    onHome: onHome && (() => { close(); onHome(); }),
    refreshLabel: 'Sincronizar pedidos da Swile',
    onRefresh: () => displayedOrderCode ? loadOrderDetails(displayedOrderCode, false) : loadGallery(galleryFilter, false, true),
  }) : null;
  const refresh = gallery ? null : button('', load);
  if (refresh) {
    const headline = make('div', '', 'swile-headline');
    headline.append(title, make('span', 'Multibenefícios'));
    const header = make('header', '', 'swile-header');
    const headerActions = make('div', '', 'swile-header-actions');
    refresh.className = 'swile-refresh';
    refresh.title = 'Atualizar colaboradores';
    refresh.setAttribute('aria-label', refresh.title);
    refresh.append(provisionDescriptionIcon(doc, 'refresh'));
    const closeButton = button('Fechar', close);
    closeButton.autofocus = true;
    headerActions.append(refresh, closeButton);
    header.append(headline, headerActions);
    screen.append(header);
  } else {
    screen.append(galleryHeader.header);
  }
  const body = make('div', '', 'swile-body');
  const note = make('p', '', 'swile-note');
  note.setAttribute('role', 'status');
  note.hidden = true;
  const content = make('div');
  body.append(note, content);
  screen.append(body);

  let people = [];
  let loaded = false;
  let busy = false;
  let galleryFilter = initialGalleryFilter;
  let displayedOrderCode = null;
  let viewingDocuments = false;
  let mealOrderHandled = false;
  const invoiceText = make('textarea');
  invoiceText.rows = 3;
  invoiceText.maxLength = 255;
  invoiceText.value = mealItems ? '' : DEFAULT_INVOICE_TEXT;
  const invoiceField = field('Descrição na nota fiscal', invoiceText);
  invoiceField.className = 'swile-invoice-description';
  const secondInvoice = invoiceText.cloneNode();
  secondInvoice.value = DEFAULT_INVOICE_TEXT;
  const amountOverrides = new Map();
  const extraAmounts = new Map();
  const search = make('input', '', 'swile-search');
  search.type = 'search';
  search.placeholder = 'Buscar por nome, grupo ou filial';
  search.setAttribute('aria-label', 'Buscar colaboradores');
  const factors = make('div', '', 'swile-factors');
  const unit = make('input');
  unit.type = 'text';
  unit.inputMode = 'decimal';
  unit.autocomplete = 'off';
  unit.value = '45';
  unit.setAttribute('aria-label', 'Valor unitário em reais');
  const quantity = make('input');
  quantity.type = 'text';
  quantity.inputMode = 'numeric';
  quantity.autocomplete = 'off';
  quantity.value = '5';
  quantity.setAttribute('aria-label', 'Quantidade');
  const clearAmounts = button('', () => {
    unit.value = '';
    quantity.value = '';
    amountOverrides.clear();
    extraAmounts.clear();
    calculatedAmount();
    showPeople();
  });
  clearAmounts.className = 'swile-clear-amounts';
  clearAmounts.title = 'Limpar valores da recarga';
  clearAmounts.setAttribute('aria-label', clearAmounts.title);
  clearAmounts.append(provisionDescriptionIcon(doc, 'trash'));
  factors.append(field('Valor Un:', unit), field('Qtd:', quantity), clearAmounts);
  const isZeroAmount = value => /^0+(?:[.,]0{1,2})?$/.test(value.trim());
  function calculatedAmount() {
    const unitValue = unit.value.trim();
    const countValue = quantity.value.trim();
    const cents = !unitValue || isZeroAmount(unitValue) ? 0 : parseSwileAmount(unitValue);
    const count = /^\d*$/.test(countValue) ? Number(countValue) : NaN;
    const validQuantity = Number.isSafeInteger(count) && count >= 0;
    const product = cents * count;
    const validProduct = validQuantity && Number.isSafeInteger(product);
    unit.setAttribute('aria-invalid', String(cents === null));
    quantity.setAttribute('aria-invalid', String(!validProduct));
    if (cents === null || !validProduct) return null;
    return unitValue && countValue ? product : undefined;
  }
  for (const input of [unit, quantity]) input.addEventListener('input', () => {
    const scroll = rows.scrollTop;
    showPeople();
    rows.scrollTop = scroll;
  });
  const rows = make('div', '', 'swile-rows');
  const total = make('strong');
  total.setAttribute('aria-live', 'polite');
  const credit = button('', toggleCalendar);
  credit.className = 'swile-credit-trigger';
  credit.setAttribute('aria-expanded', 'false');
  credit.setAttribute('aria-controls', 'swile-credit-calendar');
  const creditField = make('div', '', 'swile-credit-field');
  creditField.append(make('span', 'Data de crédito'), credit);
  const creditTime = make('input');
  creditTime.type = 'time';
  creditTime.required = true;
  creditTime.value = DEFAULT_CREDIT_TIME;
  let automaticTime = true;
  creditTime.addEventListener('input', () => { automaticTime = false; });
  const timeField = field('Horário (Brasília)', creditTime);
  const due = make('output');
  const payment = make('select');
  for (const [value, label] of [['', 'Selecione'], ['PIX', 'Pix'], ['BANK_SLIP', 'Boleto']]) {
    const option = make('option', label);
    option.value = value;
    payment.append(option);
  }
  const dueField = field('Vencimento do boleto', due);
  dueField.className = 'swile-boleto-due';
  const pixDeadline = make('p', '', 'swile-pix-deadline');
  let creditDate = '';
  let minimumCredit = '';
  let automaticCredit = true;
  let visibleMonth = '';
  const calendar = make('section', '', 'swile-calendar');
  calendar.id = 'swile-credit-calendar';
  calendar.hidden = true;
  const monthTitle = make('strong');
  monthTitle.id = 'swile-credit-month';
  monthTitle.setAttribute('aria-live', 'polite');
  calendar.setAttribute('aria-labelledby', monthTitle.id);
  const previous = button('‹', () => changeMonth(-1));
  previous.setAttribute('aria-label', 'Mês anterior');
  const next = button('›', () => changeMonth(1));
  next.setAttribute('aria-label', 'Próximo mês');
  const calendarHeader = make('div', '', 'swile-calendar-header');
  calendarHeader.append(previous, monthTitle, next);
  const weekdays = make('div', '', 'swile-calendar-grid');
  weekdays.setAttribute('aria-hidden', 'true');
  for (const day of ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']) weekdays.append(make('span', day));
  const days = make('div', '', 'swile-calendar-grid');
  calendar.append(calendarHeader, weekdays, days);

  function dateInRange(date) {
    return date >= minimumCredit && date <= '9999-12-31';
  }

  const paymentDeadline = (date, method) => shiftDays(date, method === 'BANK_SLIP' ? -2 : -1);

  function updateDates() {
    const instant = now();
    minimumCredit = earliestCreditDate(instant, payment.value);
    if (automaticCredit || !dateInRange(creditDate)) {
      creditDate = nextFriday(instant, minimumCredit);
      automaticCredit = true;
    }
    credit.textContent = dateLabel(creditDate);
    credit.setAttribute('aria-label', `Data de crédito: ${dateLabel(creditDate)}`);
    if (automaticTime) creditTime.value = suggestedCreditTime(instant, creditDate, payment.value);
    const boleto = payment.value === 'BANK_SLIP';
    dueField.hidden = !boleto;
    pixDeadline.hidden = payment.value !== 'PIX';
    due.value = boleto && dateInRange(creditDate) ? dateLabel(paymentDeadline(creditDate, payment.value)) : '';
    pixDeadline.textContent = payment.value === 'PIX' ? `Prazo previsto do Pix: ${dateLabel(paymentDeadline(creditDate, 'PIX'))}` : '';
    if (!calendar.hidden) {
      if (visibleMonth < minimumCredit.slice(0, 7)) visibleMonth = creditDate.slice(0, 7);
      renderCalendar();
    }
  }

  function renderCalendar() {
    const first = calendarDate(`${visibleMonth}-01`);
    const afterMonth = new Date(first);
    afterMonth.setUTCMonth(first.getUTCMonth() + 1);
    monthTitle.textContent = calendarMonth.format(first);
    previous.disabled = visibleMonth <= minimumCredit.slice(0, 7);
    next.disabled = visibleMonth === '9999-12';
    days.replaceChildren();
    for (let gap = 0; gap < first.getUTCDay(); gap++) days.append(make('span'));
    for (const date = new Date(first); date < afterMonth; date.setUTCDate(date.getUTCDate() + 1)) {
      const value = dateKey(date);
      const day = button(String(date.getUTCDate()), () => {
        if (busy) return;
        if (value < earliestCreditDate(now(), payment.value)) {
          updateDates();
          focusCalendarDay();
          return;
        }
        creditDate = value;
        automaticCredit = false;
        hideCalendar(true);
        updateDates();
      });
      day.dataset.date = value;
      day.disabled = !dateInRange(value);
      day.setAttribute('aria-label', calendarDay.format(date));
      day.setAttribute('aria-pressed', String(value === creditDate));
      days.append(day);
    }
  }

  function focusCalendarDay() {
    (days.querySelector('[aria-pressed=true]:enabled') || days.querySelector('button:enabled'))?.focus();
  }

  function changeMonth(offset) {
    if (busy) return;
    const first = calendarDate(`${visibleMonth}-01`);
    first.setUTCMonth(first.getUTCMonth() + offset);
    visibleMonth = dateKey(first).slice(0, 7);
    renderCalendar();
    if ((offset < 0 ? previous : next).disabled) focusCalendarDay();
  }

  function hideCalendar(restoreFocus = false) {
    calendar.hidden = true;
    credit.setAttribute('aria-expanded', 'false');
    if (restoreFocus) credit.focus();
  }

  function toggleCalendar() {
    if (!calendar.hidden) return hideCalendar(true);
    updateDates();
    visibleMonth = creditDate.slice(0, 7);
    renderCalendar();
    calendar.hidden = false;
    credit.setAttribute('aria-expanded', 'true');
    focusCalendarDay();
  }

  payment.addEventListener('change', updateDates);
  screen.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !calendar.hidden) {
      event.preventDefault();
      hideCalendar(true);
    }
  });
  search.addEventListener('input', showPeople);

  function close() {
    if (signal.aborted) return;
    controller.abort();
    if (viewingDocuments) closePreview?.();
    galleryHeader?.dispose();
    if (gallery) doc.removeEventListener('keydown', onGalleryKey);
    if (!gallery && screen.open && typeof screen.close === 'function') screen.close();
    screen.remove();
    if (restoreApp) app.removeAttribute('inert');
    if (focus?.isConnected) focus.focus({ preventScroll: true });
    onClose?.(mealOrderHandled);
  }

  function onGalleryKey(event) {
    if (event.key === 'Escape' && !event.defaultPrevented && !viewingDocuments
        && !doc.querySelector('.attachment-preview-dialog[open]')) {
      event.preventDefault();
      close();
    }
  }

  function message(text = '', error = false) {
    note.textContent = text;
    note.hidden = !text;
    note.classList.toggle('swile-error', error);
  }

  async function run(work) {
    if (busy || signal.aborted) return;
    busy = true;
    screen.setAttribute('aria-busy', 'true');
    const controls = [...content.querySelectorAll('button, input, select, textarea')].filter(control => !control.disabled);
    if (refresh && !refresh.hidden) controls.push(refresh);
    controls.forEach(control => { control.disabled = true; });
    message();
    try { await work(); }
    catch (error) {
      if (!signal.aborted) {
        const text = error.message === 'Este pedido saiu dos pedidos em suspenso. Atualize a galeria.'
          ? 'Este pedido saiu da lista de pedidos em aberto. Consulte o histórico.'
          : error.message;
        message(text || 'Não foi possível consultar a Swile.', true);
      }
    }
    finally {
      busy = false;
      screen.removeAttribute('aria-busy');
      controls.forEach(control => { control.disabled = false; });
      review.disabled = !loaded || !people.length;
    }
  }

  function amountFor(row) {
    if (mealItems) return amountText(row.amountCents);
    if (amountOverrides.has(row.id)) return amountOverrides.get(row.id);
    if (/^(bernardo|rafael)(\s|$)/i.test(row.name.trim())) return '';
    const cents = calculatedAmount();
    return cents == null ? '' : amountText(cents);
  }

  function orderItems(additional = false) {
    if (mealItems) return people.map(({ id, amountCents }) => ({ employeeId:id, amountCents }));
    return people.flatMap(row => {
      const value = (additional ? extraAmounts.get(row.id) || '' : amountFor(row)).trim();
      return value && !isZeroAmount(value) ? [{ employeeId: row.id, amountCents: parseSwileAmount(value) }] : [];
    });
  }

  function updateTotal() {
    const additional = mealItems ? [] : orderItems(true);
    const values = [...orderItems(), ...additional].filter(item => item.amountCents !== null);
    const count = new Set(values.map(item => item.employeeId)).size;
    const sum = values.reduce((result, item) => result + item.amountCents, 0);
    total.textContent = `${count} ${count === 1 ? 'colaborador' : 'colaboradores'} · ${rechargeReais(sum)}${additional.length ? ' · 2 pedidos' : ''}`;
    payment.querySelector('[value="PIX"]').disabled = Boolean(additional.length);
    if (additional.length && payment.value !== 'BANK_SLIP') {
      payment.value = 'BANK_SLIP';
      updateDates();
    }
  }

  function amountInput(label, value) {
    const input = make('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', label);
    input.value = value;
    return input;
  }

  function showPeople() {
    rows.replaceChildren();
    const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const query = normalize(search.value.trim());
    const visible = people.filter(row => normalize([row.name, row.group, row.branch].filter(Boolean).join(' ')).includes(query));
    if (!visible.length) rows.append(make('p', query ? 'Nenhum colaborador encontrado.' : 'Nenhum colaborador elegível para Multibenefícios.'));
    for (const row of visible) {
      const item = make(mealItems ? 'label' : 'div', '', 'swile-person');
      const label = make('div');
      const details = [row.branch, row.group].filter(Boolean);
      if (row.hasActiveCard === true) details.push('Cartão físico ativo');
      if (row.hasActiveCard === false) details.push('Sem cartão físico ativo');
      if (row.registrationPending) details.push('Cadastro em análise');
      label.append(make('strong', row.name), make('small', details.join(' · ')));
      const input = amountInput(`Valor em reais para ${row.name}`, amountFor(row));
      input.readOnly = Boolean(mealItems);
      item.append(label, input);
      if (mealItems) {
        rows.append(item);
        continue;
      }
      input.addEventListener('input', () => {
        amountOverrides.set(row.id, input.value);
        input.removeAttribute('aria-invalid');
        updateTotal();
      });
      const group = make('div', '', 'swile-person-group');
      const additional = make('div', '', 'swile-person swile-person-extra');
      additional.id = `swile-second-line-${row.id}`;
      const extraInput = amountInput(`Valor em reais para ${row.name} no segundo pedido`, extraAmounts.get(row.id) || '');
      extraInput.addEventListener('input', () => {
        extraAmounts.set(row.id, extraInput.value);
        updateTotal();
      });
      const add = button('+', () => {
        extraAmounts.set(row.id, extraInput.value);
        additional.hidden = false;
        add.setAttribute('aria-expanded', 'true');
        extraInput.focus();
      });
      add.className = 'swile-line-toggle';
      add.setAttribute('aria-label', `Adicionar segunda linha para ${row.name}`);
      add.setAttribute('aria-controls', additional.id);
      add.setAttribute('aria-expanded', String(extraAmounts.has(row.id)));
      const remove = button('−', () => {
        extraAmounts.delete(row.id);
        extraInput.value = '';
        additional.hidden = true;
        add.setAttribute('aria-expanded', 'false');
        add.focus();
        updateTotal();
      });
      remove.className = 'swile-line-toggle';
      remove.setAttribute('aria-label', `Remover segunda linha de ${row.name}`);
      additional.hidden = !extraAmounts.has(row.id);
      additional.append(remove, make('small', '2ª linha'), extraInput);
      item.prepend(add);
      group.append(item, additional);
      rows.append(group);
    }
    updateTotal();
  }

  const dates = make('div', '', 'swile-dates');
  dates.append(creditField, timeField, field('Forma de pagamento', payment), calendar, dueField, pixDeadline);
  const footer = make('div', '', 'swile-actions swile-footer');
  const review = button('Conferir pedido', prepare, true);
  footer.append(total, review);

  function showForm() {
    message();
    refresh.hidden = false;
    if (!loaded) {
      content.replaceChildren();
      return;
    }
    hideCalendar();
    updateDates();
    content.replaceChildren(search, ...(!mealItems ? [factors] : []), rows, dates, footer);
    if (mealItems) content.prepend(make('p', 'Os valores abaixo são os subtotais do lançamento de Vale Alimentação.'));
    showPeople();
    review.disabled = !people.length;
  }

  function load() {
    return run(async () => {
      if (!loaded) message('Consultando colaboradores na Swile…');
      const result = await request('directory', {}, { signal });
      if (signal.aborted) return;
      if (!Array.isArray(result)) throw new Error('Lista de colaboradores inválida.');
      loaded = true;
      if (mealItems) {
        people = [];
        try { people = matchMealEmployees(mealItems, result); }
        catch (error) { showForm(); throw error; }
      } else people = result;
      showForm();
    });
  }

  function prepare() {
    return run(async () => {
      if (!mealItems && calculatedAmount() === null) throw new Error('Confira o valor unitário e a quantidade. Use um valor a partir de zero e uma quantidade inteira.');
      const items = orderItems();
      const additionalItems = mealItems ? [] : orderItems(true);
      const invalid = [...items, ...additionalItems].find(item => item.amountCents === null);
      if (invalid) throw new Error(`Confira o valor informado para ${people.find(row => row.id === invalid.employeeId)?.name || 'o colaborador'}.`);
      if (!items.length) throw new Error(additionalItems.length ? 'Informe um valor na primeira linha para formar o primeiro pedido.' : 'Informe o valor de pelo menos um colaborador.');
      if (!payment.value) throw new Error('Informe a forma de pagamento.');
      hideCalendar();
      updateDates();
      if (!creditTime.value) throw new Error('Informe o horário de crédito.');
      const requestBody = { items, creditDate, creditTime: creditTime.value, paymentMethod: payment.value,
        ...(payment.value === 'BANK_SLIP' ? { dueDate: paymentDeadline(creditDate, payment.value) } : {}),
        ...(additionalItems.length ? { additionalItems } : {}),
        ...(mealItems ? { source: 'meal' } : {}) };
      if (additionalItems.length) {
        return reviewSplit(requestBody);
      }
      const result = await request('preview', requestBody, { signal });
      if (signal.aborted) return;
      if (mealItems) {
        const amountsByName = rows => JSON.stringify(rows.map(row => [employeeName(row.name), row.amountCents]).sort());
        if (!Array.isArray(result.items) || amountsByName(result.items) !== amountsByName(people)) {
          throw new Error('Os colaboradores ou os valores do resumo da Swile divergiram do lançamento. Atualize os cadastros e confira novamente.');
        }
      }
      if (result.receipt) showReceipt(result.receipt);
      else {
        if (result.creditTime !== creditTime.value) throw new Error('O resumo da Swile não confirmou o horário escolhido. Gere um novo resumo.');
        showPreview(result);
      }
    });
  }

  function previewDetails(preview, heading) {
    const details = make('div', '', 'swile-summary');
    details.append(make('h3', heading),
      make('p', `${preview.totalEmployees} ${preview.totalEmployees === 1 ? 'colaborador' : 'colaboradores'} · crédito em ${scheduleLabel(preview)}`),
      make('p', preview.paymentMethod === 'PIX'
        ? `Pix com prazo previsto em ${dateLabel(preview.dueDate || paymentDeadline(preview.creditDate, 'PIX'))}`
        : `Boleto com vencimento em ${dateLabel(preview.dueDate)}`));
    if (preview.payer) details.append(make('p', `Faturamento para ${preview.payer}`));
    const list = make('ul', '', 'swile-preview-list');
    for (const item of preview.items) {
      const row = make('li');
      row.append(make('span', item.name), make('strong', rechargeReais(item.amountCents)));
      list.append(row);
    }
    details.append(list, make('p', `Total em créditos · ${rechargeReais(preview.creditCents)}`),
      make('strong', `Total a pagar · ${rechargeReais(preview.paymentCents)}`));
    return details;
  }

  async function reviewSplit(requestBody, priorReceipts = []) {
    const result = await request('preview', requestBody, { signal });
    if (signal.aborted) return;
    if (!Array.isArray(result.orders) || result.orders.length !== 2
        || !result.orders.every(order => order.id && order.paymentMethod === 'BANK_SLIP'
          && (order.receipt || (order.creditTime === requestBody.creditTime && order.creditDate === requestBody.creditDate)))
        || result.orders[0].id === result.orders[1].id
        || priorReceipts.some((receipt, index) => receipt && result.orders[index].receipt?.reference !== receipt.reference)) {
      throw new Error('A Swile não confirmou os dois resumos separados. Gere um novo resumo.');
    }
    showSplitPreview(result.orders, requestBody);
  }

  function showSplitPreview(previews, requestBody) {
    refresh.hidden = true;
    const receipts = previews.map(preview => preview.receipt);
    const descriptions = [invoiceText, secondInvoice];
    let started = receipts.some(Boolean);
    let refreshSummary = false;
    const confirmed = receipt => Boolean(receipt?.orderCode)
      && !['CANCELED', 'CREATION_ERROR', 'PROCESSING_CANCEL'].includes(receipt.status);

    async function checkReceipt(index) {
      const previous = receipts[index];
      const orders = await request('orders', { reference: previous.reference }, { signal });
      receipts[index] = orders.find(order => order.reference === previous.reference) || previous;
    }

    function render() {
      const pending = receipts.every(confirmed) ? receipts.filter(canProvision) : [];
      const blocks = previews.map((preview, index) => {
        const heading = `Pedido ${index + 1}`;
        const receipt = receipts[index];
        if (receipt) {
          const block = receiptDetails(receipt, { hideOffer: pending.length > 1 || !receipts.every(confirmed) });
          block.prepend(make('h3', heading));
          if (receipt.orderCode) block.append(button('Atualizar status', () => run(async () => {
            await checkReceipt(index);
            if (!signal.aborted) render();
          })));
          return block;
        }
        const block = previewDetails(preview, heading);
        const description = field('Descrição na nota fiscal', descriptions[index]);
        description.className = 'swile-invoice-description';
        block.append(description);
        return block;
      });
      const actions = make('div', '', 'swile-actions');
      if (receipts.every(confirmed)) {
        if (pending.length > 1) actions.append(button('Cadastrar provisões dos dois pedidos',
          () => openProvisionOrders(pending, render), true));
        actions.append(button('Voltar para recargas', showForm));
      } else {
        if (!started) actions.append(button('Editar valores', showForm));
        if (refreshSummary) actions.append(button('Atualizar resumos', () => run(() => reviewSplit(requestBody, receipts)), true));
        else actions.append(button(started ? 'Retomar envio dos pedidos' : 'Enviar 2 pedidos à Swile', send, true));
      }
      content.replaceChildren(...blocks, actions);
    }

    function send() {
      return run(async () => {
        started = true;
        try {
          for (const [index, preview] of previews.entries()) {
            if (confirmed(receipts[index])) continue;
            if (receipts[index]) {
              await checkReceipt(index);
            } else {
              receipts[index] = await request('confirm', { id: preview.id, invoiceText: descriptions[index].value.trim() });
            }
            if (signal.aborted) return;
            if (!confirmed(receipts[index])) {
              if (receipts[index]?.orderCode) {
                refreshSummary = true;
                throw new Error(`Confira o status do pedido ${index + 1} na Swile e atualize os resumos.`);
              }
              throw new Error(`Aguardando confirmação do pedido ${index + 1}. Use “Retomar envio dos pedidos” para consultar a mesma referência.`);
            }
          }
          resetRecharge();
        } catch (error) {
          refreshSummary ||= [400, 404, 422].includes(error.status);
          throw error;
        } finally {
          if (!signal.aborted) render();
        }
      });
    }

    if (receipts.every(confirmed)) resetRecharge();
    render();
  }

  function showPreview(preview) {
    refresh.hidden = true;
    const details = previewDetails(preview, 'Conferir pedido');
    details.append(invoiceField);
    const actions = make('div', '', 'swile-actions');
    const edit = button(mealItems ? 'Editar data e pagamento' : 'Editar valores', showForm);
    const send = button('Enviar pedido à Swile', () => run(async () => {
      if (mealItems) mealOrderHandled = true;
      try {
        const result = await request('confirm', { id: preview.id, invoiceText: invoiceText.value.trim() });
        if (!signal.aborted) showReceipt(result);
      } catch (error) {
        if (mealItems) {
          mealOrderHandled = ![400, 401, 403, 404, 422, 429].includes(error.status);
          if (mealOrderHandled) {
            edit.remove();
            invoiceText.readOnly = true;
            send.textContent = 'Verificar o mesmo envio';
          }
        }
        throw error;
      }
    }), true);
    actions.append(edit, send);
    content.replaceChildren(details, actions);
  }

  const canProvision = order => order?.provisionAvailable && order.orderCode && !order.provision
    && !['CANCELED', 'CREATION_ERROR', 'PROCESSING_CANCEL'].includes(order.status);

  function receiptDetails(order, { hideOffer = false } = {}) {
    const block = make('section', '', 'swile-summary');
    block.append(make('strong', statuses[order.status] || order.status),
      make('p', `${order.orderCode || order.reference} · ${scheduleLabel(order)} · ${rechargeReais(order.creditCents)} em créditos`));
    if (order.status === 'UNCONFIRMED') {
      block.append(make('p', 'Confira o pedido na Dash RH antes de reenviar. Use a referência acima para localizar o envio.'));
    }
    if (order.statusStale) block.append(make('p', 'Último status registrado. A Swile está indisponível para atualização.'));
    if (order.dueDate) block.append(make('p', `Vencimento previsto em ${dateLabel(order.dueDate)}`));
    if (!mealItems && (!hideOffer || order.provision)) {
      const provision = make('div');
      renderProvisionOffer(provision, order);
      if (provision.childElementCount) block.append(provision);
    }
    return block;
  }

  function renderProvisionOffer(section, order) {
    section.replaceChildren();
    const provision = order.provision;
    if (provision) {
      const labels = {
        queued: 'Cadastro das provisões solicitado.',
        documents: 'Provisões cadastradas. Aguardando os documentos da Swile.',
        retry: 'Cadastro ou anexação pendente.',
        done: 'Provisões cadastradas e documentos anexados.',
        stopped: 'Cadastro de provisões interrompido.',
      };
      section.append(make('strong', provision.parent ? `Descritivo ${provision.parent}` : 'Provisão de pagamento'),
        make('p', labels[provision.state] || 'Cadastro em processamento.'));
      if (provision.error) section.append(make('p', provision.error));
    } else if (canProvision(order)) {
      section.append(make('p', 'Deseja cadastrar a provisão de pagamento desta recarga?'));
      const actions = make('div', '', 'swile-actions');
      actions.append(button('Não', () => section.replaceChildren()),
        button('Sim, cadastrar provisões', () => openProvisionOrders([order],
          () => renderProvisionOffer(section, order)), true));
      section.append(actions);
    }
  }

  function openProvisionOrders(orders, onReturn) {
    const receiptNodes = [...content.childNodes];
    const oldRefresh = refresh.hidden;
    refresh.hidden = true;
    let index = 0;
    let active = true;
    const leave = () => {
      active = false;
      refresh.hidden = oldRefresh;
      content.replaceChildren(...receiptNodes);
      message();
      onReturn();
    };
    const titleFor = order => orders.length > 1
      ? `Pedido ${index + 1} de ${orders.length} · ${order.orderCode}` : `Pedido ${order.orderCode}`;

    async function advance() {
      while (index < orders.length && active && !signal.aborted) {
        const order = orders[index];
        const section = make('section', '', 'swile-summary');
        section.append(make('h3', titleFor(order)));
        const actions = make('div', '', 'swile-actions');
        actions.append(button('Voltar ao pedido', leave), button('Carregar dados', () => run(advance), true));
        section.append(actions);
        content.replaceChildren(section);
        const options = await request('provision', { reference: order.reference, prepare: true }, { signal });
        if (signal.aborted || !active) return;
        if (options.state) {
          order.provision = options;
          index++;
          continue;
        }
        if (options.orderCode !== order.orderCode || !options.rows?.length) {
          throw new Error('Confira o código e os colaboradores do pedido antes de cadastrar as provisões.');
        }
        renderQuestions(order, options);
        return;
      }
      if (active && !signal.aborted) leave();
    }

    function renderQuestions(order, { rows, stages, rubrics }) {
      const assignments = Object.fromEntries(rows.map(row => [row.id, { stage: '', sheetId: null, rubric: '' }]));
      const monthLabel = month => month.split('-').reverse().join('/');
      const rowLabel = row => `${row.name} · R$ ${row.amount}`;
      const choices = (label, values, value, required = true) => {
        const select = make('select');
        select.required = required;
        select.append(make('option', 'Selecione'));
        select.firstChild.value = '';
        for (const [key, caption] of values) {
          const option = make('option', caption);
          option.value = key;
          select.append(option);
        }
        select.value = value || '';
        return [field(label, select), select];
      };
      const labels = values => values.map(value => [value, value]);
      const step = (question, previous, next, caption = 'Continuar') => {
        const form = make('form', '', 'swile-summary swile-provision-form');
        const heading = make('h3', titleFor(order));
        heading.tabIndex = -1;
        const fields = make('div', '', 'swile-provision-fields');
        const actions = make('div', '', 'swile-actions');
        const submit = make('button', caption, 'swile-primary');
        submit.type = 'submit';
        actions.append(button(previous ? 'Voltar' : 'Voltar ao pedido', previous || leave), submit);
        form.append(heading, make('p', question), fields, actions);
        form.addEventListener('submit', event => {
          event.preventDefault();
          if (!busy && form.reportValidity()) next();
        });
        content.replaceChildren(form);
        heading.focus();
        return fields;
      };

      function selectStages() {
        const inputs = Object.entries(stages).map(([branch, options]) => {
          const first = rows.find(row => row.branch === branch);
          const input = choices(`Etapa · ${branch}`, labels(options), assignments[first.id].stage);
          if (!options.length) input[0].append(make('span', 'Cadastre uma etapa para esta filial.'));
          return [branch, input];
        });
        const fields = step('Qual é a etapa vinculada?', null, () => {
          const selected = Object.fromEntries(inputs.map(([branch, [, input]]) => [branch, input.value]));
          for (const row of rows) assignments[row.id].stage = selected[row.branch];
          selectSheets();
        });
        fields.append(...inputs.map(([, [label]]) => label));
      }

      let sheetMode = '';
      function selectSheets() {
        const sameMonth = [...new Set(rows[0].sheets.map(sheet => sheet.month))].filter(month =>
          rows.every(row => row.sheets.filter(sheet => sheet.month === month).length === 1));
        const modes = [['none', 'Não, sem IDFOLHA']];
        if (rows.length > 1 && sameMonth.length) modes.push(['same', 'Sim, usar a mesma competência para todos']);
        if (rows.some(row => row.sheets.length)) modes.push(['individual',
          rows.length > 1 ? 'Sim, indicar individualmente' : 'Sim, vincular IDFOLHA']);
        const [modeField, mode] = choices('Vínculo com folha', modes, sheetMode);
        const fields = step('Deseja programar o vínculo com um IDFOLHA para quando a provisão for baixada com lançamento?', selectStages, () => {
          sheetMode = mode.value;
          for (const [row, input] of inputs) {
            assignments[row.id].sheetId = sheetMode === 'same'
              ? row.sheets.find(sheet => sheet.month === input.value).id : Number(input?.value) || null;
          }
          selectRubrics();
        });
        const details = make('div', '', 'swile-provision-fields');
        let inputs;
        function renderSheets() {
          details.replaceChildren();
          const [label, month] = choices('Competência para todos', sameMonth.map(value => [value, monthLabel(value)]),
            rows[0].sheets.find(sheet => sheet.id === assignments[rows[0].id].sheetId)?.month);
          if (mode.value === 'same') details.append(label);
          inputs = rows.map(row => {
            if (mode.value !== 'individual') return [row, mode.value === 'same' ? month : null];
            const values = [['0', 'Sem IDFOLHA'], ...row.sheets.map(sheet => [sheet.id,
              `#${sheet.id} · ${monthLabel(sheet.month)}`])];
            const [rowField, input] = choices(rowLabel(row), values,
              assignments[row.id].sheetId ?? (row.sheets.length ? '' : '0'));
            details.append(rowField);
            return [row, input];
          });
        }
        mode.addEventListener('change', renderSheets);
        fields.append(modeField, details);
        renderSheets();
      }

      let rubricMode = 'same';
      function selectRubrics() {
        const [modeField, mode] = choices('Atribuição da rubrica',
          [['same', 'Atribuir a mesma rubrica a todos'], ['individual', 'Indicar rubrica individualmente']], rubricMode);
        const fields = step('Qual rubrica deve ser aplicada?', selectSheets, () => run(async () => {
          rubricMode = mode.value;
          for (const [row, input] of inputs) assignments[row.id].rubric = input.value;
          const provision = await request('provision', { reference: order.reference, assignments }, { signal });
          if (signal.aborted || !active) return;
          if (!provision.state) throw new Error('O cadastro da provisão ficou sem confirmação.');
          order.provision = provision;
          index++;
          await advance();
        }), index + 1 < orders.length ? 'Cadastrar e avançar para o próximo pedido' : 'Cadastrar provisões');
        const details = make('div', '', 'swile-provision-fields');
        let inputs;
        function renderRubrics() {
          details.replaceChildren();
          const [label, shared] = choices('Rubrica', labels(rubrics), assignments[rows[0].id].rubric);
          if (mode.value === 'same') details.append(label);
          inputs = rows.map(row => {
            if (mode.value === 'same') return [row, shared];
            const [rowField, input] = choices(rowLabel(row), labels(rubrics), assignments[row.id].rubric);
            details.append(rowField);
            return [row, input];
          });
        }
        if (rows.length > 1) fields.append(modeField);
        mode.addEventListener('change', renderRubrics);
        fields.append(details);
        renderRubrics();
      }

      selectStages();
    }

    return run(advance);
  }

  function resetRecharge() {
    amountOverrides.clear();
    extraAmounts.clear();
    automaticCredit = true;
    automaticTime = true;
    invoiceText.value = mealItems ? '' : DEFAULT_INVOICE_TEXT;
    secondInvoice.value = DEFAULT_INVOICE_TEXT;
  }

  function showReceipt(order) {
    if (mealItems) mealOrderHandled = true;
    refresh.hidden = true;
    resetRecharge();
    const actions = make('div', '', 'swile-actions');
    actions.append(mealItems ? button('Voltar ao lançamento', close) : button('Voltar para recargas', showForm),
      button('Consultar pedidos', () => showOrders(order.reference)));
    content.replaceChildren(receiptDetails(order), actions);
  }

  function showOrders(reference) {
    return run(async () => {
      const result = await request('orders', reference ? { reference } : {}, { signal });
      if (signal.aborted) return;
      if (!Array.isArray(result)) throw new Error('Lista de pedidos inválida.');
      function render() {
        const list = make('div', '', 'swile-order-list');
        for (const order of result) {
          const pending = order.splitKey && canProvision(order) ? result
            .filter(item => item.splitKey === order.splitKey && canProvision(item))
            .sort((a, b) => a.orderNumber - b.orderNumber) : [];
          const block = receiptDetails(order, { hideOffer: pending.length > 1 });
          if (!mealItems && pending.length > 1 && order === pending[0]) {
            block.append(button('Cadastrar provisões dos dois pedidos', () => openProvisionOrders(pending, render), true));
          }
          if (order.orderCode || order.status === 'UNCONFIRMED') {
            block.append(button('Atualizar status', () => showOrders(order.reference)));
          }
          list.append(block);
        }
        if (!result.length) list.append(make('p', 'Nenhum pedido enviado por você nesta integração.'));
        content.replaceChildren(mealItems ? button('Voltar ao lançamento', close) : button('Voltar para recargas', showForm),
          make('h3', 'Pedidos enviados'), list);
      }
      render();
    });
  }

  function cancellationLink(order) {
    const url = new URL('https://ajuda.swile.com.br/hc/pt-br/requests/new');
    url.searchParams.set('tf_subject', `Cancelamento do pedido ${order.orderCode}`);
    url.searchParams.set('tf_description',
      `Olá, solicito o cancelamento do pedido de recarga ${order.orderCode} da minha empresa. Por favor, confirmem o cancelamento.`);
    const link = make('a', 'Solicitar cancelamento', 'swile-order-cancel');
    link.href = url.href;
    link.target = Capacitor.isNativePlatform() ? '_self' : '_blank';
    link.rel = 'noopener noreferrer';
    link.title = 'Abre a Central de Ajuda da Swile para enviar a solicitação';
    link.setAttribute('aria-label', `Solicitar cancelamento do pedido ${order.orderCode} na Swile`);
    return link;
  }

  function loadGallery(filter = galleryFilter, restoreFocus = false, refreshFromSwile = false) {
    return run(async () => {
      const previousList = filter === galleryFilter ? content.querySelector('.swile-order-list') : null;
      galleryFilter = filter;
      displayedOrderCode = null;
      const toolbar = make('div', '', 'swile-actions swile-gallery-toolbar');
      for (const [value, label] of [['pending', 'Em aberto'], ['history', 'Histórico']]) {
        const choice = button(label, () => loadGallery(value, true), value === filter);
        choice.setAttribute('aria-pressed', String(value === filter));
        toolbar.append(choice);
      }
      const controls = [...toolbar.children];
      controls.forEach(control => { control.disabled = true; });
      if (previousList) content.replaceChildren(toolbar, previousList);
      else {
        content.replaceChildren(toolbar);
        body.scrollTop = 0;
      }
      message('Consultando pedidos na Swile…');
      try {
        const orders = await request('orders', {
          gallery: filter, ...(refreshFromSwile ? { refresh: true } : { snapshot: true }),
        }, { signal });
        if (signal.aborted) return;
        if (!Array.isArray(orders)) throw new Error('Lista de pedidos inválida.');
        const list = make('div', '', 'swile-order-list');
        for (const order of orders) {
          const item = button('', () => loadOrderDetails(order.orderCode));
          item.className = 'swile-gallery-order';
          item.append(make('strong', order.orderCode), make('strong', reais(order.creditCents)),
            make('span', statuses[order.status] || order.status));
          if (filter === 'history' && order.requestDate) item.append(make('span', `Pedido em ${dateLabel(order.requestDate)}`));
          else if (order.creditDate) item.append(make('span', `Previsão ${dateLabel(order.creditDate)}`));
          const documents = availableDocuments(order);
          const canRequestCancellation = filter === 'pending' && order.orderCode && cancellableOrderStatuses.has(order.status);
          if (!documents.length && !canRequestCancellation) {
            list.append(item);
            continue;
          }
          const row = make('article', '', 'swile-gallery-order-row');
          if (documents.length) {
            const attachments = button('', () => openGalleryDocuments(order.orderCode, documents, attachments));
            attachments.className = 'swile-gallery-pdf';
            attachments.title = `Abrir PDFs do pedido ${order.orderCode}`;
            attachments.setAttribute('aria-label', attachments.title);
            attachments.setAttribute('aria-haspopup', 'dialog');
            attachments.append(provisionDescriptionIcon(doc, 'document'), make('span', 'PDF'));
            row.append(attachments);
          }
          row.append(item);
          if (canRequestCancellation) {
            row.classList.add('swile-gallery-order-row-cancellable');
            row.append(cancellationLink(order));
          }
          list.append(row);
        }
        if (!orders.length) list.append(make('p', filter === 'pending' ? 'Nenhum pedido em aberto.' : 'Nenhum pedido no histórico.'));
        if (previousList) previousList.replaceWith(list);
        else content.append(list);
        message();
      } finally {
        controls.forEach(control => { control.disabled = false; });
        if (!signal.aborted && restoreFocus) toolbar.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
      }
    });
  }

  async function downloadOrderDocument(orderCode, file, downloadSignal) {
    const result = await request('orders', { orderCode, document: file }, { signal: downloadSignal });
    downloadSignal.throwIfAborted();
    if (typeof result?.base64 !== 'string' || typeof result.fileName !== 'string' || !result.fileName.endsWith('.pdf')) {
      throw new Error('A Swile não disponibilizou um PDF válido.');
    }
    const contents = atob(result.base64);
    if (!contents.startsWith('%PDF-')) throw new Error('A Swile não disponibilizou um PDF válido.');
    const blob = new Blob([Uint8Array.from(contents, character => character.charCodeAt(0))], { type: 'application/pdf' });
    return { blob, fileName: result.fileName };
  }

  async function showOrderDocument(orderCode, file, opener) {
    if (!previewDocument) throw new Error('O visualizador de PDF está indisponível.');
    message('Carregando documento da Swile…');
    const { blob, fileName } = await downloadOrderDocument(orderCode, file, signal);
    if (signal.aborted) return;
    message();
    opener.disabled = false;
    viewingDocuments = true;
    await previewDocument(blob, fileName, () => opener, () => { viewingDocuments = false; });
  }

  function openGalleryDocuments(orderCode, documents, opener) {
    if (viewingDocuments) return;
    if (documents.length > 1 && !previewDocuments) return loadOrderDetails(orderCode);
    return run(async () => {
      try {
        if (documents.length === 1) {
          await showOrderDocument(orderCode, documents[0], opener);
          return;
        }
        const items = documents.map(file => ({
          label: documentLabel(orderCode, file),
          fileName: `${documentLabels.get(file.kind)} Swile ${file.orderCode}.pdf`,
          source: async options => (await downloadOrderDocument(orderCode, file, options?.signal || signal)).blob,
        }));
        opener.disabled = false;
        viewingDocuments = true;
        await previewDocuments(items, {
          signal, resolveReturnFocus: () => opener, onClose: () => { viewingDocuments = false; },
          loadErrorMessage: 'Não foi possível baixar este PDF da Swile. Feche o visualizador e tente novamente na galeria.',
        });
      } catch (error) {
        viewingDocuments = false;
        throw error;
      }
    });
  }

  function orderDocuments(order) {
    if (!Array.isArray(order.documents)) return null;
    const section = make('section', '', 'swile-documents');
    section.append(make('h4', 'Documentos do pedido'));
    const files = make('div', '', 'swile-actions');

    for (const file of availableDocuments(order)) {
      const open = button(documentLabel(order.orderCode, file), () => openGalleryDocuments(order.orderCode, [file], open));
      files.append(open);
    }
    if (files.childElementCount) section.append(files);
    if (!files.childElementCount) {
      section.append(make('p', 'A Swile ainda não disponibilizou documentos para este pedido.'));
    } else if (order.documents.some(file => file.kind === 'boleto'
        && !order.documents.some(invoice => invoice.kind === 'invoice' && invoice.orderCode === file.orderCode))) {
      section.append(make('p', 'Aguardando nota fiscal.'));
    }
    return section;
  }

  function loadOrderDetails(orderCode, focusHeading = true) {
    return run(async () => {
      message('Consultando as linhas do pedido…');
      const order = await request('orders', { gallery: galleryFilter, orderCode }, { signal });
      if (signal.aborted) return;
      if (order?.orderCode !== orderCode || !Array.isArray(order.items)) {
        throw new Error('A Swile não confirmou as linhas do pedido.');
      }
      const details = make('section', '', 'swile-summary swile-credit-details');
      const heading = make('h3', `Pedido ${order.orderCode}`);
      heading.tabIndex = -1;
      details.append(heading, make('p', statuses[order.status] || order.status),
        make('strong', `Total em créditos · ${reais(order.creditCents)}`));
      const documents = orderDocuments(order);
      if (documents) details.append(documents);
      const rows = make('ul', '', 'swile-credit-lines');
      for (const line of order.items) {
        const row = make('li');
        const top = make('div', '', 'swile-credit-line-heading');
        top.append(make('strong', line.name), make('strong', reais(line.amountCents)));
        const fields = make('dl');
        for (const [label, value] of [
          ['Nº do cartão', line.cardNumber || 'Não informado'],
          ['Status da carga', statuses[line.status] || line.status || 'Não informado'],
          ['Data prevista', dateLabel(line.creditDate) || 'Não informada'],
          ['Data efetuada', dateLabel(line.creditedDate) || 'Não informada'],
        ]) {
          fields.append(make('dt', label), make('dd', value));
        }
        if (line.orderStatus) fields.append(make('dt', 'Status do pedido'), make('dd', statuses[line.orderStatus] || line.orderStatus));
        row.append(top, fields);
        rows.append(row);
      }
      if (!order.items.length) details.append(make('p', 'A Swile ainda não disponibilizou as linhas deste pedido.'));
      else if (order.itemsIncomplete) details.append(make('p', 'A Swile retornou apenas parte das linhas deste pedido.'));
      details.append(rows);
      displayedOrderCode = orderCode;
      content.replaceChildren(button('Voltar aos pedidos', () => loadGallery(galleryFilter, true)), details);
      body.scrollTop = 0;
      message();
      if (focusHeading) heading.focus();
    });
  }

  doc.body.append(screen);
  if (gallery) {
    if (restoreApp) app.setAttribute('inert', '');
    doc.addEventListener('keydown', onGalleryKey);
    title.focus({ preventScroll: true });
    void loadGallery();
  } else {
    screen.addEventListener('cancel', event => { event.preventDefault(); close(); });
    if (typeof screen.showModal === 'function') screen.showModal();
    else screen.setAttribute('open', '');
    showForm();
    void load();
  }
  return { close };
}

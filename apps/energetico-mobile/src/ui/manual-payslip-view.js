import { WEEKLY_PAYSLIP_RUBRICS } from '../chat/weekly-payslip-lines.js';
import { provisionDateKey } from '../chat/pending-provision-dates.js';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dateLabel = date => date.split('-').reverse().join('/');

export function createManualPayslipView({ document: doc, host, loadSuppliers, loadPayments, save, onSaved }) {
  let current;
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  function close(force = false) {
    if (!current || current.writing && !force) return;
    const { abort, overlay, trigger } = current;
    current = undefined;
    abort.abort();
    overlay.remove();
    if (trigger?.isConnected) {
      // The shortcut observes dialog removal and re-enables itself before focus is restored.
      queueMicrotask(() => trigger.focus({ preventScroll: true }));
    }
  }

  async function open(trigger) {
    if (current) return;
    const abort = new AbortController(), { signal } = abort;
    const overlay = el('div', 'gallery-record-overlay gallery-record-overlay--screen');
    const page = el('section', 'gallery-record-dialog gallery-record-screen hr-manual-payslip');
    page.tabIndex = -1;
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-modal', 'true');
    page.setAttribute('aria-label', 'Criar holerite');
    const header = el('header', 'gallery-editor-header');
    const back = el('button', 'gallery-editor-back', '‹');
    back.type = 'button';
    back.setAttribute('aria-label', 'Voltar aos holerites');
    header.append(back, el('h2', 'gallery-record-dialog-title', 'Criar holerite'));
    const field = el('label', 'dynamic-field hr-manual-payslip-date', 'Data do holerite');
    const date = el('input');
    date.type = 'date';
    date.required = true;
    date.value = provisionDateKey();
    field.append(date);
    const notice = el('p', 'hr-manual-payslip-notice', 'Carregando fornecedores com folha…');
    notice.setAttribute('role', 'status');
    const cards = el('div', 'hr-manual-payslip-cards');
    page.append(header, field, notice, cards);
    overlay.append(page);
    host.append(overlay);
    const state = { abort, overlay, trigger, writing: false, cards: [], completed: new Set() };
    current = state;
    back.addEventListener('click', () => close());
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key !== 'Tab') return;
      const controls = [...page.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary')]
        .filter(node => node.tagName === 'SUMMARY' || !node.closest('details:not([open])'));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && [first, page].includes(doc.activeElement)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first?.focus(); }
    });
    date.addEventListener('input', () => state.cards.forEach(sync => sync()));
    page.focus();

    function supplierCard(supplier) {
      const details = el('details', 'hr-manual-payslip-supplier');
      const summary = el('summary', '', supplier.label);
      const content = el('div', 'hr-manual-payslip-payments');
      const status = el('p', 'hr-manual-payslip-notice');
      status.setAttribute('role', 'status');
      const reload = el('button', 'hr-gallery-button', 'Atualizar pagamentos');
      reload.type = 'button';
      reload.hidden = true;
      const manual = el('div', 'hr-manual-payslip-choices');
      const addManual = el('button', 'hr-gallery-button', '+');
      addManual.type = 'button';
      addManual.setAttribute('aria-label', 'Adicionar item ao holerite');
      const payments = el('div', 'hr-manual-payslip-choices');
      const footer = el('div', 'hr-manual-payslip-footer');
      const total = el('output', '', money.format(0));
      const generate = el('button', 'hr-gallery-button', 'Gerar holerite');
      generate.type = 'button';
      generate.dataset.action = 'generate-manual-payslip';
      footer.append(total, generate);
      content.append(manual, addManual, status, reload, payments, footer);
      details.append(summary, content);
      let loaded = false, loading = false;
      const choices = [];
      const selected = () => choices.filter(({ include }) => include.checked);
      const completedKey = () => `${supplier.id}:${date.value}`;
      function sync() {
        const done = state.completed.has(completedKey());
        const chosen = selected();
        generate.disabled = state.writing || done || !date.value || !chosen.length || chosen.some(choice =>
          !choice.rubric.value || choice.manual && (!choice.description.value.trim() || !Number.isFinite(Number(choice.amount.value)) || Number(choice.amount.value) <= 0));
        addManual.disabled = state.writing || done;
        for (const choice of choices) {
          choice.include.disabled = state.writing || done;
          choice.rubric.disabled = state.writing || done || !choice.include.checked;
          if (choice.manual) {
            choice.description.disabled = state.writing || done;
            choice.amount.disabled = state.writing || done;
            choice.payment.cents = Math.round(Number(choice.amount.value) * 100);
            choice.payment.paidDate = date.value;
            choice.day.textContent = date.value ? dateLabel(date.value) : '';
          }
        }
        total.value = money.format(chosen.reduce((sum, { payment }) => sum + payment.cents, 0) / 100);
      }
      state.cards.push(sync);
      function addCustom(recommended = false) {
        const line = el('div', 'hr-manual-payslip-payment');
        const fields = el('div', 'hr-manual-payslip-select-payment');
        const include = el('input'); include.type = 'checkbox';
        include.setAttribute('aria-label', 'Incluir item manual no holerite');
        const description = el('input'); description.type = 'text'; description.maxLength = 255;
        description.placeholder = 'Descrição do item';
        description.setAttribute('aria-label', 'Descrição do item');
        description.value = recommended ? 'VALE TRANSPORTE' : '';
        const amount = el('input'); amount.type = 'number'; amount.min = '0.01'; amount.step = '0.01';
        amount.inputMode = 'decimal';
        amount.placeholder = 'Valor em reais'; amount.setAttribute('aria-label', 'Valor do item');
        amount.value = recommended ? '55.00' : '';
        const day = el('small');
        const inputs = el('div', 'hr-manual-payslip-item-fields');
        inputs.append(description, amount, day);
        const selectItem = el('label', 'hr-manual-payslip-item-select');
        selectItem.append(include);
        fields.append(selectItem, inputs);
        const rubric = el('select'); rubric.setAttribute('aria-label', 'Rubrica do item');
        rubric.append(new doc.defaultView.Option('Selecione a rubrica', ''));
        for (const item of WEEKLY_PAYSLIP_RUBRICS) rubric.append(new doc.defaultView.Option(item.label, item.id));
        rubric.value = recommended ? 'transport' : '';
        const payment = { id: `manual:${doc.defaultView.crypto.randomUUID()}`, paidDate: date.value, cents: 0 };
        choices.push({ payment, include, rubric, manual: true, description, amount, day });
        for (const control of [include, description, amount, rubric]) control.addEventListener('input', sync);
        line.append(fields, rubric); manual.append(line); sync();
      }
      addManual.addEventListener('click', () => addCustom());
      addCustom(true);
      function addPayment(payment) {
        const line = el('div', 'hr-manual-payslip-payment');
        const label = el('label', 'hr-manual-payslip-select-payment');
        const include = el('input');
        include.type = 'checkbox';
        const description = el('span');
        description.append(el('strong', '', payment.label), el('small', '', [
          dateLabel(payment.paidDate), money.format(payment.cents / 100), payment.method,
        ].filter(Boolean).join(' · ')));
        label.append(include, description);
        const rubric = el('select');
        rubric.setAttribute('aria-label', `Rubrica de ${payment.label} de ${dateLabel(payment.paidDate)}`);
        rubric.append(new doc.defaultView.Option('Selecione a rubrica', ''));
        for (const { id, label } of WEEKLY_PAYSLIP_RUBRICS) rubric.append(new doc.defaultView.Option(label, id));
        rubric.value = payment.rubric || '';
        include.addEventListener('change', sync);
        rubric.addEventListener('change', sync);
        choices.push({ payment, include, rubric });
        line.append(label, rubric);
        payments.append(line);
      }
      async function fetchPayments(refresh = false) {
        if (!details.open || loaded && !refresh || loading || signal.aborted) return;
        if (supplier.unavailable) { status.textContent = supplier.unavailable; return; }
        loading = true;
        reload.hidden = true;
        footer.hidden = true;
        payments.replaceChildren();
        for (let i = choices.length - 1; i >= 0; i--) if (!choices[i].manual) choices.splice(i, 1);
        status.textContent = 'Carregando pagamentos efetuados…';
        try {
          const rows = await loadPayments(supplier.id, { signal, refresh });
          if (signal.aborted) return;
          for (const payment of rows) addPayment(payment);
          loaded = true;
          footer.hidden = false;
          status.textContent = rows.length ? '' : 'Nenhum pagamento efetuado encontrado.';
          sync();
        } catch (error) {
          if (!signal.aborted) {
            status.textContent = error?.message || 'Não foi possível carregar os pagamentos.';
            reload.hidden = false;
          }
        } finally { loading = false; }
      }
      details.addEventListener('toggle', () => { void fetchPayments(); });
      reload.addEventListener('click', () => { if (!state.writing) void fetchPayments(true); });
      generate.addEventListener('click', async () => {
        if (generate.disabled || state.writing || signal.aborted || !date.reportValidity()) return;
        const day = date.value;
        const selections = selected().map(({ payment, rubric, manual, description }) => ({
          id: payment.id, paidDate: payment.paidDate, cents: payment.cents, rubric: rubric.value,
          ...(manual ? { description: description.value.trim() } : {}),
        }));
        state.writing = true;
        date.disabled = back.disabled = true;
        state.cards.forEach(update => update());
        status.textContent = 'Gerando e salvando o holerite…';
        try {
          const result = await save({ supplierId: supplier.id, date: day, selections }, { signal });
          if (signal.aborted) return;
          state.completed.add(completedKey());
          for (const { include } of choices) include.checked = false;
          status.textContent = `Holerite de ${supplier.label} gerado para ${dateLabel(day)}.`;
          await onSaved?.(result, selections);
        } catch (error) {
          if (!signal.aborted) {
            status.textContent = error?.message || 'Não foi possível gerar o holerite.';
            if (error?.code === 'PAYSLIP_PAYMENTS_CHANGED') {
              reload.hidden = false;
              footer.hidden = false;
              payments.replaceChildren();
              for (let i = choices.length - 1; i >= 0; i--) if (!choices[i].manual) choices.splice(i, 1);
              loaded = false;
            }
          }
        } finally {
          state.writing = false;
          date.disabled = back.disabled = false;
          if (!signal.aborted) state.cards.forEach(update => update());
        }
      });
      return details;
    }

    try {
      const suppliers = await loadSuppliers({ signal });
      if (signal.aborted) return;
      cards.append(...suppliers.map(supplierCard));
      notice.textContent = suppliers.length ? '' : 'Nenhum fornecedor com folha cadastrado.';
    } catch (error) {
      if (!signal.aborted) notice.textContent = error?.message || 'Não foi possível carregar os fornecedores com folha.';
    }
  }

  return { open, close, isOpen: () => Boolean(current), isWriting: () => Boolean(current?.writing) };
}

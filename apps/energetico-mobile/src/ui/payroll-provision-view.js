import { matchesSearchTerms } from '../../../../portal/core/search-text.js';
import { PAYROLL_RUBRICS } from '../chat/supplier-payroll.js';
import { payrollProvisionDraft, payrollProvisionPeriod } from '../chat/payroll-provision-draft.js';
import { withPayrollWriteLock } from '../chat/payroll-launch-reference.js';
import { applyScreenNavigation } from './screen-navigation.js';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
let sequence = 0;

export function createPayrollProvisionView({ data, documentRef: doc = document, root = doc.body,
  sessionKey, assertSession = () => {}, onHome = () => {}, storage = globalThis.localStorage }) {
  const journalKey = `energetico:payroll-provision:pending:${sessionKey}`;
  const el = (tag, classes = '', text = '') => {
    const node = doc.createElement(tag);
    node.className = classes;
    node.textContent = text;
    return node;
  };
  const page = el('section', 'payroll-breakdown-page payroll-provision-page');
  page.hidden = true;
  page.tabIndex = -1;
  page.setAttribute('role', 'dialog');
  page.setAttribute('aria-modal', 'true');
  const header = el('header', 'payroll-breakdown-header');
  const title = el('h1', '', 'CRIAR PROVISÃO FOLHA');
  title.id = `payroll-provision-title-${++sequence}`;
  page.setAttribute('aria-labelledby', title.id);
  const back = el('button', '', 'Voltar'), home = el('button', '', 'Início');
  back.type = home.type = 'button';
  applyScreenNavigation({ header, back, home, title });
  const body = el('div', 'payroll-breakdown-body');
  const content = el('div', 'payroll-breakdown-content');
  const error = el('p', 'payroll-breakdown-error');
  error.setAttribute('role', 'alert');
  body.append(content);
  const footer = el('footer', 'payroll-breakdown-footer');
  page.append(header, body, footer);
  root.append(page);

  let period = { date: '', competence: '' }, groups = [], draft = null, receipt = null;
  let loadedMonth = '';
  let conflict = null;
  let step = 'period', busy = false, pending = false, destroyed = false, previousFocus, loading;
  const button = (label, action) => {
    const node = el('button', 'payroll-breakdown-button', label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  };
  const field = (label, input) => {
    const wrapper = el('label', 'payroll-breakdown-field');
    wrapper.append(el('span', '', label), input);
    return wrapper;
  };
  function showError(cause) {
    error.textContent = cause?.message || 'Não foi possível concluir. Tente novamente.';
    error.hidden = false;
  }
  function renderPeriod() {
    const fields = el('div', 'payroll-provision-period payroll-breakdown-inputs');
    const date = el('input'), month = el('input');
    date.type = 'date';
    month.type = 'month';
    if (month.type === 'text') {
      month.placeholder = 'AAAA-MM';
      month.autocapitalize = 'off';
    }
    date.value = period.date;
    month.value = period.competence;
    date.addEventListener('input', () => { period.date = date.value; });
    month.addEventListener('input', () => { period.competence = month.value; });
    fields.append(field('Data de vencimento', date), field('Mês de referência', month));
    content.append(fields);
    footer.append(button('Continuar', async () => {
      try {
        const selected = payrollProvisionPeriod(period);
        await work('Buscando fornecedores…', async signal => {
          const suppliers = await data.loadPayrollProvisionSuppliers(selected.competence, { signal });
          signal.throwIfAborted();
          const previous = loadedMonth === selected.competence
            ? new Map(groups.map(group => [group.supplier.id, group.amounts])) : new Map();
          groups = suppliers.map(supplier => ({ supplier, amounts: supplier.issue ? {} : previous.get(supplier.id) || {} }));
          loadedMonth = selected.competence;
          period = selected;
          step = 'amounts';
        });
      } catch (cause) { showError(cause); }
    }));
  }
  function renderAmounts() {
    content.append(el('h2', '', 'Valores por fornecedor'));
    const search = el('input');
    search.type = 'search'; search.placeholder = 'Filtrar fornecedores';
    search.setAttribute('aria-label', 'Filtrar fornecedores');
    content.append(search);
    if (!groups.length) content.append(el('p', '', 'Nenhum fornecedor ativo e empreiteiro foi encontrado.'));
    const sections = groups.map(({ supplier, amounts }) => {
      const details = el('details', 'payroll-breakdown-date payroll-provision-supplier');
      const summary = el('summary');
      summary.append(el('strong', '', supplier.label));
      const status = el('small', '', supplier.issue || supplier.branch);
      summary.append(status);
      details.append(summary);
      if (supplier.issue) {
        details.append(el('p', 'payroll-breakdown-rubric', supplier.issue));
      } else {
        const inputs = el('div', 'payroll-breakdown-rubric payroll-provision-rubrics');
        for (const rubric of PAYROLL_RUBRICS) {
          const input = el('input');
          input.type = 'text'; input.inputMode = 'decimal'; input.placeholder = '0,00';
          input.value = amounts[rubric.id] || '';
          input.addEventListener('input', () => {
            amounts[rubric.id] = input.value;
            const count = Object.values(amounts).filter(value => value.trim()).length;
            status.textContent = count ? `${count} preenchida${count === 1 ? '' : 's'}` : supplier.branch;
          });
          inputs.append(field(rubric.label, input));
        }
        details.append(inputs);
      }
      content.append(details);
      return { details, supplier };
    });
    search.addEventListener('input', () => {
      for (const { details, supplier } of sections)
        details.hidden = !matchesSearchTerms(`${supplier.label} ${supplier.branch}`, search.value);
    });
    footer.append(button('Revisar provisões', () => {
      try {
        draft = { ...period, groups };
        payrollProvisionDraft(draft);
        step = 'review';
        render(true);
      } catch (cause) { showError(cause); }
    }));
  }
  function renderReview() {
    const checked = payrollProvisionDraft(draft);
    const [year, month] = checked.competence.split('-');
    content.append(el('h2', '', pending ? 'Retomar envio das provisões' : 'Revisar provisões'));
    content.append(el('p', '', `Vencimento em ${checked.date.split('-').reverse().join('/')} • Folha de ${month}/${year}`));
    const list = el('div', 'payroll-breakdown-review');
    for (const { supplier, lines, total } of checked.groups) {
      const card = el('article');
      card.append(el('h3', '', supplier.label), el('p', '', `IDFOLHA #${supplier.sheet.id} • ${money.format(total)}`));
      for (const line of lines) card.append(el('p', '', `${line.label} • ${money.format(line.unitValue)}`));
      list.append(card);
    }
    content.append(list, el('strong', '', `Total • ${money.format(checked.total)}`));
    if (conflict) {
      const supplier = checked.groups.find(group => group.supplier.id === conflict.conflictingSupplierId)?.supplier;
      if (supplier) content.append(button(`Retirar ${supplier.label} deste envio`, () => {
        void work('Atualizando o envio…', () => withPayrollWriteLock(journalKey, () => {
          const others = draft.groups.filter(group => group.supplier.id !== supplier.id);
          const next = { ...draft, groups: others };
          const hasValues = checked.groups.some(group => group.supplier.id !== supplier.id);
          if (pending) {
            if (storage.getItem(journalKey) !== JSON.stringify(draft)) throw new Error('O envio mudou em outra janela. Abra a opção novamente.');
            if (hasValues) storage.setItem(journalKey, JSON.stringify(next));
            else storage.removeItem(journalKey);
          }
          conflict = null;
          draft = next;
          groups = groups.map(group => group.supplier.id === supplier.id ? { ...group, amounts: {} } : group);
          if (!hasValues) { pending = false; step = groups.length ? 'amounts' : 'period'; }
        }));
      }));
    }
    footer.append(button(pending ? 'Retomar envio' : 'Criar provisões', () => {
      void work('Confirmando provisões…', async (_signal, status) => {
        const selected = new Set(checked.groups.map(({ supplier }) => supplier.id));
        const submission = { ...draft, groups: draft.groups.filter(({ supplier }) => selected.has(supplier.id)) };
        const raw = JSON.stringify(submission);
        await withPayrollWriteLock(journalKey, async () => {
          receipt = await data.postPayrollProvisions(submission, event => {
            if (!destroyed && event.completed > 0) status.textContent = `Confirmando provisões… ${event.completed}/${event.total}`;
          }, { onStart: () => {
            assertSession();
            const saved = storage.getItem(journalKey);
            if (saved && saved !== raw) throw new Error('Já há outro envio pendente. Volte e abra a opção novamente para retomá-lo.');
            storage.setItem(journalKey, raw);
            if (storage.getItem(journalKey) !== raw) throw new Error('Não foi possível salvar a retomada.');
            draft = submission;
            pending = true;
          } });
          assertSession();
          storage.removeItem(journalKey);
          pending = false;
          step = 'receipt';
        });
      });
    }));
  }
  function renderReceipt() {
    content.append(el('h2', '', 'Provisões criadas'));
    const list = el('div', 'payroll-breakdown-review');
    for (const { supplier, parentId, provisions } of receipt) {
      const card = el('article');
      card.append(el('h3', '', supplier.label), el('p', '', `Descritivo #${parentId}`));
      for (const line of provisions) card.append(el('p', '', `${line.label} • Provisão #${line.id}`));
      list.append(card);
    }
    content.append(list);
    footer.append(button('Concluir', close));
  }
  function render(scrollTop = false) {
    content.replaceChildren(error);
    error.hidden = true;
    footer.replaceChildren();
    back.disabled = busy;
    home.disabled = busy;
    if (busy) {
      const status = el('p', '', loading.message);
      status.setAttribute('role', 'status');
      content.append(status);
      loading.status = status;
    } else if (step === 'period') renderPeriod();
    else if (step === 'amounts') renderAmounts();
    else if (step === 'review') renderReview();
    else renderReceipt();
    if (scrollTop) body.scrollTop = 0;
  }
  async function work(message, action) {
    if (busy || destroyed) return;
    busy = true;
    loading = { message, abort: new AbortController() };
    render(true);
    let failure;
    try {
      assertSession();
      await action(loading.abort.signal, loading.status);
      assertSession();
    } catch (cause) {
      failure = cause;
      if (cause?.conflictingSupplierId) conflict = cause;
    }
    busy = false;
    loading = null;
    if (destroyed) return;
    render(true);
    if (failure) showError(failure);
  }
  function close() {
    if (busy) return;
    page.hidden = true;
    previousFocus?.focus?.();
  }
  back.addEventListener('click', () => {
    if (busy) return;
    if (step === 'review' && !pending) step = 'amounts';
    else if (step === 'amounts') step = 'period';
    else return close();
    render(true);
  });
  home.addEventListener('click', () => { if (!busy) { close(); void onHome(); } });
  page.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  return {
    open() {
      assertSession();
      if (!page.hidden) return;
      previousFocus = doc.activeElement;
      conflict = null;
      page.hidden = false;
      page.focus();
      let failure;
      try {
        const saved = storage.getItem(journalKey);
        if (saved) {
          draft = JSON.parse(saved);
          payrollProvisionDraft(draft);
          pending = true;
          step = 'review';
        } else if (step === 'receipt' || pending) {
          pending = false;
          draft = receipt = null;
          period = { date: '', competence: '' };
          step = 'period';
        }
      } catch (cause) { failure = cause; pending = false; step = 'period'; }
      render(true);
      if (failure) showError(failure);
    },
    destroy() { destroyed = true; loading?.abort.abort(); page.remove(); },
  };
}

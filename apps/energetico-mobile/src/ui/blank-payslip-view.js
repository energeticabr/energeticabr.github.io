import { payrollKey } from '../chat/supplier-payroll.js';

export function createBlankPayslipView({ document: doc, host, loadSuppliers, openPdf }) {
  let current;
  function element(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function close({ restoreFocus = true } = {}) {
    if (!current) return;
    const { controller, overlay, background, trigger } = current;
    current = null;
    controller.abort();
    overlay.remove();
    for (const node of background) node.removeAttribute('inert');
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function open(trigger) {
    if (current) return;
    const controller = new AbortController();
    const { signal } = controller;
    const overlay = element('div', 'gallery-record-overlay gallery-record-overlay--screen');
    const dialog = element('section', 'gallery-record-dialog gallery-record-screen hr-blank-payslip');
    dialog.tabIndex = -1;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Gerar holerites em branco');
    const header = element('header', 'gallery-editor-header');
    const back = element('button', 'gallery-editor-back', '‹');
    back.type = 'button';
    back.setAttribute('aria-label', 'Voltar ao relatório de holerites');
    header.append(back, element('h2', 'gallery-record-dialog-title', 'Gerar holerites em branco'));

    const search = element('input', 'hr-gallery-search');
    search.type = 'search';
    search.placeholder = 'Pesquisar fornecedor';
    search.setAttribute('aria-label', 'Pesquisar fornecedor');
    search.disabled = true;
    const notice = element('p', 'hr-gallery-status');
    notice.setAttribute('role', 'status');
    const retry = element('button', 'hr-gallery-button', 'Tentar novamente');
    retry.type = 'button';
    retry.hidden = true;
    const list = element('div', 'hr-blank-payslip-list');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Fornecedores empreiteiros ativos');
    const footer = element('footer', 'hr-blank-payslip-footer');
    const count = element('output');
    const generate = element('button', 'hr-gallery-button', 'Gerar PDF');
    generate.type = 'button';
    generate.dataset.action = 'generate-blank-payslips';
    footer.append(count, generate);
    dialog.append(header, search, notice, retry, list, footer);
    overlay.append(dialog);

    const background = [...host.children].filter(node => !node.hasAttribute('inert'));
    for (const node of background) node.setAttribute('inert', '');
    current = { controller, overlay, background, trigger };
    host.append(overlay);
    dialog.focus();

    let choices = [];
    let generating = false;
    const selected = () => choices.filter(({ checkbox }) => checkbox.checked).map(({ supplier }) => supplier);

    function syncSelection() {
      const size = selected().length;
      count.textContent = size === 1 ? '1 fornecedor selecionado' : String(size) + ' fornecedores selecionados';
      generate.disabled = generating || size === 0;
    }
    function filterSuppliers() {
      const query = payrollKey(search.value);
      let visible = 0;
      for (const entry of choices) {
        entry.label.hidden = !entry.searchKey.includes(query);
        if (!entry.label.hidden) visible++;
      }
      notice.textContent = visible ? '' : choices.length ? 'Nenhum fornecedor corresponde à pesquisa.' : 'Nenhum fornecedor empreiteiro ativo encontrado.';
    }
    async function load() {
      retry.hidden = true;
      notice.textContent = 'Carregando fornecedores…';
      try {
        const suppliers = await loadSuppliers({ signal });
        if (signal.aborted) return;
        choices = suppliers.map(supplier => {
          const label = element('label', 'hr-blank-payslip-supplier');
          const checkbox = element('input');
          checkbox.type = 'checkbox';
          checkbox.addEventListener('change', syncSelection);
          const description = element('span', '', supplier.label);
          description.append(element('small', '', [supplier.branch, 'ID ' + supplier.id].filter(Boolean).join(' · ')));
          label.append(checkbox, description);
          list.append(label);
          return { supplier, label, checkbox, searchKey: payrollKey(description.textContent) };
        });
        search.disabled = !choices.length;
        filterSuppliers();
      } catch {
        if (signal.aborted) return;
        notice.textContent = 'Não foi possível carregar os fornecedores.';
        retry.hidden = false;
      }
    }

    back.addEventListener('click', () => close());
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key !== 'Tab') return;
      const controls = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
        .filter(node => !node.closest('[hidden]'));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && [first, dialog].includes(doc.activeElement)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    search.addEventListener('input', filterSuppliers);
    retry.addEventListener('click', load);
    generate.addEventListener('click', async () => {
      const suppliers = selected();
      if (generating || !suppliers.length) return;
      generating = true;
      syncSelection();
      try {
        await openPdf(suppliers, { signal, resolveReturnFocus: () => !dialog.isConnected ? trigger : generate.disabled ? dialog : generate });
      } catch {
        if (!signal.aborted) notice.textContent = 'Não foi possível abrir o PDF. Tente novamente.';
      } finally {
        generating = false;
        if (!signal.aborted) syncSelection();
      }
    });
    syncSelection();
    void load();
  }

  return { open, close, isOpen: () => Boolean(current) };
}

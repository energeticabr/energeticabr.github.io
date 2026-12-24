import { parseBenefitAmount } from './hr-benefit-amount.js';
import { provisionDescriptionIcon } from './provision-description-card.js';
import { createHrBenefitGalleryHeader } from './hr-benefit-gallery-header.js';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const reais = cents => Number.isSafeInteger(cents) ? money.format(cents / 100) : 'Não informado';
const paymentLabel = method => ({ BOLETO: 'Boleto', PIX: 'Pix' })[method] || 'Não informada';
const normalize = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(String(value ?? ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

function cardLabel(card) {
  return card.cardLast4 ? `Cartão final ${card.cardLast4}` : '';
}

export function openTrancidRechargeView({ document: doc, request, readProvisionStates, gallery = false,
  previewDocument, closePreview, onClose, onHome }) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const opener = doc.activeElement;
  const app = doc.getElementById('app');
  let restoreApp = false;
  let isGallery = gallery;
  let galleryHeader;
  let busy = false;
  let confirming = false;
  let viewingBoleto = false;
  let provisionSuccessTimeout;
  let cards = [];
  const selected = new Set();
  const individualAmounts = new Map();
  let useInitialCardAmounts = true;
  // The provider shares one authenticated session with the balance collector.
  let detailQueue = Promise.resolve();

  function make(tag, text, className) {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, action, primary = false) {
    const node = make('button', text, primary ? 'swile-primary' : '');
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function field(text, input) {
    const label = make('label');
    label.append(make('span', text), input);
    return label;
  }

  const header = make('header', '', 'swile-header');
  const headline = make('div', '', 'swile-headline');
  const headerActions = make('div', '', 'swile-header-actions');
  const body = make('div', '', 'swile-body');
  const note = make('p', '', 'swile-note');
  note.setAttribute('role', 'status');
  note.hidden = true;
  const content = make('div');
  const refresh = button('', () => loadCards(true));
  refresh.className = 'swile-refresh';
  refresh.title = 'Atualizar cartões';
  refresh.setAttribute('aria-label', refresh.title);
  refresh.append(provisionDescriptionIcon(doc, 'refresh'));
  const closeButton = button('Fechar', close);
  headerActions.append(refresh, closeButton);
  header.append(headline, headerActions);
  body.append(note, content);
  let screen;

  function onGalleryKey(event) {
    if (event.key === 'Escape' && !event.defaultPrevented && !viewingBoleto && !screen.querySelector('dialog[open]')) {
      event.preventDefault();
      close();
    }
  }

  function removeScreen() {
    galleryHeader?.dispose();
    galleryHeader = null;
    if (screen?.open && typeof screen.close === 'function') screen.close();
    screen?.remove();
  }

  function close() {
    if (!confirming) dispose();
  }

  function dispose() {
    if (signal.aborted) return;
    clearTimeout(provisionSuccessTimeout);
    lifetime.abort();
    doc.removeEventListener('keydown', onGalleryKey);
    if (viewingBoleto) closePreview?.();
    removeScreen();
    if (restoreApp) app.removeAttribute('inert');
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    onClose?.();
  }

  function mount() {
    removeScreen();
    screen = isGallery
      ? make('main', '', 'swile-gallery-page trancid-gallery-page')
      : make('dialog', '', 'swile-dialog trancid-recharge-dialog');
    const title = make(isGallery ? 'h1' : 'h2', isGallery ? 'Galeria Trancid' : 'Trancid');
    title.id = 'trancid-recharge-heading';
    title.tabIndex = -1;
    screen.setAttribute('aria-labelledby', title.id);
    refresh.hidden = isGallery;
    if (isGallery) {
      galleryHeader = createHrBenefitGalleryHeader({
        root: screen, title, onBack: close,
        onHome: onHome && (() => { if (!confirming) { dispose(); onHome(); } }),
        onRefresh: () => loadGallery(1, false, true),
      });
    } else {
      headline.replaceChildren(title, make('span', 'Vale-transporte'));
    }
    screen.append(galleryHeader?.header || header, body);
    doc.body.append(screen);
    if (isGallery) {
      restoreApp = Boolean(app && !app.hasAttribute('inert'));
      if (restoreApp) app.setAttribute('inert', '');
      doc.addEventListener('keydown', onGalleryKey);
      title.focus({ preventScroll: true });
    } else {
      screen.setAttribute('aria-modal', 'true');
      screen.addEventListener('cancel', event => { event.preventDefault(); close(); });
      if (typeof screen.showModal === 'function') screen.showModal();
      else screen.setAttribute('open', '');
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
    const controls = [...content.querySelectorAll('button, input, select')].filter(control => !control.disabled);
    if (!refresh.hidden) controls.push(refresh);
    controls.forEach(control => { control.disabled = true; });
    message();
    try {
      await work();
    } catch (error) {
      if (!signal.aborted) message(error.message || 'Não foi possível consultar a Trancid.', true);
    } finally {
      busy = false;
      screen.removeAttribute('aria-busy');
      controls.forEach(control => { control.disabled = false; });
    }
  }

  const search = make('input', '', 'swile-search');
  search.type = 'search';
  search.placeholder = 'Buscar por nome ou final do cartão';
  search.setAttribute('aria-label', 'Buscar cartões');
  search.addEventListener('input', showCards);
  const rows = make('div', '', 'swile-rows');
  const selection = make('input');
  selection.type = 'checkbox';
  selection.addEventListener('change', () => {
    selected.clear();
    if (selection.checked) for (const card of cards) selected.add(card.id);
    showCards();
  });
  const selectAll = field('Selecionar todos os cartões', selection);
  selectAll.className = 'trancid-select-all';
  const amount = make('input');
  amount.type = 'text';
  amount.inputMode = 'decimal';
  amount.autocomplete = 'off';
  amount.placeholder = '0,00';
  amount.value = '55,00';
  amount.setAttribute('aria-label', 'Valor da recarga por cartão');
  amount.addEventListener('input', () => {
    useInitialCardAmounts = false;
    individualAmounts.clear();
    showCards();
  });
  const fields = make('div', '', 'swile-dates');
  const payment = make('div', '', 'trancid-payment');
  payment.append(make('span', 'Forma de pagamento'), make('strong', 'Boleto'));
  fields.append(field('Valor da recarga por cartão', amount), payment);
  const footer = make('div', '', 'swile-actions swile-footer');
  const total = make('strong');
  total.setAttribute('aria-live', 'polite');
  footer.append(total, button('Conferir pedido', prepare, true));

  function cardAmount(card) {
    const defaultAmount = useInitialCardAmounts && normalize(card.name).trim() === 'mauricio honorato de souza'
      ? '0,00' : amount.value;
    return individualAmounts.get(card.id) ?? defaultAmount;
  }

  function selectedItems() {
    return cards.filter(card => selected.has(card.id)).map(card => ({
      id: card.id,
      amountCents: parseBenefitAmount(cardAmount(card)),
    }));
  }

  function updateTotal() {
    selection.checked = cards.length > 0 && selected.size === cards.length;
    selection.indeterminate = selected.size > 0 && !selection.checked;
    const credits = selectedItems().reduce((sum, item) => sum + (item.amountCents ?? 0), 0);
    total.textContent = `${selected.size} ${selected.size === 1 ? 'cartão' : 'cartões'} · ${reais(credits)}`;
  }

  function showCards() {
    rows.replaceChildren();
    const query = normalize(search.value.trim());
    const visible = cards.filter(card => normalize(`${card.name} ${card.cardLast4 ?? ''}`).includes(query));
    if (!visible.length) rows.append(make('p', query ? 'Nenhum cartão encontrado.' : 'Nenhum cartão disponível para recarga.'));
    for (const card of visible) {
      const row = make('div', '', 'swile-person trancid-card');
      const label = make('label', '', 'trancid-card-selection');
      const cardDescription = make('span');
      cardDescription.append(make('strong', card.name), make('small', cardLabel(card)));
      const checkbox = make('input');
      checkbox.type = 'checkbox';
      checkbox.checked = selected.has(card.id);
      checkbox.setAttribute('aria-label', `Selecionar ${card.name}${card.cardLast4 ? `, cartão final ${card.cardLast4}` : ''}`);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selected.add(card.id);
        else selected.delete(card.id);
        updateTotal();
      });
      label.append(cardDescription, checkbox);
      const individual = make('input', '', 'trancid-card-amount');
      individual.type = 'text';
      individual.inputMode = 'decimal';
      individual.autocomplete = 'off';
      individual.placeholder = '0,00';
      individual.setAttribute('aria-label', `Valor para ${card.name}${card.cardLast4 ? `, cartão final ${card.cardLast4}` : ''}`);
      individual.value = cardAmount(card);
      individual.addEventListener('input', () => {
        individualAmounts.set(card.id, individual.value);
        updateTotal();
      });
      row.append(label, individual);
      rows.append(row);
    }
    updateTotal();
  }

  function showForm() {
    message();
    refresh.hidden = false;
    content.replaceChildren(search, ...(cards.length ? [selectAll] : []), rows, ...(cards.length ? [fields, footer] : []));
    showCards();
  }

  function loadCards(refresh = false) {
    return run(async () => {
      message('Consultando cartões na Trancid…');
      const controller = new AbortController();
      let cancel;
      let timer;
      try {
        // Bound even transports that do not promptly settle after cancellation.
        const timeout = new Promise((_, reject) => {
          cancel = () => {
            controller.abort();
            reject(new DOMException('Consulta cancelada.', 'AbortError'));
          };
          signal.addEventListener('abort', cancel, { once: true });
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error('A Trancid demorou para responder. Toque em atualizar cartões para tentar novamente.'));
          }, 30_000);
        });
        const result = await Promise.race([
          request('directory', { withStatus: true, ...(refresh ? { refresh: true } : {}) }, { signal: controller.signal }),
          timeout,
        ]);
        if (signal.aborted) return;
        const directory = Array.isArray(result) ? result : result?.cards;
        if (!Array.isArray(directory)) throw new Error('A Trancid retornou uma lista de cartões inválida.');
        cards = directory;
        const available = new Set(cards.map(card => card.id));
        for (const id of selected) if (!available.has(id)) selected.delete(id);
        for (const id of individualAmounts.keys()) if (!available.has(id)) individualAmounts.delete(id);
        showForm();
        if (result.cached) {
          const checked = new Date(result.checkedAt);
          const date = Number.isFinite(checked.getTime()) ? checked.toLocaleString('pt-BR', {
            dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
          }) : '';
          message((result.stale ? 'Atualização indisponível. ' : '') +
            'Exibindo o cadastro da última consulta' + (date ? ' de ' + date : '') + '.');
        }
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
      }
    });
  }

  function prepare() {
    return run(async () => {
      if (!selected.size) throw new Error('Selecione os cartões que receberão a recarga.');
      const items = selectedItems();
      const invalid = items.find(item => item.amountCents === null);
      if (invalid) {
        const card = cards.find(card => card.id === invalid.id);
        throw new Error(`Informe um valor maior que zero, com até duas casas decimais, para ${card.name}.`);
      }
      const credits = items.reduce((sum, item) => sum + item.amountCents, 0);
      const preview = await request('preview', { items, paymentMethod: 'BOLETO' }, { signal });
      if (signal.aborted) return;
      const matchingItems = Array.isArray(preview?.items) && preview.items.length === items.length
        && items.every(({ id, amountCents }) => preview.items.some(item => item.id === id && item.amountCents === amountCents));
      if (!preview?.id || !matchingItems || preview.creditCents !== credits || preview.paymentMethod !== 'BOLETO') {
        throw new Error('A Trancid retornou uma prévia de recarga inválida.');
      }
      showPreview(preview);
    });
  }

  function showPreview(preview) {
    refresh.hidden = true;
    const details = make('section', '', 'swile-summary');
    const heading = make('h3', 'Conferir pedido');
    heading.tabIndex = -1;
    details.append(heading, make('p', `Pagamento por ${paymentLabel(preview.paymentMethod)}`));
    const list = make('ul', '', 'swile-preview-list');
    for (const card of preview.items) {
      const row = make('li');
      row.append(make('span', [card.name, cardLabel(card)].filter(Boolean).join(' · ')), make('strong', reais(card.amountCents)));
      list.append(row);
    }
    details.append(list, make('p', `Total em créditos · ${reais(preview.creditCents)}`),
      make('p', `Taxa estimada · ${reais(preview.feeCents)}`), make('strong', `Total estimado · ${reais(preview.totalCents)}`));
    const actions = make('div', '', 'swile-actions');
    actions.append(button('Editar valores', showForm), button('Enviar pedido à Trancid', () => confirm(preview), true));
    content.replaceChildren(details, actions);
    heading.focus({ preventScroll: true });
  }

  function confirm(preview) {
    return run(async () => {
      confirming = true;
      closeButton.disabled = true;
      message('Enviando pedido à Trancid…');
      let receipt;
      try {
        receipt = await request('confirm', { id: preview.id });
      } catch (error) {
        if (error.code !== 'TRANCID_CONFIRMATION_UNCERTAIN') throw error;
      } finally {
        confirming = false;
        closeButton.disabled = false;
      }
      if (signal.aborted) return;
      message();
      showReceipt(receipt);
    });
  }

  function showReceipt(order, offerProvision = true) {
    const details = make('section', '', 'swile-summary');
    const submitted = order?.status === 'SUBMITTED' && order.orderCode;
    const heading = make('h3', submitted ? 'Pedido enviado' : 'Envio sem confirmação');
    heading.tabIndex = -1;
    details.append(heading);
    if (submitted) {
      details.append(make('p', `Pedido ${order.orderCode} · ${paymentLabel(order.paymentMethod)}`),
        make('p', `Créditos · ${reais(order.creditCents)}`));
      if (Number.isSafeInteger(order.totalCents)) details.append(make('p', `Total · ${reais(order.totalCents)}`));
    } else {
      details.append(make('p', order?.orderCode
        ? `Confira o pedido ${order.orderCode} na Galeria Trancid antes de iniciar outra recarga.`
        : 'Confira a Galeria Trancid antes de iniciar outra recarga.'));
    }
    const actions = make('div', '', 'swile-actions');
    const galleryButton = button('Consultar Galeria Trancid', () => {
      isGallery = true;
      mount();
      content.replaceChildren();
      void loadGallery();
    }, !offerProvision || !submitted);
    if (submitted && order.id && offerProvision) {
      details.append(make('p', 'Deseja cadastrar um descritivo provisão para este pedido?'));
      actions.append(
        button('Sim, cadastrar', () => beginProvision(order, () => showReceipt(order)), true),
        button('Agora não', () => showReceipt(order, false)),
      );
    }
    actions.append(galleryButton);
    content.replaceChildren(details, actions);
    heading.focus({ preventScroll: true });
  }

  function beginProvision(order, goBack) {
    return run(async () => {
      if (isGallery && readProvisionStates) {
        const states = await readProvisionStates([order], { signal });
        if (signal.aborted) return;
        if (!['available', 'resume'].includes(states[order.orderCode])) {
          setTimeout(goBack, 0);
          return;
        }
      }
      message('Conferindo o vencimento do boleto e os fornecedores…');
      await detailQueue;
      if (signal.aborted) return;
      const prepared = await request('provision_preview', { id: order.id }, { signal });
      if (signal.aborted) return;
      if (prepared?.orderCode !== order.orderCode || !/^\d{4}-\d{2}-\d{2}$/.test(prepared.dueDate) ||
          !Number.isSafeInteger(prepared.totalCents) || prepared.totalCents <= 0) {
        throw new Error('A Trancid não confirmou a conferência desta provisão.');
      }
      message();
      if (prepared.parentId && isGallery) setTimeout(goBack, 0);
      else if (prepared.parentId) showProvisionComplete(order, prepared, goBack);
      else showProvision(order, prepared, goBack);
    });
  }

  function confirmGalleryProvision(order, goBack) {
    if (busy || screen.querySelector('dialog[open]')) return;
    const resume = order.provisionState === 'resume';
    const dialog = make('dialog', '', 'swile-dialog trancid-provision-confirmation');
    const heading = make('h3', resume ? 'Retomar provisão?' : 'Criar descritivo provisão?');
    heading.id = 'trancid-provision-question';
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.setAttribute('aria-modal', 'true');
    const body = make('div', '', 'swile-body');
    const actions = make('div', '', 'swile-actions');
    const opener = doc.activeElement;
    function dismiss() {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      dialog.remove();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    }
    const cancel = button('Agora não', dismiss);
    actions.append(cancel, button(resume ? 'Sim, retomar' : 'Sim, criar', () => {
      dismiss();
      void beginProvision(order, goBack);
    }, true));
    body.append(heading, make('p', resume ? `Deseja retomar o cadastro do pedido ${order.orderCode}?`
      : `Deseja criar um descritivo provisão para o pedido ${order.orderCode}?`), actions);
    dialog.append(body);
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    screen.append(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    cancel.focus({ preventScroll: true });
  }

  function showProvision(order, prepared, goBack) {
    const section = make('section', '', 'swile-summary trancid-provision');
    const heading = make('h3', 'Descritivo provisão');
    heading.tabIndex = -1;
    section.append(heading, make('p', `Pedido ${order.orderCode} · Boleto · ${reais(prepared.totalCents)}`));
    const due = make('input');
    due.type = 'date';
    due.required = true;
    due.value = prepared.dueDate;
    due.disabled = prepared.locked;
    const dateFields = make('div', '', 'swile-dates');
    dateFields.append(field('Data de vencimento', due));
    section.append(dateFields);
    const selections = new Map();
    const stageInputs = new Map();
    let month, rubric;
    function selectField(label, options, initial = '') {
      const select = make('select');
      select.required = true;
      select.append(make('option', 'Selecione'));
      select.firstChild.value = '';
      for (const [value, caption] of options) {
        const option = make('option', caption);
        option.value = value;
        select.append(option);
      }
      select.value = initial;
      return [field(label, select), select];
    }
    if (prepared.locked) {
      section.append(make('p', `Cadastro iniciado com ${prepared.lineCount} ${prepared.lineCount === 1 ? 'linha' : 'linhas'} de provisão pgto.`));
    } else {
      section.append(make('p', 'Será cadastrada uma linha de provisão pgto por fornecedor.'));
      const list = make('ul', '', 'swile-preview-list trancid-provision-cards');
      for (const card of prepared.cards) {
        const row = make('li');
        row.append(make('span', card.name), make('strong', reais(card.amountCents)));
        if (!card.supplierId) {
          const select = make('select');
          select.required = true;
          select.append(make('option', 'Selecione um fornecedor'));
          select.firstChild.value = '';
          const suggestions = new Set(card.suggestedIds);
          const options = [...prepared.suppliers].sort((left, right) =>
            Number(suggestions.has(right.id)) - Number(suggestions.has(left.id)));
          for (const supplier of options) {
            const label = `${supplier.name} · ${supplier.product} · ${supplier.branch}`;
            const option = make('option', label);
            option.value = String(supplier.id);
            select.append(option);
          }
          selections.set(card.id, select);
          row.append(field(`Fornecedor de ${card.name} · ${cardLabel(card)}`, select));
        }
        list.append(row);
      }
      section.append(list);
      const assignmentFields = make('div', '', 'swile-provision-fields');
      const stageFields = make('div', '', 'swile-provision-fields');
      const suppliersById = new Map(prepared.suppliers.map(supplier => [supplier.id, supplier]));
      function renderStages() {
        const branches = new Set(prepared.cards.map(card =>
          suppliersById.get(card.supplierId || Number(selections.get(card.id)?.value))?.branch).filter(Boolean));
        const previous = new Map([...stageInputs].map(([branch, input]) => [branch, input.value]));
        stageInputs.clear();
        stageFields.replaceChildren();
        for (const branch of branches) {
          const options = (prepared.stages[branch] || []).map(stage => [stage, stage]);
          const [label, input] = selectField(`Etapa do lançamento · ${branch}`, options, previous.get(branch));
          stageInputs.set(branch, input);
          stageFields.append(label);
        }
      }
      for (const select of selections.values()) select.addEventListener('change', renderStages);
      renderStages();
      const [monthField, monthInput] = selectField('ID da folha para vincular na baixa',
        prepared.payrollMonths.map(({ value, label }) => [value, `${label} · ${value.split('-').reverse().join('/')}`]));
      const [rubricField, rubricInput] = selectField('Rubrica', prepared.rubrics.map(value => [value, value]), prepared.defaultRubric);
      month = monthInput;
      rubric = rubricInput;
      assignmentFields.append(stageFields, monthField, rubricField);
      section.append(assignmentFields);
    }
    const actions = make('div', '', 'swile-actions');
    actions.append(button(isGallery ? 'Voltar à galeria' : 'Voltar ao pedido', goBack), button(
      prepared.locked ? 'Retomar cadastro' : 'Confirmar descritivo provisão',
      () => {
        if (!due.value || !due.checkValidity()) {
          message('Informe uma data de vencimento válida.', true);
          due.focus();
          return;
        }
        for (const select of selections.values()) {
          if (!select.value) {
            message('Selecione o fornecedor de cada cartão sem vínculo confirmado.', true);
            select.focus();
            return;
          }
        }
        for (const select of [...stageInputs.values(), month, rubric].filter(Boolean)) {
          if (!select.value) {
            message('Informe a etapa, a folha e a rubrica para vincular na baixa.', true);
            select.focus();
            return;
          }
        }
        const assignment = prepared.locked ? undefined : {
          stages: Object.fromEntries([...stageInputs].map(([branch, input]) => [branch, input.value])),
          month: month.value, rubric: rubric.value,
        };
        const suppliers = Object.fromEntries([...selections].map(([id, select]) => [id, Number(select.value)]));
        void run(async () => {
          message('Cadastrando o descritivo e as linhas de provisão pgto…');
          confirming = true;
          closeButton.disabled = true;
          try {
            const saved = await request('provision', { id: order.id, dueDate: due.value, suppliers,
              ...(assignment ? { assignment } : {}) });
            if (!Number.isSafeInteger(saved?.parentId) || saved.parentId <= 0) {
              throw new Error('Não foi possível confirmar a provisão. Abra a conferência novamente para retomar.');
            }
            if (!signal.aborted) {
              message();
              showProvisionComplete(order, saved, goBack);
            }
          } finally {
            confirming = false;
            closeButton.disabled = false;
          }
        });
      }, true));
    content.replaceChildren(section, actions);
    heading.focus({ preventScroll: true });
  }

  function showProvisionComplete(order, saved, goBack) {
    const section = make('section', '', 'swile-summary');
    const heading = make('h3', `Descritivo provisão ${saved.parentId} cadastrado com sucesso`);
    heading.tabIndex = -1;
    section.append(heading, make('p', `Pedido ${order.orderCode} · Vencimento ${formatDate(saved.dueDate)}`),
      make('p', `${saved.lineCount} ${saved.lineCount === 1 ? 'linha' : 'linhas'} de provisão pgto.`));
    section.setAttribute('role', 'status');
    if (isGallery) {
      const dialog = make('dialog', '', 'swile-dialog trancid-provision-confirmation');
      heading.id = 'trancid-provision-confirmation-heading';
      dialog.setAttribute('aria-labelledby', heading.id);
      dialog.setAttribute('aria-modal', 'true');
      const confirmationBody = make('div', '', 'swile-body');
      confirmationBody.append(section);
      dialog.append(confirmationBody);
      content.replaceChildren(dialog);
      dialog.addEventListener('cancel', event => event.preventDefault());
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      provisionSuccessTimeout = setTimeout(() => {
        dialog.remove();
        goBack();
      }, 1500);
    } else {
      closeButton.hidden = true;
      content.replaceChildren(section);
      provisionSuccessTimeout = setTimeout(dispose, 1500);
    }
    heading.focus({ preventScroll: true });
  }

  function loadGallery(page = 1, focusPage = false, refresh = false) {
    return run(async () => {
      message('Consultando pedidos na Trancid…');
      try {
        await detailQueue;
        if (signal.aborted) return;
        const result = await request('history', refresh ? { page, refresh } : { page }, { signal });
        if (signal.aborted) return;
        if (!Array.isArray(result?.orders) || !Number.isSafeInteger(result.page) || result.page < 1) {
          throw new Error('A Trancid retornou uma página de pedidos inválida.');
        }
        const candidates = result.orders.filter(order => order.provisionRequestId);
        if (candidates.length && readProvisionStates) {
          try {
            const states = await readProvisionStates(candidates, { signal });
            if (signal.aborted) return;
            result.orders = result.orders.map(order => ({ ...order, provisionState: states[order.orderCode] }));
          } catch (error) {
            if (signal.aborted) return;
            result.orders = result.orders.map(order => ({ ...order, provisionState: 'unknown' }));
            message('Não foi possível conferir os descritivos provisão. Atualize a galeria para tentar novamente.', true);
            showGallery(result, focusPage);
            return;
          }
        }
        message(result.stale ? 'Atualização indisponível. Exibindo a última consulta à Trancid.' : undefined);
        showGallery(result, focusPage);
      } catch (error) {
        if (!signal.aborted && !content.childElementCount) showGallery({ page });
        throw error;
      }
    });
  }

  function galleryOrder(order, index, page) {
    const item = make('article', '', 'trancid-order');
    const heading = make('div', '', 'trancid-order-heading');
    const summary = make('button', '', 'trancid-order-summary');
    summary.type = 'button';
    summary.setAttribute('aria-expanded', 'false');
    const status = order.paymentStatus || order.status;
    const paymentTone = normalize(status).trim();
    const statusBadge = make('span', status, 'trancid-order-status');
    statusBadge.dataset.tone = ({ pago: 'paid', 'pendente pgto': 'pending' })[paymentTone] || 'neutral';
    const badges = make('span', '', 'trancid-order-badges');
    badges.append(statusBadge, make('span', paymentLabel(order.paymentMethod), 'trancid-order-method'));
    const arrow = make('span', '', 'trancid-order-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    const hasTotal = Number.isSafeInteger(order.totalCents) && order.totalCents >= order.creditCents;
    summary.append(make('strong', 'Pedido ' + order.orderCode),
      make('strong', reais(hasTotal ? order.totalCents : order.creditCents), 'trancid-order-value'),
      badges, make('span', order.requestDate ? 'Pedido em ' + formatDate(order.requestDate) : '', 'trancid-order-date'));
    if (hasTotal) {
      summary.append(make('span', `Créditos ${reais(order.creditCents)} · Taxa ${reais(order.totalCents - order.creditCents)}`, 'trancid-order-total'));
    } else if (order.paymentMethod === 'BOLETO' && ['pago', 'pendente pgto'].includes(paymentTone)) {
      summary.append(make('span', 'Créditos · Total do boleto a confirmar', 'trancid-order-total'));
    }
    summary.append(arrow);

    const details = make('div', '', 'trancid-order-details');
    details.id = 'trancid-order-detail-' + index;
    details.hidden = true;
    summary.setAttribute('aria-controls', details.id);
    let loading = false;
    let loaded = false;
    function load() {
      if (loading || loaded) return;
      loading = true;
      const loadingNote = make('p', 'Consultando cartões do pedido…');
      loadingNote.setAttribute('role', 'status');
      details.replaceChildren(loadingNote);
      detailQueue = detailQueue.then(async () => {
        try {
          if (signal.aborted || !details.isConnected || details.hidden) {
            details.replaceChildren();
            return;
          }
          const result = await request('details', { orderCode: order.orderCode }, { signal });
          if (signal.aborted || !details.isConnected) return;
          if (result?.orderCode !== order.orderCode || !Array.isArray(result.items) ||
              result.items.some(card => typeof card?.name !== 'string' || !card.name.trim() ||
                !/^\d{4}$/.test(card.cardLast4) || !Number.isSafeInteger(card.amountCents) || card.amountCents <= 0)) {
            throw new Error('A Trancid não confirmou os cartões deste pedido.');
          }
          if (result.items.reduce((total, card) => total + card.amountCents, 0) !== order.creditCents) {
            const note = make('p', 'O valor do pedido mudou na Trancid. Atualize a galeria para conferir os cartões.');
            note.setAttribute('role', 'status');
            details.replaceChildren(note);
            loaded = true;
            return;
          }
          const list = make('ul', '', 'trancid-order-cards');
          for (const card of result.items) {
            const row = make('li');
            const cardholder = make('span');
            cardholder.append(make('strong', card.name), make('span', cardLabel(card), 'trancid-order-card-number'));
            row.append(cardholder, make('strong', reais(card.amountCents), 'trancid-order-value'));
            list.append(row);
          }
          details.replaceChildren(result.items.length
            ? list : make('p', 'Nenhum cartão com valor de recarga neste pedido.'));
          loaded = true;
        } catch (error) {
          if (signal.aborted || !details.isConnected) return;
          const note = make('p', error.message || 'Não foi possível consultar os cartões deste pedido.', 'swile-error');
          note.setAttribute('role', 'status');
          details.replaceChildren(note, button('Tentar novamente', () => {
            if (busy) return;
            summary.focus({ preventScroll: true });
            load();
          }));
        } finally {
          loading = false;
        }
      });
    }
    summary.addEventListener('click', () => {
      details.hidden = !details.hidden;
      summary.setAttribute('aria-expanded', String(!details.hidden));
      if (!details.hidden) load();
    });
    if (order.paymentMethod === 'BOLETO' && ['pago', 'pendente pgto', 'enviado', 'finalizado'].includes(paymentTone)) {
      const open = button('', () => showBoleto(order.orderCode, open));
      open.className = 'trancid-order-boleto';
      open.title = 'Abrir boleto do pedido ' + order.orderCode;
      open.setAttribute('aria-label', open.title);
      open.setAttribute('aria-haspopup', 'dialog');
      open.append(provisionDescriptionIcon(doc, 'document'), make('span', 'PDF'));
      heading.append(open);
    }
    heading.append(summary);
    item.append(heading, details);
    if (order.provisionRequestId && ['available', 'resume'].includes(order.provisionState)) {
      const action = button(order.provisionState === 'resume' ? 'Retomar provisão' : 'Descritivo provisão', () => confirmGalleryProvision(
        { id: order.provisionRequestId, orderCode: order.orderCode, provisionState: order.provisionState }, () => loadGallery(page),
      ));
      action.className = 'trancid-order-provision';
      action.setAttribute('aria-haspopup', 'dialog');
      action.setAttribute('aria-label', `Descritivo provisão do pedido ${order.orderCode}`);
      item.append(action);
    }
    return item;
  }

  function showBoleto(orderCode, control) {
    if (viewingBoleto) return;
    return run(async () => {
      if (!previewDocument) throw new Error('O visualizador de PDF está indisponível.');
      message('Carregando boleto do pedido ' + orderCode + '…');
      await detailQueue;
      if (signal.aborted) return;
      const result = await request('boleto', { orderCode }, { signal });
      if (signal.aborted) return;
      const invalidPdf = 'A Trancid não disponibilizou um PDF válido para este pedido.';
      if (result?.orderCode !== orderCode || typeof result.base64 !== 'string') throw new Error(invalidPdf);
      let contents;
      try {
        contents = atob(result.base64);
      } catch {
        throw new Error(invalidPdf);
      }
      if (!contents.startsWith('%PDF-')) throw new Error(invalidPdf);
      const blob = new Blob([Uint8Array.from(contents, character => character.charCodeAt(0))], { type: 'application/pdf' });
      message();
      control.disabled = false;
      viewingBoleto = true;
      try {
        await previewDocument(blob, 'Boleto-Trancid-' + orderCode + '.pdf', () => control, () => { viewingBoleto = false; });
      } catch (error) {
        viewingBoleto = false;
        throw error;
      }
    });
  }

  function showGallery({ orders, page, hasMore, checkedAt }, focusPage = false) {
    const list = make('div', '', 'swile-order-list');
    (orders ?? []).forEach((order, index) => list.append(galleryOrder(order, index, page)));
    if (orders?.length === 0) list.append(make('p', 'Nenhum pedido encontrado.'));
    const navigation = make('nav', '', 'swile-actions');
    navigation.setAttribute('aria-label', 'Páginas de pedidos');
    const pageLabel = make('span', `Página ${page}`);
    pageLabel.setAttribute('role', 'status');
    if (page > 1) navigation.append(button('Página anterior', () => loadGallery(page - 1, true)));
    if (page > 1 || hasMore) navigation.append(pageLabel);
    if (hasMore) navigation.append(button('Próxima página', () => loadGallery(page + 1, true)));
    const checked = new Date(checkedAt);
    const timestamp = Number.isFinite(checked.getTime()) ? [make('p',
      `Situação informada pela Trancid em ${new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
      }).format(checked)}`)] : [];
    content.replaceChildren(...timestamp, list, navigation);
    body.scrollTop = 0;
    if (focusPage) {
      pageLabel.tabIndex = -1;
      (pageLabel.isConnected ? pageLabel : galleryHeader.header.querySelector('h1')).focus({ preventScroll: true });
    }
  }

  mount();
  if (isGallery) void loadGallery();
  else void loadCards();
  return { close: dispose };
}

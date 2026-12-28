import { WEEKLY_PAYSLIP_OBSERVATION_MAX_LENGTH, WEEKLY_PAYSLIP_RUBRICS, weeklyPayslipLines, weeklyPayslipTotal } from '../chat/weekly-payslip-lines.js';
import { formatPayslipCpf, normalizePayslipCpf, payslipCpfValidationMessage } from '../chat/weekly-payslip-signature.js';
import { PAYSLIP_ACCOUNTING_MONTH_FIELD, PAYSLIP_ACCOUNTING_MONTH_LABEL, PAYSLIP_ACCOUNTING_MONTH_PATTERN,
  payrollGalleryDay } from '../chat/payroll-gallery-filters.js';
import { PDF_ATTACHMENT_ICON } from './report-pdf-attachment-icon.js';
import { formatRecipientPhone, normalizeRecipientEmail, normalizeRecipientPhone } from '../chat/weekly-payslip-contact.js';

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const salarySuggestionFormat = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 12 });
const whatsAppDate = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Sao_Paulo',
});
const whatsAppFailure = 'Falha no envio do recibo pelo WhatsApp.';
const whatsAppRetry = 'Falha na tentativa de envio. O sistema vai tentar novamente.';
const whatsAppPending = 'Recibo na fila. O WhatsApp ainda não confirmou o envio.';
const whatsAppSuccess = 'Recibo enviado pelo WhatsApp.';
const emailSuccess = 'Recibo enviado por e-mail.';
const receiptSuccessDuration = 1_500;
const weeklyDocumentRubrics = [
  ['salary', { quantity: '1' }],
  ['meal', { unitValue: '45' }],
  ['transport', { unitValue: '11' }],
  ['award', {}],
  ['allowance', {}],
];

export function createWeeklyPayslipActions({ doc, host, weekly = false, accounting = false, pick, list, upload, open, removeSigned,
  loadEditor, saveEditor, saveAccountingMonth, loadDigital, saveDigital, openDigital, whatsAppStatus, whatsAppNotices, onSaved,
  loadContact, saveContact, onContactSaved }) {
  let active;
  let digitalEditor;
  const whatsAppTracking = new Map();
  const whatsAppAlerts = new Map();
  const el = (tag, text, className) => {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  function button(text, action, activate, className = 'hr-gallery-button') {
    const node = el('button', text, className);
    node.type = 'button';
    if (action) node.dataset.action = action;
    node.addEventListener('click', activate);
    return node;
  }
  function close(force = false) {
    if (digitalEditor && (force || !digitalEditor.writing)) digitalEditor.close();
    if (!active || (!force && active.writing)) return;
    const { trigger, overlay, controller } = active;
    active = null;
    controller.abort();
    overlay.remove();
    const returnFocus = typeof trigger === 'function' ? trigger() : trigger;
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  }
  function dialog(title, row, trigger, confirmation = false) {
    if (active) return null;
    const overlay = el('div', '', 'gallery-record-overlay');
    const panel = el('section', '', 'gallery-record-dialog hr-payslip-dialog');
    panel.dataset.payslipDialog = '';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', confirmation ? title : `${title} de ${row.FORNECEDOR || `ID ${row.id}`}`);
    const dismiss = button('Fechar', 'close-payslip-dialog', () => close());
    const heading = el('header', '', 'hr-payslip-dialog-header');
    heading.append(el('h2', title));
    if (!confirmation) heading.append(dismiss);
    const message = el('p', '', 'hr-payslip-dialog-message');
    message.setAttribute('role', 'status');
    const body = el('div', '', 'hr-payslip-dialog-body');
    panel.append(heading);
    if (!confirmation) panel.append(el('p', `${row.FORNECEDOR || 'Funcionário'} · ID ${row.id}`));
    panel.append(body, message);
    overlay.append(panel);
    const controller = new AbortController();
    const state = active = { overlay, body, message, dismiss, trigger, controller, signal: controller.signal };
    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key !== 'Tab') return;
      const focusable = [...panel.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled])')]
        .filter(node => !node.closest('[hidden]'));
      const first = focusable[0], last = focusable.at(-1);
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first?.focus(); }
    });
    host.append(overlay);
    if (!confirmation) dismiss.focus();
    return state;
  }
  function errorMessage(error, fallback) { return error?.message || fallback; }

  const contactLabels = { phone: 'Telefone', email: 'E-mail' };
  function paintContact(container, contacts) {
    for (const kind of ['phone', 'email']) {
      const value = container.querySelector(`[data-contact-kind="${kind}"]`);
      const registered = contacts?.[kind];
      value.textContent = !contacts ? 'Não consultado' : !registered ? 'Não cadastrado'
        : kind === 'phone' ? formatRecipientPhone(registered) : registered;
      const remove = container.querySelector(`[data-action="delete-weekly-payslip-${kind}"]`);
      const edit = container.querySelector(`[data-action="edit-weekly-payslip-${kind}"]`);
      remove.disabled = edit.disabled || !registered;
    }
  }

  function updateContactCards(row, contacts) {
    onContactSaved?.(row, contacts);
    for (const container of host.querySelectorAll('.hr-payslip-contacts')) {
      if (container.dataset.supplierId === String(row.IDFORNECEDOR)) paintContact(container, contacts);
    }
  }

  async function editContact(row, kind, trigger) {
    const label = contactLabels[kind];
    const state = dialog(`Editar ${label.toLowerCase()}`, row, trigger);
    if (!state) return;
    const { body, message, signal, dismiss } = state;
    message.textContent = 'Consultando cadastro…';
    try {
      const contacts = await loadContact(row, { signal });
      if (signal.aborted) return;
      updateContactCards(row, contacts);
      const form = el('form', '', 'hr-payslip-dialog-body');
      const fieldLabel = el('label', label, 'hr-gallery-filter-field');
      const input = el('input', '', 'hr-gallery-filter-input');
      input.type = kind === 'phone' ? 'tel' : 'email';
      input.maxLength = kind === 'phone' ? 40 : 254;
      input.required = true;
      input.value = contacts[kind];
      fieldLabel.append(input);
      const save = button('Salvar', 'save-weekly-payslip-contact', () => {});
      save.type = 'submit';
      form.append(fieldLabel, save);
      body.append(form);
      message.textContent = '';
      input.focus();
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (state.writing || signal.aborted) return;
        const value = input.value.trim();
        const valid = kind === 'phone' ? normalizeRecipientPhone(value) : normalizeRecipientEmail(value);
        if (!valid) {
          message.textContent = kind === 'phone' ? 'Informe um telefone válido com DDD.' : 'Informe um e-mail válido.';
          return;
        }
        state.writing = true;
        input.disabled = save.disabled = dismiss.disabled = true;
        message.textContent = 'Salvando cadastro…';
        try {
          const updated = await saveContact(row, kind, value, contacts[kind], { signal });
          if (signal.aborted) return;
          updateContactCards(row, updated);
          close(true);
        } catch (error) {
          if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível salvar o contato.');
        } finally {
          state.writing = false;
          if (!signal.aborted) input.disabled = save.disabled = dismiss.disabled = false;
        }
      });
    } catch (error) {
      if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível consultar o cadastro.');
    }
  }

  async function deleteContact(row, kind, trigger, edit) {
    const label = contactLabels[kind].toLowerCase();
    const state = dialog(`Excluir ${label}`, row, () => trigger.disabled ? edit : trigger, true);
    if (!state) return;
    const { body, signal, message } = state;
    const cancel = button('Não', 'cancel-delete-payslip-contact', () => close());
    body.append(cancel);
    cancel.focus();
    message.textContent = 'Consultando cadastro…';
    try {
      const contacts = await loadContact(row, { signal });
      if (signal.aborted) return;
      updateContactCards(row, contacts);
      if (!contacts[kind]) { close(true); return; }
      const name = row.FORNECEDOR || `ID ${row.IDFORNECEDOR}`;
      const value = kind === 'phone' ? formatRecipientPhone(contacts[kind]) : contacts[kind];
      const prompt = el('p', `Confirma que deseja excluir o cadastro de ${label} do fornecedor ${name}?`);
      const confirm = button('Sim', 'confirm-delete-payslip-contact', async () => {
        if (signal.aborted || state.writing) return;
        state.writing = cancel.disabled = confirm.disabled = true;
        message.textContent = 'Excluindo cadastro…';
        try {
          const updated = await saveContact(row, kind, '', contacts[kind], { signal, clear: true });
          if (signal.aborted) return;
          updateContactCards(row, updated);
          close(true);
        } catch (error) {
          if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível excluir o contato.');
        } finally {
          state.writing = false;
          if (!signal.aborted) cancel.disabled = confirm.disabled = false;
        }
      }, 'hr-gallery-button hr-payslip-delete-confirm');
      const actions = el('div', '', 'hr-payslip-dialog-options hr-payslip-dialog-options--spread');
      actions.append(cancel, confirm);
      body.replaceChildren(prompt, el('strong', value, 'hr-payslip-contact-value'), actions);
      message.textContent = '';
      cancel.focus();
    } catch (error) {
      if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível consultar o cadastro.');
    }
  }

  function renderContacts(row, contacts) {
    const container = el('div', '', 'hr-payslip-contacts');
    if (row.IDFORNECEDOR) container.dataset.supplierId = String(row.IDFORNECEDOR);
    for (const kind of ['phone', 'email']) {
      const label = contactLabels[kind];
      const field = el('div', '', 'hr-payslip-contact');
      const value = el('strong');
      value.dataset.contactKind = kind;
      const edit = button(`Editar ${label.toLowerCase()}`, `edit-weekly-payslip-${kind}`,
        () => { void editContact(row, kind, edit); }, 'hr-payslip-contact-edit');
      edit.disabled = !row.IDFORNECEDOR || typeof loadContact !== 'function' || typeof saveContact !== 'function';
      edit.setAttribute('aria-label', `Editar ${label.toLowerCase()} de ${row.FORNECEDOR || `ID ${row.id}`}`);
      edit.setAttribute('aria-haspopup', 'dialog');
      const remove = button('Excluir', `delete-weekly-payslip-${kind}`,
        () => { void deleteContact(row, kind, remove, edit); }, 'hr-payslip-contact-edit hr-payslip-contact-delete');
      remove.setAttribute('aria-label', `Excluir ${label.toLowerCase()} de ${row.FORNECEDOR || `ID ${row.id}`}`);
      remove.setAttribute('aria-haspopup', 'dialog');
      const actions = el('div', '', 'hr-payslip-contact-actions');
      actions.append(edit, remove);
      field.append(el('span', `${label}:`, 'hr-payslip-contact-label'), value, actions);
      container.append(field);
    }
    paintContact(container, contacts);
    return container;
  }

  function setWhatsAppNotice(row, text) {
    if (!whatsAppNotices) return;
    const id = String(row.id);
    let alert = whatsAppAlerts.get(id);
    if (!text) {
      alert?.remove();
      whatsAppAlerts.delete(id);
      return;
    }
    if (!alert) {
      alert = el('p', '', 'error-banner hr-payslip-whatsapp-alert');
      alert.setAttribute('role', 'alert');
      whatsAppNotices.append(alert);
      whatsAppAlerts.set(id, alert);
    }
    const label = `${row.FORNECEDOR || `Holerite ${row.id}`} · ${text}`;
    if (alert.textContent !== label) alert.textContent = label;
  }

  function stopWhatsAppTracking() {
    for (const controller of whatsAppTracking.values()) controller.abort();
    whatsAppTracking.clear();
    whatsAppAlerts.clear();
    whatsAppNotices?.replaceChildren();
  }

  function renderDeliveryStatus(output, result) {
    const failed = result.status === 'failed';
    const retrying = result.status === 'retrying';
    output.setAttribute('role', failed || retrying ? 'alert' : 'status');
    const events = [
      ['queuedAt', 'Colocado na fila'], ['sentAt', 'Enviado pelo WhatsApp'],
      ['deliveredAt', 'Entregue ao destinatário'], ['readAt', 'Leitura confirmada pelo WhatsApp'],
    ];
    const lines = (failed ? [['failedAt', 'Falha de envio']] : events)
      .filter(([field]) => Number.isSafeInteger(result[field]) && result[field] > 0)
      .map(([field, label]) => el('div', label + ' · ' + whatsAppDate.format(result[field] * 1000)));
    if (result.displayPhone) lines.unshift(el('div', 'WhatsApp: ' + result.displayPhone));
    else if (/^\d{4}$/.test(result.phoneSuffix)) lines.unshift(el('div', 'WhatsApp com final ' + result.phoneSuffix));
    if (failed) lines.push(el('div', whatsAppFailure));
    if (retrying) lines.push(el('div', whatsAppRetry));
    if (result.status === 'unknown') lines.push(el('div', 'O WhatsApp ainda não confirmou o envio.'));
    if (result.status === 'sent') lines.push(el('div', 'Aguardando confirmação de entrega pelo WhatsApp.'));
    if (result.status === 'read' && !result.deliveredAt) lines.push(el('div', 'Entregue ao destinatário.'));
    if (result.emailDelivery?.recipient) {
      lines.push(el('div', 'Enviado por e-mail para ' + result.emailDelivery.recipient));
    }
    if (!lines.length && result.status === 'untracked') lines.push(el('div', 'Nenhum envio rastreável por esta conta.'));
    output.replaceChildren(...lines);
  }

  function confirmWhatsApp(row, { resolveReturnFocus, contact, send, follow, emailContact, sendEmail }) {
    const hasEmail = Boolean(emailContact && sendEmail);
    const channel = hasEmail ? '' : ' POR WHATSAPP';
    const title = `DESEJA ENVIAR ESSE RECIBO${channel} PARA ${row.FORNECEDOR || 'O FUNCIONÁRIO'}?`;
    const state = dialog(title, row, resolveReturnFocus, true);
    if (!state) return;
    const { body, message, signal } = state;
    const alert = el('p', '', 'hr-payslip-whatsapp-alert');
    alert.setAttribute('role', 'alert');
    message.after(alert);
    const label = el('label', 'Telefone cadastrado', 'hr-gallery-filter-field');
    const phoneLabel = label.firstChild;
    const phoneField = el('input', '', 'hr-gallery-filter-input');
    phoneField.type = 'tel';
    phoneField.readOnly = true;
    phoneField.maxLength = 40;
    label.append(phoneField);
    const enableLabel = el('label', '', 'hr-payslip-whatsapp-enable');
    const enable = el('input');
    enable.type = 'checkbox';
    enable.dataset.action = 'enable-payslip-whatsapp';
    enableLabel.append(enable, hasEmail ? 'Enviar por WhatsApp' : 'Habilitar botão de enviar');
    const emailLabel = el('label', 'E-mail cadastrado', 'hr-gallery-filter-field');
    const emailLabelText = emailLabel.firstChild;
    const emailField = el('input', '', 'hr-gallery-filter-input');
    emailField.type = 'email';
    emailField.readOnly = true;
    emailField.maxLength = 254;
    emailLabel.append(emailField);
    const enableEmailLabel = el('label', '', 'hr-payslip-whatsapp-enable');
    const enableEmail = el('input');
    enableEmail.type = 'checkbox';
    enableEmail.dataset.action = 'enable-payslip-email';
    enableEmailLabel.append(enableEmail, 'Enviar por e-mail');
    const emailMessage = el('p', '', 'hr-payslip-dialog-message');
    emailMessage.setAttribute('role', 'status');
    const emailAlert = el('p', '', 'hr-payslip-whatsapp-alert');
    emailAlert.setAttribute('role', 'alert');
    const actions = el('div', '', 'hr-payslip-dialog-options hr-payslip-dialog-options--spread');
    const skip = button('Não enviar', 'skip-payslip-whatsapp', () => close());
    const check = button('Consultar envio', 'check-payslip-whatsapp', () => void followDispatch(),
      'hr-gallery-button hr-payslip-whatsapp-check');
    check.hidden = true;
    let phone;
    let email;
    let registeredPhone = '';
    let registeredEmail = '';
    let whatsAppRequested = false;
    let whatsAppSent = false;
    let emailRequested = false;
    let showingSuccess = false;
    let loadingContacts = true;
    function showSuccessIfComplete() {
      if (showingSuccess || signal.aborted || state.writing || alert.textContent || emailAlert.textContent
          || (!whatsAppSent && !emailRequested) || (whatsAppRequested && !whatsAppSent)) return false;
      showingSuccess = true;
      const panel = body.parentElement;
      const heading = panel.querySelector('h2').parentElement;
      heading.firstElementChild.textContent = 'Recibo enviado';
      const receipt = el('div', '', 'hr-payslip-dialog-message');
      receipt.setAttribute('role', 'status');
      if (whatsAppSent) receipt.append(el('div', whatsAppSuccess));
      if (emailRequested) receipt.append(el('div', emailSuccess));
      panel.classList.add('hr-payslip-dialog--success');
      panel.setAttribute('aria-label', 'Recibo enviado');
      panel.tabIndex = -1;
      panel.replaceChildren(heading, receipt);
      panel.focus({ preventScroll: true });
      const timeout = setTimeout(() => close(), receiptSuccessDuration);
      signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
      return true;
    }
    function phoneDestination() {
      if (phoneField.readOnly) return '';
      const value = phoneField.value.trim();
      const normalized = normalizeRecipientPhone(value);
      if (!normalized) return '';
      if (normalized === (phone || normalizeRecipientPhone(registeredPhone))) return phone || '';
      return value;
    }
    function emailDestination() {
      if (emailField.readOnly) return '';
      const value = emailField.value.trim();
      if (!emailField.validity.valid || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return '';
      return value.replace(/@[^@]+$/, domain => domain.toLowerCase());
    }
    function askToSave(kind, value, alreadyRegistered) {
      return new Promise(resolve => {
        const panel = body.parentElement;
        const heading = panel.querySelector('h2');
        const question = alreadyRegistered
          ? `Deseja alterar o cadastro de ${kind} do fornecedor?`
          : `Deseja acrescentar esse novo ${kind} ao cadastro do fornecedor?`;
        const original = [...body.childNodes];
        const choices = el('div', '', 'hr-payslip-dialog-options');
        const details = el('p', value, 'hr-payslip-contact-value');
        let answered = false;
        const cancel = () => finish(null);
        function finish(saveContact) {
          if (answered) return;
          answered = true;
          signal.removeEventListener('abort', cancel);
          panel.removeEventListener('keydown', escape, true);
          body.replaceChildren(...original);
          heading.textContent = title;
          panel.setAttribute('aria-label', title);
          message.hidden = alert.hidden = false;
          resolve(saveContact);
        }
        function escape(event) {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          cancel();
        }
        const no = button('Não', 'send-without-saving-payslip-contact', () => finish(false));
        choices.append(button('Sim', 'save-payslip-contact', () => finish(true)), no,
          button('Voltar', 'back-payslip-contact', cancel));
        heading.textContent = question;
        panel.setAttribute('aria-label', question);
        body.replaceChildren(details, choices);
        message.hidden = alert.hidden = true;
        panel.addEventListener('keydown', escape, true);
        signal.addEventListener('abort', cancel, { once: true });
        no.focus();
      });
    }
    const submit = button('Enviar', 'send-payslip-whatsapp', async () => {
      const sendToPhone = enable.checked && !whatsAppRequested && phoneDestination();
      const sendToEmail = enableEmail.checked && !emailRequested && emailDestination();
      if ((!sendToPhone && !sendToEmail) || signal.aborted || state.writing) return;
      state.writing = true;
      updateSendControls();
      skip.disabled = true;
      try {
        const savePhone = sendToPhone && sendToPhone !== phone
          ? await askToSave(registeredPhone ? 'WhatsApp' : 'telefone', sendToPhone, Boolean(registeredPhone)) : undefined;
        if (savePhone === null || signal.aborted) return;
        const saveEmail = sendToEmail && sendToEmail !== email
          ? await askToSave('e-mail', sendToEmail, Boolean(registeredEmail)) : undefined;
        if (saveEmail === null || signal.aborted) return;
        await Promise.all([
          sendToPhone && submitWhatsApp(sendToPhone, savePhone),
          sendToEmail && submitEmail(sendToEmail, saveEmail),
        ]);
      } finally {
        state.writing = false;
        if (!signal.aborted && !showSuccessIfComplete()) {
          skip.disabled = false;
          if (whatsAppRequested || emailRequested) skip.textContent = 'Fechar';
          updateSendControls();
          (whatsAppRequested || emailRequested || submit.disabled ? skip : submit).focus();
        }
      }
    }, 'hr-gallery-button hr-payslip-whatsapp-send');

    async function submitWhatsApp(destination, saveContact) {
      alert.textContent = '';
      message.textContent = 'Enviando recibo pelo WhatsApp…';
      try {
        const result = await send(destination, { signal, saveContact,
          previousContact: saveContact === undefined ? undefined : registeredPhone });
        if (signal.aborted) return;
        whatsAppRequested = true;
        enable.checked = false;
        whatsAppSent = result.status === 'sent' && !follow;
        message.textContent = result.status === 'sent'
          ? (follow ? 'Consultando o resultado do envio…' : whatsAppSuccess)
          : whatsAppPending;
        if (follow) void followDispatch();
      } catch (error) {
        if (!signal.aborted) {
          alert.textContent = errorMessage(error, 'O WhatsApp não confirmou o envio do recibo.');
          phone = null;
          enable.checked = false;
          await loadContact();
        }
      }
    }

    async function submitEmail(destination, saveContact) {
      emailAlert.textContent = '';
      emailMessage.textContent = 'Enviando recibo por e-mail…';
      try {
        const result = await sendEmail(destination, { signal, saveContact,
          previousContact: saveContact === undefined ? undefined : registeredEmail });
        if (signal.aborted) return;
        emailMessage.textContent = '';
        enableEmail.checked = false;
        if (result.status === 'sent') {
          emailRequested = true;
          emailMessage.textContent = emailSuccess;
        } else {
          emailAlert.textContent = result.reason || 'O Outlook ainda não confirmou o envio do recibo.';
        }
      } catch (error) {
        if (!signal.aborted) {
          emailAlert.textContent = errorMessage(error, 'Não foi possível enviar o recibo por e-mail.');
          emailMessage.textContent = '';
          email = null;
          enableEmail.checked = false;
          await loadEmailContact();
        }
      }
    }
    async function followDispatch() {
      if (signal.aborted) return;
      const id = String(row.id);
      whatsAppTracking.get(id)?.abort();
      const tracker = new AbortController();
      whatsAppTracking.set(id, tracker);
      check.hidden = true;
      let finished = false;
      try {
        await follow({ signal: tracker.signal, onStatus: result => {
          if (tracker.signal.aborted) return;
          const failed = result.status === 'failed';
          const sent = ['sent', 'delivered', 'read'].includes(result.status);
          const warning = failed ? whatsAppFailure : result.status === 'retrying' ? whatsAppRetry : '';
          finished = failed || sent;
          whatsAppSent = sent;
          if (signal.aborted || showingSuccess) {
            setWhatsAppNotice(row, warning);
          } else {
            setWhatsAppNotice(row, '');
            if (alert.textContent !== warning) alert.textContent = warning;
            const text = warning ? '' : sent ? whatsAppSuccess
              : result.status === 'queued' ? whatsAppPending : 'O WhatsApp ainda não confirmou o envio.';
            if (message.textContent !== text) message.textContent = text;
            showSuccessIfComplete();
          }
        } });
      } catch {
        if (!signal.aborted && !tracker.signal.aborted) {
          alert.textContent ||= 'Não foi possível consultar o envio pelo WhatsApp.';
          message.textContent = '';
        }
      } finally {
        if (whatsAppTracking.get(id) === tracker) {
          whatsAppTracking.delete(id);
          if (!signal.aborted && !finished) check.hidden = false;
        }
      }
    }
    function updateSendControls() {
      phoneField.disabled = whatsAppRequested || state.writing;
      emailField.disabled = emailRequested || state.writing;
      enable.disabled = phoneField.disabled || !phoneDestination();
      enableEmail.disabled = emailField.disabled || !emailDestination();
      submit.disabled = loadingContacts
        || ((enable.disabled || !enable.checked) && (enableEmail.disabled || !enableEmail.checked));
      submit.hidden = whatsAppRequested && (!hasEmail || emailRequested);
    }
    async function loadContact(preselect = false) {
      const draft = phoneField.readOnly ? '' : phoneField.value;
      phoneField.readOnly = true;
      updateSendControls();
      phoneField.value = '';
      message.textContent = 'Conferindo o telefone cadastrado no WhatsApp…';
      try {
        const { phone: verifiedPhone, displayPhone, reason, registeredContact } = await contact({ signal });
        if (signal.aborted) return;
        phone = verifiedPhone;
        registeredPhone = registeredContact ?? (displayPhone || phone || '');
        phoneField.readOnly = false;
        phoneLabel.textContent = registeredPhone ? 'Telefone cadastrado' : 'Novo telefone';
        phoneField.placeholder = 'Telefone com DDD';
        phoneField.value = displayPhone || registeredPhone || draft;
        if (preselect) enable.checked = Boolean(phone && phoneDestination());
        message.textContent = phone ? '' : (reason || 'O fornecedor não tem telefone disponível para envio.');
      } catch (error) {
        if (signal.aborted) return;
        phoneLabel.textContent = 'Telefone cadastrado';
        message.textContent = errorMessage(error, 'Não foi possível consultar o telefone cadastrado no WhatsApp.');
      }
      if (!signal.aborted) updateSendControls();
    }
    async function loadEmailContact(preselect = false) {
      const draft = emailField.readOnly ? '' : emailField.value;
      emailField.readOnly = true;
      emailField.value = '';
      emailMessage.textContent = 'Consultando o e-mail cadastrado…';
      try {
        const result = await emailContact({ signal });
        if (signal.aborted) return;
        email = result.email;
        registeredEmail = result.registeredContact ?? (email || '');
        emailField.readOnly = false;
        emailLabelText.textContent = registeredEmail ? 'E-mail cadastrado' : 'Novo e-mail';
        emailField.placeholder = 'nome@exemplo.com';
        emailField.value = email || registeredEmail || draft;
        if (preselect) enableEmail.checked = Boolean(normalizeRecipientEmail(email) && emailDestination());
        emailMessage.textContent = email ? '' : result.reason || 'O fornecedor não tem e-mail cadastrado.';
      } catch (error) {
        if (signal.aborted) return;
        emailLabelText.textContent = 'E-mail cadastrado';
        emailMessage.textContent = errorMessage(error, 'Não foi possível consultar o e-mail cadastrado.');
      }
      updateSendControls();
    }
    enable.addEventListener('change', updateSendControls);
    enableEmail.addEventListener('change', updateSendControls);
    phoneField.addEventListener('input', updateSendControls);
    emailField.addEventListener('input', updateSendControls);
    actions.append(skip, submit);
    body.append(label, enableLabel);
    if (hasEmail) body.append(emailLabel, enableEmailLabel, emailMessage, emailAlert);
    body.append(actions, check);
    skip.focus();
    void Promise.all([loadContact(true), hasEmail && loadEmailContact(true)]).then(() => {
      if (signal.aborted) return;
      loadingContacts = false;
      updateSendControls();
    });
  }

  function attachmentChoices(choose, isEditor = false) {
    const choices = el('div', '', 'hr-payslip-dialog-options');
    const photos = el('div', '', 'hr-payslip-dialog-options');
    photos.hidden = true;
    for (const [source, label] of [['files', isEditor ? 'Adicionar arquivo' : 'Enviar anexo'], ['scan', 'Escanear'], ['photo', isEditor ? 'Adicionar foto' : 'Enviar foto']]) {
      const option = button(label, '', () => {
        if (source === 'photo') {
          photos.hidden = !photos.hidden;
          option.setAttribute('aria-expanded', String(!photos.hidden));
        } else {
          photos.hidden = true;
          choices.querySelector('[data-payslip-source=photo]').setAttribute('aria-expanded', 'false');
          void choose(source);
        }
      });
      if (source === 'photo') option.setAttribute('aria-expanded', 'false');
      option.dataset.payslipSource = source;
      choices.append(option);
    }
    for (const [source, label] of [['photos', 'Escolher foto'], ['camera', 'Tirar foto']]) {
      const option = button(label, '', () => { void choose(source); });
      option.dataset.payslipSource = source;
      photos.append(option);
    }
    choices.append(photos);
    return choices;
  }

  async function uploadDialog(row, trigger, markSigned) {
    const state = dialog(accounting ? 'Holerites assinados da contabilidade' : 'Via assinada do holerite', row, trigger);
    if (!state) return;
    const { body, message, signal } = state;
    const options = { signal };
    const choices = attachmentChoices(choose);
    const preview = el('div', '', 'hr-payslip-dialog-files');
    const existing = el('div', '', 'hr-payslip-dialog-files');
    let selected = [];
    let picking = false;
    let previewing = false;
    let viewing = null;
    let uploadStarted = false;
    let confirmed = false;
    const setDisabled = () => {
      choices.hidden = weekly && confirmed;
      send.hidden = weekly && confirmed;
      for (const node of choices.querySelectorAll('button')) node.disabled = picking || !!state.writing || previewing;
      send.disabled = (weekly && confirmed) || !selected.length || picking || !!state.writing || previewing;
      state.dismiss.disabled = !!state.writing;
      for (const node of existing.querySelectorAll('button')) node.disabled = picking || !!state.writing || previewing;
    };
    async function choose(source) {
      if (signal.aborted || picking || state.writing || previewing) return;
      picking = true;
      message.textContent = '';
      setDisabled();
      try {
        const files = Array.from(await pick(source, options) || []);
        if (signal.aborted || !files.length) return;
        if (weekly && files.length > 1 && source !== 'scan') throw new Error('Selecione um documento por fornecedor.');
        let documents = files;
        if (weekly && files.length > 1) {
          const { mergeAttachmentPdf } = await import('../web/append-attachment-pdf.js');
          documents = [await mergeAttachmentPdf(files.map(file => ({ blob: file, name: file.name })), 'Holerite assinado.pdf', options)];
        }
        if (signal.aborted || (weekly && confirmed)) return;
        selected = documents;
        preview.replaceChildren(...documents.map(file => el('span', file.name)));
      } catch (error) {
        if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível selecionar a via assinada.');
      } finally { picking = false; if (!signal.aborted) setDisabled(); }
    }
    function confirmRemoval(file, trigger) {
      if (signal.aborted || state.writing || picking || previewing) return;
      message.textContent = '';
      const prompt = el('p', 'Tem certeza que deseja excluir o documento assinado?');
      const actions = el('div', '', weekly
        ? 'hr-payslip-dialog-options hr-payslip-dialog-options--spread'
        : 'hr-payslip-dialog-options');
      if (weekly) state.dismiss.hidden = true;
      const cancel = button('Não', 'cancel-delete-signed-payslip', () => {
        if (state.writing) return;
        message.textContent = '';
        state.dismiss.hidden = false;
        body.replaceChildren(choices, preview, send, existing);
        trigger.focus();
      });
      const confirm = button('Sim', 'confirm-delete-signed-payslip', async () => {
        if (signal.aborted || state.writing) return;
        state.writing = cancel.disabled = confirm.disabled = true;
        setDisabled();
        message.textContent = 'Excluindo documento assinado…';
        try {
          const files = await removeSigned(row, file, options);
          if (signal.aborted) return;
          showExisting(files, true);
          if (!files.length) { close(true); return; }
          state.dismiss.hidden = false;
          body.replaceChildren(choices, preview, send, existing);
          state.dismiss.focus();
          message.textContent = 'Documento assinado excluído.';
        } catch (error) {
          if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível excluir o documento assinado.');
        } finally {
          state.writing = cancel.disabled = confirm.disabled = false;
          if (!signal.aborted) {
            setDisabled();
            if (confirm.isConnected) cancel.focus();
            else state.dismiss.focus();
          }
        }
      }, weekly ? 'hr-gallery-button hr-payslip-delete-confirm--affirmative' : 'hr-gallery-button hr-payslip-delete-confirm');
      actions.append(cancel, confirm);
      body.replaceChildren(prompt, actions);
      cancel.focus();
    }
    function showExisting(files, deleted = false) {
      confirmed = files.length > 0;
      markSigned(confirmed, deleted);
      existing.replaceChildren();
      files.forEach((file, index) => {
        const date = file.uploadedAt ? new Date(file.uploadedAt) : null;
        const stamp = date && Number.isFinite(date.getTime()) ? ` · ${date.toLocaleString('pt-BR')}` : '';
        const kind = file.name.endsWith('.pdf') ? 'PDF' : 'Foto';
        const openButton = button(`Abrir via assinada ${index + 1} (${kind})${stamp}`, 'open-signed-payslip', async () => {
          if (signal.aborted || state.writing || picking || previewing) return;
          previewing = true;
          const lifetime = viewing = new AbortController();
          const abort = () => lifetime.abort(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
          const release = () => {
            if (viewing !== lifetime) return;
            viewing = null;
            previewing = false;
            signal.removeEventListener('abort', abort);
            if (!signal.aborted) setDisabled();
          };
          setDisabled();
          try { await open(row, file, { signal: lifetime.signal, onClose: release }); }
          catch (error) { if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível abrir a via assinada.'); release(); }
        });
        if (weekly && removeSigned) {
          const line = el('div', '', 'hr-payslip-signed-file');
          const trash = button('🗑️', 'delete-signed-payslip', () => confirmRemoval(file, trash),
            'hr-gallery-button hr-payslip-signed-trash');
          trash.title = `Excluir via assinada ${index + 1}`;
          trash.setAttribute('aria-label', trash.title);
          line.append(openButton, trash);
          existing.append(line);
        } else existing.append(openButton);
        const hash = /-digital-assinado-([a-f0-9]{64})\.pdf$/.exec(file.name)?.[1];
        if (weekly && whatsAppStatus && hash) {
          const detail = el('div', '', 'hr-payslip-whatsapp-status');
          detail.setAttribute('role', 'status');
          let loading = false;
          const refresh = button('Acompanhar envio', 'status-payslip-whatsapp', () => void loadDeliveryStatus(true));
          async function loadDeliveryStatus(explicit = false) {
            if (signal.aborted || loading) return;
            loading = true;
            if (explicit) detail.textContent = 'Consultando o envio…';
            try {
              const result = await whatsAppStatus(row, hash, options);
              if (detail.isConnected && !signal.aborted && (explicit || result.status !== 'untracked' || result.emailDelivery)) {
                renderDeliveryStatus(detail, result);
              }
            } catch {
              if (explicit && !signal.aborted) detail.textContent = 'Não foi possível consultar o envio.';
            } finally {
              loading = false;
            }
          }
          existing.append(refresh, detail);
          void loadDeliveryStatus();
        }
      });
      setDisabled();
    }
    const send = button(accounting ? 'Salvar documentos' : 'Salvar via assinada', 'confirm-signed-payslip', async () => {
      if (!selected.length || signal.aborted || picking || state.writing || previewing) return;
      uploadStarted = true;
      state.writing = true;
      message.textContent = 'Enviando via assinada…';
      setDisabled();
      try {
        const files = await upload(row, selected, options);
        if (signal.aborted) return;
        selected = [];
        preview.replaceChildren();
        showExisting(files);
        message.textContent = accounting ? 'Documentos salvos.' : 'Via assinada salva.';
      } catch (error) {
        if (!signal.aborted) {
          message.textContent = errorMessage(error, 'Não foi possível salvar a via assinada.');
          // A later file can fail after SharePoint has saved an earlier one.
          try {
            const confirmed = await list(row, options);
            if (!signal.aborted) showExisting(confirmed);
          } catch { /* Keep the upload error and the selected files for retry. */ }
        }
      } finally { state.writing = false; if (!signal.aborted) setDisabled(); }
    });
    body.append(choices, preview, send, existing);
    setDisabled();
    try {
      const files = await list(row, options);
      if (!signal.aborted && !uploadStarted) showExisting(files);
    } catch (error) {
      if (!signal.aborted && !uploadStarted) message.textContent = errorMessage(error, 'Não foi possível consultar as vias assinadas.');
    }
  }

  function editRubrics(form, lines) {
    const section = el('section', '', 'hr-payslip-dialog-body');
    const list = el('div', '', 'hr-payslip-dialog-body');
    const total = el('strong');
    total.dataset.payslipTotal = '';
    total.setAttribute('aria-live', 'polite');
    const readLines = () => [...list.children].map(fieldset => {
      const entry = Object.fromEntries([...fieldset.querySelectorAll('[data-payslip-line]')]
        .map(input => [input.dataset.payslipLine, input.value]));
      const existing = lines.find(line => line.rubrica === entry.rubrica);
      return { ...entry, ...(existing?.freight ? { freight: existing.freight } : {}),
        ...(existing?.observation ? { observation: existing.observation } : {}) };
    });
    const refresh = () => {
      const rows = readLines();
      add.disabled = rows.length >= WEEKLY_PAYSLIP_RUBRICS.length;
      [...list.children].forEach((fieldset, index) => {
        const row = rows[index];
        for (const option of fieldset.querySelector('select').options)
          option.disabled = option.value !== row.rubrica && rows.some(other => other.rubrica === option.value);
        const subtotal = fieldset.querySelector('[data-payslip-subtotal]');
        try { subtotal.textContent = `Subtotal ${currency.format(weeklyPayslipLines([row])[0].total)}`; }
        catch { subtotal.textContent = 'Subtotal —'; }
      });
      try { total.textContent = `Total ${currency.format(weeklyPayslipTotal(weeklyPayslipLines(rows)))}`; }
      catch { total.textContent = 'Total —'; }
    };
    function addLine(line) {
      const row = el('fieldset', '', 'hr-payslip-edit-rubric');
      row.append(el('legend', 'Rubrica'));
      const select = el('select', '', 'hr-gallery-filter-input');
      select.dataset.payslipLine = 'rubrica';
      select.setAttribute('aria-label', 'Tipo da rubrica');
      for (const { id, label } of WEEKLY_PAYSLIP_RUBRICS) {
        const option = el('option', label);
        option.value = id;
        select.append(option);
      }
      select.value = line.rubrica;
      row.append(select);
      for (const [key, label] of [['quantity', 'Quantidade'], ['unitValue', 'Valor unitário (R$)'], ['formaPgto', 'Forma de pagamento']]) {
        const field = el('label', label, 'hr-gallery-filter-field');
        const input = el('input', '', 'hr-gallery-filter-input');
        input.dataset.payslipLine = key;
        input.value = line[key] ?? '';
        input.required = key !== 'formaPgto';
        input.inputMode = key === 'formaPgto' ? 'text' : 'decimal';
        input.maxLength = key === 'formaPgto' ? 255 : 32;
        field.append(input);
        row.append(field);
      }
      const subtotal = el('span');
      subtotal.dataset.payslipSubtotal = '';
      row.append(subtotal, button('Retirar rubrica', 'remove-payslip-rubric', () => {
        row.remove();
        refresh();
        add.focus();
      }));
      list.append(row);
      return select;
    }
    const add = button('Adicionar rubrica', 'add-payslip-rubric', () => {
      const used = new Set(readLines().map(row => row.rubrica));
      const rubric = WEEKLY_PAYSLIP_RUBRICS.find(({ id }) => !used.has(id));
      if (!rubric) return;
      const select = addLine({ rubrica: rubric.id, quantity: 1 });
      refresh();
      select.focus();
    });
    lines.forEach(addLine);
    list.addEventListener('input', refresh);
    list.addEventListener('change', refresh);
    section.append(el('h3', 'Rubricas e valores'), list, add, total);
    form.append(section);
    refresh();
    return readLines;
  }

  function editWeeklyDocumentRubrics(form, lines, salaryUnitValueSuggestion) {
    const table = el('table', '', 'hr-payslip-digital-rubrics');
    table.setAttribute('aria-label', 'Rubricas e valores');
    const header = table.createTHead().insertRow();
    for (const label of ['Rubrica', 'Qtd', 'Valor unitário', 'Subtotal']) {
      const cell = el('th', label);
      cell.scope = 'col';
      header.append(cell);
    }
    const body = table.createTBody();
    const footer = table.createTFoot().insertRow();
    const totalLabel = el('th', 'Total geral');
    totalLabel.scope = 'row';
    totalLabel.colSpan = 3;
    const total = el('td');
    total.dataset.payslipTotal = '';
    total.setAttribute('aria-live', 'polite');
    footer.append(totalLabel, total);

    const payment = el('details', '', 'hr-payslip-digital-payment');
    const paymentFields = el('div', '', 'hr-gallery-filter-grid');
    payment.append(el('summary', 'Formas de pagamento'), paymentFields);

    const standardIds = new Set(weeklyDocumentRubrics.map(([id]) => id));
    const rubrics = [...weeklyDocumentRubrics,
      ...lines.filter(line => !standardIds.has(line.rubrica)).map(line => [line.rubrica, {}])];
    const rows = rubrics.map(([rubrica, fixedValues]) => {
      const { label } = WEEKLY_PAYSLIP_RUBRICS.find(item => item.id === rubrica);
      const existing = lines.find(line => line.rubrica === rubrica);
      const row = body.insertRow();
      row.dataset.payslipRubric = rubrica;
      const name = el('th', label);
      name.scope = 'row';
      if (existing?.freight) name.append(el('small', `Frete ${currency.format(existing.freight)}`));
      row.append(name);
      const inputs = {};
      for (const [key, fieldLabel] of [['quantity', 'Quantidade'], ['unitValue', 'Valor unitário']]) {
        const cell = row.insertCell();
        const fixed = fixedValues[key];
        if (fixed !== undefined) {
          cell.textContent = key === 'unitValue' ? currency.format(fixed) : fixed;
          continue;
        }
        const input = inputs[key] = el('input', '', 'hr-gallery-filter-input');
        input.dataset.payslipLine = key;
        input.setAttribute('aria-label', `${fieldLabel} de ${label}`);
        input.inputMode = 'decimal';
        input.maxLength = 32;
        input.value = String(existing?.[key] ?? '').replace('.', ',');
        if (rubrica === 'salary' && key === 'unitValue' && salaryUnitValueSuggestion) {
          input.placeholder = salarySuggestionFormat.format(salaryUnitValueSuggestion);
          input.setAttribute('aria-description', `Valor sugerido da semana anterior: ${input.placeholder}`);
        }
        cell.append(input);
      }
      const subtotal = row.insertCell();
      subtotal.dataset.payslipSubtotal = '';
      const observationRow = body.insertRow();
      observationRow.className = 'hr-payslip-observation-row';
      const observationCell = observationRow.insertCell();
      observationCell.colSpan = 4;
      const observationLabel = el('label', 'Obs.', 'hr-payslip-observation');
      const observationInput = el('input', '', 'hr-gallery-filter-input');
      observationInput.dataset.payslipLine = 'observation';
      observationInput.setAttribute('aria-label', `Observação de ${label}`);
      observationInput.maxLength = WEEKLY_PAYSLIP_OBSERVATION_MAX_LENGTH;
      observationInput.value = existing?.observation ?? '';
      observationLabel.append(observationInput);
      observationCell.append(observationLabel);
      const paymentField = el('label', label, 'hr-gallery-filter-field');
      const paymentInput = el('input', '', 'hr-gallery-filter-input');
      paymentInput.dataset.payslipLine = 'formaPgto';
      paymentInput.maxLength = 255;
      paymentInput.value = existing?.formaPgto ?? '';
      paymentField.append(paymentInput);
      paymentFields.append(paymentField);

      return { subtotal, read() {
        if (!observationInput.value.trim() && Object.values(inputs).every(input => !input.value.trim())) return null;
        return {
          rubrica, quantity: fixedValues.quantity ?? inputs.quantity.value,
          unitValue: fixedValues.unitValue ?? inputs.unitValue.value,
          formaPgto: paymentInput.value, freight: existing?.freight, observation: observationInput.value,
        };
      } };
    });
    const refresh = () => {
      let invalid = false;
      const entered = rows.flatMap(({ read, subtotal }) => {
        try {
          const entry = read();
          const line = entry && weeklyPayslipLines([entry])[0];
          subtotal.textContent = currency.format(line?.total ?? 0);
          return line ? [line] : [];
        } catch {
          subtotal.textContent = '—';
          invalid = true;
          return [];
        }
      });
      try { total.textContent = invalid ? '—' : currency.format(weeklyPayslipTotal(entered)); }
      catch { total.textContent = '—'; }
    };
    for (const section of [table, payment]) section.addEventListener('input', refresh);
    form.append(table, payment);
    refresh();
    return () => rows.map(row => row.read()).filter(Boolean);
  }

  function appendCpfField(form, rowId) {
    const field = el('div', '', 'hr-gallery-filter-field');
    const label = el('label', 'CPF do colaborador');
    const cpf = el('input', '', 'hr-gallery-filter-input');
    const error = el('span', '', 'hr-payslip-cpf-error');
    cpf.id = `payslip-cpf-${rowId}`;
    error.id = `${cpf.id}-error`;
    label.htmlFor = cpf.id;
    error.setAttribute('role', 'alert');
    cpf.setAttribute('aria-describedby', error.id);
    cpf.name = 'cpf';
    cpf.inputMode = 'numeric';
    cpf.autocomplete = 'off';
    cpf.placeholder = '000.000.000-00';
    cpf.required = true;

    function showError(text) {
      cpf.setCustomValidity(text);
      if (text) cpf.setAttribute('aria-invalid', 'true');
      else cpf.removeAttribute('aria-invalid');
      if (error.textContent !== text) error.textContent = text;
    }

    cpf.addEventListener('input', event => {
      const raw = cpf.value;
      const digits = raw.replace(/\D/g, '');
      if (/[^\d.-]/.test(raw.trim()) || digits.length > 11) {
        showError(payslipCpfValidationMessage(raw));
        return;
      }
      const formatted = formatPayslipCpf(digits);
      if (formatted !== raw) {
        const beforeCaret = raw.slice(0, cpf.selectionStart).replace(/\D/g, '');
        let caret = Math.min(formatPayslipCpf(beforeCaret).length, formatted.length);
        if (event.inputType === 'deleteContentForward' && /[.-]/.test(formatted.charAt(caret))) caret++;
        cpf.value = formatted;
        cpf.setSelectionRange(caret, caret);
      }
      showError(digits.length === 11 ? payslipCpfValidationMessage(formatted) : '');
    });
    cpf.addEventListener('blur', () => {
      if (cpf.value) showError(payslipCpfValidationMessage(cpf.value));
    });
    cpf.addEventListener('invalid', event => {
      event.preventDefault();
      showError(payslipCpfValidationMessage(cpf.value));
      cpf.focus();
    });
    field.append(label, cpf, error);
    form.append(field);
    return cpf;
  }

  function waiverButton(row, save, onWaived) {
    const question = 'Tem certeza que deseja tornar desnecessária a submissão desse holerite semanal?';
    const trigger = button('X', 'waive-weekly-payslip', () => {
      if (active || digitalEditor?.writing) return;
      digitalEditor?.close();
      const state = dialog(question, row, () => trigger.hidden ? trigger.nextElementSibling : trigger, true);
      const { body, signal, message } = state;
      const no = button('Não', 'cancel-weekly-waiver', () => close());
      const yes = button('Sim', 'confirm-weekly-waiver', async () => {
        if (signal.aborted || state.writing) return;
        state.writing = no.disabled = yes.disabled = true;
        message.textContent = 'Salvando dispensa…';
        try {
          await save(row, { signal });
          if (signal.aborted) return;
          onWaived();
          close(true);
        } catch (error) {
          if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível dispensar o envio.');
        } finally {
          state.writing = no.disabled = yes.disabled = false;
        }
      });
      const choices = el('div', '', 'hr-payslip-dialog-options hr-payslip-dialog-options--spread');
      choices.append(no, yes);
      body.append(el('strong', row.FORNECEDOR || 'ID ' + row.id), choices);
      no.focus();
    }, 'hr-gallery-button hr-payslip-waive');
    trigger.setAttribute('aria-label', 'Dispensar envio do holerite semanal de ' + (row.FORNECEDOR || row.id));
    trigger.hidden = true;
    return trigger;
  }

  function digitalControls(row, actions, card, markSigned, onDraft) {
    let pdf = row.digitalPayslipPdf ?? null;
    let signed = false;
    let awaitingSignature = false;
    let opening = false;
    const form = el('form', '', 'hr-payslip-digital-form hr-payslip-dialog-body');
    form.hidden = true;
    const message = el('p', '', 'hr-payslip-dialog-message hr-payslip-digital-message');
    message.setAttribute('role', 'status');
    const trigger = button('Documento ▾', 'payslip-document', () => toggle());
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', `Documento de ${row.FORNECEDOR || `ID ${row.id}`}`);
    const sign = button('✍️ ASSINAR DIGITALMENTE', 'sign-digital-payslip', () => openDocument(), 'hr-gallery-button hr-payslip-sign');
    const preview = button('', 'preview-digital-payslip', () => openDocument({ previewOnly: true }),
      'hr-gallery-button hr-gallery-payslip-pdf');
    preview.innerHTML = PDF_ATTACHMENT_ICON;
    preview.title = `Ver PDF do holerite de ${row.FORNECEDOR || `ID ${row.id}`}`;
    preview.setAttribute('aria-label', preview.title);

    async function openDocument({ previewOnly = false, confirmCpf = true } = {}) {
      if (!pdf || opening || signed || digitalEditor?.writing || !card.isConnected || (previewOnly && !awaitingSignature)) return;
      if (digitalEditor?.form === form) digitalEditor.close();
      opening = true;
      sign.disabled = preview.disabled = true;
      message.textContent = '';
      try {
        if (confirmCpf && !previewOnly) {
          const saved = await loadDigital(row, { forSigning: true });
          if (!card.isConnected || signed) return;
          if (saved.needsCpf) {
            opening = false;
            await toggle(saved);
            return;
          }
        }
        const returnButton = previewOnly ? preview : sign;
        const opened = openDigital(row, pdf, {
          ...(previewOnly ? { onLegacySign: async () => {
            await opened;
            return openDocument();
          } } : {}),
          resolveReturnFocus: () => returnButton.hidden ? trigger : returnButton,
          onSigned: () => markSigned(true) });
        await opened;
      } catch (error) {
        message.textContent = errorMessage(error, 'Não foi possível abrir o PDF do holerite.');
      } finally {
        opening = false;
        sign.disabled = preview.disabled = false;
      }
    }
    function setPdf(value, generated = false, lines) {
      const newDraft = generated && value !== pdf;
      pdf = value;
      sign.hidden = !pdf || signed;
      onDraft(Boolean(pdf), newDraft, lines);
    }

    function setStatus(isSigned, isAwaitingSignature, waived = false) {
      trigger.disabled = waived;
      signed = isSigned;
      awaitingSignature = isAwaitingSignature;
      if (signed && digitalEditor?.form === form && !digitalEditor.writing) digitalEditor.close();
      sign.hidden = waived || !pdf || signed;
      preview.hidden = !awaitingSignature;
    }

    async function toggle(loaded) {
      if (digitalEditor?.writing || opening) return;
      if (digitalEditor?.form === form) { digitalEditor.close(); return; }
      digitalEditor?.close();
      if (signed) {
        if (canUpload) void uploadDialog(row, trigger, markSigned);
        return;
      }
      const controller = new AbortController();
      const { signal } = controller;
      const state = digitalEditor = { form, close() {
        digitalEditor = null;
        controller.abort();
        form.hidden = true;
        form.replaceChildren();
        form.onsubmit = null;
        trigger.setAttribute('aria-expanded', 'false');
      } };
      form.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      message.textContent = 'Carregando rubricas…';
      try {
        const saved = loaded || await loadDigital(row, { signal });
        const forSigning = Boolean(loaded);
        if (signal.aborted || !card.isConnected) return;
        setPdf(saved.pdf, false, saved.lines);
        const cpf = saved.needsCpf ? appendCpfField(form, row.id) : null;
        const readLines = forSigning ? null : editWeeklyDocumentRubrics(form, saved.lines, row.salaryUnitValueSuggestion);
        const controls = el('div', '', 'hr-payslip-dialog-options');
        const generate = el('button', forSigning ? 'Salvar CPF e abrir holerite' : 'Gerar documento digital',
          'hr-gallery-button hr-payslip-generate');
        generate.type = 'submit';
        controls.append(generate);
        if (canUpload && !forSigning) controls.append(button('Enviar via assinada', 'upload-payslip', () => {
          state.close();
          void uploadDialog(row, trigger, markSigned);
        }));
        form.append(controls);
        message.textContent = '';
        if (loaded) cpf?.focus({ preventScroll: true });
        form.onsubmit = async event => {
          event.preventDefault();
          if (signal.aborted || state.writing || signed || !form.reportValidity()) return;
          const cpfValue = cpf ? normalizePayslipCpf(cpf.value) : undefined;
          if (cpf && !cpfValue) {
            cpf.setCustomValidity(payslipCpfValidationMessage(cpf.value));
            cpf.reportValidity();
            return;
          }
          let lines;
          try { if (readLines) lines = weeklyPayslipLines(readLines()); }
          catch (error) { message.textContent = error.message; return; }
          const fields = [...form.querySelectorAll('input:not(:disabled), select:not(:disabled), button:not(:disabled)'), trigger, sign, preview];
          state.writing = true;
          fields.forEach(field => { field.disabled = true; });
          message.textContent = 'Gerando e salvando o holerite…';
          try {
            const result = await saveDigital(row, pdf, lines, { signal, cpf: cpfValue, forSigning });
            if (signal.aborted || !card.isConnected) return;
            setPdf(result.pdf, !forSigning, result.lines ?? lines);
            state.close();
            if (forSigning) {
              await openDocument({ confirmCpf: false });
              return;
            }
            message.textContent = 'Documento salvo para assinatura.';
            sign.disabled = false;
            if (!sign.hidden) sign.focus({ preventScroll: true });
          } catch (error) {
            if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível salvar o documento digital.');
          } finally {
            state.writing = false;
            fields.forEach(field => { field.disabled = false; });
          }
        };
      } catch (error) {
        if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível carregar as rubricas.');
      }
    }

    const canUpload = [pick, list, upload, open].every(handler => typeof handler === 'function');
    actions.classList.add('hr-payslip-document-actions');
    actions.append(trigger, sign);
    setPdf(pdf);
    return { preview, form, message, setStatus };
  }

  function editAttachments(form, row, initial, archived, state) {
    const section = el('section', '', 'hr-payslip-dialog-body');
    const files = el('div', '', 'hr-payslip-dialog-files');
    const removed = new Set();
    const restored = new Set();
    const uploads = [];
    const { signal, message } = state;
    let busy = false;
    function renderFiles() {
      files.replaceChildren();
      for (const attachment of initial) {
        const removedHere = removed.has(attachment.name);
        const item = el('div', '', 'hr-payslip-edit-file');
        const label = attachment.signed ? `Via assinada (${attachment.name.endsWith('.pdf') ? 'PDF' : 'foto'})` : attachment.label || attachment.name;
        item.append(el('span', removedHere ? `${label} · será retirado` : label));
        if (!removedHere && open) item.append(button('Abrir', 'open-payslip-attachment', async () => {
          if (busy || signal.aborted) return;
          try { await open(row, attachment, { signal, editorAttachment: true, returnLabel: 'Voltar à edição do holerite' }); }
          catch (error) { if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível abrir o anexo.'); }
        }));
        item.append(button(removedHere ? 'Desfazer' : 'Retirar', 'remove-payslip-attachment', () => {
          if (removedHere) removed.delete(attachment.name); else removed.add(attachment.name);
          renderFiles();
          files.querySelectorAll('[data-action=remove-payslip-attachment]')[initial.indexOf(attachment)]?.focus();
        }));
        files.append(item);
      }
      for (const attachment of archived) {
        const restore = restored.has(attachment.name);
        const item = el('div', '', 'hr-payslip-edit-file');
        const label = attachment.signed ? `Via assinada (${attachment.name.endsWith('.pdf') ? 'PDF' : 'foto'})` : attachment.label;
        item.append(el('span', `${label} · ${restore ? 'será restaurado' : 'retirado'}`),
          button(restore ? 'Desfazer' : 'Restaurar', 'restore-payslip-attachment', () => {
            if (restore) restored.delete(attachment.name); else restored.add(attachment.name);
            renderFiles();
            files.querySelectorAll('[data-action=restore-payslip-attachment]')[archived.indexOf(attachment)]?.focus();
          }));
        files.append(item);
      }
      for (const file of uploads) {
        const item = el('div', '', 'hr-payslip-edit-file');
        item.append(el('span', `${file.name} · novo`), button('Retirar', 'discard-payslip-attachment', () => {
          uploads.splice(uploads.indexOf(file), 1);
          renderFiles();
          choices.querySelector('button')?.focus();
        }));
        files.append(item);
      }
      if (!files.childElementCount) files.append(el('p', 'Nenhum anexo.'));
    }
    const choices = pick ? attachmentChoices(async source => {
      if (busy || signal.aborted) return;
      busy = true;
      message.textContent = '';
      choices.querySelectorAll('button').forEach(node => { node.disabled = true; });
      try {
        const selected = Array.from(await pick(source, { signal }) || []);
        if (signal.aborted || !selected.length) return;
        if (uploads.length + selected.length > 20) throw new Error('Selecione até 20 arquivos por envio.');
        uploads.push(...selected);
        renderFiles();
      } catch (error) {
        if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível selecionar o anexo.');
      } finally {
        busy = false;
        choices.querySelectorAll('button').forEach(node => { node.disabled = false; });
      }
    }, true) : el('div');
    section.append(el('h3', 'Anexos'), files, choices);
    form.append(section);
    renderFiles();
    return { uploads, removed, restored, isBusy: () => busy };
  }

  function accountingMonthControl(row) {
    if (!saveAccountingMonth || !row.pdfFileName) return null;
    const month = row[PAYSLIP_ACCOUNTING_MONTH_FIELD];
    const employee = row.FORNECEDOR || `ID ${row.id}`;
    const trigger = button(month || 'Preencher', 'edit-payslip-accounting-month', openDialog);
    const label = `${PAYSLIP_ACCOUNTING_MONTH_LABEL} de ${employee}`;
    trigger.setAttribute('aria-label', month ? `${label}, ${month}` : label);
    trigger.setAttribute('aria-haspopup', 'dialog');
    return trigger;

    function openDialog() {
      const state = dialog(PAYSLIP_ACCOUNTING_MONTH_LABEL, row, trigger);
      if (!state) return;
      const { body, message, dismiss, signal } = state;
      const form = el('form', '', 'hr-payslip-dialog-body');
      const field = el('label', 'Mês e ano (MM/AAAA)', 'hr-gallery-filter-field');
      const input = el('input', '', 'hr-gallery-filter-input');
      input.name = PAYSLIP_ACCOUNTING_MONTH_FIELD;
      input.value = month ?? '';
      input.placeholder = 'MM/AAAA';
      input.maxLength = 7;
      input.pattern = PAYSLIP_ACCOUNTING_MONTH_PATTERN;
      field.append(input);
      const submit = el('button', 'Salvar', 'hr-gallery-button');
      submit.type = 'submit';
      form.append(field, submit);
      body.append(form);
      input.focus();
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (signal.aborted || state.writing || !form.reportValidity()) return;
        state.writing = input.disabled = submit.disabled = dismiss.disabled = true;
        message.textContent = 'Salvando competência contábil…';
        try {
          await saveAccountingMonth(row, input.value, { signal });
          if (signal.aborted) return;
          close(true);
          await onSaved(row, { date: payrollGalleryDay(row.DATA_PAGAMENTO), supplier: row.FORNECEDOR });
        } catch (error) {
          if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível salvar a competência contábil.');
        } finally {
          state.writing = input.disabled = submit.disabled = dismiss.disabled = false;
        }
      });
    }
  }

  async function editDialog(row, trigger) {
    const state = dialog('Editar holerite semanal', row, trigger);
    if (!state) return;
    const { body, message, signal } = state;
    message.textContent = 'Carregando dados do holerite…';
    try {
      const context = await loadEditor(row, { signal });
      if (signal.aborted) return;
      const form = el('form', '', 'hr-payslip-dialog-body');
      const fields = {};
      for (const [key, label, type] of [['supplier', 'Nome exibido', 'text'], ['branch', 'Filial', 'text'], ['date', 'Data da folha', 'date']]) {
        const field = el('label', label, 'hr-gallery-filter-field');
        const input = fields[key] = el('input', '', 'hr-gallery-filter-input');
        input.type = type;
        input.name = key;
        input.value = context[key];
        input.required = true;
        if (key === 'date' && context.dateEditable === false) input.disabled = true;
        if (type === 'text') input.maxLength = 255;
        field.append(input);
        form.append(field);
      }
      const readLines = Array.isArray(context.lines) ? editRubrics(form, context.lines) : null;
      const attachments = Array.isArray(context.attachments) ? editAttachments(form, row, context.attachments, context.removedAttachments || [], state) : null;
      if (context.dateEditable !== false)
        form.append(el('p', 'Alterações de valor também atualizam a provisão e o descritivo vinculados à rubrica.'));
      const submit = el('button', 'Salvar alterações', 'hr-gallery-button');
      submit.type = 'submit';
      form.append(submit);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (signal.aborted || state.writing || attachments?.isBusy() || !form.reportValidity()) return;
        const draft = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]));
        if (readLines) {
          draft.lines = readLines();
          try { weeklyPayslipTotal(weeklyPayslipLines(draft.lines)); }
          catch (error) { message.textContent = error.message; return; }
        }
        if (attachments) {
          draft.uploads = [...attachments.uploads];
          draft.removed = [...attachments.removed];
          draft.restored = [...attachments.restored];
        }
        state.writing = true;
        const controls = [...form.querySelectorAll('input:not([disabled]), select:not([disabled]), button:not([disabled])'), state.dismiss];
        for (const field of controls) field.disabled = true;
        message.textContent = 'Salvando holerite…';
        try {
          await saveEditor(row, context, draft, { signal });
          if (signal.aborted) return;
          close(true);
          await onSaved(row, draft);
        } catch (error) {
          if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível salvar o holerite.');
        } finally {
          state.writing = false;
          if (!signal.aborted) for (const field of controls) field.disabled = false;
        }
      });
      body.append(form);
      message.textContent = '';
    } catch (error) {
      if (!signal.aborted) message.textContent = errorMessage(error, 'Não foi possível carregar os dados do holerite.');
    }
  }

  return {
    waiverButton,
    accountingMonthControl,
    renderContacts,
    close,
    confirmWhatsApp,
    stopWhatsAppTracking,
    closeDigitalEditor() { if (digitalEditor && !digitalEditor.writing) digitalEditor.close(); },
    isWriting: () => Boolean(active?.writing || digitalEditor?.writing),
    render(row, actions, markSigned, card, onDraft) {
      const label = row.FORNECEDOR || `ID ${row.id}`;
      if (weekly && row.pdfFileName && [loadDigital, saveDigital, openDigital].every(handler => typeof handler === 'function'))
        return digitalControls(row, actions, card, markSigned, onDraft);
      if ([pick, list, upload, open].every(handler => typeof handler === 'function')) {
        const uploadButton = button(accounting ? 'Documentos' : weekly ? 'Documento' : '📤', 'upload-payslip',
          () => { void uploadDialog(row, uploadButton, markSigned); },
          weekly || accounting ? 'hr-gallery-button' : 'hr-gallery-button hr-payslip-upload');
        uploadButton.title = accounting ? `Enviar ou abrir documentos de ${label}` : `Enviar ou abrir via assinada de ${label}`;
        uploadButton.setAttribute('aria-label', uploadButton.title);
        uploadButton.disabled = !row.pdfFileName;
        actions.append(uploadButton);
      }
      if ([loadEditor, saveEditor].every(handler => typeof handler === 'function')) {
        const edit = button('✏️', 'edit-payslip', () => { void editDialog(row, edit); }, 'gallery-record-action gallery-record-action--edit');
        edit.title = `Editar holerite de ${label}`;
        edit.setAttribute('aria-label', edit.title);
        edit.disabled = !row.pdfFileName;
        actions.append(edit);
      }
    },
  };
}

import { ddaTodayKey } from './dda-card.js';

const messages = {
  none: 'Nenhuma ordem foi localizada. Volte e confira o boleto novamente.',
  not_sent: 'A ordem não foi enviada. Volte e confira o boleto novamente.',
  approval: 'O Sicoob recebeu a ordem e aguarda assinatura. Consulte novamente após a assinatura.',
  pending: 'O Sicoob ainda não confirmou o resultado. Consulte a situação desta ordem para acompanhar.',
  rejected: 'O Sicoob recusou a ordem. Consulte o boleto novamente antes de fazer outro agendamento.',
  cancelled: 'O Sicoob confirmou o cancelamento deste agendamento.',
  scheduled: 'Agendamento confirmado pelo Sicoob.',
  effective: 'Pagamento confirmado pelo Sicoob.',
};
const formatAmount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const formatDay = day => day.split('-').reverse().join('/');
const tomorrow = () => new Date(Date.parse(ddaTodayKey() + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
const validAuthorization = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

export function createDdaSchedulingDialog({ document: doc, host, request, device, onResult, onClose }) {
  let current = null;
  const make = (tag, className, text) => {
    const element = doc.createElement(tag);
    element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  const button = (label, marker) => {
    const element = make('button', 'gallery-record-dialog-button', label);
    element.type = 'button';
    if (marker) element.setAttribute(marker, '');
    return element;
  };

  function close(force = false) {
    if (!current || (current.busy && !force)) return;
    const entry = current;
    current = null;
    entry.abort.abort();
    clearTimeout(entry.timeout);
    entry.overlay.remove();
    for (const [node, inert] of entry.background) node.inert = inert;
    if (!host.hidden && host.isConnected) {
      const target = entry.trigger.isConnected ? entry.trigger
        : host.querySelector('[data-dda-schedule="' + entry.itemId + '"]');
      (target || host).focus({ preventScroll: true });
    }
    onClose?.();
  }

  function show({ itemId, key, due, existing }, trigger) {
    if (current || host.hidden || !host.isConnected) return;
    const overlay = make('div', 'gallery-record-overlay dda-payment-overlay');
    const dialog = make('section', 'gallery-record-dialog dda-payment-dialog dda-schedule-dialog');
    dialog.dataset.ddaScheduleDialog = '';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Agendar pagamento de boleto');
    dialog.tabIndex = -1;
    const title = make('h2', '', 'Agendar pagamento');
    const label = make('label', 'dda-schedule-date', 'Data do pagamento');
    const input = make('input', '');
    input.type = 'date';
    input.required = true;
    input.min = tomorrow();
    if (!existing && due) {
      const paymentDate = new Date(due + 'T00:00:00Z');
      const weekday = paymentDate.getUTCDay();
      if (weekday === 0 || weekday === 6) {
        paymentDate.setUTCDate(paymentDate.getUTCDate() + (weekday === 6 ? 2 : 1));
      }
      const suggestedDay = paymentDate.toISOString().slice(0, 10);
      if (suggestedDay >= input.min) input.value = suggestedDay;
    }
    label.append(input);
    const enrollmentLabel = make('label', 'dda-schedule-date', 'Código de cadastro');
    enrollmentLabel.hidden = true;
    const enrollmentCode = make('input', '');
    enrollmentCode.type = 'password';
    enrollmentCode.autocomplete = 'off';
    enrollmentCode.spellcheck = false;
    enrollmentCode.required = true;
    enrollmentCode.pattern = '[a-fA-F0-9]{64}';
    enrollmentCode.maxLength = 64;
    enrollmentLabel.append(enrollmentCode);
    const summary = make('p', 'dda-payment-summary');
    summary.hidden = true;
    const feedback = make('p', 'dda-payment-feedback');
    feedback.setAttribute('role', 'status');
    const actions = make('div', 'gallery-record-dialog-buttons');
    const cancel = button('Voltar');
    cancel.addEventListener('click', () => close(entry.authenticating));
    const next = button('Conferir boleto', 'data-dda-schedule-next');
    const signIn = button('Autenticar na Microsoft', 'data-dda-schedule-sign-in');
    const enroll = button('Cadastrar este celular', 'data-dda-device-enroll');
    const confirm = button('Confirmar agendamento', 'data-dda-schedule-confirm');
    confirm.classList.add('dda-payment-yes');
    const change = button('Alterar data');
    const check = button('Consultar situação');
    const finish = button('Finalizar');
    finish.classList.add('dda-payment-yes');
    finish.addEventListener('click', () => close());
    actions.append(cancel);
    dialog.append(title, label, enrollmentLabel, summary, feedback, actions);
    overlay.append(dialog);
    const background = [...host.children].map(node => [node, node.inert === true]);
    for (const [node] of background) node.inert = true;
    host.append(overlay);
    const entry = current = { itemId, overlay, trigger, background, abort: new AbortController(), timeout: null, busy: false };
    let quoteId = null;
    let authorization = null;
    let challenge = null;
    let mobileAuthorized = false;
    let awaitingPhone = false;
    let approvalReason = '';

    function clearReview() {
      quoteId = null;
      awaitingPhone = false;
      approvalReason = '';
      feedback.textContent = '';
      feedback.setAttribute('role', 'status');
      summary.hidden = true;
      label.hidden = false;
      input.disabled = false;
      actions.replaceChildren(cancel, next);
      input.focus();
    }

    function showAuthentication() {
      title.textContent = 'Autenticação Microsoft';
      label.hidden = true;
      enrollmentLabel.hidden = true;
      summary.hidden = true;
      actions.replaceChildren(cancel, signIn);
    }

    function startAuthentication() {
      showAuthentication();
      authenticate();
    }

    function showQuote(result, day) {
      if (result.status !== 'quoted' || result.date !== day || !/^\d{4}-\d{2}-\d{2}$/.test(day)
        || !Number.isSafeInteger(result.amountCents) || result.amountCents <= 0
        || typeof result.beneficiary !== 'string' || !result.beneficiary.trim()) {
        throw new Error('O Sicoob retornou uma conferência incompleta.');
      }
      label.hidden = true;
      const amount = formatAmount.format(result.amountCents / 100);
      const formattedDate = formatDay(day);
      summary.textContent = result.beneficiary + '\n' + amount + ' · ' + formattedDate;
      summary.hidden = false;
      const promptBeneficiary = result.beneficiary.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').slice(0, 120);
      approvalReason = promptBeneficiary + ' · ' + amount + ' · ' + formattedDate;
      quoteId = result.canConfirm && validAuthorization(result.quoteId) ? result.quoteId : null;
      awaitingPhone = Boolean(quoteId && (device === 'desktop' || (device === 'native' && !mobileAuthorized)));
      title.textContent = awaitingPhone ? 'Aguardando aprovação no celular' : 'Agendar pagamento';
      feedback.textContent = awaitingPhone
        ? 'Abra este mesmo boleto no aplicativo do celular autorizado para aprovar.'
        : quoteId ? '' : 'O Sicoob ainda precisa liberar a inclusão de pagamentos para esta conta.';
      actions.replaceChildren(cancel, change, ...(quoteId ? [awaitingPhone ? check : confirm] : []));
      if (mobileAuthorized && quoteId) confirm.focus();
    }

    function showResult(result) {
      if (result.itemId !== itemId || result.key !== key || !messages[result.status]) {
        throw new Error('O Sicoob não confirmou a situação deste boleto.');
      }
      const bankDate = /^\d{4}-\d{2}-\d{2}$/.test(result.date || '') ? result.date : '';
      const differentOrder = bankDate && input.value && bankDate !== input.value;
      if (bankDate && (differentOrder || !input.value)) {
        summary.textContent = 'Data da ordem ' + formatDay(bankDate);
        summary.hidden = false;
      }
      label.hidden = true;
      feedback.setAttribute('role', 'status');
      feedback.textContent = differentOrder && result.status === 'scheduled'
        ? 'Este boleto já estava agendado para a data exibida.' : messages[result.status];
      const success = result.status === 'scheduled' || result.status === 'effective';
      feedback.classList.toggle('dda-payment-success', success);
      if (success) {
        title.textContent = result.status === 'scheduled' ? 'Pagamento agendado' : 'Pagamento confirmado';
        actions.replaceChildren(finish);
        finish.focus();
      } else {
        title.textContent = 'Situação do agendamento';
        const canCheck = result.status === 'pending' || result.status === 'approval';
        actions.replaceChildren(cancel, ...(canCheck ? [check] : []));
      }
      onResult(result);
    }

    async function run(action, payload, message, apply) {
      if (entry.busy || current !== entry) return;
      entry.busy = true;
      entry.authenticating = action === 'authenticate';
      const locked = [input, enrollmentCode, ...(entry.authenticating ? [] : [cancel]), signIn, enroll, next, change, confirm, check]
        .filter(control => !control.disabled);
      for (const control of locked) control.disabled = true;
      feedback.setAttribute('role', 'status');
      feedback.textContent = message;
      const requestController = new AbortController();
      const stop = () => requestController.abort();
      entry.abort.signal.addEventListener('abort', stop, { once: true });
      try {
        const deadline = new Promise((_, reject) => {
          const timeout = entry.authenticating || action === 'device_enroll' ? 300_000
            : action === 'confirm' && device === 'native' ? 90_000 : 45_000;
          entry.timeout = setTimeout(() => { stop(); reject(new Error('Tempo de consulta excedido.')); }, timeout);
        });
        const result = await Promise.race([request(action, payload, { signal: requestController.signal }), deadline]);
        if (current === entry && !host.hidden) apply(result);
      } catch (error) {
        if (current === entry && !host.hidden) {
          feedback.setAttribute('role', 'alert');
          const uncertain = action === 'confirm' && (!error?.status || error.status >= 500);
          feedback.textContent = uncertain
            ? 'A confirmação ficou pendente. Use Consultar situação para acompanhar a ordem.'
            : (error?.message || 'Não foi possível consultar o boleto. Tente novamente.');
          if (uncertain) {
            label.hidden = true;
            actions.replaceChildren(cancel, check);
            onResult({ itemId, key, date: input.value, status: 'pending' });
          }
          if (action === 'authenticate' && (error?.status === 403 || error?.status === 400)) challenge = null;
          if (error?.status === 403 && (action === 'quote' || action === 'confirm')) {
            authorization = challenge = quoteId = null;
            showAuthentication();
          }
        }
      } finally {
        clearTimeout(entry.timeout);
        entry.abort.signal.removeEventListener('abort', stop);
        entry.busy = false;
        entry.authenticating = false;
        for (const control of locked) control.disabled = false;
        if (current === entry && !dialog.contains(doc.activeElement)) {
          (dialog.querySelector('button:not(:disabled)') || dialog).focus();
        }
      }
    }

    function loadPendingQuote() {
      void run('pending_quote', { itemId, key }, 'Buscando conferência pendente…', result => {
        if (result.status === 'none') {
          queueMicrotask(() => { if (current === entry) startAuthentication(); });
          return;
        }
        input.value = result.date;
        showQuote(result, input.value);
      });
    }

    function checkDevice() {
      title.textContent = 'Agendar pagamento';
      label.hidden = true;
      actions.replaceChildren(cancel);
      void run('device_status', {}, 'Verificando autorização deste celular…', result => {
        if (result.status === 'device_authorized') {
          mobileAuthorized = true;
          queueMicrotask(() => { if (current === entry) loadPendingQuote(); });
        } else if (result.status === 'device_enrollment_available') {
          title.textContent = 'Cadastrar celular para agendamentos';
          enrollmentLabel.hidden = false;
          feedback.textContent = 'Digite o código de cadastro e confirme com a biometria do aparelho.';
          actions.replaceChildren(cancel, enroll);
        } else if (result.status === 'device_unavailable') {
          queueMicrotask(() => { if (current === entry) startAuthentication(); });
        } else {
          throw new Error('O servidor não confirmou a autorização deste celular.');
        }
      });
    }

    function authenticate() {
      if (!challenge) {
        void run('challenge', { itemId, key }, 'Preparando autenticação Microsoft…', result => {
          if (result.status !== 'challenge' || !validAuthorization(result.authorization) || !validAuthorization(result.nonce)) {
            throw new Error('A autenticação Microsoft está indisponível. Tente novamente.');
          }
          challenge = { authorization: result.authorization, nonce: result.nonce };
          // Start after run() has released the controls and its request deadline.
          queueMicrotask(() => { if (current === entry) authenticate(); });
        });
        return;
      }
      void run('authenticate', challenge, 'Aguardando autenticação Microsoft…', result => {
        if (result.status !== 'authorized' || result.authorization !== challenge.authorization) {
          throw new Error('A Microsoft não confirmou a autenticação. Tente novamente.');
        }
        authorization = result.authorization;
        title.textContent = 'Agendar pagamento';
        input.min = tomorrow();
        if (input.value && input.value < input.min) input.value = '';
        clearReview();
      });
    }

    function futureDay() {
      input.min = tomorrow();
      if (input.value && input.value < input.min) {
        clearReview();
        feedback.setAttribute('role', 'alert');
        feedback.textContent = 'Escolha uma data futura, a partir de amanhã no horário de Brasília.';
        input.reportValidity();
        return false;
      }
      return input.reportValidity();
    }

    signIn.addEventListener('click', authenticate);
    enroll.addEventListener('click', () => {
      if (!enrollmentCode.reportValidity()) return;
      const code = enrollmentCode.value.toLowerCase();
      enrollmentCode.value = '';
      void run('device_enroll', { code }, 'Aguardando confirmação biométrica…', result => {
        if (result.status !== 'device_authorized') throw new Error('O servidor não confirmou o cadastro do celular.');
        enrollmentLabel.hidden = true;
        mobileAuthorized = true;
        queueMicrotask(() => { if (current === entry) loadPendingQuote(); });
      });
    });
    next.addEventListener('click', () => {
      if (!authorization || !futureDay()) return;
      const day = input.value;
      void run('quote', { itemId, key, date: day, authorization }, 'Consultando boleto no Sicoob…', result => showQuote(result, day));
    });
    confirm.addEventListener('click', () => {
      if (quoteId && !awaitingPhone && futureDay()) {
        const payload = device === 'native' ? { quoteId, reason: approvalReason } : { quoteId };
        void run('confirm', payload, device === 'native'
          ? 'Aguardando aprovação biométrica…' : 'Enviando agendamento ao Sicoob…', showResult);
      }
    });
    function checkStatus() {
      void run('status', { itemId, key }, 'Consultando situação no Sicoob…', result => {
        if (awaitingPhone && result.status === 'none') {
          feedback.textContent = 'Abra este mesmo boleto no aplicativo do celular autorizado para aprovar.';
          return;
        }
        showResult(result);
      });
    }
    check.addEventListener('click', checkStatus);
    change.addEventListener('click', () => {
      clearReview();
      if (!authorization) startAuthentication();
    });
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(entry.authenticating);
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        const controls = [...dialog.querySelectorAll('button:not(:disabled), label:not([hidden]) input:not(:disabled)')];
        const index = controls.indexOf(doc.activeElement);
        (controls[(index < 0 ? (event.shiftKey ? controls.length - 1 : 0)
          : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length)] || dialog).focus();
      }
    });
    if (existing?.status === 'scheduled') {
      title.textContent = 'Situação do agendamento';
      label.hidden = true;
      actions.replaceChildren(cancel, check);
      dialog.focus();
      checkStatus();
    } else if (existing) {
      showResult(existing);
      (check.isConnected ? check : actions.firstElementChild).focus();
    } else {
      dialog.focus();
      if (device === 'native') checkDevice();
      else startAuthentication();
    }
  }

  return { get isOpen() { return current !== null; }, show, dismiss: close, close: () => close(true) };
}

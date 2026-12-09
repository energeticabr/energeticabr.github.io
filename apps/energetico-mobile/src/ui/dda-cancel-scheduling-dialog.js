const validReference = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

export function createDdaCancelSchedulingDialog({ document: doc, host, request, onResult, onClose, resolveReturnFocus }) {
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
    element.setAttribute(marker, '');
    return element;
  };

  function close() {
    if (!current) return;
    const { abort, overlay, background, trigger } = current;
    current = null;
    abort.abort();
    overlay.remove();
    for (const [node, inert] of background) node.inert = inert;
    if (!host.hidden && host.isConnected) resolveReturnFocus(trigger).focus({ preventScroll: true });
    onClose();
  }

  function show({ itemId, key, summary, receipt }, trigger) {
    if (current || host.hidden || !host.isConnected) return;
    const orderId = receipt?.orderId;
    const hasOrder = typeof request === 'function' && Number.isSafeInteger(itemId) && itemId > 0 &&
      validReference(orderId) && /^[a-f0-9]{64}$/.test(key);
    const target = { itemId, key, orderId };
    const overlay = make('div', 'gallery-record-overlay dda-payment-overlay');
    const dialog = make('section', 'gallery-record-dialog dda-payment-dialog');
    dialog.dataset.ddaCancelDialog = '';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Cancelar agendamento?');
    dialog.tabIndex = -1;
    const feedback = make('p', 'dda-payment-feedback');
    feedback.setAttribute('role', 'status');
    const actions = make('div', 'gallery-record-dialog-buttons');
    const back = button('Voltar', 'data-dda-cancel-close');
    const confirm = button('Cancelar agendamento', 'data-dda-cancel-confirm');
    const check = button('Consultar situação', 'data-dda-cancel-check');
    actions.append(back);
    dialog.append(make('h2', '', 'Cancelar agendamento?'), make('p', 'dda-payment-summary', summary), feedback, actions);
    overlay.append(dialog);
    const background = [...host.children].map(node => [node, node.inert === true]);
    for (const [node] of background) node.inert = true;
    const entry = current = { abort: new AbortController(), overlay, background, trigger, busy: false };
    host.append(overlay);
    let challenge = null;

    function showPending() {
      feedback.textContent = 'O Sicoob ainda não confirmou o cancelamento. Consulte a situação para acompanhar.';
      actions.replaceChildren(back, check);
    }

    function showResult(result) {
      if (result?.itemId !== itemId || result.key !== key || result.orderId !== orderId ||
        !['scheduled', 'cancel_pending', 'cancelled', 'effective', 'rejected'].includes(result.status)) {
        throw new Error('O servidor não confirmou a situação deste agendamento.');
      }
      onResult(result);
      if (result.status === 'cancel_pending') {
        showPending();
      } else if (result.status !== 'scheduled') {
        feedback.textContent = {
          cancelled: 'O Sicoob confirmou o cancelamento do agendamento.',
          effective: 'O Sicoob confirmou que o pagamento já foi efetivado.',
          rejected: 'O Sicoob confirmou que o agendamento foi rejeitado.',
        }[result.status];
        back.textContent = 'Fechar';
        actions.replaceChildren(back);
      } else {
        feedback.setAttribute('role', 'alert');
        feedback.textContent = result.message || 'O agendamento continua ativo no Sicoob.';
        actions.replaceChildren(back, confirm);
      }
    }

    async function send(action, payload, timeout = 45_000) {
      const { signal } = entry.abort;
      signal.throwIfAborted();
      const transport = new AbortController();
      let timer, stop;
      const interrupted = new Promise((_, reject) => {
        stop = () => { transport.abort(); reject(signal.reason); };
        signal.addEventListener('abort', stop, { once: true });
        timer = setTimeout(() => {
          transport.abort();
          reject(new Error('Tempo de consulta excedido.'));
        }, timeout);
      });
      try {
        return await Promise.race([request(action, payload, { signal: transport.signal }), interrupted]);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      }
    }

    async function run(checkOnly) {
      if (entry.busy || current !== entry || !hasOrder) return;
      entry.busy = true;
      const controls = [back, confirm, check];
      for (const control of controls) control.disabled = true;
      dialog.focus();
      feedback.setAttribute('role', 'status');
      feedback.textContent = checkOnly ? 'Consultando o Sicoob…' : 'Autenticando na Microsoft…';
      let sent = false;
      try {
        let result;
        if (checkOnly) {
          result = await send('status', target);
        } else {
          if (!challenge) {
            const prepared = await send('challenge', target);
            if (prepared?.status !== 'challenge' || !validReference(prepared.authorization) || !validReference(prepared.nonce)) {
              throw new Error('O servidor não iniciou a autenticação para este agendamento.');
            }
            challenge = { authorization: prepared.authorization, nonce: prepared.nonce };
          }
          const { authorization } = challenge;
          const authenticated = await send('authenticate', challenge, 300_000);
          if (authenticated?.status !== 'authorized' || authenticated.authorization !== authorization) {
            throw new Error('A Microsoft não confirmou a autenticação. Tente novamente.');
          }
          challenge = null;
          confirm.textContent = 'Cancelar agendamento';
          feedback.textContent = 'Solicitando o cancelamento ao Sicoob…';
          entry.abort.signal.throwIfAborted();
          sent = true;
          result = await send('cancel', { ...target, authorization });
        }
        if (current === entry) showResult(result);
      } catch (error) {
        if (current !== entry) return;
        if (error?.code === 'AUTH_POPUP_BLOCKED' && challenge) {
          confirm.textContent = 'Autenticar na Microsoft';
        } else {
          challenge = null;
          confirm.textContent = 'Cancelar agendamento';
        }
        if (sent && (!error?.status || error.status >= 500 || error.status === 408)) {
          onResult({ ...receipt, status: 'cancel_pending' });
          showPending();
        } else {
          feedback.setAttribute('role', 'alert');
          feedback.textContent = error?.message || 'Não foi possível consultar o Sicoob. Tente novamente.';
        }
      } finally {
        entry.busy = false;
        for (const control of controls) control.disabled = false;
        if (current === entry) back.focus({ preventScroll: true });
      }
    }

    if (!hasOrder) {
      feedback.textContent = 'Este agendamento não pôde ser identificado no Energético. Para cancelar, use o Sicoobnet Empresarial.';
    } else if (receipt.status === 'cancel_pending') {
      showPending();
    } else {
      actions.append(confirm);
    }
    confirm.addEventListener('click', () => void run(false));
    check.addEventListener('click', () => void run(true));
    back.addEventListener('click', close);
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!entry.busy) close();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        const other = actions.lastElementChild;
        (entry.busy ? dialog : doc.activeElement === back ? other : back).focus();
      }
    });
    back.focus({ preventScroll: true });
  }

  return { show, close, get isOpen() { return current !== null; } };
}

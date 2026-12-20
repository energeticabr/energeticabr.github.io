export function openCodexAgentView({ document: doc, request, onClose }) {
  const make = (tag, text, className) => {
    const element = doc.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const dialog = make('dialog', '', 'codex-agent-dialog');
  dialog.setAttribute('aria-label', 'Codex');
  const header = make('header', '', 'codex-agent-header');
  const back = make('button', '← Voltar');
  const heading = make('h2', 'Codex');
  const newChat = make('button', '+ Nova conversa');
  back.type = newChat.type = 'button';
  header.append(back, heading, newChat);
  const controls = make('div', '', 'codex-agent-controls');
  const history = make('select');
  history.setAttribute('aria-label', 'Conversas Codex');
  const refresh = make('button', 'Atualizar');
  refresh.type = 'button';
  controls.append(history, refresh);
  const messages = make('section', '', 'codex-agent-messages');
  messages.setAttribute('aria-label', 'Mensagens da conversa');
  const status = make('p', '', 'codex-agent-status');
  status.setAttribute('role', 'status');
  const error = make('p', '', 'codex-agent-error');
  error.setAttribute('role', 'alert');
  const form = make('form', '', 'codex-agent-form');
  const input = make('textarea');
  input.placeholder = 'Digite sua solicitação ao Codex';
  input.setAttribute('aria-label', input.placeholder);
  input.maxLength = 32000;
  input.rows = 3;
  const actions = make('div', '', 'codex-agent-actions');
  const cancel = make('button', 'Interromper');
  cancel.type = 'button';
  const send = make('button', 'Enviar');
  send.type = 'submit';
  actions.append(cancel, send);
  form.append(input, actions);
  dialog.append(header, controls, messages, status, error, form);

  const abort = new AbortController();
  let currentId = '';
  let chats = [];
  let conversation = null;
  let loading = false;
  let closed = false;
  let accessDenied = false;
  let pollTimer;
  let revision = 0;
  let pendingSend = null;
  let awaitingMessage = null;

  const processing = () => conversation?.status === 'in_progress'
    || ['queued', 'in_progress', 'waiting'].includes(conversation?.turnStatus) || Boolean(awaitingMessage);
  const blocked = () => ['failed', 'budget_reached', 'requires_action'].includes(conversation?.status);
  const live = ticket => !closed && ticket === revision;

  function updateControls() {
    history.disabled = loading || accessDenied;
    refresh.disabled = loading || accessDenied;
    newChat.disabled = loading || accessDenied;
    send.disabled = loading || processing() || blocked() || accessDenied || !input.value.trim();
    input.disabled = accessDenied;
    cancel.hidden = !processing();
    cancel.disabled = loading;
    if (processing()) status.textContent = 'Codex trabalhando…';
    else if (conversation?.status === 'budget_reached') status.textContent = 'Limite de créditos atingido nesta conversa.';
    else if (conversation?.status === 'requires_action') status.textContent = 'O agente está aguardando uma ação externa.';
    else if (conversation?.turnStatus === 'cancelled') status.textContent = 'Solicitação interrompida.';
    else status.textContent = loading ? 'Carregando…' : '';
  }

  function renderHistory() {
    const options = [make('option', 'Nova conversa')];
    options[0].value = '';
    for (const chat of chats) {
      const option = make('option', chat.title);
      option.value = chat.id;
      options.push(option);
    }
    history.replaceChildren(...options);
    history.value = currentId;
  }

  function renderMessages() {
    const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 60;
    const rows = (conversation?.messages || []).map(message => {
      const bubble = make('article', '', 'codex-agent-message codex-agent-message--' + message.role);
      const label = make('strong', message.role === 'user' ? 'Você' : 'Codex');
      const text = make('div', message.text, 'codex-agent-message-text');
      bubble.append(label, text);
      return bubble;
    });
    if (!rows.length) {
      rows.push(make('p', 'Pergunte, peça uma análise ou solicite que o Codex escreva e execute código no workspace dele.',
        'codex-agent-empty'));
    }
    messages.replaceChildren(...rows);
    if (nearBottom) messages.scrollTop = messages.scrollHeight;
  }

  function showError(reason) {
    if (reason?.name === 'AbortError') return;
    if (reason?.status === 403) accessDenied = true;
    error.textContent = reason?.message || 'Não foi possível acessar o Codex.';
    updateControls();
  }

  function schedulePoll(ticket) {
    clearTimeout(pollTimer);
    if (live(ticket) && currentId && processing())
      pollTimer = setTimeout(() => void loadConversation(ticket), 3500);
  }

  async function loadConversation(ticket) {
    if (!live(ticket) || !currentId) return;
    try {
      const result = await request('status', { sessionId: currentId }, { signal: abort.signal });
      if (!live(ticket)) return;
      if (awaitingMessage && (result.messages?.some(item => item.role === 'user'
        && !awaitingMessage.previousIds.has(item.id) && item.text === awaitingMessage.text)
        || ['failed', 'budget_reached', 'requires_action'].includes(result.status))) awaitingMessage = null;
      const unconfirmed = awaitingMessage && result.status === 'idle' && Date.now() > awaitingMessage.deadline;
      if (unconfirmed) awaitingMessage = null;
      conversation = result;
      error.textContent = result.turnError || (unconfirmed ? 'A OpenAI ainda não confirmou a mensagem. Atualize a conversa antes de reenviar.'
        : result.status === 'failed' ? 'A conversa falhou. Abra uma nova conversa.' : '');
      renderMessages();
      updateControls();
    } catch (reason) {
      if (live(ticket)) showError(reason);
    } finally {
      schedulePoll(ticket);
    }
  }

  async function loadHistory({ selectLatest = false } = {}) {
    const ticket = ++revision;
    clearTimeout(pollTimer);
    loading = true;
    updateControls();
    try {
      const result = await request('list', {}, { signal: abort.signal });
      if (!live(ticket)) return;
      chats = result.chats || [];
      if (selectLatest && chats.length) currentId = chats[0].id;
      if (currentId && !chats.some(chat => chat.id === currentId) && conversation?.id === currentId)
        chats.unshift(conversation);
      renderHistory();
      await loadConversation(ticket);
    } catch (reason) {
      if (live(ticket)) showError(reason);
    } finally {
      if (live(ticket)) {
        loading = false;
        updateControls();
      }
    }
  }

  async function selectConversation(id) {
    const ticket = ++revision;
    clearTimeout(pollTimer);
    currentId = id;
    conversation = null;
    pendingSend = null;
    awaitingMessage = null;
    input.value = '';
    error.textContent = '';
    loading = Boolean(id);
    renderHistory();
    renderMessages();
    updateControls();
    if (id) await loadConversation(ticket);
    if (!live(ticket)) return;
    loading = false;
    updateControls();
    if (!id) input.focus();
  }

  async function submit(event) {
    event.preventDefault();
    if (send.disabled) return;
    const text = input.value.trim();
    if (!pendingSend || pendingSend.text !== text || pendingSend.sessionId !== currentId)
      pendingSend = { text, sessionId: currentId, requestId: globalThis.crypto.randomUUID() };
    const ticket = ++revision;
    clearTimeout(pollTimer);
    loading = true;
    error.textContent = '';
    updateControls();
    const previousIds = new Set((conversation?.messages || []).map(item => item.id));
    try {
      const result = await request(currentId ? 'send' : 'start', {
        text, requestId: pendingSend.requestId, ...(currentId ? { sessionId: currentId } : {}),
      }, { signal: abort.signal });
      if (!live(ticket)) return;
      currentId = result.id;
      const prior = conversation?.messages || [];
      conversation = { ...result, status: 'in_progress', messages: [...prior, { role: 'user', text }] };
      awaitingMessage = { text, previousIds, deadline: Date.now() + 60_000 };
      if (!chats.some(chat => chat.id === result.id)) chats.unshift(result);
      renderHistory();
      renderMessages();
      if (input.value.trim() === text) input.value = '';
      pendingSend = null;
      await loadConversation(ticket);
    } catch (reason) {
      if (live(ticket)) showError(reason);
    } finally {
      if (live(ticket)) {
        loading = false;
        updateControls();
      }
    }
  }

  async function interrupt() {
    if (!currentId || !processing() || loading) return;
    const ticket = ++revision;
    clearTimeout(pollTimer);
    loading = true;
    updateControls();
    try {
      await request('cancel', { sessionId: currentId }, { signal: abort.signal });
      if (!live(ticket)) return;
      awaitingMessage = null;
      await loadConversation(ticket);
    } catch (reason) {
      if (live(ticket)) showError(reason);
      schedulePoll(ticket);
    } finally {
      if (live(ticket)) {
        loading = false;
        updateControls();
      }
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(pollTimer);
    abort.abort();
    dialog.remove();
    onClose?.();
  }

  back.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  newChat.addEventListener('click', () => void selectConversation(''));
  history.addEventListener('change', () => void selectConversation(history.value));
  refresh.addEventListener('click', () => void loadHistory());
  form.addEventListener('submit', submit);
  input.addEventListener('input', updateControls);
  cancel.addEventListener('click', interrupt);
  doc.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  renderHistory();
  renderMessages();
  updateControls();
  void loadHistory({ selectLatest: true });
  return { close };
}

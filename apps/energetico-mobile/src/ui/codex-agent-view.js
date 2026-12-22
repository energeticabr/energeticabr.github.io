const MODELS = [['gpt-6.3-astra', 'GPT-6.3 Astra'], ['gpt-6.2-sol', 'GPT-6.2 Sol'], ['gpt-6.1-terra', 'GPT-6.1 Terra']];
const EFFORTS = [['low', 'Baixo'], ['medium', 'Médio'], ['high', 'Alto'], ['xhigh', 'Extra alto']];
const usd = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD' });
const ACTIVITY_LABELS = {
  reasoning: ['Analisando…', 'Resumo do raciocínio'],
  command_execution: ['Executando comando', 'Comando executado'],
  web_search_call: ['Pesquisando na web', 'Pesquisa concluída'],
  function_call: ['Executando ferramenta', 'Ferramenta executada'],
  mcp_call: ['Consultando ferramenta', 'Consulta concluída'],
  computer_use_call: ['Operando computador', 'Atividade no computador'],
  create_subagent_call: ['Iniciando agente auxiliar', 'Agente auxiliar iniciado'],
  send_subagent_input_call: ['Enviando tarefa ao agente', 'Tarefa enviada ao agente'],
  wait_for_subagents_call: ['Aguardando agentes auxiliares', 'Espera concluída'],
  resume_subagent_call: ['Retomando agente auxiliar', 'Agente auxiliar retomado'],
  interrupt_subagent_call: ['Interrompendo agente auxiliar', 'Agente auxiliar interrompido'],
  close_subagent_call: ['Encerrando agente auxiliar', 'Agente auxiliar encerrado'],
};

function renderMarkdown(doc, value) {
  const container = doc.createElement('div');
  container.className = 'codex-agent-message-text';
  for (const [index, block] of String(value).split(/\x60\x60\x60/).entries()) {
    if (index % 2) {
      const pre = doc.createElement('pre');
      const code = doc.createElement('code');
      code.textContent = block.replace(/^[\w+-]+\r?\n/, '').trimEnd();
      pre.append(code);
      container.append(pre);
      continue;
    }
    const paragraph = doc.createElement('div');
    for (const part of block.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/)) {
      const bold = part.startsWith('**') && part.endsWith('**');
      const code = part.startsWith('\x60') && part.endsWith('\x60');
      if (bold || code) {
        const element = doc.createElement(bold ? 'strong' : 'code');
        element.textContent = bold ? part.slice(2, -2) : part.slice(1, -1);
        paragraph.append(element);
      } else paragraph.append(doc.createTextNode(part));
    }
    if (block) container.append(paragraph);
  }
  return container;
}

function readFile(doc, file) {
  return new Promise((resolve, reject) => {
    const reader = new doc.defaultView.FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler ' + file.name));
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(',')[1] });
    reader.readAsDataURL(file);
  });
}

const PHOTO_TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heic',
};

function photoType(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  return Object.values(PHOTO_TYPES).includes(file.type) ? file.type
    : Object.hasOwn(PHOTO_TYPES, extension) ? PHOTO_TYPES[extension] : '';
}

function photoSource(mime, data) {
  return Object.values(PHOTO_TYPES).includes(mime) && data ? `data:${mime};base64,${data}` : '';
}

export function openCodexAgentView({ document: doc, request, onClose }) {
  function make(tag, text, className) {
    const element = doc.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function button(text, className) {
    const element = make('button', text, className);
    element.type = 'button';
    return element;
  }
  function choices(element, entries, value) {
    element.replaceChildren(...entries.map(([id, name]) => {
      const option = make('option', name);
      option.value = id;
      return option;
    }));
    element.value = value;
  }
  function select(label, entries, value) {
    const element = make('select');
    element.setAttribute('aria-label', label);
    choices(element, entries, value);
    return element;
  }
  const dialog = make('dialog', '', 'codex-agent-dialog');
  dialog.setAttribute('aria-label', 'Codex');
  const sidebar = make('aside', '', 'codex-agent-sidebar');
  const brand = make('div', '', 'codex-agent-brand');
  brand.append(make('strong', 'Energético'), make('span', 'CODEX'));
  const back = button('← Voltar ao Energético', 'codex-agent-back');
  const newChat = button('+ Nova conversa', 'codex-agent-primary');
  const search = make('input');
  search.type = 'search';
  search.placeholder = 'Pesquisar conversas';
  search.setAttribute('aria-label', search.placeholder);
  const folderHeader = make('div', '', 'codex-agent-folder-header');
  const newFolder = button('+ Pasta');
  folderHeader.append(make('h3', 'Projetos'), newFolder);
  const folderForm = make('form', '', 'codex-agent-folder-form');
  const folderName = make('input');
  folderName.placeholder = 'Nome da pasta';
  folderName.maxLength = 80;
  folderName.setAttribute('aria-label', folderName.placeholder);
  const folderSave = make('button', 'Salvar');
  folderSave.type = 'submit';
  folderForm.append(folderName, folderSave);
  folderForm.hidden = true;
  const history = make('nav', '', 'codex-agent-history');
  history.setAttribute('aria-label', 'Conversas Codex');
  sidebar.append(brand, back, newChat, search, folderHeader, folderForm, history);
  const pane = make('main', '', 'codex-agent-pane');
  const header = make('header', '', 'codex-agent-header');
  const menu = button('☰', 'codex-agent-menu');
  menu.setAttribute('aria-label', 'Conversas e projetos');
  menu.setAttribute('aria-expanded', 'false');
  const heading = make('h2', 'Codex');
  const balance = make('div', '', 'codex-agent-credit');
  const creditText = make('strong', 'Saldo API —');
  const creditDetail = make('small', 'Consultando créditos');
  const creditLink = make('a', 'Saldo oficial');
  creditLink.href = 'https://platform.openai.com/settings/organization/billing/overview';
  creditLink.target = '_blank';
  creditLink.rel = 'noopener noreferrer';
  balance.append(creditText, creditDetail, creditLink);
  const refresh = button('↻', 'codex-agent-refresh');
  refresh.setAttribute('aria-label', 'Atualizar conversas e créditos');
  header.append(menu, heading, balance, refresh);
  const settings = make('div', '', 'codex-agent-settings');
  const model = select('Modelo', MODELS, 'gpt-6.2-sol');
  const effort = select('Nível de raciocínio', EFFORTS, 'medium');
  const environment = select('Ambiente de execução', [['cloud', '☁ Nuvem'], ['local', '▣ Meu computador']], 'cloud');
  const connection = make('span', 'Windows · verificando', 'codex-agent-connection');
  const folder = select('Pasta da conversa', [['', 'Sem pasta']], '');
  settings.append(model, effort, environment, connection, folder);
  const messages = make('section', '', 'codex-agent-messages');
  messages.setAttribute('aria-label', 'Mensagens da conversa');
  const status = make('p', '', 'codex-agent-status');
  status.setAttribute('role', 'status');
  const error = make('p', '', 'codex-agent-error');
  error.setAttribute('role', 'alert');
  const form = make('form', '', 'codex-agent-form');
  const filesList = make('div', '', 'codex-agent-files');
  const input = make('textarea');
  input.placeholder = 'Digite sua solicitação ao Codex';
  input.setAttribute('aria-label', input.placeholder);
  input.maxLength = 32000;
  input.rows = 3;
  const actions = make('div', '', 'codex-agent-actions');
  const fileInput = make('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.hidden = true;
  const attach = button('＋ Anexar');
  const cancel = button('Interromper');
  const send = make('button', 'Enviar ↑', 'codex-agent-primary');
  send.type = 'submit';
  actions.append(fileInput, attach, cancel, send);
  form.append(filesList, input, actions);
  const shade = button('', 'codex-agent-shade');
  shade.setAttribute('aria-label', 'Fechar menu de conversas');
  const photoViewer = make('section', '', 'codex-agent-photo-viewer');
  photoViewer.hidden = true;
  photoViewer.setAttribute('role', 'dialog');
  photoViewer.setAttribute('aria-label', 'Visualizar foto');
  photoViewer.setAttribute('aria-modal', 'true');
  const closePhoto = button('×', 'codex-agent-photo-close');
  closePhoto.setAttribute('aria-label', 'Fechar foto');
  const enlargedPhoto = make('img');
  photoViewer.append(closePhoto, enlargedPhoto);
  pane.append(header, settings, messages, status, error, form);
  dialog.append(sidebar, shade, pane, photoViewer);

  const abort = new AbortController();
  let currentId = '', chats = [], folders = [], conversation = null, files = [];
  let loading = false, closed = false, accessDenied = false, computerOnline = false, freeBalance = null;
  let creditTimer, pollTimer, revision = 0, pendingSend = null, awaitingMessage = null;
  const fileReads = new WeakMap();
  const photoReads = new Map();
  let photoOpener;
  const live = ticket => !closed && ticket === revision;
  const processing = () => conversation?.status === 'in_progress' || Boolean(conversation?.waitingForComputer)
    || ['queued', 'in_progress', 'waiting'].includes(conversation?.turnStatus) || Boolean(awaitingMessage);
  const blocked = () => conversation?.status === 'failed'
    || (conversation?.status === 'budget_reached' && !(freeBalance > 0))
    || (conversation?.status === 'requires_action' && !conversation?.waitingForComputer);

  function setMenu(open) {
    dialog.classList.toggle('codex-agent-menu-open', open);
    menu.setAttribute('aria-expanded', String(open));
  }
  function updateControls() {
    refresh.disabled = newChat.disabled = newFolder.disabled = loading || accessDenied;
    const busy = loading || processing() || accessDenied;
    model.disabled = effort.disabled = folder.disabled = busy;
    environment.disabled = busy || Boolean(currentId);
    send.disabled = busy || blocked() || (!input.value.trim() && !files.length)
      || (environment.value === 'local' && !computerOnline) || freeBalance === 0;
    input.disabled = accessDenied;
    attach.disabled = busy;
    cancel.hidden = !processing();
    cancel.disabled = loading;
    connection.textContent = computerOnline ? '● Windows conectado' : '○ Windows desconectado';
    connection.classList.toggle('is-online', computerOnline);
    if (conversation?.waitingForComputer || (processing() && environment.value === 'local' && !computerOnline))
      status.textContent = 'Aguardando conexão com seu computador…';
    else if (processing()) status.textContent = 'Codex trabalhando…';
    else if (freeBalance === 0) status.textContent = 'Créditos gratuitos esgotados. Aguarde a renovação do Pro.';
    else if (conversation?.status === 'budget_reached') status.textContent = 'Verifique o saldo para continuar.';
    else if (blocked()) status.textContent = 'A conversa requer atenção. Você pode iniciar outra.';
    else if (conversation?.turnStatus === 'cancelled') status.textContent = 'Solicitação interrompida.';
    else status.textContent = loading ? 'Carregando…' : '';
  }
  function updateCredit(result) {
    if (typeof result.computerOnline === 'boolean') computerOnline = result.computerOnline;
    const credit = result.credit;
    if (credit && Number.isFinite(credit.balance)) {
      freeBalance = credit.balance < .01 ? 0 : credit.balance;
      creditText.textContent = usd.format(credit.balance);
      const expires = String(credit.expiresAt || '').split('-').reverse().join('/');
      creditDetail.textContent = `Créditos Pro · estimado · vence ${expires || 'no fim do ciclo'}`;
      balance.title = `Estimativa de gastos OpenAI. Atualização: ${new Date(credit.updatedAt).toLocaleString('pt-BR')}`;
    }
    updateControls();
  }
  async function refreshCredit() {
    if (closed || accessDenied) return;
    try {
      const result = await request('credit', {}, { signal: abort.signal });
      if (!closed) updateCredit(result);
    } catch {
      if (!closed) creditDetail.textContent = 'Consulte o saldo oficial';
    }
  }
  function renderHistory() {
    const query = search.value.toLocaleLowerCase('pt-BR').trim();
    const matching = chats.filter(chat => !query || chat.title.toLocaleLowerCase('pt-BR').includes(query));
    const groups = [...folders, { id: '', name: 'Conversas' }];
    history.replaceChildren(...groups.flatMap(group => {
      const children = matching.filter(chat => (chat.folder || '') === group.id);
      if (!children.length && query) return [];
      const section = make('section', '', 'codex-agent-history-group');
      section.append(make('h4', group.name));
      for (const chat of children) {
        const row = button(chat.title, 'codex-agent-history-row');
        row.title = chat.title;
        row.dataset.sessionId = chat.id;
        row.setAttribute('aria-current', chat.id === currentId ? 'true' : 'false');
        row.classList.toggle('is-running', chat.status === 'in_progress');
        row.disabled = loading;
        row.addEventListener('click', () => { setMenu(false); void selectConversation(chat.id); });
        section.append(row);
      }
      return [section];
    }));
    choices(folder, [['', 'Sem pasta'], ...folders.map(item => [item.id, item.name])],
      currentId ? (chats.find(chat => chat.id === currentId)?.folder || '') : folder.value);
  }
  function renderFiles() {
    filesList.replaceChildren(...files.map((file, index) => {
      const mime = photoType(file);
      const item = mime ? photoCard(file.name, readDraft(file).then(value => photoSource(mime, value.data)))
        : make('span', file.name, 'codex-agent-file');
      const remove = button('×', 'codex-agent-file-remove');
      remove.setAttribute('aria-label', 'Remover ' + file.name);
      remove.addEventListener('click', () => {
        if (loading) return;
        files.splice(index, 1);
        pendingSend = null;
        renderFiles();
        updateControls();
      });
      item.append(remove);
      return item;
    }));
  }
  function readDraft(file) {
    if (!fileReads.has(file)) fileReads.set(file, readFile(doc, file));
    return fileReads.get(file);
  }
  function hidePhoto() {
    if (photoViewer.hidden) return;
    photoViewer.hidden = true;
    enlargedPhoto.removeAttribute('src');
    sidebar.inert = pane.inert = shade.inert = false;
    photoOpener?.focus({ preventScroll: true });
  }
  function photoCard(name, source) {
    const item = make('div', '', 'codex-agent-photo');
    const open = button('', 'codex-agent-photo-open');
    open.setAttribute('aria-label', 'Abrir foto ' + name);
    const image = make('img');
    image.alt = name;
    image.hidden = true;
    const fallback = make('span', name, 'codex-agent-photo-fallback');
    open.append(image, fallback);
    open.disabled = true;
    image.addEventListener('load', () => {
      image.hidden = false;
      fallback.hidden = true;
      open.disabled = false;
    });
    image.addEventListener('error', () => {
      image.hidden = true;
      fallback.hidden = false;
      open.disabled = true;
    });
    Promise.resolve(source).then(src => { if (src && !closed) image.src = src; }).catch(() => {});
    open.addEventListener('click', () => {
      photoOpener = open;
      enlargedPhoto.alt = name;
      enlargedPhoto.src = image.src;
      photoViewer.hidden = false;
      sidebar.inert = pane.inert = shade.inert = true;
      closePhoto.focus();
    });
    item.append(open);
    return item;
  }
  function messagePhoto(file) {
    if (file.data) return photoSource(file.mime, file.data);
    const key = currentId + ':' + file.id;
    if (!photoReads.has(key)) {
      photoReads.set(key, request('attachment', { sessionId: currentId, attachmentId: file.id },
        { signal: abort.signal }).then(result => photoSource(result.mime, result.data)).catch(reason => {
        photoReads.delete(key);
        throw reason;
      }));
    }
    return photoReads.get(key);
  }
  function renderActivity(item, opened) {
    const labels = ACTIVITY_LABELS[item.kind];
    const active = item.status === 'in_progress';
    const failed = item.status === 'failed' || (Number.isInteger(item.exitCode) && item.exitCode !== 0);
    const label = failed ? 'Falha · ' + labels[1]
      : item.status === 'incomplete' ? 'Interrompido · ' + labels[1] : labels[active ? 0 : 1];
    const detail = make('details', '', 'codex-agent-activity');
    detail.dataset.activityId = item.id;
    detail.classList.toggle('is-running', active);
    detail.classList.toggle('is-failed', failed);
    detail.open = opened.has(item.id);
    const heading = make('summary');
    const icon = make('span', active ? '◌' : failed ? '!' : item.kind === 'command_execution' ? '›_' : '•', 'codex-agent-activity-icon');
    icon.setAttribute('aria-hidden', 'true');
    heading.append(icon, make('span', label, 'codex-agent-activity-label'));
    if (item.title) heading.append(make('span', item.title, 'codex-agent-activity-caption'));
    detail.append(heading);
    const body = make('div', '', 'codex-agent-activity-body');
    if (item.detail) body.append(item.kind === 'reasoning' ? renderMarkdown(doc, item.detail) : make('pre', item.detail));
    else if (item.title) body.append(make('div', item.title));
    if (item.cwd) body.append(make('div', 'Pasta de execução · ' + item.cwd, 'codex-agent-activity-meta'));
    if (Number.isInteger(item.exitCode)) body.append(make('div', 'Código de saída · ' + item.exitCode, 'codex-agent-activity-meta'));
    if (Number.isFinite(item.durationMs)) body.append(make('div', 'Duração · ' + (item.durationMs / 1000).toLocaleString('pt-BR') + ' s', 'codex-agent-activity-meta'));
    if (item.output) body.append(make('pre', item.output));
    if (!body.childElementCount) body.append(make('div', active ? 'Em andamento…' : 'Atividade registrada.'));
    detail.append(body);
    return detail;
  }
  function renderMessages() {
    const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
    const scrollTop = messages.scrollTop;
    const opened = new Set([...messages.querySelectorAll('details[open]')].map(row => row.dataset.activityId));
    const focused = doc.activeElement?.closest('details')?.dataset.activityId;
    const rows = (conversation?.timeline || conversation?.messages || []).flatMap(message => {
      if (message.kind) return ACTIVITY_LABELS[message.kind] ? [renderActivity(message, opened)] : [];
      const bubble = make('article', '', 'codex-agent-message codex-agent-message--' + message.role);
      if (message.phase === 'commentary') bubble.classList.add('codex-agent-commentary');
      bubble.append(make('strong', message.role === 'user' ? 'Você' : 'Codex', 'codex-agent-author'));
      if (message.attachments?.length) {
        const attachments = make('div', '', 'codex-agent-files codex-agent-message-files');
        for (const file of message.attachments) {
          attachments.append(file.mime ? photoCard(file.name, messagePhoto(file))
            : make('span', file.name, 'codex-agent-file'));
        }
        bubble.append(attachments);
      }
      bubble.append(renderMarkdown(doc, message.text));
      if (message.role === 'assistant') {
        const copy = button('Copiar', 'codex-agent-copy');
        copy.addEventListener('click', async () => {
          try { await doc.defaultView.navigator.clipboard.writeText(message.text); copy.textContent = 'Copiado'; }
          catch { copy.textContent = 'Selecione o texto'; }
        });
        bubble.append(copy);
      }
      return [bubble];
    });
    if (!rows.length) {
      const empty = make('div', '', 'codex-agent-empty');
      empty.append(make('h2', 'Em que vamos trabalhar?'), make('p', 'Peça uma análise, escreva ou execute código.'));
      rows.push(empty);
    }
    messages.replaceChildren(...rows);
    if (nearBottom) messages.scrollTop = messages.scrollHeight;
    else messages.scrollTop = scrollTop;
    if (focused) rows.find(row => row.dataset.activityId === focused)?.querySelector('summary')?.focus({ preventScroll: true });
  }
  function showError(reason) {
    if (closed || reason?.name === 'AbortError') return;
    if (reason?.status === 403) accessDenied = true;
    error.textContent = reason?.message || 'Não foi possível acessar o Codex.';
    updateControls();
  }
  function schedulePoll(ticket) {
    clearTimeout(pollTimer);
    if (live(ticket) && currentId && processing())
      pollTimer = setTimeout(() => void loadConversation(ticket), 3500);
  }
  async function loadConversation(ticket, applySettings = false) {
    if (!live(ticket) || !currentId) return;
    try {
      const result = await request('status', { sessionId: currentId, includeAttachments: true }, { signal: abort.signal });
      if (!live(ticket)) return;
      if (typeof result.computerOnline === 'boolean') computerOnline = result.computerOnline;
      if (awaitingMessage && (result.messages?.some(item => item.role === 'user'
        && !awaitingMessage.previousIds.has(item.id) && item.text.startsWith(awaitingMessage.text))
        || ['failed', 'budget_reached'].includes(result.status))) awaitingMessage = null;
      const unconfirmed = awaitingMessage && result.status === 'idle' && Date.now() > awaitingMessage.deadline;
      if (unconfirmed) awaitingMessage = null;
      if (awaitingMessage && !result.messages?.some(item => item.role === 'user' && !awaitingMessage.previousIds.has(item.id))) {
        const optimistic = { role: 'user', text: awaitingMessage.text, attachments: awaitingMessage.attachments };
        result.messages = [...(result.messages || []), optimistic];
        if (result.timeline) result.timeline = [...result.timeline, optimistic];
      }
      conversation = result;
      if (applySettings) {
        model.value = result.model || 'gpt-6.2-sol';
        effort.value = result.effort || 'medium';
        environment.value = result.mode || 'cloud';
      }
      heading.textContent = result.title || 'Codex';
      const index = chats.findIndex(chat => chat.id === result.id);
      if (index >= 0) chats[index] = { ...chats[index], ...result };
      error.textContent = result.turnError || (unconfirmed ? 'A OpenAI ainda não confirmou a mensagem. Atualize antes de reenviar.' : '');
      renderMessages();
      renderHistory();
      updateControls();
    } catch (reason) { if (live(ticket)) showError(reason); }
    finally { schedulePoll(ticket); }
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
      folders = result.folders || [];
      updateCredit(result);
      if (selectLatest && chats.length) currentId = chats[0].id;
      if (currentId && !chats.some(chat => chat.id === currentId) && conversation?.id === currentId)
        chats.unshift(conversation);
      renderHistory();
      await loadConversation(ticket, selectLatest);
    } catch (reason) { if (live(ticket)) showError(reason); }
    finally {
      if (live(ticket)) { loading = false; renderHistory(); updateControls(); }
    }
  }
  async function selectConversation(id) {
    const ticket = ++revision;
    clearTimeout(pollTimer);
    currentId = id;
    conversation = pendingSend = awaitingMessage = null;
    hidePhoto();
    photoReads.clear();
    files = [];
    input.value = error.textContent = '';
    heading.textContent = 'Codex';
    loading = Boolean(id);
    renderHistory();
    renderMessages();
    renderFiles();
    updateControls();
    if (id) await loadConversation(ticket, true);
    if (!live(ticket)) return;
    loading = false;
    renderHistory();
    updateControls();
    if (!id) input.focus();
  }
  async function submit(event) {
    event.preventDefault();
    if (send.disabled) return;
    const text = input.value.trim() || 'Analise os anexos enviados.';
    const selected = { model: model.value, effort: effort.value, mode: environment.value, folder: folder.value };
    const signature = JSON.stringify([text, currentId, selected]);
    if (!pendingSend || pendingSend.signature !== signature)
      pendingSend = { signature, requestId: globalThis.crypto.randomUUID() };
    const ticket = ++revision;
    clearTimeout(pollTimer);
    loading = true;
    error.textContent = '';
    updateControls();
    const previousIds = new Set((conversation?.messages || []).map(item => item.id));
    try {
      const attachments = await Promise.all(files.map(readDraft));
      const previews = attachments.map((file, index) => ({ ...file, mime: photoType(files[index]) }));
      if (!live(ticket)) return;
      const result = await request(currentId ? 'send' : 'start', {
        text, requestId: pendingSend.requestId, ...selected, attachments, ...(currentId ? { sessionId: currentId } : {}),
      }, { signal: abort.signal });
      if (!live(ticket)) return;
      currentId = result.id;
      const prior = conversation?.messages || [];
      const optimistic = { role: 'user', text, attachments: previews };
      conversation = { ...result, status: 'in_progress', messages: [...prior, optimistic],
        timeline: [...(conversation?.timeline || prior), optimistic] };
      awaitingMessage = { text, attachments: previews, previousIds, deadline: Date.now() + 60_000 };
      const index = chats.findIndex(chat => chat.id === result.id);
      if (index < 0) chats.unshift(result);
      else chats[index] = result;
      renderHistory();
      renderMessages();
      input.value = '';
      files = [];
      renderFiles();
      pendingSend = null;
      await loadConversation(ticket);
      void refreshCredit();
    } catch (reason) { if (live(ticket)) showError(reason); }
    finally {
      if (live(ticket)) { loading = false; renderHistory(); updateControls(); }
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
    } catch (reason) { if (live(ticket)) showError(reason); schedulePoll(ticket); }
    finally { if (live(ticket)) { loading = false; updateControls(); } }
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(pollTimer);
    clearInterval(creditTimer);
    abort.abort();
    dialog.remove();
    onClose?.();
  }
  back.addEventListener('click', close);
  menu.addEventListener('click', () => setMenu(!dialog.classList.contains('codex-agent-menu-open')));
  shade.addEventListener('click', () => setMenu(false));
  closePhoto.addEventListener('click', hidePhoto);
  photoViewer.addEventListener('click', event => { if (event.target === photoViewer) hidePhoto(); });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!photoViewer.hidden) hidePhoto();
    else close();
  });
  newChat.addEventListener('click', () => { setMenu(false); void selectConversation(''); });
  search.addEventListener('input', renderHistory);
  refresh.addEventListener('click', () => void loadHistory());
  form.addEventListener('submit', submit);
  input.addEventListener('input', updateControls);
  environment.addEventListener('change', updateControls);
  attach.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const proposed = [...files, ...fileInput.files];
    if (proposed.length > 5 || proposed.some(file => file.size > 4 * 1024 * 1024)
      || proposed.reduce((sum, file) => sum + file.size, 0) > 6 * 1024 * 1024) {
      error.textContent = 'Envie até 5 arquivos, 4 MB por arquivo e 6 MB no total.';
    } else {
      files = proposed;
      pendingSend = null;
      error.textContent = '';
    }
    fileInput.value = '';
    renderFiles();
    updateControls();
  });
  newFolder.addEventListener('click', () => {
    folderForm.hidden = !folderForm.hidden;
    if (!folderForm.hidden) folderName.focus();
  });
  folderForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!folderName.value.trim() || loading) return;
    try {
      const created = await request('folder_create', { name: folderName.value.trim() }, { signal: abort.signal });
      if (closed) return;
      if (!folders.some(item => item.id === created.id)) folders.push(created);
      folderName.value = '';
      folderForm.hidden = true;
      renderHistory();
    } catch (reason) { showError(reason); }
  });
  folder.addEventListener('change', async () => {
    if (!currentId || loading) return;
    const sessionId = currentId;
    try {
      const result = await request('move', { sessionId, folder: folder.value }, { signal: abort.signal });
      if (closed) return;
      const index = chats.findIndex(chat => chat.id === sessionId);
      if (index >= 0) chats[index] = { ...chats[index], ...result };
      if (conversation?.id === sessionId) conversation.folder = result.folder;
      renderHistory();
    } catch (reason) { showError(reason); renderHistory(); }
  });
  cancel.addEventListener('click', interrupt);
  doc.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  renderHistory();
  renderMessages();
  updateControls();
  void loadHistory({ selectLatest: true });
  creditTimer = setInterval(() => void refreshCredit(), 30000);
  creditTimer.unref?.();
  return { close };
}

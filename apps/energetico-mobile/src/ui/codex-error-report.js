import { redactDiagnostic } from '../chat/codex-error-diagnostics.js';

const LABEL = 'Solicitar correção codex';
const ALERTS = '[role="alert"], [role="status"], [aria-live="assertive"], [class*="error"], [class*="warning"], [class*="notice"], [data-codex-error], .chat-message--assistant .chat-bubble > p';
const CONTROL = '.codex-repair-control';
const activeReporters = new WeakMap();

function safeText(element, limit) {
  if (!element) return '';
  const copy = element.cloneNode(true);
  copy.querySelectorAll(`${CONTROL}, button, input, select, textarea, [hidden], [aria-hidden="true"]`).forEach(node => node.remove());
  return redactDiagnostic(copy.textContent, limit);
}

function looksLikeError(text) {
  const message = text.replace(/^(?:⚠️?|❌)\s*/u, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // Visual alerts and validation messages also describe normal business states.
  // Recognize an execution failure, including an operation that did not finish.
  return /^(?:(?:erro|falha) ao|nao foi possivel|nao conseguimos|(?:a operacao|a edicao) foi concluida, mas nao foi possivel) (?:abrir|acessar|acompanhar|adicionar|alterar|anexar|aplicar|assinar|atualizar|baixar|buscar|cadastrar|carregar|concluir|conectar|consultar|editar|enviar|excluir|finalizar|gerar|gravar|imprimir|iniciar|obter|postar|processar|recarregar|registrar|remover|renderizar|reproduzir|salvar|sincronizar|submeter|transmitir)\b/.test(message)
    || /^(?:area nao reconhecida|ocorreu um erro|erro inesperado|erro interno|falha temporaria|operacao (?:falhou|nao confirmada)|a conexao foi interrompida|a vm nao (?:confirmou|respondeu|devolveu|retornou)|o (?:energetico|servidor) nao (?:conseguiu iniciar|confirmou|respondeu|devolveu|retornou)|failed to fetch|networkerror|timeout|http(?: error)?\s+5\d\d)\b/.test(message)
    || /^(?:erro|falha) (?:na|no|de|em) (?:abertura|acesso|atualizacao|autenticacao|camera|carregamento|comunicacao|conexao|consulta|envio|execucao|gravacao|inicializacao|operacao|processamento|reproducao|resposta|salvamento|sincronizacao|submissao|transmissao)\b/.test(message)
    || /^(?:erro|falha):\s*(?:nao foi possivel|failed to fetch|http\s+5\d\d)\b/.test(message)
    || /^nao foi possivel confirmar (?:a (?:gravacao|operacao|edicao|exclusao|finalizacao|submissao)|o (?:envio|processamento|salvamento))\b/.test(message);
}

function candidate(element, diagnostics) {
  if (!element?.matches?.(ALERTS) || element.closest(CONTROL) || element.closest('[hidden], [aria-hidden="true"]')) return false;
  if (!['P', 'DIV', 'SPAN', 'SMALL', 'LI', 'SECTION'].includes(element.tagName) || element.closest('[data-codex-business-status]')) return false;
  if (element.closest('dialog:not([open])')) return false;
  const window = element.ownerDocument.defaultView;
  if (window?.getComputedStyle(element).display === 'none') return false;
  const text = safeText(element, 1600);
  if (!text) return false;
  if (element.matches('[data-codex-error]')) return true;
  if (/^(?:o registro foi modificado|a sessão Microsoft precisa ser renovada|aguardando sincronização|não foi possível comparar)\b/iu.test(text)) return false;
  if (looksLikeError(text)) return true;
  const stack = element.dataset.codexStack || element.querySelector('[data-codex-stack]')?.dataset.codexStack || diagnostics?.stackFor(text);
  if (/(?:HTTP:\s*5\d\d\b|Código:\s*NETWORK_(?:UNAVAILABLE|UNCERTAIN)\b)/i.test(stack || '')) return true;
  return diagnostics?.recent().some(entry => entry.message === text
    && (entry.status >= 500 || /^NETWORK_(?:UNAVAILABLE|UNCERTAIN)$/.test(entry.code))) === true;
}

function screenContext(element) {
  const scope = element.closest('dialog, [role="dialog"], [role="region"], section, article, main');
  const heading = scope?.querySelector('h1, h2, h3, [role="heading"]')
    || element.ownerDocument.querySelector('main h1, main h2');
  const location = redactDiagnostic(scope?.getAttribute('aria-label') || safeText(heading, 220), 220);
  const record = element.closest('[data-record-id], [data-item-id], [data-payment-id], [data-launch-id], [data-message-id]');
  const identifiers = {};
  for (const attr of ['data-record-id', 'data-item-id', 'data-payment-id', 'data-launch-id', 'data-message-id']) {
    const value = record?.getAttribute(attr);
    if (value && /^[\w-]{1,100}$/.test(value)) identifiers[attr] = value;
  }
  return { screen: location || 'Energético', record: JSON.stringify(identifiers), component: redactDiagnostic(element.className, 240) };
}

export function installCodexErrorReporting({ document: doc, request, diagnostics, getAccount = () => null,
  getContext = () => ({}), platform = 'web' } = {}) {
  const window = doc?.defaultView;
  if (!doc?.body || !window?.MutationObserver) return { destroy() {} };
  if (activeReporters.has(doc)) return activeReporters.get(doc);
  const controls = new Map(), incidents = new Map();
  const abort = new AbortController();
  let lastAction = null, lastAccount, stopped = false;

  function accountKey() {
    const account = getAccount();
    return account?.homeAccountId || account?.localAccountId || account?.username || null;
  }
  function trackAction(event) {
    const target = event.target?.closest?.('button, a, [role="button"], form, input[type="submit"]');
    if (!target || target.closest(CONTROL)) return;
    lastAction = { at: Date.now(), action: redactDiagnostic(target.dataset.action || target.getAttribute('name') || '', 150),
      label: redactDiagnostic(target.getAttribute('aria-label') || safeText(target, 220), 220) };
  }
  function resetAccount() {
    const next = accountKey();
    if (next === lastAccount) return;
    if (lastAccount !== undefined) { incidents.clear(); diagnostics?.clear(); lastAction = null; }
    lastAccount = next;
  }
  function paint(entry) {
    for (const [element, control] of controls) {
      if (control.entry !== entry || !element.isConnected) continue;
      control.button.disabled = entry.status === 'sending' || entry.status === 'sent';
      control.feedback.textContent = entry.feedback || '';
    }
  }
  async function submit(entry) {
    resetAccount();
    if (entry.account !== accountKey()) {
      entry.feedback = 'A sessão foi alterada. Abra novamente a tela para solicitar a correção.';
      paint(entry); return;
    }
    if (entry.status === 'sending' || entry.status === 'sent') return;
    if (!entry.account || typeof request !== 'function') {
      entry.feedback = 'Entre com sua conta Microsoft para enviar ao Codex.';
      paint(entry); return;
    }
    entry.status = 'sending'; entry.feedback = 'Enviando ao Codex…'; paint(entry);
    try {
      const result = await request({ requestId: entry.id, diagnostic: entry.value }, { signal: abort.signal });
      if (stopped || entry.account !== accountKey()) return;
      if (result?.status !== 'submitted' || typeof result.id !== 'string' || !result.id) throw new Error('O Codex não confirmou o recebimento.');
      entry.status = 'sent'; entry.feedback = `Correção solicitada ao Codex. Referência: ${result.id.slice(-12)}.`;
    } catch (error) {
      if (stopped || entry.account !== accountKey()) return;
      entry.status = 'idle'; entry.feedback = `Não foi possível enviar: ${redactDiagnostic(error?.message || 'Tente novamente.', 300)}`;
    }
    paint(entry);
  }
  function add(element) {
    if (!candidate(element, diagnostics)) return;
    if ([...element.querySelectorAll(ALERTS)].some(child => child !== element && candidate(child, diagnostics))) {
      controls.get(element)?.wrapper.remove(); controls.delete(element); return;
    }
    const message = safeText(element, 1600);
    const context = screenContext(element);
    const old = controls.get(element);
    if (old?.message === message && old.wrapper.isConnected && old.entry.account === accountKey()) return;
    old?.wrapper.remove();
    const now = Date.now();
    const action = lastAction && now - lastAction.at < 120000 ? lastAction : null;
    const flow = getContext()?.activeFlow;
    const value = { ...context, error: message, occurredAt: new Date(now).toISOString(), platform,
      build: new URL(import.meta.url).pathname.split('/').at(-1),
      action: redactDiagnostic([action?.action, action?.label].filter(Boolean).join(' / '), 300),
      flow: redactDiagnostic([flow?.id, flow?.contextId].filter(Boolean).join(' / '), 200),
      stack: redactDiagnostic(element.dataset.codexStack || element.querySelector('[data-codex-stack]')?.dataset.codexStack || diagnostics?.stackFor(message, now), 1800),
      network: diagnostics?.recent(now, action?.at ? action.at - 1000 : now - 30000) || [],
    };
    const key = JSON.stringify([accountKey(), message, context, value.action, value.flow]);
    let entry = incidents.get(key);
    if (!entry || now - entry.at > 10 * 60 * 1000 && entry.status !== 'sending') {
      entry = { id: window.crypto.randomUUID(), at: now, account: accountKey(), value, status: 'idle', feedback: '' };
      incidents.set(key, entry);
    }
    const wrapper = doc.createElement('span'); wrapper.className = 'codex-repair-control';
    const button = doc.createElement('button'); button.type = 'button'; button.className = 'codex-repair-button'; button.textContent = LABEL;
    const feedback = doc.createElement('span'); feedback.className = 'codex-repair-feedback'; feedback.setAttribute('role', 'status');
    button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); void submit(entry); });
    wrapper.append(button, feedback);
    element.append(wrapper);
    controls.set(element, { wrapper, button, feedback, entry, message });
    paint(entry);
  }
  function refresh() {
    if (stopped) return;
    resetAccount();
    for (const [element, control] of controls) {
      if (!candidate(element, diagnostics) || !element.isConnected) { control.wrapper.remove(); controls.delete(element); }
    }
    const now = Date.now();
    for (const [key, entry] of incidents) if (now - entry.at > 600000 && entry.status !== 'sending') incidents.delete(key);
    doc.body.querySelectorAll(ALERTS).forEach(add);
  }
  function unexpectedError(error) {
    if (!error || error.name === 'AbortError' || stopped) return;
    let notice = doc.querySelector('[data-codex-unexpected]');
    if (!notice) {
      notice = doc.createElement('p'); notice.className = 'error-banner codex-unexpected-error';
      notice.dataset.codexUnexpected = ''; notice.dataset.codexError = ''; notice.setAttribute('role', 'alert');
      (doc.querySelector('#app') || doc.body).append(notice);
    }
    notice.dataset.codexStack = redactDiagnostic(error.stack, 1800);
    notice.textContent = `O Energético encontrou um erro inesperado. ${redactDiagnostic(error.message || error, 500)}`;
    refresh();
  }
  const handleError = event => unexpectedError(event.error);
  const handleRejection = event => unexpectedError(event.reason);
  function touchesAlert(node) {
    const element = node.nodeType === 1 ? node : node.parentElement;
    return element && !element.closest(CONTROL)
      && (element.closest(ALERTS) || element.querySelector(ALERTS));
  }
  const observer = new window.MutationObserver(records => {
    if (records.some(record => {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (target?.closest(CONTROL)) return false;
      const changed = [...record.addedNodes, ...record.removedNodes];
      if (changed.length && changed.every(node => node.nodeType === 1 && node.matches(CONTROL))) return false;
      return touchesAlert(record.target) || changed.some(touchesAlert) || controls.has(target);
    })) refresh();
  });
  observer.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['class', 'hidden', 'role', 'aria-hidden', 'open', 'style', 'data-codex-error', 'data-codex-stack', 'data-codex-business-status'] });
  doc.addEventListener('click', trackAction, true);
  doc.addEventListener('submit', trackAction, true);
  window.addEventListener('error', handleError);
  window.addEventListener('unhandledrejection', handleRejection);
  refresh();
  const reporter = { destroy() {
    if (stopped) return;
    stopped = true; abort.abort(); observer.disconnect();
    doc.removeEventListener('click', trackAction, true); doc.removeEventListener('submit', trackAction, true);
    window.removeEventListener('error', handleError); window.removeEventListener('unhandledrejection', handleRejection);
    for (const control of controls.values()) control.wrapper.remove();
    controls.clear(); incidents.clear(); diagnostics?.clear();
    activeReporters.delete(doc);
  } };
  activeReporters.set(doc, reporter);
  return reporter;
}

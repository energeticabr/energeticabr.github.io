export function createAssistantDialog(ask) {
  const conversation = crypto.randomUUID();
  const dialog = document.createElement('dialog');
  dialog.className = 'assistant-popup';
  dialog.setAttribute('aria-label', 'ChatGPT');
  dialog.innerHTML = `
    <header><strong>ChatGPT</strong><button type="button" aria-label="Fechar">×</button></header>
    <div role="log" aria-live="polite"><p>O que você quer saber sobre os dados do Energético?</p></div>
    <form>
      <textarea rows="2" maxlength="4000" aria-label="Pergunta" placeholder="Digite sua pergunta…" required></textarea>
      <button type="submit">Enviar</button>
    </form>`;
  document.body.append(dialog);
  const log = dialog.querySelector('[role=log]');
  const form = dialog.querySelector('form');
  const field = form.querySelector('textarea');
  const send = form.querySelector('button');
  const controller = new AbortController();
  dialog.querySelector('header button').onclick = () => dialog.close();

  function message(content, role) {
    const bubble = document.createElement('p');
    bubble.className = role;
    bubble.textContent = content;
    log.append(bubble);
    log.scrollTop = log.scrollHeight;
    return bubble;
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const question = field.value.trim();
    if (!question || send.disabled) return;
    send.disabled = true;
    field.value = '';
    const sent = message(question, 'question');
    const reply = message('Consultando…', 'answer');
    try {
      reply.textContent = await ask(question, conversation, controller.signal);
    } catch (error) {
      sent.remove();
      reply.textContent = error.message || 'Não foi possível consultar agora.';
      field.value = question + (field.value ? '\n' + field.value : '');
    } finally {
      send.disabled = false;
      log.scrollTop = log.scrollHeight;
    }
  };
  field.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.pointerType !== 'touch'
        && matchMedia('(pointer:fine)').matches) {
      event.preventDefault();
      form.requestSubmit();
    }
  };

  return {
    open() {
      dialog.showModal();
      log.scrollTop = log.scrollHeight;
      field.focus();
    },
    dispose() {
      controller.abort();
      dialog.close();
      dialog.remove();
    },
  };
}

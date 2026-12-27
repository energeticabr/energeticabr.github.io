const photo = /\b(?:foto|imagem)\b/i;

export function previousPhoto(question) {
  return photo.test(question) && question.toLowerCase().split(/[\s,.!?]+/).every(word =>
    /^(?:por|favor|me|isso|agora|pode|como|em|uma|a|quero|mande|manda|mandar|envie|envia|enviar|gere|gerar|faça|tudo|resposta|anterior|da|última|lista|foto|imagem)?$/u.test(word));
}

export function directAnswer(question, answer) {
  const lines = answer.replace(/\*\*|__/g, '').trim().split(/\r?\n/);
  if (/\b(?:quais|liste|nomes?)\b/i.test(question) && /\bprodutos?\b/i.test(question)
      && !/\b(?:ids?|datas?|valores?|pre[cç]os?|quantidades?|detalhes?|saldos?|custos?|totais|total|quanto|quando|por produto)\b/i.test(question)) {
    const header = lines.findIndex(line => /\|\s*produto\s*\|/i.test(line));
    if (header >= 0) {
      const column = lines[header].split('|').findIndex(cell => /^produto$/i.test(cell.trim()));
      const names = new Set();
      for (const row of lines.slice(header + 1)) {
        if (!row.includes('|')) break;
        const name = row.split('|')[column]?.trim();
        if (name && !/^[-: ]+$/.test(name)) names.add(name);
      }
      if (names.size) return [...names].join('\n');
    }
  }
  return lines.filter(line => !/^\s*\|?[-: |]+\|[-: |]+$/.test(line))
    .map(line => line.trim().replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' · ')).join('\n');
}

function showImages(reply, answer) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '500 38px sans-serif';
  ctx.font = font;
  const rows = [];
  for (const line of answer.split('\n')) {
    let row = '';
    for (const word of line.split(/\s+/)) {
      if (row && ctx.measureText(row + ' ' + word).width > 976) {
        rows.push(row);
        row = '';
      }
      row = row ? row + ' ' + word : word;
    }
    rows.push(row);
  }
  const pages = document.createDocumentFragment();
  for (let start = 0; start < rows.length; start += 32) {
    const page = rows.slice(start, start + 32);
    canvas.width = 1080;
    canvas.height = 160 + page.length * 58;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#075465';
    ctx.fillRect(0, 0, canvas.width, 100);
    ctx.fillStyle = 'white';
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText('Energético', 52, 66);
    ctx.fillStyle = '#102f39';
    ctx.font = font;
    page.forEach((row, i) => ctx.fillText(row, 52, 170 + i * 58, 976));
    const link = document.createElement('a');
    const image = document.createElement('img');
    image.alt = page.join('\n');
    image.style.cssText = 'display:block;width:100%;margin-bottom:6px';
    link.href = image.src = canvas.toDataURL('image/png');
    link.download = 'Energetico-' + (start / 32 + 1) + '.png';
    link.append(image, 'Salvar imagem');
    pages.append(link);
  }
  reply.replaceChildren(pages);
}

export function createAssistantDialog(ask) {
  let previous = '';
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
      const reuse = previous && previousPhoto(question);
      if (!reuse) {
        const prompt = question + '\nResponda diretamente em texto simples, só com os campos pedidos, sem sugestões extras. ' +
          'Em listas, um item por linha.' + (/\bprodutos?\b/i.test(question)
            ? ' Para perguntas sobre quais produtos foram lançados, informe só os nomes distintos salvo pedido de outros campos.' : '');
        const answer = await ask(prompt.length <= 4000 ? prompt : question, conversation, controller.signal);
        previous = directAnswer(question, answer);
      }
      reply.textContent = previous;
      if (reuse || (previous.includes('\n') && !/\bem texto\b/i.test(question))
          || /\b(?:em|como)\s+(?:uma\s+)?(?:foto|imagem)\b/i.test(question)) {
        try {
          showImages(reply, previous);
        } catch {
          reply.append('\nNão consegui gerar a imagem.');
        }
      }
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

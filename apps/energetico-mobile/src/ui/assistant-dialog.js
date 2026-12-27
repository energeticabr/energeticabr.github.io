import { tableImages, tableSections } from './assistant-table.js';

const photo = /\b(?:foto|imagem)\b/i;
const textOnly = /\b(?:em texto|sem (?:imagem|imagens|foto|fotos|tabela)|para copiar)\b/i;
const tableRequest = /\b(?:tabelas?|pdf)\b/i;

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

function imagePreview(source, label, openImage) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'assistant-image-preview';
  const image = document.createElement('img');
  image.src = source;
  image.alt = '';
  image.loading = 'lazy';
  button.append(image, 'Abrir ' + label);
  button.onclick = () => openImage(source, label);
  return button;
}

function showTables(reply, sections, openImage) {
  const pages = document.createDocumentFragment();
  let page = 0;
  for (const section of sections) {
    if (section.text) {
      const prose = document.createElement('span');
      prose.className = 'assistant-table-note';
      prose.textContent = section.text.replace(/\*\*|__/g, '');
      pages.append(prose);
      continue;
    }
    for (const source of tableImages(section)) {
      pages.append(imagePreview(source, 'tabela · página ' + ++page, openImage));
    }
  }
  reply.replaceChildren(pages);
}

function showImages(reply, answer, openImage) {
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
    pages.append(imagePreview(canvas.toDataURL('image/png'), 'imagem · página ' + (start / 32 + 1), openImage));
  }
  reply.replaceChildren(pages);
}

export function createAssistantDialog(ask) {
  let previous = '';
  let previousQuestion = '';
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

  const viewer = document.createElement('dialog');
  viewer.className = 'assistant-popup assistant-image-viewer';
  viewer.setAttribute('aria-label', 'Visualizar imagem do Energético');
  viewer.innerHTML = `
    <header><strong></strong><button type="button" aria-label="Fechar imagem">×</button></header>
    <div class="assistant-image-content"><img alt=""></div>
    <footer><button type="button">Ampliar</button><a download="Energetico.png">Salvar PNG</a></footer>`;
  document.body.append(viewer);
  const viewerImage = viewer.querySelector('img');
  const zoom = viewer.querySelector('footer button');
  const save = viewer.querySelector('a');
  viewer.querySelector('header button').onclick = () => viewer.close();
  zoom.onclick = () => {
    const enlarged = viewerImage.classList.toggle('is-enlarged');
    zoom.textContent = enlarged ? 'Ajustar à tela' : 'Ampliar';
    if (!enlarged) viewerImage.parentElement.scrollTo(0, 0);
  };
  function openImage(source, label) {
    viewer.querySelector('strong').textContent = label;
    viewerImage.alt = label;
    viewerImage.classList.remove('is-enlarged');
    zoom.textContent = 'Ampliar';
    save.href = viewerImage.src = source;
    viewer.showModal();
    viewerImage.parentElement.scrollTo(0, 0);
  }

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
        const prompt = tableRequest.test(question) && !textOnly.test(question) ? question :
          question + '\nResponda diretamente em texto simples, só com os campos pedidos, sem sugestões extras. ' +
          'Em listas, um item por linha.' + (/\bprodutos?\b/i.test(question)
            ? ' Para perguntas sobre quais produtos foram lançados, informe só os nomes distintos salvo pedido de outros campos.' : '');
        previous = await ask(prompt.length <= 4000 ? prompt : question, conversation, controller.signal);
        previousQuestion = question;
      }
      const sections = textOnly.test(question) ? [] : tableSections(previous);
      if (sections.some(section => section.headers)) {
        try {
          showTables(reply, sections, openImage);
          return;
        } catch {
          reply.textContent = 'Não consegui gerar a imagem da tabela.\n' + previous;
          return;
        }
      }
      const answer = directAnswer(previousQuestion, previous);
      reply.textContent = answer;
      if (!textOnly.test(question) && (reuse || answer.includes('\n') ||
          /\b(?:em|como)\s+(?:uma\s+)?(?:foto|imagem)\b/i.test(question))) {
        try {
          showImages(reply, answer, openImage);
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
      viewer.close();
      viewer.remove();
      dialog.close();
      dialog.remove();
    },
  };
}

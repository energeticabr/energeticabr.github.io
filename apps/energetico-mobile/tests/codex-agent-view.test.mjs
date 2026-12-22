import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { openCodexAgentView } from '../src/ui/codex-agent-view.js';

test('Codex opens in Energético, starts and continues a managed conversation', async t => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const calls = [];
  const messages = [];
  const chat = { id: 'sess_test', title: 'Calcular', status: 'idle' };
  const panel = openCodexAgentView({
    document: doc,
    request: async (operation, payload) => {
      calls.push({ operation, payload });
      if (operation === 'list') return { chats: [], folders: [], computerOnline: true,
        credit: { balance: 41.86, expiresAt: '2027-01-02', updatedAt: '2026-12-20T17:00:00Z' } };
      if (operation === 'credit') return { computerOnline: true };
      if (operation === 'status') return { ...chat, messages, turnStatus: 'completed' };
      if (operation === 'start' || operation === 'send') {
        messages.push({ id: 'u' + messages.length, role: 'user', text: payload.text });
        messages.push({ id: 'a' + messages.length, role: 'assistant', text: 'Resposta ' + messages.length });
        return chat;
      }
      throw new Error('Unexpected request');
    },
  });
  t.after(() => { panel.close(); dom.window.close(); });
  await setImmediate();
  const input = doc.querySelector('textarea');
  const form = doc.querySelector('.codex-agent-form');
  const message = text => {
    input.value = text;
    input.dispatchEvent(new dom.window.Event('input'));
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  };
  message('Calcular 6 × 7');
  await setImmediate();
  assert.equal(doc.querySelector('[data-session-id]').dataset.sessionId, chat.id);
  assert.match(doc.querySelector('.codex-agent-credit').textContent, /41,86/);
  assert.match(doc.querySelector('.codex-agent-messages').textContent, /Resposta 1/);
  message('Some um');
  await setImmediate();
  assert.equal(calls.find(call => call.operation === 'send').payload.sessionId, chat.id);
  assert.match(doc.querySelector('.codex-agent-messages').textContent, /Resposta 3/);
  panel.close();
  assert.equal(doc.querySelector('dialog'), null);
});

test('Codex denies use of the credits from an unauthorized account', async t => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const panel = openCodexAgentView({
    document: doc,
    request: async () => { throw Object.assign(new Error('Conta não autorizada'), { status: 403 }); },
  });
  t.after(() => { panel.close(); dom.window.close(); });
  await setImmediate();
  assert.match(doc.querySelector('[role="alert"]').textContent, /não autorizada/);
  assert.equal(doc.querySelector('textarea').disabled, true);
});

test('the Codex composer sends the chosen model, reasoning and local workspace', async t => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const calls = [];
  const chat = { id: 'sess_local', title: 'Windows', mode: 'local', status: 'idle', model: 'gpt-6.3-astra', effort: 'xhigh' };
  const panel = openCodexAgentView({ document: doc, request: async (operation, payload) => {
    calls.push({ operation, payload });
    if (operation === 'list') return { chats: [], folders: [{ id: 'project', name: 'Obras' }], computerOnline: true };
    if (operation === 'start') return chat;
    if (operation === 'status') return { ...chat, turnStatus: 'completed', computerOnline: true,
      messages: [{ role: 'user', id: 'u1', text: 'Verificar Windows' }, { role: 'assistant', id: 'a1', text: 'Windows 11' }] };
    if (operation === 'credit') return { computerOnline: true };
  }});
  t.after(() => { panel.close(); dom.window.close(); });
  await setImmediate();
  const change = (label, value) => {
    const field = doc.querySelector(`[aria-label="${label}"]`);
    field.value = value;
    field.dispatchEvent(new dom.window.Event('change'));
  };
  change('Modelo', 'gpt-6.3-astra');
  change('Nível de raciocínio', 'xhigh');
  change('Ambiente de execução', 'local');
  change('Pasta da conversa', 'project');
  const input = doc.querySelector('textarea');
  input.value = 'Verificar Windows';
  input.dispatchEvent(new dom.window.Event('input'));
  doc.querySelector('.codex-agent-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await setImmediate();
  const payload = calls.find(call => call.operation === 'start').payload;
  assert.equal(payload.model, 'gpt-6.3-astra');
  assert.equal(payload.effort, 'xhigh');
  assert.equal(payload.mode, 'local');
  assert.equal(payload.folder, 'project');
  assert.match(doc.querySelector('.codex-agent-messages').textContent, /Windows 11/);
  assert.equal(doc.querySelector('[aria-label="Ambiente de execução"]').disabled, true);
});

test('Codex displays chronological activity during a turn and keeps expanded details on polling', async t => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const chat = { id: 'sess_work', title: 'Verificação', status: 'in_progress' };
  const question = { id: 'u', role: 'user', text: 'Verifique o projeto' };
  const commentary = { id: 'c', role: 'assistant', phase: 'commentary', text: 'Vou conferir os arquivos.' };
  const command = { id: 'cmd', kind: 'command_execution', status: 'in_progress', title: 'npm test', detail: 'npm test' };
  const reasoning = { id: 'r', kind: 'reasoning', status: 'completed', detail: 'Conferir o resultado dos testes.' };
  let completed = false;
  const panel = openCodexAgentView({ document: doc, request: async operation => {
    if (operation === 'list') return { chats: [chat], folders: [] };
    if (operation === 'credit') return {};
    if (operation === 'status') {
      const final = { id: 'a', role: 'assistant', text: 'Testes concluídos.' };
      const messages = [question, commentary, ...(completed ? [final] : [])];
      const activity = completed ? { ...command, status: 'completed', exitCode: 0, output: '48 testes passaram' } : command;
      return { ...chat, messages, status: completed ? 'idle' : 'in_progress',
        turnStatus: completed ? 'completed' : 'in_progress',
        timeline: [question, commentary, reasoning, activity, ...(completed ? [final] : [])] };
    }
  }});
  t.after(() => { panel.close(); dom.window.close(); });
  await setImmediate();
  const history = doc.querySelector('.codex-agent-messages');
  assert.match(history.textContent, /Verifique o projeto.*Vou conferir os arquivos.*Resumo do raciocínio.*Executando comando/s);
  const getCommand = () => doc.querySelector('[data-activity-id="cmd"]');
  getCommand().open = true;
  completed = true;
  await setTimeout(3650);
  assert.equal(getCommand().open, true);
  assert.match(getCommand().textContent, /Comando executado.*Código de saída · 0.*48 testes passaram/s);
  assert.match(history.lastElementChild.textContent, /Testes concluídos/);
  assert.equal(history.querySelectorAll('[data-activity-id="cmd"]').length, 1);
});

test('photos can be opened before sending, immediately after sending and after reopening the conversation', async t => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const chat = { id: 'sess_photo', title: 'Fotos', status: 'idle' };
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN3sAAAAASUVORK5CYII=';
  const descriptor = { name: 'Foto.png', id: 'stored-photo', mime: 'image/png' };
  let submitted;
  let confirmed = false;
  const request = async (operation, payload) => {
    if (operation === 'list') return { chats: submitted ? [chat] : [], folders: [] };
    if (operation === 'start') { submitted = payload; return chat; }
    if (operation === 'status') {
      const messages = confirmed ? [{ id: 'u', role: 'user', text: 'Veja', attachments: [descriptor] }] : [];
      return { ...chat, messages, timeline: messages, status: confirmed ? 'idle' : 'in_progress' };
    }
    if (operation === 'attachment') {
      assert.equal(payload.sessionId, chat.id);
      assert.equal(payload.attachmentId, descriptor.id);
      return { ...descriptor, data };
    }
    if (operation === 'credit') return {};
  };
  let panel = openCodexAgentView({ document: doc, request });
  t.after(() => { panel.close(); dom.window.close(); });
  await setImmediate();
  const pick = doc.querySelector('input[type=file]');
  const bytes = Buffer.from(data, 'base64');
  Object.defineProperty(pick, 'files', { value: [new dom.window.File([bytes], descriptor.name, { type: descriptor.mime })] });
  pick.dispatchEvent(new dom.window.Event('change'));
  await setTimeout(40);
  const verifyPhoto = async selector => {
    await setImmediate();
    const image = doc.querySelector(selector + ' .codex-agent-photo img');
    assert.equal(image.getAttribute('src'), 'data:image/png;base64,' + data);
    image.dispatchEvent(new dom.window.Event('load'));
    image.closest('button').click();
    const viewer = doc.querySelector('.codex-agent-photo-viewer');
    assert.equal(viewer.hidden, false);
    assert.equal(viewer.querySelector('img').src, image.src);
    doc.querySelector('.codex-agent-photo-close').click();
    assert.equal(viewer.hidden, true);
  };
  await verifyPhoto('.codex-agent-form');
  assert.ok(doc.querySelector('[aria-label="Remover Foto.png"]'));
  const input = doc.querySelector('textarea');
  input.value = 'Veja';
  input.dispatchEvent(new dom.window.Event('input'));
  doc.querySelector('.codex-agent-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await setImmediate();
  await verifyPhoto('.codex-agent-messages');
  assert.deepEqual(submitted.attachments, [{ name: descriptor.name, data }]);
  assert.equal(doc.querySelector('.codex-agent-form .codex-agent-photo'), null);
  confirmed = true;
  panel.close();
  panel = openCodexAgentView({ document: doc, request });
  await setImmediate();
  await verifyPhoto('.codex-agent-messages');
});

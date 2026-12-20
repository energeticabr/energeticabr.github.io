import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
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

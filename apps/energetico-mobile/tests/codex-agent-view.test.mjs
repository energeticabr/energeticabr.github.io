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
      if (operation === 'list') return { chats: [] };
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
  const form = doc.querySelector('form');
  const message = text => {
    input.value = text;
    input.dispatchEvent(new dom.window.Event('input'));
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  };
  message('Calcular 6 × 7');
  await setImmediate();
  assert.equal(doc.querySelector('select').value, chat.id);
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

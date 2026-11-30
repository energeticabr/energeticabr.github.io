import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderChatMarkup } from '../src/ui/chat-view.js';
import { openPixTransferDialog } from '../src/ui/pix-transfer-dialog.js';

test('Suprimentos coloca Efetuar transferência logo abaixo da linha Imobilizados', () => {
  const state = {
    auth: { status: 'signed-in', name: 'Teste' }, account: { name: 'Teste' }, sessionStatus: 'authenticated',
    draft: '', pendingFiles: [], messages: [{
      id: 'supply-menu', role: 'assistant', type: 'poll',
      question: '📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?',
      options: [
        { id: 'action_supply_launches', reply: 'action_supply_launches', label: 'LANÇAMENTOS' },
        { id: 'action_supply_fixed_assets', reply: 'action_supply_fixed_assets', label: 'IMOBILIZADOS' },
      ],
    }],
  };
  const dom = new JSDOM(renderChatMarkup(state));
  const asset = dom.window.document.querySelector('[data-reply-id="action_supply_fixed_assets"]');
  const transfer = asset?.closest('.chat-supplies-extra-pair')?.nextElementSibling
    ?.querySelector('[data-action="open-pix-transfer"]');
  assert.equal(transfer?.textContent.trim(), 'EFETUAR TRANSFERÊNCIA');
  dom.window.close();
});

function fixture(t, replies) {
  const dom = new JSDOM('<button id="entry">Abrir</button>');
  const { document } = dom.window;
  document.defaultView.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  document.defaultView.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new dom.window.Event('close'));
  };
  const calls = [];
  const dialog = openPixTransferDialog({ document, returnFocus: document.querySelector('#entry'),
    request: async (operation, payload) => { calls.push([operation, payload]); return replies[operation]; } });
  t.after(() => dom.window.close());
  return { dialog, calls };
}

const settled = () => new Promise(resolve => setImmediate(resolve));

test('Pix confere beneficiário e só envia após confirmação explícita, mesmo com clique duplo', async t => {
  const { dialog, calls } = fixture(t, {
    list: { status: 'available', entries: [] },
    quote: { status: 'review', id: 'a'.repeat(32), beneficiary: 'Comércio Exemplo',
      document: '***1234', amountCents: 1599 },
    confirm: { status: 'pending' },
    status: { status: 'paid', endToEndId: 'E00000000202611301200ABCDEFGHIJK' },
  });
  await settled();
  dialog.querySelector('[name="pixKey"]').value = 'exemplo@example.test';
  dialog.querySelector('[name="amount"]').value = '15,99';
  dialog.querySelector('[type="submit"]').click();
  await settled();
  assert.match(dialog.textContent, /Comércio Exemplo/);
  assert.equal(dialog.ownerDocument.activeElement, dialog.querySelector('[data-pix-details]'));
  assert.deepEqual(calls[1], ['quote', { pixKey: 'exemplo@example.test', amountCents: 1599 }]);
  assert.equal(calls.length, 2);
  const confirm = dialog.querySelector('[data-pix-confirm]');
  confirm.click();
  confirm.click();
  await settled();
  assert.deepEqual(calls.filter(([operation]) => operation === 'confirm'), [['confirm', { id: 'a'.repeat(32) }]]);
  dialog.querySelector('[data-pix-status]').click();
  await settled();
  assert.match(dialog.textContent, /Pix efetivado/);
});

test('Pix desabilita a consulta quando a escrita bancária está indisponível', async t => {
  const { dialog, calls } = fixture(t, { list: { status: 'unavailable', entries: [] } });
  await settled();
  assert.match(dialog.textContent, /Sicoob.*envio de Pix/i);
  assert.equal(dialog.querySelector('form').hidden, true);
  assert.deepEqual(calls.map(([operation]) => operation), ['list']);
});

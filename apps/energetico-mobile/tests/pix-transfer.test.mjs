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
  dialog.querySelector('[data-pix-transfer-submit]').click();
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
  assert.equal(dialog.querySelector('[data-pix-transfer-form]').hidden, true);
  assert.deepEqual(calls.map(([operation]) => operation), ['list']);
});

const favorite = { id: 'b'.repeat(32), name: 'Minha loja', pixKey: 'loja@example.test' };

test('favorito pode ser salvo e removido sem iniciar o envio ao banco', async t => {
  const { dialog, calls } = fixture(t, {
    list: { status: 'unavailable', entries: [], favorites: [] },
    favorite_save: { status: 'saved', favorites: [favorite] },
    favorite_remove: { status: 'removed', favorites: [] },
  });
  await settled();
  dialog.querySelector('[data-pix-favorite-add]').click();
  dialog.querySelector('[name="favoriteName"]').value = favorite.name;
  dialog.querySelector('[name="favoriteKey"]').value = favorite.pixKey;
  dialog.querySelector('[data-pix-favorite-save]').click();
  await settled();
  const picker = dialog.querySelector('[data-pix-favorite-select]');
  assert.match(picker.textContent, /Minha loja/);
  assert.deepEqual(calls.at(-1), ['favorite_save', { name: favorite.name, pixKey: favorite.pixKey }]);
  picker.value = favorite.id;
  picker.dispatchEvent(new dialog.ownerDocument.defaultView.Event('change'));
  dialog.querySelector('[data-pix-favorite-remove]').click();
  await settled();
  assert.deepEqual(calls.at(-1), ['favorite_remove', { id: favorite.id }]);
  assert.doesNotMatch(picker.textContent, /Minha loja/);
  assert.deepEqual(calls.map(([operation]) => operation), ['list', 'favorite_save', 'favorite_remove']);
});

test('selecionar favorito preenche a chave e exige a conferência atual do titular', async t => {
  const { dialog, calls } = fixture(t, {
    list: { status: 'available', entries: [], favorites: [favorite] },
    quote: { status: 'review', id: 'c'.repeat(32), beneficiary: 'Titular atual',
      document: '***1234', amountCents: 612 },
  });
  await settled();
  const picker = dialog.querySelector('[data-pix-favorite-select]');
  picker.value = favorite.id;
  picker.dispatchEvent(new dialog.ownerDocument.defaultView.Event('change'));
  assert.equal(dialog.querySelector('[name="pixKey"]').value, favorite.pixKey);
  assert.equal(calls.length, 1);
  dialog.querySelector('[name="amount"]').value = '6,12';
  dialog.querySelector('[data-pix-transfer-submit]').click();
  await settled();
  assert.deepEqual(calls.at(-1), ['quote', { pixKey: favorite.pixKey, amountCents: 612 }]);
  assert.match(dialog.querySelector('[data-pix-beneficiary]').textContent, /Titular atual/);
  assert.equal(calls.some(([operation]) => operation === 'confirm'), false);
});

test('salvar favorito preserva a opção de tentar a conexão com o banco novamente', async t => {
  const { dialog } = fixture(t, {
    list: { status: 'temporary', entries: [], favorites: [] },
    favorite_save: { status: 'saved', favorites: [favorite] },
  });
  await settled();
  const retry = dialog.querySelector('[data-pix-retry]');
  assert.equal(retry.hidden, false);
  dialog.querySelector('[data-pix-favorite-add]').click();
  dialog.querySelector('[name="favoriteName"]').value = favorite.name;
  dialog.querySelector('[name="favoriteKey"]').value = favorite.pixKey;
  dialog.querySelector('[data-pix-favorite-save]').click();
  await settled();
  assert.equal(retry.hidden, false);
  assert.match(dialog.querySelector('[data-pix-favorite-feedback]').textContent, /Favorito salvo/);
});

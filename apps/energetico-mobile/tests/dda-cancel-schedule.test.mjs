import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createDdaReportView } from '../src/ui/dda-report-view.js';

const itemId = 12;
const key = 'a'.repeat(64);
const orderId = 'b'.repeat(32);
const authorization = 'c'.repeat(32);
const nonce = 'd'.repeat(32);
const scheduled = { status: 'scheduled', itemId, key, orderId, date: '2026-12-14' };
const flush = () => new Promise(resolve => setImmediate(resolve));

async function report(t, { entries = [scheduled], cancel, status, authenticate, bankObservedAt } = {}) {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const calls = [];
  const view = createDdaReportView({
    document: doc,
    now: () => new Date('2026-12-08T12:00:00Z'),
    data: { loadSnapshot: async () => ({ rows: [{ id: String(itemId), fields: {
      FORNECEDOR: 'Fornecedor de teste', SITUACAO: 'Agendado', STATUS_DDA: 'Agendado',
      CHAVE_DDA: key, DESCRITIVOPROVIS_x00c3_O: '93', VENCIMENTO: '2026-12-14', VALOR: 1915.06,
      CODIGO_BARRAS: '1'.repeat(44), STATUS_CONSULTADO_EM: bankObservedAt,
    } }] }) },
    schedulePayment: async (action, payload) => {
      calls.push([action, payload]);
      if (action === 'list') return { status: 'available', entries };
      if (action === 'challenge') return { status: 'challenge', authorization, nonce };
      if (action === 'authenticate') return authenticate ? authenticate() : { status: 'authorized', authorization };
      if (action === 'cancel') return cancel();
      if (action === 'status') return status();
      assert.fail(`Unexpected operation: ${action}`);
    },
  });
  t.after(() => { view.destroy(); dom.window.close(); });
  await view.open();
  await flush();
  const card = () => doc.querySelector('.ddr-status-cluster');
  const popup = () => doc.querySelector('[data-dda-cancel-dialog]');
  return { doc, view, calls, card, popup };
}

test('the green AGENDADO card asks for confirmation without contacting the bank', async t => {
  const { doc, view, calls, card, popup } = await report(t);
  assert.equal(card().tagName, 'BUTTON');
  card().click();
  assert.match(popup().textContent, /Cancelar agendamento\?/);
  assert.match(popup().textContent, /Fornecedor de teste/);
  assert.match(popup().textContent, /1\.915,06/);
  assert.deepEqual(calls, [['list', { includeCancellations: true }]]);
  popup().querySelector('[data-dda-cancel-close]').click();
  assert.equal(popup(), null);
  assert.equal(doc.activeElement, card());

  const restore = await view.preparePrint();
  assert.equal(card().tagName, 'DIV');
  assert.match(card().textContent, /AGENDADO/);
  restore();
});

test('only confirmed cancellation overrides the SharePoint schedule and preserves its provision and report position', async t => {
  const { doc, calls, card, popup } = await report(t, { cancel: () => ({ ...scheduled, status: 'cancelled' }) });
  const content = doc.querySelector('.ddr-content');
  content.scrollTop = 73;
  content.scrollLeft = 21;
  card().click();
  popup().querySelector('[data-dda-cancel-confirm]').click();
  await flush();
  assert.deepEqual(calls.slice(1), [
    ['challenge', { itemId, key, orderId }],
    ['authenticate', { authorization, nonce }],
    ['cancel', { itemId, key, orderId, authorization }],
  ]);
  assert.match(popup().textContent, /Sicoob confirmou o cancelamento/);
  popup().querySelector('[data-dda-cancel-close]').click();
  await flush();
  assert.equal(card().querySelector('strong').textContent, 'Em aberto');
  assert.match(doc.querySelector('.ddr-link').textContent, /ID 93/);
  assert.equal(content.scrollTop, 73);
  assert.equal(content.scrollLeft, 21);
  assert.equal(doc.querySelector('[data-dda-scheduled-count]').textContent, '0');
});

test('an ambiguous cancellation is checked by order reference without resending the mutation', async t => {
  let resolveCancel;
  const cancelled = new Promise(resolve => { resolveCancel = resolve; });
  const { calls, card, popup } = await report(t, {
    cancel: () => cancelled,
    status: () => ({ ...scheduled, status: 'cancelled' }),
  });
  card().click();
  const confirm = popup().querySelector('[data-dda-cancel-confirm]');
  confirm.click();
  confirm.click();
  await flush();
  assert.equal(confirm.disabled, true);
  resolveCancel({ ...scheduled, status: 'cancel_pending' });
  await flush();
  assert.equal(popup().querySelector('[data-dda-cancel-confirm]'), null);
  popup().querySelector('[data-dda-cancel-check]').click();
  await flush();
  assert.deepEqual(calls.slice(-2), [
    ['cancel', { itemId, key, orderId, authorization }], ['status', { itemId, key, orderId }],
  ]);
  assert.match(popup().textContent, /Sicoob confirmou o cancelamento/);
});

test('a blocked web authentication popup can be reopened with the prepared challenge', async t => {
  let blocked = true;
  const { calls, card, popup } = await report(t, {
    authenticate() {
      if (blocked) {
        blocked = false;
        throw Object.assign(new Error('Abra a janela de autenticação.'), { code: 'AUTH_POPUP_BLOCKED' });
      }
      return { status: 'authorized', authorization };
    },
    cancel: () => ({ ...scheduled, message: 'O Sicoob ainda não liberou esta permissão.' }),
  });
  card().click();
  const confirm = popup().querySelector('[data-dda-cancel-confirm]');
  confirm.click();
  await flush();
  assert.equal(confirm.textContent, 'Autenticar na Microsoft');
  confirm.click();
  await flush();
  assert.deepEqual(calls.map(([action]) => action), ['list', 'challenge', 'authenticate', 'authenticate', 'cancel']);
  assert.match(popup().querySelector('[role=alert]').textContent, /Sicoob ainda não liberou/);
  assert.match(card().textContent, /AGENDADO/);
});

test('a bank schedule without a matched Energético order opens the popup and sends no payment requests', async t => {
  const { calls, card, popup } = await report(t, { entries: [] });
  card().click();
  assert.match(popup().textContent, /Cancelar agendamento\?/);
  assert.match(popup().textContent, /Sicoobnet Empresarial/);
  assert.equal(popup().querySelector('[data-dda-cancel-confirm]'), null);
  assert.deepEqual(calls.map(([action]) => action), ['list']);
});

test('a cancellation already confirmed by the bank takes precedence over the stale SharePoint schedule on open', async t => {
  const { card } = await report(t, {
    entries: [{ ...scheduled, status: 'cancelled', observedAt: '2026-12-08T12:10:00Z' }],
    bankObservedAt: '2026-12-08T12:00:00Z',
  });
  assert.equal(card().querySelector('strong').textContent, 'Em aberto');
  assert.equal(card().tagName, 'DIV');
});

test('a more recent bank observation can show a new schedule after a cancellation', async t => {
  const { card, popup } = await report(t, {
    entries: [{ ...scheduled, status: 'cancelled', observedAt: '2026-12-08T12:10:00Z' }],
    bankObservedAt: '2026-12-08T12:20:00Z',
  });
  assert.equal(card().querySelector('strong').textContent, 'AGENDADO');
  card().click();
  assert.equal(popup().querySelector('[data-dda-cancel-confirm]'), null);
});

test('a bank rejection ends the cancellation inquiry and releases the stale schedule indicator', async t => {
  const { card, popup } = await report(t, { cancel: () => ({ ...scheduled, status: 'rejected' }) });
  card().click();
  popup().querySelector('[data-dda-cancel-confirm]').click();
  await flush();
  assert.match(popup().textContent, /Sicoob confirmou que o agendamento foi rejeitado/);
  assert.equal(popup().querySelector('[data-dda-cancel-check]'), null);
  popup().querySelector('[data-dda-cancel-close]').click();
  await flush();
  assert.equal(card().querySelector('strong').textContent, 'Em aberto');
});

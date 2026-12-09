import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createRegistrationGallery } from '../src/ui/registration-gallery-view.js';
import { createDdaReportView } from '../src/ui/dda-report-view.js';

const key = 'a'.repeat(64);
const date = '2090-08-15';
const itemId = 12;
const authorization = 'f'.repeat(32);
const nonce = 'e'.repeat(32);
const challenge = { status: 'challenge', authorization, nonce };
const approved = { status: 'authorized', authorization };
const withMicrosoft = request => async (action, body) => {
  if (action === 'challenge') return challenge;
  if (action === 'authenticate') return approved;
  return request(action, body);
};
const rows = [
  { id: String(itemId), fields: { Title: 'Fornecedor de teste', SITUACAO: 'Em aberto', CHAVE_DDA: key, DESCRITIVOPROVIS_x00c3_O: '93',
    CODIGO_BARRAS: '1'.repeat(44) } },
  { id: '13', fields: { Title: 'Pago', SITUACAO: 'Pago', CHAVE_DDA: 'b'.repeat(64),
    CODIGO_BARRAS: '2'.repeat(44) } },
];

async function gallery(t, schedulePayment, scheduleDevice) {
  const dom = new JSDOM('<body></body>');
  const view = createRegistrationGallery({ document: dom.window.document, kind: 'dda',
    data: { loadSnapshot: async () => ({ rows }) }, schedulePayment, scheduleDevice });
  t.after(() => { view.destroy(); dom.window.close(); });
  await view.open();
  return dom.window.document;
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('desktop prepares a quote and the authorized phone resumes and approves that quote', async t => {
  const quoteId = 'c'.repeat(32);
  const calls = [];
  let pending;
  const request = withMicrosoft(async (operation, body) => {
    calls.push([operation, body]);
    if (operation === 'list') return { status: 'available', entries: [] };
    if (operation === 'device_status') return { status: 'device_authorized' };
    if (operation === 'pending_quote') return pending;
    if (operation === 'quote') return pending = {
      status: 'quoted', date: body.date, amountCents: 53042,
      beneficiary: 'Fornecedor de teste', quoteId, canConfirm: true,
    };
    if (operation === 'confirm') return { status: 'scheduled', itemId, key, date };
    if (operation === 'status') return { status: 'none', itemId, key };
    throw new Error('Unexpected action: ' + operation);
  });
  const desktop = await gallery(t, request, 'desktop');
  desktop.querySelector('[data-dda-schedule]').click();
  await flush();
  const desktopDialog = desktop.querySelector('[data-dda-schedule-dialog]');
  desktopDialog.querySelector('input[type=date]').value = date;
  desktopDialog.querySelector('[data-dda-schedule-next]').click();
  await flush();
  assert.match(desktopDialog.textContent, /Aguardando aprovação no celular/);
  assert.equal(desktopDialog.querySelector('[data-dda-schedule-confirm]'), null);
  [...desktopDialog.querySelectorAll('button')].find(node => node.textContent === 'Consultar situação').click();
  await flush();
  assert.match(desktopDialog.textContent, /Abra este mesmo boleto/);

  const phone = await gallery(t, request, 'native');
  phone.querySelector('[data-dda-schedule]').click();
  await flush();
  const phoneDialog = phone.querySelector('[data-dda-schedule-dialog]');
  assert.match(phoneDialog.querySelector('.dda-payment-summary').textContent, /Fornecedor de teste/);
  phoneDialog.querySelector('[data-dda-schedule-confirm]').click();
  await flush();
  assert.match(phoneDialog.textContent, /Agendamento confirmado pelo Sicoob/);
  assert.equal(calls.filter(([operation]) => operation === 'quote').length, 1);
  const confirms = calls.filter(([operation]) => operation === 'confirm');
  assert.equal(confirms.length, 1);
  assert.equal(confirms[0][1].quoteId, quoteId);
  assert.match(confirms[0][1].reason, /Fornecedor de teste · R\$\s530,42 · 15\/08\/2090/);
});

test('the enrollment action is offered on the phone and consumes the entered code', async t => {
  const code = 'e'.repeat(64);
  const calls = [];
  const phone = await gallery(t, withMicrosoft(async (operation, body) => {
    calls.push([operation, body]);
    if (operation === 'list') return { status: 'available', entries: [] };
    if (operation === 'device_status') return { status: 'device_enrollment_available' };
    if (operation === 'device_enroll') return { status: 'device_authorized' };
    if (operation === 'pending_quote') return { status: 'none' };
    throw new Error('Unexpected action: ' + operation);
  }), 'native');
  phone.querySelector('[data-dda-schedule]').click();
  await flush();
  const dialog = phone.querySelector('[data-dda-schedule-dialog]');
  const field = dialog.querySelector('input[type=password]');
  assert.equal(field.closest('label').hidden, false);
  field.value = code.toUpperCase();
  dialog.querySelector('[data-dda-device-enroll]').click();
  await flush();
  assert.equal(field.value, '');
  assert.deepEqual(calls.slice(1), [
    ['device_status', {}], ['device_enroll', { code }], ['pending_quote', { itemId, key }],
  ]);
  assert.match(dialog.textContent, /Data do pagamento/);
  assert.ok(dialog.querySelector('[data-dda-schedule-next]'));
});

for (const surface of ['gallery', 'report']) {
  test(`only a valid provision link enables a new DDA schedule in the ${surface}`, async t => {
    const dom = new JSDOM('<body></body>');
    const doc = dom.window.document;
    const calls = [];
    const options = {
      document: doc,
      data: { loadSnapshot: async () => ({ rows: [
        { id: '1', fields: { ...rows[0].fields, DESCRITIVOPROVIS_x00c3_O: null } },
        { id: '2', fields: { ...rows[0].fields, DESCRITIVOPROVIS_x00c3_O: '', IDPEDIDO: '95' } },
        { id: '3', fields: { ...rows[0].fields, DESCRITIVOPROVIS_x00c3_O: 'N/A' } },
        { id: '4', fields: { ...rows[0].fields, DESCRITIVOPROVIS_x00c3_O: ' 95 ' } },
      ] }) },
      schedulePayment: async (action, payload) => {
        calls.push([action, payload]);
        if (action === 'list') return { status: 'available', entries: [] };
        return action === 'challenge' ? challenge : approved;
      },
    };
    const view = surface === 'gallery' ? createRegistrationGallery({ ...options, kind: 'dda' }) : createDdaReportView(options);
    t.after(() => { view.destroy(); dom.window.close(); });
    await view.open();
    await flush();
    for (const id of ['1', '2', '3']) {
      const control = doc.querySelector(`[data-dda-schedule="${id}"]`);
      assert.equal(control.disabled, true);
      control.click();
    }
    assert.equal(doc.querySelector('[data-dda-schedule-dialog]'), null);
    assert.deepEqual(calls.map(([action]) => action), ['list']);
    const linked = doc.querySelector('[data-dda-schedule="4"]');
    assert.equal(linked.disabled, false);
    linked.click();
    await flush();
    assert.deepEqual(calls[1], ['challenge', { itemId: 4, key }]);
  });
}

test('AGENDAR blocks the payment date until Microsoft approves and rechecks Brasília at midnight', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-30T02:59:00Z') });
  let allow;
  const approval = new Promise(resolve => { allow = resolve; });
  const calls = [];
  const doc = await gallery(t, async (action, body) => {
    calls.push([action, body]);
    if (action === 'list') return { status: 'available', entries: [] };
    if (action === 'challenge') return challenge;
    if (action === 'authenticate') return approval;
    throw new Error('The bank should not be called');
  });
  await flush();
  doc.querySelector('[data-dda-schedule]').click();
  const dialog = doc.querySelector('[data-dda-schedule-dialog]');
  const input = dialog.querySelector('input[type=date]');
  assert.equal(input.closest('label').hidden, true);
  assert.equal(dialog.querySelector('[data-dda-schedule-next]'), null);
  await flush();
  assert.deepEqual(calls.slice(1), [['challenge', { itemId, key }], ['authenticate', { authorization, nonce }]]);
  allow(approved);
  await flush();
  assert.equal(input.closest('label').hidden, false);
  t.mock.timers.setTime(Date.parse('2026-11-30T03:00:00Z'));
  for (const invalidDate of ['2026-11-30', '2026-11-29', '2025-12-01']) {
    input.value = invalidDate;
    dialog.querySelector('[data-dda-schedule-next]').click();
    await flush();
    assert.equal(input.min, '2026-12-01');
    assert.equal(input.validity.rangeUnderflow, true);
    assert.match(dialog.textContent, /data futura/);
  }
  assert.deepEqual(calls.map(([action]) => action), ['list', 'challenge', 'authenticate']);
});

test('a payment date that becomes today after review never reaches confirmation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-30T02:59:00Z') });
  const calls = [];
  const doc = await gallery(t, withMicrosoft(async (action, body) => {
    calls.push(action);
    if (action === 'list') return { status: 'available', entries: [] };
    return { status: 'quoted', date: body.date, amountCents: 1542,
      beneficiary: 'Beneficiário do banco', quoteId: 'c'.repeat(32), canConfirm: true };
  }));
  await flush();
  doc.querySelector('[data-dda-schedule]').click();
  await flush();
  const dialog = doc.querySelector('[data-dda-schedule-dialog]');
  const input = dialog.querySelector('input[type=date]');
  input.value = '2026-11-30';
  dialog.querySelector('[data-dda-schedule-next]').click();
  await flush();
  t.mock.timers.setTime(Date.parse('2026-11-30T03:00:00Z'));
  dialog.querySelector('[data-dda-schedule-confirm]').click();
  await flush();
  assert.equal(input.min, '2026-12-01');
  assert.equal(input.closest('label').hidden, false);
  assert.match(dialog.querySelector('[role=alert]').textContent, /data futura/);
  assert.deepEqual(calls, ['list', 'quote']);
});

test('cancelling Microsoft preserves the block and clicking Agendar again requests a new challenge', async t => {
  const calls = [];
  const doc = await gallery(t, async (action, body) => {
    calls.push([action, body]);
    if (action === 'list') return { status: 'available', entries: [] };
    if (action === 'challenge') return challenge;
    if (action === 'authenticate') throw new Error('Login cancelado.');
    throw new Error('The bank should not be called');
  });
  await flush();
  const button = doc.querySelector('[data-dda-schedule]');
  for (let i = 0; i < 2; i++) {
    button.click();
    await flush();
    const dialog = doc.querySelector('[data-dda-schedule-dialog]');
    assert.match(dialog.querySelector('[role=alert]').textContent, /Login cancelado/);
    assert.equal(dialog.querySelector('[data-dda-schedule-next]'), null);
    dialog.querySelector('button').click();
  }
  assert.deepEqual(calls.map(([action]) => action), ['list', 'challenge', 'authenticate', 'challenge', 'authenticate']);
});

for (const surface of ['gallery', 'report']) {
  test(`the DDA ${surface} suggests the due date or the following Monday when eligible`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-30T00:30:00Z') });
    const dates = [
      ['2026-12-02T00:00:00Z', '2026-12-02'],
      ['28/11/2026', '2026-11-30'],
      ['2026-12-06', '2026-12-07'],
      ['2028-12-30', '2029-01-01'],
      ['2026-11-27', ''],
      ['2026-11-30', '2026-11-30'],
      ['2026-11-31', ''],
      ['', ''],
    ];
    const dom = new JSDOM('<body></body>');
    const doc = dom.window.document;
    const options = {
      document: doc,
      data: { loadSnapshot: async () => ({
        rows: dates.map(([due], index) => ({
          id: String(index + 1),
          fields: { ...rows[0].fields, VENCIMENTO: due },
        })),
      }) },
      schedulePayment: withMicrosoft(async () => ({ status: 'available', entries: [] })),
    };
    const view = surface === 'gallery'
      ? createRegistrationGallery({ ...options, kind: 'dda' })
      : createDdaReportView(options);
    t.after(() => { view.destroy(); dom.window.close(); });
    await view.open();
    await flush();

    for (const [index, [due, expected]] of dates.entries()) {
      doc.querySelector(`[data-dda-schedule="${index + 1}"]`).click();
      await flush();
      const dialog = doc.querySelector('[data-dda-schedule-dialog]');
      const input = dialog.querySelector('input[type=date]');
      assert.equal(input.min, '2026-11-30');
      assert.equal(input.value, expected, due || 'missing due date');
      assert.equal(input.checkValidity(), Boolean(expected));
      dialog.querySelector('button').click();
    }
  });
}

test('AGENDAR asks for a date, reviews the bank quote and shows the scheduled day only after confirmation', async t => {
  const calls = [];
  const doc = await gallery(t, withMicrosoft(async (action, body) => {
    calls.push([action, body]);
    if (action === 'list') return { status: 'available', entries: [] };
    if (action === 'quote') return { status: 'quoted', date, amountCents: 1542,
      beneficiary: 'Beneficiário do banco', quoteId: 'c'.repeat(32), canConfirm: true };
    if (action === 'status' && calls.length === 4) throw new Error('Consulta temporariamente indisponível.');
    return { status: action === 'status' ? 'cancelled' : 'scheduled', itemId, key, date };
  }));
  await flush();
  const button = doc.querySelector('[data-dda-schedule]');
  assert.equal(button.textContent, 'AGENDAR');
  assert.equal(doc.querySelectorAll('[data-dda-schedule]').length, 1);
  button.click();
  await flush();
  const dialog = doc.querySelector('[data-dda-schedule-dialog]');
  assert.ok(dialog);
  const input = dialog.querySelector('input[type=date]');
  input.value = date;
  dialog.querySelector('[data-dda-schedule-next]').click();
  await flush();
  assert.match(dialog.textContent, /Beneficiário do banco/);
  assert.match(dialog.textContent, /15,42/);
  assert.deepEqual(calls[1], ['quote', { itemId, key, date, authorization }]);
  assert.equal(calls.length, 2);
  dialog.querySelector('[data-dda-schedule-confirm]').click();
  await flush();
  assert.deepEqual(calls[2], ['confirm', { quoteId: 'c'.repeat(32) }]);
  const status = doc.querySelector('[data-registration-row="12"] [data-field="SITUACAO"]');
  assert.equal(status.dataset.statusTone, 'scheduled');
  assert.match(status.textContent, /Agendado.*15\/08\/2090/s);
  assert.match(dialog.querySelector('.dda-payment-success[role=status]')?.textContent || '', /Agendamento confirmado/);
  const actions = [...dialog.querySelectorAll('button')];
  assert.deepEqual(actions.map(control => control.textContent), ['Finalizar']);
  assert.equal(doc.activeElement, actions[0]);
  actions[0].click();
  assert.equal(doc.querySelector('[data-dda-schedule-dialog]'), null);
  assert.equal(doc.querySelector('[data-registration-row="12"]').isConnected, true);
  assert.equal(calls.length, 3);

  const follow = doc.querySelector('[data-dda-schedule]');
  assert.equal(follow.textContent, 'ACOMPANHAR');
  follow.click();
  await flush();
  assert.deepEqual(calls[3], ['status', { itemId, key }]);
  const followDialog = doc.querySelector('[data-dda-schedule-dialog]');
  assert.match(followDialog.querySelector('[role=alert]').textContent, /temporariamente indisponível/);
  [...followDialog.querySelectorAll('button')].find(control => control.textContent === 'Consultar situação').click();
  await flush();
  assert.deepEqual(calls[4], ['status', { itemId, key }]);
  assert.match(followDialog.querySelector('[role=status]').textContent, /confirmou o cancelamento/);
});

test('a read-only bank quote leaves the calendar usable and never offers dispatch', async t => {
  const calls = [];
  const doc = await gallery(t, withMicrosoft(async (action, body) => {
    calls.push([action, body]);
    return action === 'list' ? { status: 'available', entries: [] }
      : { status: 'quoted', date, amountCents: 1542, beneficiary: 'Beneficiário do banco', canConfirm: false };
  }));
  await flush();
  doc.querySelector('[data-dda-schedule]').click();
  await flush();
  const dialog = doc.querySelector('[data-dda-schedule-dialog]');
  dialog.querySelector('input[type=date]').value = date;
  dialog.querySelector('[data-dda-schedule-next]').click();
  await flush();
  assert.match(dialog.textContent, /Sicoob.*liber/i);
  assert.equal(dialog.querySelector('[data-dda-schedule-confirm]'), null);
  assert.deepEqual(calls.map(([action]) => action), ['list', 'quote']);
});

test('a concurrent confirmed order displays its own date instead of the date that was reviewed', async t => {
  const confirmedDate = '2090-08-17';
  const doc = await gallery(t, withMicrosoft(async action => {
    if (action === 'list') return { status: 'available', entries: [] };
    if (action === 'quote') return { status: 'quoted', date, amountCents: 1542,
      beneficiary: 'Beneficiário do banco', quoteId: 'c'.repeat(32), canConfirm: true };
    return { status: 'scheduled', itemId, key, date: confirmedDate };
  }));
  await flush();
  doc.querySelector('[data-dda-schedule]').click();
  await flush();
  const dialog = doc.querySelector('[data-dda-schedule-dialog]');
  dialog.querySelector('input[type=date]').value = date;
  dialog.querySelector('[data-dda-schedule-next]').click();
  await flush();
  dialog.querySelector('[data-dda-schedule-confirm]').click();
  await flush();
  assert.match(dialog.querySelector('.dda-payment-summary').textContent, /17\/08\/2090/);
  assert.match(dialog.querySelector('[role=status]').textContent, /já estava agendado/i);
});

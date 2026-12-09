import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildDdaReport, normalizeDdaReportRows } from '../src/chat/dda-report-model.js';
import { REGISTRATION_GALLERY_MODELS } from '../src/chat/registration-gallery-data.js';
import { createDdaReportView } from '../src/ui/dda-report-view.js';

const now = () => new Date('2026-11-25T12:00:00Z');
const tick = () => new Promise(resolve => setImmediate(resolve));
const row = (id, due, priority) => ({
  id: String(id),
  fields: { Title: 'Fornecedor ' + id, CHAVE_DDA: 'dda-' + id, SITUACAO: 'Em aberto',
    VENCIMENTO: due, DATA_PRIOR: priority, VALOR: 100 },
});

test('priority changes the sort key only, including ties, absent and invalid dates', () => {
  assert.ok(REGISTRATION_GALLERY_MODELS.dda.restReadFields.includes('DATA_PRIOR'));
  const rows = normalizeDdaReportRows({ rows: [
    row(5, '2026-11-25'), row(2, '2027-01-04', '2026-11-24T12:00:00Z'),
    row(4, '2026-11-23', '2026-11-27'), row(1, '', '2026-11-24'),
    row(3, '2026-11-26', '2026-02-30'), row(6, ''),
  ] });
  const report = buildDdaReport(rows, undefined, now());
  assert.deepEqual(report.rows.map(item => item.id), ['1', '2', '5', '3', '4', '6']);
  assert.equal(report.rows[1].due, '2027-01-04');
  assert.equal(report.rows[1].priorityDate, '2026-11-24');
  assert.equal(report.today, 1);
  assert.equal(report.overdue, 1);
  assert.equal(report.dueWithin7Days, 2);
});

test('priority saves only the date, checks the item version, and reconciles retries', async () => {
  const { createDdaPriority } = await import('../src/chat/dda-priority.js');
  let live = { ...row(2, '2027-01-04'), eTag: '"3"' };
  const writes = [];
  const repository = {
    resolveList: async () => ({ status: 'resolved', id: 'dda' }),
    getItem: async () => live,
    updateItem: async (_site, _list, _item, patch, options) => {
      writes.push({ patch, eTag: options.eTag });
      live = { ...live, fields: { ...live.fields, ...patch } };
      return live;
    },
  };
  const save = createDdaPriority({ repository });
  const selected = { id: '2', key: 'dda-2', priorityDate: '' };
  const options = { row: selected, priorityDate: '2026-11-24' };
  await assert.rejects(save({ ...options, priorityDate: '2026-02-30' }));
  await assert.rejects(save({ ...options, row: { ...selected, key: 'other' } }));
  assert.equal(writes.length, 0);
  const receipt = { id: '2', priorityDate: '2026-11-24' };
  assert.deepEqual(await save(options), receipt);
  assert.deepEqual(await save(options), receipt);
  assert.deepEqual(writes, [{ patch: { DATA_PRIOR: '2026-11-24T12:00:00Z' }, eTag: '"3"' }]);
  await assert.rejects(save({ ...options, priorityDate: '2026-11-30' }), /Atualize o relatório/);
  assert.equal(writes.length, 1);
  const remove = { row: { ...selected, priorityDate: options.priorityDate }, priorityDate: null };
  await assert.rejects(save({ ...remove, row: { ...selected, priorityDate: '2026-11-30' } }), /Atualize o relatório/);
  assert.equal(writes.length, 1);
  assert.deepEqual(await save(remove), { id: '2', priorityDate: '' });
  assert.deepEqual(await save(remove), { id: '2', priorityDate: '' });
  assert.deepEqual(writes.slice(1), [{ patch: { DATA_PRIOR: null }, eTag: '"3"' }]);
  assert.equal(live.fields.VENCIMENTO, '2027-01-04');
});

test('priority cannot be newly assigned after settlement or refusal on the server', async () => {
  const { createDdaPriority } = await import('../src/chat/dda-priority.js');
  for (const statusFields of [{ SITUACAO: 'Pago' }, { DDA_RECUSADO: true },
    { PGTO_CONFIRMADO: true }, { DDA_CICLO_AGENDAMENTO: 'PAGO_AGENDADO' }]) {
    const live = { ...row(2, '2027-01-04'), eTag: '"3"' };
    Object.assign(live.fields, statusFields);
    const save = createDdaPriority({ repository: {
      resolveList: async () => ({ status: 'resolved', id: 'dda' }),
      getItem: async (_site, _list, _item, _query, { restrictedFields }) => ({
        ...live,
        fields: Object.fromEntries(restrictedFields.map(field => [field, live.fields[field]])),
      }),
      updateItem: async () => assert.fail('A closed DDA cannot receive a new priority'),
    } });
    await assert.rejects(save({ row: { id: '2', key: 'dda-2', priorityDate: '' },
      priorityDate: '2026-11-24' }), /Atualize o relatório/);
  }
});

test('scheduled DDAs can remove an existing priority but cannot gain a new one', async t => {
  const source = [row(1, '2026-11-25'), row(2, '2026-11-25'), row(3, '2026-11-25')];
  source[0].fields.STATUS_DDA = 'Agendado';
  source[0].fields.DATA_PRIOR = '2026-11-24';
  const dom = new JSDOM('<body><main id="app"></main></body>');
  const doc = dom.window.document;
  const view = createDdaReportView({ document: doc, now, data: {
    loadSnapshot: async () => ({ rows: source }), prioritizeDda: async () => {},
  }, schedulePayment: async () => ({ status: 'available', entries: [
    { itemId: 2, key: 'dda-2', status: 'scheduled', date: '2026-11-25' },
  ] }) });
  t.after(() => { view.destroy(); dom.window.close(); });
  await view.open();
  await tick();
  for (const id of ['1', '2']) {
    const line = doc.querySelector(`[data-dda-id="${id}"]`);
    assert.equal(line.querySelector('.ddr-schedule-cluster strong').textContent, 'AGENDADO');
  }
  assert.ok(doc.querySelector('[data-dda-id="1"] .ddr-priority-cluster'));
  assert.equal(doc.querySelector('[data-dda-prioritize="1"]').textContent, 'Não priorizar');
  assert.equal(doc.querySelector('[data-dda-prioritize="2"]'), null);
  assert.ok(doc.querySelector('[data-dda-prioritize="3"]'));
});

test('priority requires a date and stays visible until removal is confirmed and saved', async t => {
  const source = [row(1, '2026-11-25'), row(2, '2027-01-04')];
  const dom = new JSDOM('<body><main id="app"></main></body>');
  const doc = dom.window.document;
  const writes = [];
  let fail = true;
  const view = createDdaReportView({ document: doc, now, data: {
    loadSnapshot: async () => ({ rows: source }),
    async prioritizeDda({ row: selected, priorityDate }) {
      writes.push(priorityDate);
      if (fail) throw new Error('indisponível');
      source.find(item => item.id === selected.id).fields.DATA_PRIOR = priorityDate;
      return { id: selected.id, priorityDate: priorityDate ?? '' };
    },
  } });
  t.after(() => { view.destroy(); dom.window.close(); });
  await view.open();
  const ids = () => [...doc.querySelectorAll('[data-dda-id]')].map(item => item.dataset.ddaId);
  const priority = () => doc.querySelector('[data-dda-prioritize="2"]');
  const dialog = () => doc.querySelector('[data-dda-priority-dialog]');
  const date = () => dialog().querySelector('input[type=date]');
  const save = () => dialog().querySelector('button[type=submit]');
  assert.equal(priority().closest('td').className, 'ddr-status');
  assert.equal(priority().textContent, 'PRIORIZAR');
  priority().click();
  assert.equal(dialog().getAttribute('aria-label'), 'Qual a data de priorização?');
  assert.equal(doc.activeElement, date());
  save().click();
  assert.deepEqual(writes, []);
  dialog().querySelector('button[aria-label="Cancelar"]').click();
  assert.equal(doc.activeElement, priority());
  priority().click();
  date().value = '2026-11-24';
  save().click();
  await tick();
  assert.ok(dialog().querySelector('[role=alert]'));
  assert.deepEqual(ids(), ['1', '2']);
  assert.equal(date().value, '2026-11-24');
  fail = false;
  save().click();
  save().click();
  await tick();
  assert.deepEqual(writes, ['2026-11-24', '2026-11-24']);
  assert.equal(dialog(), null);
  assert.equal(doc.activeElement, priority());
  assert.deepEqual(ids(), ['2', '1']);
  const prioritized = doc.querySelector('[data-dda-id="2"][data-dda-prioritized]');
  assert.match(prioritized.querySelector('.ddr-due-date').textContent, /^04\/01\/2027/);
  const cluster = prioritized.querySelector('.ddr-status-cluster');
  assert.equal(cluster.querySelector('strong').textContent, 'Em aberto');
  assert.equal(cluster.nextElementSibling.textContent, 'DATA PRIOR24/11/2026');
  view.close();
  await view.open();
  assert.deepEqual(ids(), ['2', '1']);
  assert.equal(priority().textContent, 'Não priorizar');
  priority().click();
  assert.equal(dialog().getAttribute('aria-label'), 'Tem certeza que deseja retirar a prioridade?');
  assert.equal(date(), null);
  assert.equal(save().textContent, 'Sim');
  dialog().querySelector('button[aria-label="Não"]').click();
  assert.equal(dialog(), null);
  assert.equal(doc.activeElement, priority());
  assert.equal(writes.length, 2);
  assert.deepEqual(ids(), ['2', '1']);
  priority().click();
  fail = true;
  save().click();
  await tick();
  assert.ok(dialog().querySelector('[role=alert]'));
  assert.ok(doc.querySelector('[data-dda-id="2"][data-dda-prioritized] .ddr-priority-cluster'));
  fail = false;
  save().click();
  await tick();
  assert.equal(dialog(), null);
  assert.deepEqual(writes.slice(2), [null, null]);
  assert.equal(priority().textContent, 'PRIORIZAR');
  assert.equal(doc.activeElement, priority());
  assert.equal(doc.querySelector('[data-dda-prioritized], .ddr-priority-cluster'), null);
  assert.deepEqual(ids(), ['1', '2']);
  view.close();
  await view.open();
  assert.equal(priority().textContent, 'PRIORIZAR');
  assert.deepEqual(ids(), ['1', '2']);
});

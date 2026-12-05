import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createFinancialReportRefreshStatus } from '../src/ui/financial-report-refresh-status.js';
import { createFinancialSyncCoordinator } from '../src/chat/financial-sync-coordinator.js';
import { createDdaReportView } from '../src/ui/dda-report-view.js';
import { createNfeReportView } from '../src/ui/nfe-report-view.js';
import { createSicoobTransactionReportView } from '../src/ui/sicoob-transaction-report-view.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

test('DDA opens with the last known bank outcome and keeps a newer failure visible', async t => {
  const dom = new JSDOM('<main id="app"></main>', { pretendToBeVisual:true });
  const failedAt = Date.parse('2026-11-14T17:00:00Z');
  let emit;
  const report = createDdaReportView({ document:dom.window.document,
    data:{ loadSnapshot:async () => ({ rows:[] }) },
    loadLatestUpdate:async () => Date.parse('2026-11-14T16:00:00Z'),
    syncMonitor:{ subscribe(fn) { emit = fn; fn({ running:false, latest:null }); return () => {}; } },
  });
  t.after(() => { report.destroy(); dom.window.close(); });
  const card = () => report.element.querySelector('.ddr-summary > [data-report-refresh-status]:not([hidden])');
  await report.open();
  assert.equal(card()?.textContent, 'SUCESSO EM ATUALIZAR');
  assert.equal(card(), card().parentElement.lastElementChild);
  emit({ running:false, latest:null, latestAttempt:{ status:'failed', completedAt:failedAt } });
  assert.equal(card()?.textContent, 'ERRO AO ATUALIZAR');
  assert.equal(report.element.querySelector('[data-report-last-update] time').dateTime, '2026-11-14T16:00:00.000Z');
  report.close();
  await report.open();
  assert.equal(card()?.textContent, 'ERRO AO ATUALIZAR');
});

test('DDA opens with a failed automatic update received from the server', async t => {
  const dom = new JSDOM('<main id="app"></main>', { pretendToBeVisual:true });
  const lastSuccessfulAt = Date.parse('2026-11-14T16:00:00Z');
  const report = createDdaReportView({ document:dom.window.document,
    data:{loadSnapshot:async () => ({ rows:[] })},
    loadLatestUpdate:async () => ({lastSuccessfulAt,latestAttempt:{status:'failed',completedAt:Date.parse('2026-11-14T17:00:00Z')}}),
  });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  assert.equal(report.element.querySelector('[data-report-refresh-status]').dataset.reportRefreshStatus,'error');
  assert.equal(report.element.querySelector('[data-report-last-update] time').dateTime,'2026-11-14T16:00:00.000Z');
});

function source() {
  const listeners = new Set();
  let state = { running:false, latest:null };
  const emit = (status, running) => {
    state = { running, latest:status && { status } };
    for (const listener of listeners) listener(state);
  };
  return {
    failStart:false,
    emit,
    async start() {
      if (this.failStart) throw Error('Falha ao iniciar');
      emit('running', true);
    },
    subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
  };
}

for (const [key, create, grid, terminal] of [
  ['dda', createDdaReportView, '.ddr-summary', 'failed'],
  ['fiscal', createNfeReportView, '.nfe-metrics', 'partial'],
  ['sicoob', createSicoobTransactionReportView, '.ddr-summary', 'failed'],
]) test(`${key} shows its own manual refresh in the measurements until it finishes`, async t => {
  const dom = new JSDOM('<body><main id="app"></main></body>');
  const sources = { dda:source(), fiscal:source(), sicoob:source() };
  const group = createFinancialSyncCoordinator(sources);
  const current = sources[key];
  const successText = key === 'sicoob' ? 'COLETA CONCLUÍDA' : 'SUCESSO EM ATUALIZAR';
  let read;
  const report = create({ document:dom.window.document, data:{ loadSnapshot:() => read?.() ?? Promise.resolve({ rows:[] }) },
    syncMonitor:group.forSource(key) });
  t.after(() => { report.destroy(); group.destroy(); dom.window.close(); });
  const status = () => report.element.querySelector(`${grid} > [data-report-refresh-status]:not([hidden]) [data-refresh-status-label]`);
  const refresh = () => report.element.querySelector('.pl-refresh').click();
  await report.open();
  assert.equal(status()?.textContent, key === 'dda' ? 'RESULTADO INDISPONÍVEL' : undefined);
  refresh();
  assert.equal(status()?.textContent, 'ATUALIZAÇÃO EM ANDAMENTO');
  await flush();
  current.emit(key === 'fiscal' ? 'waiting' : 'queued', true);
  assert.equal(status()?.textContent, key === 'fiscal' ? 'AGUARDANDO NOVA TENTATIVA' : 'ATUALIZAÇÃO EM ANDAMENTO');
  let finish;
  read = () => new Promise(resolve => { finish = resolve; });
  current.emit('succeeded', false);
  assert.equal(status()?.textContent, 'ATUALIZAÇÃO EM ANDAMENTO');
  read = null;
  finish({ rows:[] });
  await flush();
  assert.equal(status()?.textContent, successText);
  current.emit(null, false); // Acknowledging the receipt does not remove the card.
  report.close();
  await report.open();
  assert.equal(status()?.textContent, successText);
  refresh();
  await flush();
  current.emit(terminal, false);
  await flush();
  assert.equal(status()?.textContent, key === 'sicoob' ? 'FALHA NA ATUALIZAÇÃO' : 'ERRO AO ATUALIZAR');

  refresh();
  await flush();
  read = async () => { throw Error('Falha na leitura'); };
  current.emit('succeeded', false);
  await flush();
  assert.equal(status()?.textContent, key === 'sicoob' ? 'FALHA NA ATUALIZAÇÃO' : 'ERRO AO ATUALIZAR');
  read = null;

  current.failStart = true;
  refresh();
  assert.equal(status()?.textContent, 'ATUALIZAÇÃO EM ANDAMENTO');
  await flush();
  assert.equal(status()?.textContent, key === 'sicoob' ? 'FALHA NA ATUALIZAÇÃO' : 'ERRO AO ATUALIZAR');
});

test('DDA keeps the card during a manual report reload without a sync monitor', async t => {
  const dom = new JSDOM('<body><main id="app"></main></body>');
  let rejectReload;
  const report = createDdaReportView({ document:dom.window.document, data:{
    loadSnapshot:() => rejectReload === undefined
      ? Promise.resolve({ rows:[] }) : new Promise((resolve, reject) => { rejectReload = reject; }),
  } });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  rejectReload = null;
  report.element.querySelector('.pl-refresh').click();
  const status = () => report.element.querySelector('.ddr-summary > [data-report-refresh-status]');
  assert.equal(status()?.textContent, 'ATUALIZAÇÃO EM ANDAMENTO');
  rejectReload(Error('Falha na leitura'));
  await flush();
  assert.equal(status()?.textContent, 'ERRO AO ATUALIZAR');
});

test('a newer confirmed collection clears a previous monitor error', t => {
  const dom = new JSDOM();
  t.after(() => dom.window.close());
  const status = createFinancialReportRefreshStatus(dom.window.document);
  const failedAt = '2026-11-14T16:02:00Z';
  status.observe({ refreshStatus: 'error', latest: { completedUtc: failedAt } });
  status.setLatestAttempt({ status: 'succeeded', completedAt: Date.parse('2026-11-14T15:00:00Z') });
  assert.equal(status.element.dataset.reportRefreshStatus, 'error');
  status.setLatestAttempt({ status: 'succeeded', completedAt: Date.parse('2026-11-14T17:00:00Z') });
  assert.equal(status.element.hidden, true);
});

test('Sicoob opens with the last confirmed failure and clears it after a successful scheduled run', async t => {
  const dom = new JSDOM('<body><main id="app"></main></body>');
  const lastSuccessfulAt = Date.parse('2026-11-13T23:10:00Z');
  let latest = { status: 'failed', completedAt: Date.parse('2026-11-14T18:10:00Z'), lastSuccessfulAt };
  const rows = [{
    id: '1',
    fields: { ORIGEMMOVIMENTACAO: 'SICOOB', OPERACAO: 'DÉBITO', Created: '2026-11-14T17:09:00Z' },
  }];
  const report = createSicoobTransactionReportView({
    document: dom.window.document,
    data: { loadSnapshot: async () => ({ rows }) },
    loadLatestAttempt: async () => latest,
  });
  t.after(() => { report.destroy(); dom.window.close(); });
  const card = () => report.element.querySelector('.ddr-summary > [data-report-refresh-status]:not([hidden])');
  const updatedAt = () => report.element.querySelector('[data-report-last-update] time').dateTime;
  await report.open();
  await flush();
  assert.equal(card()?.textContent, 'FALHA NA ATUALIZAÇÃO');
  assert.equal(card()?.dataset.reportRefreshStatus, 'error');
  assert.equal(updatedAt(), '2026-11-13T23:10:00.000Z');
  assert.match(report.element.querySelector('[data-report-last-update]').textContent, /Última coleta concluída/);
  report.close();

  const recoveryAt = Date.parse('2026-11-14T23:10:00Z');
  latest = { status: 'succeeded', completedAt: recoveryAt, lastSuccessfulAt: recoveryAt };
  await report.open();
  await flush();
  assert.equal(card(), null);
  assert.equal(updatedAt(), '2026-11-14T23:10:00.000Z');
});

test('a criação de um item no SharePoint não comprova uma consulta bancária', async t => {
  const dom = new JSDOM('<body><main id="app"></main></body>');
  const report = createSicoobTransactionReportView({
    document: dom.window.document,
    data: { loadSnapshot: async () => ({ rows: [{
      id: '1',
      fields: { ORIGEMMOVIMENTACAO: 'SICOOB', OPERACAO: 'DÉBITO', Created: '2026-11-14T17:09:00Z' },
    }] }) },
  });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  assert.equal(report.element.querySelector('[data-report-last-update] time').textContent, '—');
  report.element.querySelector('.pl-refresh').click();
  await flush();
  assert.equal(report.element.querySelector('[data-refresh-status-label]').textContent, 'LISTA RECARREGADA');
  assert.equal(report.element.querySelector('[data-report-last-update] time').textContent, '—');
});

test('uma coleta manual confirmada substitui uma falha mais antiga do Sicoob', async t => {
  const dom = new JSDOM('<body><main id="app"></main></body>');
  let notify;
  const lastSuccessfulAt = Date.parse('2026-11-13T23:10:00Z');
  const failed = { status: 'failed', completedAt: Date.parse('2026-11-14T18:10:00Z'), lastSuccessfulAt };
  const report = createSicoobTransactionReportView({
    document: dom.window.document,
    data: { loadSnapshot: async () => ({ rows: [] }) },
    loadLatestAttempt: async () => failed,
    syncMonitor: { subscribe(listener) { notify = listener; } },
  });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  await flush();
  const status = () => report.element.querySelector('[data-refresh-status-label]').textContent;
  assert.equal(status(), 'FALHA NA ATUALIZAÇÃO');
  notify({ running: true });
  const completedUtc = '2026-11-14T19:10:00.000Z';
  notify({ running: false, latest: { status: 'succeeded', completedUtc }, lastSuccessfulAt: Date.parse(completedUtc) });
  await flush();
  assert.equal(status(), 'COLETA CONCLUÍDA');
  assert.equal(report.element.querySelector('[data-report-last-update] time').dateTime, completedUtc);
});

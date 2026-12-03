import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createTrancidReportView } from '../src/ui/trancid-report-view.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const normalized = node => node.textContent.replace(/\s+/g, ' ');
const report = (month = '2026-11') => ({
  month, years: [2026, 2025], stale: false, checkedAt: '2026-11-06T18:00:00Z',
  rows: [
    { date: month + '-06', amountCents: 22000 },
    { date: month + '-06', amountCents: 22000 },
    { date: month + '-01', amountCents: 7500 },
  ],
});

function setup(t, loadReport = async ({ month }) => report(month)) {
  const dom = new JSDOM('<!doctype html><body><main id="app"><button id="trigger">Trancid</button></main></body>');
  let closes = 0;
  const view = createTrancidReportView({ document: dom.window.document, loadReport, onClose: () => closes++ });
  t.after(() => { view.destroy(); dom.window.close(); });
  return { dom, doc: dom.window.document, view, root: view.element, closes: () => closes };
}
function change(ctx, name, value) {
  const control = ctx.root.querySelector('[name="' + name + '"]'); control.value = value;
  control.dispatchEvent(new ctx.dom.window.Event('change', { bubbles: true }));
}
const refresh = root => root.querySelector('[data-action="refresh-trancid-report"]');
const rows = root => [...root.querySelectorAll('tbody tr')].map(row => [...row.cells].map(normalized));

test('shows just the order date and loaded amount, keeping identical loads as separate rows', async t => {
  const ctx = setup(t);
  const initial = report();
  initial.rows[0].card = '12345678901234';
  initial.rows[0].supplier = 'FORNECEDOR FICTÍCIO';
  initial.rows[0].balanceCents = 3999;
  assert.equal(await ctx.view.open({ initialSnapshot: initial }), true);
  assert.deepEqual([...ctx.root.querySelectorAll('thead th')].map(normalized), ['Data do pedido', 'Valor carregado']);
  assert.deepEqual(rows(ctx.root), [
    ['06/11/2026', 'R$ 220,00'],
    ['06/11/2026', 'R$ 220,00'],
    ['01/11/2026', 'R$ 75,00'],
  ]);
  assert.doesNotMatch(ctx.root.textContent, /12345678901234|FORNECEDOR FICTÍCIO|Saldo|Variação|R\$\s*39,99/i);
});

test('month and year select the loads to display and refresh requests the current selection', async t => {
  const calls = [], ctx = setup(t, async options => {
    calls.push(options);
    return report(options.month);
  });
  await ctx.view.open({ initialSnapshot: report() });
  change(ctx, 'month', '10'); await tick();
  assert.equal(calls.at(-1).month, '2026-10');
  assert.equal(calls.at(-1).refresh, false);
  assert.deepEqual(rows(ctx.root).map(row => row[0]), ['06/10/2026', '06/10/2026', '01/10/2026']);
  change(ctx, 'year', '2025'); await tick();
  assert.equal(calls.at(-1).month, '2025-10');
  assert.equal(rows(ctx.root)[0][0], '06/10/2025');
  refresh(ctx.root).click(); await tick();
  assert.equal(calls.at(-1).refresh, true);
  assert.equal(calls.at(-1).month, '2025-10');
});

test('a new period clears previous rows and aborts a superseded query', async t => {
  const pending = [], ctx = setup(t, options => new Promise(resolve => pending.push({ ...options, resolve })));
  await ctx.view.open({ initialSnapshot: report() });
  change(ctx, 'month', '10'); await tick();
  assert.deepEqual(rows(ctx.root), []);
  change(ctx, 'month', '12'); await tick();
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve(report('2026-12')); await tick();
  pending[0].resolve(report('2026-10')); await tick();
  assert.equal(rows(ctx.root)[0][0], '06/12/2026');
  refresh(ctx.root).click(); await tick();
  ctx.view.close(); assert.equal(pending[2].signal.aborted, true);
  pending[2].resolve(report('2026-12')); await tick();
  assert.equal(ctx.root.hidden, true);
  assert.deepEqual(rows(ctx.root), []);
});

test('a failed refresh keeps same-period loads and a successful retry clears the stale notice', async t => {
  let fail = true;
  const ctx = setup(t, async () => {
    if (fail) throw new Error('sensitive upstream detail');
    return report();
  });
  await ctx.view.open({ initialSnapshot: { ...report(), stale: true } });
  assert.match(normalized(ctx.root.querySelector('.trancid-notice')), /última consulta/i);
  refresh(ctx.root).click(); await tick();
  assert.equal(rows(ctx.root).length, 3);
  assert.match(normalized(ctx.root.querySelector('.trancid-notice')), /não foi possível/i);
  assert.doesNotMatch(ctx.root.textContent, /sensitive/);
  fail = false; refresh(ctx.root).click(); await tick();
  assert.equal(ctx.root.getAttribute('aria-busy'), 'false');
  assert.equal(ctx.root.querySelector('.trancid-notice').hidden, true);
});

test('dialog traps keyboard focus and restores the trigger, scroll lock and callback on dismissal', async t => {
  const ctx = setup(t), trigger = ctx.doc.getElementById('trigger'); trigger.focus(); ctx.doc.body.style.overflow = 'auto';
  await ctx.view.open({ initialSnapshot: report() });
  assert.equal(ctx.doc.getElementById('app').inert, true); assert.equal(ctx.doc.body.style.overflow, 'hidden');
  const panel = ctx.root.querySelector('[role="dialog"]'); assert.equal(ctx.doc.activeElement, panel);
  panel.dispatchEvent(new ctx.dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(ctx.doc.activeElement, ctx.root.querySelector('button'));
  panel.dispatchEvent(new ctx.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(ctx.root.hidden, true); assert.equal(ctx.doc.activeElement, trigger);
  assert.equal(ctx.doc.getElementById('app').inert, false); assert.equal(ctx.doc.body.style.overflow, 'auto'); assert.equal(ctx.closes(), 1);
  ctx.view.close(); assert.equal(ctx.closes(), 1);
});

test('first-open failures remain retryable and closing settles a pending open', async t => {
  let finish; const ctx = setup(t, () => new Promise(resolve => { finish = resolve; }));
  const opening = ctx.view.open(); await tick(); ctx.view.close();
  assert.equal(await opening, true); finish(report()); await tick(); assert.equal(ctx.root.hidden, true);
  const broken = setup(t, async () => { throw new Error('offline'); });
  assert.equal(await broken.view.open(), true);
  assert.equal(broken.root.querySelector('.trancid-notice').getAttribute('role'), 'alert');
  assert.equal(refresh(broken.root).disabled, false);
});

test('an empty response distinguishes a period without confirmed loads from a failed query', async t => {
  const ctx = setup(t, async ({ month }) => ({ ...report(month), rows: [] }));
  await ctx.view.open();
  assert.deepEqual(rows(ctx.root), []);
  assert.match(ctx.root.textContent, /Nenhuma recarga confirmada neste período/);
  assert.equal(ctx.root.getAttribute('aria-busy'), 'false');
  assert.equal(ctx.root.querySelector('[role="alert"]'), null);
});

test('exported PDF includes the two columns and both identical loads', async t => {
  const ctx = setup(t);
  const { decorateReportPrint, captureFilteredReport } = await import('../src/ui/report-print.js');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let preview;
  const shown = new Promise(resolve => { preview = resolve; });
  const printable = decorateReportPrint(ctx.view, {
    action: 'open-trancid-report',
    previewMedia: (pending, filename) => { preview({ pending, filename }); },
    loadLogo: async () => undefined,
  });
  t.after(() => printable.destroy());
  await printable.open({ initialSnapshot: report() });
  const snapshot = captureFilteredReport(ctx.root);
  const [table] = snapshot.pages[0].blocks.filter(block => block.type === 'table');
  assert.deepEqual(table.rows.map(row => row.cells.length), [2, 2, 2, 2]);
  ctx.root.querySelector('[data-action="print-report-pdf"]').click();
  const { pending, filename } = await shown;
  assert.equal(filename, 'Cartoes-Trancid.pdf');
  const blob = await pending;
  const task = getDocument({ data: new Uint8Array(await blob.arrayBuffer()), useSystemFonts: true });
  t.after(() => task.destroy());
  const pdf = await task.promise, text = [];
  for (let page = 1; page <= pdf.numPages; page++) text.push(...(await (await pdf.getPage(page)).getTextContent()).items.map(item => item.str));
  const plain = text.join(' ');
  assert.match(plain, /Cartões Trancid/);
  assert.match(plain, /Data do pedido\s+Valor carregado/);
  assert.equal(plain.match(/06\/11\/2026\s+R\$\s*220,00/g)?.length, 2);
  assert.match(plain, /01\/11\/2026\s+R\$\s*75,00/);
  assert.doesNotMatch(plain, /saldo|variação/i);
});

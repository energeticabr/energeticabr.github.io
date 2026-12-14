import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createTrancidReportView } from '../src/ui/trancid-report-view.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const normalized = node => node.textContent.replace(/\s+/g, ' ');
const report = (month = '2026-11') => {
  const loads = [
    { date: month + '-06', amountCents: 22000 },
    { date: month + '-06', amountCents: 22000 },
    { date: month + '-01', amountCents: 7500 },
  ];
  return { basis: 'paid-credit-v1', month, years: [2026, 2025], stale: false,
    rows: loads, cards: [{ id: 'opaque-1', name: 'Ana Exemplo', cardLast4: '4216', rows: loads }] };
};

const reportWithCards = (month = '2026-11') => ({
  ...report(month),
  balanceCards: [
    { name: 'Ana <b>Exemplo</b>', cardLast4: '4216', balanceCents: 12345 },
    { name: 'Bia Exemplo', cardLast4: '4217', balanceCents: 0 },
  ],
  cards: [
    {
      id: 'opaque-1', name: 'Ana <b>Exemplo</b>', cardLast4: '4216',
      latest: { date: '2026-12-03', amountCents: 12550 },
      rows: [{ date: month + '-06', amountCents: 22000 }],
    },
    { id: 'opaque-2', name: 'Bia Exemplo', cardLast4: '4217', latest: null, rows: [] },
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

test('mostra o saldo atual por cartão sem usar o total do mês ou a última recarga', async t => {
  const ctx = setup(t);
  const report = { ...reportWithCards(), basis: 'paid-credit-v1' };
  report.cards[0].rows.push({ date: '2026-11-20', amountCents: 4500 });
  await ctx.view.open({ initialSnapshot: report });
  const summary = ctx.root.querySelector('summary');
  assert.match(normalized(summary), /Saldo atual.*R\$\s*123,45.*2 recargas/);
  assert.doesNotMatch(normalized(summary), /03\/12\/2026|R\$\s*(125,50|265,00)/);
  assert.equal(ctx.root.querySelector('table[aria-label="Todas as recargas no período"]'), null);
});

test('recusa o relatório legado que não confirma pagamento e crédito', async t => {
  const ctx = setup(t, async ({ month }) => {
    const legacy = reportWithCards(month);
    delete legacy.basis;
    return legacy;
  });
  await ctx.view.open();
  assert.equal(ctx.root.querySelector('details'), null);
  assert.equal(ctx.root.querySelector('.trancid-notice').getAttribute('role'), 'alert');
});

test('shows the base dates and keeps orders with the same date as separate rows', async t => {
  const ctx = setup(t);
  const initial = report();
  initial.rows[0].card = '12345678901234';
  initial.rows[0].supplier = 'FORNECEDOR FICTÍCIO';
  initial.rows[0].balanceCents = 3999;
  Object.assign(initial.rows[0], { baseStart: '2026-11-16', baseEnd: '2026-11-22' });
  Object.assign(initial.rows[1], { baseStart: '2026-11-09', baseEnd: '2026-11-15' });
  assert.equal(await ctx.view.open({ initialSnapshot: initial }), true);
  assert.deepEqual([...ctx.root.querySelectorAll('thead th')].map(normalized), ['Data do pedido', 'Data-base', 'Valor carregado']);
  assert.deepEqual(rows(ctx.root), [
    ['06/11/2026', '16/11/2026 – 22/11/2026', 'R$ 220,00'],
    ['06/11/2026', '09/11/2026 – 15/11/2026', 'R$ 220,00'],
    ['01/11/2026', '—', 'R$ 75,00'],
  ]);
  assert.doesNotMatch(ctx.root.textContent, /12345678901234|FORNECEDOR FICTÍCIO|Variação|R\$\s*39,99/i);
});

test('shows and prints the previous month reference without changing the balance, then clears the reference on filter change', async t => {
  const ctx = setup(t);
  const december = reportWithCards('2026-12');
  december.cards[0].rows = [];
  december.cards[0].previousMonthLast = {
    date: '2026-11-26', amountCents: 5500, baseStart: '2026-12-14', baseEnd: '2026-12-20',
  };
  await ctx.view.open({ initialSnapshot: december });
  const [ana, bia] = ctx.root.querySelectorAll('details');
  ana.open = true;
  assert.match(normalized(ana), /Última recarga do mês anterior/);
  assert.match(normalized(ana.querySelector('summary')), /Saldo atual.*R\$\s*123,45.*0 recargas/);
  assert.deepEqual(rows(ana), [['26/11/2026', '14/12/2026 – 20/12/2026', 'R$ 55,00']]);
  assert.deepEqual(rows(bia), []);
  assert.match(JSON.stringify(ctx.view.capturePrint()), /Última recarga do mês anterior/);
  change(ctx, 'month', '11'); await tick();
  assert.doesNotMatch(ana.textContent, /26\/11\/2026/);
  assert.equal(ana.querySelector('.trancid-prior-notice').hidden, true);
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
  const ctx = setup(t, async ({ month }) => ({ ...report(month), cards: [], rows: [] }));
  await ctx.view.open();
  assert.deepEqual(rows(ctx.root), []);
  assert.match(ctx.root.textContent, /Nenhuma recarga paga e confirmada neste período/);
  assert.equal(ctx.root.getAttribute('aria-busy'), 'false');
  assert.equal(ctx.root.querySelector('[role="alert"]'), null);
});

test('exported PDF includes current balances and credit rows even for closed cards', async t => {
  const ctx = setup(t);
  const { decorateReportPrint } = await import('../src/ui/report-print.js');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let preview;
  const shown = new Promise(resolve => { preview = resolve; });
  const printable = decorateReportPrint(ctx.view, {
    action: 'open-trancid-report',
    previewMedia: (pending, filename) => { preview({ pending, filename }); },
    loadLogo: async () => undefined,
  });
  t.after(() => printable.destroy());
  const data = reportWithCards();
  Object.assign(data.cards[0].rows[0], { baseStart: '2026-11-09', baseEnd: '2026-11-15' });
  data.cards[0].rows.push({ date: '2026-11-06', amountCents: 22000 });
  data.cards[1].rows.push({ date: '2026-11-02', amountCents: 7500 });
  await printable.open({ initialSnapshot: data });
  const [openedCard, closedCard] = ctx.root.querySelectorAll('details');
  openedCard.open = true;
  assert.equal(closedCard.open, false);
  const snapshot = ctx.view.capturePrint();
  const tables = snapshot.pages[0].blocks.filter(block => block.type === 'table');
  assert.deepEqual(tables.map(table => table.rows.map(row => row.cells.length)), [[3, 3, 3], [3, 3]]);
  assert.equal(openedCard.open, true);
  assert.equal(closedCard.open, false);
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
  assert.match(plain, /Data do pedido\s+Data-base\s+Valor carregado/);
  assert.match(plain, /06\/11\/2026\s+09\/11\/2026\s*–\s*15\/11\/2026\s+R\$\s*220,00/);
  assert.match(plain, /06\/11\/2026\s+—\s+R\$\s*220,00/);
  assert.match(plain, /02\/11\/2026\s+—\s+R\$\s*75,00/);
  assert.match(plain, /Ana.*Cartão final 4216.*Saldo atual.*R\$\s*123,45/);
  assert.match(plain, /Bia.*Cartão final 4217/);
  assert.doesNotMatch(plain, /variação|125,50|440,00/i);
});


test('closed cards show the current balance and number of recargas in the selected month', async t => {
  const ctx = setup(t);
  await ctx.view.open({ initialSnapshot: reportWithCards() });
  const [ana, bia] = ctx.root.querySelectorAll('details');
  assert.ok(ana && bia);
  assert.equal(ana.open, false);
  assert.equal(bia.open, false);
  const summary = ana.querySelector('summary');
  assert.match(normalized(summary), /Ana <b>Exemplo<\/b>/);
  assert.equal(summary.querySelector('b'), null);
  assert.match(normalized(summary), /Cartão final 4216/);
  assert.match(normalized(summary), /Saldo atual.*R\$\s*123,45.*1 recarga/);
  assert.doesNotMatch(normalized(summary), /03\/12\/2026/);
  assert.match(normalized(bia.querySelector('summary')), /R\$\s*0,00.*0 recargas/);
  assert.doesNotMatch(ctx.root.textContent, /Variação|opaque-1|opaque-2/i);
  ana.open = true;
  assert.deepEqual([...ana.querySelectorAll('thead th')].map(normalized), ['Data do pedido', 'Data-base', 'Valor carregado']);
  assert.deepEqual(rows(ana), [['06/11/2026', '—', 'R$ 220,00']]);
  assert.equal(ctx.root.querySelector('[name="month"]').value, '11');
});

test('expanded cards and summary focus survive a filter change and a refresh', async t => {
  let finish;
  const ctx = setup(t, () => new Promise(resolve => { finish = resolve; }));
  await ctx.view.open({ initialSnapshot: reportWithCards() });
  let ana = ctx.root.querySelector('details');
  ana.open = true;
  ana.querySelector('summary').focus();
  change(ctx, 'month', '10'); await tick();
  assert.equal(ana.open, true);
  assert.deepEqual(rows(ana), []);
  assert.equal(ana.closest('.trancid-card-list').hidden, true);
  const filtered = reportWithCards('2026-10'); filtered.cards.reverse();
  finish(filtered); await tick();
  ana = ctx.root.querySelectorAll('details')[1];
  assert.equal(ana.open, true);
  assert.equal(ctx.doc.activeElement, ana.querySelector('summary'));
  assert.match(normalized(ana.querySelector('summary')), /R\$\s*123,45.*1 recarga/);
  assert.deepEqual(rows(ana), [['06/10/2026', '—', 'R$ 220,00']]);
  refresh(ctx.root).click(); await tick();
  const updated = reportWithCards('2026-10');
  updated.cards[0].rows.push({ date: '2026-10-04', amountCents: 10000 });
  updated.balanceCards[0].balanceCents = -1099;
  finish(updated); await tick();
  ana = ctx.root.querySelector('details');
  assert.equal(ana.open, true);
  assert.match(normalized(ana.querySelector('summary')), /-R\$\s*10,99.*2 recargas/);
  ctx.view.close();
  assert.equal(ctx.root.querySelector('details'), null);
});

test('Tab from the final card and Shift+Tab from the first control stay inside the report', async t => {
  const ctx = setup(t);
  await ctx.view.open({ initialSnapshot: reportWithCards() });
  const first = ctx.root.querySelector('button');
  const last = [...ctx.root.querySelectorAll('details > summary')].at(-1);
  assert.ok(last);
  assert.equal(last.tabIndex, 0);
  first.focus();
  first.dispatchEvent(new ctx.dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(ctx.doc.activeElement, last);
  last.dispatchEvent(new ctx.dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(ctx.doc.activeElement, first);
});

test('sem o cadastro de titulares, exibe o cartão identificado pelo final', async t => {
  const ctx = setup(t), data = report();
  data.cards[0].name = '';
  await ctx.view.open({ initialSnapshot: { ...data, cardsStale: true } });
  assert.match(ctx.root.querySelector('.trancid-notice').textContent, /cadastro dos titulares.*indisponível/);
  assert.match(normalized(ctx.root.querySelector('summary')), /Titular não informado.*Cartão final 4216/);
  assert.equal(rows(ctx.root).length, 3);
});

test('the consolidated and per-card freshness notices can appear together', async t => {
  const ctx = setup(t);
  await ctx.view.open({ initialSnapshot: { ...reportWithCards(), stale: true, cardsStale: true } });
  const notice = ctx.root.querySelector('.trancid-notice').textContent;
  assert.match(notice, /recargas da última consulta disponível/);
  assert.match(notice, /cadastro dos titulares.*indisponível/);
  assert.equal(ctx.root.querySelectorAll('details').length, 2);
});

test('balance and load failures are independent and unavailable balances are distinct from zero', async t => {
  const ctx = setup(t);
  const { month, balanceCards } = reportWithCards();
  await ctx.view.open({ initialSnapshot: { month, balanceCards, loadsUnavailable: true } });
  const [ana, bia] = ctx.root.querySelectorAll('summary');
  assert.match(normalized(ana), /R\$\s*123,45/);
  assert.match(normalized(bia), /R\$\s*0,00/);
  assert.equal(ana.querySelector('.trancid-card-count').hidden, true);
  assert.match(ctx.root.querySelector('[role="alert"]').textContent, /atualizar as recargas/);
  ctx.view.close();
  await ctx.view.open({ initialSnapshot: { ...report(), balancesUnavailable: true } });
  assert.equal(ctx.root.querySelector('[aria-label="Saldo indisponível"]').textContent, '—');
  assert.equal(rows(ctx.root).length, 3);
});

test('a shared card ending never associates the wrong balance with a recharge history', async t => {
  const ctx = setup(t);
  const data = reportWithCards();
  data.cards[1].cardLast4 = data.cards[0].cardLast4;
  data.balanceCards[1].cardLast4 = data.balanceCards[0].cardLast4;
  await ctx.view.open({ initialSnapshot: data });
  assert.equal(ctx.root.querySelectorAll('[aria-label="Saldo indisponível"]').length, 2);
  assert.equal(ctx.root.querySelector('summary').querySelector('.trancid-card-total-amount').textContent, '—');
  assert.match(normalized(ctx.root.querySelectorAll('summary')[2]), /R\$\s*123,45/);
});

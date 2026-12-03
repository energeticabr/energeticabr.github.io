import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createAppController } from '../src/app-controller.js';
import { createConversationStore } from '../src/chat/conversation-store.js';
import { createSicoobOrderLink } from '../src/chat/sicoob-order-link.js';
import { renderChatMarkup } from '../src/ui/chat-view.js';
import { createSicoobTransactionReportView } from '../src/ui/sicoob-transaction-report-view.js';
import { captureFilteredReport } from '../src/ui/report-print.js';

const reportStyles = readFileSync(new URL('../src/ui/dda-report.css', import.meta.url), 'utf8');

const payment = (id, fields = {}) => ({
  id: String(id),
  fields: {
    ORIGEMMOVIMENTACAO: 'SICOOB',
    DATAPAGAMENTO: '2026-10-01T12:00:00Z',
    RAZAOSOCIALRECEBEDOR: 'Comércio Exemplo Ltda. (Loja Exemplo)',
    DESCRICAO: 'PIX ENVIADO',
    OPERACAO: 'DÉBITO',
    CONTAPAGADORA: '00001-5',
    VALOR: '0,10',
    ...fields,
  },
});

test('regulariza e reverte a vinculação no relatório com confirmação e preserva o alerta de outras linhas', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const flag = 'SICOOB_SEM_VINCULACAO_REGULAR';
  const records = [payment(1), payment(2, { CONTAPAGADORA: '00002-3' }), payment(3, { IDPEDIDO: 19 }),
    payment(4, { ORIGEMMOVIMENTACAO: 'MANUAL' })];
  const changes = [], pending = [];
  const view = createSicoobTransactionReportView({
    document: dom.window.document,
    onLinkageChange: hasPending => pending.push(hasPending),
    data: {
      loadSnapshot: async () => ({ rows: records }),
      orderLink: { async saveReview({ movementId, reviewed }) {
        changes.push([movementId, reviewed]);
        records.find(record => record.id === movementId).fields[flag] = reviewed;
        return { movementId, reviewed };
      } },
    },
  });
  t.after(() => { view.destroy(); dom.window.close(); });
  await view.open();
  const cluster = id => view.element.querySelector(`[data-sicoob-unlinked-review="${id}"]`);
  const dialog = () => view.element.querySelector('[data-sicoob-unlinked-dialog]');
  const choose = answer => [...dialog().querySelectorAll('button')].find(node => node.textContent === answer).click();
  const tick = () => new Promise(resolve => setImmediate(resolve));
  assert.equal(cluster(1)?.textContent, 'N/A');
  assert.equal(cluster(3), null);
  assert.equal(cluster(4), null);
  const account = view.element.querySelector('select[name="account"]');
  account.value = '00001-5';
  account.dispatchEvent(new dom.window.Event('change'));
  assert.equal(cluster(2), null);
  cluster(1).click();
  assert.match(dialog().textContent, /Deseja tornar a não vinculação regular\?/);
  choose('Não');
  assert.deepEqual(changes, []);
  cluster(1).click(); choose('Sim'); await tick();
  assert.equal(cluster(1)?.textContent, 'SEM VINCULAÇÃO');
  assert.equal(cluster(1).dataset.linkState, 'regularized');
  assert.equal(dom.window.document.activeElement, cluster(1));
  assert.equal(pending.at(-1), true);
  account.value = '';
  account.dispatchEvent(new dom.window.Event('change'));
  cluster(2).click(); choose('Sim'); await tick();
  assert.equal(pending.at(-1), false);
  view.close(); await view.open();
  assert.equal(cluster(1)?.textContent, 'SEM VINCULAÇÃO');
  cluster(1).click();
  assert.match(dialog().textContent, /Deseja reverter a não vinculação\?/);
  choose('Sim'); await tick();
  assert.equal(cluster(1)?.textContent, 'N/A');
  assert.equal(pending.at(-1), true);
  assert.deepEqual(changes, [['1', true], ['2', true], ['1', false]]);
});

test('o menu mostra a pendência Sicoob antes de abrir o relatório e atualiza a cor após regularizar', async t => {
  let pending = true, reportOptions;
  const actions = new Map(), renders = [];
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const controller = createAppController({
    enableSicoobMenuAlert: true,
    store: createConversationStore(),
    auth: { initialize: async () => ({ homeAccountId: 'sicoob-test' }), getToken: async () => '', signOut: async () => {} },
    view: { render: state => renders.push(state), on(type, fn) { actions.set(type, fn); return () => actions.delete(type); },
      focusComposer() {}, destroy() {} },
    native: { importSharedItems: async () => [] },
    client: { sendText: async () => ({ status: 'processed', messages: [] }) },
    pendingProvisionAttachmentsDataFactory: async () => ({ loadUpcomingPayments: async () => [] }),
    pendingConstructionDiaryDataFactory: async () => ({ loadPending: async () => [] }),
    registrationGalleryDataFactory: async () => ({ orderLink: { hasPendingUnlinked: async () => pending } }),
    sicoobTransactionReportFactory: async options => {
      reportOptions = options;
      return { open() {}, close() {}, destroy() {} };
    },
  });
  t.after(() => controller.stop());
  await controller.start(); await tick();
  const renderMenu = () => new JSDOM(renderChatMarkup({ ...renders.at(-1), messages: [{ role: 'assistant', type: 'poll',
    question: 'QUAL ÁREA VOCÊ DESEJA ACESSAR?', options: [{ id: 'group_pending', label: 'PENDÊNCIAS' }] }] }));
  const alert = renderMenu();
  assert.ok(alert.window.document.querySelector('[data-action="open-sicoob-transaction-report"][data-sicoob-alert]'));
  assert.equal(alert.window.document.querySelector('[data-dda-alert]'), null);
  alert.window.close();
  await actions.get('open-sicoob-transaction-report')({ type: 'open-sicoob-transaction-report' });
  reportOptions.onLinkageChange(false);
  assert.equal(renders.at(-1).sicoobMenuAlert, true, 'an older report snapshot cannot clear a confirmed pending alert');
  pending = false;
  reportOptions.onLinkageChange(false, { changed: true });
  await tick();
  const cleared = renderMenu();
  assert.ok(cleared.window.document.querySelector('[data-action="open-sicoob-transaction-report"]'));
  assert.equal(cleared.window.document.querySelector('[data-sicoob-alert]'), null);
  cleared.window.close();
});

test('shows the bank balance first and independently of transaction filters and printing', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let finish, reads = 0;
  const view = createSicoobTransactionReportView({ document: dom.window.document,
    data: { async loadSnapshot() { return { rows: [payment(1)] }; } },
    loadBalance: () => { reads++; return new Promise(resolve => { finish = resolve; }); },
  });
  try {
    await view.open();
    const first = () => view.element.querySelector('.sicoob-transaction-summary').firstElementChild;
    assert.match(first().textContent, /Saldo em conta corrente.*Consultando/);
    assert.match(first().nextElementSibling.textContent, /^Transações1Pagamento mais recente em 01\/10\/2026$/);
    finish({ balanceCents: -123456, asOf: '2026-11-11T21:17:00Z' });
    await new Promise(resolve => setImmediate(resolve));
    assert.match(first().textContent, /-R\$\s1\.234,56/);
    assert.match(first().querySelector('time').textContent, /18:17/);

    const search = view.element.querySelector('input[type="search"]');
    search.value = 'sem correspondência';
    search.dispatchEvent(new dom.window.Event('input'));
    assert.match(first().nextElementSibling.textContent, /^Transações0$/);
    assert.match(first().textContent, /1\.234,56/);
    assert.equal(reads, 1);

    const restore = await view.preparePrint();
    assert.doesNotMatch(JSON.stringify(captureFilteredReport(view.element)), /Saldo em conta corrente|1\.234,56/);
    restore();
    view.element.querySelector('.pl-refresh').click();
    finish(null);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(first().textContent, /Indisponível/);
    assert.equal(first().querySelector('time').hidden, true);
  } finally {
    view.destroy();
    dom.window.close();
  }
});

test('refresh starts the source sync, retains filters and rows, and reloads when bank completes before fiscal', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let listener, starts = 0, reads = 0, failRead = false;
  let balanceReads = 0;
  const monitor = { running: false, subscribe(fn) { listener = fn; fn({ running: false }); return () => { listener = null; }; },
    async start() { starts++; listener({ running: true, sourceRunning: true, notice: 'Consultando as três fontes…' }); } };
  const view = createSicoobTransactionReportView({ document: dom.window.document, syncMonitor: monitor,
    loadBalance: async () => { balanceReads++; return null; },
    data: { async loadSnapshot() { reads++; if (failRead) throw Error('offline'); return { rows: [payment(reads)] }; } } });
  try {
    await view.open();
    const search = view.element.querySelector('input[type="search"]');
    search.value = 'Loja'; search.dispatchEvent(new dom.window.Event('input'));
    const button = view.element.querySelector('.pl-refresh'); button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(starts, 1); assert.equal(reads, 1);
    assert.equal(balanceReads, 1);
    assert.equal(view.element.querySelectorAll('tbody tr').length, 1);
    assert.equal(button.disabled, true);
    listener({ running: true, sourceRunning: false, latest: { requestId: 'a'.repeat(32), status: 'succeeded' }, notice: 'Transações concluídas. Notas fiscais aguardando.' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 2); assert.equal(search.value, 'Loja'); assert.equal(button.disabled, true);
    assert.equal(balanceReads, 2);
    assert.doesNotMatch(view.element.textContent, /Notas fiscais aguardando/);
    failRead = true;
    listener({ running: true, sourceRunning: true, notice: 'Consultando…' });
    listener({ running: false, sourceRunning: false, latest: { requestId: 'b'.repeat(32), status: 'failed' }, notice: 'Falha na coleta' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(view.element.querySelectorAll('tbody tr').length, 1);
    assert.match(view.element.textContent, /última leitura/);
    listener({ running: false, sourceRunning: false, notice: 'Notas fiscais consultando…' });
    assert.match(view.element.textContent, /última leitura/);
  } finally { view.destroy(); dom.window.close(); }
});

test('retained row actions are disabled during snapshot replacement and available after it', async () => {
  const dom = new JSDOM('<main id="app"></main>'); let finish, reads = 0, attachmentReads = 0;
  const snapshot = { rows: [{ ...payment(3), hasAttachments: true }] };
  const view = createSicoobTransactionReportView({ document: dom.window.document, openMediaCollection: async () => {},
    data: { loadSnapshot: async () => ++reads === 1 ? snapshot : new Promise(resolve => { finish = resolve; }),
      listAttachments: async () => { attachmentReads++; return []; },
      orderLink: { loadOptions: async () => [] } } });
  try {
    await view.open(); view.element.querySelector('.pl-refresh').click();
    const pdf = view.element.querySelector('.sicoob-transaction-receipt');
    const pencil = view.element.querySelector('.sicoob-transaction-link-pencil');
    assert.equal(pdf.disabled, true); assert.equal(pencil.disabled, true);
    pdf.click(); pencil.click(); assert.equal(attachmentReads, 0);
    assert.equal(view.element.querySelector('.dda-provision-dialog'), null);
    finish(snapshot); await new Promise(resolve => setImmediate(resolve));
    assert.equal(view.element.querySelector('.sicoob-transaction-receipt').disabled, false);
    assert.equal(view.element.querySelector('.sicoob-transaction-link-pencil').disabled, false);
  } finally { view.destroy(); dom.window.close(); }
});

test('summarizes bank descriptions in the report and PDF while retaining full-text search', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const examples = [
    ['PIX EMITIDO OUTRA IF | Pagamento Pix identificador-exemplo', 'Pix'],
    ['DÉB.TRANSF.CONTAS DIF.TIT. INTERCREDIS |@Transferência Pix|@Recebedor fictício', 'Pix'],
    ['DÉB.TRANSF.CONTAS DIF.TIT. INTERCREDIS', 'Transferência'],
    ['DÉB. PAGAMENTO DE BOLETO INTERCREDIS', 'Boleto'],
    ['DÉB.TIT.COMPE EFETIVADO', 'Boleto'],
    ['TED ENVIADA', 'TED'],
    ['TED ENVIADA | referência: reembolso de pagamento Pix', 'TED'],
    ['DÉB. PAGAMENTO DE BOLETO | referência: pagamento Pix anterior', 'Boleto'],
    ['DOC EMITIDO', 'DOC'],
    ['DÉB. AUTOMÁTICO', 'Débito automático'],
    ['COMPRA NO CARTÃO', 'Cartão'],
    ['PAGAMENTO CONVÊNIO', 'Convênio'],
    ['TRANSFERÊNCIA ENTRE CONTAS', 'Transferência'],
    ['PAGTO SERVIÇO', 'Pagamento'],
  ];
  const view = createSicoobTransactionReportView({
    document: dom.window.document,
    data: { async loadSnapshot() {
      return { rows: examples.map(([description], index) => payment(index + 1, { DESCRICAO: description })) };
    } },
  });
  try {
    await view.open();
    assert.deepEqual([...view.element.querySelectorAll('tbody tr')].map(row => row.cells[2].textContent),
      examples.map(([, label]) => label).reverse());
    const restore = await view.preparePrint();
    const pdf = captureFilteredReport(view.element);
    const table = pdf.pages.flatMap(page => page.blocks).find(block => block.type === 'table');
    assert.deepEqual(table.rows.filter(row => !row.header).map(row => row.cells[2].runs.map(run => run.text).join('')),
      examples.map(([, label]) => label).reverse());
    restore();
    const search = view.element.querySelector('input[type="search"]');
    search.value = 'identificador-exemplo';
    search.dispatchEvent(new dom.window.Event('input'));
    assert.equal(view.element.querySelectorAll('tbody tr').length, 1);
    assert.equal(view.element.querySelector('tbody tr').cells[2].textContent, 'Pix');
  } finally {
    view.destroy();
    dom.window.close();
  }
});

test('shows all imported payments across pages and prepares all filtered rows for PDF', async () => {
  const dom = new JSDOM('<main id="app"><button>Início</button></main>');
  const { document } = dom.window;
  const opener = document.querySelector('button');
  opener.focus();
  const rows = [
    payment(1, { IDPEDIDO: 19 }),
    payment(2, { SICOOB_SEM_VINCULACAO_REGULAR: true }),
    ...Array.from({ length: 49 }, (_, index) => payment(index + 3)),
  ];
  rows.push(payment(52, {
    DATAPAGAMENTO: '2026-11-09T12:00:00Z', RAZAOSOCIALRECEBEDOR: '',
    CONTAPAGADORA: '00002-3', DESCRICAO: 'TED', REFERENCIABANCARIA: 'ref-52', VALOR: '1.200,20',
  }));
  rows.push(payment(53, { ORIGEMMOVIMENTACAO: undefined, VALOR: 9000 }));
  const calls = [];
  const view = createSicoobTransactionReportView({
    document, data: { async loadSnapshot(options) { calls.push(options); return { rows }; } },
  });
  const root = view.element;
  const rowCount = () => root.querySelectorAll('tbody tr').length;
  const unlinkedCount = () => root.querySelector('.sicoob-transaction-unlinked-count strong')?.textContent;
  try {
    await view.open();
    assert.equal(calls[0].refresh, true);
    assert.equal(rowCount(), 50);
    assert.equal(unlinkedCount(), '51');
    assert.match(root.querySelector('tbody tr').textContent, /09\/11\/2026.*N\/A.*TED.*ref-52/);
    assert.match(root.textContent, /1\.205,30/);
    root.querySelector('button[aria-label="Próxima página"]').click();
    assert.equal(rowCount(), 2);
    assert.equal(unlinkedCount(), '51');
    const restore = await view.preparePrint();
    assert.equal(rowCount(), 52);
    const pdf = captureFilteredReport(root);
    assert.doesNotMatch(JSON.stringify(pdf), /Sem vinculação/);
    const table = pdf.pages.flatMap(page => page.blocks).find(block => block.type === 'table');
    assert.equal(table.rows.filter(row => !row.header).length, 52);
    assert.equal(table.rows[1].cells[2].runs.map(run => run.text).join(''), 'TED');
    restore();
    assert.equal(rowCount(), 2);
    const search = root.querySelector('input[type="search"]');
    search.value = 'comercio exemplo';
    search.dispatchEvent(new dom.window.Event('input'));
    assert.equal(rowCount(), 50);
    assert.equal(unlinkedCount(), '50');
    assert.match(root.textContent, /R\$\s*5,10/);
    const from = root.querySelector('input[name="from"]');
    from.value = '2026-11-09';
    from.dispatchEvent(new dom.window.Event('input'));
    assert.equal(rowCount(), 0);
    assert.equal(unlinkedCount(), '0');
    view.close();
    assert.equal(document.activeElement, opener);
  } finally {
    view.destroy();
    dom.window.close();
  }
});

test('rejects a partial snapshot and supports retry', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let calls = 0;
  const view = createSicoobTransactionReportView({
    document: dom.window.document,
    data: { async loadSnapshot() { return { rows: [payment(1)], hasMore: ++calls === 1 }; } },
  });
  try {
    await view.open();
    assert.match(view.element.querySelector('[role="alert"]').textContent, /Não foi possível/);
    await assert.rejects(view.preparePrint());
    view.element.querySelector('button[aria-label^="Atualizar"]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(view.element.querySelectorAll('tbody tr').length, 1);
  } finally {
    view.destroy();
    dom.window.close();
  }
});

test('opens the payment receipt for its own movement', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const receipt = 'Comprovante-Sicoob-1234567.pdf';
  const rows = [payment(1, { RAZAOSOCIALRECEBEDOR: 'N/A' }), {
    ...payment(2, { DESCRICAO: 'BOLETO | referência: pagamento Pix anterior', REFERENCIABANCARIA: '1234567' }), hasAttachments: true,
  }];
  let opened;
  const view = createSicoobTransactionReportView({
    document: dom.window.document,
    data: {
      async loadSnapshot() { return { rows }; },
      async listAttachments(id) {
        assert.equal(id, '2');
        return [{ fileName: 'Comprovante-Sicoob-7654321.pdf' }, { fileName: receipt }];
      },
      async downloadAttachment(id, name) { return [id, name]; },
    },
    async openMediaCollection(items) {
      opened = await Promise.all(items.map(item => item.source()));
    },
  });
  try {
    await view.open();
    const buttons = view.element.querySelectorAll('button[aria-label^="Abrir comprovante"]');
    assert.equal(buttons.length, 1);
    buttons[0].click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened, [['2', receipt]]);
  } finally {
    view.destroy();
    dom.window.close();
  }
});

test('Pix proof is matched to the movement ID because its bank reference can be generic', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const name = 'Comprovante-Sicoob-Pix-3.pdf';
  let opened;
  const view = createSicoobTransactionReportView({
    document: dom.window.document,
    data: {
      async loadSnapshot() { return { rows: [{ ...payment(3, { REFERENCIABANCARIA: 'Pix' }), hasAttachments: true }] }; },
      async listAttachments() { return [{ fileName: 'Comprovante-Sicoob-Pix-2.pdf' }, { fileName: name }]; },
    },
    async openMediaCollection(items) { opened = items.map(item => item.fileName); },
  });
  try {
    await view.open();
    view.element.querySelector('.sicoob-transaction-receipt').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened, [name]);
  } finally {
    view.destroy();
    dom.window.close();
  }
});

test('opens the Energetico PDF for its own row for Pix and transfers without a numeric reference', async t => {
  for (const description of ['PIX ENVIADO', 'TRANSFERÊNCIA TED']) {
    await t.test(description, async () => {
      const dom = new JSDOM('<main id="app"></main>');
      const generated = 'Demonstrativo-Energetico-Sicoob-3.pdf';
      let opened;
      const view = createSicoobTransactionReportView({
        document: dom.window.document,
        data: {
          async loadSnapshot() { return { rows: [{ ...payment(3, { DESCRICAO: description, REFERENCIABANCARIA: 'Pagamento' }), hasAttachments: true }] }; },
          async listAttachments() { return [{ fileName: 'Demonstrativo-Energetico-Sicoob-2.pdf' }, { fileName: generated }, { fileName: 'Comprovante-Sicoob-Pix-3.pdf' }]; },
          async downloadAttachment(id, name) { return [id, name]; },
        },
        async openMediaCollection(items) { opened = await Promise.all(items.map(item => item.source())); },
      });
      try {
        await view.open();
        const button = view.element.querySelector('.sicoob-transaction-receipt');
        assert.ok(button, 'A generated PDF must be available for every transaction type');
        button.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(opened, [['3', generated]]);
      } finally { view.destroy(); dom.window.close(); }
    });
  }
});

test('Pix without a confirmed recipient is presented as pending identification', async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const view = createSicoobTransactionReportView({
    document: dom.window.document,
    data: { async loadSnapshot() {
      return { rows: [payment(1, { RAZAOSOCIALRECEBEDOR: undefined }), payment(2, { RAZAOSOCIALRECEBEDOR: 'N/A' })] };
    } },
  });
  try {
    await view.open();
    assert.deepEqual([...view.element.querySelectorAll('tbody .ddr-supplier-name')].map(node => node.textContent),
      ['Identificação pendente', 'Identificação pendente']);
  } finally {
    view.destroy();
    dom.window.close();
  }
});

const orders = [
  { id: '41', supplier: 'Outro fornecedor', amount: '1,00', label: '#41 · Outro fornecedor · Filial Norte' },
  { id: '42', supplier: 'Comércio Exemplo Ltda.', amount: '0,11', label: '#42 · Comércio Exemplo Ltda. · Filial Sul' },
  { id: '43', supplier: 'Fornecedor Diferente', amount: '0,10', label: '#43 · Fornecedor Diferente · Filial Leste' },
  { id: '44', supplier: 'Comércio Exemplo Ltda.', amount: '0,10', label: '#44 · Comércio Exemplo Ltda. · Filial Oeste' },
];
const settle = () => new Promise(resolve => setImmediate(resolve));

test('highlights linked payments on either stripe and preserves the original unlinked stripes', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const { document } = dom.window;
  const style = document.createElement('style');
  style.textContent = reportStyles;
  document.head.append(style);
  const view = createSicoobTransactionReportView({
    document,
    data: { async loadSnapshot() {
      return { rows: [payment(1, { IDPEDIDO: 525 }), payment(2, { IDPEDIDO: '526', SICOOB_PEDIDOS_ADICIONAIS: '527,inválido' }),
        payment(3), payment(4, { IDPEDIDO: '0' })] };
    } },
  });
  t.after(() => { view.destroy(); dom.window.close(); });
  await view.open();
  assert.deepEqual([...view.element.querySelectorAll('tbody tr')].map(row => [
    row.cells[5].textContent,
    dom.window.getComputedStyle(row).backgroundColor,
  ]), [
    ['N/A', 'rgba(0, 0, 0, 0)'],
    ['N/A', 'rgb(239, 246, 250)'],
    ['ID 526, ID 527', 'rgb(234, 248, 238)'],
    ['ID 525', 'rgb(234, 248, 238)'],
  ]);
});

function setupOrderLink(t, { initial, recipient, description, amount, loadOptions = async () => orders, saveError } = {}) {
  const dom = new JSDOM('<main id="app"></main>');
  const { document, Event, KeyboardEvent } = dom.window;
  let orderId = initial;
  let additionalOrders = null;
  let receiptsOpened = 0;
  const writes = [];
  const view = createSicoobTransactionReportView({
    document,
    data: {
      async loadSnapshot() {
        return { rows: [payment(7, {
          IDPEDIDO: orderId,
          SICOOB_PEDIDOS_ADICIONAIS: additionalOrders,
          ...(recipient === undefined ? {} : { RAZAOSOCIALRECEBEDOR: recipient }),
          ...(description === undefined ? {} : { DESCRICAO: description }),
          ...(amount === undefined ? {} : { VALOR: amount }),
        })] };
      },
      orderLink: {
        loadOptions,
        async loadSuppliers(ids) {
          const suppliers = new Map(orders.filter(order => ids.includes(order.id)).map(order => [order.id, order.supplier]));
          return { suppliers, incomplete:false };
        },
        async save(change) {
          writes.push(change);
          if (saveError) throw saveError;
          orderId = Number(change.orderIds[0]);
          additionalOrders = change.orderIds.slice(1).join(',');
          return { movementId: change.movementId, orderIds: change.orderIds,
            suppliers: change.orderIds.map(id => orders.find(order => order.id === id)?.supplier) };
        },
      },
      async listAttachments() {
        receiptsOpened += 1;
        return [];
      },
    },
    async openMediaCollection() {},
  });
  t.after(() => { view.destroy(); dom.window.close(); });
  const root = view.element;
  const query = selector => root.querySelector(selector);
  const linkButton = () => query('tbody button[aria-label*="pedido"]');
  const picker = () => query('.dda-provision-dialog');
  const openPicker = async () => {
    assert.ok(linkButton(), 'O pagamento deve oferecer um lápis de vinculação.');
    linkButton().click();
    await settle();
  };
  const submit = () => {
    picker().querySelector('.dda-provision-save').click();
    return document.querySelector('[data-edit-review]');
  };
  const select = id => {
    for (const choice of picker().querySelectorAll('.dda-provision-option input')) {
      if (choice.checked !== (choice.value === id)) choice.click();
    }
    return submit();
  };
  return { view, root, query, linkButton, picker, openPicker, select, submit, writes, Event, KeyboardEvent,
    receiptsOpened: () => receiptsOpened };
}

test('offers manual Sicoob order suggestions and keeps all orders searchable', async t => {
  const dates = { 41: '2026-11-09', 42: '01/10/2026', 43: '01/11/2026', 44: '2026-10-01T23:59:00-03:00' };
  const { loadOptions } = createSicoobOrderLink({ repository: {
    async resolveList() { return { status: 'resolved', id: 'orders' }; },
    async getItems() {
      return [...orders.map(({ id, supplier, amount, label }) => ({ id: id === '41' ? '2026' : id, fields: {
        FORNECEDOR: supplier, VALORTOTAL: amount, FILIAL: label.split(' · ').at(-1), DATAPEDIDO: dates[id],
      } })), { id: '40', fields: { FORNECEDOR: 'Sem cadastro', DATAPEDIDO: '2026-02-30' } }];
    },
  } });
  const { view, query, picker, openPicker, writes, Event, KeyboardEvent, linkButton, receiptsOpened } = setupOrderLink(t, { loadOptions });
  await view.open();
  assert.equal(query('thead th:last-child').textContent, 'VINCULAÇÃO');
  const { ownerDocument } = view.element;
  const style = ownerDocument.createElement('style');
  style.textContent = reportStyles;
  ownerDocument.head.append(style);
  await openPicker();
  const choices = () => [...picker().querySelectorAll('.dda-provision-option')];
  assert.deepEqual(choices().map(node => node.querySelector('input').value), ['44', '43', '42', '2026', '40']);
  const labels = choices().map(node => node.querySelector('input + span').textContent);
  assert.match(labels[0], /^#44 · 01\/10\/2026 · Comércio Exemplo Ltda\./);
  assert.match(labels[1], /^#43 · 01\/11\/2026 · Fornecedor Diferente/);
  assert.match(labels[2], /^#42 · 01\/10\/2026 · Comércio Exemplo Ltda\./);
  assert.match(labels[3], /^#2026 · 09\/11\/2026 · Outro fornecedor/);
  assert.match(labels[4], /^#40 · Sem data do pedido · Sem cadastro · Valor não informado$/);
  const chipColors = node => [...node.querySelectorAll('.report-link-comparison')].map(chip => {
    const css = ownerDocument.defaultView.getComputedStyle(chip);
    return [css.backgroundColor, css.borderColor];
  });
  const green = ['rgb(234, 248, 238)', 'rgb(83, 167, 118)'];
  const orange = ['rgb(255, 237, 213)', 'rgb(215, 121, 41)'];
  assert.deepEqual(choices().map(chipColors), [[green, green], [orange, green], [green, orange], [orange, orange], [orange, orange]]);
  assert.deepEqual(choices().map(node => Boolean(node.querySelector('.dda-provision-star'))), [true, true, true, false, false]);
  assert.match(choices()[0].textContent, /Valor igual.*Nome\/razão social semelhante/i);
  assert.match(choices()[1].textContent, /Valor igual/i);
  assert.match(choices()[2].textContent, /Nome\/razão social semelhante/i);
  assert.equal(picker().querySelector('input:checked'), null);
  assert.equal(picker().querySelector('.dda-provision-save').disabled, true);
  query('.sicoob-transaction-receipt').click();
  assert.equal(receiptsOpened(), 0);
  const search = picker().querySelector('input[type="search"]');
  search.value = 'Filial Norte';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  assert.deepEqual(choices().map(node => node.querySelector('input').value), ['2026']);
  search.value = '2026';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  assert.deepEqual(choices().map(node => node.querySelector('input').value), ['2026']);
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(picker(), null);
  assert.equal(view.element.hidden, false);
  assert.equal(view.element.ownerDocument.activeElement, linkButton());
  assert.deepEqual(writes, []);
});

test('shows amount-only recommendations when bank recipient identification is pending', async t => {
  const { view, picker, openPicker } = setupOrderLink(t, { recipient: 'N/A' });
  await view.open();
  await openPicker();
  const recommended = [...picker().querySelectorAll('.dda-provision-star')].map(star => star.parentElement);
  assert.deepEqual(recommended.map(node => node.querySelector('input').value).sort(), ['43', '44']);
  assert.ok(recommended.every(node => /Valor igual/i.test(node.textContent)));
});

test('totals Sicoob orders across searches and fills every checked row green on an exact match', async t => {
  const { view, picker, openPicker, Event } = setupOrderLink(t, {
    amount: '1.497,44',
    loadOptions: async () => [
      { id: '548', supplier: 'Escoramento', amount: '55,00' },
      { id: '547', supplier: 'Armação', amount: 1442.44 },
      { id: '546', supplier: 'Comércio Exemplo', amount: 'R$ 1.497,44' },
      { id: '545', supplier: 'Sem valor', amount: null },
    ],
  });
  const { ownerDocument } = view.element;
  const style = ownerDocument.createElement('style');
  style.textContent = reportStyles;
  ownerDocument.head.append(style);
  await view.open();
  await openPicker();

  const total = picker().querySelector('output');
  assert.ok(total);
  assert.equal(total.nextElementSibling.textContent, 'Cancelar');
  const check = id => picker().querySelector(`input[value="${id}"]`);
  const fill = id => ownerDocument.defaultView.getComputedStyle(check(id).parentElement).backgroundColor;
  const search = picker().querySelector('input[type="search"]');
  const filter = query => {
    search.value = query;
    search.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const green = 'rgb(234, 248, 238)';
  assert.equal(total.textContent, 'Total selecionado R$\u00a00,00');
  check('546').click();
  assert.equal(total.textContent, 'Total selecionado R$\u00a01.497,44');
  assert.equal(fill('546'), green);
  assert.notEqual(fill('548'), green);
  check('548').click();
  assert.equal(total.textContent, 'Total selecionado R$\u00a01.552,44');
  assert.notEqual(fill('546'), green);
  check('546').click();
  assert.equal(total.textContent, 'Total selecionado R$\u00a055,00');
  filter('Armação');
  check('547').click();
  assert.equal(total.textContent, 'Total selecionado R$\u00a01.497,44');
  assert.equal(fill('547'), green);
  filter('');
  assert.equal(fill('548'), green);
  assert.equal(fill('547'), green);
  assert.notEqual(fill('546'), green);
  check('545').click();
  assert.equal(total.textContent, 'Total selecionado R$\u00a01.497,44 (parcial)');
  assert.notEqual(fill('548'), green);
  check('545').click();
  assert.equal(fill('548'), green);
  check('547').click();
  assert.notEqual(fill('548'), green);
});

test('does not confirm the selection total against a malformed Sicoob reference amount', async t => {
  const { view, picker, openPicker } = setupOrderLink(t, {
    amount: '1.2,34',
    loadOptions: async () => [{ id: '548', supplier: 'Fornecedor Exemplo', amount: '12,34' }],
  });
  await view.open();
  await openPicker();
  picker().querySelector('input[value="548"]').click();
  assert.equal(picker().querySelector('output').textContent, 'Total selecionado R$\u00a012,34');
  assert.equal(picker().querySelector('[data-selection-amount-match]'), null);
});

test('uses the supplier of a confirmed link for a pending recipient and keeps it on refresh', async t => {
  const { view, query, picker, openPicker, select, Event } = setupOrderLink(t, { recipient: 'N/A' });
  const recipient = () => query('tbody .ddr-supplier-name').textContent;
  await view.open();
  assert.equal(recipient(), 'Identificação pendente');
  await openPicker();
  select('44').querySelector('[data-edit-review-confirm]').click();
  await settle();
  assert.equal(recipient(), orders[3].supplier);
  assert.equal(picker(), null);
  const search = query('input[name="search"]');
  search.value = orders[3].supplier;
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await openPicker();
  select('41').querySelector('[data-edit-review-confirm]').click();
  await settle();
  assert.equal(query('tbody tr'), null);
  assert.match(query('.ddr-empty').textContent, /Nenhuma transação/);
  assert.equal(picker(), null);
  view.close();
  await view.open();
  search.value = orders[0].supplier;
  search.dispatchEvent(new Event('input', { bubbles: true }));
  assert.equal(recipient(), orders[0].supplier);
});

for (const bankRecipient of ['N/A', 'Beneficiário informado pelo Sicoob']) {
test(`appends the linked supplier to boleto recipient ${bankRecipient} through linking, reopen and PDF`, async t => {
  const { view, root, query, openPicker, select, picker } = setupOrderLink(t, {
    recipient: bankRecipient, description: 'PAGAMENTO BOLETO',
  });
  await view.open();
  assert.equal(query('tbody .ddr-supplier-name').textContent, bankRecipient);
  assert.equal(query('tbody .ddr-money').textContent, 'R$\u00a00,10');
  await openPicker();
  select('41').querySelector('[data-edit-review-confirm]').click();
  await settle();
  assert.equal(query('tbody .ddr-supplier-name').textContent, `${bankRecipient} (Outro fornecedor)`);
  assert.equal(query('tbody .ddr-money').textContent, 'R$\u00a00,10');
  assert.equal(picker(), null);
  view.close();
  await view.open();
  assert.equal(query('tbody .ddr-supplier-name').textContent, `${bankRecipient} (Outro fornecedor)`);
  assert.equal(query('tbody .ddr-money').textContent, 'R$\u00a00,10');
  const restore = await view.preparePrint();
  const pdf = captureFilteredReport(root);
  const table = pdf.pages.flatMap(page => page.blocks).find(block => block.type === 'table');
  assert.equal(table.rows[1].cells[1].runs.map(run => run.text).join(''), `${bankRecipient} (Outro fornecedor)`);
  assert.match(table.rows[1].cells[4].runs.map(run => run.text).join(''), /^R\$\s0,10$/);
  restore();
});
}

test('returns to the Sicoob report after linking or replacing an order and retains it through refresh, reopen and PDF', async t => {
  const { view, root, query, linkButton, picker, openPicker, select, writes, Event } = setupOrderLink(t);
  const { ownerDocument: document } = root;
  const style = document.createElement('style');
  style.textContent = reportStyles;
  document.head.append(style);
  await view.open();
  const search = query('input[name="search"]');
  search.value = 'Comércio Exemplo';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  const unlinked = query('.sicoob-transaction-unlinked-count');
  assert.equal(unlinked?.querySelector('strong').textContent, '1');
  assert.equal(document.defaultView.getComputedStyle(unlinked).backgroundColor, 'rgb(165, 20, 42)');
  const scroll = query('.ddr-content');
  scroll.scrollTop = 95;
  const paymentRow = query('tbody tr');
  const originalPayment = [...paymentRow.cells].slice(0, 5).map(cell => cell.textContent);
  await openPicker();
  let review = select('44');
  assert.match(review.querySelector('thead').textContent, /AntesDepois/);
  assert.equal(review.querySelector('tbody td:nth-child(2)').textContent, '—');
  assert.match(review.querySelector('tbody td:nth-child(3)').textContent, /#44/);
  review.querySelector('[data-edit-review-cancel]').click();
  await settle();
  assert.deepEqual(writes, []);
  assert.equal(query('tbody td:last-child').textContent, 'N/A');
  assert.equal(document.defaultView.getComputedStyle(paymentRow).backgroundColor, 'rgba(0, 0, 0, 0)');
  review = select('44');
  review.querySelector('[data-edit-review-confirm]').click();
  await settle();
  assert.equal(writes.length, 1);
  const { signal, ...change } = writes[0];
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(change, { movementId: '7', orderIds: ['44'], expectedOrderIds: [] });
  assert.equal(root.hidden, false);
  assert.equal(query('tbody tr'), paymentRow);
  assert.equal(scroll.scrollTop, 95);
  assert.equal(search.value, 'Comércio Exemplo');
  assert.deepEqual([...paymentRow.cells].slice(0, 5).map(cell => cell.textContent), originalPayment);
  assert.equal(query('tbody td:last-child').textContent, 'ID 44');
  assert.equal(unlinked.querySelector('strong').textContent, '0');
  assert.equal(document.defaultView.getComputedStyle(unlinked).backgroundColor, 'rgb(234, 244, 247)');
  assert.equal(document.defaultView.getComputedStyle(paymentRow).backgroundColor, 'rgb(234, 248, 238)');
  assert.equal(picker(), null);
  assert.equal(root.ownerDocument.activeElement, linkButton());

  await openPicker();
  assert.equal(picker().querySelector('input:checked').value, '44');
  review = select('43');
  assert.equal(review.querySelector('tbody td:nth-child(2)').textContent, 'ID 44');
  review.querySelector('[data-edit-review-confirm]').click();
  await settle();
  assert.deepEqual(writes[1].expectedOrderIds, ['44']);
  assert.equal(query('tbody td:last-child').textContent, 'ID 43');
  assert.equal(picker(), null);

  query('button[aria-label^="Atualizar"]').click();
  await settle();
  assert.equal(query('tbody td:last-child').textContent, 'ID 43');
  view.close();
  await view.open();
  assert.equal(query('tbody td:last-child').textContent, 'ID 43');
  const restore = await view.preparePrint();
  const pdf = captureFilteredReport(root);
  const table = pdf.pages.flatMap(page => page.blocks).find(block => block.type === 'table');
  assert.equal(table.rows[1].cells[5].runs.map(run => run.text).join(''), 'ID 43');
  assert.deepEqual(table.rows[1].cells.map(cell => cell.background), Array(6).fill([234 / 255, 248 / 255, 238 / 255]));
  assert.equal(linkButton(), null);
  restore();
  assert.ok(linkButton());
});

test('selects orders across searches and shows every saved link on reopen and in the PDF', async t => {
  const { view, root, query, openPicker, picker, submit, writes, Event } = setupOrderLink(t, { initial: 44 });
  await view.open();
  await openPicker();
  assert.deepEqual([...picker().querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value), ['44']);
  const search = picker().querySelector('input[type="search"]');
  search.value = 'Filial Norte';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  picker().querySelector('input[value="41"]').click();
  assert.match(picker().querySelector('[role="status"]').textContent, /2 pedidos selecionados/);
  const review = submit();
  assert.match(review.querySelector('tbody td:nth-child(3)').textContent, /#44[\s\S]*#41/);
  review.querySelector('[data-edit-review-confirm]').click();
  await settle();
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].orderIds, ['44', '41']);
  assert.deepEqual(writes[0].expectedOrderIds, ['44']);
  assert.equal(query('tbody td:last-child').textContent, 'ID 44, ID 41');

  view.close();
  await view.open();
  const reportSearch = query('input[name="search"]');
  reportSearch.value = 'ID 41';
  reportSearch.dispatchEvent(new Event('input', { bubbles: true }));
  assert.equal(query('tbody td:last-child').textContent, 'ID 44, ID 41');
  const restore = await view.preparePrint();
  const pdf = captureFilteredReport(root);
  const table = pdf.pages.flatMap(page => page.blocks).find(block => block.type === 'table');
  assert.equal(table.rows[1].cells[5].runs.map(run => run.text).join(''), 'ID 44, ID 41');
  restore();

  await openPicker();
  assert.deepEqual([...picker().querySelectorAll('input:checked')].map(input => input.value), ['44', '41']);
  picker().querySelector('input[value="41"]').click();
  submit().querySelector('[data-edit-review-confirm]').click();
  await settle();
  assert.deepEqual(writes[1].orderIds, ['44']);
  assert.equal(query('tbody tr'), null);
});

test('a failed Sicoob order link write leaves the prior ID and reports the error', async t => {
  const { view, query, openPicker, select, picker } = setupOrderLink(t, { initial: 42, saveError: new Error('Conflict') });
  await view.open();
  await openPicker();
  select('43').querySelector('[data-edit-review-confirm]').click();
  await settle();
  assert.match(picker().querySelector('[role="alert"]').textContent, /Não foi possível/);
  assert.equal(query('tbody td:last-child').textContent, 'ID 42');
  assert.equal(picker().querySelector('.dda-provision-save').disabled, false);
});

test('closing the Sicoob report cancels a pending picker load', async t => {
  let pendingSignal;
  const { view, openPicker, picker } = setupOrderLink(t, {
    loadOptions: ({ signal }) => {
      pendingSignal = signal;
      return new Promise(resolve => signal.addEventListener('abort', () => resolve(orders), { once: true }));
    },
  });
  await view.open();
  await openPicker();
  view.close();
  await settle();
  assert.equal(pendingSignal.aborted, true);
  assert.equal(picker(), null);
});

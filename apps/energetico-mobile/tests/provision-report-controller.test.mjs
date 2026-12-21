import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppController } from '../src/app-controller.js';
import { createConversationStore } from '../src/chat/conversation-store.js';
import { createChatView } from '../src/ui/chat-view.js';
import { JSDOM } from 'jsdom';

function harness(options = {}) {
  let sequence = 0;
  const handlers = new Map(), calls = [], renders = [];
  const view = {
    render(state) { renders.push(state); },
    on(type, handler) { handlers.set(type, handler); return () => handlers.delete(type); },
    emit(type, value = {}) { return handlers.get(type)?.({ type, ...value }); },
    focusComposer() {}, destroy() { handlers.clear(); },
  };
  const account = { homeAccountId: 'provision-user', name: 'Usuário' };
  const auth = {
    initialize: async () => account, signIn: async () => account,
    getToken: async () => 'sharepoint-token', signOut: async () => {}, ...options.auth,
  };
  const client = {
    async sendText(payload) { calls.push(payload); return { status: 'processed', messages: [] }; },
  };
  const store = createConversationStore({ randomUUID: () => `provision-${++sequence}` });
  const controller = createAppController({
    store, view, auth, client, native: { importSharedItems: async () => [] },
    pendingProvisionAttachmentsDataFactory: async () => ({ loadUpcomingPayments: async () => [] }),
    ...options, auth,
  });
  return { controller, view, auth, calls, renders, store };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const authRequired = () => Object.assign(new Error('Expired'), { code: 'AUTH_REQUIRED' });

test('check do relatório mantém um único carregamento até o detalhamento do descritivo', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  const store = createConversationStore({ historyMode: 'current-step' });
  let settle, closed = false, progress;
  const replies = [];
  const percentages = [];
  const menu = { type: 'poll', question: 'QUAL ÁREA VOCÊ DESEJA ACESSAR?', options: [{ id: 'group_pending', label: 'PENDÊNCIAS' }] };
  const responses = {
    portal_confirm_main_menu: { messages: [menu], resetConversation: true, activeFlow: null },
    group_pending: { messages: [{ type: 'poll', question: 'ESCOLHA O TIPO DE PENDÊNCIA', options: [{ id: 'pending_payment_provisions', label: 'PROVISÕES PGTO PENDENTES' }] }] },
    pending_payment_provisions: { messages: [{ type: 'poll', question: 'QUAL GRUPO DE PROVISÕES DESEJA VER?', options: [{ id: 'pending_payment_settlement', label: 'BAIXAR PAGAMENTO AGENDADO' }] }] },
    pending_payment_settlement: { activeFlow: { id: 'payment_settlement' }, messages: [{ type: 'poll', question: 'QUAL PAGAMENTO AGENDADO FOI PAGO?', options: [{ id: 'provision_description:46', label: '46 - SWILE' }] }] },
    'provision_description:46': { activeFlow: { id: 'payment_settlement' }, messages: [{ type: 'poll', question: 'DETALHAMENTO — DESCRITIVO 46', detail_table: { kind: 'provision_settlement_review', descriptionId: '46' }, options: [{ id: 'description_review_submit', label: 'SUBMETER' }] }] },
  };
  const h = harness({
    store, view: { ...view, render(state) {
      view.render(state);
      const badge = root.querySelector('.chat-progress--settlement [role="progressbar"]');
      if (badge) percentages.push(badge.getAttribute('aria-valuenow'));
    } },
    client: { async sendText({ replyId }) {
      if (replyId === 'input_continue') return { status: 'processed', messages: [menu], activeFlow: null };
      replies.push(replyId);
      assert.ok(closed);
      const loading = root.querySelector('.chat-progress--settlement');
      assert.ok(loading);
      progress ||= loading;
      assert.equal(loading, progress, 'o mesmo carregamento permanece montado');
      assert.equal(root.querySelectorAll('.chat-progress').length, 1);
      assert.match(loading.textContent, /Carregando detalhamento da baixa/);
      assert.doesNotMatch(root.textContent, /ESCOLHA O TIPO DE PENDÊNCIA|QUAL GRUPO DE PROVISÕES|QUAL PAGAMENTO AGENDADO/);
      assert.ok(root.querySelector('#chatDraft').disabled);
      assert.ok(responses[replyId], `resposta inesperada: ${replyId}`);
      return { status: 'processed', ...responses[replyId] };
    } },
    paymentLedgerDataFactory: async () => ({}),
    provisionReportFactory: async ({ onSettleProvision }) => {
      settle = onSettleProvision;
      return { open() {}, close() { closed = true; }, destroy() {} };
    },
  });
  t.after(() => { h.controller.stop(); dom.window.close(); });
  await h.controller.start();
  root.querySelector('[data-action="open-provision-report"]').click();
  for (let attempt = 0; attempt < 20 && !settle; attempt++) await tick();
  assert.ok(settle);
  assert.equal(await settle({ id: '46', sourceKind: 'provision-description' }), true);
  assert.ok(percentages.every(value => value !== null && /^\d+$/.test(value)), 'o progresso deve ser numérico desde a abertura');
  assert.deepEqual([...new Set(percentages.map(Number))], [0, 33, 50, 66, 100]);
  assert.ok(percentages.every((value, index) => index === 0 || Number(value) >= Number(percentages[index - 1])), 'o progresso não deve regredir entre as respostas da VM');
  assert.ok(replies.includes('pending_payment_provisions'));
  assert.equal(replies.at(-1), 'provision_description:46');
  assert.match(root.textContent, /DETALHAMENTO — DESCRITIVO 46/);
  assert.equal(root.querySelector('.chat-progress--settlement'), null);
  assert.equal(root.querySelector('#chatDraft').disabled, false);
});

test('provision report HOME event opens one local report with authenticated scopes and unchanged query options', async t => {
  let opens = 0, destroys = 0, sourceCreates = 0, receivedOptions, receivedScopes, token;
  const options = { signal: new AbortController().signal, filters: { startDate: '2026-10-01' } };
  const snapshot = { provisions: [{ id: '42', supplier: 'Fornecedor', total: 120 }], launches: [] };
  let loaded;
  const h = harness({
    paymentLedgerDataFactory: async ({ tokenProvider }) => {
      sourceCreates++;
      return { async loadProvisionReportSnapshot(query) {
        receivedOptions = query;
        token = await tokenProvider(['Sites.Read.All']);
        return snapshot;
      } };
    },
    provisionReportFactory: async ({ data }) => ({
      async open() { opens++; loaded = await data.loadProvisionReportSnapshot(options); },
      destroy() { destroys++; },
    }),
  });
  h.auth.getToken = async scopes => { receivedScopes = scopes; return 'sharepoint-token'; };
  t.after(() => h.controller.stop());
  await h.controller.start();
  const before = h.calls.length;
  const results = await Promise.all([h.view.emit('open-provision-report'), h.view.emit('open-provision-report')]);
  assert.deepEqual(results, [true, true]);
  assert.equal(opens, 1);
  assert.equal(sourceCreates, 1);
  assert.equal(receivedOptions, options);
  assert.deepEqual(receivedScopes, ['Sites.Read.All']);
  assert.equal(token, 'sharepoint-token');
  assert.equal(loaded, snapshot);
  assert.equal(h.calls.length, before);
  await h.view.emit('sign-out');
  assert.equal(destroys, 1);
});

test('provision report sync invalidates cached SharePoint rows only after VM confirms flow completion',async t=>{
  let data,reads=0,starts=0,statusReads=0;
  const id='c'.repeat(32);
  const h=harness({
    client:{
      refreshRecurringProvisions:async()=>{starts++;return {status:'running',requestId:id};},
      getRecurringProvisionRefreshStatus:async()=>{statusReads++;return {status:'completed',requestId:id};},
    },
    paymentLedgerDataFactory:async()=>({loadProvisionReportSnapshot:async()=>({provisions:[{id:String(++reads)}],recurrences:[]})}),
    provisionReportFactory:async options=>{data=options.data;return {open:()=>data.loadProvisionReportSnapshot(),destroy(){}};},
  });
  t.after(()=>h.controller.stop());await h.controller.start();
  await h.view.emit('open-provision-report');
  assert.equal(starts,0);assert.equal(reads,1);
  await data.syncRecurringProvisions({signal:new AbortController().signal});
  assert.equal(starts,1);assert.equal(statusReads,1);
  const result=await data.loadProvisionReportSnapshot();
  assert.equal(reads,2);assert.equal(result.provisions[0].id,'2');
});

test('provision report delegates a confirmed deletion to the same authenticated source and invalidates its snapshot', async t => {
  let data, sourceCreates = 0, reads = 0;
  const context = { id: '42', children: [{ id: '144' }] };
  const h = harness({
    paymentLedgerDataFactory: async () => ({
      loadProvisionReportSnapshot: async () => ({ provisions: [{ id: String(++reads) }], recurrences: [] }),
    }),
    pendingProvisionAttachmentsDataFactory: async ({ sourceKind, assertSession, tokenProvider }) => {
      if (sourceKind !== 'provision-description') return { loadUpcomingPayments: async () => [] };
      sourceCreates++;
      return {
        async previewDeletion(id) {
          assertSession();
          assert.equal(await tokenProvider(['Sites.Read.All']), 'sharepoint-token');
          assert.equal(id, context.id);
          return context;
        },
        async deleteDescription(preview, options) {
          assertSession();
          assert.equal(preview, context);
          assert.deepEqual(options, { confirm: true });
          return { id: context.id, deleted: true, deletedChildIds: ['144'] };
        },
      };
    },
    provisionReportFactory: async options => {
      data = options.data;
      return { open: () => data.loadProvisionReportSnapshot(), destroy() {} };
    },
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  assert.equal(await h.view.emit('open-provision-report'), true);
  assert.equal(sourceCreates, 0);
  const preview = await data.previewDeletion('42');
  assert.equal(preview, context);
  await data.loadProvisionReportSnapshot();
  assert.equal(reads, 1);
  assert.deepEqual(await data.deleteDescription(preview, { confirm: true }), { id: '42', deleted: true, deletedChildIds: ['144'] });
  assert.equal(sourceCreates, 1);
  await data.loadProvisionReportSnapshot();
  assert.equal(reads, 2);
  await h.view.emit('sign-out');
  await assert.rejects(data.deleteDescription(preview, { confirm: true }), /A sessão do relatório foi encerrada/);
});

test('provision charts read and normalize the DDA gallery with the report session and abort signal', async t => {
  let data, ddaReads = 0, authorized = false;
  const scopes = ['https://energeticabr.sharepoint.com/AllSites.Read'];
  const authorizations = [];
  const h = harness({
    auth: {
      async getToken(requested) {
        assert.deepEqual(requested, scopes);
        if (!authorized) throw authRequired();
        return 'sharepoint-token';
      },
      async authorize(requested, options) {
        authorizations.push([requested, options]);
        authorized = true;
      },
    },
    registrationGalleryDataFactory: async ({ kind, assertSession, accountKey, tokenProvider }) => {
      assert.equal(kind, 'dda');
      assert.equal(accountKey, 'provision-user');
      return { async loadSnapshot({ signal, refresh }) {
        assertSession();
        assert.equal(signal.aborted, false);
        assert.equal(refresh, true);
        assert.equal(await tokenProvider(scopes), 'sharepoint-token');
        ddaReads++;
        return { rows: [
          { id: '9', fields: { Title: 'Credor', SITUACAO: 'Agendado', VALOR: '0,30', DESCRITIVOPROVIS_x00c3_O: '42' } },
          { id: '10', fields: { SITUACAO: 'Em aberto', PGTO_CONFIRMADO: true } },
          { id: '11', fields: { SITUACAO: 'Em aberto', DDA_RECUSADO: true } },
        ] };
      } };
    },
    paymentLedgerDataFactory: async () => ({ loadProvisionReportSnapshot: async () => ({ provisions: [], recurrences: [] }) }),
    provisionReportFactory: async options => { data = options.data; return { open: () => data.loadProvisionReportSnapshot(), destroy() {} }; },
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  await h.view.emit('open-provision-report');
  assert.equal(ddaReads, 0);
  const controller = new AbortController();
  const ddas = await data.loadProvisionReportDdas({ signal: controller.signal });
  assert.deepEqual(ddas.map(row => [row.id, row.status, row.provisionId, row.amount]),
    [['9', 'Agendado', '42', '0.30'], ['10', 'Pago', '', null], ['11', 'Recusado', '', null]]);
  assert.deepEqual(authorizations, [[scopes, { resumeAction: 'provision-report', interaction: 'popup' }]]);
  controller.abort();
  await assert.rejects(data.loadProvisionReportDdas({ signal: controller.signal }), { name: 'AbortError' });
  assert.equal(ddaReads, 1);
});

test('provision report uses its own authorization resume ID and reacquires the requested scopes', async t => {
  let tokens = 0;
  const grants = [], scopesRequested = [];
  const h = harness({
    paymentLedgerDataFactory: async ({ tokenProvider }) => ({
      loadProvisionReportSnapshot: () => tokenProvider(['Sites.Read.All']),
    }),
    provisionReportFactory: async ({ data }) => ({ open: () => data.loadProvisionReportSnapshot(), destroy() {} }),
    auth: {
      getToken: async scopes => { scopesRequested.push(scopes); if (++tokens === 1) throw authRequired(); return 'renewed-token'; },
      authorize: async (scopes, options) => { grants.push({ scopes, options }); },
    },
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  assert.equal(await h.view.emit('open-provision-report'), true);
  assert.deepEqual(grants, [{ scopes: ['Sites.Read.All'], options: { resumeAction: 'provision-report' } }]);
  assert.deepEqual(scopesRequested, [['Sites.Read.All'], ['Sites.Read.All']]);
});

test('provision-report pending authorization action reopens the provision view locally', async t => {
  let opens = 0;
  const h = harness({
    auth: { consumePendingAction: () => 'provision-report' },
    paymentLedgerDataFactory: async () => ({}),
    provisionReportFactory: async () => ({ open() { opens++; }, destroy() {} }),
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  assert.equal(opens, 1);
});

test('automatic attachment checks and abandoned attachment requests never trigger Microsoft consent',async t=>{
  let acquire,resolveToken,grants=0;
  const h=harness({
    paymentLedgerDataFactory:async({tokenProvider})=>{
      acquire=tokenProvider;
      return {loadProvisionReportSnapshot:async()=>({provisions:[],recurrences:[]})};
    },
    provisionReportFactory:async({data})=>({open:()=>data.loadProvisionReportSnapshot(),destroy(){}}),
    auth:{getToken:async()=>new Promise(resolve=>{resolveToken=resolve;}),authorize:async()=>{grants++;}},
  });
  t.after(()=>h.controller.stop());await h.controller.start();await h.view.emit('open-provision-report');
  const scopes=['https://example.sharepoint.com/AllSites.Read'];
  const background=acquire(scopes,{interactive:false});
  resolveToken(Promise.reject(authRequired()));
  await assert.rejects(background,{code:'AUTH_REQUIRED'});
  const attachment=new AbortController();
  const pending=acquire(scopes,{signal:attachment.signal});
  attachment.abort();resolveToken(Promise.reject(authRequired()));
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(grants,0);
});

for (const end of ['sign-out', 'stop']) {
  test(`provision report factory resolved after ${end} is destroyed without opening`, async t => {
    let finish, opens = 0, destroys = 0;
    const h = harness({
      paymentLedgerDataFactory: async () => ({}),
      provisionReportFactory: () => new Promise(resolve => { finish = resolve; }),
    });
    t.after(() => h.controller.stop());
    await h.controller.start();
    const pending = h.view.emit('open-provision-report');
    await tick();
    assert.equal(typeof finish, 'function');
    if (end === 'stop') h.controller.stop();
    else await h.view.emit('sign-out');
    finish({ open() { opens++; }, destroy() { destroys++; } });
    assert.equal(await pending, false);
    assert.equal(opens, 0);
    assert.equal(destroys, 1);
  });
}

test('provision report stop destroys an existing panel once', async t => {
  let destroys = 0;
  const h = harness({
    paymentLedgerDataFactory: async () => ({}),
    provisionReportFactory: async () => ({ open() {}, destroy() { destroys++; } }),
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  assert.equal(await h.view.emit('open-provision-report'), true);
  h.controller.stop();
  h.controller.stop();
  assert.equal(destroys, 1);
});

test('late provision AUTH_REQUIRED after logout cannot authorize or affect the next session', async t => {
  let rejectToken, authorizations = 0;
  const h = harness({
    paymentLedgerDataFactory: async ({ tokenProvider }) => ({ loadProvisionReportSnapshot: () => tokenProvider(['Sites.Read.All']) }),
    provisionReportFactory: async ({ data }) => ({ open: () => data.loadProvisionReportSnapshot(), destroy() {} }),
    auth: { authorize: async () => { authorizations++; } },
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  h.auth.getToken = () => new Promise((_, reject) => { rejectToken = reject; });
  const pending = h.view.emit('open-provision-report');
  await tick();
  assert.equal(typeof rejectToken, 'function');
  await h.view.emit('sign-out');
  await h.view.emit('sign-in');
  const renderCount = h.renders.length;
  rejectToken(authRequired());
  assert.equal(await pending, false);
  assert.equal(authorizations, 0);
  assert.equal(h.renders.length, renderCount);
});

test('logout during provision consent prevents token reacquisition', async t => {
  let finishAuthorization, tokens = 0;
  const h = harness({
    paymentLedgerDataFactory: async ({ tokenProvider }) => ({ loadProvisionReportSnapshot: () => tokenProvider(['Sites.Read.All']) }),
    provisionReportFactory: async ({ data }) => ({ open: () => data.loadProvisionReportSnapshot(), destroy() {} }),
    auth: {
      getToken: async () => { tokens++; throw authRequired(); },
      authorize: () => new Promise(resolve => { finishAuthorization = resolve; }),
    },
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  const pending = h.view.emit('open-provision-report');
  await tick();
  assert.equal(typeof finishAuthorization, 'function');
  await h.view.emit('sign-out');
  finishAuthorization();
  assert.equal(await pending, false);
  assert.equal(tokens, 1);
});

test('an aborted provision query cannot authorize, while its replacement keeps its own token', async t => {
  let data, rejectOld, authorizations = 0, tokenCalls = 0;
  const h = harness({
    paymentLedgerDataFactory: async ({ tokenProvider }) => ({ loadProvisionReportSnapshot: () => tokenProvider(['Sites.Read.All']) }),
    provisionReportFactory: async options => { data = options.data; return { open() {}, destroy() {} }; },
    auth: { authorize: async () => { authorizations++; } },
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  assert.equal(await h.view.emit('open-provision-report'), true);
  h.auth.getToken = () => ++tokenCalls === 1
    ? new Promise((_, reject) => { rejectOld = reject; }) : Promise.resolve('fresh-token');
  const abort = new AbortController();
  const old = data.loadProvisionReportSnapshot({ signal: abort.signal });
  const rejected = assert.rejects(old, { name: 'AbortError' });
  abort.abort();
  assert.equal(await data.loadProvisionReportSnapshot({ signal: new AbortController().signal }), 'fresh-token');
  rejectOld(authRequired());
  await rejected;
  assert.equal(authorizations, 0);
});

test('a superseded provision token response cannot fulfill the newer query', async t => {
  let data, resolveOld, tokenCalls = 0;
  const h = harness({
    paymentLedgerDataFactory: async ({ tokenProvider }) => ({ loadProvisionReportSnapshot: () => tokenProvider(['Sites.Read.All']) }),
    provisionReportFactory: async options => { data = options.data; return { open() {}, destroy() {} }; },
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  assert.equal(await h.view.emit('open-provision-report'), true);
  h.auth.getToken = () => ++tokenCalls === 1
    ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve('replacement-token');
  const old = data.loadProvisionReportSnapshot();
  const rejected = assert.rejects(old, { name: 'AbortError' });
  assert.equal(await data.loadProvisionReportSnapshot(), 'replacement-token');
  resolveOld('stale-token');
  await rejected;
});

test('new provision opening after same-account login is not cleared by the old pending factory', async t => {
  const factories = [];
  let opens = 0, destroys = 0;
  const h = harness({
    paymentLedgerDataFactory: async () => ({}),
    provisionReportFactory: () => new Promise(resolve => { factories.push(resolve); }),
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  const old = h.view.emit('open-provision-report');
  await tick();
  assert.equal(factories.length, 1);
  await h.view.emit('sign-out');
  await h.view.emit('sign-in');
  const fresh = h.view.emit('open-provision-report');
  await tick();
  assert.equal(factories.length, 2);
  factories[0]({ open() { opens++; }, destroy() { destroys++; } });
  assert.equal(await old, false);
  const duplicate = h.view.emit('open-provision-report');
  await tick();
  assert.equal(factories.length, 2);
  factories[1]({ open() { opens++; }, destroy() { destroys++; } });
  assert.deepEqual(await Promise.all([fresh, duplicate]), [true, true]);
  assert.equal(opens, 1);
  assert.equal(destroys, 1);
});

test('provision report remains independent of payment and management HOME handlers', async t => {
  const loaded = [], panels = [], destroyed = [];
  const factory = kind => async ({ data }) => ({
    async open() {
      panels.push(kind);
      if (kind === 'payments') await data.loadPaymentsSnapshot();
      else if (kind === 'management') await data.loadSnapshot({ reportNumber: 9 });
      else await data.loadProvisionReportSnapshot();
    },
    destroy() { destroyed.push(kind); },
  });
  const h = harness({
    paymentLedgerDataFactory: async () => ({
      async loadPaymentsSnapshot() { loaded.push('payments'); },
      async loadSnapshot({ reportNumber }) { loaded.push(reportNumber); },
      async loadProvisionReportSnapshot() { loaded.push('provisions'); },
    }),
    paymentLedgerFactory: factory('payments'), managementReportFactory: factory('management'),
    provisionReportFactory: factory('provisions'),
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  await Promise.all(['open-payment-ledger', 'open-management-report', 'open-provision-report'].map(event => h.view.emit(event)));
  assert.deepEqual(panels.sort(), ['management', 'payments', 'provisions']);
  assert.deepEqual(loaded, ['payments', 9, 'provisions']);
  await h.view.emit('sign-out');
  assert.deepEqual(destroyed.sort(), ['management', 'payments', 'provisions']);
});

test('provision report cannot open without authentication or after stop', async t => {
  let factories = 0;
  const h = harness({
    auth: { initialize: async () => null },
    paymentLedgerDataFactory: async () => { factories++; return {}; },
    provisionReportFactory: async () => { factories++; return { open() {}, destroy() {} }; },
  });
  t.after(() => h.controller.stop());
  await h.controller.start();
  assert.equal(await h.view.emit('open-provision-report'), false);
  assert.equal(factories, 0);
  await h.view.emit('sign-in');
  h.controller.stop();
  assert.equal(factories, 0);
});

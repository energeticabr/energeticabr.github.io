import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createAppController } from '../src/app-controller.js';
import { createConversationStore } from '../src/chat/conversation-store.js';
import { createSicoobTransactionReportView } from '../src/ui/sicoob-transaction-report-view.js';
import { createReportOrientationController } from '../src/native/report-orientation.js';
import { createChatView } from '../src/ui/chat-view.js';
import { createTaxGuidesReportView } from '../src/ui/tax-guides-report-view.js';
import { createCargosView } from '../src/ui/cargos-view.js';
import { createHrPayrollGallery } from '../src/ui/hr-payroll-gallery-view.js';
import { createContractorControlReportView } from '../src/ui/contractor-control-report-view.js';
import { createStageGanttView } from '../src/ui/stage-gantt-view.js';
import { createCamerasView } from '../src/ui/cameras-view.js';

// Literal routes catch wrong dispatch and cross-color navigation independently
// of the helper's neighbor calculation. Only UI/network boundaries are doubled.
const groups = [
  ['open-pending-provisions', 'open-sicoob-transaction-report', 'open-nfe-report', 'open-dda-report', 'open-provision-report', 'open-payment-ledger', 'open-management-report', 'open-order-validation-report', 'open-document-control-report'],
  ['open-cargos-table', 'open-attendance-summary', 'open-stage-progress', 'open-supplier-payroll-report', 'open-trancid-report', 'open-contractor-control-report'],
  ['open-commercial-receipts', 'open-commercial-milestones', 'open-commercial-documents', 'open-sac-pathologies'],
];
const factories = {
  'open-dda-report': 'ddaReportFactory',
  'open-nfe-report': 'nfeReportFactory',
  'open-sicoob-transaction-report': 'sicoobTransactionReportFactory',
  'open-provision-report': 'provisionReportFactory',
  'open-payment-ledger': 'paymentLedgerFactory',
  'open-management-report': 'managementReportFactory',
  'open-order-validation-report': 'orderValidationReportFactory',
  'open-document-control-report': 'documentControlReportViewFactory',
  'open-cargos-table': 'cargosFactory',
  'open-attendance-summary': 'attendanceSummaryFactory',
  'open-stage-progress': 'stageProgressFactory',
  'open-supplier-payroll-report': 'supplierPayrollReportFactory',
  'open-trancid-report': 'trancidReportFactory',
  'open-contractor-control-report': 'contractorControlReportViewFactory',
  'open-commercial-receipts': 'commercialReceiptsViewFactory',
  'open-commercial-milestones': 'commercialMilestonesViewFactory',
  'open-commercial-documents': 'commercialDocumentsViewFactory',
  'open-sac-pathologies': 'sacPathologiesViewFactory',
  'open-depreciation-report': 'depreciationReportViewFactory',
  'open-task-association-report': 'taskAssociationReportViewFactory',
};
const tick = () => new Promise(resolve => setImmediate(resolve));

test('the red mascot arrows switch the real panels in both directions', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const document = dom.window.document;
  const view = createChatView(document.querySelector('#app'));
  const store = createConversationStore();
  const controller = createAppController({
    view, store,
    auth: { initialize: async () => ({ name: 'Teste', homeAccountId: 'red-reports' }), getToken: async () => 'fixture' },
    native: { importSharedItems: async () => [] },
    client: {
      sendText: async () => ({ status: 'processed', messages: [] }),
      getRhidAttendanceReport: async date => ({ date, rows: [] }),
    },
    registrationGalleryDataFactory: async () => ({ loadSnapshot: async () => ({ rows: [] }) }),
    registrationGalleryFactory: options => createTaxGuidesReportView({ ...options, document }),
    attendanceSummaryDataFactory: async () => ({
      loadSupplierDirectory: async () => [], loadRhidPresences: async () => [],
    }),
    cargosDataFactory: async () => ({ loadSnapshot: async () => ({ rows: [] }) }),
    cargosFactory: options => createCargosView({ ...options, document }),
    hrPayrollGalleryDataFactory: async () => ({
      loadPage: async () => ({ gallery: 'HOLERITE', rows: [] }),
      downloadPayslip: async () => new Blob(),
    }),
    hrPayrollGalleryFactory: options => createHrPayrollGallery({ ...options, document }),
    contractorControlReportDataFactory: async () => ({
      loadOverview: async () => ({ rows: [] }), loadDetails: async () => ({}),
    }),
    contractorControlReportViewFactory: options => createContractorControlReportView({ ...options, document }),
    stageProgressDataFactory: async () => ({ loadSnapshot: async () => ({ complete: true, launches: [], activities: [] }) }),
    ganttFactory: options => createStageGanttView({ ...options, document }),
  });
  t.after(() => { controller.stop(); dom.window.close(); });
  await controller.start();
  store.ingestRemoteMessages([{ type: 'poll', question: 'QUAL ÁREA VOCÊ DESEJA ACESSAR?', options: [
    { id: 'group_pending', label: 'PENDÊNCIAS' }, { id: 'group_supplies', label: 'SUPRIMENTOS' },
    { id: 'group_human_resources', label: 'RECURSOS HUMANOS' },
  ] }]);

  const click = async selector => {
    const button = document.querySelector(selector);
    assert.ok(button, selector);
    button.click();
    for (let attempts = 0; attempts < 100; attempts++) {
      await new Promise(resolve => setTimeout(resolve, 5));
      if (!document.querySelector('[data-report-transition]')) return;
    }
    assert.fail('report transition did not complete');
  };
  const visible = () => [...document.querySelectorAll('[data-report-action]')]
    .filter(node => !node.closest('[hidden]')).map(node => node.dataset.reportAction);
  const arrow = (action, direction) => `[data-report-action="${action}"]:not([hidden]) [data-report-direction="${direction}"]`;
  const start = ['open-tax-guides-report', 'open-rhid-mascot-report', 'open-cargos-table'];
  const traverse = async (sequence, direction) => {
    for (const [index, action] of sequence.entries()) {
      assert.deepEqual(visible(), [action]);
      if (sequence[index + 1]) await click(arrow(action, direction));
    }
  };
  await click('[data-action="open-tax-guides-report"]');
  await traverse(start, 'next');
  await traverse([...start].reverse(), 'previous');
  assert.equal(document.querySelector(arrow(start[0], 'previous')), null);
  await click('[data-report-action="open-tax-guides-report"]:not([hidden]) .report-close-control');

  const end = ['open-contractor-control-report', 'open-holerite-report', 'open-stage-gantt'];
  await click('[data-action="open-contractor-control-report"]');
  await traverse(end, 'next');
  assert.equal(document.querySelector(arrow(end[1], 'next')), null);
  await traverse([...end].reverse(), 'previous');
});

function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

for (const outcome of ['opened', 'failed', 'home', 'stop']) {
  test(`report loading replaces outgoing data and is released on ${outcome}`, async t => {
    const loading = deferred();
    const h = harness(t, { registrationGalleryDataFactory: () => loading.promise,
      ...(outcome === 'failed' ? { ddaReportFactory: async () => { throw new Error('Unavailable'); } } : {}),
    });
    await h.controller.start();
    await h.view.emit('open-provision-report');
    const source = h.panels.at(-1).element;
    source.querySelector('h2').textContent = 'Provisões já carregadas';
    const navigating = h.view.emit('navigate-mascot-report', { from: 'open-provision-report', direction: 'previous' });
    await tick();
    const retained = h.document.querySelector('[data-report-transition]');
    assert.ok(retained, 'never expose HOME while creating the destination');
    assert.doesNotMatch(retained.textContent, /Provisões já carregadas/);
    assert.match(retained.textContent, /Carregando relatório/);
    assert.ok(retained.querySelector('.app-loading__mascot'));
    assert.equal(retained.querySelector('[role=progressbar]').getAttribute('aria-valuenow'), '33');
    assert.ok(source.hidden || !source.isConnected, 'live source requests still close normally');
    if (outcome === 'home') await h.view.emit('select-reply', { replyId: 'navigation_main_menu', label: 'RETORNAR AO MENU INICIAL' });
    if (outcome === 'stop') h.controller.stop();
    if (['home', 'stop'].includes(outcome)) assert.equal(retained.isConnected, false, 'cancel without waiting for the network');
    loading.resolve({});
    assert.equal(await navigating, outcome === 'opened');
    assert.equal(h.document.querySelector('[data-report-transition]'), null);
  });
}

test('the loading screen stays visible until the neighbor finishes its initial data load', async t => {
  const loading = deferred();
  const h = harness(t, { managementReportFactory: async () => {
    const element = h.document.createElement('div'); element.hidden = true;
    h.document.body.append(element);
    return { element, async open() { element.hidden = false; await loading.promise; }, close() { element.hidden = true; }, destroy() { element.remove(); } };
  } });
  await h.controller.start(); await h.view.emit('open-payment-ledger');
  const navigating = h.view.emit('navigate-mascot-report', { from: 'open-payment-ledger', direction: 'next' });
  await tick();
  assert.ok(h.document.querySelector('[data-report-transition]'), 'hide the blank loading report too');
  loading.resolve(); assert.equal(await navigating, true);
  assert.equal(h.document.querySelector('[data-report-transition]'), null);
});

for (const cancel of ['Escape', 'touch']) {
  test(`a loading transition blocks covered controls and cancels immediately with ${cancel}`, async t => {
    const loading = deferred();
    const h = harness(t, { registrationGalleryDataFactory: () => loading.promise });
    await h.controller.start(); await h.view.emit('open-provision-report');
    const navigating = h.view.emit('navigate-mascot-report', { from: 'open-provision-report', direction: 'previous' });
    await tick();
    const button = h.document.querySelector('.report-transition-cancel');
    assert.ok(button); assert.equal(button.tabIndex, -1);
    const focus = h.document.activeElement;
    for (const key of ['Tab', 'Enter', 'a']) {
      const event = new h.document.defaultView.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      h.document.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
      assert.equal(h.document.activeElement, focus, 'temporary controls must not become returnFocus');
    }
    if (cancel === 'touch') button.click();
    else h.document.dispatchEvent(new h.document.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(h.document.querySelector('[data-report-transition]'), null);
    const restored = new h.document.defaultView.KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    h.document.dispatchEvent(restored); assert.equal(restored.defaultPrevented, false);
    loading.resolve({}); assert.equal(await navigating, false);
  });
}

// Same real controller/store harness used by task-association-report-controller;
// kept here because that test defines its harness locally rather than exporting it.
function harness(t, options = {}, { dom = true, orientation, cameraView } = {}) {
  const document = new JSDOM('<body><main id="app"></main></body>').window.document;
  const handlers = new Map(), calls = [], renders = [], panels = [];
  const view = {
    render(state) { renders.push(state); },
    on(type, handler) { handlers.set(type, handler); return () => handlers.delete(type); },
    emit(type, command = {}) { return handlers.get(type)?.({ type, ...command }); },
    focusComposer() {}, destroy() { handlers.clear(); }, ...cameraView,
  };
  const account = { homeAccountId: 'navigation-user', name: 'Usuário' };
  const auth = { initialize: async () => account, signIn: async () => account,
    getToken: async () => 'token', signOut: async () => {}, ...options.auth };
  let sequence = 0;
  const store = createConversationStore({ randomUUID: () => `navigation-${++sequence}` });
  const source = async () => ({ loadSnapshot: async () => ({}), loadPaymentsSnapshot: async () => ({}),
    loadProvisionReportSnapshot: async () => ({}), loadOrderValidationSnapshot: async () => ({}), loadPaymentsForPayrollIds: async () => [] });
  const factoryOptions = Object.fromEntries(Object.entries(factories).map(([action, factory]) => [factory, async ({ data }) => {
    const element = document.createElement('div');
    element.hidden = true;
    element.innerHTML = '<section class="pl-dialog" role="dialog"><header class="pl-header"><h2>Relatório</h2><button class="pl-close" aria-label="Fechar relatório">Fechar</button></header></section>';
    document.body.append(element);
    const landscape = orientation?.bind(element);
    const panel = { action, data, ...(dom ? { element } : {}), opens: 0, closes: 0, destroys: 0,
      open() { panel.opens++; element.hidden = false; },
      close() { panel.closes++; element.hidden = true; },
      destroy() { panel.destroys++; element.hidden = true; element.remove(); landscape?.destroy(); },
    };
    panels.push(panel);
    return panel;
  }]));
  const controller = createAppController({ store, view, auth,
    ...(orientation ? { reportOrientationController: orientation } : {}),
    native: { importSharedItems: async () => [] },
    client: { async sendText(payload) { calls.push(payload); return { status: 'processed', messages: [] }; },
      getPendingProvisionSnapshot: async () => ({ rows: [] }) },
    pendingProvisionAttachmentsDataFactory: async () => ({ loadUpcomingPayments: async () => [] }),
    ...Object.fromEntries(['registrationGalleryDataFactory', 'paymentLedgerDataFactory', 'cargosDataFactory', 'attendanceSummaryDataFactory',
      'stageProgressDataFactory', 'supplierPayrollReportDataFactory', 'commercialReceiptsDataFactory', 'commercialMilestonesDataFactory',
      'commercialDocumentsDataFactory', 'sacPathologiesDataFactory', 'documentControlReportDataFactory',
      'depreciationReportDataFactory', 'taskAssociationReportDataFactory'].map(name => [name, source])),
    ...factoryOptions, ...options, auth,
  });
  t.after(() => { controller.stop(); document.defaultView.close(); });
  return { controller, view, handlers, store, calls, renders, panels, document };
}

test('the Cameras shortcut always opens on saved visuals, including after leaving the camera list', async t => {
  const catalog = deferred();
  const h = harness(t, { client: {
    sendText: async () => ({ status: 'processed', messages: [] }),
    listCameraChannels: () => catalog.promise,
    listCameraVisuals: async () => [{ id: 'visual-1', name: 'Obras', cameraIds: ['cam-1'] }],
  } });
  const { document } = h;
  document.defaultView.HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  const cameras = createCamerasView(document);
  Object.assign(h.view, { openCameras: cameras.open, closeCameras: cameras.close, isCamerasOpen: cameras.isOpen });
  const selectedTab = () => document.querySelector('[data-camera-tab][aria-selected="true"]')?.dataset.cameraTab;

  await h.controller.start();
  assert.equal(await h.view.emit('select-reply', { replyId: 'action_cameras' }), true);
  assert.equal(selectedTab(), 'visuals');
  assert.equal(document.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby'), 'camera-tab-visuals');
  assert.equal(document.querySelector('[data-camera-filters]').hidden, true);
  catalog.resolve([{ id: 'cam-1', label: 'Portaria' }]);
  await tick();
  assert.ok(document.querySelector('[aria-label="Abrir visual Obras"]:enabled'));

  document.querySelector('[data-camera-tab="cameras"]').click();
  assert.equal(selectedTab(), 'cameras');
  assert.ok(document.querySelector('[data-camera-open="cam-1"]'));
  document.querySelector('[data-camera-back]').click();

  assert.equal(await h.view.emit('select-reply', { replyId: 'action_cameras' }), true);
  assert.equal(selectedTab(), 'visuals');
});

test('entering Cameras cancels a main menu report that is still loading', async t => {
  const loading = deferred(), started = deferred();
  let cameraOpen = false;
  const rotations = [];
  const orientation = createReportOrientationController({ isNative: () => true, screenOrientation: {
    async lock({ orientation }) { rotations.push(orientation); },
  } });
  const h = harness(t, {
    client: { sendText: async () => ({ status: 'processed', messages: [] }), listCameraChannels: async () => [] },
    paymentLedgerDataFactory: () => { started.resolve(); return loading.promise; },
  }, { orientation, cameraView: {
    openCameras() { cameraOpen = true; return true; },
    closeCameras() { cameraOpen = false; },
    isCamerasOpen: () => cameraOpen,
  } });
  await h.controller.start();
  const opening = h.view.emit('open-management-report');
  await started.promise;
  assert.equal(await h.view.emit('select-reply', { replyId: 'action_cameras' }), true);
  loading.resolve({ loadSnapshot: async () => ({}) });
  assert.equal(await opening, false);
  assert.equal(await h.view.emit('open-management-report'), false);
  await tick();
  assert.deepEqual(rotations, []);
  assert.equal(h.panels.length, 0);
  h.view.closeCameras();
  assert.equal(await h.view.emit('open-management-report'), true);
  await tick();
  assert.deepEqual(rotations, ['landscape']);
});

test('the recorded management, order-validation and document-control sequence never unlocks between reports', async t => {
  const rotations = [];
  const orientation = createReportOrientationController({ isNative: () => true, screenOrientation: {
    async lock({ orientation }) { rotations.push(orientation); }, async unlock() { rotations.push('unlock'); },
  } });
  const h = harness(t, {}, { orientation });
  await h.controller.start(); await h.view.emit('open-management-report'); await tick();
  for (const [from, direction] of [
    ['open-management-report', 'next'], ['open-order-validation-report', 'next'],
    ['open-document-control-report', 'previous'], ['open-order-validation-report', 'previous'],
  ]) {
    assert.equal(await h.view.emit('navigate-mascot-report', { from, direction }), true);
    await tick(); assert.deepEqual(rotations, ['landscape']);
  }
  h.controller.stop(); await tick();
  assert.deepEqual(rotations, ['landscape', 'portrait']);
});

for (const outcome of ['opened', 'failed', 'home', 'stop']) {
  test(`native report navigation keeps landscape across an asynchronous gap and releases on ${outcome}`, async t => {
    const rotations = [], loading = deferred();
    const orientation = createReportOrientationController({ isNative: () => true, screenOrientation: {
      async lock({ orientation }) { rotations.push(orientation); }, async unlock() { rotations.push('unlock'); },
    } });
    const h = harness(t, { registrationGalleryDataFactory: () => loading.promise,
      ...(outcome === 'failed' ? { ddaReportFactory: async () => { throw new Error('Report unavailable'); } } : {}),
    }, { orientation });
    await h.controller.start();
    await h.view.emit('open-provision-report'); await tick();
    assert.deepEqual(rotations, ['landscape']);
    // This neighbor is created asynchronously after the source is closed.
    const navigating = h.view.emit('navigate-mascot-report', { from: 'open-provision-report', direction: 'previous' });
    await tick();
    assert.deepEqual(rotations, ['landscape'], 'closing the source must not unlock while its neighbor is loading');
    if (outcome === 'home') await h.view.emit('select-reply', { replyId: 'navigation_main_menu', label: 'RETORNAR AO MENU INICIAL' });
    if (outcome === 'stop') h.controller.stop();
    if (['home', 'stop'].includes(outcome)) {
      await tick(); assert.deepEqual(rotations, ['landscape', 'portrait'], 'cancellation must release without waiting for transport');
    }
    loading.resolve({});
    const opened = await navigating; await tick();
    assert.equal(opened, outcome === 'opened');
    if (outcome === 'opened') {
      assert.deepEqual(rotations, ['landscape'], 'the destination inherits landscape without another OS rotation');
      h.panels.at(-1).close(); await tick();
    }
    assert.deepEqual(rotations, ['landscape', 'portrait']);
  });
}

test('printable mascot reports receive an accessible PDF printer',async t=>{
 for(const action of Object.keys(factories).filter(action=>action!=='open-nfe-report')){
  const h=harness(t);await h.controller.start();assert.equal(await h.view.emit(action),true,action);
  const printer=h.panels.at(-1).element.querySelector('[data-action="print-report-pdf"]');
  assert.ok(printer,action);assert.match(printer.getAttribute('aria-label'),/PDF/);assert.equal(printer.tagName,'BUTTON');
  h.controller.stop();
 }
});

for (const group of groups) {
  for (let index = 0; index < group.length - 1; index++) {
    for (const direction of ['next', 'previous']) {
      const from = group[index + (direction === 'previous' ? 1 : 0)];
      const target = group[index + (direction === 'next' ? 1 : 0)];
      test(`${from} ${direction} dispatches ${target} with only one visible report`, async t => {
        const h = harness(t);
        await h.controller.start();
        assert.equal(await h.view.emit(from), true);
        const beforeCalls = h.calls.length;
        const old = h.panels.at(-1);
        assert.equal(await h.view.emit('navigate-mascot-report', { from, direction }), true);
        if (target === 'open-pending-provisions') {
          assert.ok(h.renders.at(-1).pendingProvisions);
        } else {
          assert.equal(h.panels.at(-1).action, target);
          assert.equal(h.panels.at(-1).opens, 1);
        }
        if (old) assert.ok(old.element.hidden || !old.element.isConnected, 'origin is closed before destination opens');
        assert.equal(h.panels.filter(panel => panel.element.isConnected && !panel.element.hidden).length,
          target === 'open-pending-provisions' ? 0 : 1);
        if (from === 'open-pending-provisions') {
          assert.equal(h.renders.at(-1).pendingProvisions, null);
          assert.equal(h.renders.at(-1).pendingProvisionReminderOpen, false);
        }
        assert.equal(h.calls.length, beforeCalls, 'local navigation never sends a chat/business write');
        assert.equal(h.store.getState().activeFlow, null);
      });
    }
  }
}

for (const [from, direction] of [
  ['open-pending-provisions', 'previous'], ['open-document-control-report', 'next'],
  ['open-tax-guides-report', 'previous'], ['open-stage-gantt', 'next'],
  ['open-commercial-receipts', 'previous'], ['open-sac-pathologies', 'next'],
  ['open-depreciation-report', 'previous'],
  ['open-task-association-report', 'previous'], ['open-task-association-report', 'next'], ['unknown', 'next'],
  ['open-provision-report', 'sideways'], ['open-provision-report', '__proto__'],
]) {
  test(`rejects boundary/singleton/invalid route ${from} ${direction}`, async t => {
    const h = harness(t);
    await h.controller.start();
    if (from !== 'unknown') await h.view.emit(from);
    const count = h.panels.length;
    assert.equal(await h.view.emit('navigate-mascot-report', { from, direction }), false);
    assert.equal(h.panels.length, count);
  });
}

for (const guard of ['absent-origin', 'hidden-origin', 'detached-origin', 'wrong-color-origin', 'active-flow', 'busy', 'signed-out', 'stopped']) {
  test(`navigation rejects ${guard} before dispatch or cleanup`, async t => {
    const h = harness(t, guard === 'signed-out' ? { auth: { initialize: async () => null } } : {});
    await h.controller.start();
    if (!['signed-out', 'absent-origin'].includes(guard)) await h.view.emit(guard === 'wrong-color-origin' ? 'open-cargos-table' : 'open-payment-ledger');
    const old = h.panels.at(-1);
    if (guard === 'hidden-origin') old.element.hidden = true;
    if (guard === 'detached-origin') old.element.remove();
    if (guard === 'active-flow') h.store.restoreSnapshot({ messages: [], activeFlow: { id: 'validation' } });
    if (guard === 'busy') h.store.beginText('Enviando');
    const navigate = h.handlers.get('navigate-mascot-report');
    if (guard === 'stopped') h.controller.stop();
    const count = h.panels.length, closes = old?.closes;
    assert.equal(await navigate?.({ from: 'open-payment-ledger', direction: 'next' }), false);
    assert.equal(h.panels.length, count);
    assert.equal(old?.closes, closes);
  });
}

test('mock panels without an element can use the controller route', async t => {
  const h = harness(t, {}, { dom: false });
  await h.controller.start();
  await h.view.emit('open-payment-ledger');
  assert.equal(await h.view.emit('navigate-mascot-report', { from: 'open-payment-ledger', direction: 'next' }), true);
  assert.equal(h.panels.at(-1).action, 'open-management-report');
});

for (const [from, target, direction] of [
  ['open-provision-report', 'open-payment-ledger', 'next'],
  ['open-payment-ledger', 'open-management-report', 'next'],
  ['open-management-report', 'open-order-validation-report', 'next'],
  ['open-order-validation-report', 'open-document-control-report', 'next'],
  ['open-document-control-report', 'open-order-validation-report', 'previous'],
  ['open-cargos-table', 'open-attendance-summary', 'next'],
  ['open-attendance-summary', 'open-stage-progress', 'next'],
  ['open-stage-progress', 'open-attendance-summary', 'previous'],
  ['open-commercial-receipts', 'open-commercial-milestones', 'next'],
  ['open-commercial-milestones', 'open-commercial-documents', 'next'],
  ['open-commercial-documents', 'open-sac-pathologies', 'next'],
  ['open-sac-pathologies', 'open-commercial-documents', 'previous'],
]) {
  test(`decorated ${from} arrow calls the real controller to open ${target}`, async t => {
    const h = harness(t);
    await h.controller.start();
    await h.view.emit(from);
    const old = h.panels.at(-1);
    const button = old.element.querySelector(`[data-report-direction="${direction}"]`);
    assert.ok(button, 'factory output receives its navigation controls');
    button.click();
    await tick();
    assert.equal(h.panels.at(-1).action, target);
    assert.equal(h.panels.at(-1).opens, 1);
    assert.equal(h.panels.filter(panel => panel.element.isConnected && !panel.element.hidden).length, 1);
    const count = h.panels.length;
    button.click();
    await tick();
    assert.equal(h.panels.length, count, 'destroyed origin cannot navigate again');
  });
}

test('double arrow activation opens one neighbor and awaits its asynchronous factory', async t => {
  const delayed = deferred();
  let creates = 0;
  const h = harness(t, { commercialMilestonesViewFactory: async () => {
    creates++; return delayed.promise;
  } });
  await h.controller.start();
  await h.view.emit('open-commercial-receipts');
  const old = h.panels.at(-1);
  const button = old.element.querySelector('[data-report-direction="next"]');
  assert.ok(button);
  button.click(); button.click();
  await tick();
  assert.equal(creates, 1);
  assert.equal(old.destroys, 1);
  let opens = 0;
  delayed.resolve({ open() { opens++; }, close() {}, destroy() {} });
  await tick();
  assert.equal(opens, 1);
});

for (const [from, dataFactory, target, direction] of [
  ['open-attendance-summary', 'attendanceSummaryDataFactory', 'open-stage-progress', 'next'],
  ['open-stage-progress', 'stageProgressDataFactory', 'open-attendance-summary', 'previous'],
  ['open-commercial-receipts', 'commercialReceiptsDataFactory', 'open-commercial-milestones', 'next'],
  ['open-commercial-milestones', 'commercialMilestonesDataFactory', 'open-commercial-documents', 'next'],
  ['open-commercial-documents', 'commercialDocumentsDataFactory', 'open-sac-pathologies', 'next'],
  ['open-sac-pathologies', 'sacPathologiesDataFactory', 'open-commercial-documents', 'previous'],
  ['open-document-control-report', 'documentControlReportDataFactory', 'open-order-validation-report', 'previous'],
]) {
test(`navigation aborts ${from} load and rejects retained data after switching`, async t => {
  const query = deferred();
  let signal;
  const h = harness(t, { [dataFactory]: async () => ({ loadSnapshot(options) {
    signal = options.signal; return query.promise;
  } }) });
  await h.controller.start();
  await h.view.emit(from);
  const old = h.panels.at(-1);
  const load = old.data.loadSnapshot();
  const cancelled = assert.rejects(load, { name: 'AbortError' });
  await tick();
  assert.equal(await h.view.emit('navigate-mascot-report', { from, direction }), true);
  assert.equal(signal.aborted, true);
  await cancelled;
  assert.equal(old.destroys, 1);
  await assert.rejects(old.data.loadSnapshot(), { name: 'AbortError' });
  query.resolve({});
  assert.equal(await h.view.emit('navigate-mascot-report', {
    from: target, direction: direction === 'next' ? 'previous' : 'next',
  }), true);
  assert.notEqual(h.panels.at(-1).data, old.data);
});
}

test('superseding a neighbor factory cancels navigation and destroys its late panel', async t => {
  const factory = deferred();
  let opens = 0, destroys = 0;
  const h = harness(t, { stageProgressFactory: () => factory.promise });
  await h.controller.start();
  await h.view.emit('open-attendance-summary');
  let settled = false;
  const navigation = Promise.resolve(h.view.emit('navigate-mascot-report', {
    from: 'open-attendance-summary', direction: 'next',
  })).then(result => { settled = true; return result; });
  await tick();
  assert.equal(await h.view.emit('open-task-association-report'), true);
  await tick();
  assert.equal(settled, true);
  assert.equal(await navigation, false);
  factory.resolve({ open() { opens++; }, destroy() { destroys++; } });
  await tick();
  assert.equal(opens, 0);
  assert.equal(destroys, 1);
  assert.equal(h.panels.at(-1).action, 'open-task-association-report');
});

test('navigation invalidates an older pending gallery so its late panel cannot cover the neighbor', async t => {
  const delayed = deferred();
  let opens = 0, destroys = 0;
  const h = harness(t, {
    ordersGalleryDataFactory: async () => ({}),
    ordersGalleryFactory: () => delayed.promise,
  });
  await h.controller.start();
  await h.view.emit('open-payment-ledger');
  const gallery = h.view.emit('select-reply', { replyId: 'action_orders_gallery' });
  await tick();
  assert.equal(await h.view.emit('navigate-mascot-report', { from: 'open-payment-ledger', direction: 'next' }), true);
  delayed.resolve({ open() { opens++; }, destroy() { destroys++; } });
  assert.equal(await gallery, false);
  assert.equal(opens, 0);
  assert.equal(destroys, 1);
  assert.equal(h.panels.at(-1).action, 'open-management-report');
});

test('a late pending snapshot cannot cover a newer HOME report after arrow navigation',async t=>{
 const query=deferred();let delayed=false;
 const h=harness(t,{client:{sendText:async()=>({status:'processed',messages:[]}),getPendingProvisionSnapshot:()=>delayed?query.promise:Promise.resolve({rows:[]})}});
 await h.controller.start();await h.view.emit('open-sicoob-transaction-report');delayed=true;
 const navigating=h.view.emit('navigate-mascot-report',{from:'open-sicoob-transaction-report',direction:'previous'});await tick();
 await h.view.emit('open-task-association-report');query.resolve({rows:[]});assert.equal(await navigating,false);await tick();
 assert.equal(h.renders.at(-1).pendingProvisions,null);assert.equal(h.panels.at(-1).action,'open-task-association-report');
});
test('a slow NFE factory cannot cover a manually opened DDA report', async t => {
 const factory = deferred();
 let nfeOpens = 0, nfeDestroys = 0;
 const h = harness(t, { nfeReportFactory:() => factory.promise });
 await h.controller.start();
 const opening = h.view.emit('open-nfe-report');
 await tick();
 assert.equal(await h.view.emit('open-dda-report'), true);
 factory.resolve({ open(){ nfeOpens++; }, destroy(){ nfeDestroys++; } });
 assert.equal(await opening, false);
 assert.deepEqual([nfeOpens, nfeDestroys], [0, 1]);
 assert.equal(h.panels.at(-1).element.hidden, false);
});

test('a pending Sicoob report reads the movement gallery and cannot open over a newer report', async t => {
 const factory = deferred();
 let dataOptions, viewOptions, opens = 0, destroys = 0;
 const snapshot = { rows: [] };
 const data = { loadSnapshot: async () => snapshot };
 const h = harness(t, {
   registrationGalleryDataFactory: async options => { dataOptions = options; return data; },
   sicoobTransactionReportFactory: options => { viewOptions = options; return factory.promise; },
 });
 await h.controller.start();
 const opening = h.view.emit('open-sicoob-transaction-report');
 await tick();
 assert.equal(dataOptions.kind, 'financial_movement');
 assert.equal(await viewOptions.data.loadSnapshot(), snapshot);
 assert.equal(viewOptions.onCreate, undefined);
 assert.equal(await h.view.emit('open-nfe-report'), true);
 factory.resolve({ open() { opens++; }, destroy() { destroys++; } });
 assert.equal(await opening, false);
 assert.deepEqual([opens, destroys], [0, 1]);
 assert.equal(h.panels.at(-1).action, 'open-nfe-report');
});

test('a closed Sicoob report can reopen before the aborted read finishes', async t => {
 const first = deferred();
 let reads = 0;
 let signal;
 const h = harness(t, {
   registrationGalleryDataFactory: async () => ({
     loadSnapshot(options) {
       if (++reads === 1) { signal = options.signal; return first.promise; }
       return { rows: [] };
     },
   }),
   sicoobTransactionReportFactory: options => createSicoobTransactionReportView({ ...options, document: h.document }),
 });
 await h.controller.start();
 const opening = h.view.emit('open-sicoob-transaction-report');
 await tick();
 const report = h.document.querySelector('.sicoob-transaction-overlay');
 report.querySelector('.report-close-control').click();
 assert.equal(signal.aborted, true);
 assert.equal(await h.view.emit('open-sicoob-transaction-report'), true);
 assert.equal(reads, 2);
 assert.equal(report.hidden, false);
 first.resolve({ rows: [] });
 assert.equal(await opening, false);
});

test('a canceled Sicoob read cannot start a late authorization redirect', async t => {
 const token = Promise.withResolvers();
 let authorizations = 0;
 const h = harness(t, {
   auth: {
     getToken: scopes => scopes.includes('movement-test') ? token.promise : Promise.resolve('token'),
     authorize: async () => { authorizations++; },
   },
   registrationGalleryDataFactory: async ({ tokenProvider }) => ({
     async loadSnapshot({ signal }) {
       await tokenProvider(['movement-test'], { signal });
       return { rows: [] };
     },
   }),
   sicoobTransactionReportFactory: options => createSicoobTransactionReportView({ ...options, document: h.document }),
 });
 await h.controller.start();
 const opening = h.view.emit('open-sicoob-transaction-report');
 await tick();
 h.document.querySelector('.sicoob-transaction-overlay .report-close-control').click();
 token.reject(Object.assign(new Error('Authorization required'), { code: 'AUTH_REQUIRED' }));
 assert.equal(await opening, false);
 assert.equal(authorizations, 0);
});

test('a late management factory cannot open over cargos after arrow navigation is superseded',async t=>{
 const factory=deferred();let opens=0,destroys=0;
 const h=harness(t,{managementReportFactory:()=>factory.promise});await h.controller.start();await h.view.emit('open-payment-ledger');
 const navigating=h.view.emit('navigate-mascot-report',{from:'open-payment-ledger',direction:'next'});await tick();await h.view.emit('open-cargos-table');
 factory.resolve({open(){opens++;},destroy(){destroys++;}});assert.equal(await navigating,false);await tick();assert.equal(opens,0);assert.equal(destroys,1);assert.equal(h.panels.at(-1).action,'open-cargos-table');
});

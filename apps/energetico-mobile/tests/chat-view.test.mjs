import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  commandFromTarget,
  createChatView,
  renderChatMarkup,
  resizeSignatureCanvasToDisplay,
  signaturePointFromEvent,
} from "../src/ui/chat-view.js";
import { createPowerBiDashboardView, POWERBI_REPORT_ID } from "../src/ui/powerbi-dashboard-view.js";
import { buildRhidAttendanceTable } from "../src/chat/rhid-attendance-table.js";
import { createConversationStore } from "../src/chat/conversation-store.js";
import { JSDOM } from "jsdom";


async function confirmPendingEdit(root) {
  const dialog = root.ownerDocument.querySelector('[data-edit-review]');
  if (!dialog) return;
  assert.deepEqual([...dialog.querySelectorAll('thead th')].map(node => node.textContent), ['Campo', 'Antes', 'Depois']);
  dialog.querySelector('[data-edit-review-submit]').click();
  await Promise.resolve(); await Promise.resolve();
}

test("pop-up de conclusão informa o total e a ausência de pendências em todas as datas", () => {
  const dom = new JSDOM('<main></main>');
  const root = dom.window.document.querySelector('main');
  const view = createChatView(root);
  try {
    view.render(signedInState({ attendanceCompletionCount: 10 }));
    const dialog = root.querySelector('[data-attendance-completion-dialog] [role="dialog"]');
    assert.match(dialog.querySelector('h2').textContent, /10 PRESENÇAS SUBMETIDAS/);
    assert.equal(dialog.querySelector('p').textContent, 'NÃO HÁ MAIS PRESENÇAS PENDENTES EM NENHUMA DATA.');
    assert.equal(dom.window.document.activeElement, dialog);
    assert.equal(root.querySelector('.chat-composer').hasAttribute('inert'), true);
    view.render(signedInState({ attendanceCompletionCount: 1 }));
    assert.match(root.querySelector('[data-attendance-completion-dialog] h2').textContent, /1 PRESENÇA SUBMETIDA/);
    view.render(signedInState());
    assert.equal(root.querySelector('[data-attendance-completion-dialog]'), null);
    assert.equal(root.querySelector('.chat-composer').hasAttribute('inert'), false);
  } finally {
    view.destroy();
    dom.window.close();
  }
});

function signedInState(overrides = {}) {
  return {
    sessionStatus: "authenticated",
    account: { name: "Bernardo Notini", username: "bernardonotini@energeticabr.com" },
    draft: "",
    messages: [],
    pendingFiles: [],
    activeText: null,
    error: null,
    ...overrides,
  };
}

test('camera mode chooser survives conversation render and closes on view destruction',async t=>{
  const dom=new JSDOM('<main id="app"></main>'),root=dom.window.document.querySelector('#app');
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  const view=createChatView(root);t.after(()=>{view.destroy();dom.window.close();});
  view.render(signedInState());
  assert.equal(typeof view.chooseCaptureMode,'function');
  const choice=view.chooseCaptureMode();view.render(signedInState({draft:'preservado'}));
  root.ownerDocument.querySelector('[data-camera-mode="scan"]').click();assert.equal(await choice,'scan');
  const pending=view.chooseCaptureMode();view.destroy();assert.equal(await pending,null);
});

test('visita em obra prioriza a filial 004 com estrela sem alterar a resposta enviada', t => {
  const dom = new JSDOM('<main id="app"></main>'), root = dom.window.document.querySelector('#app');
  const view = createChatView(root), selected = [];
  t.after(() => { view.destroy(); dom.window.close(); });
  view.on('select-reply', event => selected.push(event));
  const options = Object.freeze([
    Object.freeze({ id: 'choice:filial:9', label: '9 - 999 - DEMANDAS PESSOAIS' }),
    Object.freeze({ id: 'branch5', reply: 'choice:filial:5', label: '5 - 004 - EDIFÍCIO XAVANTE' }),
    Object.freeze({ id: 'choice:filial:4', label: '4 - 003 - CONGONHAS' }),
    Object.freeze({ id: 'choice:filial:1', label: '1 - 000 - ESCRITÓRIO CENTRAL' }),
  ]);
  const state = signedInState({ messages: [{ id: 'visit-branch', role: 'assistant', type: 'poll',
    question: '🏭 QUAL É A FILIAL DA VISITA EM OBRA?\nCASO DESEJE FILTRAR, DIGITE UM TEXTO.', options }] });
  for (let render = 0; render < 2; render++) {
    view.render(state);
    const buttons = [...root.querySelectorAll('.chat-choice-list [data-reply-id]')];
    assert.deepEqual(buttons.map(button => button.dataset.replyId), ['choice:filial:5', 'choice:filial:9', 'choice:filial:4', 'choice:filial:1']);
    assert.equal(buttons[0].textContent, '⭐ 5 - 004 - EDIFÍCIO XAVANTE');
    assert.deepEqual(buttons.slice(1).map(button => button.textContent), ['9 - 999 - DEMANDAS PESSOAIS', '4 - 003 - CONGONHAS', '1 - 000 - ESCRITÓRIO CENTRAL']);
    buttons[0].click();
    assert.equal(selected.at(-1).replyId, 'choice:filial:5');
    assert.equal(selected.at(-1).label, '5 - 004 - EDIFÍCIO XAVANTE');
    assert.equal(options[1].label, '5 - 004 - EDIFÍCIO XAVANTE');
  }
});

test('filial recomendada de visita aceita o código sem ID e não duplica estrela existente', () => {
  for (const label of ['⭐ 5 - 004 - EDIFÍCIO XAVANTE', '004 – EDIFÍCIO XAVANTE', '5 — 004 — EDIFÍCIO XAVANTE']) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{ id: 'visit-branch', role: 'assistant', type: 'poll',
      prompt: 'QUAL A FILIAL DA VISITA EM OBRA?', options: [
        { id: 'other', label: '9 - 999 - DEMANDAS PESSOAIS' }, { id: 'preferred', label },
      ] }] })));
    const buttons = [...dom.window.document.querySelectorAll('.chat-choice-list [data-reply-id]')];
    assert.equal(buttons[0].dataset.replyId, 'preferred');
    assert.equal(buttons[0].textContent, `⭐ ${label.replace(/^⭐\s*/, '')}`);
    assert.equal(buttons[0].dataset.label, label);
    dom.window.close();
  }
});

test('preferência de filial da visita não altera outras perguntas nem confunde ID ou parte do nome com código 004', () => {
  const options = [
    { id: '9', label: '9 - 999 - DEMANDAS PESSOAIS' },
    { id: '004', label: '004 - 003 - CONGONHAS' },
    { id: '6', label: '6 - 040 - OBRA 004' },
    { id: '7', label: '7 - 0040 - OUTRA OBRA' },
    { id: '004-long-code', label: '004 - 0040 - OUTRA OBRA' },
    { id: '004-short-code', label: '004 - 40 - OUTRA OBRA' },
  ];
  for (const question of ['QUAL É A FILIAL DA VISITA EM OBRA?', 'QUAL É A FILIAL DO LANÇAMENTO?', 'QUAL É A ETAPA DA VISITA EM OBRA?']) {
    const choices = question.includes('FILIAL DO LANÇAMENTO') ? [...options, { id: '5', label: '5 - 004 - EDIFÍCIO XAVANTE' }] : options;
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{ id: 'other', role: 'assistant', type: 'poll', question, options: choices }] })));
    const buttons = [...dom.window.document.querySelectorAll('.chat-choice-list [data-reply-id]')];
    assert.deepEqual(buttons.map(button => button.textContent), choices.map(option => option.label));
    dom.window.close();
  }
});

test('filtro de filial da visita mantém a busca original e restaura a preferência ao limpar', () => {
  const message = { id: 'visit-filter', role: 'assistant', type: 'poll', databaseFilter: true, databaseFilterKey: 'construction_visit_branch',
    question: 'QUAL É A FILIAL DA VISITA EM OBRA?', options: [
      { id: '9', label: '9 - 999 - DEMANDAS PESSOAIS' },
      { id: '5', label: '5 - 004 - EDIFÍCIO XAVANTE' },
      { id: '4', label: '4 - 003 - CONGONHAS' },
    ] };
  for (const [draft, expected] of [['CONGONHAS', ['4']], ['XAVANTE', ['5']], ['', ['5', '9', '4']]]) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [message], draft })));
    const buttons = [...dom.window.document.querySelectorAll('.chat-choice-list [data-reply-id]')];
    assert.deepEqual(buttons.map(button => button.dataset.replyId), expected);
    const preferred = buttons.find(button => button.dataset.replyId === '5');
    if (preferred) assert.equal(preferred.textContent, '⭐ 5 - 004 - EDIFÍCIO XAVANTE');
    dom.window.close();
  }
});

test('overdue provisions button displays one red circle and keeps its original reply payload', t => {
  const dom = new JSDOM('<main id="app"></main>'), root = dom.window.document.querySelector('#app');
  const view = createChatView(root), selected = [];
  t.after(() => { view.destroy(); dom.window.close(); });
  view.on('select-reply', event => selected.push(event));
  for (const label of ['PROVISÕES VENCIDAS / VENCEM HOJE', '🔴 PROVISÕES VENCIDAS / VENCEM HOJE']) {
    view.render(signedInState({ messages: [{ id: 'groups', role: 'assistant', type: 'poll',
      question: 'PROVISÕES PGTO PENDENTES', options: [
        { id: 'pending_payment_provisions_due', label },
        { id: 'pending_payment_provisions_future', label: '🟢 PROVISÕES A VENCER' },
      ] }] }));
    const button = root.querySelector('[data-reply-id="pending_payment_provisions_due"]');
    assert.equal(button.textContent, '🔴 PROVISÕES VENCIDAS / VENCEM HOJE');
    button.click();
    assert.equal(selected.at(-1).replyId, 'pending_payment_provisions_due');
    assert.equal(selected.at(-1).label, label);
    assert.equal(root.querySelector('[data-reply-id="pending_payment_provisions_future"]').textContent, '🟢 PROVISÕES A VENCER');
  }
});

test('casinha de visita fica ao lado da data do diário sem mudar o valor enviado pela opção', t => {
  const dom = new JSDOM('<main id="app"></main>'), root = dom.window.document.querySelector('#app');
  const view = createChatView(root), selected = [];
  t.after(() => { view.destroy(); dom.window.close(); });
  view.on('select-reply', event => selected.push(event));
  const label = '219 - 004 - EDIFÍCIO XAVANTE - (16/10/2026)';
  view.render(signedInState({ activeFlow: { id: 'construction_diary_fill' }, messages: [{ id: 'diary-picker', role: 'assistant', type: 'poll',
    question: 'QUAL DIÁRIO DE OBRA PENDENTE DESEJA PREENCHER?', options: [
      { id: 'choice:diario_obra_pendente:219', label, diaryFieldVisit: true },
      { id: 'choice:diario_obra_pendente:218', label: '218 - OBRA A - (15/10/2026)' },
      { id: 'abandon_construction_diary', label: 'ABANDONAR DIÁRIO', diaryFieldVisit: true },
    ] }] }));
  const icon = root.querySelector('[role="img"][aria-label="Visita em campo"]');
  assert.ok(icon); assert.equal(root.querySelectorAll('[aria-label="Visita em campo"]').length, 1);
  assert.match(icon.parentElement.textContent, /^\(16\/10\/2026\).*🏠/);
  const button = icon.closest('button'); assert.equal(button.dataset.label, label);
  icon.click(); assert.equal(selected[0].replyId, 'choice:diario_obra_pendente:219'); assert.equal(selected[0].label, label);
});

test('estrela de visita antecede o andaime apenas em IN LOCO e preserva a resposta original', t => {
  const dom = new JSDOM('<main id="app"></main>'), root = dom.window.document.querySelector('#app');
  const view = createChatView(root), selected = [];
  t.after(() => { view.destroy(); dom.window.close(); });
  view.on('select-reply', event => selected.push(event));
  const options = [
    { id: 'shown-one', reply: 'choice:tipo_diario_obra:1', label: '1 - 🏗️ IN LOCO', diaryFieldVisit: true },
    { id: 'choice:tipo_diario_obra:2', label: '2 - 💻 REMOTO', diaryFieldVisit: true },
    { id: 'abandon_construction_diary', label: 'ABANDONAR DIÁRIO DE OBRAS', diaryFieldVisit: true },
  ];
  const state = signedInState({ activeFlow: { id: 'construction_diary_fill', contextId: 'diary-219', rows: [{ label: 'ID', value: '219' }] },
    messages: [{ id: 'diary-type', role: 'assistant', type: 'poll', question: '📍 QUAL É O TIPO DO DIÁRIO DE OBRA?', options }] });
  view.render(state);
  const buttons = [...root.querySelectorAll('.chat-choice-list [data-reply-id]')];
  assert.deepEqual(buttons.map(button => button.textContent), ['1 - ⭐ 🏗️ IN LOCO', '2 - 💻 REMOTO', 'ABANDONAR DIÁRIO DE OBRAS']);
  assert.equal(root.querySelectorAll('[aria-label="Visita em campo"]').length, 1);
  assert.equal(buttons[0].dataset.label, '1 - 🏗️ IN LOCO');
  buttons[0].querySelector('[aria-label="Visita em campo"]').click();
  assert.equal(selected[0].replyId, 'choice:tipo_diario_obra:1');
  assert.equal(selected[0].label, '1 - 🏗️ IN LOCO');
  for (const activeFlow of [
    { id: 'construction_diary_fill', contextId: 'diary-219', rows: [] },
    { ...state.activeFlow, paused: true },
    { ...state.activeFlow, rows: [{ label: 'ID', value: '219' }, { label: 'ID', value: '218' }] },
    { ...state.activeFlow, id: 'another_flow' },
  ]) {
    view.render({ ...state, activeFlow });
    assert.equal(root.querySelector('[aria-label="Visita em campo"]'), null);
  }
  view.render({ ...state, messages: [{ ...state.messages[0], options: options.map(option => ({ ...option, diaryFieldVisit: false })) }] });
  assert.equal(root.querySelector('[aria-label="Visita em campo"]'), null);
});

test("mascotes comerciais ficam em uma faixa externa antes do cartão e preservam suas ações", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const menu = { id: 'commercial-top-home', role: 'assistant', type: 'poll', question: 'QUAL ÁREA VOCÊ DESEJA ACESSAR?', options: [
    { id: 'group_pending', label: 'PENDÊNCIAS' },
    { id: 'group_supplies', label: 'SUPRIMENTOS' },
  ] };
  const actions = ['open-commercial-receipts', 'open-commercial-milestones', 'open-commercial-documents', 'open-sac-pathologies'];
  const opened = [], selected = [];
  actions.forEach(action => view.on(action, () => opened.push(action)));
  view.on('select-reply', event => selected.push(event));
  view.render(signedInState({ messages: [menu] }));
  const row = root.querySelector('nav[aria-label="Relatórios comerciais"]');
  assert.ok(row, 'os quatro mascotes laranja precisam de uma faixa própria');
  const bubble = root.querySelector('[data-reply-id="group_pending"]').closest('.chat-bubble');
  assert.equal(bubble.contains(row), false);
  assert.equal(row.parentElement, bubble.parentElement);
  assert.ok(row.compareDocumentPosition(bubble) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.deepEqual([...row.querySelectorAll('button')].map(button => button.dataset.action), actions);
  for (const action of actions) {
    assert.equal(root.querySelectorAll(`[data-action="${action}"]`).length, 1);
    row.querySelector(`[data-action="${action}"] img`).click();
  }
  assert.deepEqual(opened, actions);
  assert.deepEqual(selected, []);
  view.render(signedInState({ messages: [menu], activeText: { id: 'sending' } }));
  for (const button of root.querySelectorAll('nav[aria-label="Relatórios comerciais"] button')) {
    assert.equal(button.disabled, true);
    button.click();
  }
  assert.deepEqual(opened, actions, 'cliques durante processamento não abrem relatórios');
  view.render(signedInState({ messages: [menu, { id: 'next', role: 'assistant', type: 'poll', question: 'ESCOLHA', options: [{ id: 'next', label: 'Próximo' }] }] }));
  assert.equal(root.querySelector('nav[aria-label="Relatórios comerciais"]'), null);
  view.render(signedInState({ messages: [menu], activeFlow: { id: 'new-flow' } }));
  assert.equal(root.querySelector('nav[aria-label="Relatórios comerciais"]'), null);
});

test("cancelar assinatura da galeria devolve contexto ao chamador", () => {
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.HTMLCanvasElement.prototype.getContext = () => null;
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  const cancelled = [];
  view.on('signature-cancelled', event => cancelled.push(event));
  view.render(signedInState());
  view.openSignaturePad('launch-gallery');
  root.querySelector('[data-action="cancel-signature-pad"]').click();
  assert.equal(cancelled.length, 1);
  assert.equal(cancelled[0].fileId, 'launch-gallery');
  assert.equal(root.querySelector('[data-action="cancel-signature-pad"]'), null);
  view.destroy();
  dom.window.close();
});

test("atalho do mascote fica fora do cartão e abre provisões sem selecionar Pendências", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const opened = [], selected = [];
  view.on('open-pending-provisions', event => opened.push(event));
  view.on('select-reply', event => selected.push(event));
  const menu = { id: 'home-shortcut', role: 'assistant', type: 'poll', question: 'QUAL ÁREA VOCÊ DESEJA ACESSAR?', options: [
    { id: 'group_pending', reply: 'group_pending', label: '⏳ PENDÊNCIAS (47)', tone: 'danger' },
    { id: 'group_supplies', reply: 'group_supplies', label: '📦 SUPRIMENTOS' },
  ] };
  view.render(signedInState({ messages: [menu] }));
  const cargos = root.querySelector('[data-action="open-cargos-table"]');
  assert.ok(cargos);let cargosOpened=0;view.on('open-cargos-table',()=>cargosOpened++);cargos.click();assert.equal(cargosOpened,1);assert.equal(cargos.closest('.chat-bubble'),null);
  const shortcut = root.querySelector('[data-action="open-pending-provisions"]');
  assert.ok(shortcut, 'o menu inicial precisa oferecer o atalho');
  assert.match(shortcut.getAttribute('aria-label'), /provisões.*pagamento.*pendentes/i);
  assert.ok(shortcut.querySelector('img[alt="Mascote Energético"]'));
  const pending = root.querySelector('[data-reply-id="group_pending"]');
  const bubble = pending.closest('.chat-bubble');
  assert.equal(bubble.contains(shortcut), false, 'o mascote não ocupa a coluna dos botões');
  const paymentShortcut = root.querySelector('[data-action="open-payment-ledger"]');
  const provisionReport = root.querySelector('[data-action="open-provision-report"]');
  assert.ok(provisionReport, 'o segundo mascote abre o relatório de provisões');
  const ddaShortcut = root.querySelector('[data-action="open-dda-report"]');
  const nfeShortcut = root.querySelector('[data-action="open-nfe-report"]');
  const sicoobShortcut = root.querySelector('[data-action="open-sicoob-transaction-report"]');
  assert.equal(root.querySelector('.chat-main-payment-ledger-shortcut'), sicoobShortcut);
  assert.equal(sicoobShortcut.nextElementSibling, nfeShortcut);
  assert.equal(nfeShortcut.nextElementSibling, ddaShortcut);
  let sicoobReportOpened = 0;
  view.on('open-sicoob-transaction-report', () => sicoobReportOpened++);
  sicoobShortcut.click();
  assert.equal(sicoobReportOpened, 1);
  assert.equal(ddaShortcut.nextElementSibling, provisionReport);
  assert.equal(provisionReport.nextElementSibling, paymentShortcut);
  assert.equal(bubble.contains(provisionReport), false);
  assert.notEqual(provisionReport.querySelector('img').src, shortcut.querySelector('img').src);
  let provisionReportOpened=0; view.on('open-provision-report',()=>provisionReportOpened++);
  provisionReport.querySelector('img').click();
  assert.equal(provisionReportOpened,1);
  const managementShortcut = root.querySelector('[data-action="open-management-report"]');
  assert.ok(managementShortcut, 'resumo gerencial deve ter seu próprio mascote');
  assert.equal(paymentShortcut.nextElementSibling, managementShortcut);
  const validationShortcut=root.querySelector('[data-action="open-order-validation-report"]');
  assert.ok(validationShortcut,'validação de notas deve ser o quinto mascote');
  assert.equal(managementShortcut.nextElementSibling, validationShortcut);
  const depreciationShortcut=root.querySelector('[data-action="open-depreciation-report"]');
  assert.equal(validationShortcut.nextElementSibling, depreciationShortcut);
  assert.equal(root.querySelector('[data-action="open-quotation-report"]'), null);
  const documentControlShortcut=root.querySelector('[data-action="open-document-control-report"]');
  assert.equal(depreciationShortcut.nextElementSibling, documentControlShortcut);
  const taskAssociationShortcut=root.querySelector('[data-action="open-task-association-report"]');
  assert.equal(documentControlShortcut.nextElementSibling,taskAssociationShortcut);
  assert.equal(taskAssociationShortcut.nextElementSibling,bubble);
  assert.equal(root.querySelector('[data-action="open-delegated-deadline-report"]'), null);
  assert.equal(bubble.contains(validationShortcut),false);
  assert.notEqual(validationShortcut.querySelector('img').src,paymentShortcut.querySelector('img').src);
  let validationOpened=0;view.on('open-order-validation-report',()=>validationOpened++);
  validationShortcut.querySelector('img').click();assert.equal(validationOpened,1);
  assert.equal(bubble.contains(managementShortcut), false);
  let managementOpened=0; view.on('open-management-report',()=>managementOpened++);
  managementShortcut.querySelector('img').click();
  assert.equal(managementOpened,1);
  assert.equal(bubble.contains(paymentShortcut), false);
  assert.equal(shortcut.parentElement, bubble.parentElement);
  assert.match(pending.textContent, /PENDÊNCIAS \(47\)/);
  assert.ok(pending.classList.contains('chat-choice-button--danger'));
  shortcut.querySelector('img').click();
  assert.equal(opened.length, 1);
  assert.equal(selected.length, 0);
  pending.click();
  assert.equal(selected[0].replyId, 'group_pending');
});

const returnedHomeNotice = '📎 OS DADOS DO FLUXO FORAM ELIMINADOS. OS ANEXOS FORAM TRANSFERIDOS PARA O PRÓXIMO FLUXO.';
const returnedHomeQuestion = 'QUAL ÁREA VOCÊ DESEJA ACESSAR?';
const returnedHomeOptions = [
  { id: 'group_pending', reply: 'group_pending', label: '⏳ PENDÊNCIAS (55)' },
  { id: 'group_supplies', reply: 'group_supplies', label: '📦 SUPRIMENTOS' },
  { id: 'group_demands', reply: 'group_demands', label: '📋 DEMANDAS' },
];
test('botão DEMANDAS mostra a contagem atual, inclusive zero, e mantém a ação do menu', t => {
  const dom = new JSDOM('<main></main>');
  const root = dom.window.document.querySelector('main');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const state = signedInState({ messages: [{
    id: 'home', role: 'assistant', type: 'poll', question: returnedHomeQuestion, options: returnedHomeOptions,
  }] });
  const button = () => root.querySelector('[data-reply-id="group_demands"]');
  view.render(state);
  assert.equal(button().textContent, '📋 DEMANDAS');
  view.render({ ...state, openTaskCount: 3 });
  assert.equal(button().textContent, '📋 DEMANDAS (3)');
  view.render({ ...state, openTaskCount: 0 });
  assert.equal(button().textContent, '📋 DEMANDAS (0)');
  const selected = [];
  view.on('select-reply', choice => selected.push(choice.replyId));
  button().click();
  assert.deepEqual(selected, ['group_demands']);
});

const returnedHomeActions = [
  'open-pending-provisions', 'open-commercial-receipts', 'open-commercial-milestones', 'open-commercial-documents', 'open-sac-pathologies',
  'open-sicoob-transaction-report', 'open-nfe-report', 'open-dda-report', 'open-provision-report', 'open-payment-ledger', 'open-management-report',
  'open-order-validation-report', 'open-depreciation-report', 'open-document-control-report',
  'open-task-association-report', 'open-tax-guides-report', 'open-rhid-mascot-report', 'open-cargos-table', 'open-attendance-summary',
  'open-stage-progress', 'open-supplier-payroll-report', 'open-trancid-report', 'open-contractor-control-report',
  'open-holerite-report', 'open-stage-gantt',
];

for (const [variant, field, separator] of [
  ['parágrafos separados', 'question', '\n\n'], ['mesma linha', 'question', ' '],
  ['quebra CRLF', 'question', '\r\n'], ['prompt restaurado', 'prompt', '\n'], ['text restaurado', 'text', '\n'],
]) {
  test(`retorno ao início mostra as áreas sem cabeçalho e preserva mascotes e bandeja (${variant})`, t => {
    const dom = new JSDOM('<main id="app"></main>'), root = dom.window.document.querySelector('#app');
    const view = createChatView(root);
    t.after(() => { view.destroy(); dom.window.close(); });
    const opened = [], selected = [];
    view.on('open-payment-ledger', () => opened.push('payments'));
    view.on('select-reply', event => selected.push(event.replyId));
    const menu = { id: 'returned-home', role: 'assistant', type: 'poll', options: returnedHomeOptions,
      [field]: returnedHomeNotice + separator + returnedHomeQuestion };
    const state = signedInState({ messages: [menu], attachments: [{ id: 'transferred-test', fileName: 'Documento transferido.pdf',
      mimeType: 'application/pdf', size: 19700, mediaUrl: '/api/portal-media/test-document' }] });
    view.render(signedInState({ messages: [{ ...menu, question: returnedHomeQuestion }] }));
    view.render(signedInState({ messages: [{ ...menu, question: 'SUPRIMENTOS: QUAL FLUXO VOCÊ DESEJA INICIAR?', options: [{ id: 'add', label: 'Adicionar' }] }] }));
    view.render(state);
    for (let render = 0; render < 2; render++) {
      const article = root.querySelector('.chat-message--assistant');
      assert.deepEqual([...article.querySelectorAll('button[data-action^="open-"]')].map(button => button.dataset.action), returnedHomeActions);
      assert.equal(article.querySelector('.chat-choice-card').firstElementChild.className, 'chat-choice-list');
      assert.ok(!article.textContent.includes(returnedHomeQuestion));
      assert.ok(!article.textContent.includes(returnedHomeNotice));
      assert.match(root.querySelector('.chat-attachments').textContent, /Documento transferido\.pdf/);
      assert.ok([...article.querySelectorAll('button[data-action^="open-"]')].every(button => !button.disabled && button.closest('.chat-bubble') === null));
      article.querySelector('[data-action="open-payment-ledger"] img').click();
      view.render(state);
    }
    assert.deepEqual(opened, ['payments', 'payments'], 'um evento por clique, mesmo após re-renderizar');
    assert.deepEqual(selected, [], 'abrir relatório não responde a uma opção do fluxo');
    root.querySelector('[data-reply-id="group_supplies"]').click();
    assert.deepEqual(selected, ['group_supplies']);
  });
}

test('menu de escolha de fluxo para anexos mantém os mascotes clicáveis e a bandeja', t => {
  const dom = new JSDOM('<main id="app"></main>'), root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const opened = [], selected = [];
  returnedHomeActions.forEach(action => view.on(action, () => opened.push(action)));
  view.on('select-reply', event => selected.push(event.replyId));
  const home = { id: 'home', role: 'assistant', type: 'poll', question: returnedHomeQuestion, options: returnedHomeOptions };
  const menu = { ...home, id: 'attachment-flow-menu',
    question: '📎 1 ANEXO(S) RECEBIDO(S), DESEJA UTILIZAR ELES EM QUAL FLUXO?',
    options: [...returnedHomeOptions, { id: 'action_powerbi_dashboard', label: '📊 POWER BI' },
      { id: 'navigation_back', label: '↩️ RETORNAR À PERGUNTA ANTERIOR' }],
  };
  const state = signedInState({ messages: [home, menu], rhidMonthlySigning: null, attachments: [{
    id: 'received-test', fileName: 'Anexo de teste.pdf', mimeType: 'application/pdf', mediaUrl: '/test.pdf',
  }] });
  view.render(state);
  assert.equal(root.querySelectorAll('.chat-transcript .chat-message--initial-area-menu').length, 1);
  const menuCard = root.querySelector('.chat-transcript .chat-message:last-child .chat-choice-card');
  assert.equal(menuCard.firstElementChild.className, 'chat-choice-list');
  assert.equal(menuCard.querySelector('.chat-choice-list > button').dataset.replyId, 'group_pending');
  const shortcuts = [...root.querySelectorAll('.chat-transcript button[data-action^="open-"]')];
  assert.deepEqual(shortcuts.map(button => button.dataset.action), returnedHomeActions);
  assert.ok(shortcuts.every(button => !button.disabled && button.closest('.chat-bubble') === null));
  assert.ok(root.querySelector('.chat-flow-status [data-reply-id="navigation_back"]'));
  assert.equal(root.querySelector('.chat-attachments summary').textContent, '📎 Anexos (1)');
  assert.match(root.querySelector('.chat-attachments').textContent, /Anexo de teste\.pdf/);
  const gantt = shortcuts.at(-1);
  const holerite = gantt.previousElementSibling;
  assert.equal(gantt.textContent, 'GANTT');
  assert.equal(holerite.dataset.action, 'open-holerite-report');
  assert.equal(holerite.textContent, 'Holerite');
  assert.equal(holerite.previousElementSibling.dataset.action, 'open-contractor-control-report');
  shortcuts.forEach(button => (button.querySelector('img') || button).click());
  assert.deepEqual(opened, returnedHomeActions);
  assert.deepEqual(selected, []);
  const camera = root.querySelector('[data-reply-id="action_cameras"]');
  assert.equal(camera?.textContent, '📷 CÂMERAS');
  camera.click();
  root.querySelector('.chat-transcript [data-reply-id="group_supplies"]').click();
  assert.deepEqual(selected, ['action_cameras', 'group_supplies']);

  view.render({ ...state, weeklyRechargeReminders: { Trancid: true } });
  assert.equal(root.querySelector('[data-reply-id="action_hr_trancid_reminder"]')?.textContent, '🚌 TRANCID');
  assert.equal(root.querySelector('[data-reply-id="action_hr_swile_reminder"]'), null);
  view.render({ ...state, weeklyRechargeReminders: { Swile: true } });
  assert.equal(root.querySelector('[data-reply-id="action_hr_trancid_reminder"]'), null);
  assert.equal(root.querySelector('[data-reply-id="action_hr_swile_reminder"]')?.textContent, '🍽️ SWILE');
  assert.equal(root.querySelector('[data-reply-id="action_hr_weekly_payslips"]'), null);
  view.render({ ...state, messages: [home], weeklyRechargeReminders: { Swile: true } });
  assert.equal(root.querySelector('[data-reply-id="action_hr_weekly_payslips"]'), null);
  view.render({ ...state, messages: [home], weeklyRechargeReminders: { Swile: true }, weeklyPayslipPendingCount: 2 });
  const weekly = root.querySelector('[data-reply-id="action_hr_weekly_payslips"]');
  assert.equal(weekly?.textContent, '📄 HOLERITES SEMANAIS (2)');
  assert.equal(weekly.previousElementSibling?.dataset.replyId, 'action_hr_swile_reminder');
  weekly.click();
  assert.equal(selected.at(-1), 'action_hr_weekly_payslips');
  const hrHomeState = { ...state, messages: [{ ...home, options: [...home.options,
    { id: 'group_hr', label: '👥 RECURSOS HUMANOS' }] }] };
  for (const count of [12, 0, 3]) {
    view.render({ ...hrHomeState, weeklyPayslipPendingCount: count });
    const button = root.querySelector('[data-reply-id="action_hr_weekly_payslips"]');
    assert.equal(button?.textContent, count > 0 ? `📄 HOLERITES SEMANAIS (${count})` : undefined);
  }
  view.render({ ...state, messages: [{ ...menu, options: [{ id: 'confirm', label: 'CONFIRMAR' }] }] });
  assert.equal(root.querySelector('.chat-transcript button[data-action^="open-"]'), null);

  const secondAttachment = { ...state.attachments[0], id: 'second-test', fileName: 'Segundo anexo.pdf' };
  view.render({ ...state, messages: [home], attachments: [...state.attachments, secondAttachment] });
  assert.equal(root.querySelector('.chat-attachments summary').textContent, '📎 Anexos (2)');
  view.render({ ...state, messages: [home] });
  assert.equal(root.querySelector('.chat-attachments summary').textContent, '📎 Anexos (1)');
  view.render({ ...state, messages: [home], attachments: [] });
  assert.equal(root.querySelector('.chat-attachments'), null);
});

test('todos os retornos ao menu principal exibem os mesmos botões e preservam os anexos', t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-30T11:00:00Z') });
  const menu = { id: 'home', role: 'assistant', type: 'poll', options: [
    ...returnedHomeOptions,
    { id: 'group_finance', label: 'FINANCEIRO' },
    { id: 'group_human_resources', label: 'RECURSOS HUMANOS' },
    { id: 'group_construction_stage', label: 'ETAPA OBRA' },
    { id: 'group_commercial', label: 'COMERCIAL' },
    { id: 'group_audit', label: 'AUDITORIA E DOCUMENTOS' },
    { id: 'group_personal_expenses', label: 'GASTOS PESSOAIS' },
    { id: 'start_today_pending_attendance', label: 'PRESENÇAS (4)', tone: 'danger' },
    { id: 'start_pending_construction_diary', label: 'COMEÇAR DIÁRIO DE OBRAS' },
  ] };
  const state = signedInState({ weeklyRechargeReminders: { Trancid: true, Swile: true },
    weeklyPayslipPendingCount: 3, rhidMonthlySigning: { month: '2026-12', mode: 'sign', pending: 2 },
    attachments: [{ id: 'attached', fileName: 'Documento.pdf', mimeType: 'application/pdf', mediaUrl: '/test.pdf' }] });
  const snapshot = question => {
    view.render({ ...state, messages: [{ ...menu, question }] });
    assert.equal(root.querySelector('.chat-attachments summary').textContent, '📎 Anexos (1)');
    return [...root.querySelectorAll('.chat-message--initial-area-menu button')].map(button =>
      [button.dataset.replyId || button.dataset.action, button.textContent, button.className]);
  };
  const expected = snapshot(returnedHomeQuestion);
  for (const id of ['action_codex', 'action_hr_weekly_payslips', 'action_hr_accounting_payslips',
    'action_hr_trancid_reminder', 'action_hr_swile_reminder', 'open-rhid-monthly-signing']) {
    assert.ok(expected.some(([action]) => action === id), id);
  }
  for (const question of ['1 ANEXO(S) RECEBIDO(S), DESEJA UTILIZAR ELES EM QUAL FLUXO?',
    '💾 RASCUNHO SALVO.\n' + returnedHomeQuestion, 'MENU PRINCIPAL.\n' + returnedHomeQuestion,
    'O FLUXO FOI REINICIADO.\n' + returnedHomeQuestion, returnedHomeNotice + '\n' + returnedHomeQuestion]) {
    assert.deepEqual(snapshot(question), expected, question);
  }
});
test('retorno com aviso preserva restrições de contexto, permissão e busy dos mascotes', t => {
  const dom = new JSDOM('<main id="app"></main>'), root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const menu = { id: 'returned-home', role: 'assistant', type: 'poll', question: returnedHomeNotice + '\n\n' + returnedHomeQuestion,
    options: returnedHomeOptions };
  const opened = [];
  view.on('open-payment-ledger', () => opened.push('payments'));
  for (const state of [
    { messages: [menu], activeFlow: { id: 'still-active' } },
    { messages: [menu, { id: 'later', role: 'assistant', type: 'poll', question: 'ESCOLHA UMA OPÇÃO', options: [{ id: 'next', label: 'Prosseguir' }] }] },
    { messages: [{ ...menu, question: 'Após concluir você verá: ' + returnedHomeQuestion, options: [{ id: 'continue', label: 'Continuar' }] }] },
  ]) {
    view.render(signedInState(state));
    assert.equal(root.querySelectorAll('.chat-message--assistant button[data-action^="open-"]').length, 0);
  }
  view.render(signedInState({ messages: [menu], activeText: { id: 'sending' } }));
  const busyButtons = [...root.querySelectorAll('.chat-message--assistant button[data-action^="open-"]')];
  assert.equal(busyButtons.length, returnedHomeActions.length);
  assert.ok(busyButtons.every(button => button.disabled));
  root.querySelector('[data-action="open-payment-ledger"]').click();
  assert.deepEqual(opened, []);
  view.render(signedInState({ messages: [{ ...menu, options: returnedHomeOptions.slice(1) }] }));
  assert.equal(root.querySelector('[data-action="open-payment-ledger"]'), null, 'não sintetizar acesso financeiro sem Pendências');
  assert.ok(root.querySelector('[data-action="open-cargos-table"]'));
});

test("atalho das provisões não aparece em submenus nem em menus antigos e desativa durante leitura", () => {
  const menu = { id: 'home-shortcut', role: 'assistant', type: 'poll', question: 'QUAL ÁREA VOCÊ DESEJA ACESSAR?', options: [
    { id: 'group_pending', label: 'PENDÊNCIAS' },
  ] };
  for (const state of [
    { messages: [{ ...menu, question: 'PENDÊNCIAS — ESCOLHA O TIPO' }] },
    { messages: [menu, { id: 'later', role: 'assistant', type: 'poll', question: 'ESCOLHA', options: [{ id: 'next', label: 'Próximo' }] }] },
  ]) {
    const dom = new JSDOM(renderChatMarkup(signedInState(state)));
    assert.equal(dom.window.document.querySelector('[data-action="open-pending-provisions"]'), null);
    dom.window.close();
  }
  for (const busy of [{ pendingProvisionOpening: true }, { activeText: { id: 'sending' } }]) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [menu], ...busy })));
    const shortcut = dom.window.document.querySelector('[data-action="open-pending-provisions"]');
    assert.ok(shortcut);
    assert.equal(shortcut.disabled, true);
    dom.window.close();
  }
});

test("mostra somente a entrada Microsoft quando não há sessão", () => {
  const markup = renderChatMarkup({ sessionStatus: "signed-out" });

  assert.match(markup, /data-action="sign-in"/);
  assert.match(markup, /Entrar com a Microsoft/);
  assert.doesNotMatch(markup, /data-action="capture-photo"/);
});

test("renderiza conversa acessível com câmera, anexo e compositor", () => {
  const markup = renderChatMarkup(signedInState());

  assert.match(markup, /role="log"/);
  assert.match(markup, /aria-live="polite"/);
  assert.match(markup, /data-action="capture-photo"/);
  assert.match(markup, /data-action="pick-files"/);
  assert.match(markup, /data-action="send-text"/);
  assert.match(markup, /alt="Mascote Energético"/);
  assert.doesNotMatch(markup, /Painel inicial|Instalar aplicativo/);
  assert.ok(markup.indexOf('data-action="pick-files"') < markup.indexOf('data-action="capture-photo"'),
    "o clipe deve ficar acima da câmera na coluna de anexos");
});

test("bloqueia o compositor enquanto a conversa precisa ser sincronizada com a VM", () => {
  const markup = renderChatMarkup(signedInState({ recoveryUncertain: true, draft: "EM BRANCO" }));

  assert.match(markup, /<textarea[^>]*disabled/);
  assert.match(markup, /data-action="send-text"[^>]*disabled/);
  assert.match(markup, /Aguardando sincronização com a VM/);
});

test("desativa e reativa os campos do compositor conforme a sincronização", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);

  view.render(signedInState({ recoveryUncertain: true, draft: "EM BRANCO" }));
  assert.equal(root.querySelector('[data-role="draft"]').disabled, true);
  assert.equal(root.querySelector('[data-action="send-text"]').disabled, true);
  view.render(signedInState());
  assert.equal(root.querySelector('[data-role="draft"]').disabled, false);
  assert.equal(root.querySelector('[data-action="send-text"]').disabled, true);

  view.destroy();
  dom.window.close();
});

test("microfone aparece acima de Enviar somente ao preencher diário de obras", () => {
  const activeMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
  }));
  const activeVoice = activeMarkup.indexOf('data-role="voice-input"');
  const activeSend = activeMarkup.indexOf('data-action="send-text"');

  assert.ok(activeVoice >= 0, "o fluxo de preenchimento deve oferecer transcrição");
  assert.ok(activeVoice < activeSend, "o microfone deve ficar antes/acima do envio");
  assert.match(activeMarkup, /Segurar para transcrever áudio/);

  const createMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "construction_diary_create", title: "COMEÇAR DIÁRIO DE OBRAS" },
  }));
  assert.match(createMarkup, /data-role="voice-input"/);
  assert.doesNotMatch(createMarkup, /data-role="voice-input"[^>]*hidden/);
  assert.ok(createMarkup.indexOf('data-role="voice-input"') < createMarkup.indexOf('data-action="send-text"'));

  const inactiveMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "construction_diary_other", title: "OUTRA ETAPA" },
  }));
  assert.match(inactiveMarkup, /data-role="voice-input"[^>]*hidden/);
});

test("microfone aparece em perguntas de texto livre e fica oculto em campos estruturados", () => {
  const textMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "construction_task", title: "TAREFAS" },
    messages: [{ role: "assistant", type: "poll", question: "INFORME AS OBSERVAÇÕES DA EXECUÇÃO", options: [] }],
  }));
  assert.match(textMarkup, /data-role="voice-input"(?![^>]*hidden)/);

  const dateMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "construction_task", title: "TAREFAS" },
    messages: [{ role: "assistant", type: "poll", question: "INFORME A DATA DA EXECUÇÃO", options: [] }],
  }));
  assert.match(dateMarkup, /data-role="voice-input"[^>]*hidden/);
});

test("microfone continua clicável no diário quando a única opção é abandonar o fluxo", () => {
  class Recognition {
    static instances = [];
    constructor() { this.started = 0; Recognition.instances.push(this); }
    start() { this.started += 1; this.onstart?.(); }
    stop() { this.onend?.(); }
  }

  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
    messages: [{
      role: "assistant",
      type: "poll",
      question: "DIGITE AS ATIVIDADES EXECUTADAS",
      options: [{ reply: "abandon_construction_diary", label: "ABANDONAR DIÁRIO DE OBRAS" }],
    }],
  }));

  const voice = root.querySelector('[data-role="voice-input"]');
  assert.equal(voice.hidden, false, "ação para abandonar não transforma a pergunta em campo estruturado");
  assert.equal(voice.disabled, false, "microfone deve estar habilitado durante a pergunta de texto");
  voice.click();
  assert.equal(Recognition.instances.length, 1, "o clique deve iniciar a transcrição");
  assert.equal(Recognition.instances[0].started, 1, "o clique deve chamar start no reconhecimento de voz");

  view.render(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
    messages: [{
      role: "assistant",
      type: "poll",
      question: "QUAL ATIVIDADE FOI EXECUTADA?",
      options: [
        { reply: "abandon_construction_diary", label: "ABANDONAR DIÁRIO DE OBRAS" },
        { reply: "activity_fundacao", label: "FUNDAÇÃO" },
      ],
    }],
  }));
  assert.equal(root.querySelector('[data-role="voice-input"]').hidden, true,
    "a presença de uma resposta real junto à ação auxiliar mantém o microfone oculto");

  view.destroy();
  dom.window.close();
});

test("toque simples no microfone inicia e encerra a transcrição quando o WebView não entrega gesto de pressão", () => {
  class Recognition {
    static instances = [];

    constructor() {
      this.stopped = 0;
      Recognition.instances.push(this);
    }

    start() { this.onstart?.(); }
    stop() { this.stopped += 1; this.onend?.(); }
  }

  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
  }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.click();
  assert.equal(Recognition.instances.length, 1);
  assert.equal(voice.classList.contains("voice-input-button--active"), true);
  assert.match(root.querySelector('[data-role="voice-input-status"]').textContent, /toque novamente para parar/i);

  voice.click();
  assert.equal(Recognition.instances[0].stopped, 1);
  assert.equal(voice.classList.contains("voice-input-button--active"), false);
  view.destroy();
  dom.window.close();
});

test("soltar durante a permissão não cancela o microfone no iPhone", async () => {
  class Recognition {
    static instance = null;
    constructor() { Recognition.instance = this; this.stopped = 0; }
    start() { this.onstart?.(); }
    stop() { this.stopped += 1; this.onend?.(); }
  }
  let grantPermission;
  const permission = new Promise(resolve => { grantPermission = resolve; });
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, { ensureMicrophonePermission: () => permission });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  grantPermission(true);
  await Promise.resolve();
  await Promise.resolve();

  assert.ok(Recognition.instance, "a captação deve iniciar após a permissão ser concedida");
  assert.equal(voice.classList.contains("voice-input-button--active"), true);
  assert.match(root.querySelector('[data-role="voice-input-status"]').textContent, /toque novamente para parar/i);
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  assert.equal(Recognition.instance.stopped, 1, "outro toque deve encerrar a captação");
  view.destroy();
  dom.window.close();
});

test("microfone permanece selecionável enquanto espera permissão e outro toque cancela", async () => {
  class Recognition {
    static instances = [];
    constructor() { Recognition.instances.push(this); }
    start() { this.onstart?.(); }
  }
  const grants = [];
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, {
    ensureMicrophonePermission: () => new Promise(resolve => { grants.push(resolve); }),
  });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  assert.equal(voice.disabled, false);
  assert.match(voice.getAttribute("aria-label"), /cancelar/i);

  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  grants[0](true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(Recognition.instances.length, 0);
  assert.equal(voice.disabled, false);
  view.destroy();
  dom.window.close();
});

test("eventos pointer e touch do mesmo toque não reiniciam microfone cancelado", async () => {
  class Recognition {
    static instances = [];
    constructor() { Recognition.instances.push(this); }
    start() { this.onstart?.(); }
  }
  const grants = [];
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, {
    ensureMicrophonePermission: () => new Promise(resolve => { grants.push(resolve); }),
  });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));
  const voice = root.querySelector('[data-role="voice-input"]');
  for (let index = 0; index < 2; index += 1) {
    for (const type of ["pointerdown", "touchstart", "pointerup", "touchend"]) {
      voice.dispatchEvent(new dom.window.Event(type, { bubbles: true, cancelable: true }));
    }
  }
  assert.equal(grants.length, 1, "o segundo toque deve cancelar, não pedir nova permissão");
  assert.equal(voice.disabled, false);
  grants[0](true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(Recognition.instances.length, 0);
  view.destroy();
  dom.window.close();
});

test("modo de clique permite nova tentativa imediatamente após cancelar", async () => {
  class Recognition { start() {} }
  const grants = [];
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, {
    ensureMicrophonePermission: () => new Promise(resolve => { grants.push(resolve); }),
  });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));
  const voice = root.querySelector('[data-role="voice-input"]');
  voice.click();
  voice.click();
  voice.click();
  assert.equal(grants.length, 2);
  assert.equal(voice.disabled, false);
  view.destroy();
  dom.window.close();
});

test("iPhone com microfone negado orienta ativar em Ajustes e permite tentar novamente", async () => {
  class Recognition { start() {} }
  const dom = new JSDOM('<main id="app"></main>');
  Object.defineProperty(dom.window.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  let attempts = 0;
  const view = createChatView(root, {
    ensureMicrophonePermission: () => {
      attempts += 1;
      return Promise.reject(new Error("Permissão negada pelo iPhone."));
    },
  });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.click();
  await Promise.resolve();
  await Promise.resolve();

  assert.match(root.querySelector('[data-role="voice-input-status"]').textContent, /Ajustes.*Energético.*Microfone/i);
  assert.equal(voice.disabled, false);
  voice.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(attempts, 2);
  view.destroy();
  dom.window.close();
});

test("cancelar gesto durante a permissão não inicia a captação depois", async () => {
  class Recognition {
    static instances = [];
    constructor() { Recognition.instances.push(this); }
    start() { this.onstart?.(); }
  }
  let grantPermission;
  const permission = new Promise(resolve => { grantPermission = resolve; });
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, { ensureMicrophonePermission: () => permission });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("pointercancel", { bubbles: true, cancelable: true }));
  grantPermission(true);
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(Recognition.instances.length, 0);
  assert.equal(voice.classList.contains("voice-input-button--active"), false);
  view.destroy();
  dom.window.close();
});

test("toque no iPhone aguarda o gravador e mostra como parar depois", async () => {
  class Recorder {
    static instance = null;
    constructor(stream) { this.stream = stream; this.stopped = 0; Recorder.instance = this; }
    start() { this.onstart?.(); }
    stop() {
      this.stopped += 1;
      this.ondataavailable?.({ data: new Blob(["audio"], { type: "audio/webm" }) });
      this.onstop?.();
    }
  }
  let grantStream;
  const pendingStream = new Promise(resolve => { grantStream = resolve; });
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.MediaRecorder = Recorder;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: () => pendingStream },
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, { transcribeAudio: async () => "Concretagem concluída" });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.dispatchEvent(new dom.window.Event("touchstart", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("touchend", { bubbles: true, cancelable: true }));
  grantStream({ getTracks: () => [{ stop() {} }] });
  await Promise.resolve();
  await Promise.resolve();

  assert.ok(Recorder.instance);
  assert.equal(voice.classList.contains("voice-input-button--active"), true);
  assert.match(root.querySelector('[data-role="voice-input-status"]').textContent, /toque novamente para parar/i);
  voice.dispatchEvent(new dom.window.Event("touchstart", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("touchend", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(Recorder.instance.stopped, 1);
  view.destroy();
  dom.window.close();
});

test("captura pendente pode ser cancelada pelo botão sem iniciar gravação", async () => {
  class Recorder {
    static instances = [];
    constructor() { Recorder.instances.push(this); }
    start() {}
  }
  let grantStream;
  let stoppedTracks = 0;
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.MediaRecorder = Recorder;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: () => new Promise(resolve => { grantStream = resolve; }) },
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.dispatchEvent(new dom.window.Event("touchstart", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("touchend", { bubbles: true, cancelable: true }));
  assert.equal(voice.disabled, false);
  voice.dispatchEvent(new dom.window.Event("touchstart", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("touchend", { bubbles: true, cancelable: true }));
  grantStream({ getTracks: () => [{ stop: () => { stoppedTracks += 1; } }] });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(Recorder.instances.length, 0);
  assert.equal(stoppedTracks, 1);
  assert.equal(voice.disabled, false);
  view.destroy();
  dom.window.close();
});

test("segurar e soltar o microfone controla a transcrição no diário de obras", () => {
  class Recognition {
    static instance = null;

    constructor() {
      Recognition.instance = this;
      this.stopped = 0;
    }

    start() { this.onstart?.(); }
    stop() { this.stopped += 1; this.onend?.(); }
    emit(text) {
      this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    }
  }

  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const changes = [];
  view.on("draft-changed", event => changes.push(event.value));
  view.render(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
  }));

  const voice = root.querySelector('[data-role="voice-input"]');
  const draft = root.querySelector('[data-role="draft"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  Recognition.instance.emit("Concretagem da laje");
  assert.equal(draft.value, "Concretagem da laje");
  assert.equal(voice.classList.contains("voice-input-button--active"), true);

  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  assert.equal(Recognition.instance.stopped, 1);
  assert.equal(voice.classList.contains("voice-input-button--active"), false);
  assert.ok(changes.includes("Concretagem da laje"));
  view.destroy();
  dom.window.close();
});

test("ao soltar o microfone, transforma a transcrição em registro técnico", () => {
  class Recognition {
    static instance = null;

    constructor() {
      Recognition.instance = this;
    }

    start() { this.onstart?.(); }
    stop() { this.onend?.(); }
    emit(text) {
      this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    }
  }

  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
  }));

  const voice = root.querySelector('[data-role="voice-input"]');
  const draft = root.querySelector('[data-role="draft"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  Recognition.instance.emit("Eu fiz a concretagem da laje. Nós usamos 10 sacos de cimento, né.");
  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));

  assert.equal(
    draft.value,
    "Execução de concretagem da laje. Utilização de 10 sacos de cimento."
  );
  assert.doesNotMatch(draft.value, /\b(eu|nós|meu|minha|nosso|nossa)\b/i);
  view.destroy();
  dom.window.close();
});

test("última frase entregue após soltar também vira registro técnico", () => {
  class Recognition {
    static instance = null;
    constructor() { Recognition.instance = this; }
    start() { this.onstart?.(); }
    stop() {}
    emit(text) {
      this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    }
  }
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.SpeechRecognition = Recognition;
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  Recognition.instance.emit("Eu fiz a concretagem da laje");
  Recognition.instance.onend?.();

  assert.equal(root.querySelector('[data-role="draft"]').value, "Execução de concretagem da laje.");
  view.destroy();
  dom.window.close();
});

test("WebView nativo grava no microfone somente após o toque e transcreve ao soltar", async () => {
  class Recorder {
    static instance = null;

    constructor(stream) {
      Recorder.instance = this;
      this.stream = stream;
      this.state = "inactive";
    }

    start() {
      this.state = "recording";
      this.onstart?.();
    }

    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["audio"], { type: "audio/webm" }) });
      this.onstop?.();
    }
  }

  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  let streamCalls = 0;
  const stream = { getTracks: () => [{ stop() {} }] };
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => { streamCalls += 1; return stream; } },
  });
  dom.window.MediaRecorder = Recorder;
  const view = createChatView(root, {
    ensureMicrophonePermission: async () => { throw new Error("não deve pedir fora do toque"); },
    transcribeAudio: async file => {
      assert.equal(file.name, "energetico-voice-input.webm");
      return "Execução de concretagem concluída";
    },
  });
  view.render(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
  }));

  assert.equal(streamCalls, 0, "a permissão não deve ser solicitada durante a renderização");
  const voice = root.querySelector('[data-role="voice-input"]');
  const draft = root.querySelector('[data-role="draft"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(streamCalls, 1, "o acesso deve acontecer ao pressionar o microfone");
  assert.equal(Recorder.instance.state, "recording");
  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(draft.value, "Execução de concretagem concluída.");
  view.destroy();
  dom.window.close();
});

test("Android usa captura pausável e medidor de áudio quando a transcrição está disponível", async () => {
  class Recognition {
    static starts = 0;
    start() { Recognition.starts += 1; }
  }
  class Recorder {
    static instance = null;
    constructor() { Recorder.instance = this; this.state = "inactive"; }
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["audio"]) }); this.onstop?.(); }
  }
  const dom = new JSDOM('<main id="app"></main>');
  Object.defineProperty(dom.window.navigator, "userAgent", { value: "Mozilla/5.0 (Linux; Android 15)" });
  dom.window.SpeechRecognition = Recognition;
  dom.window.MediaRecorder = Recorder;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, { transcribeAudio: async () => "Equipe executou a atividade." });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(Recognition.starts, 0, "deve capturar o áudio para exibir waveform e permitir pausa no Android");
  assert.equal(Recorder.instance.state, "recording");
  assert.equal(root.querySelector('[data-role="voice-recording-panel"]').hidden, false);
  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(root.querySelector('[data-role="draft"]').value, "Equipe executou a atividade.");

  view.destroy();
  dom.window.close();
});

test("gesto touch no iPhone trava a gravação mesmo sem eventos Pointer", async () => {
  class Recorder {
    static instance = null;
    constructor() { Recorder.instance = this; this.state = "inactive"; this.stopped = 0; }
    start() { this.state = "recording"; }
    stop() { this.stopped += 1; this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["audio"]) }); this.onstop?.(); }
  }
  const dom = new JSDOM('<main id="app"></main>');
  Object.defineProperty(dom.window.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
  dom.window.MediaRecorder = Recorder;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, { transcribeAudio: async () => "Execução registrada." });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));
  const voice = root.querySelector('[data-role="voice-input"]');
  const touch = (type, y) => {
    const point = { identifier: 5, clientX: 80, clientY: y };
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      touches: { value: type === "touchend" ? [] : [point] },
      changedTouches: { value: [point] },
    });
    voice.dispatchEvent(event);
  };

  touch("touchstart", 220);
  await Promise.resolve();
  await Promise.resolve();
  touch("touchmove", 140);
  touch("touchend", 140);
  assert.equal(Recorder.instance.stopped, 0);
  assert.match(root.querySelector('[data-role="voice-recording-status"]').textContent, /travada|mãos livres/i);
  root.querySelector('[data-action="voice-finish"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(root.querySelector('[data-role="draft"]').value, "Execução registrada.");

  view.destroy();
  dom.window.close();
});

test("deslizar para cima trava a gravação e os controles pausam, retomam, descartam e transcrevem", async () => {
  class Recorder {
    static instance = null;
    constructor() { Recorder.instance = this; this.state = "inactive"; this.stopped = 0; }
    start() { this.state = "recording"; this.onstart?.(); }
    pause() { this.state = "paused"; this.onpause?.(); }
    resume() { this.state = "recording"; this.onresume?.(); }
    requestData() { this.ondataavailable?.({ data: new Blob(["amostra"], { type: "audio/webm" }) }); }
    stop() {
      this.stopped += 1;
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["fala"], { type: "audio/webm" }) });
      this.onstop?.();
    }
  }
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.MediaRecorder = Recorder;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  });
  const root = dom.window.document.querySelector("#app");
  let transcriptions = 0;
  const view = createChatView(root, {
    transcribeAudio: async () => { transcriptions += 1; return "Execução de concretagem concluída"; },
  });
  view.render(signedInState({ activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" } }));

  const voice = root.querySelector('[data-role="voice-input"]');
  const recordingPanel = root.querySelector('[data-role="voice-recording-panel"]');
  assert.equal(recordingPanel.parentElement, root.querySelector('[data-chat-form]'), "o painel deve ocupar a grade toda do compositor, não a coluna estreita do botão Enviar");
  const pointer = (type, y) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      pointerId: { value: 17 },
      pointerType: { value: "touch" },
      clientY: { value: y },
    });
    return event;
  };
  voice.dispatchEvent(pointer("pointerdown", 220));
  await Promise.resolve();
  await Promise.resolve();
  voice.dispatchEvent(pointer("pointermove", 140));
  assert.match(root.querySelector('[data-role="voice-recording-status"]').textContent, /travada|mãos livres/i);

  voice.dispatchEvent(pointer("pointerup", 140));
  assert.equal(Recorder.instance.stopped, 0, "soltar após deslizar para cima deve manter a gravação ativa");
  assert.equal(root.querySelector('[data-role="voice-recording-panel"]').hidden, false);

  root.querySelector('[data-action="voice-pause"]').click();
  assert.equal(Recorder.instance.state, "paused");
  assert.equal(root.querySelector('[data-action="voice-resume"]').hidden, false);
  root.querySelector('[data-action="voice-resume"]').click();
  assert.equal(Recorder.instance.state, "recording");
  root.querySelector('[data-action="voice-finish"]').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(Recorder.instance.stopped, 1);
  assert.equal(transcriptions, 1);
  assert.equal(root.querySelector('[data-role="draft"]').value, "Execução de concretagem concluída.");

  voice.dispatchEvent(pointer("pointerdown", 220));
  await Promise.resolve();
  await Promise.resolve();
  voice.dispatchEvent(pointer("pointermove", 140));
  voice.dispatchEvent(pointer("pointerup", 140));
  root.querySelector('[data-action="voice-discard"]').click();
  assert.equal(transcriptions, 1, "descartar não deve enviar o áudio para transcrição");
  assert.equal(root.querySelector('[data-role="voice-recording-panel"]').hidden, true);

  view.destroy();
  dom.window.close();
});

test("iPhone usa captura de áudio e não confunde falha do ditado com permissão desativada", async () => {
  class Recognition {
    static starts = 0;
    start() { Recognition.starts += 1; this.onstart?.(); }
  }
  class Recorder {
    static instance = null;
    constructor(stream) { Recorder.instance = this; this.stream = stream; }
    start() { this.onstart?.(); }
    stop() {
      this.ondataavailable?.({ data: new Blob(["audio"], { type: "audio/webm" }) });
      this.onstop?.();
    }
  }

  const dom = new JSDOM('<main id="app"></main>');
  Object.defineProperty(dom.window.navigator, "userAgent", {
    value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
  });
  dom.window.SpeechRecognition = Recognition;
  dom.window.MediaRecorder = Recorder;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, {
    transcribeAudio: async () => "Execução de concretagem concluída",
  });
  view.render(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
  }));

  const voice = root.querySelector('[data-role="voice-input"]');
  const draft = root.querySelector('[data-role="draft"]');
  voice.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(Recorder.instance, "o toque deve iniciar captura de áudio no iPhone");
  assert.equal(Recognition.starts, 0, "o ditado do WebView não deve ser usado no iPhone");

  voice.dispatchEvent(new dom.window.Event("pointerup", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(draft.value, "Execução de concretagem concluída.");
  assert.doesNotMatch(root.querySelector('[data-role="voice-input-status"]').textContent, /Microfone desativado/i);
  view.destroy();
  dom.window.close();
});

test("iPadOS com user agent de desktop recebe orientação quando a captura é negada", async () => {
  class Recognition { start() { this.onstart?.(); } }
  class Recorder {
    start() { this.onstart?.(); }
    stop() { this.onstop?.(); }
  }

  const dom = new JSDOM('<main id="app"></main>');
  Object.defineProperty(dom.window.navigator, "userAgent", {
    value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Safari/605.1.15",
  });
  Object.defineProperty(dom.window.navigator, "platform", { value: "MacIntel" });
  Object.defineProperty(dom.window.navigator, "maxTouchPoints", { value: 5 });
  dom.window.SpeechRecognition = Recognition;
  dom.window.MediaRecorder = Recorder;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => { throw new Error("Permission denied"); } },
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, { transcribeAudio: async () => "" });
  view.render(signedInState({
    activeFlow: { id: "construction_diary_fill", title: "PREENCHER DIÁRIO DE OBRAS" },
  }));

  root.querySelector('[data-role="voice-input"]').dispatchEvent(
    new dom.window.Event("pointerdown", { bubbles: true, cancelable: true }),
  );
  await Promise.resolve();
  await Promise.resolve();

  assert.match(root.querySelector('[data-role="voice-input-status"]').textContent, /Ajustes.*Energético.*Microfone/i);
  view.destroy();
  dom.window.close();
});

test("inclui o relatório RHID depois de Contrato somente no menu de Recursos Humanos", () => {
  const menu = {
    id: "hr-menu",
    role: "assistant",
    type: "poll",
    question: "👥 RECURSOS HUMANOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
    options: [
      { id: "hr-attendance", reply: "action_create_supplier_attendance", label: "➕ CRIAR PRESENÇA DE FORNECEDOR" },
      { id: "hr-contract", reply: "action_contract", label: "📑 CONTRATO" },
    ],
  };
  const markup = renderChatMarkup(signedInState({ messages: [menu] }));
  const contract = markup.indexOf('data-reply-id="action_contract"');
  const report = markup.indexOf('data-reply-id="action_rhid_attendance_report"');

  assert.ok(contract >= 0);
  assert.ok(report > contract, "o novo botão deve vir logo após Contrato");
  assert.match(markup, /RELATÓRIO DE PRESENÇAS RHID/);
  assert.match(markup, /data-reply-id="action_hr_swile"[^>]*>[^]*?Swile/);
  assert.match(markup, /class="chat-choice-list swile-menu-entry">[^]*?data-reply-id="action_hr_swile"[^]*?data-reply-id="action_hr_swile_gallery"[^>]*>GALERIA SWILE<[^]*?<\/div>/);
  assert.match(markup, /data-reply-id="action_hr_swile"[^]*?data-reply-id="action_hr_gallery_holerite"[^>]*>[^]*?GALERIA HOLERITES/);
  const document = new JSDOM(markup).window.document;
  const entries = [...document.querySelectorAll('.swile-menu-entry > button')];
  assert.deepEqual(entries.map(button => button.dataset.replyId), [
    'action_hr_swile', 'action_hr_swile_gallery', 'action_hr_trancid', 'action_hr_trancid_gallery', 'action_hr_tax_guides_gallery', 'action_hr_gallery_holerite',
  ]);
  assert.equal(entries[2].textContent, 'TRANCID');
  assert.equal(entries[3].textContent, 'GALERIA TRANCID');
  assert.equal(entries[3].classList.contains('chat-choice-button--gallery'), true);

  const unrelated = renderChatMarkup(signedInState({ messages: [{
    ...menu,
    question: "📦 SUPRIMENTOS\nQUAL FLUXO?",
    options: [{ id: "launch", reply: "action_launch", label: "LANÇAMENTOS" }],
  }] }));
  assert.doesNotMatch(unrelated, /action_rhid_attendance_report/);
  assert.doesNotMatch(unrelated, /action_hr_swile/);
  assert.doesNotMatch(unrelated, /action_hr_trancid/);
  assert.doesNotMatch(unrelated, /action_hr_gallery_holerite/);
});

test("menu RH mostra galerias IDFOLHA e FOLHA PGTO sem depender de opções do backend", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "hr-menu",
      role: "assistant",
      type: "poll",
      question: "👥 RECURSOS HUMANOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "action_create_supplier_attendance", reply: "action_create_supplier_attendance", label: "➕ CRIAR PRESENÇA DE FORNECEDOR" },
        { id: "action_validate_attendance", reply: "action_validate_attendance", label: "👷 VALIDAR PRESENÇAS APONTADAS" },
        { id: "action_contract", reply: "action_contract", label: "📑 CONTRATO" },
      ],
    }],
  }));
  const article = markup.match(/<article class="chat-message chat-message--assistant[^]*?<\/article>/)?.[0] || "";

  assert.match(article, /chat-choice-columns--hr-galleries/);
  assert.match(article, /data-reply-id="action_hr_gallery_idfolha"[^>]*>[^]*?GALERIA IDFOLHA/);
  assert.match(article, /data-reply-id="action_hr_gallery_folhapgto"[^>]*>[^]*?GALERIA FOLHA PGTO/);
  assert.match(article, /data-reply-id="action_hr_gallery_presencas"[^>]*>[^]*?GALERIA DESCRITIVO PRESENÇA/);
  const dom = new JSDOM(article);
  const rows = [...dom.window.document.querySelectorAll('.chat-hr-menu-row')];
  assert.ok(rows[2]?.querySelector('[data-reply-id="action_hr_gallery_presencas"]'));
  dom.window.close();
  assert.ok(article.indexOf("GALERIA IDFOLHA") < article.indexOf("GALERIA FOLHA PGTO"));
});

test("atalho RHID substitui Ver resumo somente no menu de Recursos Humanos e usa a data de hoje", () => {
  const menu = {
    id: "hr-menu", role: "assistant", type: "poll",
    question: "👥 RECURSOS HUMANOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
    options: [
      { id: "hr", reply: "action_create_supplier_attendance", label: "CRIAR PRESENÇA" },
      { id: "contract", reply: "action_contract", label: "CONTRATO" },
    ],
  };
  const state = signedInState({ activeFlow: { title: "👥 RECURSOS HUMANOS" }, messages: [menu] });
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const dates = [];
  let refreshes = 0;
  view.on("rhid-attendance-report-today", event => dates.push(event.value));
  view.on("rhid-refresh", () => { refreshes += 1; });
  view.render(state);

  const shortcut = root.querySelector('.chat-flow-status [data-action="rhid-attendance-report-today"]');
  const refresh = root.querySelector('.chat-flow-status [data-action="rhid-refresh"]');
  assert.ok(refresh, "a atualização deve estar no cabeçalho RH");
  assert.ok(refresh.compareDocumentPosition(shortcut) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, "ícone antes de RHID");
  assert.match(refresh.getAttribute("aria-label"), /atualizar.*rhid.*sharepoint/i);
  refresh.click();
  assert.equal(refreshes, 1);
  assert.ok(shortcut, "o atalho deve ocupar o lugar de Ver resumo no cabeçalho");
  assert.match(shortcut.textContent, /📊\s*RHID/);
  assert.equal(root.querySelector('.chat-flow-status [data-action="show-summary"]'), null);
  shortcut.click();
  assert.match(dates[0], /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(root.querySelector('[data-rhid-attendance-report-dialog]'), null, "o atalho não abre seleção de data");

  view.render(signedInState({ activeFlow: { title: "CONTRATO" }, messages: [{ ...menu, question: "📑 CONTRATO" }] }));
  assert.equal(root.querySelector('.chat-flow-status [data-action="rhid-attendance-report-today"]'), null);
  assert.ok(root.querySelector('.chat-flow-status [data-action="show-summary"]'));
  view.destroy();
  dom.window.close();
});

test("atalho RHID não permanece no cabeçalho após relatório vazio", () => {
  const menu = {
    id: "hr-menu", role: "assistant", type: "poll",
    question: "👥 RECURSOS HUMANOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
    options: [{ id: "hr", reply: "action_create_supplier_attendance", label: "CRIAR PRESENÇA" }],
  };
  const emptyReport = {
    id: "rhid-empty", role: "assistant", type: "text",
    text: "📊 RELATÓRIO DE PRESENÇAS RHID — 27/09/2026\nNenhuma presença foi encontrada para esta data.",
  };
  const markup = renderChatMarkup(signedInState({
    activeFlow: { title: "👥 RECURSOS HUMANOS" }, messages: [menu, emptyReport],
  }));
  assert.doesNotMatch(markup, /data-action="rhid-attendance-report-today"/);
  assert.match(markup, /Nenhuma presença foi encontrada/);
});

test("tela do calendário RHID cancela sem enviar e gera com a data escolhida", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const requests = [];
  view.on("rhid-attendance-report-generate", event => requests.push(event.value));
  view.render(signedInState({ messages: [{
    id: "hr-menu",
    role: "assistant",
    type: "poll",
    question: "👥 RECURSOS HUMANOS",
    options: [{ id: "hr", reply: "action_create_supplier_attendance", label: "PRESENÇA" }, { id: "contract", reply: "contract", label: "CONTRATO" }],
  }] }));

  root.querySelector('[data-action="open-rhid-attendance-report"]').click();
  assert.equal(root.querySelector('.chat-confirmation-backdrop'), null, "o calendário RHID usa a própria tela, sem camada escura");
  const reportDialog = root.querySelector('[data-rhid-attendance-report-dialog]');
  assert.equal(reportDialog.querySelectorAll('[data-action="cancel-rhid-attendance-report"]').length, 1, "o calendário possui uma única ação de fechar");
  assert.equal(reportDialog.querySelector('[data-action="cancel-rhid-attendance-report"]').textContent, '❌');
  assert.ok(reportDialog.querySelector('[data-action="open-rhid-monthly-report"]'), "a geração mensal continua separada do relatório diário");
  assert.equal(root.querySelector('.chat-transcript .chat-choice-button'), null, "o menu fica oculto enquanto o calendário RHID está aberto");
  assert.equal(root.querySelector('[data-rhid-attendance-report-dialog] input[type="date"]'), null, "o calendário RHID não deve abrir seletor nativo");
  assert.ok(root.querySelector('[data-role="rhid-calendar-day"][aria-pressed="true"]'), "a data de hoje deve vir selecionada");
  root.querySelector('[data-action="cancel-rhid-attendance-report"]').click();
  assert.equal(root.querySelector('[data-rhid-attendance-report-dialog]'), null);
  assert.deepEqual(requests, [], "cancelar deve apenas fechar a janela");

  root.querySelector('[data-action="open-rhid-attendance-report"]').click();
  const selectedDay = root.querySelector('[data-role="rhid-calendar-day"][aria-pressed="true"]');
  const selectedMonth = selectedDay.dataset.value.slice(0, 7);
  root.querySelector(`[data-role="rhid-calendar-day"][data-value="${selectedMonth}-15"]`).click();
  assert.equal(root.querySelector('[data-action="generate-rhid-attendance-report"]')?.dataset.value, `${selectedMonth}-15`, "a confirmação usa a data do calendário visível");
  root.querySelector('[data-action="generate-rhid-attendance-report"]').click();
  assert.deepEqual(requests, [`${selectedMonth}-15`]);
  assert.equal(root.querySelector('[data-rhid-attendance-report-dialog]'), null, "o calendário sai da tela durante a consulta");
  assert.equal(root.querySelector('.chat-confirmation-backdrop'), null, "nenhuma camada escura permanece sem conteúdo");
  assert.match(root.querySelector('.chat-transcript')?.textContent || "", /Consultando relatório RHID/);
  assert.equal(root.querySelector('.chat-transcript .chat-choice-button'), null, "o menu não substitui a tela de carregamento");
  assert.match(root.querySelector('.chat-progress')?.textContent || "", /Consultando relatório RHID/);
  view.destroy();
  dom.window.close();
});

test("calendário antigo de perguntas não cobre a seleção de data RHID", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({ messages: [{ id: "date", role: "assistant", type: "poll",
    question: "Qual é a data de pagamento?", options: [{ id: "today", label: "HOJE" }] }] }));
  root.querySelector('[data-action="open-date-picker"]').click();
  assert.ok(root.querySelector('[data-date-picker-dialog]'));

  view.render(signedInState({ messages: [{ id: "hr-menu", role: "assistant", type: "poll",
    question: "👥 RECURSOS HUMANOS", options: [
      { id: "attendance", reply: "action_validate_attendance", label: "VALIDAR PRESENÇAS" },
      { id: "rhid", reply: "action_rhid_attendance_report", label: "RELATÓRIO DE PRESENÇAS RHID" },
    ] }] }));
  root.querySelector('[data-action="open-rhid-attendance-report"]').click();

  assert.equal(root.querySelector('[data-date-picker-dialog]'), null);
  assert.ok(root.querySelector('[data-rhid-attendance-report-dialog]'));
  assert.equal(root.querySelector('.chat-confirmation-backdrop'), null);
  view.destroy();
  dom.window.close();
});

test("toque de iPhone em Gerar relatório envia uma vez a data do calendário RHID visível", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const requested = [];
  view.on("rhid-attendance-report-generate", command => requested.push(command.value));
  view.render(signedInState({ messages: [{ id: "hr-menu", role: "assistant", type: "poll",
    question: "👥 RECURSOS HUMANOS", options: [
      { id: "attendance", reply: "action_validate_attendance", label: "VALIDAR PRESENÇAS" },
      { id: "rhid", reply: "action_rhid_attendance_report", label: "RELATÓRIO DE PRESENÇAS RHID" },
    ] }] }));
  root.querySelector('[data-action="open-rhid-attendance-report"]').click();
  const month = root.querySelector('[data-role="rhid-calendar-day"]').dataset.value.slice(0, 7);
  root.querySelector(`[data-role="rhid-calendar-day"][data-value="${month}-18"]`).click();
  const confirm = root.querySelector('[data-action="generate-rhid-attendance-report"]');
  confirm.getBoundingClientRect = () => ({ left: 20, right: 220, top: 500, bottom: 560, width: 200, height: 60 });
  dom.window.document.elementFromPoint = () => confirm;
  const pointer = type => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({ clientX: 100, clientY: 530, pointerId: 21, pointerType: "touch", isPrimary: true }))
      Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };
  confirm.dispatchEvent(pointer("pointerdown"));
  confirm.dispatchEvent(pointer("pointerup"));
  confirm.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));

  assert.deepEqual(requested, [`${month}-18`]);
  assert.ok(root.querySelector('.chat-rhid-report-loading'));
  assert.equal(root.querySelector('.chat-confirmation-backdrop'), null);
  view.destroy();
  dom.window.close();
});

test("relatório RHID oferece retorno e acesso ao menu principal", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", event => replies.push(event.replyId));
  view.render(signedInState({ messages: [{
    id: "rhid-report",
    role: "assistant",
    type: "poll",
    question: "📊 RELATÓRIO DE PRESENÇAS RHID — 27/09/2026",
    options: [],
    detail_table: { kind: "presence", title: "📋 PRESENÇAS • 27/09/2026", rows: [] },
  }] }));

  const back = root.querySelector('[aria-label="Retornar à pergunta anterior"]');
  const home = root.querySelector('[aria-label="Retornar ao menu inicial"]');
  assert.ok(back, "a página do relatório deve oferecer retorno");
  assert.ok(home, "a página do relatório deve oferecer acesso ao menu principal");
  back.click();
  home.click();

  assert.deepEqual(replies, ["navigation_back", "navigation_main_menu"]);
  view.destroy();
  dom.window.close();
});

test("relatório RHID mostra o horário real de coleta junto da tabela", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-updated", role: "assistant", type: "poll",
    question: "📊 RELATÓRIO DE PRESENÇAS RHID — 25/09/2026", options: [],
    detail_table: {
      kind: "rhid_attendance", title: "PRESENÇAS • 25/09/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"],
      rows: [["ANA", "07:00", "12:00", "05:00"]],
      updateLabel: "ÚLTIMA COLETA DO RHID ÀS 17:12",
    },
  }] }));
  assert.match(markup, /ÚLTIMA COLETA DO RHID ÀS 17:12/);
});

test("relatório RHID oferece compartilhar PDF da própria mensagem", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-share-25",
    role: "assistant",
    type: "poll",
    question: "📊 RELATÓRIO DE PRESENÇAS RHID — 25/09/2026",
    options: [],
    detail_table: {
      kind: "rhid_attendance",
      reportDate: "2026-09-25",
      title: "📋 PRESENÇAS • 25/09/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"],
      rows: [["ANA", "07:00", "12:00", "05:00"]],
    },
  }] }));
  const dom = new JSDOM(markup);
  const button = dom.window.document.querySelector('[data-action="share-rhid-attendance-report"]');

  assert.ok(button, "a tabela deve expor a ação de compartilhar o PDF");
  assert.equal(button.dataset.messageId, "rhid-share-25", "a ação deve identificar exatamente o relatório clicado");
  assert.match(button.getAttribute("aria-label"), /PDF/i);
  dom.window.close();
});

test("fim do dia oferece preencher célula vazia e distingue inclusões e correções pelas cores", () => {
  const table = buildRhidAttendanceTable([
    { Id: 81, ID_PESSOA_RHID: "23", NOME_COLABORADOR: "EDGAR", BATIDAS_RHID: "07:01; 11:59; 13:00; 17:03",
      ADMIN_AJUSTES: { exit2: { time: "17:00", reason: "Relógio conferido", actorName: "Bernardo", adjustedAt: "2026-10-01T03:00:00Z" } } },
    { Id: 82, ID_PESSOA_RHID: "24", NOME_COLABORADOR: "CLEITON", BATIDAS_RHID: "06:57; 11:57",
      ADMIN_AJUSTES: {
        exit1: { time: "12:00", reason: "Ajuste manual", actorName: "Bernardo", adjustedAt: "2026-10-01T03:00:00Z" },
        entry2: { time: "13:01", reason: "Esquecimento", actorName: "Bernardo", adjustedAt: "2026-10-01T03:00:00Z" },
      } },
  ]);
  const markup = renderChatMarkup(signedInState({ messages: [{ id: "rhid-edit", role: "assistant", type: "poll",
    question: "RELATÓRIO RHID", options: [], detail_table: { ...table, reportDate: "2026-09-25" } }] }));
  const dom = new JSDOM(markup);
  const buttons = [...dom.window.document.querySelectorAll('[data-action="rhid-attendance-adjust-open"]')];
  assert.ok(buttons.some(button => button.dataset.personKey === "rhid:24" && button.dataset.slot === "exit2"), "a saída não batida deve ser selecionável");
  assert.match(buttons.find(button => button.dataset.personKey === "rhid:23" && button.dataset.slot === "exit2")?.className || "", /--corrected/);
  assert.match(buttons.find(button => button.dataset.personKey === "rhid:24" && button.dataset.slot === "exit1")?.className || "", /--corrected/);
  assert.match(buttons.find(button => button.dataset.personKey === "rhid:24" && button.dataset.slot === "entry2")?.className || "", /--added/);
  assert.ok(dom.window.document.querySelector(".chat-rhid-attendance-card--discrepant"));
  dom.window.close();
});

test("dia RHID completo sem incongruência não oferece edição", () => {
  const table = buildRhidAttendanceTable([{ Id: 81, ID_PESSOA_RHID: "23", NOME_COLABORADOR: "EDGAR",
    BATIDAS_RHID: "07:01; 11:59; 13:00; 17:03" }]);
  const markup = renderChatMarkup(signedInState({ messages: [{ id: "rhid-sound", role: "assistant", type: "poll",
    question: "RELATÓRIO RHID", options: [], detail_table: { ...table, reportDate: "2026-09-25" } }] }));
  assert.doesNotMatch(markup, /data-action="rhid-attendance-adjust-open"/);
});

test("tocar em horário corrigido mostra RHID e ajuste e exige motivo para salvar novamente", async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const submitted = [];
  view.on("rhid-attendance-adjust-save", event => submitted.push(event));
  const table = buildRhidAttendanceTable([{ Id: 81, ID_PESSOA_RHID: "23", NOME_COLABORADOR: "EDGAR",
    BATIDAS_RHID: "07:01; 11:59; 13:00; 17:03", ADMIN_AJUSTES: {
      exit2: { time: "17:00", reason: "Relógio conferido", actorName: "Bernardo", adjustedAt: "2026-10-01T03:00:00Z" },
    } }]);
  view.render(signedInState({ messages: [{ id: "rhid-edit", role: "assistant", type: "poll", question: "RELATÓRIO RHID",
    options: [], detail_table: { ...table, reportDate: "2026-09-25" } }] }));
  root.querySelector('[data-action="rhid-attendance-adjust-open"][data-slot="exit2"]').click();
  const dialog = root.querySelector("[data-rhid-adjustment-dialog]");
  assert.ok(dialog);
  assert.match(dialog.textContent, /RHID.*17:03/s);
  assert.match(dialog.textContent, /Ajustado.*17:00/s);
  assert.match(dialog.textContent, /Relógio conferido/);
  assert.equal(root.querySelector('[data-role="rhid-adjustment-reason"]').value, "Relógio conferido");
  root.querySelector('[data-role="rhid-adjustment-reason"]').value = "";
  root.querySelector('[data-action="rhid-attendance-adjust-save"]').click(); await confirmPendingEdit(root);
  assert.equal(submitted.length, 0);
  assert.match(root.querySelector('[data-rhid-adjustment-dialog] [role="alert"]')?.textContent || "", /justificativa/i);
  root.querySelector('[data-role="rhid-adjustment-reason"]').value = "Correção revisada";
  root.querySelector('[data-action="rhid-attendance-adjust-save"]').click(); await confirmPendingEdit(root);
  assert.deepEqual(submitted, [{ type: "rhid-attendance-adjust-save", messageId: "rhid-edit", personKey: "rhid:23", slot: "exit2",
    time: "17:00", reason: "Correção revisada" }]);
  view.destroy();
  dom.window.close();
});

test("correção RHID preserva horário e motivo durante envio e após falha para nova tentativa", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const submitted = [];
  view.on("rhid-attendance-adjust-save", event => submitted.push(event));
  const table = buildRhidAttendanceTable([{ Id: 1, NOME_COLABORADOR: "ANA", BATIDAS_RHID: "08:35;12:03;13:00;17:00" }]);
  view.render(signedInState({ messages: [{ id: "rhid-retry", role: "assistant", type: "poll", question: "RELATÓRIO RHID",
    options: [], detail_table: { ...table, reportDate: "2026-09-25" } }] }));
  root.querySelector('[data-action="rhid-attendance-adjust-open"][data-slot="entry1"]').click();
  root.querySelector('[data-role="rhid-adjustment-time"]').value = "07:00";
  root.querySelector('[data-role="rhid-adjustment-reason"]').value = "Horário conferido";
  root.querySelector('[data-action="rhid-attendance-adjust-save"]').click();
  assert.equal(root.querySelector('[data-role="rhid-adjustment-time"]').value, "07:00");
  assert.equal(root.querySelector('[data-role="rhid-adjustment-reason"]').value, "Horário conferido");
  view.setRhidAttendanceAdjustmentStatus({ busy: false, error: "Falha temporária" });
  assert.equal(root.querySelector('[data-role="rhid-adjustment-time"]').value, "07:00");
  assert.equal(root.querySelector('[data-role="rhid-adjustment-reason"]').value, "Horário conferido");
  root.querySelector('[data-action="rhid-attendance-adjust-save"]').click();
  assert.equal(submitted.length, 2);
  assert.ok(submitted.every(event => event.time === "07:00" && event.reason === "Horário conferido"));
});

test("relatório RHID exibe a ressincronização no próprio cabeçalho", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-inline-refresh",
    role: "assistant",
    type: "poll",
    question: "RELATÓRIO RHID",
    options: [],
    detail_table: {
      kind: "rhid_attendance",
      reportDate: "2026-09-25",
      headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"],
      rows: [["ANA", "07:00", "12:00", "05:00"]],
    },
  }] }), { rhidRefresh: { busy: false, message: "", error: false } });
  const dom = new JSDOM(markup);
  const refresh = dom.window.document.querySelector('.chat-rhid-attendance-report [data-action="rhid-refresh"]');

  assert.ok(refresh, "o relatório deve exibir o botão de ressincronização");
  assert.match(refresh.getAttribute("aria-label"), /atualizar.*rhid.*sharepoint/i);
  assert.match(refresh.className, /chat-rhid-attendance-table__refresh/);
  dom.window.close();
});

test("relatório RHID posiciona ressincronização e PDF no topo, alinhados ao relatório diário", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-top-actions",
    role: "assistant",
    type: "poll",
    question: "RELATÓRIO RHID",
    options: [],
    detail_table: {
      kind: "rhid_attendance",
      reportDate: "2026-09-25",
      headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"],
      rows: [["ANA", "07:00", "12:00", "05:00"]],
    },
  }] }));
  const dom = new JSDOM(markup);
  const report = dom.window.document.querySelector(".chat-rhid-attendance-report");
  const header = report.querySelector(".chat-rhid-attendance-report__header");
  const actions = header.querySelector(".chat-rhid-attendance-report__header-actions");

  assert.ok(actions, "as ações devem ficar no cabeçalho do relatório");
  assert.ok(actions.querySelector('[data-action="rhid-refresh"]'));
  assert.ok(actions.querySelector('[data-action="share-rhid-attendance-report"]'));
  assert.equal(report.querySelector(".chat-rhid-attendance-report__toolbar-actions"), null);
  assert.ok(header.textContent.indexOf("RELATÓRIO DIÁRIO") < header.textContent.indexOf("Compartilhar PDF"));
  dom.window.close();
});

test("não oferece compartilhar RHID quando a data é impossível", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-invalid-date",
    role: "assistant",
    type: "poll",
    question: "📊 RELATÓRIO DE PRESENÇAS RHID — 31/02/2026",
    options: [],
    detail_table: {
      kind: "rhid_attendance",
      reportDate: "2026-02-31",
      title: "📋 PRESENÇAS • 31/02/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"],
      rows: [["ANA", "07:00", "12:00", "05:00"]],
    },
  }] }));
  assert.doesNotMatch(markup, /data-action="share-rhid-attendance-report"/);
});

test("relatório RHID exibe cartões diários com colunas de batidas e total", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-table", role: "assistant", type: "poll", question: "📊 RELATÓRIO DE PRESENÇAS RHID — 25/09/2026", options: [],
    detail_table: {
      kind: "rhid_attendance", title: "📋 PRESENÇAS • 25/09/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Entrada 2", "Saída 2", "Total de horas/dia"],
      rows: [["CLEITON CESAR NONATO", "06:58", "12:01", "12:59", "15:50", "07:54"]],
    },
  }] }));
  const dom = new JSDOM(markup);
  const report = dom.window.document.querySelector(".chat-rhid-attendance-report");
  assert.ok(report, "o relatório deve usar o layout diário");
  assert.equal(report.querySelectorAll(".chat-rhid-attendance-card").length, 1);
  assert.deepEqual([...report.querySelectorAll(".chat-rhid-attendance-card__entry, .chat-rhid-attendance-card__exit")].map(cell => cell.textContent),
    ["06:58", "12:01", "12:59", "15:50"]);
  assert.match(report.querySelector(".chat-rhid-attendance-card__total")?.textContent || "", /07:54/);
  assert.equal(report.querySelector("table"), null);
  dom.window.close();
});

test("lacuna RHID abre com horário sugerido para confirmação, inclusive sexta-feira", () => {
  for (const [reportDate, expected] of [["2026-09-28", "17:00"], ["2026-09-25", "16:00"]]) {
    const dom = new JSDOM('<main id="app"></main>');
    const root = dom.window.document.querySelector("#app");
    const view = createChatView(root);
    const submitted = [];
    view.on("rhid-attendance-adjust-save", event => submitted.push(event));
    const table = buildRhidAttendanceTable([{ Id: 90, ID_PESSOA_RHID: "90", NOME_COLABORADOR: "ANA",
      BATIDAS_RHID: "07:00; 12:00; 13:00" }]);
    view.render(signedInState({ messages: [{ id: "rhid-blank", role: "assistant", type: "poll", question: "RELATÓRIO RHID",
      options: [], detail_table: { ...table, reportDate } }] }));
    root.querySelector('[data-action="rhid-attendance-adjust-open"][data-slot="exit2"]').click();
    assert.equal(root.querySelector('[data-role="rhid-adjustment-time"]').value, expected);
    assert.equal(root.querySelector('[data-role="rhid-adjustment-reason"]').value, "NÃO APONTADO");
    assert.match(root.querySelector('[data-rhid-adjustment-dialog]').textContent, /Ajustado:\s*não informado/);
    root.querySelector('[data-action="rhid-attendance-adjust-save"]').click();
    assert.deepEqual(submitted, [{ type: "rhid-attendance-adjust-save", messageId: "rhid-blank",
      personKey: "rhid:90", slot: "exit2", time: expected, reason: "NÃO APONTADO" }]);
    view.destroy();
    dom.window.close();
  }
});

test("justificativa sugerida para lacuna RHID pode ser editada antes de salvar", async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const submitted = [];
  view.on("rhid-attendance-adjust-save", event => submitted.push(event));
  const table = buildRhidAttendanceTable([{ Id: 90, ID_PESSOA_RHID: "90", NOME_COLABORADOR: "ANA",
    BATIDAS_RHID: "07:00; 12:00; 13:00", ADMIN_AJUSTES: {
      exit2: { time: "17:00", reason: "Registro anterior", actorName: "Bernardo", adjustedAt: "2026-10-01T03:00:00Z" },
    } }]);
  view.render(signedInState({ messages: [{ id: "rhid-blank-adjusted", role: "assistant", type: "poll",
    question: "RELATÓRIO RHID", options: [], detail_table: { ...table, reportDate: "2026-09-28" } }] }));
  root.querySelector('[data-action="rhid-attendance-adjust-open"][data-slot="exit2"]').click();
  const reason = root.querySelector('[data-role="rhid-adjustment-reason"]');
  assert.equal(reason.value, "Registro anterior", "editing preserves the persisted baseline");
  reason.value = "Ajuste conferido com o colaborador";
  root.querySelector('[data-action="rhid-attendance-adjust-save"]').click(); await confirmPendingEdit(root);
  assert.deepEqual(submitted, [{ type: "rhid-attendance-adjust-save", messageId: "rhid-blank-adjusted",
    personKey: "rhid:90", slot: "exit2", time: "17:00", reason: "Ajuste conferido com o colaborador" }]);
  view.destroy();
  dom.window.close();
});

test("gerar relatório RHID libera o modal durante a consulta e restaura o foco após erro", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({ messages: [{
    id: "hr-menu", role: "assistant", type: "poll",
    question: "👥 RECURSOS HUMANOS",
    options: [{ id: "hr", reply: "action_rhid_attendance_report", label: "RELATÓRIO DE PRESENÇAS RHID" }],
  }] }));

  root.querySelector('[data-action="open-rhid-attendance-report"]').click();
  assert.ok(dom.window.document.activeElement.matches('[data-role="rhid-calendar-day"]'));
  root.querySelector('[data-action="generate-rhid-attendance-report"]').click();

  assert.equal(
    dom.window.document.activeElement.matches('[data-role="rhid-calendar-day"]'),
    false,
    "a atualização não deve focar novamente um dia pequeno e deslocar a janela no celular",
  );
  assert.equal(root.querySelector('[data-rhid-attendance-report-dialog]'), null, "a janela sai durante a consulta");
  assert.match(root.querySelector('.chat-progress')?.textContent || "", /Consultando relatório RHID/);

  view.setRhidAttendanceReportStatus({ busy: false, error: "Não foi possível consultar o relatório." });
  assert.ok(dom.window.document.activeElement.closest('[data-rhid-attendance-report-dialog]'), "o foco permanece na janela após erro");
  assert.equal(dom.window.document.activeElement.matches('[data-role="rhid-calendar-day"]'), false);
  const selectedMonth = root.querySelector('[data-role="rhid-calendar-day"][aria-pressed="true"]').dataset.value.slice(0, 7);
  view.setRhidAttendanceMonthStatus({ month: selectedMonth, presentDates: [`${selectedMonth}-01`] });
  assert.match(root.querySelector('[data-rhid-attendance-report-dialog] [role="alert"]').textContent, /Não foi possível consultar/);
  assert.ok(dom.window.document.activeElement.closest('[data-rhid-attendance-report-dialog]'), "a resposta mensal tardia não tira o foco da janela");
  assert.equal(dom.window.document.activeElement.matches('[data-role="rhid-calendar-day"]'), false);
  view.destroy();
  dom.window.close();
});

test("consulta RHID em andamento não deixa uma camada escura sem conteúdo no iPhone", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({ messages: [{ id: "hr-menu", role: "assistant", type: "poll",
    question: "👥 RECURSOS HUMANOS", options: [
      { id: "rhid", reply: "action_rhid_attendance_report", label: "RELATÓRIO DE PRESENÇAS RHID" },
    ] }], pendingProvisions: { due: true, rows: [
    { id: "306", supplier: "LOCAMÁQUINAS", dueDate: "2026-10-02", total: 140 },
  ] } }));

  root.querySelector('[data-action="open-rhid-attendance-report"]').click();
  root.querySelector('[data-action="generate-rhid-attendance-report"]').click();

  assert.equal(root.querySelector('[data-rhid-attendance-report-dialog]'), null,
    "a camada escura do calendário sai enquanto a consulta aguarda a VM");
  assert.equal(root.querySelector('[data-pending-provisions-dialog]'), null);
  assert.match(root.querySelector('.chat-progress')?.textContent || "", /Consultando relatório RHID/i);

  view.setRhidAttendanceReportStatus({ busy: false, error: "A consulta demorou demais. Tente novamente." });
  assert.match(root.querySelector('[data-rhid-attendance-report-dialog] [role="alert"]')?.textContent || "", /demorou demais/);
  view.destroy();
  dom.window.close();
});

test("consulta RHID impede envio de outra resposta enquanto o resultado carrega", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let sent = 0;
  view.on("send-text", () => { sent += 1; });
  view.render(signedInState({ draft: "outra resposta", messages: [{ id: "hr-menu", role: "assistant", type: "poll",
    question: "👥 RECURSOS HUMANOS", options: [
      { id: "rhid", reply: "action_rhid_attendance_report", label: "RELATÓRIO DE PRESENÇAS RHID" },
    ] }] }));

  root.querySelector('[data-action="open-rhid-attendance-report"]').click();
  root.querySelector('[data-action="generate-rhid-attendance-report"]').click();

  assert.equal(root.querySelector('[data-action="send-text"]').disabled, true);
  assert.equal(root.querySelector('[data-action="pick-files"]').disabled, true);
  root.querySelector('[data-chat-form]').dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
  assert.equal(sent, 0, "o envio pelo teclado também espera o relatório");
  view.destroy();
  dom.window.close();
});

test("gerar relatório RHID não revela aviso de provisões nem deixa o menu anterior no lugar do relatório", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const menu = { id: "hr-menu", role: "assistant", type: "poll", question: "👥 RECURSOS HUMANOS",
    options: [{ id: "rhid", reply: "action_rhid_attendance_report", label: "RELATÓRIO DE PRESENÇAS RHID" }] };
  const pendingProvisions = { due: true, today: "2026-10-01", rows: [{
    id: "306", supplier: "LOCAMÁQUINAS", dueDate: "2026-10-02", total: 140,
  }] };
  const state = signedInState({ messages: [menu], pendingProvisions });
  view.render(state);
  assert.ok(root.querySelector("[data-pending-provisions-dialog]"), "o lembrete permanece disponível na tela anterior");

  root.querySelector('[data-action="open-rhid-attendance-report"]').click();
  assert.ok(root.querySelector("[data-rhid-attendance-report-dialog]"));
  assert.equal(root.querySelector("[data-pending-provisions-dialog]"), null,
    "o lembrete não pode disputar a tela com o calendário RHID");

  const table = buildRhidAttendanceTable([{ ID_PESSOA_RHID: "9", NOME_COLABORADOR: "ANA",
    BATIDAS_RHID: "07:00; 12:00; 13:00; 17:00" }]);
  const report = { id: "rhid-report", role: "assistant", type: "poll", question: "📊 RELATÓRIO DE PRESENÇAS RHID — 01/10/2026",
    options: [], detail_table: { ...table, reportDate: "2026-10-01" } };
  view.render({ ...state, messages: [menu, report] });
  view.closeRhidAttendanceReport();

  assert.ok(root.querySelector(".chat-transcript .chat-rhid-attendance-report"), "o relatório fica visível ao concluir a consulta");
  assert.equal(root.querySelector("[data-pending-provisions-dialog]"), null,
    "o lembrete não deve cobrir o relatório gerado");
  assert.equal(root.querySelector('.chat-transcript [data-reply-id="action_rhid_attendance_report"]'), null,
    "o menu anterior não deve ocupar a área do relatório");

  view.render(state);
  assert.ok(root.querySelector("[data-pending-provisions-dialog]"),
    "o lembrete volta a ficar disponível ao sair do relatório sem perder o pagamento");
  view.destroy();
  dom.window.close();
});

test("relatório RHID estruturado continua visível com título alternativo e mensagem posterior", () => {
  const menu = { id: "hr-menu", role: "assistant", type: "poll", question: "👥 RECURSOS HUMANOS", options: [] };
  const report = { id: "rhid-short-title", role: "assistant", type: "poll", question: "RELATÓRIO RHID", options: [],
    detail_table: { ...buildRhidAttendanceTable([{ ID_PESSOA_RHID: "9", NOME_COLABORADOR: "ANA",
      BATIDAS_RHID: "07:00; 12:00; 13:00; 17:00" }]), reportDate: "2026-10-01" } };
  const reply = { id: "reply-after-report", role: "user", type: "text", text: "Conferido" };
  const dom = new JSDOM(renderChatMarkup(signedInState({
    messages: [menu, report, reply],
    pendingProvisions: { due: true, rows: [{ id: "306", dueDate: "2026-10-02" }] },
  })));
  const transcript = dom.window.document.querySelector(".chat-transcript");
  assert.ok(transcript.querySelector(".chat-rhid-attendance-report"));
  assert.match(transcript.textContent, /Conferido/, "a resposta posterior ao relatório continua visível");
  assert.doesNotMatch(transcript.textContent, /RECURSOS HUMANOS/, "o menu anterior não toma o lugar do relatório");
  assert.equal(dom.window.document.querySelector("[data-pending-provisions-dialog]"), null);
  dom.window.close();
});

test("menção textual ao relatório RHID não transforma outra tela em relatório", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({
    messages: [{ id: "note", role: "assistant", type: "text", text: "Você pode abrir o relatório de presenças RHID pelo menu." }],
    pendingProvisions: { due: true, rows: [{ id: "306", dueDate: "2026-10-02" }] },
  })));
  assert.ok(dom.window.document.querySelector("[data-pending-provisions-dialog]"));
  assert.equal(dom.window.document.querySelector(".chat-rhid-attendance-report"), null);
  dom.window.close();
});

test("batidas RHID duplicadas não recebem justificativa de ponto não apontado", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const table = buildRhidAttendanceTable([{ Id: 91, ID_PESSOA_RHID: "91", NOME_COLABORADOR: "BIA",
    BATIDAS_RHID: "07:00; 12:00; 13:00; 16:00; 16:10" }]);
  view.render(signedInState({ messages: [{ id: "rhid-duplicates", role: "assistant", type: "poll",
    question: "RELATÓRIO RHID", options: [], detail_table: { ...table, reportDate: "2026-09-28" } }] }));
  root.querySelector('[data-action="rhid-attendance-adjust-open"][data-slot="exit2"]').click();
  assert.equal(root.querySelector('[data-role="rhid-adjustment-reason"]').value, "");
  view.destroy();
  dom.window.close();
});

test("somente colaborador com presença pendente recebe botão de validação ao lado do nome", () => {
  const detail = buildRhidAttendanceTable([
    { ID_PESSOA_RHID: "9", NOME_COLABORADOR: "ANA", BATIDAS_RHID: "07:00", pendingPresenceIds: ["21"] },
    { ID_PESSOA_RHID: "10", NOME_COLABORADOR: "BIA", BATIDAS_RHID: "", pendingPresenceIds: [] },
  ]);
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "report-pending", role: "assistant", type: "poll", question: "RELATÓRIO RHID", options: [],
    detail_table: { ...detail, reportDate: "2026-09-25" },
  }] }));
  const dom = new JSDOM(markup);
  const buttons = [...dom.window.document.querySelectorAll('[data-action="rhid-presence-validate-open"]')];
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].closest(".chat-rhid-attendance-card__person")?.querySelector("h3")?.textContent, "ANA");
  assert.equal(buttons[0].textContent.trim(), "VALIDAR PRESENÇA");
  assert.equal(commandFromTarget(buttons[0]).personKey, "rhid:9");
  dom.window.close();
});

test("relatório RHID segue o layout diário com indicadores e cartões individuais", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-daily-layout", role: "assistant", type: "poll", question: "RELATÓRIO RHID", options: [],
    detail_table: {
      kind: "rhid_attendance", reportDate: "2026-09-28", updateLabel: "ÚLTIMA COLETA DO RHID ÀS 13:58",
      headers: ["Nome", "Entrada 1", "Saída 1", "Entrada 2", "Saída 2", "Total de horas/dia"],
      rows: [
        ["CLEITON CESAR NONATO", "07:00", "11:59", "13:02", "—", "04:59 (parcial)"],
        ["EDGAR NELSON DA SILVA", "06:57", "12:54", "—", "—", "05:57"],
        ["BRUNO SEM BATIDA", "—", "—", "—", "—", "— (parcial)"],
      ],
    },
  }] }));
  const dom = new JSDOM(markup);
  const report = dom.window.document.querySelector(".chat-rhid-attendance-report");

  assert.ok(report, "o relatório deve usar o cartão de relatório diário");
  assert.equal(report.querySelector(".chat-rhid-attendance-report__kicker")?.textContent, "RELATÓRIO DIÁRIO");
  assert.equal(report.querySelector("h2")?.textContent, "Presenças RHID");
  assert.match(report.querySelector(".chat-rhid-attendance-report__updated")?.textContent || "", /13:58/);
  assert.deepEqual(
    [...report.querySelectorAll(".chat-rhid-attendance-report__summary-value")].map(node => node.textContent),
    ["03", "02", "01"],
  );
  assert.equal(report.querySelectorAll(".chat-rhid-attendance-card").length, 3);
  assert.equal(report.querySelectorAll(".chat-rhid-attendance-card__entry").length, 3);
  assert.equal(report.querySelectorAll(".chat-rhid-attendance-card__exit").length, 2);
  assert.match(report.querySelector(".chat-rhid-attendance-card__total")?.textContent || "", /04:59/);
  const firstCard = report.querySelector(".chat-rhid-attendance-card");
  const person = firstCard?.querySelector(".chat-rhid-attendance-card__person");
  const details = firstCard?.querySelector(".chat-rhid-attendance-card__details");
  assert.equal(person?.nextElementSibling, details, "o nome deve ocupar uma faixa própria acima dos horários");
  assert.equal(firstCard?.querySelector(".chat-rhid-attendance-card__total strong")?.textContent, "04:59");
  assert.equal(firstCard?.querySelector(".chat-rhid-attendance-card__total small")?.textContent, "PARCIAL");
  assert.doesNotMatch(firstCard?.querySelector(".chat-rhid-attendance-card__total strong")?.textContent || "", /parcial/i);
  const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.chat-rhid-attendance-card__person h3\s*\{[^}]*white-space:\s*nowrap/s);
  assert.ok(report.querySelector(".chat-rhid-attendance-card--no-punches"));
  assert.match(report.querySelector(".chat-rhid-attendance-card--no-punches")?.textContent || "", /SEM MARCAÇÃO/);
  assert.equal(report.querySelector("table"), null, "a apresentação não deve voltar à tabela horizontal");
  dom.window.close();
});

test("relatório RHID troca o título por validação do dia somente com pendências", () => {
  for (const pendingValidationCount of [2, 0]) {
    const table = buildRhidAttendanceTable([
      { ID_PESSOA_RHID: "9", NOME_COLABORADOR: "ANA", BATIDAS_RHID: "07:00" },
    ]);
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
      id: "rhid-day", role: "assistant", type: "poll", question: "RHID", options: [],
      detail_table: { ...table, reportDate: "2026-10-13", pendingValidationCount },
    }] })));
    const report = dom.window.document.querySelector(".chat-rhid-attendance-report");
    const button = report.querySelector('[data-action="rhid-day-validation-open"]');
    if (pendingValidationCount) {
      assert.equal(button?.textContent.trim(), "VALIDAR PRESENÇAS");
      assert.equal(commandFromTarget(button).messageId, "rhid-day");
      assert.equal(report.querySelector(".chat-rhid-attendance-report__kicker"), null);
      assert.equal(report.querySelector(".chat-rhid-attendance-report__identity h2"), null);
    } else {
      assert.equal(button, null);
      assert.equal(report.querySelector(".chat-rhid-attendance-report__identity h2")?.textContent, "Presenças RHID");
    }
    dom.window.close();
  }
});

test("relatório RHID mostra horário fora da faixa no cluster com asterisco e total efetivo", () => {
  for (const adjusted of [false, true]) {
    const table = buildRhidAttendanceTable([{ ID_PESSOA_RHID: "9", NOME_COLABORADOR: "MAURICIO",
      BATIDAS_RHID: "08:35; 12:03; 13:00; 17:00",
      ...(adjusted ? { ADMIN_AJUSTES: { entry1: { time: "07:00", reason: "Conferido" } } } : {}) }]);
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{ id: "rhid-outside", role: "assistant", type: "poll",
      question: "RHID", options: [], detail_table: { ...table, reportDate: "2026-10-02" } }] })));
    const card = dom.window.document.querySelector(".chat-rhid-attendance-card");
    const entry = card.querySelector('[data-slot="entry1"]');
    assert.equal(entry.querySelector("strong").textContent, adjusted ? "07:00" : "08:35*");
    assert.ok(entry.classList.contains(`chat-rhid-attendance-card__cluster--${adjusted ? "corrected" : "entry"}`));
    assert.equal(entry.querySelector("sup")?.textContent || "", adjusted ? "" : "*");
    if (!adjusted) assert.match(entry.getAttribute("aria-label"), /fora das faixas/i);
    assert.equal(card.querySelector(".chat-rhid-attendance-card__total strong").textContent, adjusted ? "09:03" : "07:28");
    assert.equal(card.querySelector(".chat-rhid-attendance-card__total small"), null);
    assert.match(card.querySelector(".chat-rhid-attendance-card__issues").textContent, /08:35/);
    dom.window.close();
  }
});

test("relatório RHID distingue entradas e saídas preenchidas sem destacar horários ausentes", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-punch-colors", role: "assistant", type: "poll", question: "📊 RELATÓRIO DE PRESENÇAS RHID — 25/09/2026", options: [],
    detail_table: {
      kind: "rhid_attendance", title: "📋 PRESENÇAS • 25/09/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Entrada 2", "Saída 2", "Total de horas/dia"],
      rows: [["CLEITON CESAR NONATO", "06:58", "12:01", "12:59", "—", "05:03 (parcial)"]],
    },
  }] }));
  const dom = new JSDOM(markup);
  const cells = [...dom.window.document.querySelectorAll(".chat-rhid-attendance-card__slot strong")];
  const total = dom.window.document.querySelector(".chat-rhid-attendance-card__total");

  assert.ok(cells[0].classList.contains("chat-rhid-attendance-card__entry"));
  assert.ok(cells[1].classList.contains("chat-rhid-attendance-card__exit"));
  assert.ok(cells[2].classList.contains("chat-rhid-attendance-card__entry"));
  assert.equal(cells[3].textContent, "—", "sem batida, o traço permanece neutro");
  assert.ok(total, "o total deve continuar visível");
  dom.window.close();
});

test("relatório RHID agrupa cada entrada e saída em clusters legíveis", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-clusters", role: "assistant", type: "poll", question: "RELATÓRIO RHID", options: [],
    detail_table: {
      kind: "rhid_attendance", reportDate: "2026-09-28",
      headers: ["Nome", "Entrada 1", "Saída 1", "Entrada 2", "Saída 2", "Total de horas/dia"],
      rows: [["CLEITON CESAR NONATO", "07:00", "11:59", "13:02", "—", "04:59 (parcial)"]],
    },
  }] }));
  const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const dom = new JSDOM(`<style>${styles}</style>${markup}`);
  const clusters = [...dom.window.document.querySelectorAll(".chat-rhid-attendance-card__cluster")];

  assert.equal(clusters.length, 4);
  assert.ok(clusters[0].classList.contains("chat-rhid-attendance-card__cluster--entry"));
  assert.ok(clusters[1].classList.contains("chat-rhid-attendance-card__cluster--exit"));
  assert.equal(clusters[0].querySelector("span")?.textContent, "Entrada 1");
  assert.equal(clusters[0].querySelector("strong")?.textContent, "07:00");
  assert.equal(clusters[1].querySelector("span")?.textContent, "Saída 1");
  assert.equal(clusters[1].querySelector("strong")?.textContent, "11:59");
  assert.ok(clusters[3].classList.contains("chat-rhid-attendance-card__cluster--empty"));
  assert.match(styles, /\.chat-rhid-attendance-card__cluster\s*\{[^}]*font-size:\s*9px/s);
  assert.match(styles, /\.chat-rhid-attendance-card__cluster--entry\s*\{[^}]*color:\s*#fff[^}]*background:/s);
  assert.match(styles, /\.chat-rhid-attendance-card__cluster--exit\s*\{[^}]*color:\s*#fff[^}]*background:/s);
  assert.match(styles, /\.chat-rhid-attendance-card__details\s*\{[^}]*gap:\s*14px/s);
  dom.window.close();
});

test("relatório RHID preenche de vermelho claro só a linha discrepante após o fechamento", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-discrepancies", role: "assistant", type: "poll", question: "📊 RELATÓRIO DE PRESENÇAS RHID — 25/09/2026", options: [],
    detail_table: {
      kind: "rhid_attendance", reportDate: "2026-09-25", title: "📋 PRESENÇAS • 25/09/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Entrada 2", "Saída 2", "Total de horas/dia"],
      rows: [
        ["ABAIXO DO MÍNIMO", "07:00", "12:00", "13:00", "15:42", "07:44"],
        ["NO MÍNIMO", "07:00", "12:00", "13:00", "15:45", "07:45"],
      ],
    },
  }] }));
  const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const dom = new JSDOM(`<style>${styles}</style>${markup}`);
  const rows = [...dom.window.document.querySelectorAll(".chat-rhid-attendance-card")];

  assert.ok(rows[0].classList.contains("chat-rhid-attendance-card--discrepant"));
  assert.ok(!rows[1].classList.contains("chat-rhid-attendance-card--discrepant"));
  assert.equal(dom.window.getComputedStyle(rows[0]).backgroundColor, "rgb(253, 232, 230)");
  assert.notEqual(dom.window.getComputedStyle(rows[1]).backgroundColor, "rgb(253, 232, 230)");
  dom.window.close();
});

test("relatório RHID destaca em laranja o cadastro sem batidas", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-without-punches", role: "assistant", type: "poll", question: "Relatório RHID", options: [],
    detail_table: {
      kind: "rhid_attendance", reportDate: "2026-09-25", title: "PRESENÇAS",
      headers: ["Nome", "Entrada 1", "Saída 1", "Entrada 2", "Saída 2", "Total de horas/dia"],
      rows: [["ANA PRESENTE", "07:00", "12:00", "13:00", "15:45", "07:45"],
        ["BIA SEM BATIDA", "—", "—", "—", "—", "— (parcial)"]],
    },
  }] }));
  const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const dom = new JSDOM(`<style>${styles}</style>${markup}`);
  const rows = [...dom.window.document.querySelectorAll(".chat-rhid-attendance-card")];
  assert.ok(rows[1].classList.contains("chat-rhid-attendance-card--no-punches"));
  assert.equal(dom.window.getComputedStyle(rows[1]).backgroundColor, "rgb(255, 235, 204)");
  dom.window.close();
});

test("relatório RHID usa a largura do chat e identifica cada horário sem rolagem lateral", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-compact", role: "assistant", type: "poll", question: "📊 RELATÓRIO DE PRESENÇAS RHID — 25/09/2026", options: [],
    detail_table: {
      kind: "rhid_attendance", title: "📋 PRESENÇAS • 25/09/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Entrada 2", "Saída 2", "Entrada 3", "Saída 3", "Total de horas/dia"],
      rows: [["CLEITON CESAR NONATO", "06:58", "12:01", "12:59", "15:50", "16:20", "17:00", "08:34"]],
    },
  }] }));
  const dom = new JSDOM(markup);
  const document = dom.window.document;
  const message = document.querySelector(".chat-message--rhid-report");

  assert.ok(message, "o relatório deve ter layout próprio");
  assert.equal(message.querySelector(".chat-avatar"), null, "o mascote lateral não ocupa a largura do relatório");
  assert.equal(message.querySelectorAll(".chat-rhid-attendance-card").length, 1);
  assert.deepEqual([...message.querySelectorAll(".chat-rhid-attendance-card__entry, .chat-rhid-attendance-card__exit")].map(cell => cell.textContent),
    ["06:58", "12:01", "12:59", "15:50", "16:20", "17:00"]);
  assert.equal(message.querySelector(".chat-rhid-attendance-table__horizontal-hint"), null);
  dom.window.close();
});

test("escapa conteúdo do usuário e da VM", () => {
  const markup = renderChatMarkup(signedInState({
    draft: "<img onerror=alert(1)>",
    messages: [{
      id: "m1",
      role: "assistant",
      type: "text",
      text: "<script>alert(1)</script>",
    }],
  }));

  assert.doesNotMatch(markup, /<img onerror/);
  assert.doesNotMatch(markup, /<script>/);
  assert.match(markup, /&lt;script&gt;/);
});

test("renderiza confirmação de presença com fornecedor e status colorido", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [
      {
        id: "presence-present",
        role: "assistant",
        type: "text",
        text: "ID 42: PRESENÇA DE DIBRITA APONTADA COMO PRESENTE.",
        presence_confirmation: { id: 42, supplier: "DIBRITA", presence: "PRESENTE" },
      },
      {
        id: "presence-absent",
        role: "assistant",
        type: "text",
        text: "ID 43: PRESENÇA DE OUTRO FORNECEDOR APONTADA COMO AUSENTE.",
        presence_confirmation: { id: 43, supplier: "OUTRO FORNECEDOR", presence: "AUSENTE" },
      },
    ],
  }));

  assert.match(markup, /ID 42: PRESENÇA DE DIBRITA APONTADA COMO/);
  assert.match(markup, /chat-presence-confirmation__status--present">PRESENTE</);
  assert.match(markup, /chat-presence-confirmation__status--absent">AUSENTE</);
  assert.doesNotMatch(markup, /PRESENÇA ALTERADA PARA/);
});

test("renderiza dados da presença em tabela compacta", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "presence-detail",
      role: "assistant",
      type: "poll",
      question: "👷 VALIDAR PRESENÇA\nSELECIONE PRESENTE, AUSENTE OU EDITAR.",
      detail_table: {
        title: "📋 DADOS DA PRESENÇA",
        kind: "presence",
        rows: [[
          { label: "DATA", value: "09/09/2026" },
          { label: "FILIAL", value: "004 - EDIFÍCIO XAVANTE" },
        ], [
          { label: "FORMA PGTO", value: "DIÁRIA" },
          { label: "IDCONTRATO", value: "-", muted: true },
        ]],
      },
      options: [
        { id: "present", label: "🟢 PRESENTE", reply: "present" },
        { id: "absent", label: "🔴 AUSENTE", reply: "absent" },
        { id: "edit", label: "⚪ EDITAR", reply: "edit" },
      ],
    }],
  }));

  assert.match(markup, /chat-presence-table/);
  assert.match(markup, /004 - EDIFÍCIO XAVANTE/);
  assert.match(markup, /chat-presence-table-cell is-muted/);
  assert.match(markup, /data-reply-id="present"/);
});

test("renderiza a conferência da auditoria de pagamento com IDs e totais", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "payment_audit", title: "AUDITORIA COMPROVANTE PGTO" },
    messages: [{
      id: "payment-audit",
      role: "assistant",
      type: "poll",
      question: "FORAM ENCONTRADOS PAGAMENTOS PENDENTES.",
      payment_audit_table: {
        title: "📊 COMPARAÇÃO DOS VALORES",
        headers: ["ID", "VALOR DIÁRIO", "VALOR DO LANÇAMENTO"],
        rows: [
          { id: "2062", dailyValue: "R$ 250,00", launchValue: "R$ 341,00" },
          { id: "2063", dailyValue: "R$ 125,00", launchValue: "R$ 125,00" },
        ],
        totals: { dailyValue: "R$ 375,00", launchValue: "R$ 466,00" },
      },
      options: [{ id: "confirm", label: "✅ SIM", reply: "confirm" }],
    }],
  }));

  assert.match(markup, /chat-payment-audit-table/);
  assert.match(markup, /VALOR DIÁRIO/);
  assert.match(markup, /VALOR DO LANÇAMENTO/);
  assert.match(markup, /2062/);
  assert.match(markup, /R\$ 375,00/);
  assert.match(markup, /R\$ 466,00/);
});

test("resume o vínculo de pagamento na confirmação final do lançamento", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: {
      id: "launch",
      title: "EFETUAR LANÇAMENTO",
      launches: {
        id: "batch-1",
        currency: "BRL",
        count: 2,
        total: "1005.00",
        totalDisplay: "R$ 1.005,00",
        lines: [
          { index: 1, product: "SERVIÇO A", unit: "DIÁRIA", quantity: "1", unitPrice: "905", unitPriceDisplay: "R$ 905,00", freight: "0", freightDisplay: "R$ 0,00", total: "905", totalDisplay: "R$ 905,00", details: { supplier: "EDGAR" } },
          { index: 2, product: "SERVIÇO B", unit: "DIÁRIA", quantity: "1", unitPrice: "100", unitPriceDisplay: "R$ 100,00", freight: "0", freightDisplay: "R$ 0,00", total: "100", totalDisplay: "R$ 100,00", details: { supplier: "EDGAR" } },
        ],
      },
    },
    messages: [{
      id: "launch-payment-link",
      role: "assistant",
      type: "poll",
      question: "🏢 FORAM ENCONTRADOS DESCRITIVOS DE PRESENÇA COM STATUS PENDENTE PGTO PARA O FORNECEDOR. IDS: 2128, 2118, 2108, 2098, 2088. SOMA VLORDIARIO: R$ 905,00. DESEJA SUBMETER O ID DO LANÇAMENTO 3450 COMO IDPGTO E ATUALIZAR O STATUS PARA PAGO?",
      options: [
        { id: "yes", label: "✅ SIM", reply: "yes" },
        { id: "no", label: "❌ NÃO", reply: "no" },
      ],
    }],
  }));

  const dom = new JSDOM(markup);
  const card = dom.window.document.querySelector(".chat-launch-payment-confirmation");
  assert.ok(card);
  assert.ok(dom.window.document.querySelector(".chat-message--launch-payment"));
  assert.match(card.textContent, /DESCRITIVO DE PRESENÇA PENDENTE/);
  assert.equal(card.querySelector(".chat-launch-payment-confirmation__supplier strong").textContent, "EDGAR");
  assert.deepEqual([...card.querySelectorAll(".chat-launch-payment-confirmation__ids span")].map(node => node.textContent), ["2128", "2118", "2108", "2098", "2088"]);
  assert.match(markup, /R\$ 1\.005,00/);
  assert.match(markup, /R\$ 905,00/);
  assert.match(markup, /R\$ 100,00/);
  assert.match(markup, /3450/);
  assert.match(card.querySelector(".chat-launch-payment-confirmation__status").textContent, /Os valores não conferem/);
  assert.match(markup, /data-reply-id="yes"/);
  assert.match(markup, /data-reply-id="no"/);
  assert.ok(markup.indexOf("chat-launch-payment-confirmation") < markup.indexOf('data-reply-id="yes"'));
  const buttons = [...dom.window.document.querySelectorAll(".chat-choice-list--launch-payment button")];
  assert.deepEqual(buttons.map(button => button.dataset.replyId), ["no", "yes"]);
  assert.deepEqual(buttons.map(button => commandFromTarget(button).replyId), ["no", "yes"]);
  assert.doesNotMatch(markup, /SOMA VLORDIARIO: R\$ 905,00/);
  dom.window.close();
});

test("confirmação de vínculo destaca valores iguais sem inverter as respostas", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: {
      id: "launch", title: "EFETUAR LANÇAMENTO",
      launches: { totalDisplay: "R$ 905,00", lines: [{ details: { supplier: "EDGAR" }, total: "905" }] },
    },
    messages: [{
      role: "assistant", type: "poll",
      question: "FORAM ENCONTRADOS DESCRITIVOS DE PRESENÇA COM STATUS PENDENTE PGTO PARA O FORNECEDOR. IDS: 2125, 2115. SOMA VLORDIARIO: R$ 905,00. DESEJA SUBMETER O ID DO LANÇAMENTO 3451 COMO IDPGTO E ATUALIZAR O STATUS PARA PAGO?",
      options: [{ id: "yes", label: "✅ SIM", reply: "yes" }, { id: "no", label: "❌ NÃO", reply: "no" }],
    }],
  }));
  const dom = new JSDOM(markup);
  const card = dom.window.document.querySelector(".chat-launch-payment-confirmation");
  assert.match(card.querySelector(".chat-launch-payment-confirmation__status").textContent, /Os valores conferem/);
  assert.match(card.textContent, /3451 como IDPGTO/);
  assert.deepEqual([...dom.window.document.querySelectorAll(".chat-choice-list--launch-payment button")].map(button => button.dataset.replyId), ["no", "yes"]);
  dom.window.close();
});

test("ordena as respostas da confirmação pelo identificador mesmo com rótulos alternativos", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", launches: { totalDisplay: "R$ 10,00", lines: [{ total: "10", details: { supplier: "EDGAR" } }] } },
    messages: [{ role: "assistant", type: "poll",
      question: "FORAM ENCONTRADOS DESCRITIVOS DE PRESENÇA COM STATUS PENDENTE PGTO PARA O FORNECEDOR. IDS: 12. SOMA VLORDIARIO: R$ 10,00. DESEJA SUBMETER O ID DO LANÇAMENTO 34 COMO IDPGTO E ATUALIZAR O STATUS PARA PAGO?",
      options: [{ id: "yes", label: "Confirmar", reply: "yes" }, { id: "no", label: "Cancelar", reply: "no" }],
    }],
  }));
  const dom = new JSDOM(markup);
  assert.deepEqual([...dom.window.document.querySelectorAll(".chat-choice-list--launch-payment button")].map(button => button.dataset.replyId), ["no", "yes"]);
  dom.window.close();
});

test("alerta quando os lançamentos incluem fornecedores diferentes", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", launches: { totalDisplay: "R$ 20,00", lines: [
      { total: "10", details: { supplier: "EDGAR" } },
      { total: "10", details: { supplier: "MARIA" } },
    ] } },
    messages: [{ role: "assistant", type: "poll",
      question: "FORAM ENCONTRADOS DESCRITIVOS DE PRESENÇA COM STATUS PENDENTE PGTO PARA O FORNECEDOR. IDS: 12. SOMA VLORDIARIO: R$ 20,00. DESEJA SUBMETER O ID DO LANÇAMENTO 34 COMO IDPGTO E ATUALIZAR O STATUS PARA PAGO?",
      options: [{ id: "yes", label: "✅ SIM", reply: "yes" }, { id: "no", label: "❌ NÃO", reply: "no" }],
    }],
  }));
  const dom = new JSDOM(markup);
  const card = dom.window.document.querySelector(".chat-launch-payment-confirmation");
  assert.match(card.querySelector(".chat-launch-payment-confirmation__supplier").textContent, /FORNECEDORES DO LANÇAMENTO/);
  assert.match(card.querySelector(".chat-launch-payment-confirmation__supplier").textContent, /EDGAR, MARIA/);
  assert.match(card.querySelector(".chat-launch-payment-confirmation__status").textContent, /mais de um fornecedor/);
  assert.ok(card.querySelector(".chat-launch-payment-confirmation__status.is-different"));
  dom.window.close();
});

test("não altera perguntas de vínculo que não pertencem ao fluxo de lançamento", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [{
      id: "not-a-launch-payment-link",
      role: "assistant",
      type: "poll",
      question: "FORAM ENCONTRADOS DESCRITIVOS DE PRESENÇA COM STATUS PENDENTE PGTO. IDS: 12. SOMA VLORDIARIO: R$ 10,00. DESEJA SUBMETER O ID DO LANÇAMENTO 34 COMO IDPGTO?",
      options: [{ id: "yes", label: "SIM", reply: "yes" }],
    }],
  }));

  assert.doesNotMatch(markup, /chat-launch-payment-summary/);
  assert.match(markup, /FORAM ENCONTRADOS DESCRITIVOS DE/);
});

test("mantém o FINALIZAR fornecido pelo servidor antes dos produtos", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [{
      id: "product-selector",
      role: "assistant",
      type: "poll",
      question: "📦 QUAL PRODUTO FOI PAGO?",
      options: [
        { id: "document_line_finalize", reply: "document_line_finalize", label: "✅ FINALIZAR" },
        { id: "3", reply: "3", label: "3 - ARGAMASSA" },
        { id: "4", reply: "4", label: "4 - GESSO" },
      ],
    }],
  }));

  const firstChoice = markup.indexOf('data-reply-id="document_line_finalize"');
  const firstProduct = markup.indexOf('data-reply-id="3"');
  assert.ok(firstChoice >= 0);
  assert.ok(firstChoice < firstProduct);
  assert.match(markup, />✅ FINALIZAR</);
});

test("não inventa FINALIZAR na primeira lista de produtos nem na escolha da data do EPI", () => {
  const firstProductMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [{
      id: "first-product-selector",
      role: "assistant",
      type: "poll",
      question: "📦 QUAL PRODUTO FOI PAGO?",
      options: [{ id: "3", reply: "3", label: "3 - ARGAMASSA" }],
    }],
  }));
  assert.doesNotMatch(firstProductMarkup, /data-reply-id="document_line_finalize"/);

  const epiDateMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [{
      id: "epi-date-selector",
      role: "assistant",
      type: "poll",
      question: "📅 QUAL A DATA DE ENTREGA DO EPI? ESCOLHA HOJE, USE O CALENDÁRIO OU DIGITE UMA DATA.",
      options: [
        { id: "document_signing_epi_date_today", reply: "document_signing_epi_date_today", label: "📅 HOJE" },
        { id: "document_signing_epi_date_other", reply: "document_signing_epi_date_other", label: "✍️ DIGITAR DATA" },
      ],
    }],
  }));
  assert.doesNotMatch(epiDateMarkup, /data-reply-id="document_line_finalize"/);
});

test("exibe data e quantidade quando a data da última validação não tem pendências", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "presence_validation", title: "VALIDAR PRESENÇAS APONTADAS" },
    messages: [{
      id: "presence-no-match",
      role: "assistant",
      type: "poll",
      question: "OS SEGUINTES ITENS AINDA ESTÃO PENDENTES DE VALIDAÇÃO DE PRESENÇA.",
      presenceDateSummary: { date: "2026-09-12", count: 2 },
      options: [{ id: "presence_other_dates", reply: "presence_other_dates", label: "📅 VER OUTRAS DATAS" }],
    }],
  }));

  assert.match(markup, /chat-presence-date-summary/);
  assert.match(markup, /12\/09\/2026/);
  assert.match(markup, /2/);
  assert.match(markup, /VER OUTRAS DATAS/);
});

test('lista vazia de Pendências orienta a opção de outra data sem inventar presenças', () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{ id: 'pending-no-match', role: 'assistant', type: 'poll',
      presentation: 'attendance_multi_select', question: 'PRESENÇAS PENDENTES DE 09/10/2026',
      presenceDateSummary: { date: '2026-10-09', count: 0 },
      options: [{ id: 'pending_attendance_other_date', reply: 'pending_attendance_other_date', label: '📅 AVALIAR OUTRA DATA' }],
    }],
  }));
  assert.match(markup, /0 presença\(s\) pendente\(s\) para esta data\./);
  assert.match(markup, /Use a opção de outra data para consultar outros dias\./);
  assert.doesNotMatch(markup, /Use “VER OUTRAS DATAS”/);
  assert.match(markup, /AVALIAR OUTRA DATA/);
});

test("menu de RH reserva a coluna direita para galerias e remove apenas o avatar lateral", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "hr-menu",
      role: "assistant",
      type: "poll",
      question: "👥 RECURSOS HUMANOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "action_hr_registration", label: "🗂️ EFETUAR CADASTROS", reply: "action_hr_registration" },
        { id: "action_hr_report", label: "📊 OBTER DADOS", reply: "action_hr_report" },
        { id: "action_hr_gallery_idfolha", label: "📚 GALERIA IDFOLHA", reply: "action_hr_gallery_idfolha" },
        { id: "action_hr_gallery_folhapgto", label: "💵 GALERIA FOLHA PGTO", reply: "action_hr_gallery_folhapgto" },
      ],
    }],
  }));
  const article = markup.match(/<article class="chat-message chat-message--assistant[^]*?<\/article>/)?.[0] || "";
  assert.match(article, /chat-choice-card--hr-galleries/);
  assert.match(article, /chat-choice-columns--hr-galleries/);
  assert.match(article, /chat-choice-columns__flow/);
  assert.match(article, /chat-choice-columns__galleries/);
  assert.doesNotMatch(article, /alt="Mascote Energético"/);
  assert.ok(article.indexOf("EFETUAR CADASTROS") < article.indexOf("GALERIA IDFOLHA"));
});

test("grouped provisions display description IDs, all children and exact backend totals in the printable report", async () => {
  const { captureFilteredReport } = await import("../src/ui/report-print.js");
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: {
    due: true, sourceKind: "provision-description", rows: [{
      id: "306", supplier: "COFER", product: "CIMENTO · AREIA", branch: "XAVANTE", property: "A · B",
      dueDate: "2026-10-12", total: "9007199254740993.21", totalDisplay: "R$ 9.007.199.254.740.993,21",
      childCount: 3, pendingChildIds: ["91", "92"], sourceKind: "provision-description",
    }],
  } })));
  const root = dom.window.document.querySelector(".chat-pending-provisions--payments");
  const row = root.querySelector('[role="listitem"][data-payment-id="306"]');
  assert.equal(row.querySelector('[data-field="total"] strong').textContent, "R$ 9.007.199.254.740.993,21");
  assert.match(row.textContent, /Descritivo\s*306/);
  assert.match(row.textContent, /3\s*(?:filhos|itens)/i);
  assert.match(row.querySelector('[data-action="settle-pending-provision"]').getAttribute("aria-label"), /descritivo.*306/i);
  const printed = captureFilteredReport(root).pages.flatMap(page => page.blocks)
    .flatMap(block => block.runs || []).map(run => run.text).join(" ");
  assert.match(printed, /Descritivo\s*306/);
  assert.match(printed, /3\s*(?:filhos|itens)/i);
  assert.match(printed, /R\$ 9\.007\.199\.254\.740\.993,21/);
  dom.window.close();
});

function groupedProvisionsWithBlockedAmounts() {
  const base = { supplier: "COFER", product: "CIMENTO", branch: "XAVANTE", property: "A", dueDate: "2026-10-12",
    childCount: 3, pendingChildIds: ["91", "92"], sourceKind: "provision-description" };
  return { due: true, sourceKind: "provision-description", totalsUnavailable: true, rows: [
    ...["306", "307", "308"].map(id => ({ ...base, id, total: null, totalDisplay: "—", settlementBlocked: true,
      amountError: `Não foi possível conferir: valor inválido no filho de ${id}.` })),
    ...Array.from({ length: 13 }, (_, index) => ({ ...base, id: String(400 + index), total: "1250.00", totalDisplay: "R$ 1.250,00" })),
  ] };
}

test('grouped pending rows keep the red deletion X after the settlement and link actions, including unknown totals', () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: groupedProvisionsWithBlockedAmounts() })));
  const actions = dom.window.document.querySelector('[data-payment-id="306"] .chat-pending-provision__actions');
  const check = actions.querySelector('[data-action="settle-pending-provision"]');
  const remove = actions.querySelector('[data-action="request-pending-provision-deletion"]');
  assert.ok(check.compareDocumentPosition(remove) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(remove.classList.contains('chat-pending-provision__delete'));
  assert.equal(remove.disabled, false);
  assert.match(remove.getAttribute('aria-label'), /306/);
  dom.window.close();
});

test('pending provisions sync button follows the settings gear and shows an in-place loading state', () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  const pendingProvisions = groupedProvisionsWithBlockedAmounts();
  const actions = [];
  view.on('sync-pending-provisions', command => actions.push(command));
  view.render(signedInState({ pendingProvisions }));
  const button = () => root.querySelector('[data-action="sync-pending-provisions"]');
  assert.equal(button().previousElementSibling.dataset.action, 'close-pending-provisions');
  button().click();
  assert.equal(actions.length, 1);
  view.render(signedInState({ pendingProvisions, pendingProvisionSync: { busy: true } }));
  assert.equal(button().disabled, true);
  assert.equal(root.querySelector('.chat-pending-provisions__list').getAttribute('aria-busy'), 'true');
  assert.equal(root.querySelectorAll('.chat-pending-provisions__list [role="listitem"]').length, pendingProvisions.rows.length);
  view.destroy();
  dom.window.close();
});

test('delete confirmation identifies parent and every linked provision with escaped text and No/Yes actions', () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: groupedProvisionsWithBlockedAmounts(),
    pendingProvisionDeletion: { paymentId: '306', status: 'ready', canConfirm: true, supplier: 'COFER', children: [
      { id: '91', product: '<img src=x onerror=alert(1)>', supplier: 'COFER' },
      { id: '92', product: 'AREIA' }, { id: '93', product: 'CIMENTO', status: 'PAGO' },
    ] },
  })));
  const dialog = dom.window.document.querySelector('[data-pending-provision-delete-dialog]');
  assert.match(dialog.textContent, /certeza.*306/i);
  assert.equal(dialog.querySelectorAll('[data-deletion-child-id]').length, 3);
  assert.equal(dialog.querySelector('[data-action="cancel-pending-provision-deletion"]').textContent, 'Não');
  assert.equal(dialog.querySelector('[data-action="confirm-pending-provision-deletion"]').disabled, false);
  assert.equal(dialog.querySelector('img'), null);
  assert.match(dialog.textContent, /<img src=x/);
  dom.window.close();
});

test('loading or failed deletion preview never enables Yes or implies unknown children are an empty list', () => {
  for (const status of ['loading', 'error']) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: groupedProvisionsWithBlockedAmounts(),
      pendingProvisionDeletion: { paymentId: '306', status, canConfirm: false, children: [], error: status === 'error' ? 'Consulta incompleta.' : '' },
    })));
    const dialog = dom.window.document.querySelector('[data-pending-provision-delete-dialog]');
    assert.equal(dialog.querySelector('[data-action="confirm-pending-provision-deletion"]').disabled, true);
    assert.doesNotMatch(dialog.textContent, /Nenhuma provisão vinculada/);
    dom.window.close();
  }
});

test("grouped provisions blocked popup explains each invalid amount and disables only its settlement check", () => {
  const snapshot = groupedProvisionsWithBlockedAmounts();
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: snapshot,
    pendingProvisionExpandedPaymentId: "306",
    pendingProvisionAttachments: { "306": { status: "available", items: [{ fileName: "parent.pdf", mimeType: "application/pdf" }] } },
  })));
  const root = dom.window.document.querySelector(".chat-pending-provisions--payments");
  assert.equal(root.querySelectorAll('[role="listitem"]').length, 16);
  assert.equal(root.querySelectorAll('[data-action="settle-pending-provision"]:disabled').length, 3);
  assert.equal(root.querySelectorAll('[data-action="settle-pending-provision"]:enabled').length, 13);
  for (const id of ["306", "307", "308"]) {
    const row = root.querySelector(`[role="listitem"][data-payment-id="${id}"]`);
    assert.ok(row.textContent.includes(`Não foi possível conferir: valor inválido no filho de ${id}.`));
    assert.equal(row.querySelector('[data-field="total"] strong').textContent, "—");
    assert.equal(row.querySelector('[data-action="edit-pending-provision-due-date"]').disabled, false);
    assert.equal(row.querySelector('[data-action="toggle-pending-provision-attachments"]').disabled, id !== '306');
  }
  assert.equal(root.querySelector('[data-action="open-pending-provision-attachment"]').disabled, false);
  assert.equal(root.querySelector('[data-action="print-pending-provisions"]').disabled, false);
  dom.window.close();
});

test("grouped provisions blocked report prints unknown amounts as dashes while retaining all valid groups", async () => {
  const { captureFilteredReport } = await import("../src/ui/report-print.js");
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: groupedProvisionsWithBlockedAmounts() })));
  const root = dom.window.document.querySelector(".chat-pending-provisions--payments");
  const printed = captureFilteredReport(root).pages.flatMap(page => page.blocks)
    .flatMap(block => block.runs || []).map(run => run.text).join(" ");
  assert.equal((printed.match(/Valor\s+—/g) || []).length, 3);
  assert.equal((printed.match(/R\$ 1\.250,00/g) || []).length, 13);
  assert.doesNotMatch(printed, /R\$\s*0,00/);
  for (const id of ["306", "307", "308"]) assert.ok(printed.includes(`valor inválido no filho de ${id}.`));
  dom.window.close();
});

test("popup de vencimentos apresenta data e valor destacados e os dados em linhas separadas", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-30T15:00:00Z") });
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: {
    due: true, today: "2026-09-30", rows: [{ id: "306", supplier: "TRANSPIO TRANSPORTES SERVICOS E LOCACOES LTDA",
      dueDate: "2026-09-30T03:00:00Z", total: 150, product: "MOVIMENTAÇÃO DE TERRA",
      branch: "004 - EDIFÍCIO XAVANTE", property: "TODOS" }],
  } })));
  const doc = dom.window.document;
  const payment = doc.querySelector('[data-payment-id="306"][role="listitem"]');
  assert.equal(payment.querySelector('[data-field="dueDate"] strong')?.textContent, "30/09/2026");
  assert.equal(payment.querySelector('[data-field="total"] strong')?.textContent.replace(/\s/g, " "), "R$ 150,00");
  assert.equal(payment.querySelector('.chat-pending-provision__timing')?.textContent, "VENCE HOJE");
  for (const [field, value] of [["supplier", "TRANSPIO"], ["product", "MOVIMENTAÇÃO DE TERRA"], ["branch", "XAVANTE"], ["branch", "TODOS"]]) {
    assert.ok(payment.querySelector(`[data-field="${field}"]`)?.textContent.includes(value));
  }
  assert.equal(payment.querySelector('[data-field="summary"] [data-action="edit-pending-provision-due-date"]')?.dataset.paymentId, "306");
  assert.equal(payment.querySelector('[data-field="summary"] [data-action="settle-pending-provision"]')?.dataset.paymentId, "306");
  dom.window.close();
});

test("vencimentos usam vermelho até hoje e laranja apenas nos próximos dois dias do calendário brasileiro", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-30T15:00:00Z") });
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: {
    due: true, today: "2026-09-30", rows: [
      { id: "1", dueDate: "2026-09-29T03:00:00Z", total: 0 },
      { id: "2", dueDate: "30/09/2026" },
      { id: "3", dueDate: "2026-10-01T03:00:00Z" },
      { id: "4", dueDate: "2026-10-02" },
      { id: "5", dueDate: "2026-10-03" },
      { id: "6", dueDate: "31/09/2026" },
      { id: "7", dueDate: "2026-10-01T01:00:00Z" },
    ],
  } })));
  const payments = [...dom.window.document.querySelectorAll('[role="listitem"][data-payment-id]')];
  assert.deepEqual(payments.filter(row => row.classList.contains("chat-pending-provision--urgent")).map(row => row.dataset.paymentId), ["1", "2", "7"]);
  assert.deepEqual(payments.filter(row => row.classList.contains("chat-pending-provision--upcoming")).map(row => row.dataset.paymentId), ["3", "4"]);
  assert.match(payments[2].textContent, /VENCE AMANHÃ/);
  assert.match(payments[3].textContent, /VENCE EM 2 DIAS/);
  assert.equal(payments[0].querySelector('[data-field="total"] strong')?.textContent.replace(/\s/g, " "), "R$ 0,00");
  dom.window.close();
});

test("vencimento laranja passa a vermelho ao renderizar depois da meia-noite brasileira", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-01T02:59:00Z") });
  const state = signedInState({ pendingProvisions: { due: true, today: "2026-09-30", rows: [{ id: "306", dueDate: "2026-10-01" }] } });
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(state);
  assert.ok(root.querySelector('.chat-pending-provision--upcoming'));
  t.mock.timers.setTime(new Date("2026-10-01T03:01:00Z").getTime());
  view.render(state);
  assert.ok(root.querySelector('.chat-pending-provision--urgent'));
  assert.match(root.querySelector('.chat-pending-provision__timing').textContent, /VENCE HOJE/);
  view.destroy();
  dom.window.close();
});

test("avisa quando valores e vencimentos não puderam ser conferidos sem esconder os vencidos", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: {
    due: true, upcomingUnavailable: true, rows: [{ id: "306", supplier: "COFER", dueDate: "30/09/2026" }],
  } })));
  assert.match(dom.window.document.querySelector('[data-pending-provisions-dialog] [role="status"]')?.textContent || "", /Não foi possível conferir todos os valores e vencimentos/);
  assert.match(dom.window.document.querySelector('[data-field="total"] strong')?.textContent || "", /—/);
  assert.ok(dom.window.document.querySelector('[role="listitem"][data-payment-id="306"]'));
  dom.window.close();
});

test("edição preenche o mesmo dia brasileiro exibido no cartão para timestamps antes das 03h UTC", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ pendingProvisions: {
    due: true, rows: [{ id: "306", dueDate: "2026-10-02T01:00:00Z" }],
  }, pendingProvisionDateEditPaymentId: "306" })));
  assert.equal(dom.window.document.querySelector('[data-role="pending-provision-due-date"]').value, "2026-10-01");
  dom.window.close();
});

test("abre a lista de provisões vencidas com X e opções de lembrete", () => {
  const markup = renderChatMarkup(signedInState({
    pendingProvisions: {
      due: true,
      rows: [{ supplier: "Fornecedor A", dueDate: "11/09/2026", product: "Material", total: "R$ 120,00" }],
    },
  }));
  assert.match(markup, /data-action="dismiss-pending-provisions"/);
  assert.match(markup, /data-action="close-pending-provisions"[^>]*aria-label="Configurar lembrete das provisões"/);
  assert.match(markup, /data-popup-close-action="dismiss-pending-provisions"/);
  assert.match(markup, /Fornecedor A/);
  const reminder = renderChatMarkup(signedInState({
    pendingProvisions: { due: true, rows: [{ supplier: "Fornecedor A" }] },
    pendingProvisionReminderOpen: true,
  }));
  assert.match(reminder, /Deseja voltar a ser lembrado em quantas horas\?/);
  assert.match(reminder, /data-value="always"/);
  assert.match(reminder, /data-value="2h"/);
  assert.match(reminder, /data-value="today"/);
  assert.match(reminder, /data-role="pending-provisions-hours"/);
  const dom = new JSDOM(reminder);
  const command = commandFromTarget(dom.window.document.querySelector('[data-value="2h"]'));
  assert.equal(command.type, "pending-provisions-reminder-choice");
  assert.equal(command.value, "2h");
  dom.window.close();
});

test("mostra notas sem lançamento em popup e fecha pela ação do botão", () => {
  const markup = renderChatMarkup(signedInState({ pendingNotes: {
    count: 1, rows: [{ id: "13", supplier: "Terceiro", label: "13 - Terceiro" }],
  } }));
  assert.match(markup, /data-pending-notes-dialog/);
  assert.match(markup, /13 - Terceiro/);
  assert.match(markup, /data-action="dismiss-pending-notes"/);

  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let closed = 0;
  view.on("dismiss-pending-notes", () => { closed++; });
  view.render(signedInState({ pendingNotes: {
    count: 1, rows: [{ id: "13", supplier: "Terceiro", label: "13 - Terceiro" }],
  } }));
  root.querySelector('[data-action="dismiss-pending-notes"]').click();
  assert.equal(closed, 1);
  view.destroy();
  dom.window.close();
});

test("remove o popup das notas no mesmo render em que a dispensa limpa o estado", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const initial = signedInState({ pendingNotes: {
    count: 1, rows: [{ id: "13", supplier: "Terceiro", label: "13 - Terceiro" }],
  } });
  view.on("dismiss-pending-notes", () => view.render({ ...initial, pendingNotes: null }));
  view.render(initial);
  root.querySelector('[data-action="dismiss-pending-notes"]').click();
  assert.equal(root.querySelector('[data-pending-notes-dialog]'), null);
  view.destroy();
  dom.window.close();
});

test("falha no lançamento aparece dentro do popup e mantém o lápis disponível para retry", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({
    pendingNotes: { rows: [{ id: "13", label: "13 - Terceiro" }] },
    pendingNoteLaunchFailed: true,
    error: "Falha real da VM em action_launch",
  })));
  const dialog = dom.window.document.querySelector("[data-pending-notes-dialog]");
  assert.match(dialog.textContent, /Falha real da VM em action_launch/);
  assert.equal(dialog.querySelector('[data-action="launch-pending-note"]').disabled, false);
  dom.window.close();
});

test("toque no X das notas fecha uma vez e consome o clique atrasado do iPhone", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const initial = signedInState({ pendingNotes: { rows: [{ id: "13", label: "13 - Terceiro" }] } });
  let closes = 0;
  view.on("dismiss-pending-notes", () => { closes++; view.render({ ...initial, pendingNotes: null }); });
  view.render(initial);
  const close = root.querySelector('[data-action="dismiss-pending-notes"]');
  for (const type of ["pointerdown", "pointerup"]) {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, { isPrimary: { value: true }, pointerType: { value: "touch" } });
    close.dispatchEvent(event);
  }
  close.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, detail: 1 }));
  assert.equal(closes, 1);
  assert.equal(root.querySelector('[data-pending-notes-dialog]'), null);
  view.destroy();
  dom.window.close();
});

test("clique sintético tardio do X não aciona o menu que ficou sob o popup", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  const state = signedInState({
    pendingNotes: { rows: [{ id: "13", label: "13 - Terceiro" }] },
    messages: [{ id: "menu", role: "assistant", type: "poll", question: "ESCOLHA", options: [
      { id: "group_supplies", reply: "group_supplies", label: "SUPRIMENTOS" },
    ] }],
  });
  view.on("dismiss-pending-notes", () => {
    commands.push("dismiss");
    view.render({ ...state, pendingNotes: null });
  });
  view.on("select-reply", command => commands.push(command.replyId));
  view.render(state);
  const pointer = type => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, { isPrimary: { value: true }, pointerType: { value: "touch" }, pointerId: { value: 7 } });
    return event;
  };
  const close = root.querySelector('[data-action="dismiss-pending-notes"]');
  close.dispatchEvent(pointer("pointerdown"));
  close.dispatchEvent(pointer("pointerup"));
  assert.deepEqual(commands, ["dismiss"]);
  const originalNow = Date.now;
  try {
    Date.now = () => originalNow() + 1_000;
    root.querySelector('[data-reply-id="group_supplies"]').dispatchEvent(
      new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
    );
  } finally {
    Date.now = originalNow;
  }
  assert.deepEqual(commands, ["dismiss"]);
  const next = root.querySelector('[data-reply-id="group_supplies"]');
  next.dispatchEvent(pointer("pointerdown"));
  next.dispatchEvent(pointer("pointerup"));
  assert.deepEqual(commands, ["dismiss", "group_supplies"]);
  view.destroy();
  dom.window.close();
});

test("exibe um check de baixa antes da seta e associa a ação ao pagamento correto", () => {
  const markup = renderChatMarkup(signedInState({
    pendingProvisions: {
      due: true,
      rows: [{ id: "306", supplier: "DIBRITA", dueDate: "23/09/2026" }],
    },
    pendingProvisionAttachments: { 306: { status: "available", items: [] } },
  }));
  const dom = new JSDOM(markup);
  const check = dom.window.document.querySelector('[data-action="settle-pending-provision"]');
  const arrow = dom.window.document.querySelector('[data-action="toggle-pending-provision-attachments"]');

  assert.ok(check);
  assert.equal(check.dataset.paymentId, "306");
  assert.match(check.getAttribute("aria-label"), /DIBRITA/);
  assert.ok(check.compareDocumentPosition(arrow) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(commandFromTarget(check).type, "settle-pending-provision");
  assert.equal(commandFromTarget(check).paymentId, "306");
  dom.window.close();

  const busyDom = new JSDOM(renderChatMarkup(signedInState({
    pendingProvisions: { due: true, rows: [{ id: "306" }, { id: "307" }] },
    pendingProvisionSettlementPaymentId: "306",
  })));
  const checks = [...busyDom.window.document.querySelectorAll('[data-action="settle-pending-provision"]')];
  assert.equal(checks.length, 2);
  assert.ok(checks.every(button => button.disabled), "não deve permitir iniciar outro pagamento durante a baixa");
  busyDom.window.close();
});

test("Vincular fica logo abaixo do check do descritivo e confirma somente o lançamento conferido", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  const snapshot = { due: true, rows: [
    { id: '21', sourceKind: 'provision-description', supplier: 'Fornecedor teste', dueDate: '2026-11-10' },
    { id: '22', supplier: 'Provisão avulsa', dueDate: '2026-11-10' },
  ] };
  const calls = [];
  for (const type of ['open-pending-provision-link', 'lookup-pending-provision-launch', 'confirm-pending-provision-link']) {
    view.on(type, command => calls.push(command));
  }
  view.render(signedInState({ pendingProvisions: snapshot }));
  const button = root.querySelector('[data-action="open-pending-provision-link"]');
  assert.equal(root.querySelectorAll('[data-action="open-pending-provision-link"]').length, 1);
  assert.equal(button.textContent, 'Vincular');
  assert.equal(button.previousElementSibling.dataset.action, 'settle-pending-provision');
  assert.equal(button.nextElementSibling.dataset.action, 'request-pending-provision-deletion');
  button.click();
  assert.equal(calls[0].paymentId, '21');

  const link = { id: '21', status: 'entry', launchId: '', supplier: 'Fornecedor teste' };
  view.render(signedInState({ pendingProvisions: snapshot, pendingProvisionLink: link }));
  root.querySelector('#pending-provision-launch-id').value = '81';
  view.render(signedInState({ pendingProvisions: snapshot, pendingProvisionLink: link, pendingProvisionAttachmentRevision: 1 }));
  assert.equal(root.querySelector('#pending-provision-launch-id').value, '81');
  root.querySelector('[data-action="lookup-pending-provision-launch"]').click();
  assert.equal(calls[1].value, '81');

  const preview = { launch: { id: '81', supplier: 'Fornecedor teste', total: 300, paidDate: '2026-11-09' },
    children: [{ id: '41', product: 'Contabilidade', total: 300 }, { id: '42', product: 'Outro', total: 100 }] };
  view.render(signedInState({ pendingProvisions: snapshot, pendingProvisionLink: { ...link, status: 'ready', launchId: '81', preview } }));
  assert.match(root.querySelector('[data-pending-provision-link-dialog]').textContent, /Pago em 09\/11\/2026/);
  root.querySelector('[data-action="confirm-pending-provision-link"]').click();
  assert.equal(calls.length, 2);
  root.querySelector('#pending-provision-link-child').value = '41';
  root.querySelector('[data-action="confirm-pending-provision-link"]').click();
  assert.equal(calls[2].value, '41');

  root.querySelector('#pending-provision-launch-id').value = '82';
  root.querySelector('[data-action="confirm-pending-provision-link"]').click();
  assert.equal(calls[3].type, 'lookup-pending-provision-launch');
  assert.equal(calls[3].value, '82');
  view.destroy();
  dom.window.close();
});

test("oferece lápis de edição de vencimento antes do check da provisão", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({
    pendingProvisions: { due: true, rows: [{ id: "306", supplier: "DIBRITA", dueDate: "2026-09-23T03:00:00Z" }] },
    pendingProvisionAttachments: { 306: { status: "empty", items: [] } },
  })));
  const root = dom.window.document;
  const edit = root.querySelector('[data-action="edit-pending-provision-due-date"]');
  const check = root.querySelector('[data-action="settle-pending-provision"]');
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const editRule = css.match(/\.chat-pending-provision__edit--due-date\s*\{([^}]*)\}/)?.[1] || "";
  const editFontSize = Number(editRule.match(/font-size:\s*([\d.]+)rem/)?.[1]);

  assert.ok(edit);
  assert.ok(edit.classList.contains("chat-pending-provision__edit--due-date"));
  assert.equal(edit.dataset.paymentId, "306");
  assert.equal(edit.textContent, "✏️");
  assert.ok(editFontSize > 1.25, "o lápis deve ficar maior que o ícone anterior");
  assert.match(edit.getAttribute("aria-label"), /DIBRITA/);
  assert.ok(edit.compareDocumentPosition(check) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  dom.window.close();
});

test("tela de vencimento preenche calendário e envia DD/MM/AAAA para o pagamento correto", async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("save-pending-provision-due-date", command => commands.push(command));
  view.render(signedInState({
    pendingProvisions: { due: true, rows: [{ id: "306", supplier: "DIBRITA", dueDate: "2026-09-23T03:00:00Z" }] },
    pendingProvisionDateEditPaymentId: "306",
    pendingProvisionDateEditValue: "23/09/2026",
  }));

  const input = root.querySelector('[data-role="pending-provision-due-date"]');
  assert.equal(input.type, "date");
  assert.equal(input.value, "2026-09-23");
  input.value = "2026-10-24";
  input.dispatchEvent(new dom.window.InputEvent("input", { bubbles: true, inputType: "insertText" }));
  assert.equal(input.value, "2026-10-24");
  const save = root.querySelector('[data-action="save-pending-provision-due-date"]');
  save.click();
  assert.deepEqual(commands, [], "first submit only opens review");
  await confirmPendingEdit(root);
  assert.deepEqual(commands.map(({ paymentId, value }) => ({ paymentId, value })), [
    { paymentId: "306", value: "24/10/2026" },
  ]);
  view.destroy();
  dom.window.close();
});

test("popup consulta e encaminha anexos existentes e oferece bandeja abaixo deles", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("open-pending-provision-attachment", command => commands.push(command));
  view.on("share-pending-provision-attachment", command => commands.push(command));
  view.render(signedInState({
    pendingProvisions: { due: true, rows: [{ id: "306", supplier: "DIBRITA" }] },
    pendingProvisionAttachments: { 306: { status: "available", items: [{ fileName: "existente.pdf", mimeType: "application/pdf", size: 2048 }] } },
    pendingProvisionExpandedPaymentId: "306",
    pendingProvisionUploads: { 306: { items: [{ fileName: "novo.pdf", size: 8, status: "ready" }], busy: false } },
  }));

  assert.equal(root.querySelectorAll(".chat-pending-provision__attachments > li").length, 1);
  assert.ok(root.querySelector('[data-action="choose-pending-provision-attachment-source"]'));
  assert.ok(root.querySelector('[data-action="send-pending-provision-attachments"]'));
  assert.ok(root.querySelector(".chat-pending-provision__upload-queue"));
  assert.match(root.textContent, /novo\.pdf/);
  root.querySelector('[data-action="open-pending-provision-attachment"]').click();
  root.querySelector('[data-action="share-pending-provision-attachment"]').click();
  assert.deepEqual(commands.map(command => command.type), [
    "open-pending-provision-attachment", "share-pending-provision-attachment",
  ]);
  assert.ok(commands.every(command => command.paymentId === "306" && command.fileName === "existente.pdf"));
  view.destroy();
  dom.window.close();
});

test("fila com conflito aparece para permitir remoção sem reenviar nomes repetidos", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    pendingProvisions: { due: true, rows: [{ id: "306", supplier: "DIBRITA" }] },
    pendingProvisionAttachments: { 306: { status: "available", items: [{ fileName: "existente.pdf", size: 10 }] } },
    pendingProvisionExpandedPaymentId: "306",
    pendingProvisionUploads: { 306: {
      items: [{ fileName: "existente.pdf", size: 10, status: "conflict" }],
      busy: false, error: "Um arquivo com esse nome já existe.",
    } },
  }));
  assert.equal(root.querySelector('[data-action="send-pending-provision-attachments"]').disabled, true);
  assert.match(root.textContent, /Nome repetido|já existe/i);
  assert.ok(root.querySelector('[data-action="open-pending-provision-attachment"]'));
  view.destroy();
  dom.window.close();
});

test("atualiza o estado desabilitado dos checks sem exigir uma mudança na conversa", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    pendingProvisions: { due: true, rows: [{ id: "306", supplier: "DIBRITA" }] },
  });
  view.render(state);
  assert.equal(root.querySelector('[data-action="settle-pending-provision"]').disabled, false);

  view.render({ ...state, pendingProvisionSettlementPaymentId: "306" });

  assert.equal(root.querySelector('[data-action="settle-pending-provision"]').disabled, true);
  view.destroy();
  dom.window.close();
});

test("X dispensa provisões e engrenagem abre lembrete no início do toque do iPhone", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let dismissRequests = 0;
  let reminderRequests = 0;
  const reminderState = signedInState({
    pendingProvisions: { due: true, rows: [{ supplier: "Fornecedor A" }] },
    pendingProvisionReminderOpen: true,
  });
  view.on("dismiss-pending-provisions", () => {
    dismissRequests += 1;
    view.render(signedInState());
  });
  view.on("close-pending-provisions", () => {
    reminderRequests += 1;
    view.render(reminderState);
  });
  view.render(signedInState({
    pendingProvisions: {
      due: true,
      rows: [{ supplier: "Fornecedor A", dueDate: "18/09/2026" }],
    },
  }));

  const tap = element => {
    const touchStart = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperties(touchStart, {
      isPrimary: { value: true },
      pointerType: { value: "touch" },
    });
    element.dispatchEvent(touchStart);

    const touchEnd = new dom.window.Event("pointerup", { bubbles: true, cancelable: true });
    Object.defineProperties(touchEnd, {
      isPrimary: { value: true },
      pointerType: { value: "touch" },
    });
    element.dispatchEvent(touchEnd);
  };

  const close = root.querySelector('[data-action="dismiss-pending-provisions"]');
  assert.ok(close);
  tap(close);
  assert.equal(dismissRequests, 1);
  assert.equal(reminderRequests, 0);
  assert.equal(root.querySelector("[data-pending-provisions-dialog]"), null);

  view.render(signedInState({ pendingProvisions: { due: true, rows: [{ supplier: "Fornecedor A" }] } }));
  const settings = root.querySelector('[data-action="close-pending-provisions"]');
  assert.ok(settings);
  tap(settings);

  assert.equal(reminderRequests, 1);
  assert.ok(root.querySelector('[data-action="pending-provisions-reminder-choice"][data-value="2h"]'));
  dom.window.close();
});

test("ações dos botões só respondem ao toque sem arraste e não duplicam no click tardio", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("select-reply", command => commands.push(command));
  view.render(signedInState({
    messages: [{
      id: "first-touch-choice",
      role: "assistant",
      type: "poll",
      question: "ESCOLHA UMA OPÇÃO",
      options: [{ id: "yes", reply: "yes", label: "SIM" }],
    }],
  }));

  const button = root.querySelector('[data-action="select-reply"]');
  const touchStart = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  Object.defineProperties(touchStart, {
    isPrimary: { value: true },
    pointerType: { value: "touch" },
  });
  button.dispatchEvent(touchStart);

  assert.deepEqual(commands, []);

  const touchEnd = new dom.window.Event("pointerup", { bubbles: true, cancelable: true });
  Object.defineProperties(touchEnd, {
    isPrimary: { value: true },
    pointerType: { value: "touch" },
  });
  button.dispatchEvent(touchEnd);
  button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.equal(commands.length, 1, "o click sintético posterior não pode enviar a mesma ação novamente");
  dom.window.close();
});

test("rolar a lista sobre um botão não seleciona a opção tocada", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("select-reply", command => commands.push(command));
  view.render(signedInState({
    messages: [{
      id: "scroll-over-choice",
      role: "assistant",
      type: "poll",
      question: "ESCOLHA UMA OPÇÃO",
      options: [{ id: "yes", reply: "yes", label: "SIM" }],
    }],
  }));

  const pointer = (type, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 80,
      clientY,
      pointerId: 12,
      pointerType: "touch",
      isPrimary: true,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };
  const button = root.querySelector('[data-action="select-reply"]');
  button.dispatchEvent(pointer("pointerdown", 40));
  root.dispatchEvent(pointer("pointermove", 160));
  root.dispatchEvent(pointer("pointerup", 160));
  button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));

  assert.deepEqual(commands, []);

  const touchEvent = (type, clientY, target = root) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", {
      value: type === "touchend" ? [] : [{ identifier: 2, clientX: 80, clientY }],
      configurable: true,
    });
    Object.defineProperty(event, "changedTouches", {
      value: [{ identifier: 2, clientX: 80, clientY }],
      configurable: true,
    });
    target.dispatchEvent(event);
  };
  touchEvent("touchstart", 40, button);
  touchEvent("touchmove", 160);
  touchEvent("touchend", 160);
  assert.deepEqual(commands, [], "a sequência touch também deve cancelar a seleção durante a rolagem");

  view.destroy();
  dom.window.close();
});

test("toque usa a coordenada visual atual e não o alvo antigo informado pela WebView", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("select-reply", command => commands.push(command));
  view.render(signedInState({
    messages: [{
      id: "stale-touch-target",
      role: "assistant",
      type: "poll",
      question: "PODE SUBMETER ESTA PROVISÃO?",
      options: [
        { id: "yes", reply: "yes", label: "SIM" },
        { id: "edit", reply: "edit", label: "EDITAR" },
      ],
    }],
  }));

  const yes = root.querySelector('[data-reply-id="yes"]');
  const edit = root.querySelector('[data-reply-id="edit"]');
  const emptyArea = root.querySelector(".chat-message");
  yes.getBoundingClientRect = () => ({ left: 20, right: 320, top: 100, bottom: 160, width: 300, height: 60 });
  edit.getBoundingClientRect = () => ({ left: 20, right: 320, top: 170, bottom: 230, width: 300, height: 60 });
  dom.window.document.elementFromPoint = (_x, y) => y >= 100 && y <= 160 ? edit : emptyArea;

  const stalePointerDown = y => {
    const event = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 100,
      clientY: y,
      pointerId: 7,
      pointerType: "touch",
      isPrimary: true,
    })) Object.defineProperty(event, key, { value, configurable: true });
    edit.dispatchEvent(event);
  };

  stalePointerDown(130);
  const stalePointerUp = new dom.window.Event("pointerup", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ clientX: 100, clientY: 130, pointerId: 7, pointerType: "touch", isPrimary: true })) {
    Object.defineProperty(stalePointerUp, key, { value, configurable: true });
  }
  edit.dispatchEvent(stalePointerUp);
  assert.deepEqual(
    commands.map(command => command.replyId),
    ["yes"],
    "a opção sob a coordenada visível deve prevalecer sobre a região antiga da WebView",
  );

  stalePointerDown(40);
  edit.dispatchEvent(new dom.window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 40,
    detail: 1,
  }));
  assert.deepEqual(
    commands.map(command => command.replyId),
    ["yes"],
    "uma área visualmente vazia nunca pode reutilizar o alvo antigo de um botão",
  );

  view.destroy();
  dom.window.close();
});

test("área vazia de um modal não aciona botão coberto pelo popup", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("select-reply", command => commands.push(command));
  view.render(signedInState({
    messages: [{
      id: "covered-choice",
      role: "assistant",
      type: "poll",
      question: "ESCOLHA",
      options: [{ id: "covered", reply: "covered", label: "BOTÃO COBERTO" }],
    }],
  }));

  const covered = root.querySelector('[data-reply-id="covered"]');
  covered.getBoundingClientRect = () => ({ left: 20, right: 320, top: 100, bottom: 160, width: 300, height: 60 });
  const backdrop = dom.window.document.createElement("div");
  backdrop.dataset.popupBackdrop = "true";
  const dialog = dom.window.document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.getBoundingClientRect = () => ({ left: 40, right: 300, top: 80, bottom: 220, width: 260, height: 140 });
  backdrop.append(dialog);
  root.append(backdrop);
  dom.window.document.elementFromPoint = () => covered;

  const stalePointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    clientX: 100,
    clientY: 130,
    pointerId: 8,
    pointerType: "touch",
    isPrimary: true,
  })) Object.defineProperty(stalePointerDown, key, { value, configurable: true });
  covered.dispatchEvent(stalePointerDown);

  assert.deepEqual(commands, [], "o conteúdo visível do modal deve bloquear controles que estão atrás dele");
  view.destroy();
  dom.window.close();
});

test("alvo antigo do backdrop não fecha o modal quando a coordenada está dentro do diálogo", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let closes = 0;
  view.on("test-popup-close", () => { closes += 1; });
  view.render(signedInState());

  const backdrop = dom.window.document.createElement("div");
  backdrop.dataset.popupBackdrop = "true";
  backdrop.dataset.popupCloseAction = "test-popup-close";
  const dialog = dom.window.document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.getBoundingClientRect = () => ({ left: 40, right: 300, top: 80, bottom: 220, width: 260, height: 140 });
  backdrop.append(dialog);
  root.append(backdrop);
  dom.window.document.elementFromPoint = () => backdrop;

  backdrop.dispatchEvent(new dom.window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 130,
    detail: 1,
  }));

  assert.equal(closes, 0, "o hit-test antigo do backdrop não pode atravessar a área atual do diálogo");
  view.destroy();
  dom.window.close();
});

test("modal com maior z-index recebe o toque mesmo quando outro aparece depois no DOM", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let upperActions = 0;
  view.on("test-upper-action", () => { upperActions += 1; });
  view.render(signedInState());

  const upperBackdrop = dom.window.document.createElement("div");
  upperBackdrop.style.zIndex = "30";
  const upperDialog = dom.window.document.createElement("div");
  upperDialog.setAttribute("role", "dialog");
  upperDialog.setAttribute("aria-modal", "true");
  const upperButton = dom.window.document.createElement("button");
  upperButton.dataset.action = "test-upper-action";
  upperButton.getBoundingClientRect = () => ({ left: 20, right: 320, top: 100, bottom: 160, width: 300, height: 60 });
  upperDialog.append(upperButton);
  upperBackdrop.append(upperDialog);
  root.append(upperBackdrop);

  const lowerBackdrop = dom.window.document.createElement("div");
  lowerBackdrop.style.zIndex = "20";
  const lowerDialog = dom.window.document.createElement("div");
  lowerDialog.setAttribute("role", "dialog");
  lowerDialog.setAttribute("aria-modal", "true");
  lowerBackdrop.append(lowerDialog);
  root.append(lowerBackdrop);
  dom.window.document.elementFromPoint = () => upperButton;

  const pointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    clientX: 100,
    clientY: 130,
    pointerId: 11,
    pointerType: "touch",
    isPrimary: true,
  })) Object.defineProperty(pointerDown, key, { value, configurable: true });
  upperButton.dispatchEvent(pointerDown);

  const pointerUp = new dom.window.Event("pointerup", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    clientX: 100,
    clientY: 130,
    pointerId: 11,
    pointerType: "touch",
    isPrimary: true,
  })) Object.defineProperty(pointerUp, key, { value, configurable: true });
  upperButton.dispatchEvent(pointerUp);

  assert.equal(upperActions, 1, "a ordem DOM não pode bloquear o modal visualmente superior");
  view.destroy();
  dom.window.close();
});

test("click sintético do iPhone não aciona o botão novo renderizado sob o dedo", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  const stateWithChoice = (id, label) => signedInState({
    messages: [{
      id: `choice-${id}`,
      role: "assistant",
      type: "poll",
      question: "ESCOLHA UMA OPÇÃO",
      options: [{ id, reply: id, label }],
    }],
  });
  view.on("select-reply", command => {
    commands.push(command);
    if (command.replyId === "first") view.render(stateWithChoice("second", "SEGUNDO"));
  });
  view.render(stateWithChoice("first", "PRIMEIRO"));

  const first = root.querySelector('[data-reply-id="first"]');
  const pointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  Object.defineProperties(pointerDown, {
    isPrimary: { value: true },
    pointerType: { value: "touch" },
    pointerId: { value: 7 },
  });
  first.dispatchEvent(pointerDown);
  const pointerUp = new dom.window.Event("pointerup", { bubbles: true, cancelable: true });
  Object.defineProperties(pointerUp, {
    isPrimary: { value: true },
    pointerType: { value: "touch" },
    pointerId: { value: 7 },
  });
  first.dispatchEvent(pointerUp);
  assert.deepEqual(commands.map(command => command.replyId), ["first"]);

  const replacement = root.querySelector('[data-reply-id="second"]');
  replacement.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));

  assert.deepEqual(
    commands.map(command => command.replyId),
    ["first"],
    "o click final do mesmo toque deve ser consumido mesmo após a tela mudar",
  );
  view.destroy();
  dom.window.close();
});

test("anexo e resumo só abrem depois que o dedo é retirado", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("open-file", command => commands.push(command));
  view.on("show-summary", command => commands.push(command));
  view.render(signedInState({
    activeFlow: { id: "expenses", title: "GASTOS PESSOAIS" },
    attachments: [{ id: "receipt", fileName: "recibo.pdf", mimeType: "application/pdf", size: 2300 }],
  }));

  const pointer = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 40,
      clientY: 100,
      pointerId: 7,
      pointerType: "touch",
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  const attachment = root.querySelector('[data-action="open-file"]');
  attachment.dispatchEvent(pointer("pointerdown"));
  assert.equal(commands.length, 0, "encostar no anexo não pode abri-lo");
  attachment.dispatchEvent(pointer("pointerup"));
  attachment.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(commands, [{ type: "open-file", fileId: "receipt" }]);

  commands.length = 0;
  const summary = root.querySelector('[data-action="show-summary"]');
  summary.dispatchEvent(pointer("pointerdown", { pointerId: 8 }));
  assert.equal(commands.length, 0, "encostar no resumo não pode abri-lo");
  summary.dispatchEvent(pointer("pointerup", { pointerId: 8 }));
  summary.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(commands, [{ type: "show-summary" }]);

  view.destroy();
  dom.window.close();
});

test("arrastar sobre anexo ou prévia de resumo cancela a abertura", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("open-file", command => commands.push(command));
  view.on("open-media", command => commands.push(command));
  view.render(signedInState({
    attachments: [{ id: "receipt", fileName: "recibo.pdf", mimeType: "application/pdf", size: 2300 }],
    messages: [{
      id: "summary-image",
      role: "assistant",
      type: "image",
      fileName: "resumo.png",
      mediaUrl: "/api/portal-media/summary",
    }],
  }));

  const pointer = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 40,
      clientY: 100,
      pointerId: 9,
      pointerType: "touch",
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  for (const target of [
    root.querySelector('[data-action="open-file"]'),
    root.querySelector('[data-action="open-media"]'),
  ]) {
    target.dispatchEvent(pointer("pointerdown"));
    target.dispatchEvent(pointer("pointermove", { clientY: 128 }));
    target.dispatchEvent(pointer("pointerup", { clientY: 128 }));
    target.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  }

  const cancelledAttachment = root.querySelector('[data-action="open-file"]');
  cancelledAttachment.dispatchEvent(pointer("pointerdown", { pointerId: 10 }));
  cancelledAttachment.dispatchEvent(pointer("pointercancel", { pointerId: 10 }));
  cancelledAttachment.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));

  assert.deepEqual(commands, [], "a rolagem ou o cancelamento do toque não pode abrir o item tocado");

  cancelledAttachment.dispatchEvent(pointer("pointerdown", { pointerId: 11 }));
  cancelledAttachment.dispatchEvent(pointer("pointerup", { pointerId: 11 }));
  cancelledAttachment.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(commands, [{ type: "open-file", fileId: "receipt" }],
    "um novo toque intencional deve funcionar logo depois da rolagem");
  view.destroy();
  dom.window.close();
});

test("arrastar de um anexo até outro consome o clique sintético no segundo arquivo", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("open-file", command => commands.push(command));
  view.render(signedInState({
    attachments: [
      { id: "first", fileName: "primeiro.pdf", mimeType: "application/pdf", size: 2300 },
      { id: "second", fileName: "segundo.pdf", mimeType: "application/pdf", size: 2400 },
    ],
  }));

  const first = root.querySelector('[data-file-id="first"]');
  const second = root.querySelector('[data-file-id="second"]');
  first.getBoundingClientRect = () => ({ left: 20, right: 320, top: 80, bottom: 140, width: 300, height: 60 });
  second.getBoundingClientRect = () => ({ left: 20, right: 320, top: 180, bottom: 240, width: 300, height: 60 });
  dom.window.document.elementFromPoint = (_x, y) => y >= 180 ? second : first;
  const pointer = (type, y, buttons = 1) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 100,
      clientY: y,
      pointerId: 9,
      pointerType: "touch",
      buttons,
      isPrimary: true,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  first.dispatchEvent(pointer("pointerdown", 110));
  first.dispatchEvent(pointer("pointermove", 210));
  first.dispatchEvent(pointer("pointerup", 210, 0));
  second.dispatchEvent(new dom.window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 210,
    detail: 1,
  }));

  assert.deepEqual(commands, [], "terminar o arraste sobre outro anexo não pode abri-lo");

  second.dispatchEvent(pointer("pointerdown", 210));
  second.dispatchEvent(pointer("pointerup", 210, 0));
  second.dispatchEvent(new dom.window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 210,
    detail: 1,
  }));
  assert.deepEqual(
    commands,
    [{ type: "open-file", fileId: "second" }],
    "um novo pointerdown deve liberar a supressão e aceitar o toque deliberado seguinte",
  );
  view.destroy();
  dom.window.close();
});

test("reduz a tipografia da lista de presenças pendentes e acomoda nomes longos", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "pending-attendance-records",
      role: "assistant",
      type: "poll",
      presentation: "accordion",
      question: "PRESENÇAS PENDENTES",
      options: [{ id: "1985", label: "1985 - JOSÉ GERALDO DOS SANTOS", reply: "1985" }],
    }],
  }));

  assert.match(markup, /chat-choice-card--pending-attendance/);
  assert.match(markup, /1985 - JOSÉ GERALDO DOS SANTOS/);
});

for (const presentation of [undefined, "attendance_supplier_sync"]) {
  test(`replicação usa checkbox sem esconder linhas e submete somente marcados (${presentation})`, t => {
    const dom = new JSDOM('<main id="app"></main>');
    const root = dom.window.document.querySelector("#app");
    const view = createChatView(root);
    t.after(() => { view.destroy(); dom.window.close(); });
    const replies = [];
    view.on("select-reply", command => replies.push(command.replyId));
    view.render(signedInState({ messages: [{
      id: "sync-others", role: "assistant", type: "poll", presentation,
      question: "DESEJA ALTERAR ESTES DADOS EM OUTROS FORNECEDORES COM PRESENÇA NO MESMO DIA?",
      options: [
        { id: "choice:sincronizar_atividade_fornecedor_presenca:supplier_sync_none", label: "🚫 NÃO ALTERAR NENHUM" },
        { id: "choice:sincronizar_atividade_fornecedor_presenca:supplier_sync_target:2227", label: "2227 - JOSÉ" },
        { id: "choice:sincronizar_atividade_fornecedor_presenca:supplier_sync_target:2228", label: "2228 - CLEITON" },
        { id: "choice:sincronizar_atividade_fornecedor_presenca:finish_supplier_sync", label: "✅ SUBMETER" },
        { id: "attendance_close_demonstrative", label: "🏁 ENCERRAR UM IDDESCRITIVOETAPA" },
      ],
    }] }));
    assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]').length, 2);
    assert.equal(root.querySelectorAll('[data-action="attendance-select-proceed"]').length, 1);
    assert.equal(root.querySelector('[data-action="attendance-select-proceed"]').textContent, "SUBMETER");
    root.querySelector('[data-action="attendance-select-all"]').click();
    root.querySelector('input[data-reply-id="2228"]').click();
    assert.equal(root.querySelectorAll('.chat-attendance-select__row').length, 2);
    assert.deepEqual(replies, [], "marcar/desmarcar não deve enviar ou ocultar itens");
    root.querySelector('[data-action="attendance-select-proceed"]').click();
    assert.deepEqual(replies, ["supplier_sync_batch:2227"]);
    root.querySelector('[data-action="attendance-select-all"]').click();
    root.querySelector('[data-action="attendance-select-all"]').click();
    assert.equal(root.querySelector('[data-action="attendance-select-proceed"]').disabled, true);
    root.querySelector('button[data-reply-id$="supplier_sync_none"]').click();
    assert.equal(replies.at(-1), "choice:sincronizar_atividade_fornecedor_presenca:supplier_sync_none");
  });
}

test("replicação mantém seleção ao filtrar e bloqueia histórico, ocupação e itens indisponíveis", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  const poll = { id: "sync-current", role: "assistant", type: "poll", presentation: "attendance_supplier_sync", databaseFilter: true, databaseFilterKey: "sincronizar_atividade_fornecedor_presenca",
    question: "DESEJA ALTERAR EM OUTROS FORNECEDORES? CASO DESEJE FILTRAR, DIGITE UM TEXTO.", options: [
      { id: "supplier_sync_target:2227", label: "2227 - JOSÉ" },
      { id: "supplier_sync_target:2228", label: "2228 - CLEITON" },
      { id: "supplier_sync_target:2229", label: "2229 - INDISPONÍVEL", disabled: true },
    ] };
  const state = signedInState({ messages: [poll] });
  view.render(state);
  root.querySelector('.chat-attendance-select__label').click();
  assert.equal(root.querySelector('input[data-reply-id="2227"]').checked, true);
  assert.deepEqual(replies, []);
  view.render({ ...state, draft: "CLEITON" });
  assert.equal(root.querySelectorAll('.chat-attendance-select__row').length, 1);
  assert.equal(root.querySelector('input[data-reply-id="2227"]'), null);
  assert.match(root.textContent, /SUBMETER \(1\)/);
  view.render({ ...state, draft: "", activeText: { id: "busy" } });
  assert.equal(root.querySelector('input[data-reply-id="2227"]').checked, true);
  assert.equal(root.querySelector('[data-action="attendance-select-proceed"]').disabled, true);
  view.render(state);
  root.querySelector('[data-action="attendance-select-all"]').click();
  assert.equal(root.querySelector('input[data-reply-id="2229"]').checked, false);
  root.querySelector('[data-action="attendance-select-proceed"]').click();
  assert.deepEqual(replies, ["supplier_sync_batch:2227,2228"]);
  view.render(signedInState({ messages: [poll, { ...poll, id: "sync-next" }] }));
  assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked').length, 0);
  assert.equal(root.querySelector('input[data-reply-id="2227"]').disabled, true);
});

test("confirmação de fornecedores mostra todas as linhas com dados e presença, sem truncar o lote", () => {
  const rows = Array.from({ length: 25 }, (_, index) => [
    { label: "ID PRESENÇA", value: String(3000 + index) },
    { label: "DATA", value: "12/10/2026" },
    { label: "FORNECEDOR", value: `FORNECEDOR ${index + 1}` },
    { label: "IDDESCRITIVOETAPA", value: "127" },
    { label: "ATIVIDADE EXECUTADA", value: "FUNDAÇÃO EM TUBULÃO" },
    { label: "PRESENÇA", value: "PRESENTE", tone: "present" },
  ]);
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "confirm-all", role: "assistant", type: "poll", question: "CONFIRMA A POSTAGEM DE TODAS ESTAS PRESENÇAS?",
    detail_table: { kind: "presence", title: "DADOS DAS PRESENÇAS", rows },
    options: [{ id: "confirm_yes", label: "SIM" }, { id: "confirm_edit", label: "EDITAR" }, { id: "confirm_cancel", label: "CANCELAR" }],
  }] })));
  try {
    const rendered = dom.window.document.querySelectorAll('.chat-presence-table-row');
    assert.equal(rendered.length, 25);
    for (let index = 0; index < rendered.length; index += 1) {
      assert.ok(rendered[index].textContent.includes(`FORNECEDOR ${index + 1}`));
      assert.equal(rendered[index].querySelectorAll('.chat-presence-table-cell').length, 5);
      assert.ok(!rendered[index].textContent.includes(String(3000 + index)), "ID da presença não ocupa espaço no resumo");
      assert.ok(rendered[index].textContent.includes("12/10/2026"));
      assert.ok(rendered[index].textContent.includes("FUNDAÇÃO EM TUBULÃO"));
      assert.equal(rendered[index].querySelector('.chat-presence-table-cell--present b').textContent, "PRESENTE");
    }
    assert.equal(dom.window.document.querySelectorAll('button[data-reply-id="confirm_yes"]').length, 1);
  } finally { dom.window.close(); }
});

for (const presentation of ["accordion", "attendance_multi_select"]) {
  test(`Pendências permite selecionar presenças e prosseguir sem selecionar o controle de datas (${presentation})`, t => {
    const dom = new JSDOM('<main id="app"></main>');
    const root = dom.window.document.querySelector("#app");
    const view = createChatView(root);
    t.after(() => { view.destroy(); dom.window.close(); });
    const replies = [];
    view.on("select-reply", command => replies.push(command.replyId));
    view.render(signedInState({ messages: [{
      id: "pending-july", role: "assistant", type: "poll", presentation,
      question: "PRESENÇAS PENDENTES DE 31/07/2026",
      options: [
        { id: "pending_attendance_record:1814", reply: "pending_attendance_record:1814", label: "1814 - PRIMEIRO", rhidBadge: { status: 'present', minutes: 540 } },
        { id: "pending_attendance_record:1815", reply: "pending_attendance_record:1815", label: "1815 - SEGUNDO", rhidBadge: { status: 'present', minutes: 540 } },
        { id: "pending_attendance_other_date", reply: "pending_attendance_other_date", label: "📅 AVALIAR OUTRA DATA" },
      ],
    }] }));
    assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]').length, 2);
    assert.equal(root.querySelector('[data-action="attendance-select-proceed"]').disabled, true);
    root.querySelector('.chat-attendance-select__row button').click();
    assert.deepEqual(replies, ["pending_attendance_record:1814"]);
    replies.length = 0;
    root.querySelector('[data-action="attendance-select-all"]').click();
    assert.deepEqual([...root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked')].map(input => input.dataset.replyId), ["1814", "1815"]);
    root.querySelector('.chat-attendance-select__row button').click();
    assert.deepEqual(replies, [], "o botão individual não pode misturar-se com a seleção em lote");
    root.querySelector('[data-action="attendance-select-proceed"]').click();
    assert.deepEqual(replies, ["attendance_batch:1814,1815"]);
    root.querySelector('[data-action="attendance-select-all"]').click();
    assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked').length, 0);
    assert.equal(root.querySelector('[data-action="attendance-select-proceed"]').disabled, true);
    root.querySelector('button[data-reply-id="pending_attendance_other_date"]').click();
    assert.equal(replies.at(-1), "pending_attendance_other_date");
  });
}

for (const [date, minutes] of [
  ['2026-10-13', [510, 524, 570]],
  ['2026-10-15', [450, 480, 510]],
  ['2026-10-16', [450, 502, 510]],
]) {
  for (const action of ['checkbox', 'individual', 'todos']) {
    test(`${date}: ${action} aceita variações de até 30 minutos sem consultar ou gravar justificativa`, async t => {
      const dom = new JSDOM('<main id="app"></main>');
      const root = dom.window.document.querySelector('#app');
      const view = createChatView(root);
      t.after(() => { view.destroy(); dom.window.close(); });
      const reads = [], saves = [], replies = [];
      view.on('attendance-irregularity-read', async payload => { reads.push(payload); return ''; });
      view.on('attendance-irregularity-save', async payload => { saves.push(payload); });
      view.on('select-reply', payload => replies.push(payload.replyId));
      view.render(signedInState({ messages: [{ id: `tolerance-${date}-${action}`, role: 'assistant', type: 'poll',
        presentation: 'attendance_multi_select', question: 'VALIDAR PRESENÇAS', options: minutes.map((value, index) => ({
          id: `pending_attendance_record:${index + 1}`, label: `${index + 1} - Pessoa`,
          rhidBadge: { date, minutes: value, status: 'present', label: 'RHID' },
        })) }] }));
      if (action === 'todos') root.querySelector('[data-action="attendance-select-all"]').click();
      else for (const id of ['1', '2', '3']) {
        root.querySelector(action === 'checkbox'
          ? `input[data-reply-id="${id}"]`
          : `button[data-reply-id="pending_attendance_record:${id}"]`).click();
      }
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.equal(root.querySelector('[data-attendance-irregularity-dialog]'), null);
      assert.deepEqual(reads, []);
      assert.deepEqual(saves, []);
      if (action === 'individual') {
        assert.deepEqual(replies, ['pending_attendance_record:1', 'pending_attendance_record:2', 'pending_attendance_record:3']);
      } else {
        assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked').length, 3);
        root.querySelector('[data-action="attendance-select-proceed"]').click();
        assert.deepEqual(replies, ['attendance_batch:1,2,3']);
      }
    });
  }
}

test('presença com jornada irregular exige justificativa antes de entrar no lote', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'irregular-day', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [
      { id: 'pending_attendance_record:2249', label: '2249 - LUIZ', rhidBadge: {
        date: '2026-10-12', minutes: 509, status: 'inconsistent', label: '8h29',
        punches: { entry1: '07:00', exit1: '12:00', entry2: '13:00', exit2: '16:29' },
      } },
      { id: 'pending_attendance_record:2250', label: '2250 - ANA', rhidBadge: { date: '2026-10-12', minutes: 510, status: 'present', label: '8h30' } },
    ] };
  const state = signedInState({ messages: [poll] });
  const saves = [], replies = [];
  view.on('attendance-irregularity-save', async payload => { saves.push(payload); });
  view.on('select-reply', payload => replies.push(payload.replyId));
  view.render(state);
  root.querySelector('input[data-reply-id="2249"]').click();
  assert.equal(root.querySelector('input[data-reply-id="2249"]').checked, false);
  assert.match(root.querySelector('[data-attendance-irregularity-dialog]').textContent, /Por que ocorreu essa irregularidade/i);
  assert.match(root.querySelector('[data-attendance-irregularity-dialog]').textContent, /Jornada esperada: 8h30 a 9h30/);
  root.querySelector('[data-action="attendance-irregularity-cancel"]').click();
  assert.equal(root.querySelector('[data-attendance-irregularity-dialog]'), null);
  assert.equal(root.querySelector('input[data-reply-id="2249"]').checked, false);
  root.querySelector('input[data-reply-id="2249"]').click();
  const diagnosis = root.querySelector('.chat-attendance-irregularity__summary + .chat-attendance-irregularity__diagnosis strong');
  const preset = root.querySelector('[data-role="attendance-irregularity-preset"]');
  const reason = root.querySelector('[data-role="attendance-irregularity-reason"]');
  assert.equal(diagnosis.textContent, 'HORÁRIO A MENOR QUE O APONTADO');
  assert.equal(preset.labels[0].textContent, 'NADA A APONTAR');
  assert.equal(preset.checked, false);
  reason.value = 'Saída antecipada autorizada.';
  preset.click();
  assert.equal(reason.value, 'NADA A APONTAR');
  assert.equal(reason.readOnly, true);
  assert.deepEqual(saves, []);
  preset.click();
  assert.equal(reason.value, 'Saída antecipada autorizada.');
  assert.equal(reason.readOnly, false);
  root.querySelector('[data-action="attendance-irregularity-submit"]').click(); await confirmPendingEdit(root);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(saves.map(({ id, date, explanation }) => ({ id, date, explanation })),
    [{ id: '2249', date: '2026-10-12', explanation: 'Saída antecipada autorizada.' }]);
  assert.equal(root.querySelector('input[data-reply-id="2249"]').checked, true);
  assert.deepEqual(replies, [], 'marcar não define presença');
  root.querySelector('input[data-reply-id="2250"]').click();
  root.querySelector('[data-action="attendance-select-proceed"]').click();
  assert.deepEqual(replies, ['attendance_batch:2249,2250']);
});

for (const answer of ['sim', 'não', 'sem outros fornecedores']) {
  test(`reutilização da primeira justificativa do dia com resposta ${answer}`, async t => {
    const dom = new JSDOM('<main id="app"></main>');
    const root = dom.window.document.querySelector('#app'), view = createChatView(root);
    t.after(() => { view.destroy(); dom.window.close(); });
    const date = '2026-12-11', reason = 'Problema no registro da jornada';
    const saves = [], copies = [], replies = [], discards = [];
    view.on('attendance-irregularity-save', async command => {
      saves.push(command);
      return { batchAvailable: command.offerBatch === true };
    });
    view.on('attendance-irregularity-batch-preview', async () => answer === 'sem outros fornecedores' ? 0 : 2);
    view.on('attendance-irregularity-batch-apply', async payload => {
      copies.push(payload);
      return copies.length === 1 ? { savedCount: 1, skippedCount: 0, remaining: ['PESSOA BETA'] }
        : { savedCount: 1, skippedCount: 0, remaining: [] };
    });
    view.on('attendance-irregularity-batch-discard', payload => discards.push(payload.id));
    view.on('select-reply', payload => replies.push(payload.replyId));
    view.render(signedInState({ messages: [{ id: 'repeat-reason', role: 'assistant', type: 'poll',
      presentation: 'attendance_multi_select', question: 'VALIDAR PRESENÇAS',
      options: ['1', '2'].map(id => ({ id: `pending_attendance_record:${id}`, label: `${id} - Pessoa`,
        rhidBadge: { date, minutes: 511, status: 'present' } })),
    }] }));
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const submit = async () => {
      root.querySelector('[data-role="attendance-irregularity-reason"]').value = reason;
      root.querySelector('[data-action="attendance-irregularity-submit"]').click();
      await confirmPendingEdit(root);
      await settle();
    };

    root.querySelector('button[data-reply-id="pending_attendance_record:1"]').click();
    await submit();
    assert.deepEqual(saves, [{ id: '1', date, explanation: reason, offerBatch: true }]);
    assert.deepEqual(copies, []);
    if (answer === 'sem outros fornecedores') {
      assert.equal(root.querySelector('.chat-attendance-irregularity-batch'), null);
    } else {
      const batch = root.querySelector('.chat-attendance-irregularity-batch');
      assert.match(batch.textContent, /Aplicar a mesma justificativa a todos\?/);
      assert.match(batch.textContent, /2 outros fornecedores.*11\/12\/2026/);
      assert.ok(batch.textContent.includes(reason));
      assert.deepEqual(replies, []);
      const apply = () => root.querySelector('[data-action="attendance-irregularity-batch-apply"]');
      if (answer === 'sim') {
        apply().click();
        await settle();
        assert.match(root.querySelector('.chat-attendance-irregularity-batch').textContent, /Ainda falta gravar para PESSOA BETA/);
        assert.match(apply().textContent, /Tentar novamente/);
        apply().click();
        await settle();
        assert.deepEqual(copies, [{ id: '1', date }, { id: '1', date }]);
        assert.equal(saves.length, 1);
      } else {
        root.querySelector('[data-action="attendance-irregularity-batch-decline"]').click();
        assert.deepEqual(copies, []);
        assert.deepEqual(discards, ['1']);
        root.querySelector('input[data-reply-id="2"]').click();
        await submit();
        assert.deepEqual(saves[1], { id: '2', date, explanation: reason });
        assert.equal(root.querySelector('.chat-attendance-irregularity-batch'), null);
      }
    }
    assert.deepEqual(replies, ['pending_attendance_record:1']);
    assert.equal(root.querySelector('[data-attendance-irregularity-dialog]'), null);
  });
}

test('justificativa já gravada permite remarcar checkbox sem novo popup nem escrita', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'already-justified', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [{ id: 'pending_attendance_record:2262', label: '2262 - EDGAR',
      rhidBadge: { date: '2026-10-15', minutes: 578, status: 'present', label: '9h38' } }] };
  const reads = [], saves = [], replies = [];
  view.on('attendance-irregularity-read', async payload => { reads.push(payload); return 'Compensação registrada.'; });
  view.on('attendance-irregularity-save', async payload => { saves.push(payload); });
  view.on('select-reply', payload => replies.push(payload.replyId));
  view.render(signedInState({ messages: [poll] }));
  root.querySelector('input[data-reply-id="2262"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(root.querySelector('[data-attendance-irregularity-dialog]'), null);
  assert.equal(root.querySelector('input[data-reply-id="2262"]').checked, true);
  root.querySelector('input[data-reply-id="2262"]').click();
  root.querySelector('input[data-reply-id="2262"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(root.querySelector('input[data-reply-id="2262"]').checked, true);
  assert.equal(root.querySelector('[data-attendance-irregularity-dialog]'), null);
  assert.deepEqual(reads, [{ id: '2262', date: '2026-10-15' }, { id: '2262', date: '2026-10-15' }]);
  assert.deepEqual(saves, []);
  root.querySelector('[data-action="attendance-select-proceed"]').click();
  assert.deepEqual(replies, ['attendance_batch:2262']);
});

test('justificativa já gravada dispensa popup no botão individual e selecionar todos', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const badge = { date: '2026-10-15', minutes: 578, status: 'present', label: '9h38' };
  const poll = { id: 'already-justified-all', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [
      { id: 'pending_attendance_record:2262', label: '2262 - EDGAR', rhidBadge: badge },
      { id: 'pending_attendance_record:2263', label: '2263 - MAURICIO', rhidBadge: badge },
    ] };
  const replies = [];
  view.on('attendance-irregularity-read', async ({ id }) => id === '2262' ? 'Motivo salvo' : '');
  view.on('select-reply', payload => replies.push(payload.replyId));
  view.render(signedInState({ messages: [poll] }));
  root.querySelector('.chat-attendance-select__row button').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(root.querySelector('[data-attendance-irregularity-dialog]'), null);
  assert.deepEqual(replies, ['pending_attendance_record:2262']);
  root.querySelector('[data-action="attendance-select-all"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(root.querySelector('input[data-reply-id="2262"]').checked, true);
  assert.equal(root.querySelector('input[data-reply-id="2263"]').checked, false);
  assert.match(root.querySelector('[data-attendance-irregularity-dialog]').textContent, /2263 - MAURICIO/);
});

test('falha na consulta não solicita uma segunda justificativa e permite tentar novamente', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'lookup-failed', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [{ id: 'pending_attendance_record:2262', label: '2262 - EDGAR',
      rhidBadge: { date: '2026-10-15', minutes: 578, status: 'present', label: '9h38' } }] };
  let attempts = 0;
  const saves = [];
  view.on('attendance-irregularity-read', async () => {
    if (++attempts === 1) throw new Error('Consulta indisponível');
    return 'Justificativa já salva';
  });
  view.on('attendance-irregularity-save', async payload => saves.push(payload));
  view.render(signedInState({ messages: [poll] }));
  root.querySelector('input[data-reply-id="2262"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.match(root.querySelector('[data-attendance-irregularity-dialog]').textContent, /Consulta indisponível/);
  assert.equal(root.querySelector('[data-role="attendance-irregularity-reason"]'), null);
  assert.equal(root.querySelector('input[data-reply-id="2262"]').checked, false);
  root.querySelector('[data-action="attendance-irregularity-retry"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(root.querySelector('[data-attendance-irregularity-dialog]'), null);
  assert.equal(root.querySelector('input[data-reply-id="2262"]').checked, true);
  assert.equal(attempts, 2);
  assert.deepEqual(saves, []);
});

test('horários incompletos abrem o popup no checkbox e no botão do fornecedor', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'missing-punches', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [
      { id: 'pending_attendance_record:2266', label: '2266 - HELISON ROSA LUIS', rhidBadge: {
        date: '2026-10-16', minutes: 511, status: 'inconsistent', label: 'INCONSISTENTE',
        punches: { entry1: '06:52', exit1: null, entry2: null, exit2: null },
      } },
    ] };
  const saves = [], replies = [];
  view.on('attendance-irregularity-save', async payload => { saves.push(payload); });
  view.on('select-reply', payload => replies.push(payload.replyId));
  view.render(signedInState({ messages: [poll] }));
  root.querySelector('input[data-reply-id="2266"]').click();
  const missing = root.querySelectorAll('.chat-attendance-irregularity__summary + .chat-attendance-irregularity__diagnosis strong.chat-attendance-irregularity__missing');
  assert.deepEqual([...missing].map(item => item.textContent), [
    'HORÁRIO S1 NÃO APONTADO', 'HORÁRIO H2 NÃO APONTADO', 'HORÁRIO S2 NÃO APONTADO',
  ]);
  assert.equal(root.querySelector('[data-role="attendance-irregularity-preset"]'), null);
  root.querySelector('[data-action="attendance-irregularity-submit"]').click();
  assert.match(root.querySelector('[data-attendance-irregularity-dialog]').textContent, /Digite o motivo/);
  assert.deepEqual(saves, []);
  assert.equal(root.querySelector('input[data-reply-id="2266"]').checked, false);
  root.querySelector('[data-action="attendance-irregularity-cancel"]').click();
  assert.equal(root.querySelector('input[data-reply-id="2266"]').checked, false);
  root.querySelector('.chat-attendance-select__row button').click();
  assert.ok(root.querySelector('[data-attendance-irregularity-dialog]'));
  assert.deepEqual(replies, []);
  root.querySelector('[data-action="attendance-irregularity-cancel"]').click();
  assert.deepEqual(replies, []);
  root.querySelector('input[data-reply-id="2266"]').click();
  root.querySelector('[data-role="attendance-irregularity-reason"]').value = 'Batida ausente confirmada.';
  root.querySelector('[data-action="attendance-irregularity-submit"]').click(); await confirmPendingEdit(root);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(saves, [{ id: '2266', date: '2026-10-16', explanation: 'Batida ausente confirmada.' }]);
  assert.equal(root.querySelector('input[data-reply-id="2266"]').checked, true);
  assert.deepEqual(replies, []);
  root.querySelector('[data-action="attendance-select-proceed"]').click();
  assert.deepEqual(replies, ['attendance_batch:2266']);
});

test('FERIADO permite selecionar pessoas em lote e salva a motivação sem pedir justificativa', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'holiday-batch', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', presenceDateKey: '2026-12-08', options: [
      { id: 'pending_attendance_record:301', label: '301 - ANA', date: '2026-12-08', rhidBadge: { date: '2026-12-08', status: 'absent', label: 'AUSENTE' } },
      { id: 'choice:registro_presenca_pendente:302', label: '302 - BRUNO', date: '2026-12-08', rhidBadge: { date: '2026-12-08', status: 'absent', label: 'AUSENTE' } },
    ] };
  const saves = [];
  view.on('attendance-irregularity-save', async payload => { saves.push(payload); return { id: payload.id, date: payload.date, presence: 'AUSENTE' }; });
  view.render(signedInState({ messages: [poll], activeFlow: { id: 'attendance_validation' } }));

  const holidayButton = root.querySelector('[data-action="attendance-holiday-open"]');
  assert.ok(holidayButton, 'o botão amarelo FERIADO fica junto de HORÁRIO');
  assert.ok(holidayButton.compareDocumentPosition(root.querySelector('[data-action="attendance-validation-hours"]'))
    & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, 'FERIADO deve ficar à esquerda de HORÁRIO');
  assert.match(holidayButton.className, /chat-attendance-holiday-button/);
  holidayButton.click();
  const dialog = root.querySelector('[data-attendance-holiday-dialog]');
  assert.ok(dialog, 'o botão abre a seleção de colaboradores');
  assert.match(dialog.textContent, /301 - ANA/);
  assert.match(dialog.textContent, /302 - BRUNO/);
  assert.equal(dialog.querySelector('[data-role="attendance-irregularity-reason"]'), null);
  dialog.querySelector('[data-action="attendance-holiday-select-all"]').click();
  const selectedDialog = root.querySelector('[data-attendance-holiday-dialog]');
  assert.equal(selectedDialog.querySelectorAll('[data-action="attendance-holiday-toggle"]:checked').length, 2);
  selectedDialog.querySelector('[data-action="attendance-holiday-submit"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(saves, [
    { id: '301', date: '2026-12-08', explanation: 'FERIADO' },
    { id: '302', date: '2026-12-08', explanation: 'FERIADO' },
  ]);
  assert.equal(root.querySelector('[data-attendance-holiday-dialog]'), null);
});

test('FERIADO preserva apenas quem falhou para nova tentativa em lote', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'holiday-partial', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [
      { id: 'pending_attendance_record:401', label: '401 - ANA', date: '2026-12-08' },
      { id: 'pending_attendance_record:402', label: '402 - BRUNO', date: '2026-12-08' },
    ] };
  const calls = [];
  let fail = true;
  view.on('attendance-irregularity-save', async payload => {
    calls.push(payload.id);
    if (payload.id === '401' && fail) throw new Error('Sem conexão');
    return { id: payload.id, date: payload.date, presence: 'AUSENTE' };
  });
  view.render(signedInState({ messages: [poll], activeFlow: { id: 'attendance_validation' } }));
  root.querySelector('[data-action="attendance-holiday-open"]').click();
  root.querySelector('[data-action="attendance-holiday-select-all"]').click();
  root.querySelector('[data-action="attendance-holiday-submit"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));

  let dialog = root.querySelector('[data-attendance-holiday-dialog]');
  assert.match(dialog.textContent, /401 - ANA: Sem conexão/);
  assert.deepEqual([...dialog.querySelectorAll('[data-action="attendance-holiday-toggle"]:checked')].map(input => input.dataset.replyId), ['401']);
  fail = false;
  dialog.querySelector('[data-action="attendance-holiday-submit"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, ['401', '402', '401']);
  assert.equal(root.querySelector('[data-attendance-holiday-dialog]'), null);
});

test('FERIADO altera somente os colaboradores marcados manualmente', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'holiday-one', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [
      { id: 'pending_attendance_record:501', label: '501 - ANA', date: '2026-12-08' },
      { id: 'pending_attendance_record:502', label: '502 - BRUNO', date: '2026-12-08' },
    ] };
  const saves = [];
  view.on('attendance-irregularity-save', async payload => { saves.push(payload); return { ...payload, presence: 'AUSENTE' }; });
  view.render(signedInState({ messages: [poll], activeFlow: { id: 'attendance_validation' } }));
  root.querySelector('[data-action="attendance-holiday-open"]').click();
  root.querySelector('[data-action="attendance-holiday-toggle"][data-reply-id="501"]').click();
  let dialog = root.querySelector('[data-attendance-holiday-dialog]');
  assert.deepEqual([...dialog.querySelectorAll('[data-action="attendance-holiday-toggle"]:checked')].map(input => input.dataset.replyId), ['501']);
  dialog.querySelector('[data-action="attendance-holiday-submit"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(saves, [{ id: '501', date: '2026-12-08', explanation: 'FERIADO' }]);
  assert.equal(root.querySelector('[data-attendance-holiday-dialog]'), null);
});

test('botão individual irregular só prossegue após gravação; falha mantém popup', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const state = signedInState({ messages: [{ id: 'fri', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [{ id: 'pending_attendance_record:30', label: '30 - JOÃO',
      rhidBadge: { date: '2026-10-16', minutes: 511, status: 'present', label: '8h31',
        punches: { entry1: '07:00', exit1: '12:00', entry2: '13:00', exit2: '16:31' } } }] }] });
  const replies = [];
  let fail = true;
  const saves = [];
  view.on('attendance-irregularity-save', async payload => {
    saves.push(payload);
    if (fail) throw new Error('Sem conexão');
  });
  view.on('select-reply', payload => replies.push(payload.replyId));
  view.render(state);
  root.querySelector('.chat-attendance-select__row button').click();
  assert.deepEqual(replies, []);
  assert.match(root.querySelector('[data-attendance-irregularity-dialog]').textContent, /Jornada esperada: 7h30 a 8h30/);
  assert.equal(root.querySelector('.chat-attendance-irregularity__diagnosis strong').textContent,
    'HORÁRIO A MAIOR QUE O APONTADO');
  root.querySelector('[data-role="attendance-irregularity-preset"]').click();
  root.querySelector('[data-action="attendance-irregularity-submit"]').click(); await confirmPendingEdit(root);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.match(root.querySelector('[data-attendance-irregularity-dialog]').textContent, /Sem conexão/);
  assert.equal(root.querySelector('[data-role="attendance-irregularity-preset"]').checked, true);
  assert.equal(root.querySelector('[data-role="attendance-irregularity-reason"]').value, 'NADA A APONTAR');
  assert.deepEqual(replies, []);
  fail = false;
  root.querySelector('[data-action="attendance-irregularity-submit"]').click(); await confirmPendingEdit(root);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(replies, ['pending_attendance_record:30']);
  assert.deepEqual(saves, Array.from({ length: 2 }, () => ({ id: '30', date: '2026-10-16', explanation: 'NADA A APONTAR' })));
});

test('selecionar todos solicita cada justificativa e cancelar não marca o próximo irregular', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const badge = minutes => ({ date: '2026-10-16', minutes, status: 'present', label: 'RHID' });
  view.render(signedInState({ messages: [{ id: 'all-fri', role: 'assistant', type: 'poll', presentation: 'attendance_multi_select',
    question: 'VALIDAR PRESENÇAS', options: [
      { id: 'pending_attendance_record:30', label: '30 - A', rhidBadge: badge(449) },
      { id: 'pending_attendance_record:31', label: '31 - B', rhidBadge: badge(460) },
      { id: 'pending_attendance_record:32', label: '32 - C', rhidBadge: badge(511) },
    ] }] }));
  const saves = [];
  view.on('attendance-irregularity-save', async payload => { saves.push(payload.id); });
  root.querySelector('[data-action="attendance-select-all"]').click();
  assert.equal(root.querySelector('[data-attendance-irregularity-dialog]').textContent.includes('30 - A'), true);
  assert.deepEqual([...root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked')].map(input => input.dataset.replyId), ['31']);
  root.querySelector('[data-role="attendance-irregularity-reason"]').value = 'Motivo A';
  root.querySelector('[data-action="attendance-irregularity-submit"]').click(); await confirmPendingEdit(root);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(root.querySelector('[data-attendance-irregularity-dialog]').textContent.includes('32 - C'), true);
  root.querySelector('[data-action="attendance-irregularity-cancel"]').click();
  assert.deepEqual(saves, ['30']);
  assert.deepEqual([...root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked')].map(input => input.dataset.replyId), ['30', '31']);
});

test("uma nova data de validação não reaproveita IDs marcados na pergunta anterior", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: "day-one", role: "assistant", type: "poll", presentation: "attendance_multi_select",
    question: "PRESENÇAS PENDENTES DE 31/07/2026", options: [
      { id: "pending_attendance_record:1814", label: "1814 - PRIMEIRO" },
    ] };
  view.render(signedInState({ messages: [poll] }));
  const checkbox = root.querySelector('input[data-action="attendance-select-toggle"]');
  assert.ok(checkbox);
  checkbox.click();
  view.render(signedInState({ messages: [poll], activeText: { id: "busy" } }));
  assert.equal(root.querySelector('input[data-action="attendance-select-toggle"]').checked, true);
  assert.equal(root.querySelector('input[data-action="attendance-select-toggle"]').disabled, true);
  view.render(signedInState({ messages: [poll, { ...poll, id: "day-two", question: "PRESENÇAS PENDENTES DE 03/08/2026" }] }));
  const checkboxes = root.querySelectorAll('input[data-action="attendance-select-toggle"]');
  assert.equal(checkboxes[0].disabled, true, "a pergunta antiga não pode receber seleções");
  assert.equal(checkboxes[1].checked, false);
  assert.equal(root.querySelectorAll('[data-action="attendance-select-proceed"]')[1].disabled, true);
});

test("aviso de seleção em lote aparece no cartão atual e não no histórico", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { role: "assistant", type: "poll", presentation: "attendance_multi_select",
    question: "PRESENÇAS PENDENTES", options: [{ id: "pending_attendance_record:1814", label: "1814 - PRIMEIRO" }] };
  view.render(signedInState({ messages: [{ ...poll, id: "old" }, { ...poll, id: "current" }] }));
  root.querySelectorAll('input[data-action="attendance-select-toggle"]')[1].click();
  root.querySelectorAll('.chat-attendance-select__row button')[1].click();
  const warnings = root.querySelectorAll('.chat-attendance-select__warning');
  assert.equal(warnings[0].hidden, true);
  assert.equal(warnings[1].hidden, false);
});

test("lista de presenças mostra caixas vazias à esquerda e prosseguir após os IDs", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "attendance-options",
      role: "assistant",
      type: "poll",
      presentation: "attendance_multi_select",
      question: "QUAL PRESENÇA DESEJA VALIDAR?",
      options: [
        { id: "choice:registro_presenca_pendente:2109", reply: "choice:registro_presenca_pendente:2109", label: "2109 - LUIZ" },
        { id: "choice:registro_presenca_pendente:2108", reply: "choice:registro_presenca_pendente:2108", label: "2108 - CLEITON" },
      ],
    }],
  }));
  assert.equal((markup.match(/type="checkbox"/g) || []).length, 3);
  assert.match(markup, /data-action="attendance-select-toggle"[^>]*data-reply-id="2109"/);
  assert.ok(markup.indexOf('data-reply-id="2109"') < markup.indexOf('2109 - LUIZ'));
  assert.ok(markup.indexOf('2108 - CLEITON') < markup.indexOf('data-action="attendance-select-proceed"'));
  assert.match(markup, /data-action="attendance-select-proceed"[^>]*disabled/);
});

test("permite marcar e desmarcar vários IDs antes de prosseguir uma única vez", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  view.render(signedInState({ messages: [{
    id: "attendance-options",
    role: "assistant",
    type: "poll",
    presentation: "attendance_multi_select",
    question: "QUAL PRESENÇA DESEJA VALIDAR?",
    options: [
      { id: "choice:registro_presenca_pendente:2109", reply: "choice:registro_presenca_pendente:2109", label: "2109 - LUIZ" },
      { id: "choice:registro_presenca_pendente:2108", reply: "choice:registro_presenca_pendente:2108", label: "2108 - CLEITON" },
    ],
  }] }));
  root.querySelector('[data-reply-id="2109"]').click();
  root.querySelector('[data-reply-id="2108"]').click();
  assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked').length, 2);
  root.querySelector('[data-reply-id="2109"]').click();
  assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked').length, 1);
  root.querySelector('[data-action="attendance-select-proceed"]').click();
  assert.deepEqual(replies, ["attendance_batch:2108"]);
  view.destroy();
  dom.window.close();
});

test("selecionar todos marca e desmarca as presenças visíveis sem abrir o fluxo individual", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  view.render(signedInState({ messages: [{
    id: "attendance-options", role: "assistant", type: "poll",
    presentation: "attendance_multi_select", question: "QUAL PRESENÇA DESEJA VALIDAR?",
    options: [
      { id: "choice:registro_presenca_pendente:2101", reply: "choice:registro_presenca_pendente:2101", label: "2101 - ISRAEL" },
      { id: "choice:registro_presenca_pendente:2100", reply: "choice:registro_presenca_pendente:2100", label: "2100 - RAFAEL" },
    ],
  }] }));
  const selectAll = root.querySelector('[data-action="attendance-select-all"]');
  assert.equal(selectAll.checked, false);
  assert.ok(root.querySelector('[data-reply-id="2100"]').compareDocumentPosition(selectAll) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  selectAll.click();
  assert.deepEqual([...root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked')].map(input => input.dataset.replyId), ["2101", "2100"]);
  assert.equal(root.querySelector('[data-action="attendance-select-all"]').checked, true);
  assert.equal(root.querySelector('[data-action="attendance-select-proceed"]').disabled, false);
  root.querySelector('[data-action="attendance-select-all"]').click();
  assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked').length, 0);
  assert.equal(root.querySelector('[data-action="attendance-select-proceed"]').disabled, true);
  assert.deepEqual(replies, []);
  view.destroy();
  dom.window.close();
});

test("botão da presença abre o fluxo individual sem marcar o checkbox", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  view.render(signedInState({ messages: [{
    id: "attendance-options", role: "assistant", type: "poll",
    presentation: "attendance_multi_select", question: "QUAL PRESENÇA DESEJA VALIDAR?",
    options: [{ id: "choice:registro_presenca_pendente:2100", reply: "choice:registro_presenca_pendente:2100", label: "2100 - RAFAEL" }],
  }] }));
  root.querySelector('.chat-attendance-select__row button').click();
  assert.deepEqual(replies, ["choice:registro_presenca_pendente:2100"]);
  assert.equal(root.querySelector('input[data-action="attendance-select-toggle"]').checked, false);
  view.destroy();
  dom.window.close();
});

test("seleção em lote bloqueia botão individual e orienta a desmarcar as caixas", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  view.render(signedInState({ messages: [{
    id: "attendance-options", role: "assistant", type: "poll",
    presentation: "attendance_multi_select", question: "QUAL PRESENÇA DESEJA VALIDAR?",
    options: [
      { id: "choice:registro_presenca_pendente:2101", reply: "choice:registro_presenca_pendente:2101", label: "2101 - ISRAEL" },
      { id: "choice:registro_presenca_pendente:2100", reply: "choice:registro_presenca_pendente:2100", label: "2100 - RAFAEL" },
    ],
  }] }));
  root.querySelector('input[data-reply-id="2101"]').click();
  root.querySelector('.chat-attendance-select__row button').click();
  assert.deepEqual(replies, []);
  assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]:checked').length, 1);
  const warning = root.querySelector('.chat-attendance-select__warning');
  assert.equal(warning.hidden, false);
  assert.match(warning.textContent, /todos os checkbox devem estar desmarcados/i);
  view.destroy();
  dom.window.close();
});

test("tocar no nome do último fornecedor abre Rafael individualmente", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  view.render(signedInState({ messages: [{
    id: "attendance-options",
    role: "assistant",
    type: "poll",
    presentation: "attendance_multi_select",
    question: "QUAL PRESENÇA DESEJA VALIDAR?",
    options: [
      { id: "choice:registro_presenca_pendente:2101", reply: "choice:registro_presenca_pendente:2101", label: "2101 - ISRAEL ESCORAMENTO" },
      { id: "choice:registro_presenca_pendente:2100", reply: "choice:registro_presenca_pendente:2100", label: "2100 - RAFAEL GONTIJO" },
    ],
  }] }));

  const rafael = root.querySelector('[data-reply-id="2100"]');
  const button = rafael.nextElementSibling;
  dom.window.document.elementFromPoint = () => button;
  button.dispatchEvent(new dom.window.MouseEvent("click", {
    bubbles: true, cancelable: true, detail: 1, clientX: 200, clientY: 950,
  }));

  assert.equal(root.querySelector('[data-reply-id="2100"]').checked, false);
  assert.deepEqual(replies, ["choice:registro_presenca_pendente:2100"]);
  view.destroy();
  dom.window.close();
});

test("seleção de lançamentos para folha começa desmarcada e envia apenas os IDs marcados", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  view.render(signedInState({ messages: [{
    id: "launch-payroll-options",
    role: "assistant",
    type: "poll",
    presentation: "launch_payroll_multi_select",
    question: "SELECIONE OS LANÇAMENTOS QUE DESEJA INCLUIR NA FOLHA.",
    options: [
      { id: "choice:launch_payroll_entries:700", reply: "choice:launch_payroll_entries:700", label: "ID 700 — FORNECEDOR A — R$ 20,00" },
      { id: "choice:launch_payroll_entries:701", reply: "choice:launch_payroll_entries:701", label: "ID 701 — FORNECEDOR A — R$ 60,00" },
      { id: "choice:launch_payroll_entries:702", reply: "choice:launch_payroll_entries:702", label: "ID 702 — FORNECEDOR B — R$ 20,00" },
    ],
  }] }));

  const rows = root.querySelectorAll('.chat-launch-payroll-select input[data-action="launch-payroll-select-toggle"]');
  assert.equal(rows.length, 3);
  assert.equal(root.querySelectorAll('.chat-launch-payroll-select input:checked').length, 0);
  assert.equal(root.querySelector('[data-action="launch-payroll-select-proceed"]').disabled, false);
  assert.ok(rows[0].compareDocumentPosition(rows[0].nextElementSibling) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);

  root.querySelector('.chat-launch-payroll-select__row span').click();
  root.querySelector('input[data-reply-id="702"]').click();
  root.querySelector('[data-action="launch-payroll-select-proceed"]').click();

  assert.deepEqual(replies, ["launch_payroll_selected:700,702"]);
  view.destroy();
  dom.window.close();
});

test("permite prosseguir sem incluir lançamentos quando nenhum checkbox da folha for marcado", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  view.render(signedInState({ messages: [{
    id: "launch-payroll-options",
    role: "assistant",
    type: "poll",
    presentation: "launch_payroll_multi_select",
    question: "SELECIONE OS LANÇAMENTOS QUE DESEJA INCLUIR NA FOLHA.",
    options: [{ id: "choice:launch_payroll_entries:700", reply: "choice:launch_payroll_entries:700", label: "ID 700 — FORNECEDOR A — R$ 20,00" }],
  }] }));

  const proceed = root.querySelector('[data-action="launch-payroll-select-proceed"]');
  assert.equal(proceed.disabled, false);
  assert.match(proceed.textContent, /SEM FOLHA/i);
  proceed.click();

  assert.deepEqual(replies, ["launch_payroll_selected:"]);
  view.destroy();
  dom.window.close();
});

test("limpa os IDs selecionados quando chega outro lote de seleção da folha", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  const buildPoll = (id, options) => ({
    id,
    role: "assistant",
    type: "poll",
    presentation: "launch_payroll_multi_select",
    question: "SELECIONE OS LANÇAMENTOS QUE DESEJA INCLUIR NA FOLHA.",
    options,
  });
  const launch700 = { id: "choice:launch_payroll_entries:700", reply: "choice:launch_payroll_entries:700", label: "ID 700 — FORNECEDOR A — R$ 20,00" };

  view.render(signedInState({ messages: [buildPoll("launch-payroll-options-one", [launch700])] }));
  root.querySelector('input[data-reply-id="700"]').click();
  assert.equal(root.querySelector('input[data-reply-id="700"]').checked, true);
  root.querySelector('[data-action="launch-payroll-select-proceed"]').click();

  view.render(signedInState({ messages: [buildPoll("launch-payroll-options-two", [
    launch700,
    { id: "choice:launch_payroll_entries:701", reply: "choice:launch_payroll_entries:701", label: "ID 701 — FORNECEDOR A — R$ 60,00" },
  ])] }));
  assert.equal(root.querySelectorAll('.chat-launch-payroll-select input:checked').length, 0);
  root.querySelector('[data-action="launch-payroll-select-proceed"]').click();

  assert.deepEqual(replies, ["launch_payroll_selected:700", "launch_payroll_selected:"]);
  view.destroy();
  dom.window.close();
});

test("opções sem ID numérico na seleção de folha ficam indisponíveis, não viram botões", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "launch-payroll-options-malformed",
    role: "assistant",
    type: "poll",
    presentation: "launch_payroll_multi_select",
    question: "SELECIONE OS LANÇAMENTOS QUE DESEJA INCLUIR NA FOLHA.",
    options: [{ id: "launch-unknown", reply: "launch-unknown", label: "Lançamento sem ID válido" }],
  }] }));
  const dom = new JSDOM(markup);
  const card = dom.window.document.querySelector(".chat-launch-payroll-select");

  assert.ok(card.querySelector('input[type="checkbox"][disabled]'));
  assert.equal(card.querySelectorAll('[data-action="select-reply"]').length, 0);
  assert.ok(card.querySelector('[role="alert"]'));
  dom.window.close();
});

test("lançamentos de não empreiteiro aparecem desabilitados e não entram no envio da folha", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command.replyId));
  view.render(signedInState({ messages: [{
    id: "launch-payroll-mixed-contractors",
    role: "assistant",
    type: "poll",
    presentation: "launch_payroll_multi_select",
    question: "SELECIONE OS LANÇAMENTOS QUE DESEJA INCLUIR NA FOLHA.",
    options: [
      { id: "choice:launch_payroll_entries:700", reply: "choice:launch_payroll_entries:700", label: "ID 700 — EMPREITEIRO" },
      { id: "choice:launch_payroll_entries:701", reply: "choice:launch_payroll_entries:701", label: "ID 701 — FORNECEDOR COMUM — FORNECEDOR NÃO É EMPREITEIRO", disabled: true },
    ],
  }] }));

  const eligible = root.querySelector('input[data-reply-id="700"]');
  const ineligible = root.querySelector('input[data-reply-id="701"]');
  assert.equal(ineligible.disabled, true);
  assert.equal(
    ineligible.closest("label").textContent.match(/FORNECEDOR NÃO É EMPREITEIRO/g)?.length,
    1,
  );
  ineligible.click();
  eligible.click();
  root.querySelector('[data-action="launch-payroll-select-proceed"]').click();

  assert.equal(ineligible.checked, false);
  assert.deepEqual(replies, ["launch_payroll_selected:700"]);
  view.destroy();
  dom.window.close();
});

test("resumo em lote colore presença presente e ausente por fornecedor", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "attendance-summary",
    role: "assistant",
    type: "poll",
    question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?",
    detail_table: {
      kind: "presence",
      rows: [[
        { label: "FORNECEDOR", value: "LUIZ" },
        { label: "IDDESCRITIVO", value: "119 - ALVENARIA" },
        { label: "ATIVIDADEEXECUTADA", value: "ALVENARIA" },
        { label: "PRESENÇA", value: "AUSENTE", tone: "absent" },
      ]],
    },
    options: [{ id: "attendance_batch_confirm", reply: "attendance_batch_confirm", label: "✅ SUBMETER TODOS" }],
  }] }));
  assert.match(markup, /chat-presence-table-cell--absent/);
  assert.match(markup, /119 - ALVENARIA/);
  assert.match(markup, /LUIZ/);
});

test("resumo em lote mostra somente a pergunta antes da tabela", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "attendance-summary-question",
    role: "assistant",
    type: "poll",
    question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?\nLUIZ | 126 - ALVENARIA | ALVENARIA | PRESENTE\nANA | 127 - PINTURA | PINTURA | AUSENTE",
    detail_table: {
      kind: "presence",
      rows: [[
        { label: "FORNECEDOR", value: "LUIZ" },
        { label: "IDDESCRITIVO", value: "126 - ALVENARIA" },
        { label: "ATIVIDADEEXECUTADA", value: "ALVENARIA" },
        { label: "PRESENÇA", value: "PRESENTE", tone: "present" },
      ], [
        { label: "FORNECEDOR", value: "ANA" },
        { label: "IDDESCRITIVO", value: "127 - PINTURA" },
        { label: "ATIVIDADEEXECUTADA", value: "PINTURA" },
        { label: "PRESENÇA", value: "AUSENTE", tone: "absent" },
      ]],
    },
    options: [{ id: "attendance_batch_confirm", reply: "attendance_batch_confirm", label: "✅ SUBMETER TODOS" }],
  }] }));
  const dom = new JSDOM(markup);
  assert.equal(dom.window.document.querySelector(".chat-choice-card > p")?.textContent?.trim(), "✅ CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?");
  assert.equal(dom.window.document.querySelectorAll(".chat-presence-table-row").length, 2);
  assert.match(markup, /126 - ALVENARIA/);
  assert.match(markup, /127 - PINTURA/);
  dom.window.close();
});

test("resumo completo da presença exibe só os cinco campos pedidos e separa itens compactos", t => {
  const rows = ["LUIZ", "ANA"].map((supplier, index) => [
    { label: "ID", value: String(2246 + index) },
    { label: "DATA", value: "13/10/2026" },
    { label: "FORNECEDOR", value: supplier },
    { label: "IDDESCRITIVOETAPA", value: "127" },
    { label: "ATIVIDADEEXECUTADA", value: "EXECUÇÃO FUNDAÇÃO EM TUBULÃO" },
    { label: "PRESENCA", value: index ? "AUSENTE" : "PRESENTE", tone: index ? "absent" : "present" },
    { label: "FILIAL", value: "004 - EDIFÍCIO XAVANTE" },
    { label: "PROFISSAO", value: "PEDREIRO" },
    { label: "VLORDIARIO", value: "250" },
  ]);
  const dom = attendanceSummaryDocument(rows);
  t.after(() => dom.window.close());
  const style = dom.window.document.createElement("style");
  style.textContent = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  dom.window.document.head.append(style);
  const rendered = [...dom.window.document.querySelectorAll(".chat-presence-table-row")];
  assert.equal(rendered.length, 2);
  for (const row of rendered) {
    assert.deepEqual([...row.querySelectorAll(".chat-presence-table-cell__label > span:last-child")].map(cell => cell.textContent), [
      "DATA", "FORNECEDOR", "IDDESCRITIVOETAPA-ATIVIDADEEXECUTADA", "ATIVIDADEEXECUTADA", "PRESENCA",
    ]);
    assert.equal(row.querySelectorAll(".chat-presence-table-cell").length, 5);
    assert.equal(dom.window.getComputedStyle(row.querySelectorAll(".chat-presence-table-cell")[1]).borderTopStyle, "solid");
  }
  assert.equal(dom.window.getComputedStyle(rendered[1]).borderTopStyle, "solid");
  assert.equal(rendered[0].querySelectorAll(".chat-presence-table-cell b")[2].textContent, "127");
  assert.equal(rendered[1].querySelector(".chat-presence-table-cell--absent b").textContent, "AUSENTE");
});

test("resumo de presenças selecionadas mantém cinco campos quando a etapa está vazia", t => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "missing-stage", role: "assistant", type: "poll", question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?",
    detail_table: { kind: "presence", title: "RESUMO DAS PRESENÇAS SELECIONADAS", rows: [[
      { label: "DATA", value: "13/10/2026" }, { label: "FORNECEDOR", value: "LUIZ" },
      { label: "PRESENCA", value: "PRESENTE" },
      { label: "FILIAL", value: "004 - EDIFÍCIO XAVANTE" },
    ]] }, options: [],
  }] })));
  t.after(() => dom.window.close());
  const cells = [...dom.window.document.querySelectorAll(".chat-presence-table-cell")];
  assert.equal(cells.length, 5);
  assert.equal(cells[2].querySelector(".chat-presence-table-cell__label > span:last-child").textContent, "IDDESCRITIVOETAPA-ATIVIDADEEXECUTADA");
  assert.equal(cells[2].querySelector("b").textContent, "-");
  assert.equal(cells[3].querySelector("b").textContent, "-");
  assert.doesNotMatch(dom.window.document.querySelector(".chat-presence-table").textContent, /FILIAL/);
});

test("dados de uma presença isolada continuam completos fora do resumo de selecionadas", t => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "single-presence", role: "assistant", type: "poll", question: "VALIDAR ESTA PRESENÇA?",
    detail_table: { kind: "presence", title: "📋 DADOS DA PRESENÇA", rows: [[
      { label: "DATA", value: "13/10/2026" }, { label: "FORNECEDOR", value: "LUIZ" },
      { label: "IDDESCRITIVOETAPA", value: "127" }, { label: "ATIVIDADEEXECUTADA", value: "FUNDAÇÃO" },
      { label: "PRESENCA", value: "PENDENTE" }, { label: "FILIAL", value: "004 - EDIFÍCIO XAVANTE" },
    ]] }, options: [],
  }] })));
  t.after(() => dom.window.close());
  const labels = [...dom.window.document.querySelectorAll(".chat-presence-table-cell span")].map(node => node.textContent);
  assert.deepEqual(labels, ["DATA", "FORNECEDOR", "IDDESCRITIVOETAPA", "ATIVIDADEEXECUTADA", "PRESENCA", "FILIAL"]);
});

test("confirmação em lote não repete as linhas completas já presentes no resumo", t => {
  const row = [
    { label: "ID", value: "2246" }, { label: "DATA", value: "13/10/2026" },
    { label: "FORNECEDOR", value: "LUIZ" }, { label: "IDDESCRITIVOETAPA", value: "127" },
    { label: "ATIVIDADEEXECUTADA", value: "FUNDAÇÃO" }, { label: "PRESENCA", value: "PRESENTE" },
    { label: "FILIAL", value: "004 - EDIFÍCIO XAVANTE" },
  ];
  const detail = row.map(cell => `${cell.label}: ${cell.value}`).join(" | ");
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "complete-summary", role: "assistant", type: "poll",
    question: `CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?\n${detail}`,
    detail_table: { kind: "presence", rows: [row] }, options: [],
  }] })));
  t.after(() => dom.window.close());
  assert.equal(dom.window.document.querySelector(".chat-choice-card > p").textContent.trim(), "✅ CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?");
  assert.equal(dom.window.document.querySelectorAll(".chat-presence-table-cell").length, 5);
});

test("sucesso de alteração múltipla usa cartão compacto e mantém apenas a confirmação superior", t => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [
    { id: "batch-success", role: "assistant", type: "text", text: "✅ 8 CADASTROS ALTERADOS COM SUCESSO.\n🆔 REGISTROS CONFIRMADOS:\n• PRESENÇAS: IDS 2246, 2247, 2248" },
    { id: "unrelated-success", role: "assistant", type: "text", text: "✅ PEDIDO GRAVADO.\n🆔 REGISTROS CONFIRMADOS: ID 12" },
    { id: "next-step", role: "assistant", type: "text", text: "✅ 8 CADASTROS ALTERADOS.\nConfira os dados antes de prosseguir." },
  ] })));
  t.after(() => dom.window.close());
  const card = dom.window.document.querySelector('.launch-completion--attendance-batch');
  assert.ok(card);
  assert.equal(card.querySelector('h2').textContent, '8 CADASTROS ALTERADOS COM SUCESSO');
  assert.doesNotMatch(card.textContent, /2246|2247|2248/);
  const texts = [...dom.window.document.querySelectorAll(".chat-message--assistant:not(.chat-message--launch-completion) .chat-bubble > p")].map(node => node.textContent);
  assert.match(texts[0], /REGISTROS CONFIRMADOS/);
  assert.match(texts[1], /Confira os dados antes de prosseguir/);
});

function attendanceSummaryDocument(rows, kind = "presence") {
  return new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "attendance-group-fills", role: "assistant", type: "poll",
    question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?",
    detail_table: { kind, title: "RESUMO DAS PRESENÇAS SELECIONADAS", rows },
    options: [{ id: "attendance_batch_confirm", reply: "attendance_batch_confirm", label: "SUBMETER TODOS" }],
  }] })), { url: "http://localhost/" });
}

function attendanceSummaryRow(supplier, descriptor, activity, overrides = {}) {
  return [
    { label: "DATA", value: overrides.date || "12/10/2026" },
    { label: "FORNECEDOR", value: supplier },
    { label: overrides.descriptorLabel || "IDDESCRITIVO", value: descriptor },
    { label: "ATIVIDADEEXECUTADA", value: activity },
    { label: "PRESENÇA", value: overrides.presence || "PRESENTE", tone: overrides.presence === "AUSENTE" ? "absent" : "present" },
  ];
}

test("resumo sem kind separa títulos e valores longos sem alterar os grupos", t => {
  const message = {
    id: "legacy-summary", role: "assistant", type: "poll",
    question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?",
    detail_table: { title: "RESUMO DAS PRESENÇAS SELECIONADAS", rows: [
      attendanceSummaryRow("FORNECEDOR DE TESTE ALFA", "127 - EXECUÇÃO FUNDAÇÃO EM TUBULÃO", "EXECUÇÃO FUNDAÇÃO EM TUBULÃO"),
      attendanceSummaryRow("FORNECEDOR DE TESTE BETA", "127 - EXECUÇÃO FUNDAÇÃO EM TUBULÃO", "EXECUÇÃO FUNDAÇÃO EM TUBULÃO"),
      attendanceSummaryRow("FORNECEDOR DE TESTE GAMA", "128 - ALVENARIA", "ALVENARIA"),
    ] },
    options: [{ id: "attendance_batch_confirm", reply: "attendance_batch_confirm", label: "SIM" }],
  };
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [message] })), { url: "http://localhost/" });
  t.after(() => dom.window.close());
  const style = dom.window.document.createElement("style");
  style.textContent = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  dom.window.document.head.append(style);
  const rows = [...dom.window.document.querySelectorAll(".chat-presence-table-row")];
  const activity = rows[0].querySelectorAll(".chat-presence-table-cell")[3];
  assert.equal(dom.window.getComputedStyle(rows[0]).gridTemplateColumns, "minmax(0, 1fr)", "cada pessoa usa toda a largura");
  assert.equal(dom.window.getComputedStyle(activity).gridTemplateColumns, "minmax(0, 1fr) minmax(0, 1.5fr)", "rótulo e valor ocupam áreas distintas");
  assert.equal(activity.querySelector("b").textContent, "EXECUÇÃO FUNDAÇÃO EM TUBULÃO");
  assert.equal(rows[0].querySelector(".chat-presence-table-cell__label").textContent, "📅DATA");
  assert.equal(rows[0].style.backgroundColor, rows[1].style.backgroundColor);
  assert.notEqual(rows[0].style.backgroundColor, rows[2].style.backgroundColor);
});

test("resumo de confirmação identifica cada campo com emoji e destaca o valor separado", t => {
  const dom = attendanceSummaryDocument([
    attendanceSummaryRow("LUIZ", "127 - FUNDAÇÃO", "TUBULÃO"),
    attendanceSummaryRow("CLEITON", "127 - FUNDAÇÃO", "TUBULÃO"),
    attendanceSummaryRow("ANA", "128 - ALVENARIA", "ALVENARIA", { presence: "AUSENTE" }),
  ]);
  t.after(() => dom.window.close());
  const style = dom.window.document.createElement("style");
  style.textContent = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  dom.window.document.head.append(style);
  const rows = [...dom.window.document.querySelectorAll(".chat-presence-table--batch .chat-presence-table-row")];
  const fields = [...rows[0].querySelectorAll(".chat-presence-table-cell")];
  assert.deepEqual(fields.map(field => [
    field.querySelector(".chat-presence-table-cell__emoji")?.textContent,
    field.querySelector(".chat-presence-table-cell__label")?.textContent.replace(/^[^\p{L}]+/u, ""),
  ]), [
    ["📅", "DATA"],
    ["👤", "FORNECEDOR"],
    ["🏷️", "IDDESCRITIVOETAPA-ATIVIDADEEXECUTADA"],
    ["⚙️", "ATIVIDADEEXECUTADA"],
    ["👥", "PRESENCA"],
  ]);
  assert.ok(fields.every(field => field.querySelector(".chat-presence-table-cell__emoji")?.getAttribute("aria-hidden") === "true"));
  assert.ok(fields.every(field => dom.window.getComputedStyle(field.querySelector("b")).backgroundColor !== "rgba(0, 0, 0, 0)"));
  assert.equal(rows[0].style.backgroundColor, rows[1].style.backgroundColor, "dados comuns seguem no mesmo grupo");
  assert.notEqual(rows[1].style.backgroundColor, rows[2].style.backgroundColor, "dados diferentes seguem em grupos distintos");
  assert.equal(rows[2].querySelector(".chat-presence-table-cell--absent b").textContent, "AUSENTE");
});

test("resumo datado apresenta todos os fornecedores uma vez, também no payload legado", t => {
  for (const kind of ["presence", undefined]) {
    const rows = [
      attendanceSummaryRow("FORNECEDOR DE TESTE ALFA", "127 - FUNDAÇÃO", "FUNDAÇÃO"),
      attendanceSummaryRow("FORNECEDOR DE TESTE BETA", "127 - FUNDAÇÃO", "FUNDAÇÃO"),
    ];
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
      id: "dated-summary", role: "assistant", type: "poll",
      question: "✅ CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?\n12/10/2026 | FORNECEDOR DE TESTE ALFA | 127 - FUNDAÇÃO | FUNDAÇÃO | PRESENTE\n12/10/2026 | FORNECEDOR DE TESTE BETA | 127 - FUNDAÇÃO | FUNDAÇÃO | PRESENTE",
      detail_table: { ...(kind ? { kind } : {}), title: "RESUMO DAS PRESENÇAS SELECIONADAS", rows },
      options: [{ id: "attendance_batch_confirm", reply: "attendance_batch_confirm", label: "SIM" }],
    }] })));
    t.after(() => dom.window.close());
    assert.equal(dom.window.document.querySelector(".chat-choice-card > p").textContent.trim(), "✅ CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?");
    assert.equal(dom.window.document.querySelectorAll(".chat-presence-table-row").length, 2);
    for (const name of ["FORNECEDOR DE TESTE ALFA", "FORNECEDOR DE TESTE BETA"]) {
      assert.equal(dom.window.document.body.textContent.split(name).length - 1, 1);
    }
  }
});

test("deduplicação do resumo preserva instruções e fornecedores ausentes da tabela", t => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "summary-extra-information", role: "assistant", type: "poll",
    question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?\n12/10/2026 | ALFA | 127 - FUNDAÇÃO | FUNDAÇÃO | PRESENTE\n12/10/2026 | BETA | 128 - ALVENARIA | ALVENARIA | AUSENTE\nConfira também os registros sem horário antes de confirmar.",
    detail_table: { kind: "presence", rows: [
      attendanceSummaryRow("ALFA", "127 - FUNDAÇÃO", "FUNDAÇÃO"),
    ] },
    options: [],
  }] })));
  t.after(() => dom.window.close());
  const question = dom.window.document.querySelector(".chat-choice-card > p").textContent;
  assert.doesNotMatch(question, /ALFA/);
  assert.match(question, /12\/10\/2026 \| BETA \| 128 - ALVENARIA \| ALVENARIA \| AUSENTE/);
  assert.match(question, /Confira também os registros sem horário antes de confirmar/);
});

test("resumo parcial legado não oculta atividade que só existe no texto da pergunta", t => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "summary-partial-information", role: "assistant", type: "poll",
    question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?\n12/10/2026 | ALFA | 127 - FUNDAÇÃO | EXECUÇÃO FUNDAÇÃO EM TUBULÃO | PRESENTE",
    detail_table: { rows: [[
      { label: "DATA", value: "12/10/2026" },
      { label: "FORNECEDOR", value: "ALFA" },
      { label: "IDDESCRITIVO", value: "127 - FUNDAÇÃO" },
      { label: "PRESENÇA", value: "PRESENTE", tone: "present" },
    ]] },
    options: [],
  }] })));
  t.after(() => dom.window.close());
  assert.match(dom.window.document.querySelector(".chat-choice-card > p").textContent, /EXECUÇÃO FUNDAÇÃO EM TUBULÃO/);
});

test("tabela legada em array também empilha os campos da confirmação", t => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "array-summary", role: "assistant", type: "poll",
    question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?",
    detailTable: [attendanceSummaryRow("FORNECEDOR DE TESTE", "127 - FUNDAÇÃO", "FUNDAÇÃO")],
    options: [{ id: "attendance_batch_confirm", reply: "attendance_batch_confirm", label: "SIM" }],
  }] })));
  t.after(() => dom.window.close());
  assert.ok(dom.window.document.querySelector(".chat-presence-table--batch"));
  assert.equal(dom.window.document.querySelectorAll(".chat-presence-table-cell").length, 5);
});

test("campos genéricos sem situação da presença não são tratados como confirmação legada", t => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "generic-details", role: "assistant", type: "poll",
    question: "CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS?\nInformação adicional que precisa continuar visível.",
    detail_table: { title: "Dados do fornecedor", rows: [[
      { label: "FORNECEDOR", value: "FORNECEDOR DE TESTE" },
      { label: "ATIVIDADEEXECUTADA", value: "FUNDAÇÃO" },
    ]] },
    options: [],
  }] })));
  t.after(() => dom.window.close());
  assert.equal(dom.window.document.querySelector(".chat-presence-table--batch"), null);
  assert.match(dom.window.document.querySelector(".chat-choice-card > p").textContent, /Informação adicional/);
});

test("resumo agrupa o fundo pelo ID de etapa e atividade juntos mesmo com fornecedores intercalados", t => {
  const dom = attendanceSummaryDocument([
    attendanceSummaryRow("LUIZ", "126 - ALVENARIA", "ALVENARIA"),
    attendanceSummaryRow("ANA", "127 - PINTURA", "PINTURA"),
    attendanceSummaryRow("CLEITON", "126 - ALVENARIA", "ALVENARIA", { date: "11/10/2026", presence: "AUSENTE" }),
    attendanceSummaryRow("JOSÉ", "126 - ALVENARIA", "REBOCO"),
    attendanceSummaryRow("EDGAR", "128 - ALVENARIA", "ALVENARIA"),
    attendanceSummaryRow("MAURO", "126 - DESCRIÇÃO\nRENOMEADA", "ALVENARIA", { descriptorLabel: "IDDESCRITIVOETAPA" }),
  ]);
  t.after(() => dom.window.close());
  const rows = [...dom.window.document.querySelectorAll(".chat-presence-table-row")];
  const supplierRows = new Map(rows.map(row => [row.querySelectorAll(".chat-presence-table-cell b")[1].textContent, row]));
  const fill = supplier => dom.window.getComputedStyle(supplierRows.get(supplier)).backgroundColor;
  assert.ok(dom.window.document.querySelector(".chat-presence-table--batch"), "data adicional mantém os campos empilhados");
  assert.notEqual(fill("LUIZ"), "rgba(0, 0, 0, 0)", "cada grupo tem fundo visível");
  assert.equal(fill("LUIZ"), fill("CLEITON"), "presença, fornecedor e data não mudam a dupla etapa/atividade");
  assert.equal(fill("LUIZ"), fill("MAURO"), "o ID, não o texto renomeado da etapa, identifica o grupo");
  assert.equal(new Set([fill("LUIZ"), fill("ANA"), fill("JOSÉ"), fill("EDGAR")]).size, 4, "alterar só um dos campos já muda o fundo");
  assert.deepEqual([...supplierRows.keys()], ["LUIZ", "CLEITON", "MAURO", "ANA", "JOSÉ", "EDGAR"]);
  assert.match(supplierRows.get("CLEITON").querySelector(".chat-presence-table-cell--absent").textContent, /AUSENTE/);
  assert.equal(supplierRows.get("LUIZ").getAttribute("aria-label"), supplierRows.get("CLEITON").getAttribute("aria-label"), "leitores de tela identificam o mesmo grupo");
});

test("resumo em lote aproxima fornecedores da mesma tarefa sem perder a ordem interna", t => {
  const dom = attendanceSummaryDocument([
    attendanceSummaryRow("LUIZ", "127 - FUNDAÇÃO", "TUBULÃO"),
    attendanceSummaryRow("ANA", "125 - PILARES", "CONCRETAGEM"),
    attendanceSummaryRow("CLEITON", "127 - FUNDAÇÃO", "TUBULÃO", { presence: "AUSENTE" }),
    attendanceSummaryRow("EDGAR", "125 - PILARES", "CONCRETAGEM"),
    attendanceSummaryRow("MAURO", "127 - FUNDAÇÃO", "ESCAVAÇÃO"),
  ]);
  t.after(() => dom.window.close());
  const style = dom.window.document.createElement("style");
  style.textContent = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  dom.window.document.head.append(style);
  const rows = [...dom.window.document.querySelectorAll(".chat-presence-table-row")];
  assert.deepEqual(rows.map(row => row.querySelectorAll(".chat-presence-table-cell b")[1].textContent),
    ["LUIZ", "CLEITON", "ANA", "EDGAR", "MAURO"]);
  assert.equal(rows[0].style.backgroundColor, rows[1].style.backgroundColor);
  assert.equal(rows[2].style.backgroundColor, rows[3].style.backgroundColor);
  assert.notEqual(rows[1].style.backgroundColor, rows[2].style.backgroundColor);
  assert.match(rows[1].textContent, /AUSENTE/);
  assert.equal(dom.window.getComputedStyle(rows[1]).borderTopWidth, "2px", "cada fornecedor tem separação visível");
  assert.equal(dom.window.getComputedStyle(rows[2]).borderTopWidth, "4px", "uma nova tarefa tem divisor mais forte");
});

test("agrupamento usa também o campo combinado de ID de etapa e atividade", t => {
  const combined = supplier => attendanceSummaryRow(supplier, "127 - FUNDAÇÃO", "TUBULÃO", {
    descriptorLabel: "IDDESCRITIVOETAPA-ATIVIDADEEXECUTADA",
  });
  const dom = attendanceSummaryDocument([
    combined("LUIZ"),
    attendanceSummaryRow("ANA", "125 - PILARES", "CONCRETAGEM"),
    combined("CLEITON"),
  ]);
  t.after(() => dom.window.close());
  const rows = [...dom.window.document.querySelectorAll(".chat-presence-table-row")];
  assert.deepEqual(rows.map(row => row.querySelectorAll(".chat-presence-table-cell b")[1].textContent),
    ["LUIZ", "CLEITON", "ANA"]);
  assert.equal(rows[0].style.backgroundColor, rows[1].style.backgroundColor);
});

test("feriado aparece em selo amarelo no resumo em lote sem reabrir outros campos de motivação", t => {
  const holiday = [...attendanceSummaryRow("LUIZ", "127 - FUNDAÇÃO", "TUBULÃO", { presence: "AUSENTE" }),
    { label: "MOTIVAÇÃO", value: "FERIADO" }];
  const rain = [...attendanceSummaryRow("ANA", "125 - PILARES", "CONCRETAGEM", { presence: "AUSENTE" }),
    { label: "MOTIVACAO", value: "CHUVA" }];
  const dom = attendanceSummaryDocument([holiday, rain]);
  t.after(() => dom.window.close());
  const style = dom.window.document.createElement("style");
  style.textContent = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  dom.window.document.head.append(style);
  const rows = [...dom.window.document.querySelectorAll(".chat-presence-table-row")];
  const holidayBadge = rows[0].querySelector(".chat-presence-table-cell--holiday b");
  assert.equal(holidayBadge?.textContent, "FERIADO");
  assert.equal(dom.window.getComputedStyle(holidayBadge).backgroundColor, "rgb(255, 242, 179)");
  assert.equal(rows[1].querySelector(".chat-presence-table-cell--holiday"), null);
  assert.doesNotMatch(rows[1].textContent, /CHUVA/);
  assert.equal(rows[1].querySelectorAll(".chat-presence-table-cell").length, 5);
});

test("resumo não reutiliza fundos de grupos diferentes quando há mais tipos de atividade", t => {
  const dom = attendanceSummaryDocument(Array.from({ length: 200 }, (_, index) => attendanceSummaryRow(`PESSOA ${index}`, `${100 + index} - ETAPA`, `ATIVIDADE ${index}`)));
  t.after(() => dom.window.close());
  const fills = [...dom.window.document.querySelectorAll(".chat-presence-table-row")].map(row => dom.window.getComputedStyle(row).backgroundColor);
  assert.equal(new Set(fills).size, 200);
  assert.ok(fills.every(fill => fill !== "rgba(0, 0, 0, 0)"));
});

test("resumo não reúne etapas ou atividades ausentes como se fossem um trabalho confirmado", t => {
  const dom = attendanceSummaryDocument([
    attendanceSummaryRow("LUIZ", "-", "ALVENARIA"),
    attendanceSummaryRow("ANA", "-", "ALVENARIA"),
    attendanceSummaryRow("CLEITON", "126 - ALVENARIA", "EM BRANCO"),
    attendanceSummaryRow("JOSÉ", "126 - ALVENARIA", "EM BRANCO"),
    attendanceSummaryRow("EDGAR", "126 - ALVENARIA", { id: 1 }),
    attendanceSummaryRow("MAURO", "126 - ALVENARIA", { id: 2 }),
  ]);
  t.after(() => dom.window.close());
  const fills = [...dom.window.document.querySelectorAll(".chat-presence-table-row")].map(row => dom.window.getComputedStyle(row).backgroundColor);
  assert.equal(new Set(fills).size, 6);
});

test("rótulos continuam legíveis sobre os fundos dos grupos", t => {
  const dom = attendanceSummaryDocument(Array.from({ length: 20 }, (_, index) => attendanceSummaryRow(`PESSOA ${index}`, `${100 + index} - ETAPA`, `ATIVIDADE ${index}`)));
  t.after(() => dom.window.close());
  const style = dom.window.document.createElement("style");
  style.textContent = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  dom.window.document.head.append(style);
  const luminance = color => {
    const channels = color.match(/\d+/g).slice(0, 3).map(value => {
      const component = Number(value) / 255;
      return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  for (const row of dom.window.document.querySelectorAll(".chat-presence-table-row")) {
    const background = dom.window.getComputedStyle(row).backgroundColor;
    const labelColor = dom.window.getComputedStyle(row.querySelector("span")).color;
    assert.ok((luminance(background) + 0.05) / (luminance(labelColor) + 0.05) >= 4.5, `${labelColor} sobre ${background}`);
  }
});

test("agrupamento de fundos não altera tabelas de outros fluxos", t => {
  const dom = attendanceSummaryDocument([attendanceSummaryRow("LUIZ", "126 - ALVENARIA", "ALVENARIA")], "payment_audit");
  t.after(() => dom.window.close());
  assert.equal(dom.window.document.querySelector(".chat-presence-table--batch"), null);
  assert.equal(dom.window.document.querySelector(".chat-presence-table-row")?.style.backgroundColor || "", "");
});

test("resumo de presenças múltiplas empilha campos sem comprimir textos no celular", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.chat-presence-table--batch \.chat-presence-table-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.chat-presence-table--batch \.chat-presence-table-cell\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.chat-presence-table--batch \.chat-presence-table-cell \+ \.chat-presence-table-cell\s*\{[^}]*border-left:\s*0/);
  assert.match(css, /\.chat-bubble:has\(\.chat-presence-table--batch\)\s*\{[^}]*flex:\s*1 1 0/);
});

test("mantém ver outras datas visível durante o filtro das presenças", () => {
  const markup = renderChatMarkup(signedInState({
    draft: "pessoa",
    messages: [{
      id: "pending-attendance-filter",
      role: "assistant",
      type: "poll",
      presentation: "accordion",
      databaseFilter: true,
      databaseFilterKey: "presence",
      question: "PRESENÇAS PENDENTES",
      options: [
        { id: "1985", label: "1985 - PESSOA DOZE (12/09/2026)", reply: "1985" },
        { id: "presence_other_dates", label: "📅 VER OUTRAS DATAS", reply: "presence_other_dates" },
      ],
    }],
  }));

  assert.match(markup, /📅 VER OUTRAS DATAS/);
});

for (const presentation of ["accordion", "attendance_multi_select"]) {
  test(`busca em Pendências mantém avaliar outra data mesmo sem fornecedor correspondente (${presentation})`, t => {
    const dom = new JSDOM('<main id="app"></main>');
    const root = dom.window.document.querySelector('#app');
    const view = createChatView(root);
    t.after(() => { view.destroy(); dom.window.close(); });
    const replies = [];
    view.on('select-reply', command => replies.push(command.replyId));
    view.render(signedInState({ draft: 'inexistente', messages: [{
      id: 'pending-date-search', role: 'assistant', type: 'poll', presentation,
      databaseFilter: true, databaseFilterKey: 'presence', question: 'PRESENÇAS PENDENTES DE 09/10/2026',
      options: [
        { id: 'pending_attendance_record:2229', reply: 'pending_attendance_record:2229', label: '2229 - FORNECEDOR EXEMPLO' },
        { id: 'pending_attendance_other_date', reply: 'pending_attendance_other_date', label: '📅 AVALIAR OUTRA DATA' },
      ],
    }] }));
    assert.equal(root.querySelectorAll('input[data-action="attendance-select-toggle"]').length, 0);
    const otherDate = root.querySelector('button[data-reply-id="pending_attendance_other_date"]');
    assert.ok(otherDate, 'o acesso a outra data não depende da busca por fornecedor');
    otherDate.click();
    assert.deepEqual(replies, ['pending_attendance_other_date']);
  });
}

test("não mostra tabela de fornecedor vazia no menu principal", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "main-menu",
      role: "assistant",
      type: "poll",
      question: "👉 QUAL ÁREA VOCÊ DESEJA ACESSAR?",
      change_table: { title: "⚠️ ALTERAÇÕES NO CADASTRO DO FORNECEDOR", rows: [] },
      options: [{ id: "group_supplies", label: "📦 SUPRIMENTOS", reply: "group_supplies" }],
    }],
  }));

  assert.doesNotMatch(markup, /chat-change-table/);
  assert.doesNotMatch(markup, /Nenhuma alteração identificada/);
});

test("menu inicial remove cabeçalho redundante e preserva as opções", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "main-menu-compact",
      role: "assistant",
      type: "poll",
      question: "👉 QUAL ÁREA VOCÊ DESEJA ACESSAR?",
      options: [{ id: "group_supplies", label: "📦 SUPRIMENTOS", reply: "group_supplies" }],
    }],
  }));
  const dom = new JSDOM(markup);
  const message = dom.window.document.querySelector(".chat-message--assistant");

  assert.ok(message);
  assert.ok(message.classList.contains("chat-message--initial-area-menu"), "o menu inicial tem uma classe de layout própria");
  assert.equal(message.querySelector(":scope > .chat-avatar"), null, "o avatar redundante não pode cobrir o sétimo mascote");
  const ordinary = new JSDOM(renderChatMarkup(signedInState({ messages: [{ id: "ordinary", role: "assistant", type: "text", text: "Mensagem comum" }] })));
  assert.ok(ordinary.window.document.querySelector(".chat-message--assistant > .chat-avatar"), "mensagens comuns preservam o avatar");
  ordinary.window.close();
  assert.equal(message.querySelector(".chat-bubble > strong"), null);
  assert.equal(message.querySelector(".chat-choice-card > p"), null);
  assert.match(message.textContent, /SUPRIMENTOS/);

  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.chat-message--initial-area-menu\s*\{[^}]*position:\s*relative[^}]*justify-content:\s*center/);
  assert.match(css, /\.chat-message\.chat-message--initial-area-menu \.chat-avatar\s*\{[^}]*position:\s*absolute[^}]*left:\s*0[^}]*bottom:\s*0/);
  assert.match(css, /\.chat-message--initial-area-menu \.chat-bubble\s*\{[^}]*width:\s*min\(82%,\s*640px\)/);
});

test("menu principal não exibe APPS nem o acesso direto à galeria", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "main-menu-apps",
      role: "assistant",
      type: "poll",
      question: "👉 QUAL ÁREA VOCÊ DESEJA ACESSAR?",
      options: [
        { id: "group_supplies", label: "📦 SUPRIMENTOS", reply: "group_supplies" },
        { id: "action_launch_gallery", label: "GALERIA LANÇAMENTOS", reply: "action_launch_gallery" },
      ],
    }],
  }));

  assert.doesNotMatch(markup, /data-reply-id="action_apps"/);
  assert.doesNotMatch(markup, /data-reply-id="action_launch_gallery"/);
  assert.doesNotMatch(markup, /📱 APPS/);
});

test("menu inicial não oferece o hub antigo, inclusive em respostas legadas", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const view = createChatView(dom.window.document.querySelector('#app'));
  t.after(() => { view.destroy(); dom.window.close(); });
  for (const question of ['QUAL ÁREA VOCÊ DESEJA ACESSAR?', 'DESEJA UTILIZAR ELES EM QUAL FLUXO?']) {
    const opened = [];
    const actions = ['open-contractor-control-report', 'open-holerite-report'];
    for (const action of actions) view.on(action, () => opened.push(action));
    view.render(signedInState({ messages: [{
      id: 'retired-reports-menu', role: 'assistant', type: 'poll', question,
      options: [
        { id: 'group_pending', reply: 'group_pending', label: 'PENDÊNCIAS' },
        { id: 'group_supplies', reply: 'group_supplies', label: 'SUPRIMENTOS' },
        { id: 'action_contractor_reports', reply: 'action_contractor_reports', label: 'RELATÓRIOS' },
        { id: 'home-pending-supplier-payments-report', label: 'Pagamentos Pendentes por Fornecedor' },
      ],
    }] }));
    assert.equal(dom.window.document.querySelector('[data-reply-id="action_contractor_reports"]'), null);
    assert.equal(dom.window.document.querySelector('[data-reply-id="home-pending-supplier-payments-report"]'), null);
    assert.equal(dom.window.document.querySelector('[data-action="open-pending-supplier-payments-report"]'), null);
    assert.equal(dom.window.document.querySelector('[data-action="open-supplier-workforce-report"]'), null);
    assert.equal(dom.window.document.querySelector('[data-action="open-pending-work-diaries-report"]'), null);
    for (const action of question.startsWith('QUAL ÁREA') ? actions : []) {
      const mascot = dom.window.document.querySelector('[data-action="' + action + '"]');
      assert.ok(mascot, action);
      mascot.click();
      assert.ok(opened.includes(action), action + ' continua acionável');
    }
  }
});

test("menu inicial do Energético retira as áreas do NBPAR e conserva o Power BI e o Diário", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "main-menu-powerbi",
    role: "assistant",
    type: "poll",
    question: "👉 QUAL ÁREA VOCÊ DESEJA ACESSAR?",
    options: [
      { id: "group_supplies", reply: "group_supplies", label: "📦 SUPRIMENTOS" },
      { id: "group_nb_participacoes", reply: "group_nb_participacoes", label: "🏢 NB PARTICIPAÇÕES" },
      { id: "group_personal_expenses", reply: "group_personal_expenses", label: "💰 GASTOS PESSOAIS" },
      { id: "start_pending_construction_diary", reply: "start_pending_construction_diary", label: "📔 COMEÇAR DIÁRIO DE OBRAS (24/09/2026)" },
    ],
  }] }));
  const dom = new JSDOM(markup);
  const buttons = [...dom.window.document.querySelectorAll(".chat-choice-list > .chat-choice-button")];
  assert.deepEqual(buttons.map(button => button.dataset.replyId), [
    "group_supplies",
    "action_powerbi_dashboard",
    "action_cameras",
    "action_codex",
    "start_pending_construction_diary",
  ]);
  assert.equal(buttons[1].dataset.label, "📊 POWER BI");
  assert.equal(buttons[2].textContent, "📷 CÂMERAS");
  assert.equal(buttons[3].textContent, 'CODEX');
  assert.ok(buttons[3].firstChild.matches('svg.chat-choice-button__codex-icon[aria-hidden="true"]'));
  dom.window.close();
});

test('CODEX dispatches an in-app action from the main menu', t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const opened = [];
  const replies = [];
  dom.window.open = (...args) => opened.push(args);
  view.on('select-reply', reply => replies.push(reply));
  const poll = { id: 'root', role: 'assistant', type: 'poll', question: 'QUAL ÁREA VOCÊ DESEJA ACESSAR?', options: [
    { id: 'group_supplies', label: 'SUPRIMENTOS' },
  ] };
  const state = signedInState({ messages: [poll] });
  view.render(state);
  const codexIcon = root.querySelector('[data-reply-id="action_codex"] svg path');
  codexIcon.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.deepEqual(opened, []);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].replyId, 'action_codex');
  view.render({ ...state, messages: [{ ...poll, question: 'DESEJA UTILIZAR ELES EM QUAL FLUXO?' }] });
  assert.ok(root.querySelector('[data-reply-id="action_codex"]'));
});

test("seletor de fluxo para anexos retira as áreas transferidas mesmo com IDs legados", t => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "attachment-area-menu",
    role: "assistant",
    type: "poll",
    text: "VOCÊ TEM ANEXOS. DESEJA UTILIZAR ELES EM QUAL FLUXO?",
    options: [
      { id: "group_nb", label: "🏢 NB PARTICIPAÇÕES" },
      { id: "group_finance", label: "💵 FINANCEIRO" },
      { id: "personal_expenses", label: "💰 GASTOS PESSOAIS" },
      { id: "action_powerbi_dashboard", label: "📊 POWER BI" },
      { id: "action_cameras", label: "CÂMERAS" },
    ],
  }] }));
  const dom = new JSDOM(markup);
  t.after(() => dom.window.close());
  const replies = [...dom.window.document.querySelectorAll(".chat-choice-list > .chat-choice-button")];
  assert.deepEqual(replies.map(button => button.dataset.replyId), ["group_finance", "action_powerbi_dashboard", "action_cameras", "action_codex"]);
});

test("painel Power BI usa token Microsoft no SDK e renova o token sem autenticação automática no iframe", async () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const embeds = [];
  const eventHandlers = new Map();
  const powerBiClient = {
    models: { TokenType: { Aad: 0 }, PageNavigationPosition: { Bottom: 0 } },
    embed(element, config) {
      embeds.push({ element, config });
      return { on(event, handler) { eventHandlers.set(event, handler); }, off() {} };
    },
    reset() {},
  };
  const getAccessToken = async () => "token-renovado";
  const view = createPowerBiDashboardView({ documentRef: dom.window.document, host: root, powerBiClient });

  assert.equal(await view.open({ accessToken: "token-inicial", getAccessToken }), true);
  const dialog = dom.window.document.querySelector('[role="dialog"][aria-label="Painel Power BI ENERGÉTICA"]');
  assert.ok(dialog);
  assert.equal(dialog.querySelector("iframe"), null, "o SDK deve criar o iframe depois de receber a configuração autenticada");
  assert.equal(embeds.length, 1);
  assert.equal(embeds[0].config.type, "report");
  assert.equal(embeds[0].config.id, POWERBI_REPORT_ID);
  assert.equal(embeds[0].config.accessToken, "token-inicial");
  assert.equal(embeds[0].config.tokenType, 0);
  assert.deepEqual(embeds[0].config.settings.panes, {
    filters: { visible: true, expanded: false },
    pageNavigation: { visible: true, position: 0 },
  });
  assert.match(embeds[0].config.embedUrl, /^https:\/\/app\.powerbi\.com\/reportEmbed\?/);
  assert.match(embeds[0].config.embedUrl, new RegExp(`reportId=${POWERBI_REPORT_ID}`));
  assert.doesNotMatch(embeds[0].config.embedUrl, /autoAuth=true/);
  assert.equal(await embeds[0].config.eventHooks.accessTokenProvider(), "token-renovado");
  assert.equal(dialog.querySelector('a[href^="https://app.powerbi.com/groups/me/reports/"]')?.textContent, "Abrir no Power BI");
  dialog.querySelector('[data-powerbi-close]')?.click();
  assert.equal(dom.window.document.querySelector('[role="dialog"][aria-label="Painel Power BI ENERGÉTICA"]'), null);

  view.destroy();
  dom.window.close();
});

test("cabeçalho do Power BI oferece retorno ao menu principal sem subtítulo ou faixa de conexão", async () => {
  const dom = new JSDOM('<main id="app"></main>');
  let homeCalls = 0;
  const eventHandlers = new Map();
  const powerBiClient = {
    models: { TokenType: { Aad: 0 }, PageNavigationPosition: { Bottom: 0 } },
    embed() { return { on(event, handler) { eventHandlers.set(event, handler); }, off() {} }; },
    reset() {},
  };
  const view = createPowerBiDashboardView({
    documentRef: dom.window.document,
    host: dom.window.document.querySelector("#app"),
    powerBiClient,
  });

  assert.equal(await view.open({
    accessToken: "token",
    getAccessToken: async () => "token",
    onHome: () => { homeCalls += 1; },
  }), true);

  const dialog = dom.window.document.querySelector('[role="dialog"][aria-label="Painel Power BI ENERGÉTICA"]');
  assert.ok(dialog.querySelector(".powerbi-dashboard__back"));
  assert.ok(dialog.querySelector('[data-powerbi-home][aria-label="Ir ao menu principal"]'));
  assert.deepEqual([...dialog.querySelector(".powerbi-dashboard__header").children].map(element => element.className), [
    "screen-navigation",
    "powerbi-dashboard__heading screen-navigation-title",
    "powerbi-dashboard__zoom",
    "powerbi-dashboard__direct-link",
  ]);
  assert.deepEqual([...dialog.querySelector(".screen-navigation").children].map(button => button.dataset.navigationIcon), ["↩️", "🏠"]);
  assert.equal(dialog.querySelector(".powerbi-dashboard__heading p"), null);
  assert.equal(dialog.querySelector(".powerbi-dashboard__heading h1")?.textContent, "📊 POWER BI");
  assert.equal(dialog.querySelector(".powerbi-dashboard__direct-link")?.textContent, "Abrir no Power BI");

  assert.equal(dialog.querySelector(".powerbi-dashboard__zoom").hidden, true);
  eventHandlers.get("loaded")?.();
  assert.equal(dialog.querySelector(".powerbi-dashboard__zoom").hidden, false);
  assert.equal(dialog.querySelector(".powerbi-dashboard__hint")?.hidden, true);
  dialog.querySelector("[data-powerbi-home]").click();
  assert.equal(homeCalls, 1);
  assert.equal(dom.window.document.querySelector('[role="dialog"][aria-label="Painel Power BI ENERGÉTICA"]'), null);

  view.destroy();
  dom.window.close();
});

test("menu inicial põe COMEÇAR DIÁRIO DE OBRAS por último e em vermelho", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "main-menu-diary-start",
      role: "assistant",
      type: "poll",
      question: "👉 QUAL ÁREA VOCÊ DESEJA ACESSAR?",
      options: [
        { id: "start_pending_construction_diary", reply: "start_pending_construction_diary", label: "📔 COMEÇAR DIÁRIO DE OBRAS (24/09/2026)" },
        { id: "group_supplies", reply: "group_supplies", label: "📦 SUPRIMENTOS" },
        { id: "append_today_construction_diary_photos", reply: "append_today_construction_diary_photos", label: "📷 ADICIONAR MAIS IMAGENS AO DIÁRIO DE OBRAS (24/09/2026)" },
        { id: "group_demands", reply: "group_demands", label: "📋 DEMANDAS" },
      ],
    }],
  }));
  const dom = new JSDOM(markup);
  const buttons = [...dom.window.document.querySelectorAll(".chat-choice-list > .chat-choice-button")];
  assert.deepEqual(buttons.map(button => button.dataset.replyId), [
    "group_supplies",
    "group_demands",
    "action_codex",
    "append_today_construction_diary_photos",
    "start_pending_construction_diary",
  ]);
  assert.equal(buttons.at(-1).classList.contains("chat-choice-button--danger"), true);
  assert.equal(buttons.at(-1).dataset.label, "📔 COMEÇAR DIÁRIO DE OBRAS (24/09/2026)");
  assert.equal(buttons.at(-1).textContent, "📔 DIÁRIO (24/09/2026)");
  dom.window.close();
});

test("menu inicial mantém apenas adicionar fotos no último botão azul", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "main-menu-diary-photos",
      role: "assistant",
      type: "poll",
      question: "👉 QUAL ÁREA VOCÊ DESEJA ACESSAR?",
      options: [
        { id: "append_today_construction_diary_photos", reply: "append_today_construction_diary_photos", label: "📷 ADICIONAR MAIS IMAGENS AO DIÁRIO DE OBRAS (24/09/2026)", tone: "danger" },
        { id: "group_supplies", reply: "group_supplies", label: "📦 SUPRIMENTOS" },
      ],
    }],
  }));
  const dom = new JSDOM(markup);
  const buttons = [...dom.window.document.querySelectorAll(".chat-choice-list > .chat-choice-button")];
  assert.deepEqual(buttons.map(button => button.dataset.replyId), [
    "group_supplies",
    "action_codex",
    "append_today_construction_diary_photos",
  ]);
  assert.equal(buttons.at(-1).classList.contains("chat-choice-button--danger"), false);
  assert.equal(dom.window.document.querySelector('[data-reply-id="start_pending_construction_diary"]'), null);
  dom.window.close();
});

test("menu com anexos põe COMEÇAR DIÁRIO latente depois de fotos e em vermelho", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "main-menu-with-attachments",
    role: "assistant",
    type: "poll",
    question: "1 ANEXO(S) RECEBIDO(S), DESEJA UTILIZAR ELES EM QUAL FLUXO?",
    options: [
      { id: "resume_latent_construction_diary", reply: "resume_latent_construction_diary", label: "▶️ COMEÇAR DIÁRIO DE OBRAS (24/09/2026)" },
      { id: "group_supplies", reply: "group_supplies", label: "📦 SUPRIMENTOS" },
      { id: "append_today_construction_diary_photos", reply: "append_today_construction_diary_photos", label: "📷 ADICIONAR MAIS IMAGENS AO DIÁRIO DE OBRAS" },
      { id: "group_demands", reply: "group_demands", label: "📋 DEMANDAS" },
    ],
  }] }));
  const dom = new JSDOM(markup);
  const buttons = [...dom.window.document.querySelectorAll(".chat-choice-list > .chat-choice-button")];
  assert.deepEqual(buttons.map(button => button.dataset.replyId), [
    "group_supplies", "group_demands", "action_codex", "append_today_construction_diary_photos", "resume_latent_construction_diary",
  ]);
  assert.equal(buttons.at(-1).classList.contains("chat-choice-button--danger"), true);
  assert.equal(buttons.at(-1).dataset.label, "▶️ COMEÇAR DIÁRIO DE OBRAS (24/09/2026)");
  assert.equal(buttons.at(-1).textContent, "▶️ DIÁRIO (24/09/2026)");
  dom.window.close();
});

test("diário iniciado de data anterior mantém o atalho vermelho quando é o único pendente", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "main-menu-continue-diary",
    role: "assistant",
    type: "poll",
    question: "QUAL ÁREA VOCÊ DESEJA ACESSAR?",
    options: [
      { id: "resume_latent_construction_diary", reply: "resume_latent_construction_diary", label: "▶️ CONTINUAR DIÁRIO DE OBRAS (24/09/2026)" },
      { id: "group_supplies", reply: "group_supplies", label: "📦 SUPRIMENTOS" },
    ],
  }] }));
  const dom = new JSDOM(markup);
  const buttons = [...dom.window.document.querySelectorAll(".chat-choice-list > .chat-choice-button")];
  assert.deepEqual(buttons.map(button => button.dataset.replyId), ["group_supplies", "action_codex", "resume_latent_construction_diary"]);
  assert.equal(buttons.at(-1).classList.contains("chat-choice-button--danger"), true);
  assert.equal(buttons.at(-1).dataset.label, "▶️ CONTINUAR DIÁRIO DE OBRAS (24/09/2026)");
  assert.equal(buttons.at(-1).textContent, "▶️ DIÁRIO (24/09/2026)");
  dom.window.close();
});

test("atalho vermelho abre a fila de diários e mantém a retomada direta disponível", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "main-menu-several-pending-diaries",
    role: "assistant",
    type: "poll",
    question: "QUAL ÁREA VOCÊ DESEJA ACESSAR?",
    options: [
      { id: "resume_latent_construction_diary", reply: "resume_latent_construction_diary", label: "▶️ CONTINUAR DIÁRIO DE OBRAS (24/09/2026)" },
      { id: "start_pending_construction_diary", reply: "start_pending_construction_diary", label: "📔 COMEÇAR DIÁRIO DE OBRAS" },
    ],
  }] }));
  const dom = new JSDOM(markup);
  const buttons = [...dom.window.document.querySelectorAll(".chat-choice-list > .chat-choice-button")];
  assert.deepEqual(buttons.map(button => button.dataset.replyId), ["action_codex", "resume_latent_construction_diary", "start_pending_construction_diary"]);
  assert.deepEqual(buttons.filter(button => button.classList.contains("chat-choice-button--danger")), [buttons.at(-1)]);
  assert.equal(buttons.at(-1).textContent, "📔 DIÁRIO");
  dom.window.close();
});

test("visita em obra aparece apenas no submenu Lançamentos, abaixo do anexo a pedido", () => {
  const suppliesMarkup = renderChatMarkup(signedInState({
    messages: [{
      id: "supplies-launch-menu",
      role: "assistant",
      type: "poll",
      question: "📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "new_document", label: "📄 LANÇAMENTOS", reply: "new_document" },
        { id: "action_construction_visit", label: "🏗️ APONTAR VISITA EM OBRA", reply: "action_construction_visit" },
        { id: "payment", label: "💳 PROVISÃO DE PAGAMENTO E DESPESAS RECORRENTES", reply: "payment" },
        { id: "registrations", label: "🗂️ EFETUAR CADASTROS", reply: "registrations" },
      ],
    }],
  }));

  assert.match(suppliesMarkup, /chat-message chat-message--assistant chat-message--launch-menu/);
  assert.match(suppliesMarkup, /class="chat-choice-columns chat-choice-columns--launch-menu"/);
  const suppliesDom = new JSDOM(suppliesMarkup);
  const suppliesDoc = suppliesDom.window.document;
  assert.equal(suppliesDoc.querySelector('[data-reply-id="action_construction_visit"]'), null);
  assert.equal(suppliesDoc.querySelector(".chat-supplies-heading"), null);
  assert.equal(suppliesDoc.querySelector(".chat-message--launch-menu .chat-bubble > strong"), null);
  assert.doesNotMatch(suppliesDoc.querySelector(".chat-message--launch-menu .chat-choice-card").textContent, /QUAL FLUXO VOCÊ DESEJA INICIAR/);
  const supplyPairs = [...suppliesDoc.querySelectorAll(".chat-supplies-pair")];
  assert.deepEqual(supplyPairs.map(pair => [...pair.querySelectorAll("[data-reply-id]")].map(button => button.dataset.replyId)), [
    ["new_document", "action_orders_gallery", "action_launch_gallery", "action_notas_fiscais_sefaz_gallery"],
    ["payment", "action_payment_programming_gallery", "action_provision_description_gallery", "action_recurring_expenses_gallery", "action_dda_gallery"],
  ]);
  assert.equal((suppliesMarkup.match(/data-gallery-button/g) || []).length, 8);
  assert.ok(suppliesDoc.querySelector('.chat-supplies-extra-pair [data-reply-id="action_registration_hub"][data-gallery-button]'));
  assert.equal(supplyPairs[0].classList.contains("chat-supplies-pair--three-galleries"), true);
  assert.equal(supplyPairs[1].classList.contains("chat-supplies-pair--four-galleries"), true);
  assert.deepEqual([...suppliesDoc.querySelectorAll(".chat-supplies-extras__primary [data-reply-id]")].map(button => button.dataset.replyId), ["registrations"]);
  assert.doesNotMatch(suppliesMarkup, /<article class="chat-message chat-message--assistant chat-message--launch-menu"><span class="chat-avatar/);
  assert.doesNotMatch(suppliesMarkup, /📱 APPS/);
  suppliesDom.window.close();

  const launchesMarkup = renderChatMarkup(signedInState({
    messages: [{
      id: "supply-launches-submenu",
      role: "assistant",
      type: "poll",
      question: "🧾 EFETUAR LANÇAMENTO\nQUAL OPERAÇÃO DE LANÇAMENTO VOCÊ DESEJA EFETUAR?",
      options: [
        { id: "action_launch", label: "🧾 EFETUAR LANÇAMENTO", reply: "action_launch" },
        { id: "action_pending_order_registration", label: "🛒 EFETUAR CADASTRO DE PEDIDO (NOTAS PENDENTES)", reply: "action_pending_order_registration" },
        { id: "action_pending_order_attachment", label: "📎 ADICIONAR UM ANEXO A UM PEDIDO", reply: "action_pending_order_attachment" },
        { id: "action_construction_visit", label: "🏗️ APONTAR VISITA EM OBRA", reply: "action_construction_visit" },
      ],
    }],
  }));
  const launchesDom = new JSDOM(launchesMarkup);
  assert.deepEqual(
    [...launchesDom.window.document.querySelectorAll(".chat-choice-list [data-reply-id]")].map(button => button.dataset.replyId),
    ["action_launch", "action_pending_order_registration", "action_pending_order_attachment", "action_construction_visit"],
  );
  launchesDom.window.close();
});

test("menu de Suprimentos não restaura visita em obra antiga quando o rótulo mudou", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "supplies-legacy-visit",
      role: "assistant",
      type: "poll",
      question: "📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "action_supply_launches", label: "🧾 LANÇAMENTOS", reply: "action_supply_launches" },
        { id: "action_construction_visit", label: "🏗️ VISITA EM OBRA", reply: "action_construction_visit" },
      ],
    }],
  }));
  const dom = new JSDOM(markup);
  assert.equal(dom.window.document.querySelector('[data-reply-id="action_construction_visit"]'), null);
  dom.window.close();
});

test("Efetuar Cadastros alinha cada galeria à direita do cadastro correspondente", () => {
  const expected = [
    ["action_register_supply_group", "📁 CADASTRAR GRUPO", "action_group_gallery", "GALERIA GRUPO"],
    ["action_register_supply_family", "📁 CADASTRAR FAMÍLIA", "action_family_gallery", "GALERIA FAMÍLIA"],
    ["action_register_supply_subfamily", "📁 CADASTRAR SUBFAMÍLIA", "action_subfamily_gallery", "GALERIA SUBFAMÍLIA"],
    ["action_register_supply_product", "📦 CADASTRAR PRODUTO", "action_product_gallery", "GALERIA PRODUTO"],
    ["register_supplier", "🤝 CADASTRAR FORNECEDOR", "action_supplier_gallery", "GALERIA FORNECEDOR"],
    ["register_account", "🏦 CADASTRAR CONTA", "action_account_gallery", "GALERIA CONTA"],
    ["register_material_type", "🏷️ CADASTRAR TIPO DE MATERIAL", "action_material_type_gallery", "GALERIA TIPO DE MATERIAL"],
    ["action_register_supply_measurement_unit", "📏 CADASTRO DE UNIDADES", "action_unit_of_measure_gallery", "GALERIA UNIDADE DE MEDIDA"],
  ];
  for (const indices of [[7, 3, 5, 0, 6, 2, 1, 4], [7, 3, 5, 0, 2, 4]]) {
    const dom = new JSDOM(renderChatMarkup(signedInState({
      messages: [{
        id: "supply-registrations", role: "assistant", type: "poll",
        question: "📦 SUPRIMENTOS\\\nEFETUAR CADASTROS\\\nO QUE VOCÊ DESEJA CADASTRAR?",
        options: [
          { id: "action_supplier_gallery", label: "GALERIA FORNECEDOR" },
          { id: "register_city", label: "CADASTRAR CIDADE" },
          ...indices.map(index => {
            const [reply, label] = expected[index];
            return { id: reply, reply, label };
          }),
        ],
      }],
    })));
    const doc = dom.window.document;
    assert.equal(doc.querySelector(".chat-message--registration-menu .chat-avatar"), null);
    const rows = [...doc.querySelector(".chat-choice-columns--registration-menu").children];
    assert.deepEqual(rows.map(row => [...row.querySelectorAll("[data-reply-id]")].map(button => button.dataset.replyId)),
      [...expected.filter((_, index) => indices.includes(index)).map(([register, , gallery]) => [register, gallery]), ["register_city"]]);
    assert.deepEqual(rows.flatMap(row => [...row.querySelectorAll(".chat-choice-button--gallery")].map(button => button.textContent)),
      expected.filter((_, index) => indices.includes(index)).map(([, , , title]) => title));
    dom.window.close();
  }
});

test("botões principais de Suprimentos ocupam a altura das galerias correspondentes", () => {
  const suppliesMarkup = renderChatMarkup(signedInState({
    messages: [{
      id: "supplies-launch-menu-height",
      role: "assistant",
      type: "poll",
      question: "📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "new_document", label: "📄 LANÇAMENTOS", reply: "new_document" },
        { id: "action_construction_visit", label: "🏗️ APONTAR VISITA EM OBRA", reply: "action_construction_visit" },
        { id: "payment", label: "💳 PROVISÃO DE PAGAMENTO", reply: "payment" },
      ],
    }],
  }));
  const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

  const dom = new JSDOM(suppliesMarkup);
  const pairs = [...dom.window.document.querySelectorAll(".chat-supplies-pair")];
  assert.deepEqual(pairs.map(pair => pair.querySelector(".chat-supplies-pair__primary [data-reply-id]")?.dataset.replyId), ["new_document", "payment"]);
  assert.deepEqual(pairs.map(pair => [...pair.querySelectorAll(".chat-gallery-actions button")].map(button => button.textContent)), [
    ["PEDIDOS", "LANÇAMENTOS", "NOTAS FISCAIS SEFAZ"],
    ["PGTOS PREVISTOS", "DESCRITIVO PROVISÃO", "DESPESAS RECORRENTES", "GALERIA DDA"],
  ]);
  assert.match(styles, /\.chat-supplies-pair\s*\{[^}]*min-height:\s*calc\(2\s*\*\s*var\(--supplies-gallery-height\)\s*\+\s*var\(--supplies-gap\)\)/s);
  assert.match(styles, /\.chat-choice-columns--launch-menu \.chat-gallery-actions\s*\{[^}]*grid-template-rows:\s*repeat\(2,\s*minmax\(var\(--supplies-gallery-height\),\s*1fr\)\)/s);
  assert.match(styles, /\.chat-supplies-pair, \.chat-supplies-extras\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
  dom.window.close();
});

test("Galeria Pgtos Previstos fica abaixo de Gal. Lançamentos e à direita da Provisão", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "supplies-payment-gallery-menu",
      role: "assistant",
      type: "poll",
      question: "📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "new_document", label: "📄 LANÇAMENTOS", reply: "new_document" },
        { id: "payment", label: "💳 PROVISÃO DE PAGAMENTO E DESPESAS RECORRENTES", reply: "payment" },
        { id: "registrations", label: "🗂️ EFETUAR CADASTROS", reply: "registrations" },
        { id: "data", label: "📊 OBTER DADOS", reply: "data" },
        { id: "quote", label: "📝 NOVA COTAÇÃO", reply: "quote" },
        { id: "assets", label: "🏷️ IMOBILIZADOS", reply: "assets" },
      ],
    }],
  }));
  const dom = new JSDOM(markup);
  const pairs = [...dom.window.document.querySelectorAll(".chat-supplies-pair")];
  assert.deepEqual([...pairs[1].querySelectorAll("[data-reply-id]")].map(button => [button.dataset.replyId, button.textContent]), [
    ["payment", "📅PGTO PROVISÃO E RECORRENTES"],
    ["action_payment_programming_gallery", "PGTOS PREVISTOS"],
    ["action_provision_description_gallery", "DESCRITIVO PROVISÃO"],
    ["action_recurring_expenses_gallery", "DESPESAS RECORRENTES"],
    ["action_dda_gallery", "GALERIA DDA"],
  ]);
  assert.equal(pairs[1].querySelector('[data-reply-id="payment"]').dataset.label, "💳 PROVISÃO DE PAGAMENTO E DESPESAS RECORRENTES");
  assert.deepEqual([...dom.window.document.querySelectorAll(".chat-supplies-extras__primary [data-reply-id]")].map(button => button.dataset.replyId), ["registrations", "quote", "assets"]);
  assert.equal(dom.window.document.querySelector('[data-reply-id="data"]'), null);
  assert.deepEqual([...dom.window.document.querySelectorAll(".chat-supplies-extra-pair")].map(pair => [...pair.querySelectorAll("[data-reply-id]")].map(button => button.dataset.replyId)), [
    ["registrations", "action_registration_hub"], ["quote", "action_quote_gallery"], ["assets", "action_asset_hub"],
  ]);
  dom.window.close();
});

test("Suprimentos coloca Imobilizados cinza à direita e abre a escolha de galerias sem duplicar", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const selected = [];
  t.after(() => { view.destroy(); dom.window.close(); });
  view.on("select-reply", event => selected.push(event.replyId));

  view.render(signedInState({
    messages: [{
      id: "supplies-assets-gallery",
      role: "assistant",
      type: "poll",
      question: "📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "action_supply_launches", label: "🧾 LANÇAMENTOS", reply: "action_supply_launches" },
        { id: "action_supply_provisions", label: "💳 PROVISÃO DE PAGAMENTO E DESPESAS RECORRENTES", reply: "action_supply_provisions" },
        { id: "action_supply_fixed_assets", label: "🏷️ IMOBILIZADOS", reply: "action_supply_fixed_assets" },
        { id: "action_asset_gallery", label: "GALERIA ANTIGA", reply: "action_asset_gallery" },
      ],
    }],
  }));

  const assetPrimary = root.querySelector('[data-reply-id="action_supply_fixed_assets"]');
  const assetRow = assetPrimary?.closest(".chat-supplies-extra-pair");
  assert.deepEqual([...assetRow.querySelectorAll("[data-reply-id]")].map(button => button.dataset.replyId),
    ["action_supply_fixed_assets", "action_asset_hub"]);
  const galleryButton = assetRow.querySelector('[data-reply-id="action_asset_hub"]');
  assert.equal(root.querySelectorAll('[data-reply-id="action_asset_hub"]').length, 1);
  assert.equal(root.querySelectorAll('[data-reply-id="action_asset_gallery"]').length, 0);
  assert.equal(galleryButton.textContent, "IMOBILIZADOS");
  assert.equal(galleryButton.hasAttribute("data-gallery-button"), true);

  galleryButton.click();
  assert.deepEqual(selected, ["action_asset_hub"]);
});

test("menu de Demandas remove o avatar e coloca Galeria Tarefas à direita de Adicionar uma nova tarefa", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "demands-task-menu",
      role: "assistant",
      type: "poll",
      question: "👉 📋 DEMANDAS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "add_task", label: "📝 ADICIONAR UMA NOVA TAREFA", reply: "add_task" },
        { id: "finish_task", label: "✅ FINALIZAR UMA TAREFA", reply: "finish_task" },
        { id: "delegate_task", label: "👥 CRIAR UMA TAREFA DELEGADA", reply: "delegate_task" },
        { id: "recurring_task", label: "🔁 CADASTRAR TAREFA RECORRENTE", reply: "recurring_task" },
      ],
    }],
  }));
  const dom = new JSDOM(markup);
  const message = dom.window.document.querySelector(".chat-message--demand-menu");
  const pairs = [...message.querySelectorAll(".chat-menu-gallery-pair")];
  assert.ok(message);
  assert.equal(message.querySelector(".chat-avatar"), null);
  assert.deepEqual(pairs.map(pair => [...pair.querySelectorAll('[data-reply-id]')].map(button => button.dataset.replyId)), [
    ['add_task', 'action_tasks_gallery'], ['finish_task'], ['delegate_task', 'action_delegated_tasks_gallery'], ['recurring_task', 'action_recurring_tasks_gallery'],
  ]);
  assert.equal(message.querySelectorAll("[data-gallery-button]").length, 3);
  assert.doesNotMatch(markup, /📱 APPS/);
  const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.chat-choice-columns--task-menu\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\) minmax\(0,\s*1fr\)/s);
  dom.window.close();
});

test("botões de todas as galerias têm cantos arredondados como os azuis e mantêm o cinza", () => {
  const messages = [
    {
      id: "gallery-style-launch",
      role: "assistant",
      type: "poll",
      question: "📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "new_document", label: "📄 LANÇAMENTOS", reply: "new_document" },
        { id: "payment", label: "💳 PROVISÃO DE PAGAMENTO", reply: "payment" },
      ],
    },
    {
      id: "gallery-style-registration",
      role: "assistant",
      type: "poll",
      question: "📦 SUPRIMENTOS\nEFETUAR CADASTROS\nQUAL CADASTRO VOCÊ DESEJA EFETUAR?",
      options: [
        { id: "register_group", label: "CADASTRAR GRUPO", reply: "register_group" },
        { id: "register_family", label: "CADASTRAR FAMÍLIA", reply: "register_family" },
        { id: "register_subfamily", label: "CADASTRAR SUBFAMÍLIA" },
        { id: "register_product", label: "CADASTRAR PRODUTO" },
        { id: "register_supplier", label: "CADASTRAR FORNECEDOR" },
        { id: "register_account", label: "CADASTRAR CONTA" },
        { id: "register_material_type", label: "CADASTRAR TIPO DE MATERIAL" },
        { id: "register_unit", label: "CADASTRAR UNIDADE DE MEDIDA" },
      ],
    },
    {
      id: "gallery-style-demands",
      role: "assistant",
      type: "poll",
      question: "📋 DEMANDAS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "add_task", label: "ADICIONAR UMA NOVA TAREFA", reply: "add_task" },
        { id: "finish_task", label: "FINALIZAR UMA TAREFA", reply: "finish_task" },
      ],
    },
  ];
  const markup = renderChatMarkup(signedInState({ messages }));
  const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const dom = new JSDOM(markup);
  const styleElement = dom.window.document.createElement("style");
  styleElement.textContent = styles;
  dom.window.document.head.append(styleElement);

  const blueButton = dom.window.document.querySelector('.chat-registration-pair [data-reply-id="register_group"]');
  const expectedRadius = dom.window.getComputedStyle(blueButton).borderRadius;
  const galleryButtons = [...dom.window.document.querySelectorAll(".chat-gallery-actions .chat-choice-button--gallery, .chat-registration-pair .chat-choice-button--gallery")];

  assert.equal(expectedRadius, "14px");
  assert.equal(galleryButtons.length, 16);
  for (const button of galleryButtons) {
    assert.equal(dom.window.getComputedStyle(button).borderRadius, expectedRadius, button.textContent);
    assert.equal(dom.window.getComputedStyle(button).backgroundColor, "rgb(69, 76, 83)", button.textContent);
  }

  dom.window.close();
});

test("exibe tamanhos da compactação em KB ou MB, nunca em bytes", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "compression-preview",
      role: "assistant",
      type: "text",
      text: "🗜️ PRÉVIA COMPRIMIDA — 495152 → 313057 bytes.",
    }, {
      id: "compression-large",
      role: "assistant",
      type: "text",
      text: "Original 2500000 bytes; compactado 1250000 bytes.",
    }],
  }));

  assert.match(markup, /495\.2 KB → 313\.1 KB \(36\.8% de redução\)/);
  assert.match(markup, /Original 2\.5 MB; compactado 1\.3 MB \(50\.0% de redução\)/);
  assert.doesNotMatch(markup, /bytes/);
});

test("renderiza comparação lado a lado do anexo original e comprimido com escolhas separadas", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "compression-choice",
      role: "assistant",
      type: "poll",
      question: "Deseja escolher uma versão do anexo?",
      attachment_compression_preview: {
        original: {
          fileName: "comprovante.pdf",
          mimeType: "application/pdf",
          size: 6_400_000,
          previewUrl: "/media/original-preview",
        },
        compressed: {
          fileName: "comprovante.pdf",
          mimeType: "application/pdf",
          size: 232_780,
          previewUrl: "/media/compressed-preview",
        },
      },
      options: [
        { id: "attachment_compression_use", reply: "attachment_compression_use", label: "SIM" },
        { id: "attachment_compression_keep", reply: "attachment_compression_keep", label: "NÃO" },
      ],
    }],
  }));

  assert.match(markup, /class="chat-compression-preview"/);
  assert.match(markup, /ORIGINAL — 6\.4 MB/);
  assert.match(markup, /COMPRIMIDA — 232\.8 KB/);
  assert.ok(markup.indexOf("ORIGINAL — 6.4 MB") < markup.indexOf("COMPRIMIDA — 232.8 KB"));
  assert.match(markup, /src="\/media\/original-preview"/);
  assert.match(markup, /src="\/media\/compressed-preview"/);
  assert.match(markup, /data-reply-id="attachment_compression_keep"[^>]*>Usar original/);
  assert.match(markup, /data-reply-id="attachment_compression_use"[^>]*>Usar comprimida/);
});

test("novos ids da prévia mantêm uma escolha por versão do anexo", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
    id: "compression-preview", role: "assistant", type: "poll", question: "Qual versão deseja usar?",
    attachment_compression_preview: {
      original: { fileName: "nota.pdf", mimeType: "application/pdf", size: 8_000_000 },
      compressed: { fileName: "nota.pdf", mimeType: "application/pdf", size: 400_000 },
    },
    options: [
      { id: "attachment_compression_use_compressed", label: "Usar comprimida" },
      { id: "attachment_compression_use_original", label: "Usar original" },
    ],
  }] })));
  const cards = dom.window.document.querySelectorAll(".chat-compression-preview__card");
  assert.equal(cards[0].querySelector('[data-reply-id="attachment_compression_use_original"]')?.textContent, "Usar original");
  assert.equal(cards[1].querySelector('[data-reply-id="attachment_compression_use_compressed"]')?.textContent, "Usar comprimida");
  assert.equal(dom.window.document.querySelectorAll('[data-reply-id="attachment_compression_use_compressed"]').length, 1);
  assert.equal(dom.window.document.querySelectorAll('[data-reply-id="attachment_compression_use_original"]').length, 1);
  dom.window.close();
});

test("menu de compressão mostra quatro níveis com limites e reduções sem prévia", () => {
  for (const prefix of ["attachment_compression_level_", "compression_level_"]) {
    const levels = [
      ["low", "BAIXA — até 10 MB; redução mínima de 25%"],
      ["medium", "MÉDIA — até 5 MB; redução mínima de 50%"],
      ["high", "ALTA — até 1 MB; redução mínima de 80%"],
      ["very_high", "MUITO ALTA — até 500 KB; redução mínima de 90%"],
    ];
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
      id: "levels", role: "assistant", type: "poll", question: "Escolha o nível de compressão",
      options: levels.map(([level, label]) => ({ id: `${prefix}${level}`, label })),
    }] })));
    for (const [level, label] of levels) {
      const button = dom.window.document.querySelector(`[data-reply-id="${prefix}${level}"]`);
      assert.equal(button?.textContent, label);
      assert.equal(button.disabled, false);
    }
    assert.equal(dom.window.document.querySelector(".chat-compression-preview"), null);
    dom.window.close();
  }
});

test("compressão sem prévia comparativa mantém visíveis os botões de escolher a versão", () => {
  for (const options of [
    [{ id: "attachment_compression_level_high", label: "ALTA COMPRESSÃO" }, { id: "attachment_compression_use_original", label: "MANTER ORIGINAL" }],
    [{ id: "attachment_compression_use", label: "USAR COMPRIMIDA" }, { id: "attachment_compression_keep", label: "MANTER ORIGINAL" }],
  ]) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{ role: "assistant", type: "poll", question: "Escolha o anexo", options }] })));
    for (const option of options) {
      const button = dom.window.document.querySelector(`[data-reply-id="${option.id}"]`);
      assert.equal(button?.textContent, option.label);
      assert.equal(button?.disabled, false);
    }
    dom.window.close();
  }
});

test("renderiza enquete como opções grandes e mídia como ação protegida", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [
      {
        id: "poll-1",
        role: "assistant",
        type: "poll",
        question: "Escolha",
        options: [{ id: "yes", label: "Sim", reply: "reply_yes" }],
      },
      {
        id: "media-1",
        role: "assistant",
        type: "document",
        fileName: "resumo.pdf",
        mediaUrl: "/api/portal-media/id",
      },
    ],
  }));

  assert.match(markup, /data-action="select-reply"/);
  assert.match(markup, /data-reply-id="reply_yes"/);
  assert.match(markup, /data-action="open-media"/);
  assert.match(markup, /data-message-id="media-1"/);
});

test("envia o identificador vinculado à etapa quando a opção também possui resposta numérica", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "branch-poll",
      role: "assistant",
      type: "poll",
      question: "QUAL É A FILIAL?",
      options: [{
        id: "choice:filial_despesa_recorrente:5",
        reply: "5",
        label: "5 - 004 - EDIFÍCIO XAVANTE",
      }],
    }],
  }));

  assert.match(markup, /data-reply-id="choice:filial_despesa_recorrente:5"/);
  assert.doesNotMatch(markup, /data-reply-id="5"/);
});

test("digitação em lista de banco solicita filtro sem precisar enviar", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const filters = [];
  view.on("database-filter-changed", command => filters.push(command));
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [{
      id: "products",
      role: "assistant",
      type: "poll",
      question: "QUAL O PRODUTO?",
      databaseFilter: true,
      databaseFilterKey: "document_signing_payment_product",
      options: [{ id: "3", label: "ARGAMASSA", reply: "3" }],
    }],
  }));

  const draft = root.querySelector('[data-role="draft"]');
  assert.equal(draft.dataset.databaseFilterKey, "document_signing_payment_product");
  draft.value = "are";
  draft.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

  assert.deepEqual(filters.map(({ value, filterKey }) => ({ value, filterKey })), [{
    value: "are",
    filterKey: "document_signing_payment_product",
  }]);

  view.destroy();
  dom.window.close();
});

test('descrição própria mostra compositor de uso duplo e preserva filtro nas atualizações', t => {
  const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector('main');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const filters = [], submitted = [];
  view.on('database-filter-changed', command => filters.push(command));
  view.on('send-text', command => submitted.push(command));
  const state = signedInState({ messages: [{ id: 'activity', role: 'assistant', type: 'poll',
    question: 'QUAL É A DESCRIÇÃO DA ATIVIDADE EXECUTADA? DIGITE SUA PRÓPRIA DESCRIÇÃO E CLIQUE EM ENVIAR.',
    databaseFilter: true, databaseFilterKey: 'atividade_demonstrativo_etapa', acceptsCustomText: true,
    options: [{ id: 'choice:atividade_demonstrativo_etapa:134', label: '134 - ALVENARIA QA' }] }] });
  for (const draftValue of ['', 'Limpeza própria']) {
    view.render({ ...state, draft: draftValue });
    assert.equal(root.querySelector('[data-role="draft"]').placeholder, 'Filtre ou digite sua descrição…');
  }
  const draft = root.querySelector('[data-role="draft"]');
  draft.value = 'alv';
  draft.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(filters.at(-1).filterKey, 'atividade_demonstrativo_etapa');
  assert.equal(filters.at(-1).value, 'alv');
  root.querySelector('[data-action="send-text"]').click();
  assert.equal(submitted.length, 1);
  view.render(signedInState({ messages: [{ ...state.messages[0], id: 'other', acceptsCustomText: false }] }));
  assert.equal(root.querySelector('[data-role="draft"]').placeholder, 'Digite para filtrar…');
});

test("filtro preserva a ação de cadastro existente quando não corresponde ao texto digitado", () => {
  const markup = renderChatMarkup(signedInState({
    draft: "Swi",
    messages: [{
      id: "supplier-filter",
      role: "assistant",
      type: "poll",
      question: "QUAL FORNECEDOR?",
      databaseFilter: true,
      databaseFilterKey: "supplier",
      options: [
        { id: "supplier:17", label: "17 - WILLIAM SILVA", reply: "17" },
        { id: "supplier:18", label: "18 - MARIA SOUZA", reply: "18" },
        { id: "register_supplier", label: "➕ CADASTRAR FORNECEDOR", reply: "register_supplier" },
      ],
    }],
  }));

  assert.match(markup, /CADASTRAR FORNECEDOR/);
  assert.doesNotMatch(markup, /MARIA SOUZA/);
  assert.doesNotMatch(markup, /WILLIAM SILVA/);
});

test("filtro mantém CADASTRAR NOVO com emoji mesmo quando nenhum registro corresponde", () => {
  const markup = renderChatMarkup(signedInState({
    draft: "Swi",
    messages: [{
      id: "supplier-filter-no-match",
      role: "assistant",
      type: "poll",
      question: "QUAL FORNECEDOR?",
      databaseFilter: true,
      databaseFilterKey: "supplier",
      options: [
        { id: "supplier:17", label: "17 - WILLIAM SILVA", reply: "17" },
        { id: "create_supplier", label: "➕ CADASTRAR NOVO FORNECEDOR", reply: "create_supplier" },
      ],
    }],
  }));

  assert.match(markup, /CADASTRAR NOVO FORNECEDOR/);
  assert.doesNotMatch(markup, /WILLIAM SILVA/);
});

test("agrupamento remoto mantém resultados por nome completo, ID e texto normalizado sem refiltrar", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const selected = [];
  view.on('select-reply', command => selected.push(command));
  const supplier = Object.freeze({
    id: 'choice:fornecedor_agrupador_lancamento:804', reply: '804',
    label: '804 - JOSÉ GERALDO DOS SANTOS', source_values: { ID: '000804' },
  });
  const registration = Object.freeze({ id: 'register_supplier', reply: 'register_supplier', label: '➕ CADASTRAR FORNECEDOR' });
  for (const question of [
    'QUAL FORNECEDOR DEVE AGRUPAR O NOVO PEDIDO?',
    'HÁ MAIS DE UM FORNECEDOR NAS LINHAS. QUAL FORNECEDOR DEVE SER USADO PARA AGRUPAR O NOVO PEDIDO?',
  ]) {
    for (const draft of ['Jose Geraldo dos Santos', '000804', 'J.G. Santos', '']) {
      view.render(signedInState({ draft, messages: [{
        id: 'remote-grouping', role: 'assistant', type: 'poll', question,
        databaseFilter: true, databaseFilterKey: 'fornecedor_agrupador_lancamento',
        options: [supplier, registration],
      }] }));
      assert.equal(root.querySelector('[data-role="draft"]').dataset.databaseFilterKey, 'fornecedor_agrupador_lancamento');
      const buttons = [...root.querySelectorAll('.chat-choice-button[data-reply-id]')];
      assert.deepEqual(buttons.map(button => button.dataset.replyId), [supplier.id, 'register_supplier'], draft);
      buttons[0].click();
      assert.equal(selected.at(-1).replyId, supplier.id);
      assert.equal(selected.at(-1).label, '804 - JOSÉ GERALDO DOS SANTOS');
    }
  }
});

test("filtra fornecedores do agrupamento de lançamento múltiplo enquanto digita sem metadados da VM", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    messages: [{
      id: "multiple-launch-supplier",
      role: "assistant",
      type: "poll",
      question: "🏢 👥 HÁ MAIS DE UM FORNECEDOR NAS LINHAS. QUAL FORNECEDOR DEVE SER USADO PARA AGRUPAR O NOVO PEDIDO? CASO DESEJE FILTRAR, DIGITE UM TEXTO.",
      options: [
        { id: "1", label: "1 - JOSÉ GERALDO DOS SANTOS", reply: "1" },
        { id: "2", label: "2 - FELICIANO ROGÉRIO DA SILVA", reply: "2" },
        { id: "3", label: "3 - HELISON ROSA LUIS", reply: "3" },
        { id: "4", label: "4 - SWILE", reply: "4" },
        { id: "5", label: "5 - COFERMETA", reply: "5" },
      ],
    }],
  });
  const filters = [];
  view.on("draft-changed", command => view.render({ ...state, draft: command.value }));
  view.on("database-filter-changed", command => filters.push(command));
  view.render(state);

  const draft = root.querySelector('[data-role="draft"]');
  assert.equal(draft.placeholder, "Digite para filtrar…");
  assert.equal(draft.dataset.databaseFilterKey, undefined);
  draft.value = "Swi";
  draft.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

  assert.equal(root.querySelectorAll(".chat-choice-button").length, 1);
  assert.match(root.textContent, /4 - SWILE/);
  assert.doesNotMatch(root.textContent, /JOSÉ GERALDO|FELICIANO|HELISON|COFERMETA/);
  assert.deepEqual(filters, [], "a busca local não deve ser enviada como resposta do fluxo");

  view.destroy();
  dom.window.close();
});

test("filtro do fornecedor em lançamento múltiplo aceita nomes com mais de duas palavras", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    messages: [{
      id: "multiple-launch-supplier-long-name",
      role: "assistant",
      type: "poll",
      question: "HÁ MAIS DE UM FORNECEDOR NAS LINHAS. QUAL FORNECEDOR DEVE SER USADO PARA AGRUPAR O NOVO PEDIDO?",
      options: [
        { id: "1", label: "1 - JOSÉ GERALDO DOS SANTOS", reply: "1" },
        { id: "2", label: "2 - FELICIANO ROGÉRIO DA SILVA", reply: "2" },
      ],
    }],
  });
  view.on("draft-changed", command => view.render({ ...state, draft: command.value }));
  view.render(state);

  const draft = root.querySelector('[data-role="draft"]');
  draft.value = "José Geraldo dos Santos";
  draft.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

  assert.equal(root.querySelectorAll(".chat-choice-button").length, 1);
  assert.match(root.textContent, /JOSÉ GERALDO DOS SANTOS/);
  assert.doesNotMatch(root.textContent, /FELICIANO/);

  view.destroy();
  dom.window.close();
});

test("mantém unidade de medida com estrela no topo e ordena as demais por ID crescente", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({
    messages: [{
      id: "product-unit-filter",
      role: "assistant",
      type: "poll",
      question: "📦 📏 QUAL É A UNIDADE DE MEDIDA DO PRODUTO? CASO DESEJE FILTRAR, DIGITE UM TEXTO.",
      databaseFilter: true,
      databaseFilterKey: "product-unit",
      options: [
        { id: "27", reply: "27", label: "27 - CAIXA" },
        { id: "13", reply: "13", label: "13 - m" },
        { id: "3", reply: "3", label: "3 - UN" },
        { id: "19", reply: "19", label: "19 - MÊS" },
        { id: "11", reply: "11", label: "11 - ⭐ DIÁRIA (PADRÃO DO PRODUTO)" },
      ],
    }],
  })));

  const buttons = Array.from(dom.window.document.querySelectorAll(".chat-choice-button[data-reply-id]"));
  const labels = buttons.map(button => button.textContent.trim());
  assert.deepEqual(labels, [
    "11 - ⭐ DIÁRIA (PADRÃO DO PRODUTO)",
    "3 - UN",
    "13 - m",
    "19 - MÊS",
    "27 - CAIXA",
  ]);
  assert.deepEqual(buttons.map(button => button.dataset.replyId), ["11", "3", "13", "19", "27"]);
  dom.window.close();
});

test("mantém no seletor de unidade a ordem de frequência enviada pelo servidor, inclusive ao filtrar", () => {
  const state = signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO" },
    messages: [{
      id: "product-unit-frequency",
      role: "assistant",
      type: "poll",
      question: "📦 📏 QUAL É A UNIDADE DE MEDIDA DO PRODUTO? CASO DESEJE FILTRAR, DIGITE UM TEXTO.",
      presentation: "product_unit_frequency",
      databaseFilter: true,
      databaseFilterKey: "unidade_produto_cadastro",
      options: [
        { id: "9", reply: "9", label: "9 - m³" },
        { id: "5", reply: "5", label: "5 - t" },
        { id: "7", reply: "7", label: "7 - m²" },
      ],
    }],
  });
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.on("draft-changed", command => view.render({ ...state, draft: command.value }));
  view.render(state);

  const replyIds = () => Array.from(root.querySelectorAll(".chat-choice-button[data-reply-id]"))
    .map(button => button.dataset.replyId);
  assert.deepEqual(replyIds(), ["9", "5", "7"]);

  const draft = root.querySelector('[data-role="draft"]');
  draft.value = "m";
  draft.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.deepEqual(replyIds(), ["9", "7"]);

  view.destroy();
  dom.window.close();
});

test("lista de produtos EPI combina checkbox desmarcado com o botão de quantidade personalizada", () => {
  const poll = {
    id: "epi-products",
    role: "assistant",
    type: "poll",
    question: "📦 🦺 QUAL PRODUTO EPI FOI ENTREGUE?",
    databaseFilter: true,
    databaseFilterKey: "document_signing_epi_product",
    options: [{
      id: "612",
      reply: "612",
      label: "612 - CAPACETE DE SEGURANÇA (UN)",
      source_values: { PRODUTO: "CAPACETE DE SEGURANÇA", UNIDADE: "UN" },
    }],
  };
  const baseState = signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [poll],
  });

  const uncheckedMarkup = renderChatMarkup(baseState);
  assert.match(uncheckedMarkup, /data-action="epi-product-select-toggle"/);
  assert.doesNotMatch(uncheckedMarkup, /data-action="epi-product-select-toggle"[^>]* checked/);
  assert.match(uncheckedMarkup, /data-action="select-reply" data-reply-id="612"/);
  assert.doesNotMatch(uncheckedMarkup, /data-reply-id="document_line_finalize"/);

  const selectedMarkup = renderChatMarkup({
    ...baseState,
    messages: [{ ...poll, epiSelectedProductIds: ["612"] }],
  });
  assert.match(selectedMarkup, /data-action="epi-product-select-toggle"[^>]* checked/);
  assert.match(selectedMarkup, /data-reply-id="document_line_finalize"[^>]*>✅ FINALIZAR</);
  const dom = new JSDOM(selectedMarkup);
  const row = dom.window.document.querySelector(".chat-epi-product-row");
  assert.equal(row.textContent.match(/612 - CAPACETE DE SEGURANÇA \(UN\)/g)?.length, 1);
  assert.ok(row.querySelector('input[aria-label="Selecionar 612 - CAPACETE DE SEGURANÇA (UN)"]'));
  assert.ok(row.querySelector(".chat-choice-button"));
  assert.ok(dom.window.document.querySelector(".chat-epi-product-select.chat-choice-list"));
  assert.equal(dom.window.document.querySelector('[data-reply-id="document_line_finalize"]').classList.contains("chat-choice-button--finish"), false);
  dom.window.close();
});

test("checkbox de produto EPI emite a opção selecionada", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const changes = [];
  const state = signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [{
      id: "epi-products",
      role: "assistant",
      type: "poll",
      question: "📦 🦺 QUAL PRODUTO EPI FOI ENTREGUE?",
      databaseFilterKey: "document_signing_epi_product",
      options: [{ id: "612", reply: "612", label: "612 - CAPACETE DE SEGURANÇA (UN)" }],
    }],
  });
  view.on("epi-product-selection-changed", command => {
    changes.push(command);
    view.render({
      ...state,
      messages: [{ ...state.messages[0], epiSelectedProductIds: [command.productId] }],
    });
  });
  view.render(state);

  const checkbox = root.querySelector('[data-action="epi-product-select-toggle"]');
  checkbox.checked = true;
  checkbox.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

  assert.deepEqual(changes, [{ type: "epi-product-selection-changed", productId: "612", selected: true }]);
  assert.equal(root.ownerDocument.activeElement?.dataset?.productId, "612");
  view.destroy();
  dom.window.close();
});

test("selecionar todos os EPI emite uma seleção em lote e reflete o estado marcado", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const changes = [];
  const poll = {
    id: "epi-products", role: "assistant", type: "poll",
    question: "📦 🦺 QUAL PRODUTO EPI FOI ENTREGUE?",
    databaseFilterKey: "document_signing_epi_product",
    options: [
      { id: "612", reply: "612", label: "612 - CAPACETE" },
      { id: "613", reply: "613", label: "613 - LUVA" },
    ],
  };
  const state = signedInState({ activeFlow: { id: "document_signing" }, messages: [poll] });
  view.on("epi-product-select-all", command => {
    changes.push(command);
    view.render({ ...state, messages: [{ ...poll, epiSelectedProductIds: command.selected ? command.productIds : [] }] });
  });
  view.render(state);
  root.querySelector('[data-action="epi-product-select-all"]').click();
  assert.deepEqual(changes, [{ type: "epi-product-select-all", productIds: ["612", "613"], selected: true }]);
  assert.equal(root.querySelectorAll('input[data-action="epi-product-select-toggle"]:checked').length, 2);
  assert.equal(root.querySelector('[data-action="epi-product-select-all"]').checked, true);
  root.querySelector('[data-action="epi-product-select-all"]').click();
  assert.deepEqual(changes.at(-1), { type: "epi-product-select-all", productIds: ["612", "613"], selected: false });
  assert.equal(root.querySelectorAll('input[data-action="epi-product-select-toggle"]:checked').length, 0);
  view.destroy();
  dom.window.close();
});

test("filtra localmente opções de pessoa vindas do SharePoint enquanto digita", () => {
  const markup = renderChatMarkup(signedInState({
    draft: "Felic",
    messages: [{
      id: "people",
      role: "assistant",
      type: "poll",
      question: "QUAL A PESSOA RELACIONADA?",
      databaseFilter: true,
      databaseFilterKey: "document_person",
      options: [
        { id: "269", label: "269 - LUIZ BERNARDO DOS SANTOS (ATIVO — EMPREITEIRO: SIM)", reply: "269" },
        { id: "260", label: "260 - FELICIANO ROGÉRIO DA SILVA (ATIVO — EMPREITEIRO: SIM)", reply: "260" },
      ],
    }],
  }));

  assert.match(markup, /FELICIANO ROGÉRIO DA SILVA/);
  assert.doesNotMatch(markup, /LUIZ BERNARDO DOS SANTOS/);
});

test("atualiza a lista de pessoa relacionada enquanto o usuário digita", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    messages: [{
      id: "people",
      role: "assistant",
      type: "poll",
      question: "QUAL A PESSOA RELACIONADA?",
      databaseFilter: true,
      databaseFilterKey: "document_person",
      options: [
        { id: "269", label: "269 - LUIZ BERNARDO DOS SANTOS", reply: "269" },
        { id: "260", label: "260 - FELICIANO ROGÉRIO DA SILVA", reply: "260" },
      ],
    }],
  });
  view.on("draft-changed", command => view.render({ ...state, draft: command.value }));
  view.render(state);

  const draft = root.querySelector('[data-role="draft"]');
  draft.value = "Fel";
  draft.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

  assert.equal(root.querySelectorAll(".chat-choice-button").length, 1);
  assert.match(root.textContent, /FELICIANO ROGÉRIO DA SILVA/);
  assert.doesNotMatch(root.textContent, /LUIZ BERNARDO DOS SANTOS/);

  view.destroy();
  dom.window.close();
});

test("filtra nomes completos de pessoa relacionada sem aguardar envio manual", () => {
  for (const databaseFilterKey of ["pessoa_relacionada", "document_person"]) {
  const markup = renderChatMarkup(signedInState({
    draft: "Luiz Bernardo dos",
    messages: [{
      id: "people",
      role: "assistant",
      type: "poll",
      question: "QUAL A PESSOA RELACIONADA?",
      databaseFilter: true,
      databaseFilterKey,
      options: [
        { id: "269", label: "269 - LUIZ BERNARDO DOS SANTOS", reply: "269" },
        { id: "260", label: "260 - FELICIANO ROGÉRIO DA SILVA", reply: "260" },
      ],
    }],
  }));

  assert.match(markup, /LUIZ BERNARDO DOS SANTOS/);
  assert.doesNotMatch(markup, /FELICIANO ROGÉRIO DA SILVA/);
  }
});

test("filtra somente a pergunta de banco atual e preserva listas anteriores", () => {
  const markup = renderChatMarkup(signedInState({
    draft: "Felic",
    messages: [
      {
        id: "previous-people",
        role: "assistant",
        type: "poll",
        question: "QUAL A PESSOA RELACIONADA?",
        databaseFilter: true,
        databaseFilterKey: "document_person",
        options: [{ id: "2058", label: "2058 - EDGAR NELSON DA SILVA", reply: "2058" }],
      },
      {
        id: "current-people",
        role: "assistant",
        type: "poll",
        question: "QUAL A PESSOA RELACIONADA?",
        databaseFilter: true,
        databaseFilterKey: "document_person",
        options: [{ id: "260", label: "260 - FELICIANO ROGÉRIO DA SILVA", reply: "260" }],
      },
    ],
  }));

  assert.match(markup, /EDGAR NELSON DA SILVA/);
  assert.match(markup, /FELICIANO ROGÉRIO DA SILVA/);
});

test("digitação em pergunta estática não aciona filtro de banco", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const filters = [];
  view.on("database-filter-changed", command => filters.push(command));
  view.render(signedInState({
    messages: [{
      id: "confirmation",
      role: "assistant",
      type: "poll",
      question: "DESEJA CONTINUAR?",
      options: [{ id: "yes", label: "SIM", reply: "yes" }],
    }],
  }));

  const draft = root.querySelector('[data-role="draft"]');
  draft.value = "sim";
  draft.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

  assert.deepEqual(filters, []);
  view.destroy();
  dom.window.close();
});

test("não reabre a galeria delegada retirada quando a conversa salva contém sua apresentação antiga", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "delegated-tasks",
      role: "assistant",
      type: "poll",
      presentation: "delegated_tasks",
      question: "📋 TAREFAS DELEGADAS PENDENTES",
      options: [{
        id: "choice:pending_delegated_task:delegated_task:501",
        label: "⭐ 501 - Enviar contrato · Bernardo",
        reply: "delegated_task:501",
        value: "501",
        task: { id: "501", task: "Enviar contrato", responsible: "Bernardo", priority: true },
      }],
    }],
  }));

  const dom = new JSDOM(markup);
  assert.equal(dom.window.document.querySelector('[data-role="delegated-tasks-gallery"]'), null);
  assert.equal(dom.window.document.querySelector('[data-action="complete-delegated-task"]'), null);
  assert.equal(dom.window.document.querySelector('[data-reply-id="delegated_task:501"]'), null);
  assert.equal(dom.window.document.body.textContent.includes('Enviar contrato'), false);
  dom.window.close();
});

test("menu de Pendências salvo não oferece a categoria delegada retirada e mantém as demais opções", () => {
  for (const reply of ['pending_delegated_tasks', 'choice:pending_menu:pending_delegated_tasks']) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
      id: 'pending-menu', role: 'assistant', type: 'poll', question: '⏳ PENDÊNCIAS (42)',
      options: [
        { id: reply, reply, label: '📋 TAREFAS DELEGADAS PENDENTES (5)' },
        { id: 'pending_documents', reply: 'pending_documents', label: '📄 DOCUMENTOS PENDENTES' },
      ],
    }] })));
    const replies = [...dom.window.document.querySelectorAll('[data-reply-id]')].map(button => button.dataset.replyId);
    assert.equal(replies.includes(reply), false);
    assert.equal(replies.includes('pending_documents'), true);
    dom.window.close();
  }
});

test("payload legado sem presentation não restaura botões de concluir tarefa na conversa", () => {
  for (const legacyId of [
    "delegated_task:501", "delegated_task:complete:501", "delegated_task_complete:501",
    "choice:pending_delegated_task:delegated_task:501",
    "choice:pending_delegated_task:delegated_task:complete:501",
    "choice:pending_delegated_task:delegated_task_complete:501",
    " DELEGATED_TASK_COMPLETE:501 ",
  ]) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ messages: [{
      id: "old-gallery", role: "assistant", type: "poll", question: "📋 TAREFAS DELEGADAS PENDENTES",
      options: [{ id: legacyId, reply: legacyId, label: "Enviar contrato" }],
    }] })));
    assert.equal(dom.window.document.querySelector(".chat-choice-button"), null, legacyId);
    assert.equal(dom.window.document.body.textContent.includes("Enviar contrato"), false, legacyId);
    dom.window.close();
  }
});

test("oferece redimensionar assinatura no PDF gerado", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "signed-pdf-1",
      role: "assistant",
      type: "document",
      fileName: "contrato-ASSINADO.pdf",
      mediaUrl: "/api/portal-media/signed-pdf-1",
      caption: "✍️ DOCUMENTO ASSINADO E ENVIADO.",
      signatureEdit: {
        document: { fileName: "contrato.pdf", mediaUrl: "/api/portal-media/source-pdf" },
        signature: { fileName: "assinatura.png", mediaUrl: "/api/portal-media/source-signature" },
      },
    }],
  }));

  assert.match(markup, /data-action="resize-signature"/);
  assert.match(markup, /REDIMENSIONAR ASSINATURA/);
  assert.match(markup, /data-message-id="signed-pdf-1"/);
});

test("mantém redimensionar disponível quando a fonte temporária não foi publicada", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "signed-pdf-without-sources",
      role: "assistant",
      type: "document",
      fileName: "contrato-ASSINADO.pdf",
      mediaUrl: "/api/portal-media/signed-pdf-2",
      caption: "✍️ DOCUMENTO ASSINADO — ASSINATURA APLICADA EM UM ÚNICO LOCAL",
      signatureEditAvailable: true,
    }],
  }));

  assert.match(markup, /data-action="resize-signature"/);
  assert.match(markup, /data-message-id="signed-pdf-without-sources"/);
});

test("tela final do documento assinado troca o menu automático pelos dois controles", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "signed-pdf-final",
      role: "assistant",
      type: "document",
      fileName: "contrato-ASSINADO.pdf",
      mediaUrl: "/api/portal-media/signed-pdf-final",
      caption: "✍️ DOCUMENTO ASSINADO — ASSINATURA APLICADA EM UM ÚNICO LOCAL (PÁGINA 2).",
    }, {
      id: "signed-pdf-menu",
      role: "assistant",
      type: "poll",
      question: "✅ DOCUMENTO ASSINADO E ENVIADO.\nQUAL ÁREA VOCÊ DESEJA ACESSAR?",
      options: [{ id: "document_signing", label: "✍️ ASSINAR DOCUMENTOS" }],
    }],
  }));

  assert.match(markup, /data-action="resize-signature"[^>]*data-message-id="signed-pdf-final"/);
  assert.match(markup, /REDIMENSIONAR ASSINATURA/);
  assert.match(markup, /data-action="select-reply"[^>]*data-reply-id="navigation_main_menu"/);
  assert.match(markup, /RETORNAR AO MENU INICIAL/);
  assert.doesNotMatch(markup, /QUAL ÁREA VOCÊ DESEJA ACESSAR/);
});

test("oferece assinatura desenhada somente na etapa de assinatura de documentos", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{
      id: "signature-question",
      role: "assistant",
      type: "text",
      text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA.",
    }],
  }));

  assert.match(markup, /data-action="open-signature-pad"/);
  assert.match(markup, /ASSINAR NA TELA/);
  const pad = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-question", role: "assistant", type: "text", text: "Envie o documento PDF." }],
  }), { signaturePad: true });
  assert.match(pad, /data-role="signature-pad"/);
  assert.match(pad, /<canvas[^>]*width="900"[^>]*height="360"/);
  assert.match(pad, /data-action="confirm-signature-pad"/);
  assert.doesNotMatch(pad, /fundo branco será removido|O app registra os movimentos/);
});

test("comprovante gerado oferece assinar agora ou depois dentro da mensagem sem upload", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    attachments: [{ id: "generated-pdf", fileName: "COMPROVANTE-EPI.pdf", mimeType: "application/pdf", size: 2300 }],
    messages: [{
      id: "generated-document-signature-choice",
      role: "assistant",
      type: "poll",
      question: "PDF GERADO. ESCOLHA COMO DESEJA CONTINUAR.",
      options: [
        { id: "document_signing_draw_signature", label: "✍️ ASSINAR NA TELA" },
        { id: "document_signing_sign_later", label: "⏭️ ASSINAR DEPOIS" },
      ],
    }],
  }));

  assert.match(markup, /data-action="open-signature-pad"[^>]*>✍️ ASSINAR NA TELA/);
  assert.match(markup, /data-reply-id="document_signing_sign_later"/);
  assert.doesNotMatch(markup, /ENVIAR ANEXO/);
  assert.doesNotMatch(markup, /data-action="pick-files"/);
  assert.doesNotMatch(markup, /data-action="capture-photo"/);
  assert.doesNotMatch(markup, /chat-file-tray/);
  assert.doesNotMatch(markup, /COMPROVANTE-EPI\.pdf/);
  assert.equal((markup.match(/data-action="open-signature-pad"/g) || []).length, 1);
});

test("assinar na tela do comprovante gerado abre o campo no primeiro toque", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{
      id: "generated-document-signature-choice",
      role: "assistant",
      type: "poll",
      question: "PDF GERADO. ESCOLHA COMO DESEJA CONTINUAR.",
      options: [
        { id: "document_signing_draw_signature", label: "✍️ ASSINAR NA TELA" },
        { id: "document_signing_sign_later", label: "⏭️ ASSINAR DEPOIS" },
      ],
    }],
  }));

  root.querySelector('[data-action="open-signature-pad"]').click();
  assert.ok(root.querySelector('[data-role="signature-pad"]'));
  view.destroy();
  dom.window.close();
});

test("normaliza coordenadas da assinatura em canvas responsivo e aceita eventos de toque", () => {
  const dom = new JSDOM('<canvas></canvas>');
  const canvas = dom.window.document.querySelector("canvas");
  canvas.width = 900;
  canvas.height = 360;
  canvas.getBoundingClientRect = () => ({ left: 20, top: 40, width: 300, height: 180 });

  assert.deepEqual(signaturePointFromEvent(canvas, { clientX: 170, clientY: 130 }), { x: 0.5, y: 0.5 });
  assert.deepEqual(signaturePointFromEvent(canvas, {
    changedTouches: [{ clientX: 305, clientY: 205 }],
  }), { x: 0.95, y: 0.9166666666666666 });
  // Coordinates outside the visible area are clamped instead of becoming
  // NaN, so strokes near an edge remain drawable.
  assert.deepEqual(signaturePointFromEvent(canvas, { pageX: -10, pageY: 9999 }), { x: 0, y: 1 });
  dom.window.close();
});

test("não inventa um ponto central quando o WebView entrega um evento sem coordenadas", () => {
  const dom = new JSDOM('<canvas></canvas>');
  const canvas = dom.window.document.querySelector("canvas");
  canvas.width = 900;
  canvas.height = 360;
  canvas.getBoundingClientRect = () => ({ left: 20, top: 40, width: 300, height: 180 });

  assert.equal(signaturePointFromEvent(canvas, { type: "pointermove", pointerId: 4 }), null);
  assert.equal(signaturePointFromEvent(canvas, { type: "touchmove", touches: [{}] }), null);
  dom.window.close();
});

test("dimensiona o bitmap da assinatura conforme a área visível ampliada", () => {
  const dom = new JSDOM('<canvas width="900" height="360"></canvas>');
  const canvas = dom.window.document.querySelector("canvas");
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 720, height: 480 });

  assert.equal(resizeSignatureCanvasToDisplay(canvas, 2), true);
  assert.equal(canvas.width, 1440);
  assert.equal(canvas.height, 960);
  assert.equal(resizeSignatureCanvasToDisplay(canvas, 2), false);
  dom.window.close();
});

test("sincroniza o canvas antes do primeiro traço quando o modal abriu antes do layout", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-first-layout", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  let layoutReady = false;
  canvas.getBoundingClientRect = () => layoutReady
    ? { left: 10, top: 20, width: 300, height: 120 }
    : { left: 0, top: 0, width: 0, height: 0 };
  layoutReady = true;
  const pointerEvent = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 160,
      clientY: 130,
      pointerId: 8,
      pointerType: "touch",
      button: 0,
      buttons: 1,
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  canvas.dispatchEvent(pointerEvent("pointerdown"));
  dom.window.document.dispatchEvent(pointerEvent("pointermove", { clientY: 80 }));

  assert.equal(canvas.width, 300, "o bitmap deve acompanhar a área visível antes do primeiro traço");
  assert.equal(canvas.height, 120, "a altura do bitmap deve acompanhar o modal antes do primeiro traço");
  assert.equal(lines.length, 1, "o primeiro traço ascendente deve ser registrado");
  view.destroy();
  dom.window.close();
});

test("mantém o traço depois de pointerleave e registra tinta desde o primeiro toque", () => {
  const dom = new JSDOM('<div id="app"></div>');
  dom.window.PointerEvent = dom.window.Event;
  const calls = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect: (...args) => calls.push(["clearRect", ...args]),
    beginPath: () => calls.push(["beginPath"]),
    arc: (...args) => calls.push(["arc", ...args]),
    fill: () => calls.push(["fill"]),
    moveTo: (...args) => calls.push(["moveTo", ...args]),
    lineTo: (...args) => calls.push(["lineTo", ...args]),
    stroke: () => calls.push(["stroke"]),
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-question", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const captured = [];
  canvas.setPointerCapture = id => captured.push(["set", id]);
  canvas.releasePointerCapture = id => captured.push(["release", id]);
  const pointerEvent = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 20,
      clientY: 30,
      pointerId: 7,
      pointerType: "touch",
      button: 0,
      buttons: 1,
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  canvas.dispatchEvent(pointerEvent("pointerdown"));
  assert.equal(canvas.dataset.ink, "true");
  canvas.dispatchEvent(pointerEvent("lostpointercapture", { buttons: 1 }));
  assert.ok(calls.some(call => call[0] === "arc"), "o ponto inicial deve desenhar uma marca visível");
  canvas.dispatchEvent(pointerEvent("pointerleave", { buttons: 0, clientX: 320, clientY: 130 }));
  canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 290, clientY: 110 }));
  assert.ok(calls.some(call => call[0] === "lineTo"), "o movimento deve continuar após sair momentaneamente do canvas");
  canvas.dispatchEvent(pointerEvent("pointerup"));
  assert.deepEqual(captured, [["set", 7], ["release", 7]]);
  view.destroy();
  dom.window.close();
});

test("a caneta por toque continua desenhando nos movimentos verticais", async () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  const calls = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath: () => calls.push(["beginPath"]),
    arc: (...args) => calls.push(["arc", ...args]),
    fill: () => calls.push(["fill"]),
    moveTo: (...args) => calls.push(["moveTo", ...args]),
    lineTo: (...args) => calls.push(["lineTo", ...args]),
    stroke: () => calls.push(["stroke"]),
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-question-touch", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const touchEvent = (type, clientX, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", {
      value: [{ identifier: 8, clientX, clientY }],
      configurable: true,
    });
    Object.defineProperty(event, "touches", {
      value: type === "touchend" ? [] : [{ identifier: 8, clientX, clientY }],
      configurable: true,
    });
    return event;
  };
  canvas.dispatchEvent(touchEvent("touchstart", 160, 130));
  dom.window.document.dispatchEvent(touchEvent("touchmove", 160, 80));
  dom.window.document.dispatchEvent(touchEvent("touchend", 160, 80));
  assert.ok(calls.some(call => call[0] === "lineTo"), "o traço deve acompanhar o movimento de baixo para cima");
  view.destroy();
  dom.window.close();
});

test("combina pointerdown e touchmove no traço vertical em WebViews iOS", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const calls = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath: () => calls.push(["beginPath"]),
    arc: (...args) => calls.push(["arc", ...args]),
    fill: () => calls.push(["fill"]),
    moveTo: (...args) => calls.push(["moveTo", ...args]),
    lineTo: (...args) => calls.push(["lineTo", ...args]),
    stroke: () => calls.push(["stroke"]),
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-question-mixed", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerEvent = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 160,
      clientY: 130,
      pointerId: 8,
      pointerType: "touch",
      button: 0,
      buttons: 1,
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };
  const touchEvent = (type, clientX, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", {
      value: [{ identifier: 8, clientX, clientY }],
      configurable: true,
    });
    Object.defineProperty(event, "touches", {
      value: type === "touchend" ? [] : [{ identifier: 8, clientX, clientY }],
      configurable: true,
    });
    return event;
  };

  canvas.dispatchEvent(pointerEvent("pointerdown"));
  dom.window.document.dispatchEvent(touchEvent("touchmove", 160, 80));
  dom.window.document.dispatchEvent(touchEvent("touchend", 160, 80));

  assert.ok(calls.some(call => call[0] === "lineTo"), "o touchmove vertical deve continuar o pointerdown");
  view.destroy();
  dom.window.close();
});

test("não trava o traço ascendente quando o iPhone envia pointermove sem coordenadas", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-coordinate-handoff", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerEvent = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 8,
      pointerType: "touch",
      button: 0,
      buttons: 1,
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };
  const touchEvent = (type, clientX, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", {
      value: [{ identifier: 8, clientX, clientY }], configurable: true,
    });
    Object.defineProperty(event, "touches", {
      value: [{ identifier: 8, clientX, clientY }], configurable: true,
    });
    return event;
  };

  canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 160, clientY: 130 }));
  dom.window.document.dispatchEvent(pointerEvent("pointermove"));
  dom.window.document.dispatchEvent(touchEvent("touchmove", 160, 80));

  assert.equal(lines.length, 1, "o touchmove válido deve assumir o traço após o pointermove sem coordenadas");
  assert.equal(lines[0][1], canvas.height * 0.5, "o traço precisa realmente subir no canvas");
  dom.window.document.dispatchEvent(touchEvent("touchend", 160, 80));
  dom.window.document.dispatchEvent(touchEvent("touchmove", 160, 60));
  assert.equal(lines.length, 1, "o movimento após touchend não pode continuar o traço encerrado");
  view.destroy();
  dom.window.close();
});

test("mantém o traço ascendente quando o iPhone inicia em touch e continua em pointer", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-reverse-coordinate-handoff", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const touch = (type, clientX, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", {
      value: [{ identifier: 3, clientX, clientY }], configurable: true,
    });
    Object.defineProperty(event, "touches", {
      value: [{ identifier: 3, clientX, clientY }], configurable: true,
    });
    return event;
  };
  const pointerMove = new dom.window.Event("pointermove", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    pointerId: 9,
    pointerType: "touch",
    isPrimary: true,
    buttons: 0,
    clientX: 160,
    clientY: 80,
  })) Object.defineProperty(pointerMove, key, { value, configurable: true });

  canvas.dispatchEvent(touch("touchstart", 160, 130));
  dom.window.document.dispatchEvent(pointerMove);
  dom.window.document.dispatchEvent(touch("touchmove", 290, 30));

  assert.equal(lines.length, 1, "o fluxo touch → pointer deve produzir um único movimento, sem feixe duplicado");
  assert.equal(lines[0][1], canvas.height * 0.5, "o primeiro movimento para cima deve ser preservado");
  view.destroy();
  dom.window.close();
});

test("segundo dedo não encerra o traço principal no handoff do iPhone", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-secondary-touch", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    clientX: 160,
    clientY: 130,
    pointerId: 8,
    pointerType: "touch",
    button: 0,
    buttons: 1,
    isPrimary: true,
  })) Object.defineProperty(pointerDown, key, { value, configurable: true });
  const touch = (type, changed, active) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", { value: changed, configurable: true });
    Object.defineProperty(event, "touches", { value: active, configurable: true });
    return event;
  };
  const primaryAt100 = { identifier: 3, clientX: 160, clientY: 100 };
  const primaryAt80 = { identifier: 3, clientX: 160, clientY: 80 };
  const secondary = { identifier: 4, clientX: 220, clientY: 90 };

  canvas.dispatchEvent(pointerDown);
  dom.window.document.dispatchEvent(touch("touchmove", [primaryAt100], [primaryAt100]));
  canvas.dispatchEvent(touch("touchstart", [secondary], [primaryAt100, secondary]));
  dom.window.document.dispatchEvent(touch("touchend", [secondary], [primaryAt100]));
  dom.window.document.dispatchEvent(touch("touchmove", [primaryAt80], [primaryAt80]));

  assert.equal(lines.length, 3, "o redesenho acumulado prova que o dedo principal continuou após o segundo sair");
  view.destroy();
  dom.window.close();
});

test("segundo dedo não herda o traço quando o dedo principal sai primeiro", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-primary-leaves-first", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    clientX: 160,
    clientY: 130,
    pointerId: 8,
    pointerType: "touch",
    button: 0,
    buttons: 1,
    isPrimary: true,
  })) Object.defineProperty(pointerDown, key, { value, configurable: true });
  const touch = (type, changed, active) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", { value: changed, configurable: true });
    Object.defineProperty(event, "touches", { value: active, configurable: true });
    return event;
  };
  const primary = { identifier: 3, clientX: 160, clientY: 125 };
  const secondary = { identifier: 4, clientX: 240, clientY: 70 };

  canvas.dispatchEvent(pointerDown);
  canvas.dispatchEvent(touch("touchstart", [secondary], [primary, secondary]));
  dom.window.document.dispatchEvent(touch("touchend", [primary], [secondary]));
  dom.window.document.dispatchEvent(touch("touchmove", [{ ...secondary, clientY: 50 }], [{ ...secondary, clientY: 50 }]));

  assert.equal(lines.length, 0, "o dedo restante não pode continuar o traço do dedo principal");
  view.destroy();
  dom.window.close();
});

test("touchend direto após pointerdown não transfere o traço ao dedo restante", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-direct-touchend", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    clientX: 160,
    clientY: 130,
    pointerId: 8,
    pointerType: "touch",
    button: 0,
    buttons: 1,
    isPrimary: true,
  })) Object.defineProperty(pointerDown, key, { value, configurable: true });
  const touch = (type, changed, active) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", { value: changed, configurable: true });
    Object.defineProperty(event, "touches", { value: active, configurable: true });
    return event;
  };
  const primary = { identifier: 3, clientX: 160, clientY: 125 };
  const secondary = { identifier: 4, clientX: 240, clientY: 70 };

  canvas.dispatchEvent(pointerDown);
  dom.window.document.dispatchEvent(touch("touchend", [primary], [secondary]));
  dom.window.document.dispatchEvent(touch("touchmove", [{ ...secondary, clientY: 50 }], [{ ...secondary, clientY: 50 }]));

  assert.equal(lines.length, 0, "o touchend direto deve encerrar o dedo que iniciou o traço");
  view.destroy();
  dom.window.close();
});

test("mantém o traço vertical de toque quando o iPhone informa buttons zero", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-buttons-zero", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerEvent = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 160,
      clientY: 130,
      pointerId: 8,
      pointerType: "touch",
      button: 0,
      buttons: 0,
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  canvas.dispatchEvent(pointerEvent("pointerdown"));
  dom.window.document.dispatchEvent(pointerEvent("pointermove", { clientY: 80 }));

  assert.equal(lines.length, 1, "buttons=0 não encerra um toque ainda ativo no iPhone");
  view.destroy();
  dom.window.close();
});

test("processa apenas uma família de eventos por traço de assinatura", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-duplicate-stream", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerEvent = (type, clientX, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX,
      clientY,
      pointerId: 8,
      pointerType: "touch",
      button: 0,
      buttons: 1,
      isPrimary: true,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };
  const touchEvent = (type, clientX, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", {
      value: [{ identifier: 8, clientX, clientY }], configurable: true,
    });
    Object.defineProperty(event, "touches", {
      value: [{ identifier: 8, clientX, clientY }], configurable: true,
    });
    return event;
  };

  canvas.dispatchEvent(pointerEvent("pointerdown", 120, 100));
  dom.window.document.dispatchEvent(pointerEvent("pointermove", 140, 80));
  const afterPointerMove = lines.length;
  dom.window.document.dispatchEvent(touchEvent("touchmove", 290, 25));

  assert.equal(afterPointerMove, 1);
  assert.equal(lines.length, afterPointerMove, "o touchmove duplicado não pode criar um feixe");
  view.destroy();
  dom.window.close();
});

test("preserva o canvas e o primeiro traço depois de atualizar o chat durante a assinatura", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-rerender", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  });
  view.render(state);
  root.querySelector('[data-action="open-signature-pad"]').click();
  const firstCanvas = root.querySelector('[data-role="signature-pad"]');
  firstCanvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerEvent = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 160,
      clientY: 130,
      pointerId: 7,
      pointerType: "touch",
      button: 0,
      buttons: 1,
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  firstCanvas.dispatchEvent(pointerEvent("pointerdown"));
  const lineCountBeforeUpdate = lines.length;
  view.render({ ...state, messages: [...state.messages] });
  const currentCanvas = root.querySelector('[data-role="signature-pad"]');
  assert.equal(currentCanvas, firstCanvas, "uma atualização transitória não pode trocar o canvas visível");
  currentCanvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  currentCanvas.dispatchEvent(pointerEvent("pointermove", { clientX: 290, clientY: 110 }));

  assert.equal(lines.length - lineCountBeforeUpdate, 1, "um movimento deve ser processado uma única vez");
  view.destroy();
  dom.window.close();
});

test("encerra o traço do mouse quando o WebView informa que o contato foi perdido", () => {
  const dom = new JSDOM("<div id=app></div>", { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const lines = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo: (...args) => lines.push(args),
    stroke() {},
  });
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-release", role: "assistant", type: "text", text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA." }],
  }));
  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 120 });
  const pointerEvent = (type, values = {}) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 160,
      clientY: 130,
      pointerId: 7,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
      isPrimary: true,
      ...values,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  canvas.dispatchEvent(pointerEvent("pointerdown"));
  const lineCountBeforeRelease = lines.length;
  dom.window.document.dispatchEvent(pointerEvent("pointermove", { buttons: 0, clientX: 290, clientY: 30 }));
  dom.window.document.dispatchEvent(pointerEvent("pointermove", { buttons: 1, clientX: 280, clientY: 40 }));

  assert.equal(lines.length, lineCountBeforeRelease, "movimentos depois da perda de contato não podem virar linhas");
  view.destroy();
  dom.window.close();
});

test("exibe o PDF com a assinatura, editar assinatura e Continuar", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: {
      id: "document_signing",
      title: "✍️ ASSINAR DOCUMENTOS",
      documentSigningPlacement: {
        stage: "document_signing_waiting_position",
      },
    },
    signaturePlacement: {
      status: "ready",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: null,
    },
  }));

  assert.match(markup, /data-signature-placement-dialog/);
  assert.match(markup, /data-role="signature-placement-document"/);
  assert.match(markup, /data-action="signature-placement-add-stamp"[^>]*>.*BERNARDO/);
  assert.doesNotMatch(markup, /A assinatura enviada aparece sobre o documento/i);
  assert.doesNotMatch(markup, /Toque no PDF|arraste a assinatura/i);
  assert.doesNotMatch(markup, /signature-placement-page-button/);
  assert.match(markup, /data-action="signature-placement-edit"[^>]*>✍️ Editar assinatura</);
  assert.match(markup, /data-action="signature-placement-shrink"/);
  assert.match(markup, /data-action="signature-placement-grow"/);
  assert.match(markup, /data-action="signature-placement-confirm"[^>]*>✅ Continuar</);
  assert.doesNotMatch(markup, /signature-placement-scope/);
  assert.doesNotMatch(markup, /TODAS AS PÁGINAS/);
  assert.match(markup, /data-role="signature-placement-scale">50%<\/strong>/);
});

test("o posicionamento do holerite abre com a única assinatura pronta para confirmar", () => {
  const markup = renderChatMarkup(signedInState({
    signaturePlacement: {
      status: "ready",
      key: "weekly-payslip:position",
      document: { fileName: "Holerite-12.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: { page: 1, x: 0.5, y: 0.25, scale: 0.5 },
      singleSignature: true,
    },
  }));
  assert.doesNotMatch(markup, /data-action="signature-placement-add-stamp"/);
  assert.match(markup, /data-action="signature-placement-confirm">✅ Continuar/);
});

test("falha ao substituir PDF aparece dentro do diálogo e permite tentar novamente", () => {
  const error = "PDF assinado rejeitado. Tente novamente.";
  const dom = new JSDOM(renderChatMarkup(signedInState({
    error,
    signaturePlacement: {
      status: "ready", key: "pdf-1:signature-1:position", stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" }, signature: { fileName: "assinatura.png" },
      stampApplied: true, selection: { page: 1, x: 0.5, y: 0.5 }, error,
    },
  })));
  const dialog = dom.window.document.querySelector(".signature-placement-dialog");
  assert.equal(dialog.querySelector('[role="alert"]')?.textContent, error);
  const retry = dialog.querySelector('[data-action="signature-placement-confirm"]');
  assert.equal(retry.textContent, "✅ SUBSTITUIR PDF");
  assert.equal(retry.disabled, false);
  assert.equal(dialog.querySelector('[data-action="signature-placement-edit"]').disabled, false);
  dom.window.close();
});

test("troca o botão inferior para SUBSTITUIR PDF depois de adicionar o carimbo", () => {
  const markup = renderChatMarkup(signedInState({
    signaturePlacement: {
      status: "ready",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
      stampApplied: true,
      selection: { page: 1, x: 0.5, y: 0.5 },
    },
  }));

  assert.match(markup, /data-action="signature-placement-confirm"[^>]*>✅ SUBSTITUIR PDF</);
  assert.doesNotMatch(markup, /data-action="signature-placement-confirm"[^>]*>✅ Continuar</);
});

test("o botão Continuar fica desabilitado até o usuário escolher o local", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: {
      id: "document_signing",
      title: "✍️ ASSINAR DOCUMENTOS",
      documentSigningPlacement: {
        stage: "document_signing_waiting_position",
      },
    },
    signaturePlacement: {
      status: "ready",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: null,
    },
  }));

  assert.match(markup, /data-action="signature-placement-confirm" disabled[^>]*>✅ Continuar</);
});

test("exibe o limite mínimo de 20% para a assinatura selecionada", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: {
      id: "document_signing",
      title: "✍️ ASSINAR DOCUMENTOS",
      documentSigningPlacement: {
        stage: "document_signing_waiting_position",
      },
    },
    signaturePlacement: {
      status: "ready",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: { page: 1, x: 0.5, y: 0.5, scale: 0.2 },
    },
  }));

  assert.match(markup, /data-role="signature-placement-scale">20%</);
});

test("durante a geração do PDF assinado preserva o original e impede fechar a operação", () => {
  const markup = renderChatMarkup(signedInState({
    signaturePlacement: {
      status: "signing",
      key: "pdf-1:signature-1:signing",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: { page: 1, x: 0.5, y: 0.5, scale: 0.5 },
    },
  }));

  assert.match(markup, /Gerando PDF assinado/);
  assert.match(markup, /original continuará preservado/i);
  assert.doesNotMatch(markup, /data-action="close-signature-placement"/);
  assert.doesNotMatch(markup, /data-popup-close-action/);
});

test("marca o layout específico do comprovante de pagamento na prévia", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    signaturePlacement: {
      status: "ready",
      key: "payment-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "comprovante-pagamento-2026-09-20.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: { page: 1, x: 0.5, y: 0.25, scale: 0.5 },
    },
  }));

  assert.match(markup, /data-signature-document-layout="payment"/);
});

test("marca o layout específico do comprovante de entrega de EPI na prévia", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    signaturePlacement: {
      status: "ready",
      key: "epi-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "comprovante-entrega-epi-2026.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: { page: 1, x: 0.5, y: 0.3, scale: 0.5 },
    },
  }));
  assert.match(markup, /data-signature-document-layout="epi"/);
});

test("X do posicionamento retorna à conversa anterior mesmo se o PDF ainda estiver carregando", async () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const events = [];
  view.on("signature-placement-close", command => events.push(command.type));
  const state = signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    signaturePlacement: {
      status: "loading",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
    },
  });

  view.render(state);
  root.querySelector('[data-action="close-signature-placement"]').click();
  assert.equal(root.querySelector('[data-signature-placement-dialog]'), null);
  assert.deepEqual(events, ["signature-placement-close"]);

  view.render({ ...state, signaturePlacement: { ...state.signaturePlacement, status: "ready" } });
  assert.equal(root.querySelector('[data-signature-placement-dialog]'), null);
  assert.ok(root.querySelector('[data-action="open-signature-placement"]'));
  view.destroy();
  dom.window.close();
});

test("botões locais do posicionamento respondem ao primeiro toque no celular", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    signaturePlacement: {
      status: "loading",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
    },
  }));

  const close = root.querySelector('[data-action="close-signature-placement"]');
  const pointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ pointerType: "touch", isPrimary: true, button: 0, buttons: 1 })) {
    Object.defineProperty(pointerDown, key, { value, configurable: true });
  }
  close.dispatchEvent(pointerDown);

  const pointerUp = new dom.window.Event("pointerup", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ pointerType: "touch", isPrimary: true, button: 0, buttons: 0 })) {
    Object.defineProperty(pointerUp, key, { value, configurable: true });
  }
  close.dispatchEvent(pointerUp);

  assert.equal(root.querySelector("[data-signature-placement-dialog]"), null);
  view.destroy();
  dom.window.close();
});

test("Editar assinatura fecha a prévia e emite uma ação para solicitar outra imagem", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const events = [];
  view.on("signature-placement-edit", command => events.push(command.type));
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    signaturePlacement: {
      status: "ready",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: { page: 1, x: 0.5, y: 0.5 },
    },
  }));
  root.querySelector('[data-action="signature-placement-edit"]').click();
  assert.equal(root.querySelector('[data-signature-placement-dialog]'), null);
  assert.deepEqual(events, ["signature-placement-edit"]);
  view.destroy();
  dom.window.close();
});

test("preserva a prévia e o contêiner do PDF durante uma atualização transitória do chat", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    signaturePlacement: {
      status: "ready",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
      selection: null,
    },
  });

  view.render(state);
  const firstPdf = root.querySelector(".signature-placement-pdf");
  assert.ok(firstPdf);
  view.render({ ...state, error: "Atualização transitória" });
  assert.equal(root.querySelector(".signature-placement-pdf"), firstPdf, "a atualização transitória não pode trocar o visualizador ativo");
  view.destroy();
  dom.window.close();
});

test("renderiza ação marcada como perigosa com botão vermelho", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "pending-menu",
      role: "assistant",
      type: "poll",
      question: "⏳ PENDÊNCIAS",
      options: [
        { id: "pending", label: "💳 PROVISÕES PGTO PENDENTES (1)", reply: "pending", tone: "danger" },
        { id: "documents", label: "📄 DOCUMENTOS PENDENTES", reply: "documents" },
      ],
    }],
  }));

  assert.match(markup, /class="chat-choice-button chat-choice-button--danger"[^>]*data-reply-id="pending"/);
  assert.match(markup, /class="chat-choice-button"[^>]*data-reply-id="documents"/);
});

test("renderiza lixeira ao lado de cada documento pendente", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "pending-documents",
      role: "assistant",
      type: "poll",
      question: "📄 QUAL DOCUMENTO PENDENTE DESEJA ATUALIZAR?",
      options: [{
        id: "262",
        label: "262 - RAYNER CORREIA DE CASTRO (CONTRATO)",
        reply: "262",
        delete_action: {
          id: "pending_document_delete:262",
          reply: "pending_document_delete:262",
          title: "🗑️",
        },
      }],
    }],
  }));

  assert.match(markup, /class="chat-document-option"/);
  assert.match(markup, /data-reply-id="262"/);
  assert.match(markup, /class="chat-document-option__delete"[^>]*data-reply-id="pending_document_delete:262"/);
});

test("gera lixeira para opções reais de documentos pendentes sem metadados de exclusão", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "pending-documents",
      role: "assistant",
      type: "poll",
      question: "📄 QUAL DOCUMENTO PENDENTE DESEJA ATUALIZAR? CASO DESEJE FILTRAR, DIGITE UM TEXTO.",
      options: [
        { id: "document:262", reply: "document:262", label: "262 - RAYNER CORREIA DE CASTRO (CONTRATO)" },
        { id: "sign_document:282", reply: "sign_document:282", label: "✍️ ASSINAR — 282 - MAURO ANTONIO PEREIRA (COMPROVANTE PAGAMENTO)" },
        { id: "done", reply: "done", label: "CONCLUIR", terminal_option: true },
      ],
    }],
  }));

  assert.equal((markup.match(/class="chat-document-option"/g) || []).length, 2);
  assert.match(markup, /class="chat-document-option__delete"[^>]*data-reply-id="pending_document_delete:262"/);
  assert.match(markup, /class="chat-document-option__delete"[^>]*data-reply-id="pending_document_delete:282"/);
  assert.match(markup, /data-reply-id="done"/);
});

test("não cria lixeira para opções numéricas fora da pergunta de documentos pendentes", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "suppliers",
      role: "assistant",
      type: "poll",
      question: "QUAL FORNECEDOR DEVE SER USADO?",
      options: [{ id: "262", reply: "262", label: "262 - FORNECEDOR" }],
    }],
  }));

  assert.doesNotMatch(markup, /chat-document-option__delete/);
});

test("lixeira de documento pendente abre confirmação e só o Sim envia a exclusão", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", command => replies.push(command));
  view.render(signedInState({ messages: [{
    id: "pending-documents", role: "assistant", type: "poll",
    question: "QUAL DOCUMENTO PENDENTE DESEJA ATUALIZAR?",
    options: [{ id: "document:262", reply: "document:262", label: "262 - DOCUMENTO", delete_action: {
      id: "pending_document_delete:262", reply: "pending_document_delete:262", title: "🗑️ EXCLUIR",
    } }],
  }] }));

  const row = root.querySelector(".chat-document-option");
  assert.equal(row.firstElementChild.className, "chat-document-option__delete");
  row.firstElementChild.click();
  assert.match(root.querySelector("[data-pending-document-delete-dialog]").textContent, /TEM CERTEZA QUE DESEJA DELETAR O ITEM\?/);
  assert.equal(replies.length, 0);
  root.querySelector('[data-action="cancel-pending-document-delete"]').click();
  assert.equal(root.querySelector("[data-pending-document-delete-dialog]"), null);
  assert.equal(replies.length, 0);

  root.querySelector(".chat-document-option__delete").click();
  root.querySelector('[data-action="confirm-pending-document-delete"]').click();
  assert.equal(root.querySelector("[data-pending-document-delete-dialog]"), null);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].replyId, "pending_document_delete_confirmed:262");
  view.destroy();
  dom.window.close();
});

test("renderiza confirmação de saída com Sim e Não quando solicitada", () => {
  const markup = renderChatMarkup(signedInState(), { signOutConfirm: true });

  assert.match(markup, /role="dialog"/);
  assert.match(markup, /Tem certeza que deseja sair\?/);
  assert.match(markup, /data-action="cancel-sign-out"[^>]*>Não</);
  assert.match(markup, /data-action="confirm-sign-out"[^>]*>Sim</);
});

test("marca cada popup do chat com a ação equivalente ao cancelamento no fundo", () => {
  const base = signedInState({
    pendingProvisions: { due: true, rows: [{ supplier: "Fornecedor A" }] },
    signaturePlacement: {
      status: "loading",
      key: "pdf-1:signature-1:position",
      stage: "document_signing_waiting_position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
    },
  });
  const dom = new JSDOM(renderChatMarkup(base, {
    signOutConfirm: true,
    attachmentSource: true,
    datePicker: true,
    signaturePad: true,
  }));

  const expected = [
    ["[data-sign-out-dialog]", "cancel-sign-out"],
    ["[data-attachment-source-dialog]", "cancel-attachment-source"],
    ["[data-date-picker-dialog]", "cancel-date-picker"],
    ["[data-signature-pad-dialog]", "cancel-signature-pad"],
    ["[data-signature-placement-dialog]", "close-signature-placement"],
    ["[data-pending-provisions-dialog]", "dismiss-pending-provisions"],
  ];
  for (const [selector, action] of expected) {
    assert.equal(dom.window.document.querySelector(selector)?.dataset.popupCloseAction, action, selector);
    assert.equal(dom.window.document.querySelector(selector)?.dataset.popupBackdrop, "true", selector);
  }
  dom.window.close();
});

test("fecha pelo fundo os popups locais do chat com a mesma ação de cancelar", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const dateState = signedInState({
    messages: [{
      id: "date",
      role: "assistant",
      type: "poll",
      question: "Qual é a data de pagamento?",
      options: [{ id: "today", label: "HOJE" }],
    }],
  });
  const signatureState = signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature", role: "assistant", type: "text", text: "Envie uma foto da assinatura." }],
  });

  const closeByBackdrop = selector => {
    const backdrop = root.querySelector(selector);
    assert.ok(backdrop, selector);
    backdrop.click();
    assert.equal(root.querySelector(selector), null, selector);
  };

  view.render(signedInState());
  root.querySelector('[data-action="sign-out"]').click();
  closeByBackdrop("[data-sign-out-dialog]");

  root.querySelector('[data-action="pick-files"]').click();
  closeByBackdrop("[data-attachment-source-dialog]");

  view.render(dateState);
  root.querySelector('[data-action="open-date-picker"]').click();
  closeByBackdrop("[data-date-picker-dialog]");

  view.render(signatureState);
  root.querySelector('[data-action="open-signature-pad"]').click();
  closeByBackdrop("[data-signature-pad-dialog]");

  view.render(signedInState({
    signaturePlacement: {
      status: "loading",
      key: "pdf-1:signature-1:position",
      document: { fileName: "contrato.pdf" },
      signature: { fileName: "assinatura.png" },
    },
  }));
  closeByBackdrop("[data-signature-placement-dialog]");

  view.destroy();
  dom.window.close();
});

test("clipe abre escolha entre foto e arquivo antes de iniciar a seleção", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState();
  let selected;
  view.on("pick-photos", () => { selected = "foto"; });
  view.render(state);

  root.querySelector('[data-action="pick-files"]').click();
  assert.match(root.textContent, /Escolha se deseja selecionar uma foto ou um arquivo/);
  assert.ok(root.querySelector('[data-action="pick-photos"]'));
  assert.ok(root.querySelector('[data-action="pick-document-files"]'));
  root.querySelector('[data-action="pick-photos"]').click();
  assert.equal(selected, "foto");
  assert.equal(root.querySelector('[data-attachment-source-dialog]'), null);
  view.destroy();
  dom.window.close();
});

test("toque rápido no clipe usa o botão tocado mesmo se o hit-test da soltura falhar", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState());

  const clip = root.querySelector('[data-action="pick-files"]');
  clip.getBoundingClientRect = () => ({ left: 20, right: 80, top: 100, bottom: 160, width: 60, height: 60 });
  let hitTarget = clip;
  dom.window.document.elementFromPoint = () => hitTarget;
  const pointer = type => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 40,
      clientY: 120,
      pointerId: 14,
      pointerType: "touch",
      isPrimary: true,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  clip.dispatchEvent(pointer("pointerdown"));
  hitTarget = root;
  clip.dispatchEvent(pointer("pointerup"));

  assert.ok(root.querySelector('[data-attachment-source-dialog]'),
    "um toque sem arraste deve abrir a bandeja mesmo quando a coordenada de soltura estiver defasada");
  view.destroy();
  dom.window.close();
});

test("arrastar arquivos abre a bandeja e soltar entrega todos ao fluxo de anexos", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const dropped = [];
  view.on("files-dropped", command => dropped.push(...command.files));
  view.render(signedInState());
  const files = [
    new dom.window.File(["pdf"], "comprovante.pdf", { type: "application/pdf" }),
    new dom.window.File(["foto"], "foto.jpg", { type: "image/jpeg" }),
  ];
  const transfer = { types: ["Files"], files, dropEffect: "none" };
  const dispatch = type => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    root.dispatchEvent(event);
    return event;
  };

  dispatch("dragenter");
  dispatch("dragenter");
  assert.match(root.textContent, /Solte os arquivos aqui para anexar/);
  assert.ok(root.querySelector('[data-file-drop-zone]'));
  dispatch("dragleave");
  assert.ok(root.querySelector('[data-file-drop-zone]'), "entrar em um elemento filho não pode fechar a bandeja");
  const over = dispatch("dragover");
  assert.equal(over.defaultPrevented, true);
  assert.equal(transfer.dropEffect, "copy");
  const drop = dispatch("drop");

  assert.equal(drop.defaultPrevented, true);
  assert.equal(root.querySelector('[data-file-drop-zone]'), null);
  assert.deepEqual(dropped.map(file => file.name), ["comprovante.pdf", "foto.jpg"]);
  view.destroy();
  dom.window.close();
});

test("arrastar texto não abre a bandeja nem cria anexo", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let drops = 0;
  view.on("files-dropped", () => { drops++; });
  view.render(signedInState());
  const transfer = { types: ["text/plain"], files: [], dropEffect: "none" };
  const dispatch = type => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    root.dispatchEvent(event);
    return event;
  };

  assert.equal(dispatch("dragenter").defaultPrevented, false);
  assert.equal(dispatch("dragover").defaultPrevented, false);
  assert.equal(dispatch("drop").defaultPrevented, false);
  assert.equal(root.querySelector('[data-file-drop-zone]'), null);
  assert.equal(drops, 0);
  view.destroy();
  dom.window.close();
});

test("soltar uma pasta fecha a bandeja sem criar anexo", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let drops = 0;
  view.on("files-dropped", () => { drops++; });
  view.render(signedInState());
  const transfer = {
    types: ["Files"],
    files: [],
    items: [{
      kind: "file",
      webkitGetAsEntry: () => ({ isDirectory: true }),
      getAsFile: () => null,
    }],
    dropEffect: "none",
  };
  const dispatch = type => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    root.dispatchEvent(event);
    return event;
  };

  dispatch("dragenter");
  assert.ok(root.querySelector('[data-file-drop-zone]'));
  assert.equal(dispatch("drop").defaultPrevented, true);
  assert.equal(root.querySelector('[data-file-drop-zone]'), null);
  assert.equal(drops, 0);
  view.destroy();
  dom.window.close();
});

test("botão Enviar anexo da pergunta abre a mesma escolha do clipe", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    messages: [{
      id: "upload-question",
      role: "assistant",
      type: "poll",
      question: "ENVIE O DOCUMENTO PDF.",
      options: [{ id: "attachment_upload_continue", reply: "attachment_upload_continue", label: "📎 ENVIAR ANEXO" }],
    }],
  }));

  root.querySelector('[data-reply-id="attachment_upload_continue"]').click();

  assert.match(root.textContent, /Escolha se deseja selecionar uma foto ou um arquivo/);
  assert.ok(root.querySelector('[data-action="pick-photos"]'));
  assert.ok(root.querySelector('[data-action="pick-document-files"]'));
  view.destroy();
  dom.window.close();
});

test("oferece prosseguir sem anexo quando o temporário expirou", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO" },
    messages: [{
      id: "expired-upload",
      role: "assistant",
      type: "poll",
      question: "⚠️ UM ANEXO TEMPORÁRIO NÃO ESTÁ MAIS DISPONÍVEL. OS DADOS DO FORMULÁRIO FORAM PRESERVADOS. REENVIE O ARQUIVO: Comprovante_20260920_014255.pdf",
      options: [{ id: "attachment_upload_continue", reply: "attachment_upload_continue", label: "📎 ENVIAR ANEXO" }],
    }],
  }));

  assert.match(markup, /data-reply-id="attachment_upload_continue"/);
  assert.match(markup, /data-reply-id="attachment_upload_skip"/);
  assert.match(markup, /PROSSEGUIR SEM ANEXO/);
});

test("mostra o calendário em pergunta de data mesmo sem metadado da VM", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "launch-payment-date",
      role: "assistant",
      type: "poll",
      question: "📅 QUAL É A DATA DE PAGAMENTO PREVISTO?\nSelecione uma opção. Caso prefira outra data, envie-a no formato dd/mm/yyyy.",
      options: [
        { id: "blank", label: "EM BRANCO" },
        { id: "yesterday", label: "🔴 📆 ONTEM" },
        { id: "today", label: "📅 HOJE" },
        { id: "tomorrow", label: "AMANHÃ" },
        { id: "other", label: "OUTRA DATA" },
      ],
    }],
  }));

  assert.match(markup, /data-action="open-date-picker"/);
  assert.match(markup, /aria-label="Selecionar data pelo calendário"/);
  const dom = new JSDOM(markup);
  assert.deepEqual([...dom.window.document.querySelectorAll('.chat-choice-button')]
    .map(button => button.dataset.replyId), ['blank', 'yesterday', 'today', 'other']);
  dom.window.close();
});

test("data paga mantém hoje depois de ontem e exibe a estrela sem alterar o texto enviado", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let selected;
  view.on("select-reply", command => { selected = command; });
  view.render(signedInState({
    messages: [{
      id: "effective-payment-date",
      role: "assistant",
      type: "poll",
      question: "📅 QUAL É A DATA DE PAGAMENTO EFETUADO?",
      options: [
        { id: "blank", label: "⬜ EM BRANCO" },
        { id: "yesterday", label: "🔴 📆 ONTEM" },
        { id: "today", label: "📅 HOJE", recommendedDate: true },
        { id: "tomorrow", label: "🔵 AMANHÃ" },
        { id: "other", label: "👈 OUTRA DATA" },
      ],
    }],
  }));

  const buttons = [...root.querySelectorAll(".chat-message:last-of-type .chat-choice-button")];
  assert.deepEqual(buttons.map(button => button.dataset.replyId), ["blank", "yesterday", "today", "other"]);
  assert.match(buttons[2].textContent, /⭐/);
  assert.equal(buttons[2].dataset.label, "📅 HOJE");
  buttons[2].click();
  assert.equal(selected.replyId, "today");
  assert.equal(selected.label, "📅 HOJE");

  view.destroy();
  dom.window.close();
});

test("data prevista personalizada fica em primeiro com estrela mas envia somente a data", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let selected;
  view.on("select-reply", command => { selected = command; });
  view.render(signedInState({
    messages: [{
      id: "effective-payment-date-custom",
      role: "assistant",
      type: "poll",
      question: "📅 QUAL É A DATA DE PAGAMENTO EFETUADO?",
      options: [
        { label: "31/12/2099", recommendedDate: true },
        { id: "blank", label: "⬜ EM BRANCO" },
        { id: "yesterday", label: "🔴 📆 ONTEM" },
        { id: "today", label: "📅 HOJE" },
      ],
    }],
  }));

  const buttons = [...root.querySelectorAll(".chat-message:last-of-type .chat-choice-button")];
  assert.equal(buttons[0].dataset.label, "31/12/2099");
  assert.match(buttons[0].textContent, /⭐/);
  assert.deepEqual(buttons.map(button => button.dataset.replyId), ["", "blank", "yesterday", "today"]);
  buttons[0].click();
  assert.equal(selected.replyId, undefined);
  assert.equal(selected.label, "31/12/2099");

  view.destroy();
  dom.window.close();
});

test("formata automaticamente a data digitada na pergunta atual", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const drafts = [];
  view.on("draft-changed", command => drafts.push(command.value));
  view.render(signedInState({
    messages: [{
      id: "payment-date",
      role: "assistant",
      type: "poll",
      question: "Qual é a data do pagamento? Digite no formato DD/MM/AAAA.",
      options: [{ id: "today", label: "HOJE" }],
    }],
  }));

  const draft = root.querySelector('[data-role="draft"]');
  assert.equal(draft.placeholder, "DD/MM/AAAA");
  assert.equal(draft.inputMode, "numeric");
  assert.equal(draft.dataset.dateInput, "true");

  for (const [raw, expected] of [
    ["21", "21/"],
    ["21/09", "21/09/"],
    ["21/09/2026", "21/09/2026"],
  ]) {
    draft.value = raw;
    draft.dispatchEvent(new dom.window.InputEvent("input", {
      bubbles: true,
      data: raw.at(-1),
      inputType: "insertText",
    }));
    assert.equal(draft.value, expected);
  }
  assert.deepEqual(drafts, ["21/", "21/09/", "21/09/2026"]);

  view.destroy();
  dom.window.close();
});

test("formata CPF e muda para CNPJ ao ultrapassar onze dígitos na assinatura de documentos", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const drafts = [];
  view.on("draft-changed", command => drafts.push(command.value));
  view.render(signedInState({
    messages: [{
      id: "supplier-document", role: "assistant", type: "text",
      text: "O FORNECEDOR SELECIONADO ESTÁ SEM CPF/CNPJ NO CADASTRO. DESEJA APONTAR O CPF/CNPJ PARA ESTE COMPROVANTE?",
    }],
  }));
  const draft = root.querySelector('[data-role="draft"]');
  assert.equal(draft.inputMode, "numeric");
  for (const [raw, expected] of [
    ["1234", "123.4"],
    ["12345678901", "123.456.789-01"],
    ["123456789012", "12.345.678/9012"],
    ["12345678901234", "12.345.678/9012-34"],
    ["1234567890123456", "12.345.678/9012-34"],
  ]) {
    draft.value = raw;
    draft.dispatchEvent(new dom.window.InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
    assert.equal(draft.value, expected);
  }
  assert.equal(drafts.at(-1), "12.345.678/9012-34");
  view.destroy();
  dom.window.close();
});

test("a máscara de CPF/CNPJ não interfere em outras perguntas ou na resposta em envio", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const question = { id: "supplier-document", role: "assistant", type: "text",
    text: "DESEJA APONTAR O CPF/CNPJ PARA ESTE COMPROVANTE?" };
  view.render(signedInState({ activeText: "12345678901", messages: [question] }));
  let draft = root.querySelector('[data-role="draft"]');
  assert.notEqual(draft.dataset.documentIdInput, "true");
  view.render(signedInState({ messages: [question, { id: "next", role: "assistant", type: "text", text: "Informe o nome." }] }));
  draft = root.querySelector('[data-role="draft"]');
  assert.notEqual(draft.dataset.documentIdInput, "true");
  draft.value = "12345678901";
  draft.dispatchEvent(new dom.window.InputEvent("input", { bubbles: true, inputType: "insertText" }));
  assert.equal(draft.value, "12345678901");
  view.destroy();
  dom.window.close();
});

test("apagar a pontuação automática do CPF remove o dígito anterior", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({ messages: [{ id: "supplier-document", role: "assistant", type: "text",
    text: "DESEJA APONTAR O CPF/CNPJ PARA ESTE COMPROVANTE?" }] }));
  const draft = root.querySelector('[data-role="draft"]');
  draft.value = "123.4";
  draft.setSelectionRange(4, 4);
  draft.dispatchEvent(new dom.window.InputEvent("beforeinput", { bubbles: true, inputType: "deleteContentBackward" }));
  draft.value = "1234";
  draft.setSelectionRange(3, 3);
  draft.dispatchEvent(new dom.window.InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
  assert.equal(draft.value, "124");
  view.destroy();
  dom.window.close();
});

test("formata data colada e permite apagar a barra automática", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    messages: [{
      id: "due-date",
      role: "assistant",
      type: "text",
      text: "Informe a data de vencimento.",
    }],
  }));

  const draft = root.querySelector('[data-role="draft"]');
  draft.value = "21092026";
  draft.dispatchEvent(new dom.window.InputEvent("input", {
    bubbles: true,
    data: "21092026",
    inputType: "insertFromPaste",
  }));
  assert.equal(draft.value, "21/09/2026");

  draft.value = "21";
  draft.dispatchEvent(new dom.window.InputEvent("input", {
    bubbles: true,
    inputType: "deleteContentBackward",
  }));
  assert.equal(draft.value, "21");

  view.destroy();
  dom.window.close();
});

test("desativa a máscara de data enquanto a resposta está sendo enviada", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeText: "21/09/2026",
    messages: [{
      id: "payment-date",
      role: "assistant",
      type: "text",
      text: "Qual é a data do pagamento?",
    }],
  }));

  const draft = root.querySelector('[data-role="draft"]');
  assert.equal(draft.dataset.dateInput, undefined);
  assert.equal(draft.placeholder, "Digite uma mensagem");
  draft.value = "observação";
  draft.dispatchEvent(new dom.window.InputEvent("input", {
    bubbles: true,
    data: "o",
    inputType: "insertText",
  }));
  assert.equal(draft.value, "observação");

  view.destroy();
  dom.window.close();
});

test("permite apagar qualquer separador de uma data completa", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    messages: [{
      id: "due-date",
      role: "assistant",
      type: "text",
      text: "Informe a data de vencimento.",
    }],
  }));

  const draft = root.querySelector('[data-role="draft"]');
  for (const { caret, raw, expected } of [
    { caret: 3, raw: "2109/2026", expected: "2109/2026" },
    { caret: 6, raw: "21/092026", expected: "21/092026" },
  ]) {
    draft.value = "21/09/2026";
    draft.setSelectionRange(caret, caret);
    draft.dispatchEvent(new dom.window.InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "deleteContentBackward",
    }));
    draft.value = raw;
    draft.setSelectionRange(caret - 1, caret - 1);
    draft.dispatchEvent(new dom.window.InputEvent("input", {
      bubbles: true,
      inputType: "deleteContentBackward",
    }));
    assert.equal(draft.value, expected);
  }

  view.destroy();
  dom.window.close();
});

test("não aplica máscara de data em perguntas comuns", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    messages: [{
      id: "notes",
      role: "assistant",
      type: "text",
      text: "Digite as observações.",
    }],
  }));

  const draft = root.querySelector('[data-role="draft"]');
  draft.value = "2109";
  draft.dispatchEvent(new dom.window.InputEvent("input", {
    bubbles: true,
    data: "9",
    inputType: "insertText",
  }));

  assert.equal(draft.value, "2109");
  assert.equal(draft.dataset.dateInput, undefined);
  assert.equal(draft.placeholder, "Digite uma mensagem");

  view.destroy();
  dom.window.close();
});

test("não confunde data exibida no texto de uma seleção com pergunta de data", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "provision-selection",
      role: "assistant",
      type: "poll",
      question: "A QUAL PROVISÃO DE PAGAMENTO DESEJA ADICIONAR OS ANEXOS? As opções incluem a DATA PREVISTO PGTO.",
      options: [{ id: "42", label: "42 - FORNECEDOR (10/09/2026)" }],
    }],
  }));

  assert.doesNotMatch(markup, /data-action="open-date-picker"/);
});

test("não mostra calendário no resumo de confirmação do EPI", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "epi-confirmation-summary",
      role: "assistant",
      type: "poll",
      question: [
        "📋 RESUMO DO QUE SERÁ POSTADO EM DOCUMENTOS",
        "DATA: 2026-09-18",
        "DATA DE VALIDADE: EM BRANCO",
        "DATA SUBMETIDO: 2026-09-18",
        "PESSOA RELACIONADA: EDGAR NELSON DA SILVA",
        "TIPO DE DOCUMENTO: COMPROVANTE ENTREGA EPI",
        "ANEXO: COMPROVANTE-ENTREGA-EPI-2026-09-18-ASSINADO.pdf",
      ].join("\n"),
      options: [],
    }],
  }));

  assert.match(markup, /RESUMO DO QUE SERÁ POSTADO EM DOCUMENTOS/);
  assert.doesNotMatch(markup, /data-action="open-date-picker"/);
});

test("mantém o X e o título do calendário em áreas separadas", () => {
  const markup = renderChatMarkup(signedInState(), {
    datePicker: true,
    datePickerValue: "2026-09-30",
  });

  assert.match(markup, /class="chat-date-picker__header"[\s\S]*data-action="cancel-date-picker"[\s\S]*id="date-picker-title"/);
  assert.match(markup, /class="chat-date-picker__close"/);
  assert.match(markup, /Selecionar data/);
});

test("não mostra o LOG de ações no menu principal", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "main-menu",
      role: "assistant",
      type: "poll",
      question: "QUAL ÁREA VOCÊ DESEJA ACESSAR?",
      options: [
        { id: "audit_log", label: "🧾 LOG DE AÇÕES", reply: "audit_log" },
        { id: "group_supplies", label: "📦 SUPRIMENTOS", reply: "group_supplies" },
      ],
    }],
  }));

  assert.doesNotMatch(markup, /data-reply-id="audit_log"/);
  assert.doesNotMatch(markup, /LOG DE AÇÕES/);
  assert.match(markup, /SUPRIMENTOS/);
});

test("mantém o LOG de ações dentro de Auditoria e Documentos", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "audit-menu",
      role: "assistant",
      type: "poll",
      question: "🔎 AUDITORIA E DOCUMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "audit_log", label: "🧾 LOG DE AÇÕES", reply: "audit_log" },
        { id: "action_document", label: "📄 ADICIONAR UM NOVO DOCUMENTO", reply: "action_document" },
      ],
    }],
  }));

  assert.equal((markup.match(/data-reply-id="audit_log"/g) || []).length, 1);
  assert.match(markup, /LOG DE AÇÕES/);
});

test("Auditoria e Documentos usa duas colunas e põe Galeria Documentos primeiro à direita", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "audit-menu",
      role: "assistant",
      type: "poll",
      question: "🔎 AUDITORIA E DOCUMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "audit_log", label: "🧾 LOG DE AÇÕES", reply: "audit_log" },
        { id: "action_document", label: "📄 ADICIONAR UM NOVO DOCUMENTO", reply: "action_document" },
        { id: "action_documents_gallery", label: "GALERIA DUPLICADA DO SERVIDOR", reply: "action_documents_gallery" },
      ],
    }],
  }));

  assert.match(markup, /chat-choice-columns--audit-menu/);
  assert.match(markup, /chat-message--audit-menu/);
  assert.match(markup, /data-reply-id="action_documents_gallery"[^>]*>📄 GALERIA DOCUMENTOS/);
  assert.equal((markup.match(/data-reply-id="action_documents_gallery"/g) || []).length, 1);
  const primaryStart = markup.indexOf('class="chat-choice-columns__primary"');
  const secondaryStart = markup.indexOf('class="chat-choice-columns__secondary"');
  assert.ok(primaryStart >= 0 && secondaryStart > primaryStart);
  assert.doesNotMatch(markup.slice(primaryStart, secondaryStart), /action_documents_gallery/);
  assert.match(markup.slice(secondaryStart), /data-reply-id="action_documents_gallery"/);
});

test("move a navegação do formulário para a faixa superior do fluxo", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "task", title: "ADICIONAR UMA TAREFA COM UM NOME MUITO LONGO PARA TESTAR A QUEBRA" },
    messages: [{
      id: "question-with-navigation",
      role: "assistant",
      type: "poll",
      question: "Qual opção?",
      options: [
        { id: "answer", label: "RESPOSTA", reply: "answer" },
        { id: "navigation_back", label: "↩️ RETORNAR À PERGUNTA ANTERIOR", reply: "navigation_back", navigation_back: true },
        { id: "navigation_main_menu", label: "🏠 RETORNAR AO MENU INICIAL", reply: "navigation_main_menu", navigation_main_menu: true },
      ],
    }],
  }));

  assert.match(markup, /class="chat-flow-navigation"/);
  assert.match(markup, /data-reply-id="navigation_back"[^>]*>↩️</);
  assert.match(markup, /data-reply-id="navigation_main_menu"[^>]*>🏠</);
  assert.match(markup, /class="chat-flow-title"/);
  assert.match(markup, /Ver resumo/);
  const formChoices = markup.match(/<div class="chat-choice-list">[\s\S]*?<\/div>/)?.[0] || "";
  assert.doesNotMatch(formChoices, /RETORNAR/);
  assert.match(markup, /data-reply-id="answer"/);
});

test("mostra a navegação em menus intermediários mesmo sem activeFlow", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "intermediate-menu-with-navigation",
      role: "assistant",
      type: "poll",
      question: "📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?",
      options: [
        { id: "new_document", label: "📄 LANÇAMENTOS", reply: "new_document" },
        { id: "navigation_back", label: "↩️ RETORNAR À PERGUNTA ANTERIOR", reply: "navigation_back", navigation_back: true },
        { id: "navigation_main_menu", label: "🏠 RETORNAR AO MENU INICIAL", reply: "navigation_main_menu", navigation_main_menu: true },
      ],
    }],
  }));

  assert.match(markup, /class="chat-flow-navigation"/);
  assert.match(markup, /data-reply-id="navigation_back"[^>]*>↩️</);
  assert.match(markup, /data-reply-id="navigation_main_menu"[^>]*>🏠</);
  assert.match(markup, /class="chat-flow-title"[^>]*title="📦 SUPRIMENTOS">📦 SUPRIMENTOS<\/strong>/);
  assert.match(markup, /data-reply-id="new_document"/);
});

test("mantém a faixa de navegação em telas internas sem enquete", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "attachments", title: "ADICIONAR ANEXOS" },
    messages: [{ id: "status", role: "assistant", type: "text", text: "Anexo recebido." }],
  }));

  assert.match(markup, /class="chat-flow-navigation"/);
  assert.match(markup, /data-reply-id="navigation_back"[^>]*>↩️</);
  assert.match(markup, /data-reply-id="navigation_main_menu"[^>]*>🏠</);
});

test("diário troca abandonar por finalizar na etapa de anexos e mantém o atalho superior", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({
    activeFlow: { id: "construction_diary_fill" },
    attachments: Array.from({ length: 4 }, (_, index) => ({
      id: `photo-${index}`, fileName: `foto-${index}.jpg`, mimeType: "image/jpeg",
      mediaUrl: `/api/portal-media/photo-${index}`,
    })),
    messages: [{ id: "diary-attachments", role: "assistant", type: "poll",
      question: "ENVIE UMA FOTO OU UM PDF. AS FOTOS SERÃO ORGANIZADAS NO PDF FINAL.",
      options: [
        { id: "attachment_upload_continue", label: "ENVIAR ANEXO" },
        { id: "abandon_construction_diary", label: "ABANDONAR DIÁRIO DE OBRAS" },
      ],
    }],
  })));
  assert.equal(dom.window.document.querySelectorAll('[data-action="finish-flow"]').length, 2);
  assert.equal(dom.window.document.querySelector('[data-reply-id="abandon_construction_diary"]'), null);
  assert.match(dom.window.document.querySelector('.chat-choice-list').textContent, /ENVIAR ANEXO.*FINALIZAR/s);
  assert.match(dom.window.document.body.textContent, /Anexos \(4\)/);
  dom.window.close();
});

test("diário remove abandonar na pergunta de atividades e desativa os dois finalizar durante envio", () => {
  const state = signedInState({ activeFlow: { id: "construction_diary_fill" },
    messages: [{ role: "assistant", type: "poll", question: "DIGITE AS ATIVIDADES EXECUTADAS:",
      options: [{ id: "abandon_construction_diary", label: "ABANDONAR DIÁRIO DE OBRAS" }],
    }],
  });
  assert.doesNotMatch(renderChatMarkup(state), /data-reply-id="abandon_construction_diary"/);
  assert.doesNotMatch(renderChatMarkup(state), /data-action="finish-flow"/);
  state.messages[0].options.unshift({ id: "attachment_upload_continue", label: "ENVIAR ANEXO" });
  state.messages[0].question = "ENVIE UMA FOTO OU UM PDF.";
  state.activeText = { id: "sending" };
  const dom = new JSDOM(renderChatMarkup(state));
  const buttons = [...dom.window.document.querySelectorAll('[data-action="finish-flow"]')];
  assert.equal(buttons.length, 2);
  assert.equal(buttons.every(button => button.disabled), true);
  dom.window.close();
});

test("diário oculta imediatamente a atividade adicionada e mantém as demais opções", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'diary-activities', role: 'assistant', type: 'poll',
    question: 'DIGITE AS ATIVIDADES EXECUTADAS:', options: [],
    recentDiaryActivities: ['ARMAÇÃO FERRAGEM PRIMEIRA LAJE', 'ESCORAMENTO LAJE'],
  };
  const base = { activeFlow: { id: 'construction_diary_fill' }, messages: [poll] };
  const changes = [];
  view.on('draft-changed', event => changes.push(event.value));
  view.render(signedInState({ ...base, draft: '1. ' }));

  const suggestions = () => [...root.querySelectorAll('[data-action="append-diary-activity"]')];
  assert.equal(suggestions().filter(button => !button.hidden).length, 2);
  suggestions()[0].click();
  assert.match(root.querySelector('[data-role="draft"]').value, /1\. ARMAÇÃO FERRAGEM PRIMEIRA LAJE;/);
  assert.equal(suggestions().filter(button => !button.hidden).length, 1);
  assert.equal(suggestions().find(button => !button.hidden)?.dataset.value, 'ESCORAMENTO LAJE');
  assert.equal(changes.length, 1);

  view.render(signedInState({ ...base, draft: changes[0] }));
  assert.equal(suggestions().filter(button => !button.hidden).length, 1);
  suggestions().find(button => !button.hidden).click();
  assert.equal(suggestions().filter(button => !button.hidden).length, 0);
  assert.equal(changes.length, 2);
  view.render(signedInState({ ...base, draft: changes[1] }));
  assert.equal(suggestions().filter(button => !button.hidden).length, 0);
});

test("diário filtra sugestões já digitadas no rascunho e as restaura após edição", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const poll = { id: 'diary-activities', role: 'assistant', type: 'poll',
    question: 'DIGITE AS ATIVIDADES EXECUTADAS:', options: [],
    recentDiaryActivities: ['ARMAÇÃO FERRAGEM PRIMEIRA LAJE', 'ESCORAMENTO LAJE'],
  };
  const base = { activeFlow: { id: 'construction_diary_fill' }, messages: [poll] };
  view.render(signedInState({ ...base, draft: '1. Armação ferragem primeira laje;\n2. ' }));
  const buttons = [...root.querySelectorAll('[data-action="append-diary-activity"]')];
  assert.equal(buttons[0].hidden, true);
  assert.equal(buttons[1].hidden, false);

  view.render(signedInState({ ...base, draft: '1. ' }));
  assert.equal(root.querySelectorAll('[data-action="append-diary-activity"]:not([hidden])').length, 2);
});

test("diário não duplica finalizar quando a VM já oferece essa opção", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({
    activeFlow: { id: "construction_diary_create" },
    messages: [{ role: "assistant", type: "poll", question: "ENVIE UMA FOTO OU UM PDF.",
      options: [
        { id: "attachment_upload_continue", label: "ENVIAR ANEXO" },
        { id: "server-finish", reply: "server-finish", label: "✅ FINALIZAR" },
        { id: "abandon_construction_diary", label: "ABANDONAR DIÁRIO DE OBRAS" },
      ],
    }],
  })));
  assert.equal(dom.window.document.querySelectorAll('.chat-choice-list [data-action="finish-flow"]').length, 1);
  assert.equal(dom.window.document.querySelectorAll('.chat-choice-list button').length, 2);
  assert.equal(dom.window.document.querySelector('[data-reply-id="server-finish"]'), null);
  assert.equal(dom.window.document.querySelector('[data-reply-id="abandon_construction_diary"]'), null);
  dom.window.close();
});

test("mostra finalizar anexos somente quando a VM pede o comando", () => {
  const finishMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "payment_provision", title: "CRIAR UMA PROVISÃO DE PAGAMENTO" },
    messages: [{
      id: "attachment-prompt",
      role: "assistant",
      type: "text",
      text: "ENVIE O PRIMEIRO ANEXO. Quando terminar, responda FINALIZAR.",
    }],
  }));

  assert.match(finishMarkup, /class="chat-flow-finish"/);
  assert.match(finishMarkup, /data-action="finish-flow"/);
  assert.match(finishMarkup, />FINALIZAR</);

  const regularMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "task", title: "ADICIONAR TAREFA" },
    messages: [{ id: "regular-prompt", role: "assistant", type: "text", text: "Informe a filial." }],
  }));
  assert.doesNotMatch(regularMarkup, /data-action="finish-flow"/);
});

test("provisão de pagamento não oferece produto em branco e preserva as demais escolhas vazias", () => {
  const blank = { id: "product_blank", reply: "product_blank", label: "0 - ⬜ EM BRANCO" };
  const product = { id: "657", reply: "657", label: "657 - VERGALHÃO 20MM RETO BARRA" };
  const blankLabelProduct = { id: "658", reply: "658", label: "658 - ETIQUETA EM BRANCO" };
  const productQuestion = {
    role: "assistant", type: "poll", question: "📦 QUAL É O PRODUTO? CASO DESEJE FILTRAR, DIGITE UM TEXTO.",
    options: [blank, product, blankLabelProduct],
  };
  const choices = (activeFlow, message) => {
    const dom = new JSDOM(renderChatMarkup(signedInState({ activeFlow, messages: [message] })));
    const replyIds = [...dom.window.document.querySelectorAll('.chat-choice-list [data-reply-id]')]
      .map(button => button.dataset.replyId);
    dom.window.close();
    return replyIds;
  };

  assert.deepEqual(choices({ id: "payment_provision" }, productQuestion), ["657", "658"]);
  assert.deepEqual(choices({ id: "launch" }, productQuestion), ["product_blank", "657", "658"]);
  assert.deepEqual(choices({ id: "payment_provision" }, {
    ...productQuestion, question: "QUAL É A FORMA DE PAGAMENTO?",
  }), ["product_blank", "657", "658"]);
});

test("enquete histórica de produto não perde opção por causa do fluxo atual de provisão", () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({
    activeFlow: { id: "payment_provision" },
    messages: [
      { id: "historical", role: "assistant", type: "poll", question: "QUAL É O PRODUTO?",
        options: [{ id: "old_blank", label: "0 - EM BRANCO" }] },
      { id: "current", role: "assistant", type: "poll", question: "QUAL É A FILIAL?",
        options: [{ id: "branch_004", label: "004 - EDIFÍCIO XAVANTE" }] },
    ],
  })));
  assert.ok(dom.window.document.querySelector('[data-reply-id="old_blank"]'));
  dom.window.close();
});

test("permite finalizar quando já há anexo e a VM oferece adicionar mais ou finalizar", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "document", title: "ADICIONAR UM NOVO DOCUMENTO" },
    attachments: [{
      id: "uploaded-document",
      fileName: "comprovante.pdf",
      mimeType: "application/pdf",
      size: 1024,
      mediaUrl: "/api/portal-media/uploaded-document",
    }],
    messages: [{
      id: "attachment-loop",
      role: "assistant",
      type: "poll",
      question: "📎 ENVIE O PRIMEIRO ANEXO DO DOCUMENTO. DEPOIS DE CADA ENVIO, VOCÊ PODERÁ ADICIONAR MAIS ANEXOS OU FINALIZAR.",
      options: [{ id: "attachment_upload_continue", label: "📎 ENVIAR ANEXO" }],
    }],
  }));

  assert.match(markup, /data-action="finish-flow"/);
  assert.match(markup, />FINALIZAR</);
});

test("mantém finalizar disponível na etapa de anexos mesmo sem anexo", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "document", title: "ADICIONAR UM NOVO DOCUMENTO" },
    messages: [{
      id: "attachment-first-upload",
      role: "assistant",
      type: "poll",
      question: "📎 ENVIE O PRIMEIRO ANEXO DO DOCUMENTO. DEPOIS DE CADA ENVIO, VOCÊ PODERÁ ADICIONAR MAIS ANEXOS OU FINALIZAR.",
      options: [{ id: "attachment_upload_continue", label: "📎 ENVIAR ANEXO" }],
    }],
  }));

  assert.match(markup, /data-reply-id="attachment_upload_continue"/);
  assert.match(markup, /data-action="finish-flow"/);
});

test('documento reconhece a bandeja sem liberar anexos pendentes ou alterar etapas antigas', () => {
  const prompt = { id: 'first', role: 'assistant', type: 'poll',
    question: 'ENVIE O PRIMEIRO ANEXO DO DOCUMENTO. DEPOIS DE CADA ENVIO, VOCÊ PODERÁ ADICIONAR MAIS ANEXOS OU FINALIZAR.',
    options: [{ id: 'attachment_upload_continue', label: 'ENVIAR ANEXO' }] };
  const attachment = { id: 'ready', fileName: 'teste.pdf', mimeType: 'application/pdf', size: 3, mediaUrl: '/api/portal-media/ready' };
  const base = { activeFlow: { id: 'document' }, messages: [prompt] };
  for (const attachments of [[], [{ ...attachment, mediaUrl: '' }], [{ ...attachment, existing: true }], [{ ...attachment, readOnly: true }]]) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ ...base, attachments,
      pendingFiles: [{ id: 'pending', file: { name: 'pendente.pdf' }, status: 'pending' }] })));
    assert.equal(dom.window.document.querySelector('.chat-choice-list [data-action="finish-flow"]'), null);
    dom.window.close();
  }
  const markup = renderChatMarkup(signedInState({ ...base, attachments: [attachment, { ...attachment, id: 'ready-2' }] }));
  const dom = new JSDOM(markup);
  assert.match(dom.window.document.querySelector('.chat-bubble').textContent, /2 JÁ ADICIONADOS/);
  assert.ok(dom.window.document.querySelector('.chat-choice-list [data-action="finish-flow"]'));
  assert.equal(prompt.options.length, 1, 'a projeção não muda o snapshot original');
  assert.match(prompt.question, /PRIMEIRO ANEXO/);
  dom.window.close();

  for (const overrides of [
    { activeFlow: { id: 'task' } },
    { messages: [prompt, { id: 'description', role: 'assistant', type: 'text', text: 'Qual é a descrição?' }] },
  ]) {
    const dom = new JSDOM(renderChatMarkup(signedInState({ ...base, attachments: [attachment], ...overrides })));
    assert.equal(dom.window.document.querySelector('.chat-choice-list [data-action="finish-flow"]'), null);
    dom.window.close();
  }
});

test("marca opção única para ocupar uma área maior em tablets", () => {
  const singleMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "document_signing", title: "ASSINAR DOCUMENTOS" },
    messages: [{
      id: "single-choice",
      role: "assistant",
      type: "poll",
      question: "Envie o anexo.",
      options: [{ id: "attachment_upload_continue", label: "📎 ENVIAR ANEXO" }],
    }],
  }));
  assert.match(singleMarkup, /class="chat-choice-list chat-choice-list--single"/);

  const multipleMarkup = renderChatMarkup(signedInState({
    activeFlow: { id: "task", title: "ADICIONAR TAREFA" },
    messages: [{
      id: "multiple-choice",
      role: "assistant",
      type: "poll",
      question: "Escolha.",
      options: [
        { id: "one", label: "Uma" },
        { id: "two", label: "Duas" },
      ],
    }],
  }));
  assert.doesNotMatch(multipleMarkup, /chat-choice-list--single/);
});

test("prioriza duas casas no total das linhas de lançamento", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: {
      launches: {
        id: "batch-1",
        totalDisplay: "R$ 62,00",
        lines: [{ index: 1, product: "FORMA", unitPriceDisplay: "R$ 5,00", quantity: "4", freightDisplay: "R$ 0,00", totalDisplay: "R$ 20,00" }],
      },
    },
  }));

  assert.match(markup, /R\$ 5,0/);
  assert.match(markup, /4,0/);
  assert.match(markup, /R\$ 0,0/);
  assert.match(markup, /R\$ 20,00/);
  assert.match(markup, /class="chat-launch-total"/);
});

test("confirmação de lançamento único mostra valores preenchidos antes das ações", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO", rows: [
      { label: "VALOR UNITÁRIO", value: "175,3333333" },
      { label: "QUANTIDADE", value: "3" },
      { label: "FRETE", value: "12,50" },
      { label: "VALOR TOTAL DO PEDIDO", value: "R$ 538,50" },
    ], launches: { count: 1, lines: [
      { unitPrice: "175.3333333", quantity: "3", freight: "12.50", total: "538.50" },
    ] } },
    messages: [{ id: "confirmar-lancamento", role: "assistant", type: "poll",
      question: "✅ CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?",
      options: [{ id: "yes", label: "✅ SIM" }, { id: "edit", label: "✏️ EDITAR" }],
    }],
  }));
  const dom = new JSDOM(markup);
  const card = dom.window.document.querySelector(".chat-choice-card");
  const table = card.querySelector('[aria-label="Conferência do lançamento único"]');
  assert.ok(table);
  assert.deepEqual([...table.querySelectorAll("dt")].map(node => node.textContent),
    ["VLOR UN.", "QTD", "FRETE", "TOTAL"]);
  assert.deepEqual([...table.querySelectorAll("dd")].map(node => node.textContent.replace(/\s/g, " ").trim()),
    ["R$ 175,3333333", "3", "R$ 12,50", "R$ 538,50"]);
  assert.ok(card.querySelector("p").compareDocumentPosition(table) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(table.compareDocumentPosition(card.querySelector('[data-reply-id="yes"]')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  dom.window.close();
});

test("não mostra conferência de lançamento único na confirmação de múltiplas linhas", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO", rows: [
      { label: "VALOR UNITÁRIO", value: "100" }, { label: "QUANTIDADE", value: "2" },
    ] },
    messages: [{ id: "confirmar-lancamentos", role: "assistant", type: "poll",
      question: "CONFIRMA A CRIAÇÃO DESTES LANÇAMENTOS NO SHAREPOINT?",
      options: [{ id: "yes", label: "SIM" }],
    }],
  }));
  assert.doesNotMatch(markup, /Conferência do lançamento único/);
});

test("não mostra quadro de lançamento único quando a VM confirma duas linhas com pergunta no singular", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{ type: "poll", question: "CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?",
    options: [{ id: "yes", label: "SIM" }] }], { activeFlow: {
    id: "launch", title: "EFETUAR LANÇAMENTO", rows: [{ label: "VALOR TOTAL DO PEDIDO", value: "R$ 2.000,00" }],
    launches: { id: "batch-2", currency: "BRL", count: 2, total: "2000", totalDisplay: "R$ 2.000,00",
      lines: [1, 2].map(index => ({ index, product: `SERVIÇO ${index}`, unit: "UN", quantity: "1",
        unitPrice: "1000", unitPriceDisplay: "R$ 1.000,00", freight: "0", freightDisplay: "R$ 0,00",
        total: "1000", totalDisplay: "R$ 1.000,00" })),
    },
  } });
  assert.equal(store.getState().activeFlow.launches.count, 2);
  const markup = renderChatMarkup(signedInState(store.getState()));
  assert.doesNotMatch(markup, /Conferência do lançamento único/);
});

test("confirmação de uma linha usa preço, quantidade e frete da linha mesmo quando rows só contém total", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO", rows: [
      { label: "VALOR TOTAL DO PEDIDO", value: "R$ 2.000,00" },
    ], launches: { count: 1, lines: [
      { unitPrice: "1000", quantity: "2", freight: "0", total: "2000", totalDisplay: "R$ 2.000,00" },
    ] } },
    messages: [{ id: "confirmar-lancamento", role: "assistant", type: "poll",
      question: "CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?",
      options: [{ id: "yes", label: "SIM" }],
    }],
  }));
  const dom = new JSDOM(markup);
  const values = [...dom.window.document.querySelectorAll(".chat-single-launch-confirmation dd")].map(node => node.textContent);
  assert.deepEqual(values, ["R$ 1.000,00", "2", "R$ 0,00", "R$ 2.000,00"]);
  dom.window.close();
});

test("não mostra quadro de lançamento único sem linha concluída na VM", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO", rows: [
      { label: "VALOR TOTAL DO PEDIDO", value: "R$ 2.000,00" },
    ], launches: { count: 0, lines: [] } },
    messages: [{ id: "confirmar-lancamento", role: "assistant", type: "poll",
      question: "CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?",
      options: [{ id: "yes", label: "SIM" }],
    }],
  }));
  assert.doesNotMatch(markup, /Conferência do lançamento único/);
});

test("não mostra linha já capturada quando o resumo total inclui outra linha corrente", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{ type: "poll", question: "CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?",
    options: [{ id: "yes", label: "SIM" }] }], { activeFlow: {
    id: "launch", title: "EFETUAR LANÇAMENTO", rows: [{ label: "VALOR TOTAL DO PEDIDO", value: "R$ 2.000,00" }],
    launches: { id: "batch-with-current", currency: "BRL", count: 1, total: "1000", totalDisplay: "R$ 1.000,00",
      lines: [{ index: 1, product: "SERVIÇO A", unit: "UN", quantity: "1", unitPrice: "1000",
        unitPriceDisplay: "R$ 1.000,00", freight: "0", freightDisplay: "R$ 0,00",
        total: "1000", totalDisplay: "R$ 1.000,00" }],
    },
  } });
  assert.equal(store.getState().activeFlow.launches.count, 1);
  const markup = renderChatMarkup(signedInState(store.getState()));
  assert.doesNotMatch(markup, /Conferência do lançamento único/);
});

test("resposta real normalizada mantém preço e quantidade da única linha no quadro de confirmação", () => {
  const store = createConversationStore({ historyMode: "current-step" });
  store.ingestRemoteMessages([{ type: "poll", question: "CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?",
    options: [{ id: "yes", label: "SIM" }] }], { activeFlow: {
    id: "launch", title: "EFETUAR LANÇAMENTO", rows: [{ label: "VALOR TOTAL DO PEDIDO", value: "R$ 2.000,00" }],
    launches: { id: "batch-1", currency: "BRL", count: 1, total: "2000", totalDisplay: "R$ 2.000,00",
      lines: [{ index: 1, product: "SERVIÇO", unit: "UN", quantity: "2", unitPrice: "1000",
        unitPriceDisplay: "R$ 1.000,00", freight: "0", freightDisplay: "R$ 0,00",
        total: "2000", totalDisplay: "R$ 2.000,00" }],
    },
  } });
  const activeFlow = store.getState().activeFlow;
  assert.equal(activeFlow.launches.count, 1);
  const dom = new JSDOM(renderChatMarkup(signedInState(store.getState())));
  const values = [...dom.window.document.querySelectorAll(".chat-single-launch-confirmation dd")].map(node => node.textContent);
  assert.deepEqual(values, ["R$ 1.000,00", "2", "R$ 0,00", "R$ 2.000,00"]);
  dom.window.close();
});

test("total da conferência usa o cálculo informado pela VM, não o valor unitário arredondado", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO", rows: [
      { label: "VALOR UNITÁRIO", value: "R$ 175,33" },
      { label: "QUANTIDADE", value: "3" },
      { label: "FRETE", value: "R$ 0,00" },
      { label: "VALOR TOTAL DO PEDIDO", value: "R$ 526,00" },
    ], launches: { count: 1, lines: [
      { unitPrice: "175.33", quantity: "3", freight: "0", total: "526" },
    ] } },
    messages: [{ id: "confirmar-lancamento", role: "assistant", type: "poll",
      question: "CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?", options: [{ id: "confirm_yes", label: "SIM" }],
    }],
  }));
  const dom = new JSDOM(markup);
  const values = [...dom.window.document.querySelectorAll(".chat-single-launch-confirmation dd")].map(node => node.textContent);
  assert.deepEqual(values, ["R$ 175,33", "3", "R$ 0,00", "R$ 526,00"]);
  dom.window.close();
});

test("não exibe conferência sem linha confirmada pela VM", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO", rows: [
      { label: "VALOR UNITÁRIO", value: "100" }, { label: "QUANTIDADE", value: "2" },
    ] },
    messages: [{ id: "confirmar-lancamento", role: "assistant", type: "poll",
      question: "CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?", options: [{ id: "confirm_yes", label: "SIM" }],
    }],
  }));
  assert.doesNotMatch(markup, /Conferência do lançamento único/);
});

test("não reabre a tabela em uma confirmação antiga durante a edição", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { id: "launch", title: "EFETUAR LANÇAMENTO", rows: [
      { label: "VALOR UNITÁRIO", value: "100" },
      { label: "VALOR TOTAL DO PEDIDO", value: "R$ 100,00" },
    ], launches: { count: 1, lines: [
      { unitPrice: "100", quantity: "1", freight: "0", total: "100" },
    ] } },
    messages: [
      { id: "confirmar-antigo", role: "assistant", type: "poll",
        question: "CONFIRMA A CRIAÇÃO DESTE LANÇAMENTO NO SHAREPOINT?", options: [{ id: "confirm_edit", label: "EDITAR" }] },
      { id: "editar", role: "assistant", type: "poll", question: "QUAL CAMPO DESEJA EDITAR?",
        options: [{ id: "unit", label: "VALOR UNITÁRIO" }] },
    ],
  }));
  assert.doesNotMatch(markup, /Conferência do lançamento único/);
});

test("compacta linhas de contrato com cabeçalhos abreviados, números centralizados e qtd vazia como hífen", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: {
      measurementLines: {
        id: "measurement-batch-1",
        totalDisplay: "R$ 21,5",
        lines: [{
          index: 1,
          activity: "Execução de forma",
          quantity: "",
          height: "2",
          width: "1,5",
          unitPriceDisplay: "R$ 7",
          totalDisplay: "R$ 21,5",
          details: { contract: "C-1", branch: "Matriz", description: "Forma", unit: "m²", lineType: "Área" },
        }],
      },
    },
  }));

  const dom = new JSDOM(`<main>${markup}</main>`);
  const panel = dom.window.document.querySelector(".chat-measurements");
  assert.deepEqual([...panel.querySelectorAll(".chat-measurement-row--header span")].map(node => node.textContent),
    ["Atividade", "Qtd.", "H", "L", "VLOR UN.", "Total", "Ações"]);
  assert.deepEqual([...panel.querySelectorAll(".chat-measurement-number")].map(node => node.textContent), ["-", "2,00", "1,50", "7,00", "21,50"]);
  assert.equal(panel.querySelectorAll(".chat-measurement-number")[0].className, "chat-measurement-number");
});

test("oculta opções legadas de rascunho enviadas por uma VM antiga", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "draft-menu",
      role: "assistant",
      type: "poll",
      question: "1 RASCUNHO AGUARDANDO. ESCOLHA QUAL DESEJA CONTINUAR.",
      options: [
        { id: "draft_resume:abc", label: "▶️ RETOMAR • EFETUAR LANÇAMENTO" },
        { id: "draft_resume:abc", label: "EFETUAR LANÇAMENTO" },
      ],
    }],
  }));

  assert.doesNotMatch(markup, /data-reply-id="draft_resume:abc"/);
  assert.doesNotMatch(markup, /data-reply-id="draft_delete:abc"/);
});

test("pendências não exibe rascunhos antigos e confirmação de abandono mantém as duas escolhas", () => {
  const pending = renderChatMarkup(signedInState({ messages: [{
    id: "pending-menu", role: "assistant", type: "poll", question: "PENDÊNCIAS",
    options: [{ id: "draft_menu", label: "📝 RASCUNHOS AGUARDANDO (1)" },
      { id: "pending_payment_provisions", label: "PROVISÕES" }],
  }] }));
  assert.doesNotMatch(pending, /data-reply-id="draft_menu"/);
  assert.match(pending, /data-reply-id="pending_payment_provisions"/);

  const confirmation = renderChatMarkup(signedInState({ messages: [{
    id: "abandon", role: "assistant", type: "poll",
    question: "TEM CERTEZA QUE DESEJA ABANDONAR ESTE FLUXO? TODOS OS REGISTROS PENDENTES SERÃO PERDIDOS.",
    options: [{ id: "portal_draft_exit_discard", label: "SIM, ABANDONAR" },
      { id: "portal_draft_exit_cancel", label: "NÃO, CONTINUAR" }],
  }] }));
  assert.match(confirmation, /data-reply-id="portal_draft_exit_discard"/);
  assert.match(confirmation, /data-reply-id="portal_draft_exit_cancel"/);
  assert.doesNotMatch(confirmation, /CRIAR RASCUNHO/);

  const transfer = renderChatMarkup(signedInState({ messages: [{
    id: "transfer", role: "assistant", type: "poll", question: "TRANSFERIR ANEXOS?",
    options: [{ id: "portal_transfer_draft_discard", label: "SIM, TRANSFERIR" },
      { id: "portal_transfer_cancel", label: "NÃO, CONTINUAR" }],
  }] }));
  assert.doesNotMatch(transfer, /data-reply-id="portal_transfer_draft_discard"/);
  assert.doesNotMatch(transfer, /data-reply-id="portal_transfer_cancel"/);
  assert.match(transfer, /RETORNAR AO MENU PRINCIPAL/);
});

test("não mostra salvar rascunho dentro das perguntas do fluxo", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{
      id: "flow-question",
      role: "assistant",
      type: "poll",
      question: "ESCOLHA UMA OPÇÃO",
      options: [
        { id: "one", label: "UMA OPÇÃO" },
        { id: "save_draft_main_menu", label: "💾 SALVAR RASCUNHO E RETORNAR AO MENU PRINCIPAL" },
      ],
    }],
  }));

  assert.match(markup, /UMA OPÇÃO/);
  assert.doesNotMatch(markup, /SALVAR RASCUNHO E RETORNAR/);
});

test("mídia recebida mostra cartão de prévia clicável", () => {
  const markup = renderChatMarkup(signedInState({
    messages: [{ id: "photo-1", type: "image", fileName: "foto.jpg", previewUrl: "blob:http://local/preview" }],
  }));
  assert.match(markup, /class="chat-media-preview chat-media-preview--image"/);
  assert.match(markup, /alt="Prévia de foto\.jpg"/);
  assert.match(markup, /Toque para abrir o arquivo completo/);
});

test("arquivo retido após uma falha permanece visível com retry e remoção", () => {
  const markup = renderChatMarkup(signedInState({
    draft: "novo formulário",
    error: "Há anexo(s) que não foram confirmados pela VM (Espelho_DDA_8aef245304d9acd3.pdf).",
    attachments: [{ id: "confirmed", fileName: "energia.pdf", mimeType: "application/pdf", size: 309248 }],
    pendingFiles: [
      { id: "f2", file: { name: "Espelho_DDA_8aef245304d9acd3.pdf", size: 2200 }, status: "failed", error: "timeout" },
    ],
  }));

  const dom = new JSDOM(markup);
  const doc = dom.window.document;
  assert.match(doc.querySelector('.chat-file-tray').textContent, /energia\.pdf/);
  assert.match(doc.querySelector('.pending-file--failed').textContent, /Espelho_DDA_8aef245304d9acd3\.pdf/);
  assert.match(doc.querySelector('.pending-file--failed').textContent, /timeout/);
  assert.equal(doc.querySelector('[data-action="retry-file"][data-file-id="f2"]').disabled, false);
  assert.equal(doc.querySelector('[data-action="remove-file"][data-file-id="f2"]').disabled, false);
  assert.equal(doc.querySelector('[data-action="send-text"]').disabled, true);
  dom.window.close();
});

test("traduz alvos DOM em comandos sem acoplar a rede", () => {
  const target = {
    closest(selector) {
      if (selector === "[data-action]") {
        return { dataset: { action: "select-reply", replyId: "yes", label: "Sim" } };
      }
      return null;
    },
  };

  assert.deepEqual(commandFromTarget(target), {
    type: "select-reply",
    replyId: "yes",
    label: "Sim",
  });
  assert.equal(commandFromTarget({ closest: () => null }), null);
});

test("anexos do fluxo ficam em lista compacta com ação de visualizar e nomes escapados", () => {
  const markup = renderChatMarkup(signedInState({ attachments: [
    { id: "vm-1", fileName: 'foto <teste>.jpg', size: 1500, mediaUrl: "/api/portal-media/id" },
  ] }));
  assert.match(markup, /<details[^>]*class="chat-attachments"/);
  assert.match(markup, /Anexos \(1\)/);
  assert.match(markup, /data-action="open-file" data-file-id="vm-1"/);
  assert.match(markup, /data-action="remove-attachment" data-file-id="vm-1"/);
  assert.match(markup, /data-action="open-signature-pad"[^>]*aria-label="Assinar documento: foto &lt;teste&gt;\.jpg"/);
  assert.match(markup, /data-action="compress-attachment" data-file-id="vm-1"/);
  assert.ok(markup.indexOf('data-action="open-signature-pad"') < markup.indexOf('data-action="compress-attachment"'));
  assert.ok(markup.indexOf('data-action="compress-attachment"') < markup.indexOf('data-action="remove-attachment"'));
  assert.match(markup, /aria-label="Excluir anexo: foto &lt;teste&gt;\.jpg"/);
  assert.match(markup, /class="chat-attachment-cluster"/);
  assert.match(markup, /foto &lt;teste&gt;\.jpg/);
  assert.doesNotMatch(markup, /src="\/api\/portal-media/);
});

test("botão de assinatura da bandeja abre o campo em qualquer fluxo", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "expenses", title: "GASTOS PESSOAIS" },
    attachments: [{ id: "receipt", fileName: "recibo.pdf", mimeType: "application/pdf", size: 2300 }],
  }));

  root.querySelector('[data-action="open-signature-pad"]').click();
  assert.ok(root.querySelector('[data-role="signature-pad"]'));
  dom.window.close();
});

test("botão ASSINAR NA TELA responde ao toque sem arraste no celular", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{
      id: "signature-first-touch",
      role: "assistant",
      type: "text",
      text: "DOCUMENTO RECEBIDO. AGORA ENVIE UMA FOTO OU IMAGEM DA ASSINATURA.",
    }],
  }));

  const button = root.querySelector('[data-action="open-signature-pad"]');
  const pointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    buttons: 1,
  })) Object.defineProperty(pointerDown, key, { value, configurable: true });
  button.dispatchEvent(pointerDown);

  const pointerUp = new dom.window.Event("pointerup", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ pointerType: "touch", isPrimary: true, button: 0, buttons: 0 })) {
    Object.defineProperty(pointerUp, key, { value, configurable: true });
  }
  button.dispatchEvent(pointerUp);

  assert.ok(root.querySelector('[data-role="signature-pad"]'));
  view.destroy();
  dom.window.close();
});

const testSignatureLocation = {
  capturedAt: "2026-12-14T18:00:00.000Z",
  location: { latitude: -19.9, longitude: -44.9, accuracy: 12, measuredAt: "2026-12-14T18:00:03.000Z" },
};

test("assinatura desenhada conserva o PDF e o traço caso a localização falhe na primeira tentativa", async () => {
  const dom = new JSDOM('<div id="app"></div>', { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const pixels = new Uint8ClampedArray(900 * 360 * 4);
  pixels[3] = 255;
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
    getImageData: () => ({ data: pixels }), putImageData() {}, drawImage() {},
  });
  dom.window.HTMLCanvasElement.prototype.toBlob = callback => callback(new Blob(["png"], { type: "image/png" }));
  const root = dom.window.document.querySelector("#app");
  let locationRequests = 0;
  const view = createChatView(root, {
    getSignatureLocation: async () => {
      if (++locationRequests === 1) throw new Error("Permissão negada");
      return testSignatureLocation;
    },
  });
  const captured = [];
  view.on("signature-captured", command => captured.push(command));
  view.render(signedInState({
    activeFlow: { id: "task", title: "ADICIONAR UMA NOVA TAREFA" },
    attachments: [{ id: "report", fileName: "relatorio.pdf", mimeType: "application/pdf", size: 2300 }],
  }));

  root.querySelector('[data-action="open-signature-pad"]').click();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 120 });
  const down = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ clientX: 20, clientY: 20, pointerId: 1, pointerType: "touch", button: 0, buttons: 1, isPrimary: true })) {
    Object.defineProperty(down, key, { value, configurable: true });
  }
  canvas.dispatchEvent(down);
  root.querySelector('[data-action="confirm-signature-pad"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(captured.length, 0);
  assert.match(root.querySelector('[data-signature-error]').textContent, /permita o acesso/);
  assert.equal(root.querySelector('[data-role="signature-pad"]'), canvas);
  assert.equal(canvas.dataset.ink, "true");
  root.querySelector('[data-action="confirm-signature-pad"]').click();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(captured.length, 1);
  assert.equal(captured[0].fileId, "report");
  assert.equal(captured[0].file.name, "assinatura-desenhada-localizada.png");
  assert.equal(captured[0].file.lastModified, Date.parse(testSignatureLocation.capturedAt));
  assert.equal(captured[0].file.signatureTrace.version, 2);
  assert.deepEqual(captured[0].file.signatureTrace.location, testSignatureLocation.location);
  assert.equal(captured[0].file.signatureTrace.capturedAt, testSignatureLocation.capturedAt);
  view.destroy();
  dom.window.close();
});

test("exporta a assinatura redesenhando o traço em alta resolução e preto opaco", async () => {
  const dom = new JSDOM('<div id="app"></div>', { url: "https://example.test/" });
  dom.window.PointerEvent = dom.window.Event;
  const outputContexts = [];

  dom.window.HTMLCanvasElement.prototype.getContext = function getContext() {
    if (this.getAttribute?.("data-role") === "signature-pad") {
      return {
        clearRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
        getImageData: () => {
          const data = new Uint8ClampedArray(this.width * this.height * 4);
          for (let y = 30; y <= 90; y += 1) {
            for (let x = 60; x <= 240; x += 1) {
              const offset = (y * this.width + x) * 4;
              data[offset] = 16;
              data[offset + 1] = 47;
              data[offset + 2] = 59;
              data[offset + 3] = 255;
            }
          }
          return { data };
        },
        putImageData() {},
      };
    }

    const outputCalls = [];
    const outputContext = {
      calls: outputCalls,
      clearRect() {},
      beginPath: () => outputCalls.push(["beginPath"]),
      arc: (...args) => outputCalls.push(["arc", ...args]),
      fill: () => outputCalls.push(["fill"]),
      moveTo: (...args) => outputCalls.push(["moveTo", ...args]),
      lineTo: (...args) => outputCalls.push(["lineTo", ...args]),
      stroke: () => outputCalls.push(["stroke"]),
      drawImage: (...args) => outputCalls.push(["drawImage", ...args]),
    };
    outputContexts.push(outputContext);
    return outputContext;
  };
  dom.window.HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
    callback(new Blob(["png"], { type: "image/png" }));
  };

  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root, { getSignatureLocation: async () => testSignatureLocation });
  const captured = [];
  view.on('signature-captured', value => captured.push(value));
  view.render(signedInState({
    activeFlow: { id: "document_signing", title: "✍️ ASSINAR DOCUMENTOS" },
    messages: [{ id: "signature-quality", role: "assistant", type: "text", text: "Envie a assinatura." }],
  }));
  view.openSignaturePad();
  const canvas = root.querySelector('[data-role="signature-pad"]');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 120 });
  const pointer = (type, clientX, clientY, buttons = 1) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX, clientY, pointerId: 1, pointerType: "touch", button: 0, buttons, isPrimary: true,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  canvas.dispatchEvent(pointer("pointerdown", 60, 30));
  dom.window.document.dispatchEvent(pointer("pointermove", 240, 90));
  dom.window.document.dispatchEvent(pointer("pointerup", 240, 90, 0));
  assert.equal(canvas.dataset.ink, "true", "o gesto de teste deve registrar tinta antes da exportação");
  root.querySelector('[data-action="confirm-signature-pad"]').click();
  await new Promise(resolve => setImmediate(resolve));

  assert.ok(outputContexts.length, "a confirmação deve consultar um canvas de exportação");
  const outputContext = outputContexts.find(context => context.calls.some(call => ["stroke", "fill", "drawImage"].includes(call[0])));
  assert.ok(outputContext, "a exportação deve criar um canvas próprio");
  assert.equal(outputContext.strokeStyle, "#000000");
  assert.ok(outputContext.lineWidth >= 25, "o traço deve ser redesenhado na escala final, não ampliado como bitmap");
  assert.ok(outputContext.calls.some(call => ["stroke", "fill"].includes(call[0])));
  assert.equal(outputContext.calls.some(call => call[0] === "drawImage"), false, "o bitmap da tela não deve ser interpolado");
  assert.equal(captured[0].file.signatureTrace.mode, 'live');
  assert.equal(captured[0].file.signatureTrace.strokes[0].input, 'touch');
  assert.equal(captured[0].file.signatureTrace.strokes[0].points[0].x, 0.2);
  assert.equal(captured[0].file.signatureTrace.strokes[0].points.at(-1).x, 0.8);
  view.destroy();
  dom.window.close();
});

test("PDF existente de documentos pendentes abre a assinatura pela mãozinha da bandeja", () => {
  const dom = new JSDOM('<main id="app"></main>');
  dom.window.HTMLCanvasElement.prototype.getContext = () => null;
  const root = dom.window.document.querySelector('#app');
  const view = createChatView(root);
  view.render(signedInState({
    activeFlow: { id: "pending_document_attachment", title: "DOCUMENTOS PENDENTES" },
    attachments: [{ id: "rhid", fileName: "PONTO-RHID-17-2026-09.pdf", mimeType: "application/pdf", existing: true, readOnly: true }],
  }));
  const sign = root.querySelector('[data-action="open-signature-pad"][data-file-id="rhid"]');
  assert.ok(sign, "o PDF já anexado deve permitir assinatura");
  assert.equal(root.querySelector('[data-action="remove-attachment"]'), null);
  assert.equal(root.querySelector('[data-action="compress-attachment"]'), null);
  sign.click();
  assert.ok(root.querySelector('[data-role="signature-pad"]'), "a mãozinha abre o desenho existente");
  view.destroy();
  dom.window.close();
});

test("assinatura de PDF existente respeita o fluxo, o tipo de arquivo e o processamento", () => {
  for (const [flowId, fileName, busy] of [
    ["task", "contrato.pdf", false],
    ["pending_document_attachment", "foto.jpg", false],
    ["pending_document_attachment", "contrato.pdf", true],
  ]) {
    const dom = new JSDOM(renderChatMarkup(signedInState({
      busy,
      activeText: busy ? { id: "sending" } : null,
      activeFlow: { id: flowId, title: "FLUXO" },
      attachments: [{ id: "old", fileName, existing: true, readOnly: true }],
    })));
    const sign = dom.window.document.querySelector('[data-action="open-signature-pad"][data-file-id="old"]');
    if (busy) assert.equal(sign?.disabled, true);
    else assert.equal(sign, null);
    dom.window.close();
  }
});

test("anexos novos e existentes ficam visualmente identificados na bandeja", () => {
  const markup = renderChatMarkup(signedInState({ attachments: [
    { id: "old", fileName: "nota-existente.pdf", size: 1200, mediaUrl: "/api/portal-media/old", existing: true, readOnly: true },
    { id: "new", fileName: "comprovante-novo.pdf", size: 2400, mediaUrl: "/api/portal-media/new" },
  ] }));
  assert.match(markup, /data-attachment-origin="existing"/);
  assert.match(markup, /data-attachment-origin="new"/);
  assert.match(markup, /chat-attachment-badge--existing">JÁ EXISTIA/);
  assert.match(markup, /chat-attachment-badge--new">NOVO/);
  assert.doesNotMatch(markup, /data-file-id="old"[^>]*aria-label="Comprimir/);
  assert.doesNotMatch(markup, /data-file-id="old"[^>]*aria-label="Excluir/);
  assert.match(markup, /data-action="compress-attachment" data-file-id="new"/);
  assert.match(markup, /data-action="remove-attachment" data-file-id="new"/);
});

test("cada anexo da bandeja encaminha somente o arquivo tocado", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const shared = [];
  const opened = [];
  view.on("share-attachment", command => shared.push(command.fileId));
  view.on("open-file", command => opened.push(command.fileId));
  view.render(signedInState({ attachments: [
    { id: "old", fileName: "foto antiga.jpg", size: 20, existing: true, readOnly: true },
    { id: "new", fileName: "foto nova.jpg", size: 30 },
  ] }));

  const shareButtons = [...root.querySelectorAll('[data-action="share-attachment"]')];
  assert.equal(shareButtons.length, 2);
  assert.equal(shareButtons[0].getAttribute("aria-label"), "Encaminhar foto antiga.jpg");
  assert.equal(shareButtons[1].getAttribute("aria-label"), "Encaminhar foto nova.jpg");
  shareButtons[1].click();
  assert.deepEqual(shared, ["new"]);
  assert.deepEqual(opened, []);
  view.destroy();
  dom.window.close();
});

test("bandeja de anexos não oferece transferência em fluxo nem no menu", () => {
  const markup = renderChatMarkup(signedInState({
    activeFlow: { title: "EFETUAR LANÇAMENTO" },
    attachments: [{ id: "vm-1", fileName: "foto.jpg", size: 20 }],
  }));
  assert.doesNotMatch(markup, /data-action="transfer-attachments"/);
  assert.doesNotMatch(markup, />TRANSFERIR</);
  const menuMarkup = renderChatMarkup(signedInState({
    attachments: [{ id: "vm-1", fileName: "foto.jpg", size: 20 }],
  }));
  assert.doesNotMatch(menuMarkup, /data-action="transfer-attachments"/);
});

test("bandeja de anexos oferece eliminar todos para anexos novos e preserva os existentes", () => {
  const creationMarkup = renderChatMarkup(signedInState({
    activeFlow: { title: "NOVO LANÇAMENTO", allowBulkAttachmentDelete: true },
    attachments: [{ id: "vm-1", fileName: "foto.jpg", size: 20 }],
  }));
  assert.match(creationMarkup, /data-action="delete-all-attachments"/);
  assert.match(creationMarkup, />ELIMINAR</);
  assert.match(creationMarkup, /class="chat-attachments-danger-cluster"><button class="chat-attachments-delete-all"/);
  assert.doesNotMatch(creationMarkup, /data-action="transfer-attachments"/);

  const editMarkup = renderChatMarkup(signedInState({
    activeFlow: { title: "EDITAR DIÁRIO", allowBulkAttachmentDelete: true },
    attachments: [{ id: "vm-1", fileName: "foto.jpg", size: 20, existing: true, readOnly: true }],
  }));
  assert.doesNotMatch(editMarkup, /data-action="delete-all-attachments"/);
  assert.doesNotMatch(editMarkup, />ELIMINAR</);
  assert.doesNotMatch(editMarkup, /chat-attachments-danger-cluster/);

  const editWithNewMarkup = renderChatMarkup(signedInState({
    activeFlow: { title: "EDITAR DIÁRIO", allowBulkAttachmentDelete: true },
    attachments: [
      { id: "old", fileName: "foto-existente.jpg", size: 20, existing: true, readOnly: true },
      { id: "new", fileName: "foto-nova.jpg", size: 20 },
    ],
  }));
  assert.match(editWithNewMarkup, /data-action="delete-all-attachments"/);
});

test("toque no título da bandeja não usa um botão atingido por coordenada defasada", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const commands = [];
  view.on("remove-attachment", command => commands.push(command));
  view.render(signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  }));

  root.querySelector(".chat-attachments").open = true;
  const summary = root.querySelector(".chat-attachments > summary");
  const deleteButton = root.querySelector('[data-action="remove-attachment"]');
  assert.ok(summary);
  assert.ok(deleteButton);
  // Reproduz a coordenada stale do WebView: o alvo real é o summary, mas
  // elementFromPoint informa um botão que está dentro da bandeja.
  root.ownerDocument.elementFromPoint = () => deleteButton;
  const pointer = (type, buttons) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      clientX: 20,
      clientY: 20,
      pointerId: 7,
      pointerType: "touch",
      buttons,
      isPrimary: true,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  summary.dispatchEvent(pointer("pointerdown", 1));
  const pointerUp = pointer("pointerup", 0);
  summary.dispatchEvent(pointerUp);

  assert.equal(pointerUp.defaultPrevented, false);
  assert.deepEqual(commands, []);
  summary.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
  assert.equal(root.querySelector(".chat-attachments").open, false);
  assert.deepEqual(commands, []);
  view.destroy();
  dom.window.close();
});

test("título da bandeja fecha e reabre anexos mesmo sem alternância nativa do WebView", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  });
  const commands = [];
  view.on("remove-attachment", command => commands.push(command));
  view.render(state);
  const details = root.querySelector(".chat-attachments");
  details.open = true;
  // Um WebView pode suprimir o comportamento padrão do <summary> depois do
  // toque. A ação do título precisa funcionar independentemente dele.
  root.addEventListener("click", event => {
    if (event.target.closest(".chat-attachments > summary")) event.preventDefault();
  }, { capture: true });

  details.querySelector("summary > span").click();
  assert.equal(details.open, false);
  view.render(state);
  assert.equal(root.querySelector(".chat-attachments").open, false);
  root.querySelector(".chat-attachments > summary > span").click();
  assert.equal(root.querySelector(".chat-attachments").open, true);
  assert.deepEqual(commands, []);
  view.destroy();
  dom.window.close();
});

test("fechar a bandeja persiste se a conversa renderizar entre o toque e o clique", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  });
  view.render(state);
  const oldDetails = root.querySelector(".chat-attachments");
  const oldSummary = oldDetails.querySelector("summary");
  oldDetails.open = true;

  const pointer = (type, target) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 17,
      pointerType: "touch",
      isPrimary: true,
      clientX: 20,
      clientY: 20,
    })) Object.defineProperty(event, key, { value, configurable: true });
    target.dispatchEvent(event);
  };

  pointer("pointerdown", oldSummary);
  view.render({ ...state, messages: [{ id: "refresh", role: "assistant", type: "text", text: "Atualizado" }] });
  const currentDetails = root.querySelector(".chat-attachments");
  assert.equal(currentDetails.open, false, "a intenção de fechar deve sobreviver à recriação do DOM");

  pointer("pointerup", root);
  oldSummary.click();
  assert.equal(root.querySelector(".chat-attachments").open, false);

  const closedSummary = root.querySelector(".chat-attachments > summary");
  pointer("pointerdown", closedSummary);
  view.render({ ...state, messages: [{ id: "refresh-2", role: "assistant", type: "text", text: "Atualizado novamente" }] });
  const reopenedDetails = root.querySelector(".chat-attachments");
  assert.equal(reopenedDetails.open, true, "a intenção de abrir também deve sobreviver à recriação do DOM");
  pointer("pointerup", root);
  closedSummary.click();
  assert.equal(root.querySelector(".chat-attachments").open, true);

  const summaryBeforeDelayedRender = root.querySelector(".chat-attachments > summary");
  pointer("pointerdown", summaryBeforeDelayedRender);
  pointer("pointerup", root);
  view.render({ ...state, messages: [{ id: "refresh-3", role: "assistant", type: "text", text: "Atualização após soltar" }] });
  assert.equal(root.querySelector(".chat-attachments").open, false, "um render após o toque não pode restaurar o estado anterior");
  summaryBeforeDelayedRender.click();
  assert.equal(root.querySelector(".chat-attachments").open, false);

  view.destroy();
  dom.window.close();
});

test("arrastar o título da bandeja para rolar não altera o estado aberto", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  });
  view.render(state);
  const details = root.querySelector(".chat-attachments");
  details.open = true;
  const summary = details.querySelector("summary");
  const pointer = (type, target, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 23,
      pointerType: "touch",
      isPrimary: true,
      clientX: 20,
      clientY,
      screenX: 120,
      screenY: clientY + 500,
    })) Object.defineProperty(event, key, { value, configurable: true });
    target.dispatchEvent(event);
  };

  pointer("pointerdown", summary, 20);
  pointer("pointermove", root, 50);
  view.render({ ...state, messages: [{ id: "refresh", role: "assistant", type: "text", text: "Atualizado" }] });
  assert.equal(root.querySelector(".chat-attachments").open, true);
  pointer("pointerup", root, 50);
  root.querySelector(".chat-attachments > summary").click();
  assert.equal(root.querySelector(".chat-attachments").open, true);

  view.destroy();
  dom.window.close();
});

test("toque no título ainda fecha a bandeja quando o WebView cancela o ponteiro antes do touchend", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  }));
  const details = root.querySelector(".chat-attachments");
  details.open = true;
  const summary = details.querySelector("summary");
  const pointer = (type, target) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 77, pointerType: "touch", isPrimary: true, clientX: 20, clientY: 20,
    })) Object.defineProperty(event, key, { value });
    target.dispatchEvent(event);
  };
  const finger = { identifier: 9, clientX: 20, clientY: 20 };
  const touch = (type, target, touches, changedTouches) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: changedTouches } });
    target.dispatchEvent(event);
  };

  pointer("pointerdown", summary);
  touch("touchstart", summary, [finger], [finger]);
  pointer("pointercancel", root);
  touch("touchend", root, [], [finger]);
  summary.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));

  assert.equal(details.open, false);
  view.destroy();
  dom.window.close();
});

test("offset de coordenadas no touchend não transforma toque no título em rolagem", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  }));
  const details = root.querySelector(".chat-attachments");
  details.open = true;
  const summary = details.querySelector("summary");
  const pointer = (type, target, clientY = 20) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 78, pointerType: "touch", isPrimary: true, clientX: 20, clientY,
    })) Object.defineProperty(event, key, { value });
    target.dispatchEvent(event);
  };
  const start = { identifier: 10, clientX: 20, clientY: 20 };
  const shiftedRelease = { identifier: 10, clientX: 20, clientY: 46 };
  const touch = (type, target, touches, changedTouches) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: changedTouches } });
    target.dispatchEvent(event);
  };

  pointer("pointerdown", summary);
  touch("touchstart", summary, [start], [start]);
  pointer("pointercancel", root);
  // iOS may report a shifted release point after its pointer stream is
  // cancelled, without delivering a touchmove for a physical scroll.
  touch("touchend", root, [], [shiftedRelease]);
  summary.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));

  assert.equal(details.open, false);
  view.destroy();
  dom.window.close();
});

test("mudança do viewport sob o dedo não cancela o fechamento da bandeja", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  }));
  const details = root.querySelector(".chat-attachments");
  details.open = true;
  const summary = details.querySelector("summary");
  const pointer = (type, clientY) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 81,
      pointerType: "touch",
      isPrimary: true,
      clientX: 20,
      clientY,
      screenX: 140,
      screenY: 620,
    })) Object.defineProperty(event, key, { value, configurable: true });
    return event;
  };

  summary.dispatchEvent(pointer("pointerdown", 20));
  // WKWebView can move the visual viewport under a stationary finger. The
  // client coordinate changes, but the physical screen coordinate does not.
  root.dispatchEvent(pointer("pointermove", 48));
  root.dispatchEvent(pointer("pointerup", 48));

  assert.equal(details.open, false, "um toque parado no título deve fechar a bandeja após um ajuste do viewport");
  view.destroy();
  dom.window.close();
});

test("toque do iPhone completa coordenadas físicas ausentes no pointerdown", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  }));
  const details = root.querySelector(".chat-attachments");
  details.open = true;
  const summary = details.querySelector("summary");
  const pointerDown = new dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
  Object.defineProperties(pointerDown, {
    pointerId: { value: 82 }, pointerType: { value: "touch" }, isPrimary: { value: true },
    clientX: { value: 20 }, clientY: { value: 20 },
  });
  const finger = (clientY, screenY) => ({ identifier: 12, clientX: 20, clientY, screenX: 140, screenY });
  const touch = (type, target, current, changed = current) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      touches: { value: type === "touchend" ? [] : [current] },
      changedTouches: { value: [changed] },
    });
    target.dispatchEvent(event);
  };

  summary.dispatchEvent(pointerDown);
  touch("touchstart", summary, finger(20, 620));
  touch("touchmove", root, finger(48, 620));
  touch("touchend", root, finger(48, 620));

  assert.equal(details.open, false, "o touchstart deve fornecer a coordenada de tela se pointerdown não a trouxe");
  view.destroy();
  dom.window.close();
});

test("clique sintético redirecionado após fechar a bandeja não aciona um botão", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const removed = [];
  const state = signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  });
  view.on("remove-attachment", command => removed.push(command.fileId));
  view.render(state);
  root.querySelector(".chat-attachments").open = true;
  const oldSummary = root.querySelector(".chat-attachments > summary");
  const pointer = (type, target) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 29,
      pointerType: "touch",
      isPrimary: true,
      clientX: 20,
      clientY: 20,
    })) Object.defineProperty(event, key, { value, configurable: true });
    target.dispatchEvent(event);
  };

  pointer("pointerdown", oldSummary);
  pointer("pointerup", root);
  view.render({ ...state, messages: [{ id: "refresh", role: "assistant", type: "text", text: "Atualizado" }] });
  const retargetedButton = root.querySelector('[data-action="remove-attachment"]');
  retargetedButton.click();

  assert.deepEqual(removed, [], "o clique atrasado não pode executar o botão encontrado na DOM nova");
  assert.equal(root.querySelector(".chat-attachments").open, false);

  root.querySelector(".chat-attachments").open = true;
  const nextSummary = root.querySelector(".chat-attachments > summary");
  pointer("pointerdown", nextSummary);
  pointer("pointerup", root);
  view.render({ ...state, messages: [{ id: "refresh-2", role: "assistant", type: "text", text: "Atualizado novamente" }] });
  root.querySelector('[data-action="remove-attachment"]').dispatchEvent(new dom.window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    detail: 1,
    clientX: 20,
    clientY: 20,
  }));
  assert.deepEqual(removed, [], "o clique físico redirecionado também deve ser consumido");

  view.destroy();
  dom.window.close();
});

test("touchend do segundo dedo não encerra o gesto de rolagem da bandeja", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  });
  view.render(state);
  root.querySelector(".chat-attachments").open = true;
  const summary = root.querySelector(".chat-attachments > summary");
  const firstFinger = { identifier: 41, clientX: 20, clientY: 20 };
  const secondFinger = { identifier: 42, clientX: 30, clientY: 20 };
  const touch = (type, target, touches, changedTouches) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      touches: { value: touches },
      changedTouches: { value: changedTouches },
    });
    target.dispatchEvent(event);
  };

  touch("touchstart", summary, [firstFinger], [firstFinger]);
  touch("touchstart", summary, [firstFinger, secondFinger], [secondFinger]);
  touch("touchend", root, [firstFinger], [secondFinger]);
  assert.equal(root.querySelector(".chat-attachments").open, true, "soltar o dedo secundário não deve fechar a bandeja");

  const movedFirstFinger = { ...firstFinger, clientY: 50 };
  touch("touchmove", root, [movedFirstFinger], [movedFirstFinger]);
  view.render({ ...state, messages: [{ id: "refresh", role: "assistant", type: "text", text: "Atualizado" }] });
  touch("touchend", root, [], [movedFirstFinger]);
  assert.equal(root.querySelector(".chat-attachments").open, true, "a rolagem do primeiro dedo deve preservar a bandeja aberta");

  view.destroy();
  dom.window.close();
});

test("remover a bandeja durante o toque ainda consome o clique redirecionado", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const state = signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  });
  const captured = [];
  view.on("capture-photo", command => captured.push(command));
  view.render(state);
  const summary = root.querySelector(".chat-attachments > summary");
  const pointer = (type, target) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 47,
      pointerType: "touch",
      isPrimary: true,
      clientX: 20,
      clientY: 20,
    })) Object.defineProperty(event, key, { value, configurable: true });
    target.dispatchEvent(event);
  };

  pointer("pointerdown", summary);
  view.render({ ...state, attachments: [], messages: [{ id: "refresh", role: "assistant", type: "text", text: "Atualizado" }] });
  assert.equal(root.querySelector(".chat-attachments"), null);
  pointer("pointerup", root);
  root.querySelector('[data-action="capture-photo"]').click();

  assert.deepEqual(captured, [], "o clique atrasado não pode cair no botão de câmera da nova tela");
  view.destroy();
  dom.window.close();
});

test("clique direito ou do meio não alterna a bandeja de anexos", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  view.render(signedInState({
    attachments: [{ id: "file-1", fileName: "comprovante.pdf", mimeType: "application/pdf", size: 20 }],
  }));
  const details = root.querySelector(".chat-attachments");
  details.open = true;
  const summary = details.querySelector("summary");
  const pointer = (type, target, button) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 59,
      pointerType: "mouse",
      isPrimary: true,
      button,
      clientX: 20,
      clientY: 20,
    })) Object.defineProperty(event, key, { value, configurable: true });
    target.dispatchEvent(event);
  };

  pointer("pointerdown", summary, 2);
  pointer("pointerup", root, 2);
  assert.equal(root.querySelector(".chat-attachments").open, true, "o botão secundário não deve iniciar alternância");
  for (const button of [1, 2]) {
    summary.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, button, detail: 1 }));
    assert.equal(root.querySelector(".chat-attachments").open, true, `o clique do botão ${button} não deve alternar a bandeja`);
  }

  view.destroy();
  dom.window.close();
});

test("arquivo pendente também pode ser visualizado sem reenviar", () => {
  const markup = renderChatMarkup(signedInState({ pendingFiles: [
    { id: "pending-1", file: { name: "planta.pdf", size: 40 }, status: "pending" },
  ] }));
  assert.match(markup, /data-action="open-file" data-file-id="pending-1"/);
});

test("arquivo recém-selecionado também oferece encaminhamento individual", () => {
  const dom = new JSDOM('<div id="app"></div>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const shared = [];
  view.on("share-attachment", command => shared.push(command.fileId));
  view.render(signedInState({ pendingFiles: [
    { id: "pending-1", file: { name: "projeto.jpg", size: 42 }, status: "pending" },
  ] }));

  const button = root.querySelector('.pending-file [data-action="share-attachment"]');
  assert.equal(button?.getAttribute("aria-label"), "Encaminhar projeto.jpg");
  button.click();
  assert.deepEqual(shared, ["pending-1"]);
  view.destroy();
  dom.window.close();
});

test("relatório RHID mostra navegação diária centrada sem o cabeçalho Energético nem o título redundante", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-nav-25", role: "assistant", type: "poll",
    question: "📊 RELATÓRIO DE PRESENÇAS RHID — 25/09/2026", options: [],
    detail_table: {
      kind: "rhid_attendance", reportDate: "2026-09-25", title: "📋 PRESENÇAS • 25/09/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"],
      rows: [["ANA", "07:00", "12:00", "05:00"]],
    },
  }] }));
  const dom = new JSDOM(markup);
  const report = dom.window.document.querySelector(".chat-message--rhid-report");
  const navigation = report.querySelector(".chat-rhid-date-navigation");
  const buttons = navigation?.querySelectorAll("button") || [];

  assert.equal(report.querySelector(".chat-bubble > strong"), null, "remove a marca no início do cartão RHID");
  assert.equal(report.querySelector(".chat-choice-card > p"), null, "não repete o título com emoji de gráfico");
  assert.equal(navigation.querySelector("time")?.textContent, "25/09/2026");
  assert.equal(buttons.length, 3);
  assert.equal(commandFromTarget(buttons[0]).type, "rhid-attendance-report-navigate");
  assert.deepEqual(
    { messageId: commandFromTarget(buttons[0]).messageId, value: commandFromTarget(buttons[0]).value },
    { messageId: "rhid-nav-25", value: "-1" },
  );
  assert.deepEqual(
    { messageId: commandFromTarget(buttons[2]).messageId, value: commandFromTarget(buttons[2]).value },
    { messageId: "rhid-nav-25", value: "1" },
  );
  assert.match(report.textContent, /PRESENÇAS/);
  assert.doesNotMatch(report.textContent, /RELATÓRIO DE PRESENÇAS RHID/);
  dom.window.close();
});

test("ícone de calendário abre o relatório exibido na data atual e consulta a data selecionada no mesmo cartão", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const requests = [];
  view.on("rhid-attendance-report-generate", event => requests.push(event));
  view.render(signedInState({
    activeFlow: { title: "👥 RECURSOS HUMANOS" },
    messages: [{
      id: "rhid-calendar-25", role: "assistant", type: "poll", question: "RELATÓRIO RHID", options: [],
      detail_table: {
        kind: "rhid_attendance", reportDate: "2026-09-25", title: "PRESENÇAS • 25/09/2026",
        headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"],
        rows: [["ANA", "07:00", "12:00", "05:00"]],
      },
    }],
  }));

  const calendar = root.querySelector('.chat-flow-status [data-action="open-rhid-attendance-report"]');
  assert.ok(calendar, "o botão Ver resumo deve virar um ícone de calendário no relatório RHID");
  assert.match(calendar.textContent, /📅/);
  assert.equal(calendar.getAttribute("aria-label"), "Alterar data do relatório RHID");
  assert.equal(calendar.dataset.messageId, "rhid-calendar-25");
  assert.equal(root.querySelector('.chat-flow-status [data-action="show-summary"]'), null);

  calendar.click();
  assert.equal(root.querySelector('[data-rhid-attendance-report-dialog] input[type="date"]'), null);
  assert.equal(root.querySelector('[data-role="rhid-calendar-day"][aria-pressed="true"]')?.dataset.value, "2026-09-25", "o calendário deve começar na data já exibida");
  root.querySelector('[data-role="rhid-calendar-day"][data-value="2026-09-26"]').click();
  root.querySelector('[data-action="generate-rhid-attendance-report"]').click();

  assert.deepEqual(requests, [{ type: "rhid-attendance-report-generate", value: "2026-09-26", messageId: "rhid-calendar-25" }]);
  view.destroy();
  dom.window.close();
});

test("data entre as setas abre calendário RHID e distingue dias com e sem presença", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  const months = [];
  const reports = [];
  view.on("rhid-attendance-month-load", event => months.push(event));
  view.on("rhid-attendance-report-generate", event => reports.push(event));
  view.render(signedInState({ messages: [{ id: "rhid-calendar-card", role: "assistant", type: "poll", question: "RHID", options: [], detail_table: {
    kind: "rhid_attendance", reportDate: "2026-09-28", headers: ["Nome", "Entrada 1", "Saída 1", "Total"], rows: [],
  } }] }));
  const dateButton = root.querySelector('.chat-rhid-date-navigation [data-action="open-rhid-attendance-report"]');
  assert.equal(dateButton?.textContent.trim(), "28/09/2026");
  dateButton.click();
  assert.equal(months[0]?.value, "2026-09");
  assert.equal(root.querySelectorAll('[data-role="rhid-calendar-day"]').length, 30);
  assert.equal(root.querySelector('[data-rhid-attendance-report-dialog] input[type="date"]'), null);
  view.setRhidAttendanceMonthStatus({ month: "2026-09", presentDates: ["2026-09-28"] });
  assert.ok(root.querySelector('[data-role="rhid-calendar-day"][data-value="2026-09-28"]').classList.contains("chat-rhid-calendar__day--present"));
  assert.ok(root.querySelector('[data-role="rhid-calendar-day"][data-value="2026-09-27"]').classList.contains("chat-rhid-calendar__day--absent"));
  root.querySelector('[data-role="rhid-calendar-day"][data-value="2026-09-27"]').click();
  assert.equal(root.querySelector('[data-role="rhid-calendar-day"][aria-pressed="true"]')?.dataset.value, "2026-09-27");
  root.querySelector('[data-action="generate-rhid-attendance-report"]').click();
  assert.equal(reports[0]?.value, "2026-09-27");
  view.destroy();
  dom.window.close();
});

test("relatório RHID também expõe a mesma ação de ressincronização do menu de Recursos Humanos", () => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("#app");
  const view = createChatView(root);
  let refreshes = 0;
  view.on("rhid-refresh", () => { refreshes += 1; });
  view.render(signedInState({
    activeFlow: { title: "👥 RECURSOS HUMANOS" },
    messages: [{
      id: "rhid-refresh-report", role: "assistant", type: "poll", question: "RELATÓRIO RHID", options: [],
      detail_table: {
        kind: "rhid_attendance", reportDate: "2026-09-25", title: "PRESENÇAS • 25/09/2026",
        headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"],
        rows: [["ANA", "07:00", "12:00", "05:00"]],
      },
    }],
  }));

  const refresh = root.querySelector('.chat-flow-status [data-action="rhid-refresh"]');
  const calendar = root.querySelector('.chat-flow-status [data-action="open-rhid-attendance-report"]');
  assert.ok(refresh, "a tela do relatório deve oferecer ressincronização");
  assert.ok(calendar, "o calendário deve permanecer disponível");
  assert.match(refresh.getAttribute("aria-label"), /atualizar.*rhid.*sharepoint/i);
  refresh.click();
  assert.equal(refreshes, 1);
  view.destroy();
  dom.window.close();
});

test("relatório RHID vazio mantém as setas e informa que não há presenças", () => {
  const markup = renderChatMarkup(signedInState({ messages: [{
    id: "rhid-empty", role: "assistant", type: "poll", question: "RELATÓRIO RHID", options: [],
    detail_table: {
      kind: "rhid_attendance", reportDate: "2026-09-26", title: "PRESENÇAS • 26/09/2026",
      headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"], rows: [],
    },
  }] }));
  const dom = new JSDOM(markup);
  const report = dom.window.document.querySelector(".chat-message--rhid-report");
  assert.equal(report.querySelectorAll(".chat-rhid-date-navigation button").length, 3);
  assert.match(report.textContent, /Nenhuma presença foi encontrada/);
  dom.window.close();
});

test("relatório RHID mostra estado de carregamento e erro sem remover a data", () => {
  const report = extra => ({
    id: "rhid-nav-status", role: "assistant", type: "poll", question: "RELATÓRIO RHID", options: [],
    detail_table: {
      kind: "rhid_attendance", reportDate: "2026-09-25", title: "📋 PRESENÇAS",
      headers: ["Nome", "Entrada 1", "Saída 1", "Total de horas/dia"], rows: [], ...extra,
    },
  });
  const loadingDom = new JSDOM(renderChatMarkup(signedInState({ messages: [report({ navigationBusy: true })] })));
  const loading = loadingDom.window.document.querySelector(".chat-message--rhid-report");
  assert.equal(loading.querySelectorAll(".chat-rhid-date-navigation button:disabled").length, 3);
  assert.match(loading.textContent, /Atualizando dados do RHID/);
  assert.equal(loading.querySelector(".chat-rhid-date-navigation time")?.textContent, "25/09/2026");
  loadingDom.window.close();

  const errorDom = new JSDOM(renderChatMarkup(signedInState({ messages: [report({
    navigationBusy: false, navigationError: "Não foi possível atualizar o relatório. Tente novamente.",
  })] })));
  const error = errorDom.window.document.querySelector('.chat-message--rhid-report [role="alert"]');
  assert.match(error?.textContent || "", /Não foi possível atualizar o relatório/);
  assert.equal(errorDom.window.document.querySelectorAll(".chat-rhid-date-navigation button:disabled").length, 0);
  errorDom.window.close();
});

test('filial e imóvel da provisão ficam visíveis juntos e a seta abre somente anexos', () => {
  for (const status of ['available', 'empty', 'loading', 'error']) {
    const state = signedInState({ pendingProvisions: { due: true, rows: [{ id: '306', branch: 'Obra A', property: 'Imóvel A' }] },
      pendingProvisionAttachments: { 306: { status, items: status === 'available' ? [{ fileName: 'nota.pdf' }] : [] } } });
    const collapsed = new JSDOM(renderChatMarkup(state));
    const branch = collapsed.window.document.querySelector('[data-field="branch"]');
    assert.equal(branch.closest('[hidden]'), null, `filial visível com anexos ${status}`);
    assert.equal(branch.querySelector('strong').textContent, 'Obra A (Imóvel A)');
    assert.equal(collapsed.window.document.querySelector('[data-field="property"]'), null);
    const arrow = collapsed.window.document.querySelector('[data-action="toggle-pending-provision-attachments"]');
    assert.ok(arrow, `seta presente com anexos ${status}`);
    assert.equal(arrow.disabled, !['available', 'empty'].includes(status));
    assert.equal(arrow.getAttribute('aria-expanded'), 'false');
    if (['available', 'empty'].includes(status)) assert.equal(commandFromTarget(arrow).paymentId, '306');
    else assert.equal(commandFromTarget(arrow), null);
    assert.equal(arrow.getAttribute('aria-controls'), ['available', 'empty'].includes(status) ? 'pending-provision-attachments-306' : null);
    collapsed.window.close();
    const expanded = new JSDOM(renderChatMarkup({ ...state, pendingProvisionExpandedPaymentId: '306' }));
    assert.equal(expanded.window.document.querySelector('[data-field="branch"]').hidden, false);
    assert.equal(expanded.window.document.querySelector('[data-action="toggle-pending-provision-attachments"]').getAttribute('aria-expanded'), String(['available', 'empty'].includes(status)));
    assert.equal(expanded.window.document.querySelector('[data-field="property"]'), null);
    expanded.window.close();
  }
});


test('filial continua visível em provisões legadas sem ID e sem imóvel', () => {
  const dom = new JSDOM(renderChatMarkup(signedInState({pendingProvisions: {due: true, rows: [{supplier: 'Fornecedor', branch: 'Obra A'}]}})));
  assert.equal(dom.window.document.querySelector('[data-field="branch"]').closest('[hidden]'), null);
  assert.equal(dom.window.document.querySelector('[data-field="branch"] strong').textContent, 'Obra A');
  assert.equal(dom.window.document.querySelector('[data-field="property"]'), null);
  dom.window.close();
});


test("Novo Pedido insere Efetuar Folha abaixo de Lançamento Múltiplo e não altera Pedido Existente",()=>{
 const message={role:'assistant',type:'poll',question:'COMO DESEJA EFETUAR O LANÇAMENTO?',options:[{id:'choice:tipo_lancamento:1',label:'LANÇAMENTO ÚNICO'},{id:'choice:tipo_lancamento:2',label:'LANÇAMENTO MÚLTIPLO'}]};
 const activeFlow={id:'launch',rows:[{label:'TIPO DE PEDIDO',value:'NOVO PEDIDO'}]};
 const markup=renderChatMarkup(signedInState({messages:[message],activeFlow}));
 assert.match(markup,/action_supplier_payroll_launch/);assert.ok(markup.indexOf('LANÇAMENTO MÚLTIPLO')<markup.indexOf('EFETUAR FOLHA DE PAGAMENTO'));
 assert.doesNotMatch(renderChatMarkup(signedInState({messages:[message],activeFlow:{...activeFlow,rows:[{label:'TIPO DE PEDIDO',value:'PEDIDO EXISTENTE'}]}})),/action_supplier_payroll_launch/);
});

test('o menu de lançamentos coloca vale transporte abaixo de vale alimentação', () => {
 const message={role:'assistant',type:'poll',question:'COMO DESEJA EFETUAR O LANÇAMENTO?',options:[{id:'choice:tipo_lancamento:1',label:'LANÇAMENTO ÚNICO'},{id:'choice:tipo_lancamento:2',label:'LANÇAMENTO MÚLTIPLO'}]};
 const activeFlow={id:'launch',rows:[{label:'TIPO DE PEDIDO',value:'NOVO PEDIDO'}]};
 const markup=renderChatMarkup(signedInState({messages:[message],activeFlow}));
 assert.ok(markup.indexOf('EFETUAR FOLHA DE PAGAMENTO')<markup.indexOf('EFETUAR LANÇAMENTO VALE ALIMENTAÇÃO'));
 assert.match(markup,/action_meal_voucher_launch/);
 const dom = new JSDOM(markup);
 try {
   const meal = dom.window.document.querySelector('[data-reply-id="action_meal_voucher_launch"]');
   assert.equal(meal.nextElementSibling.dataset.replyId, 'action_transport_voucher_launch');
   const provision = meal.nextElementSibling.nextElementSibling;
   assert.equal(provision.dataset.replyId, 'action_payroll_provision_create');
   assert.equal(provision.textContent.trim(), 'CRIAR PROVISÃO FOLHA');
 } finally { dom.window.close(); }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppController } from '../src/app-controller.js';
import { createConversationStore } from '../src/chat/conversation-store.js';
import { renderChatMarkup } from '../src/ui/chat-view.js';
import { createRecoveryStorage } from '../src/web/recovery-storage.js';

const flow = { id: 'diary', title: 'DIÁRIO DE OBRAS', contextId: 'step-a', rows: [{ label: 'OBRA', value: 'Obra teste' }] };
const response = (activeFlow = flow) => ({ status: 'processed', activeFlow, messages: [{ type: 'text', text: 'Quais atividades foram realizadas?' }], attachments: [] });
function harness({ recovery, accountId = 'a1', sendText = async () => response(), getAttachments, native: nativeOverrides = {} } = {}) {
  const commands = new Map(), renders = [], calls = [];
  const store = createConversationStore({ historyMode: 'current-step' });
  const view = { render: s => renders.push(s), on: (key, fn) => { commands.set(key, fn); return () => commands.delete(key); }, destroy() {} };
  const controller = createAppController({ store, view, recovery,
    auth: { initialize: async () => accountId ? { homeAccountId: accountId, name: 'Teste' } : null, signOut: async () => {} },
    native: { importSharedItems: async () => [], closePreview() {}, ...nativeOverrides },
    client: {
      sendText: async p => { calls.push(p); return sendText(p); },
      fetchMedia: async () => new Blob(['preview'], { type: 'application/pdf' }),
      ...(getAttachments ? { getAttachments } : {}),
    },
  });
  return { store, controller, renders, calls, emit: (name, args) => commands.get(name)?.(args) };
}
function memoryRecovery() {
  const saved = new Map();
  return createRecoveryStorage({ storage: { getItem: id => saved.get(id) || null,
    setItem: (id, serialized) => saved.set(id, serialized), removeItem: id => saved.delete(id) } });
}

test('reopening resumes the VM question without showing a previous-conversation preview', async () => {
  const recovery = memoryRecovery();
  recovery.schedule('a1', {
    activeFlow: flow,
    question: 'Quais atividades foram realizadas?',
    draft: '✅ FINALIZAR ANEXOS',
    pendingNames: ['IMG_4971.jpeg', 'IMG_4972.jpeg'],
    uncertain: true,
  });
  recovery.flush();
  let resolve;
  const h = harness({ recovery, sendText: () => new Promise(done => { resolve = done; }) });
  const starting = h.controller.start();
  await new Promise(setImmediate);
  const waiting = renderChatMarkup(h.renders.at(-1));
  assert.doesNotMatch(waiting, /chat-recovery|Prévia da conversa anterior|IMG_4971\.jpeg/);
  resolve({ ...response(), messages: [{ type: 'poll',
    question: 'COMO DESEJA PROSSEGUIR COM AS EVIDÊNCIAS?',
    options: [{ id: 'diary_finish', label: '✅ FINALIZAR ANEXOS' }],
  }] });
  await starting;
  const resumed = renderChatMarkup(h.renders.at(-1));
  assert.match(resumed, /COMO DESEJA PROSSEGUIR COM AS EVIDÊNCIAS/);
  assert.doesNotMatch(resumed, /chat-recovery|Texto anterior|IMG_4971\.jpeg/);
  assert.deepEqual(h.calls, [{ text: '', replyId: 'input_continue' }]);
  h.controller.stop();
});

// Break caught: restarting the controller loses a same-question draft or shows an obsolete local card.
test('reopen waits for the VM without a preview and restores draft only after same context', async () => {
  const recovery = memoryRecovery();
  const first = harness({ recovery });
  await first.controller.start();
  first.emit('draft-changed', { value: 'Concretagem parcial' });
  first.controller.stop();
  let resolve;
  const second = harness({ recovery, sendText: () => new Promise(done => { resolve = done; }) });
  const starting = second.controller.start();
  await new Promise(setImmediate);
  const waiting = second.renders.at(-1);
  assert.equal(waiting.recoveryPreview?.draft, 'Concretagem parcial');
  assert.equal(waiting.recoveryPreview?.activeFlow.title, 'DIÁRIO DE OBRAS');
  assert.equal(second.store.getState().draft, '');
  assert.doesNotMatch(renderChatMarkup(waiting), /Obra teste|chat-recovery/);
  resolve(response());
  await starting;
  assert.equal(second.store.getState().draft, 'Concretagem parcial');
  assert.deepEqual(second.calls, [{ text: '', replyId: 'input_continue' }]);
  assert.equal(second.store.getState().messages.length, 1);
  assert.match(renderChatMarkup(second.renders.at(-1)), /Quais atividades foram realizadas/);
  second.controller.stop();
});

test('changed VM context keeps the old draft as reference, never sends it, and explicit recovery fills composer', async () => {
  const recovery = memoryRecovery(), first = harness({ recovery });
  await first.controller.start(); first.emit('draft-changed', { value: 'Rascunho anterior' }); first.controller.stop();
  const second = harness({ recovery, sendText: async () => response({ ...flow, contextId: 'step-b' }) });
  await second.controller.start();
  assert.equal(second.store.getState().draft, '');
  assert.equal(second.renders.at(-1).recoveryReference?.draft, 'Rascunho anterior');
  second.controller.stop();
  const third = harness({ recovery, sendText: async () => response(null) });
  await third.controller.start();
  assert.equal(third.renders.at(-1).recoveryReference?.draft, 'Rascunho anterior');
  third.emit('recover-draft');
  assert.equal(third.store.getState().draft, 'Rascunho anterior');
  assert.equal(third.calls.length, 1);
  third.controller.stop();
});

test('a new draft typed while resuming is never overwritten by a cached draft', async () => {
  const recovery = memoryRecovery(), first = harness({ recovery });
  await first.controller.start(); first.emit('draft-changed', { value: 'Anterior' }); first.controller.stop();
  let resolve;
  const second = harness({ recovery, sendText: () => new Promise(done => { resolve = done; }) });
  const starting = second.controller.start(); await new Promise(setImmediate);
  second.emit('draft-changed', { value: 'Novo' });
  resolve(response()); await starting;
  assert.equal(second.store.getState().draft, 'Novo');
  assert.equal(second.renders.at(-1).recoveryReference?.draft, 'Anterior');
  second.controller.stop();
});

test('uncertain send after close is reference only even if VM still reports same step', async () => {
  const recovery = memoryRecovery(); let resolve;
  const first = harness({ recovery, sendText: p => p.replyId === 'input_continue' ? response() : new Promise(done => { resolve = done; }) });
  await first.controller.start(); first.emit('draft-changed', { value: 'Enviar uma vez' });
  const sending = first.controller.sendText(); first.controller.stop();
  resolve(response({ ...flow, contextId: 'advanced' })); await sending;
  const second = harness({ recovery }); await second.controller.start();
  assert.equal(second.store.getState().draft, '');
  assert.equal(second.renders.at(-1).recoveryReference?.draft, 'Enviar uma vez');
  assert.equal(second.renders.at(-1).recoveryReference?.uncertain, true);
  assert.equal(second.calls.length, 1);
  second.controller.stop();
});

test('cached preview is scoped to authenticated account and removed on explicit sign out', async () => {
  const recovery = memoryRecovery(), first = harness({ recovery }); await first.controller.start();
  first.emit('draft-changed', { value: 'Privado' }); first.controller.stop();
  for (const accountId of ['another-account', null]) {
    const other = harness({ recovery, accountId }); await other.controller.start();
    assert.equal(other.renders.some(s => s.recoveryPreview?.draft === 'Privado'), false); other.controller.stop();
  }
  const original = harness({ recovery }); await original.controller.start(); await original.emit('sign-out'); original.controller.stop();
  const next = harness({ recovery }); await next.controller.start();
  assert.equal(next.store.getState().draft, ''); next.controller.stop();
});

test('offline reopen retains preview but blocks writes until VM is reconciled', async () => {
  const recovery = memoryRecovery(), first = harness({ recovery }); await first.controller.start();
  first.emit('draft-changed', { value: 'Preservado offline' }); first.controller.stop();
  const second = harness({ recovery, sendText: async () => { throw new Error('Sem conexão'); } });
  await second.controller.start();
  assert.equal(second.renders.at(-1).recoveryPreview?.draft, 'Preservado offline');
  assert.equal(second.renders.at(-1).recoveryBlocked, true);
  assert.equal(await second.controller.sendText('Sim'), false);
  assert.equal(second.calls.length, 1); second.controller.stop();
});

test('inactivity choice keeps field draft as reference until user has resumed the flow', async () => {
  const recovery = memoryRecovery(), first = harness({ recovery }); await first.controller.start();
  first.emit('draft-changed', { value: 'Atividades da obra' }); first.controller.stop();
  const second = harness({ recovery, sendText: async () => response({ ...flow, paused: true }) });
  await second.controller.start();
  assert.equal(second.store.getState().draft, '');
  assert.equal(second.renders.at(-1).recoveryReference?.draft, 'Atividades da obra');
  second.controller.stop();
});

test('dismissed preview cannot repopulate a draft on later retry-session', async () => {
  const recovery = memoryRecovery(), first = harness({ recovery }); await first.controller.start();
  first.emit('draft-changed', { value: 'Anterior' }); first.controller.stop();
  const second = harness({ recovery }); await second.controller.start();
  second.emit('draft-changed', { value: '' }); second.emit('dismiss-recovery');
  await second.emit('retry-session');
  assert.equal(second.store.getState().draft, ''); second.controller.stop();
});

test('current draft and older reference both survive repeated reopens and another changed step', async () => {
  const recovery = memoryRecovery(), first = harness({ recovery }); await first.controller.start();
  first.emit('draft-changed', { value: 'Rascunho A' }); first.controller.stop();
  const second = harness({ recovery, sendText: async () => response({ ...flow, contextId: 'step-b' }) });
  await second.controller.start(); second.emit('draft-changed', { value: 'Rascunho B' }); second.controller.stop();
  const third = harness({ recovery, sendText: async () => response({ ...flow, contextId: 'step-b' }) });
  await third.controller.start();
  assert.equal(third.store.getState().draft, 'Rascunho B');
  assert.equal(third.renders.at(-1).recoveryReference.draft, 'Rascunho A'); third.controller.stop();
  const fourth = harness({ recovery, sendText: async () => response({ ...flow, contextId: 'step-c' }) });
  await fourth.controller.start(); fourth.controller.stop();
  const fifth = harness({ recovery, sendText: async () => response({ ...flow, contextId: 'step-c' }) });
  await fifth.controller.start();
  fifth.emit('recover-draft');
  assert.equal(fifth.store.getState().draft, 'Rascunho B');
  assert.equal(fifth.renders.at(-1).recoveryReference.draft, 'Rascunho A');
  fifth.controller.stop();
});

test('network-uncertain failure remains uncertain in checkpoint after active request ends', async () => {
  const recovery = memoryRecovery();
  const first = harness({ recovery, sendText: async p => {
    if (p.replyId === 'input_continue') return response();
    throw Object.assign(new Error('A resposta pode ter sido recebida.'), { code: 'NETWORK_UNCERTAIN' });
  } });
  await first.controller.start(); first.emit('draft-changed', { value: 'Confirmar lote' });
  assert.equal(await first.controller.sendText(), false); first.controller.stop();
  const second = harness({ recovery }); await second.controller.start();
  assert.equal(second.store.getState().draft, '');
  assert.equal(second.renders.at(-1).recoveryReference?.uncertain, true);
  second.controller.stop();
});

test('explicit VM save-to-menu keeps unsent text with that flow and restores it when selected again', async () => {
  const recovery = memoryRecovery();
  const h = harness({ recovery, sendText: async p => {
    if (p.replyId === 'save_draft_main_menu') return { ...response(null), results: [{ status: 'awaiting_action', draft_saved: true, draft_batch_id: 'batch-a' }], messages: [{ type: 'poll', question: 'MENU PRINCIPAL', options: [{ id: 'draft_menu', label: '1 rascunho aguardando' }] }] };
    if (p.replyId === 'draft_resume:batch-a') return { ...response(), results: [{ status: 'draft_resumed', draft_resumed: true, batch_id: 'batch-a' }] };
    return response();
  } });
  await h.controller.start(); h.emit('draft-changed', { value: 'Texto em preenchimento' });
  await h.controller.sendText('Salvar rascunho e retornar ao menu principal', 'save_draft_main_menu');
  assert.equal(h.store.getState().draft, '');
  assert.equal(h.renders.at(-1).recoveryReference?.draft, 'Texto em preenchimento');
  assert.equal(h.store.getState().activeFlow, null);
  await h.controller.sendText('Diário da obra', 'draft_resume:batch-a');
  assert.equal(h.store.getState().draft, 'Texto em preenchimento');
  assert.equal(h.renders.at(-1).recoveryReference, null);
  assert.equal(h.calls.some(p => p.text === 'Texto em preenchimento'), false); h.controller.stop();
});

test('offline draft cleared by user stays empty in next checkpoint', async () => {
  const recovery = memoryRecovery(), h = harness({ recovery, sendText: async () => { throw Error('offline'); } });
  await h.controller.start(); h.emit('draft-changed', { value: 'Texto apagado' }); h.emit('draft-changed', { value: '' }); h.controller.stop();
  assert.equal(recovery.read('a1').draft, '');
});

test('editing while reopen is offline preserves both previous draft and older reference', async () => {
  const recovery = memoryRecovery();
  recovery.schedule('a1', { activeFlow: flow, draft: 'B', reference: { activeFlow: { ...flow, contextId: 'older' }, draft: 'A' } });
  recovery.flush();
  const h = harness({ recovery, sendText: async () => { throw Error('offline'); } });
  await h.controller.start(); h.emit('draft-changed', { value: 'C' }); h.controller.stop();
  const saved = recovery.read('a1');
  assert.equal(saved.draft, 'C');
  assert.equal(saved.reference.draft, 'B');
  assert.deepEqual(saved.references.map(item => item.draft), ['A']);
});

test('completed flow clears local recovery preview before reopening', async () => {
  const recovery = memoryRecovery();
  const first = harness({
    recovery,
    sendText: async p => p.replyId === 'input_continue'
      ? response()
      : { ...response(null), resetConversation: true, results: [{ status: 'completed' }] },
  });
  await first.controller.start();
  first.emit('draft-changed', { value: 'Lançamento concluído' });
  assert.equal(await first.controller.sendText(), true);
  first.controller.stop();
  assert.equal(recovery.read('a1'), null);

  const second = harness({
    recovery,
    sendText: async p => p.replyId === 'input_continue' ? response(null) : response(),
  });
  await second.controller.start();
  assert.equal(second.renders.at(-1).recoveryPreview, null);
  assert.equal(second.renders.at(-1).recoveryReference, null);
  second.controller.stop();
});

test('reopening a completed session at the main menu clears stale recovery and posted attachments', async () => {
  const recovery = memoryRecovery();
  recovery.schedule('a1', {
    activeFlow: flow,
    question: 'Qual atividade?',
    pendingNames: ['postado.pdf'],
  });
  recovery.flush();
  const staleAttachment = {
    id: 'attachment-posted',
    fileName: 'postado.pdf',
    mimeType: 'application/pdf',
    size: 10,
    mediaUrl: '/api/portal-media/attachment-posted',
  };
  const menuFlow = { id: 'menu:suprimentos', title: 'SUPRIMENTOS', contextId: 'main-menu' };
  let attachmentReminderCancelled = 0;
  const h = harness({
    recovery,
    sendText: async p => p.replyId === 'input_continue'
      ? { ...response(menuFlow), results: [{ status: 'completed' }], attachments: [staleAttachment] }
      : response(),
    getAttachments: async () => [staleAttachment],
    native: {
      cancelAttachmentReminder: async () => { attachmentReminderCancelled += 1; return true; },
    },
  });

  await h.controller.start();

  assert.equal(h.renders.at(-1).recoveryPreview, null);
  assert.equal(h.renders.at(-1).recoveryReference, null);
  assert.deepEqual(h.store.getState().attachments, []);
  assert.equal(recovery.read('a1'), null);
  assert.ok(attachmentReminderCancelled >= 1);
  h.controller.stop();
});

test('reopening a menu clears a stale flow echoed by the resume response', async () => {
  const recovery = memoryRecovery();
  recovery.schedule('a1', {
    activeFlow: flow,
    question: 'Qual atividade?',
    pendingNames: ['postado.pdf'],
  });
  recovery.flush();
  const staleAttachment = {
    id: 'attachment-posted',
    fileName: 'postado.pdf',
    mimeType: 'application/pdf',
    size: 10,
    mediaUrl: '/api/portal-media/attachment-posted',
  };
  const h = harness({
    recovery,
    sendText: async p => p.replyId === 'input_continue'
      ? {
        status: 'processed',
        results: [{ status: 'completed' }],
        // This is the stale metadata shown in the screenshot: the menu body
        // was returned while the previous flow remained in activeFlow.
        activeFlow: flow,
        messages: [{ type: 'poll', question: '📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?', options: [] }],
        attachments: [staleAttachment],
      }
      : response(),
    getAttachments: async () => [staleAttachment],
  });

  await h.controller.start();

  assert.equal(h.renders.at(-1).recoveryPreview, null);
  assert.equal(h.renders.at(-1).recoveryReference, null);
  assert.equal(h.store.getState().activeFlow, null);
  assert.deepEqual(h.store.getState().attachments, []);
  assert.equal(recovery.read('a1'), null);
  h.controller.stop();
});

test('reopening the main menu without a saved preview never restores posted attachments', async () => {
  const staleAttachment = {
    id: 'attachment-posted-without-preview',
    fileName: 'postado.pdf',
    mimeType: 'application/pdf',
    size: 10,
    mediaUrl: '/api/portal-media/attachment-posted-without-preview',
  };
  const h = harness({
    sendText: async p => p.replyId === 'input_continue'
      ? {
        status: 'processed',
        messages: [{ type: 'poll', question: '📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?', options: [] }],
      }
      : response(),
    getAttachments: async () => [staleAttachment],
  });

  await h.controller.start();

  assert.equal(h.store.getState().activeFlow, null);
  assert.deepEqual(h.store.getState().attachments, []);
  await h.controller.refreshAttachments();
  assert.deepEqual(h.store.getState().attachments, []);
  h.controller.stop();
});

test('posting a flow that returns the main menu clears its launches and attachments immediately', async () => {
  const recovery = memoryRecovery();
  const postedAttachment = {
    id: 'attachment-posted-after-flow',
    fileName: 'comprovante.pdf',
    mimeType: 'application/pdf',
    size: 10,
    mediaUrl: '/api/portal-media/attachment-posted-after-flow',
  };
  const postedFlow = {
    id: 'launch',
    title: 'EFETUAR LANÇAMENTO',
    contextId: 'launch-posted',
    launches: {
      id: 'batch-posted', currency: 'BRL', count: 0, total: '0.00', totalDisplay: 'R$ 0,00', lines: [],
    },
  };
  let posting = false;
  const h = harness({ recovery, sendText: async p => posting && p.replyId !== 'input_continue'
    ? {
      status: 'processed',
      results: [{ status: 'completed' }],
      activeFlow: postedFlow,
      messages: [{ type: 'poll', question: '📦 SUPRIMENTOS\nQUAL FLUXO VOCÊ DESEJA INICIAR?', options: [] }],
      attachments: [postedAttachment],
    }
    : response() });
  await h.controller.start();
  h.store.ingestRemoteMessages([{ type: 'text', text: 'Confirme o lançamento' }], {
    activeFlow: postedFlow,
    attachments: [postedAttachment],
  });
  h.store.setDraft('Sim');
  posting = true;
  assert.equal(await h.controller.sendText(), true);
  assert.equal(h.store.getState().activeFlow, null);
  assert.deepEqual(h.store.getState().attachments, []);
  assert.equal(recovery.read('a1'), null);
  h.controller.stop();
});

test('a reset response without confirmed posting preserves an unsubmitted attachment', async () => {
  const recovery = memoryRecovery();
  const h = harness({
    recovery,
    sendText: async p => p.replyId === 'input_continue'
      ? response()
      : {
        ...response(null),
        resetConversation: true,
        attachments: [{ id: 'posted', fileName: 'postado.pdf', mediaUrl: '/api/portal-media/posted' }],
        messages: [{ type: 'text', text: 'Novo fluxo iniciado.' }],
      },
  });
  await h.controller.start();
  h.store.syncAttachments([{ id: 'posted', fileName: 'postado.pdf', mediaUrl: '/api/portal-media/posted' }]);
  h.store.setDraft('confirmar');

  assert.equal(await h.controller.sendText(), true);
  assert.deepEqual(h.store.getState().attachments.map(item => item.id), ['posted']);
  h.controller.stop();
});

test('same VM context with a changed question keeps draft as reference instead of answering the new prompt', async () => {
  const recovery = memoryRecovery(), first = harness({ recovery }); await first.controller.start();
  first.emit('draft-changed', { value: 'Título da primeira foto' }); first.controller.stop();
  const second = harness({ recovery, sendText: async () => ({ ...response(), messages: [{ type: 'text', text: 'Qual o título da segunda foto?' }] }) });
  await second.controller.start();
  assert.equal(second.store.getState().draft, '');
  assert.equal(second.renders.at(-1).recoveryReference?.draft, 'Título da primeira foto'); second.controller.stop();
});

test('a saved local preview never renders old text, files, or reply buttons', () => {
  const markup = renderChatMarkup({ sessionStatus: 'authenticated', account: { name: 'Teste' }, messages: [],
    recoveryPreview: { activeFlow: { ...flow, title: '<img src=x>' }, question: '<script>bad()</script>', draft: 'Não enviado', pendingNames: ['foto.jpg'], savedAt: Date.now() }, recoveryBlocked: true,
  });
  assert.doesNotMatch(markup, /chat-recovery|&lt;img src=x&gt;|&lt;script&gt;|foto\.jpg/);
  assert.doesNotMatch(markup, /data-action="select-reply"/);
  assert.doesNotMatch(markup, /<script>/);
});

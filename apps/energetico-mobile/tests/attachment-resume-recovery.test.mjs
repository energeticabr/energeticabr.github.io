import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppController } from '../src/app-controller.js';
import { createChatClient } from '../src/chat/chat-client.js';
import { createConversationStore } from '../src/chat/conversation-store.js';

for (const legacy of [false, true]) {
  test(`retomada ${legacy ? 'de transferência antiga' : 'do menu'} nunca transfere anexos`, async t => {
    const requests = [];
    const renders = [];
    const store = createConversationStore({ historyMode: 'current-step' });
    const client = createChatClient({
      apiBaseUrl: 'https://energetico.test', tokenProvider: async () => 'test-token',
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        assert.notEqual(body.action, 'home_attachment_transfer');
        assert.doesNotMatch(body.replyId || '', /^portal_transfer_/);
        let result;
        if (body.action === 'diary_evidence_pending') result = { status: 'unavailable' };
        else if (body.replyId === 'input_continue' && legacy) result = {
          activeFlow: { id: 'audit', contextId: 'legacy' },
          messages: [{ type: 'poll', question: 'TEM CERTEZA? OS ANEXOS SERÃO TRANSFERIDOS',
            options: [{ id: 'portal_transfer_draft_discard', label: 'SIM, TRANSFERIR' },
              { id: 'portal_transfer_cancel', label: 'NÃO, CONTINUAR' }] }],
        };
        else if (body.replyId === 'portal_confirm_main_menu') result = {
          activeFlow: { id: 'audit', contextId: 'legacy' },
          messages: [{ type: 'poll', question: 'ABANDONAR FLUXO?',
            options: [{ id: 'portal_draft_exit_discard', label: 'SIM, ABANDONAR' }] }],
        };
        else result = { activeFlow: null, stage: 'choosing_group',
          attachments: [{ id: 'old', fileName: 'anterior.pdf' }],
          messages: [{ type: 'poll', question: 'QUAL ÁREA VOCÊ DESEJA ACESSAR?', options: [] }] };
        return new Response(JSON.stringify({ status: 'processed', ...result }),
          { headers: { 'Content-Type': 'application/json' } });
      },
    });
    const controller = createAppController({ store, client,
      view: { render: state => renders.push(state), on: () => () => {}, destroy() {} },
      auth: { initialize: async () => ({ homeAccountId: 'a1', name: 'Teste' }) },
      native: { importSharedItems: async () => [] },
    });
    t.after(() => controller.stop());
    await controller.start();
    assert.equal(store.getState().activeFlow, null);
    assert.deepEqual(store.getState().attachments, []);
    assert.ok(renders.every(state => !state.messages.some(message =>
      message.options?.some(option => /^portal_transfer_/.test(option.id || '')))));
    assert.deepEqual(requests.filter(body => body.replyId).map(body => body.replyId),
      legacy ? ['input_continue', 'portal_confirm_main_menu', 'portal_draft_exit_discard'] : ['input_continue']);
  });
}

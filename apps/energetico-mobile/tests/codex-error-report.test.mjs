import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createChatClient } from '../src/chat/chat-client.js';
import { createCodexErrorDiagnostics } from '../src/chat/codex-error-diagnostics.js';
import { installCodexErrorReporting } from '../src/ui/codex-error-report.js';

function setup(t, html, request, extras = {}) {
  const dom = new JSDOM(`<main id="app">${html}</main>`, { url: 'https://www.energeticabr.com/energetico/' });
  const diagnostics = createCodexErrorDiagnostics();
  const doc = dom.window.document;
  const panel = installCodexErrorReporting({ document: doc, request, diagnostics,
    getAccount: () => ({ homeAccountId: 'actor-1' }), ...extras });
  t.after(() => { panel.destroy(); dom.window.close(); });
  return { doc, diagnostics, dom, button: () => doc.querySelector('.codex-repair-button') };
}

test('a erro de edição exibe a ação solicitada, registra contexto e envia somente uma vez', async t => {
  const calls = [];
  let release;
  const { doc, diagnostics, button } = setup(t, `<section role="region" data-record-id="653">
    <h2>Editar item de ID 653</h2><button data-action="save">Salvar</button>
    <p role="alert" class="gallery-record-dialog-error" hidden></p>
    <input value="valor particular do formulário"><p>Programação de pagamentos</p></section>`, async payload => {
    calls.push(payload); return new Promise(resolve => { release = resolve; });
  }, { getContext: () => ({ activeFlow: { id: 'payment', contextId: 'ctx-1', values: ['segredo'] } }) });
  assert.equal(button(), null);
  doc.querySelector('[data-action="save"]').click();
  diagnostics.record({ url: 'https://example.test/api/portal-chat?token=hidden',
    options: { method: 'POST', body: JSON.stringify({ action: 'edit', messageId: 'm-123', value: 'privado' }) },
    error: Object.assign(new Error('Falha ao gravar'), { status: 503, code: 'SERVICE_UNAVAILABLE' }) });
  const alert = doc.querySelector('[role="alert"]');
  diagnostics.recordError(Object.assign(new Error('Não foi possível confirmar a gravação.'),
    { code: 'SERVICE_UNAVAILABLE', status: 503 }));
  alert.hidden = false; alert.textContent = 'Não foi possível confirmar a gravação.';
  await setImmediate();
  assert.equal(button().textContent, 'Solicitar correção codex');
  assert.equal(doc.querySelectorAll('.codex-repair-button').length, 1);
  button().click(); button().click();
  assert.equal(calls.length, 1);
  assert.equal(button().disabled, true);
  const report = calls[0].diagnostic;
  assert.equal(report.screen, 'Editar item de ID 653');
  assert.match(report.record, /653/);
  assert.equal(report.action, 'save / Salvar');
  assert.equal(report.flow, 'payment / ctx-1');
  assert.equal(report.network[0].requestId, 'm-123');
  assert.equal(report.network[0].status, 503);
  assert.match(report.stack, /Código: SERVICE_UNAVAILABLE/);
  assert.doesNotMatch(JSON.stringify(report), /privado|segredo|token=hidden|valor particular/);
  release({ status: 'submitted', id: 'sess_test_reference12345' }); await setImmediate();
  assert.match(doc.querySelector('.codex-repair-feedback').textContent, /Correção solicitada ao Codex/);
  alert.replaceChildren('Não foi possível confirmar a gravação.'); await setImmediate();
  assert.equal(button().disabled, true);
  assert.equal(calls.length, 1);
});

test('reconhece mensagens de falha da VM, alertas e classes de erro sem marcar conversas normais', async t => {
  const { doc } = setup(t, `<article class="chat-message--assistant"><div class="chat-bubble">
    <p>ÁREA NÃO RECONHECIDA</p><p>Olá, qual opção deseja?</p></div></article>
    <p class="camera-name-editor__error">Falha na câmera</p><p role="alert" hidden>Erro ao carregar a galeria</p>
    <p class="error-banner"></p>`, async () => ({ status: 'submitted', id: 'example' }));
  assert.equal(doc.querySelectorAll('.codex-repair-button').length, 2);
  assert.equal(doc.querySelectorAll('.chat-bubble p')[1].querySelector('button'), null);
  doc.querySelector('[role="alert"]').hidden = false;
  await setImmediate();
  assert.equal(doc.querySelectorAll('.codex-repair-button').length, 3);
});

test('pendências cadastrais, divergências, validações e estados de negócio não oferecem correção técnica', async t => {
  const { doc, button } = setup(t, `<div class="olr-header-field olr-state--error">DATA PGTO EFETUADO EM BRANCO</div>
    <div class="olr-header-field olr-state--error">FORNECEDOR RAFAEL GONTIJO<p>IDs com discrepância: 4113, 4114</p></div>
    <div class="olr-header-field olr-state--error">NOTA FISCAL PENDENTE</div>
    <div class="olr-header-field olr-state--error">OBS FISCAL EM BRANCO</div>
    <div class="olr-header-field olr-state--error">STATUS PENDENTE AUDITORIA</div>
    <p class="error-banner" role="alert">Há mais de uma pessoa com este nome no RHID. Confira o cadastro do fornecedor.</p>
    <p role="alert">Selecione ao menos um fornecedor.</p>
    <p role="alert">Não foi possível comparar: o pedido não informa o valor total.</p>
    <p class="gallery-record-dialog-error--conflict" role="alert">O registro foi modificado. Sincronize para continuar.</p>
    <p class="error-banner" role="alert">Não foi possível confirmar o vínculo de origem da rubrica.</p>
    <p class="error-banner" role="alert">Aguardando sincronização com a VM.</p>
    <article class="chat-message--assistant"><div class="chat-bubble"><p>Não foi encontrado nenhum lançamento.</p></div></article>
    <p role="status" id="load">Carregando…</p>`);
  assert.equal(button(), null);
  const load = doc.querySelector('#load');
  load.textContent = 'Não foi possível carregar a galeria. Tente novamente.';
  await setImmediate();
  assert.equal(doc.querySelectorAll('.codex-repair-button').length, 1);
  assert.ok(load.contains(button()));
  load.textContent = 'Nenhum registro cadastrado.';
  await setImmediate();
  assert.equal(button(), null);
});

test('falhas técnicas sinalizadas e exceções inesperadas continuam disponíveis', async t => {
  const { doc, dom, button } = setup(t, '<p data-codex-error>O carregamento ficou interrompido.</p>');
  assert.ok(button());
  doc.querySelector('[data-codex-error]').removeAttribute('data-codex-error');
  await setImmediate();
  assert.equal(button(), null);
  dom.window.dispatchEvent(new dom.window.ErrorEvent('error', { error: new Error('Teste') }));
  assert.ok(doc.querySelector('[data-codex-unexpected] .codex-repair-button'));
});

test('uma resposta técnica do servidor justifica o botão mesmo com uma mensagem sem texto padrão', async t => {
  const { doc, diagnostics, button } = setup(t, '<p role="alert"></p>');
  const alert = doc.querySelector('[role="alert"]');
  diagnostics.record({ url: 'https://example.test/api', error: Object.assign(new Error('Fornecedor não cadastrado'), { status: 422 }) });
  alert.textContent = 'Fornecedor não cadastrado';
  await setImmediate();
  assert.equal(button(), null);
  diagnostics.record({ url: 'https://example.test/api', error: Object.assign(new Error('Serviço indisponível'), { status: 503 }) });
  alert.textContent = 'Serviço indisponível';
  await setImmediate();
  assert.ok(alert.contains(button()));
});

test('um envio sem confirmação pode ser repetido com o mesmo identificador e dados', async t => {
  const requests = [];
  const { doc, button } = setup(t, `<p class="error-banner">Erro: não foi possível abrir</p>`, async payload => {
    requests.push(payload);
    if (requests.length === 1) throw new Error('Sem confirmação');
    return { status: 'submitted', id: 'sess_received' };
  });
  button().click(); await setImmediate();
  assert.equal(button().disabled, false);
  assert.match(doc.querySelector('.codex-repair-feedback').textContent, /Sem confirmação/);
  button().click(); await setImmediate();
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(button().disabled, true);
});

test('não dispara solicitações de uma conta encerrada ou sem login', async t => {
  let account = null, calls = 0;
  const { doc, button } = setup(t, '<p role="alert">Erro de autenticação</p>', async () => { calls++; },
    { getAccount: () => account });
  button().click(); await setImmediate();
  assert.match(doc.querySelector('.codex-repair-feedback').textContent, /Entre com sua conta Microsoft/);
  account = { homeAccountId: 'other' };
  button().click(); await setImmediate();
  assert.equal(calls, 0);
});

test('captura a falha de transporte, sem guardar cabeçalhos, dados pessoais ou o corpo da solicitação', async () => {
  const diagnostics = createCodexErrorDiagnostics();
  let sent;
  const client = createChatClient({ apiBaseUrl: 'https://example.test', tokenProvider: async () => 'token-privado',
    onDiagnostic: diagnostics.record, fetchImpl: async (_, options) => {
      const payload = JSON.parse(options.body); sent = payload;
      if (payload.action === 'codex_report_error') return new Response(JSON.stringify({ status: 'processed', messages: [], codex: { status: 'submitted', id: 'sess_abc' } }), { status: 200 });
      return new Response(JSON.stringify({ error: 'Falha: senha=exemplo e email pessoa@example.test' }), { status: 500 });
    } });
  await assert.rejects(client.codexRequest('list'));
  assert.deepEqual(diagnostics.recent(), []);
  await assert.rejects(client.swileRequest('orders'));
  assert.equal(diagnostics.recent().length, 1);
  assert.equal(diagnostics.recent()[0].status, 500);
  assert.doesNotMatch(JSON.stringify(diagnostics.recent()), /token-privado|senha=exemplo|pessoa@example.test/);
  const result = await client.codexRequest('report_error', { diagnostic: { error: 'Falha' }, requestId: 'id' });
  assert.equal(result.status, 'submitted');
  assert.equal(sent.action, 'codex_report_error');
});

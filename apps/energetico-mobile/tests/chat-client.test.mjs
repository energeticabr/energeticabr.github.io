import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { createChatClient } from "../src/chat/chat-client.js";

const API_BASE = "https://163-176-171-217.sslip.io";
const testCameraPassword = randomUUID();

test('envio do holerite preserva a decisão de salvar o contato e o contrato de contatos cadastrados', async () => {
  const payload = { payslipId: '43', recordId: 'a'.repeat(32) };
  const requests = [];
  const client = clientWith(async (url, options) => {
    const operation = new URL(url).searchParams.get('operation');
    requests.push([operation, JSON.parse(options.body)]);
    return jsonResponse({ status: operation === 'payslip-email-send' ? 'sent' : 'queued' });
  });
  const email = 'ada@example.test';
  const phone = '(31) 98888-8888';
  const previousEmail = 'original@example.test';
  await client.payslipEmail('send', { ...payload, email }, { saveContact: false, previousContact: previousEmail });
  await client.payslipWhatsApp('send', { ...payload, phone }, { saveContact: true, previousContact: '' });
  await client.payslipEmail('send', { ...payload, email });
  assert.deepEqual(requests, [
    ['payslip-email-send', { ...payload, email, saveContact: false, previousContact: previousEmail }],
    ['payslip-whatsapp-send', { ...payload, phone, saveContact: true, previousContact: '' }],
    ['payslip-email-send', { ...payload, email }],
  ]);
});

test('acompanha a fila do WhatsApp até a falha sem reenviar o documento', async () => {
  const reports = ['queued', 'retrying', 'failed'];
  const seen = [];
  const waits = [];
  const receipt = { payslipId: '43', sha256: 'a'.repeat(64) };
  const client = clientWith(async (url, options) => {
    assert.equal(new URL(url).searchParams.get('operation'), 'payslip-whatsapp-status');
    assert.deepEqual(JSON.parse(options.body), receipt);
    return jsonResponse({ status: reports.shift() });
  }, { retryDelay: async delay => { waits.push(delay); } });
  await client.followPayslipWhatsApp(receipt, { onStatus: result => seen.push(result.status) });
  assert.deepEqual(seen, ['queued', 'retrying', 'failed']);
  assert.deepEqual(waits, [2_000, 3_000]);
});

test('fecha o acompanhamento do WhatsApp sem consultar novamente após sair da galeria', async () => {
  const lifetime = new AbortController();
  let requests = 0;
  const client = clientWith(async () => {
    requests++;
    return jsonResponse({ status: 'queued' });
  }, { retryDelay: async () => {} });
  await assert.rejects(client.followPayslipWhatsApp({ payslipId: '43', sha256: 'a'.repeat(64) }, {
    signal: lifetime.signal,
    onStatus: () => lifetime.abort(),
  }), { name: 'AbortError' });
  assert.equal(requests, 1);
});

test('normaliza status, última conexão e suporte a PTZ no catálogo de câmeras', async () => {
  const client = clientWith(async () => jsonResponse({ channels: [
    { id: 'ch-1', label: 'Câmera', status: 'offline', lastOnlineAt: '2026-11-24T12:00:00Z',
      supportsPtz: true, input: { password: testCameraPassword } },
    { id: 'ch-2', label: 'Sem histórico', status: 'offline', lastOnlineAt: 'inválido',
      supportsPtz: 'true', cameraGroup: 'id inválido', cameraLabel: 'Agrupamento inválido' },
    { id: 'ch-3', label: 'Status inesperado', status: 'sleeping', lastOnlineAt: null },
  ] }));
  assert.deepEqual(await client.listCameraChannels(), [
    { id: 'ch-1', label: 'Câmera', status: 'offline', lastOnlineAt: '2026-11-24T12:00:00Z', supportsPtz: true },
    { id: 'ch-2', label: 'Sem histórico', status: 'offline', lastOnlineAt: null, supportsPtz: false },
    { id: 'ch-3', label: 'Status inesperado', status: 'unknown', lastOnlineAt: null, supportsPtz: false },
  ]);
});

test('sincroniza visuais no gateway autenticado e mantém a ordem dos canais', async () => {
  const visual = { id: 'a'.repeat(32), name: 'Garagem', cameraIds: Array.from({ length: 20 }, (_, index) => `ch-${20 - index}`), cameraRevision: 0 };
  const imported = { ...visual, id: 'b'.repeat(64) };
  const renamed = { ...visual, name: 'Portão' };
  const edited = { ...renamed, cameraIds: ['ch-4', 'ch-2'], cameraRevision: 1 };
  const edit = { id: visual.id, cameraIds: edited.cameraIds, previousCameraIds: visual.cameraIds, cameraRevision: 0 };
  const requests = [
    [{ action: 'create-visual', ...visual }, { visual }],
    [{ action: 'import-visual', name: visual.name, cameraIds: visual.cameraIds, occurrence: 0 }, { visual: imported }],
    [{ action: 'rename-visual', id: visual.id, name: renamed.name, previousName: visual.name }, { visual: renamed }],
    [{ action: 'edit-visual-cameras', ...edit }, { visual: edited }],
    [{ action: 'list-visuals', maxCameraIds: 20 }, { visuals: [edited, imported] }],
    [{ action: 'delete-visual', id: visual.id }, { deletedId: visual.id }],
    [{ action: 'delete-visual', id: visual.id }, { deletedId: imported.id }],
    [{ action: 'import-visual', name: visual.name, cameraIds: visual.cameraIds, occurrence: 0 }, { visual: imported, deletedId: imported.id }],
  ];
  const { signal } = new AbortController();
  const client = clientWith(async (url, options) => {
    const [expected, result] = requests.shift();
    assert.equal(url, API_BASE + '/api/portal-cameras');
    assert.equal(options.headers.Authorization, 'Bearer graph-token');
    assert.equal(options.signal, signal);
    assert.deepEqual(JSON.parse(options.body), expected);
    return jsonResponse(result);
  });
  assert.deepEqual(await client.createCameraVisual(visual, { signal }), visual);
  assert.deepEqual(await client.importCameraVisual({ name: visual.name, cameraIds: visual.cameraIds, occurrence: 0 }, { signal }), imported);
  assert.deepEqual(await client.renameCameraVisual({ id: visual.id, name: renamed.name, previousName: visual.name }, { signal }), renamed);
  assert.deepEqual(await client.editCameraVisualCameras(edit, { signal }), edited);
  assert.deepEqual(await client.listCameraVisuals({ signal }), [edited, imported]);
  await client.deleteCameraVisual(visual.id, { signal });
  await assert.rejects(client.deleteCameraVisual(visual.id, { signal }), /confirmou a exclusão/);
  assert.equal(await client.importCameraVisual({ name: visual.name, cameraIds: visual.cameraIds, occurrence: 0 }, { signal }), null);
  assert.equal(requests.length, 0);
});

test('live HEVC is opt-in and uses the same scoped media URL', async () => {
  const path = `/api/portal-camera-media/${'q'.repeat(43)}/hevc.m3u8`;
  const client = clientWith(async (_url, options) => {
    assert.deepEqual(JSON.parse(options.body), { action: 'play', channelId: 'ch-1', codecs: ['h264', 'hevc'] });
    return jsonResponse({ path });
  });
  assert.equal(await client.startCameraPlayback('ch-1', { codecs: ['h264', 'hevc'] }), API_BASE + path);
});

test('reenvia o endereço anterior da própria câmera ao reconectar reprodução individual', async () => {
  const previousPath = `/api/portal-camera-media/${'a'.repeat(43)}/hevc.m3u8`;
  const replacement = `/api/portal-camera-media/${'b'.repeat(43)}/hevc.m3u8`;
  const client = clientWith(async (_url, options) => {
    assert.deepEqual(JSON.parse(options.body), { action: 'play', channelId: 'ch-1', replacePath: previousPath });
    return jsonResponse({ path: replacement });
  });
  assert.equal(await client.startCameraPlayback('ch-1', { previousUrl: API_BASE + previousPath }), API_BASE + replacement);
});

test('negocia SD e FHD só para o canal escolhido e envia o endereço ativo ao mover', async () => {
  const previous = `/api/portal-camera-media/${'a'.repeat(43)}/hevc.m3u8`;
  const path = `/api/portal-camera-media/${'b'.repeat(43)}/index.m3u8`;
  const requests = [];
  const client = clientWith(async (_url, options) => {
    if (options.method === 'GET') return new Response(null, { status: 204 });
    const request = JSON.parse(options.body);
    requests.push(request);
    if (request.action === 'list') return jsonResponse({ channels: [
      { id: 'ch-1', label: 'Portão', supportsQuality: true },
      { id: 'ch-2', label: 'Pátio', supportsQuality: 'true' },
    ] });
    if (request.action === 'play-grid') return jsonResponse({ paths: { 'ch-1': path }, busy: [] });
    return jsonResponse({ path });
  });
  const [first, second] = await client.listCameraChannels();
  assert.equal(first.supportsQuality, true);
  assert.equal(second.supportsQuality, undefined);
  assert.equal(await client.startCameraPlayback('ch-1', { quality: 'sd' }), API_BASE + path);
  const open = client.prepareCameraGrid(['ch-1'], { quality: 'fhd', previousUrl: API_BASE + previous });
  assert.equal(await open('ch-1'), API_BASE + path);
  await client.moveCamera('ch-1', 'up', { playbackUrl: API_BASE + path });
  assert.deepEqual(requests.slice(1), [
    { action: 'play', channelId: 'ch-1', quality: 'sd' },
    { action: 'play-grid', channelIds: ['ch-1'], quality: 'fhd', replacePath: previous },
    { action: 'move', channelId: 'ch-1', direction: 'up', path },
  ]);
});

test('aguarda a liberação da qualidade anterior na reprodução individual', async () => {
  const previous = `/api/portal-camera-media/${'a'.repeat(43)}/index.m3u8`;
  const replacement = `/api/portal-camera-media/${'b'.repeat(43)}/index.m3u8`;
  const waits = [];
  let requests = 0;
  const client = clientWith(async (_url, options) => {
    const params = JSON.parse(options.body);
    assert.deepEqual(params, requests < 2
      ? { action: 'play', channelId: 'ch-1', quality: 'fhd', replacePath: previous }
      : { action: 'play-recording', channelId: 'ch-1', recordingId: 'r'.repeat(22), replacePath: previous });
    requests++;
    return requests % 2 === 1 ? Response.json({ retryAfterMs: 2400 }, { status: 429 }) : jsonResponse({ path: replacement });
  }, { retryDelay: async ms => { waits.push(ms); } });
  const opened = await client.startCameraPlayback('ch-1', { quality: 'fhd', previousUrl: API_BASE + previous });
  assert.equal(opened, API_BASE + replacement);
  assert.equal(await client.playCameraRecording('ch-1', 'r'.repeat(22), { previousUrl: API_BASE + previous }), API_BASE + replacement);
  assert.deepEqual(waits, [2400, 2400]);
  assert.equal(requests, 4);
});

test('renova apenas endereços de vídeo locais em uma única chamada autenticada', async () => {
  const path = `/api/portal-camera-media/${'a'.repeat(43)}/hevc.m3u8`;
  const { signal } = new AbortController();
  let calls = 0;
  const client = clientWith(async (url, options) => {
    calls++;
    assert.equal(url, API_BASE + '/api/portal-cameras');
    assert.equal(options.headers.Authorization, 'Bearer graph-token');
    assert.equal(options.signal, signal);
    assert.deepEqual(JSON.parse(options.body), { action: 'renew-live', paths: [path] });
    return jsonResponse({});
  });
  await client.renewCameraPlayback([API_BASE + path, 'https://example.com' + path, API_BASE + path], { signal });
  assert.equal(calls, 1);
});

test('só confirma que a transmissão anterior sumiu quando sua playlist retorna 404', async () => {
  const url = API_BASE + `/api/portal-camera-media/${'b'.repeat(43)}/h264.m3u8`;
  const statuses = [202, 502, 404];
  const client = clientWith(async (target, options) => {
    assert.equal(target, url + '?ready=1');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers?.Authorization, undefined);
    return new Response(null, { status: statuses.shift() });
  });
  assert.equal(await client.cameraPlaybackIsGone(url), false);
  assert.equal(await client.cameraPlaybackIsGone(url), false);
  assert.equal(await client.cameraPlaybackIsGone(url), true);
});

test('a grade abre as prévias com uma única autenticação e aguarda cada vídeo', async () => {
  const calls = [];
  const waits = [];
  const path1 = `/api/portal-camera-media/${'a'.repeat(43)}/index.m3u8`;
  const path2 = `/api/portal-camera-media/${'b'.repeat(43)}/index.m3u8`;
  let secondChecks = 0;
  const client = clientWith(async (url, options) => {
    calls.push({ url, options });
    if (options.method === 'POST') {
      assert.deepEqual(JSON.parse(options.body), { action: 'play-grid', channelIds: ['ch-1','ch-2'] });
      assert.equal(options.headers.Authorization, 'Bearer graph-token');
      return jsonResponse({ paths: { 'ch-1': path1, 'ch-2': path2 } });
    }
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers?.Authorization, undefined);
    assert.match(url, /index\.m3u8\?ready=1$/);
    if (url.includes(path2) && secondChecks++ < 9) {
      return new Response(null, { status: 202 });
    }
    return new Response(null, { status: 204 });
  }, { retryDelay: async ms => { waits.push(ms); } });
  const start = client.prepareCameraGrid(['ch-1', 'ch-2']);
  assert.deepEqual(await Promise.all([start('ch-1'), start('ch-2')]), [API_BASE+path1, API_BASE+path2]);
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1);
  assert.equal(calls.length, 12);
  assert.deepEqual(waits, [...Array(8).fill(500), 1000]);
});

test('distingue playlist que desapareceu de indisponibilidade temporária do serviço', async () => {
  const paths = Object.fromEntries(['a', 'b'].map(id => [
    id, `/api/portal-camera-media/${id.repeat(43)}/index.m3u8`,
  ]));
  const client = clientWith(async (url, options) => {
    if (options.method === 'POST') return jsonResponse({ paths });
    return new Response(null, { status: url.includes(paths.a) ? 404 : 503 });
  }, { retryDelay: async () => {} });
  const start = client.prepareCameraGrid(['a', 'b']);
  await assert.rejects(start('a'), { status: 404, code: 'CAMERA_PLAYLIST_UNAVAILABLE' });
  await assert.rejects(start('b'), error => error.status === 503 && error.code !== 'CAMERA_PLAYLIST_UNAVAILABLE');
});

test('a grade repete em lote um erro do proxy durante a abertura', async () => {
  const channelIds = ['a', 'b'];
  const paths = Object.fromEntries(channelIds.map(id => [
    id, `/api/portal-camera-media/${id.repeat(43)}/index.m3u8`,
  ]));
  const waits = [];
  let opens = 0;
  const client = clientWith(async (_url, options) => {
    if (options.method === 'GET') return new Response(null, { status: 204 });
    assert.deepEqual(JSON.parse(options.body).channelIds, channelIds);
    return ++opens === 1 ? new Response(null, { status: 502 }) : jsonResponse({ paths });
  }, { retryDelay: async ms => { waits.push(ms); } });
  const start = client.prepareCameraGrid(channelIds);
  assert.deepEqual(await Promise.all(channelIds.map(id => start(id))), Object.values(paths).map(path => API_BASE + path));
  assert.equal(opens, 2);
  assert.deepEqual(waits, [2000]);
});

test('a grade repete a abertura uma vez para câmeras que aguardavam vagas', async () => {
  const paths = Object.fromEntries(['a', 'b', 'c'].map(id => [
    id, `/api/portal-camera-media/${id.repeat(43)}/index.m3u8`,
  ]));
  const waits = [];
  let opens = 0;
  const client = clientWith(async (_url, options) => {
    if (options.method === 'GET') return new Response(null, { status: 204 });
    opens++;
    return jsonResponse(opens === 1 ? { paths: { a: paths.a }, busy: ['b', 'c'] } : { paths, busy: [] });
  }, { retryDelay: async ms => { waits.push(ms); } });
  const start = client.prepareCameraGrid(['a', 'b', 'c']);
  assert.deepEqual(await Promise.all(['a', 'b', 'c'].map(id => start(id))), Object.values(paths).map(path => API_BASE + path));
  assert.equal(opens, 2);
  assert.deepEqual(waits, [25000]);
});

test('fechar um quadro durante a abertura da grade evita que ele dispare outra tentativa', async () => {
  const path = `/api/portal-camera-media/${'a'.repeat(43)}/index.m3u8`;
  let opens = 0;
  const client = clientWith(async (_url, options) => {
    if (options.method === 'GET') return new Response(null, { status: 204 });
    opens++;
    return jsonResponse({ paths: { a: path }, busy: ['b'] });
  }, { retryDelay: async () => {} });
  const start = client.prepareCameraGrid(['a', 'b']);
  const controller = new AbortController();
  const closing = start('b', { signal: controller.signal });
  controller.abort();
  await assert.rejects(closing, { name: 'AbortError' });
  assert.equal(await start('a'), API_BASE + path);
  assert.equal(opens, 1);
});

test('o fallback de um canal espera apenas a liberação da playlist anterior', async () => {
  const previous = `/api/portal-camera-media/${'a'.repeat(43)}/hevc.m3u8`;
  const replacement = `/api/portal-camera-media/${'b'.repeat(43)}/index.m3u8`;
  const waits = [];
  let opens = 0;
  const client = clientWith(async (_url, options) => {
    if (options.method === 'GET') return new Response(null, { status: 204 });
    assert.equal(JSON.parse(options.body).replacePath, previous);
    opens++;
    return jsonResponse(opens === 1 ? { paths: {}, busy: ['ch-1'], retryAfterMs: 2400 }
      : { paths: { 'ch-1': replacement }, busy: [] });
  }, { retryDelay: async ms => { waits.push(ms); } });
  const start = client.prepareCameraGrid(['ch-1'], { codecs: [], previousUrl: API_BASE + previous });
  assert.equal(await start('ch-1'), API_BASE + replacement);
  assert.deepEqual(waits, [2400]);
});

test('um comando de movimento não é reenviado após falha de rede incerta', async () => {
  let attempts = 0;
  const client = clientWith(async () => { attempts++; throw new TypeError('rede'); }, { retryDelay: async () => {} });
  await assert.rejects(client.moveCamera('site-1', 'left'));
  assert.equal(attempts, 1);
});

test('Sicoob balance uses the authenticated read action and preserves a zero balance', async () => {
  const asOf = '2026-11-11T21:17:00Z';
  const replies = [{ balanceCents: 0, asOf }, { balanceCents: null, asOf }, null];
  const client = clientWith(async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer graph-token');
    assert.equal(options.cache, 'no-store');
    assert.deepEqual(JSON.parse(options.body), { action: 'sicoob_balance' });
    return jsonResponse({ status: 'processed', messages: [], sicoobBalance: replies.shift() });
  });
  assert.deepEqual(await client.getSicoobBalance(), { balanceCents: 0, asOf });
  await assert.rejects(client.getSicoobBalance(), /saldo/i);
  assert.equal(await client.getSicoobBalance(), null);
});

test('Sicoob manual collection uses authenticated fixed actions, pending recovery and acknowledgement', async () => {
  const id = 'a'.repeat(32), bodies = [];
  const client = clientWith(async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer graph-token');
    const body = JSON.parse(options.body); bodies.push(body);
    return jsonResponse({ status: 'processed', messages: [], sicoobRefresh: body.mode
      ? { status: 'pending', requests: [] } : { requestId: id, status: body.acknowledge ? 'acknowledged' : 'succeeded' } });
  });
  assert.equal((await client.refreshSicoob({ requestId: id })).status, 'succeeded');
  await client.getSicoobRefreshStatus(id); await client.getSicoobRefreshPending(); await client.acknowledgeSicoobRefresh(id);
  assert.deepEqual(bodies, [ { action: 'sicoob_refresh', requestId: id }, { action: 'sicoob_refresh_status', requestId: id },
    { action: 'sicoob_refresh_status', mode: 'pending' }, { action: 'sicoob_refresh_status', requestId: id, acknowledge: true } ]);
  await assert.rejects(client.getSicoobRefreshStatus('invalid'));
});

test('retomada acompanha o PDF existente sem reenviar a finalização', async () => {
  const sent = [], progress = [];
  const client = clientWith(async (_url, options) => {
    sent.push(JSON.parse(options.body));
    return jsonResponse(sent.length === 1
      ? { requestId: 'original', status: 'running', percent: 62, stage: 'photos' }
      : { status: 'unavailable' });
  }, { retryDelay: async () => {} });
  await client.waitForDiaryEvidence({ onProgress: value => progress.push(value.percent) });
  assert.deepEqual(progress, [62]);
  assert.deepEqual(sent, [{ action: 'diary_evidence_pending' }, { action: 'diary_evidence_pending' }]);
});

test('retomada do PDF aceita servidor antigo mas preserva falhas de rede e cancelamento', async () => {
  await clientWith(async () => jsonResponse({}, 404)).waitForDiaryEvidence();
  await clientWith(async () => jsonResponse({ error: 'Mensagem vazia' }, 422)).waitForDiaryEvidence();
  await assert.rejects(clientWith(async () => jsonResponse({}, 500)).waitForDiaryEvidence());
  const abort = new AbortController(); abort.abort();
  let calls = 0;
  await assert.rejects(clientWith(async () => { calls++; return jsonResponse({}); })
    .waitForDiaryEvidence({ signal: abort.signal }), { name: 'AbortError' });
  assert.equal(calls, 0);
});

test('retomada da demonstração não consulta processamento corporativo nem adquire token', async () => {
  const client = clientWith(async () => { throw Error('sandbox não oferece essa consulta'); }, {
    apiPrefix: '/api/demo', tokenProvider: async () => { throw Error('consulta indevida'); },
  });
  await client.waitForDiaryEvidence();
});

test('PDF preflight preserves temporary HTTP status so reconnection can retry a busy VM', async () => {
  await assert.rejects(clientWith(async () => jsonResponse({}, 503)).waitForDiaryEvidence(), error => error.status === 503);
});

test('a slow PDF preflight can return without starting another request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  let finish;
  const client = clientWith((_url, options) => {
    requests.push(options);
    return new Promise(resolve => { finish = resolve; });
  });
  const pending = client.waitForDiaryEvidence();
  const turn = () => new Promise(setImmediate);
  await turn();
  t.mock.timers.tick(27_600);
  await turn();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, false);
  finish(jsonResponse({ status: 'unavailable' }));
  await pending;
});

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function clientWith(fetchImpl, overrides = {}) {
  return createChatClient({
    apiBaseUrl: API_BASE,
    tokenProvider: async () => "graph-token",
    fetchImpl,
    randomUUID: () => "message-id",
    ...overrides,
  });
}

test('resume control cancellation aborts token acquisition before dispatching HTTP', async () => {
  const abort = new AbortController();
  let dispatched = 0;
  const client = clientWith(async () => { dispatched++; return jsonResponse({ status: 'processed', messages: [] }); }, {
    tokenProvider: () => new Promise(() => {}),
  });
  const pending = client.sendText({ text: '', replyId: 'input_continue' }, { progressSignal: abort.signal });
  abort.abort();
  const observed = await Promise.race([pending.then(() => 'resolved', error => error.name), new Promise(resolve => setTimeout(() => resolve('stuck'), 100))]);
  assert.equal(observed, 'AbortError');
  assert.equal(dispatched, 0);
});

test('resume control forwards cancellation to fetch without changing ordinary text retry policy', async () => {
  const abort = new AbortController(); let signal;
  const client = clientWith(async (_url, options) => { signal = options.signal; return jsonResponse({ status: 'processed', messages: [] }); });
  await client.sendText({ text: '', replyId: 'input_continue' }, { progressSignal: abort.signal });
  assert.equal(signal, abort.signal);
});

test('PDF preflight renews a Microsoft credential rejected by the legacy bridge', async () => {
  const requests = [], progress = [];
  let currentToken = 'cached';
  const client = clientWith(async (_url, options) => {
    requests.push([options.headers.Authorization, JSON.parse(options.body)]);
    if (requests.length === 1) return jsonResponse({ error: 'HTTP Error 401: Unauthorized' }, 422);
    if (requests.length === 2) return jsonResponse({ requestId: 'original', status: 'running', percent: 60 });
    return jsonResponse({ status: 'unavailable' });
  }, {
    tokenProvider: async (scopes, options) => {
      assert.deepEqual(scopes, ['User.Read']);
      if (options?.forceRefresh) currentToken = 'renewed';
      return currentToken;
    },
    retryDelay: async () => {},
  });
  await client.waitForDiaryEvidence({ onProgress: value => progress.push(value.requestId) });
  assert.deepEqual(requests, ['cached', 'renewed', 'renewed'].map(token => [
    'Bearer ' + token, { action: 'diary_evidence_pending' },
  ]));
  assert.deepEqual(progress, ['original']);
});

test('conversation resume renews a rejected credential and repeats the same control request', async () => {
  const requests = [];
  const client = clientWith(async (_url, options) => {
    requests.push([options.headers.Authorization, JSON.parse(options.body)]);
    return requests.length === 1
      ? jsonResponse({ code: 'microsoft_token_rejected' }, 401)
      : jsonResponse({ status: 'processed', messages: [] });
  }, { tokenProvider: async (_scopes, options) => options?.forceRefresh ? 'renewed' : 'cached' });
  await client.sendText({ replyId: 'input_continue' });
  assert.deepEqual(requests, ['cached', 'renewed'].map(token => [
    'Bearer ' + token, { messageId: 'message-id', text: '', replyId: 'input_continue' },
  ]));
});

test('resume does not repeat a legacy 422 that may have happened after processing the control', async () => {
  let requests = 0;
  const client = clientWith(async () => {
    requests++;
    return jsonResponse({ error: 'HTTP Error 401: Unauthorized' }, 422);
  });
  await assert.rejects(client.sendText({ replyId: 'input_continue' }), { status: 422 });
  assert.equal(requests, 1);
});

test('a rejected renewed credential stops resume and leaves user messages and access denials alone', async () => {
  const authRequests = [];
  const rejectToken = async () => jsonResponse({ code: 'microsoft_token_rejected' }, 401);
  const tokenProvider = async (_scopes, options) => {
    authRequests.push(options?.forceRefresh === true);
    return 'token';
  };
  const client = clientWith(rejectToken, { tokenProvider });
  await assert.rejects(client.waitForDiaryEvidence(), { status: 401, code: 'microsoft_token_rejected' });
  await assert.rejects(client.sendText({ text: 'Confirmar' }), { status: 401 });
  const denied = clientWith(async () => jsonResponse({ error: 'Conta Microsoft não autorizada' }, 401), { tokenProvider });
  await assert.rejects(denied.sendText({ replyId: 'input_continue' }), /não autorizada/);
  assert.deepEqual(authRequests, [false, true, false, false]);
});

test('aborting during credential renewal prevents a second resume request', async () => {
  const abort = new AbortController();
  const requests = [];
  let startRenewal;
  const renewing = new Promise(resolve => { startRenewal = resolve; });
  const client = clientWith(async (_url, options) => {
    requests.push(options);
    return jsonResponse({ code: 'microsoft_token_rejected' }, 401);
  }, { tokenProvider: async (_scopes, options) => {
    if (!options?.forceRefresh) return 'cached';
    startRenewal();
    return new Promise(() => {});
  } });
  const pending = client.sendText({ replyId: 'input_continue' }, { progressSignal: abort.signal });
  await Promise.race([renewing, pending]);
  abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(requests.length, 1);
});

test('attachment snapshot forwards the resume cancellation signal to its request', async () => {
  const abort = new AbortController(); let signal;
  const client = clientWith(async (_url, options) => { signal = options.signal; return jsonResponse({ status: 'processed', messages: [], attachments: [] }); });
  await client.getAttachments({ signal: abort.signal });
  assert.equal(signal, abort.signal);
});

test("prepara e confirma integridade com PDFs reais no canal autenticado separado", async () => {
  const requests = [];
  const id = "0123456789abcdef0123456789abcdef";
  const client = clientWith(async (url, options) => {
    requests.push({ url: new URL(url), ...options });
    return jsonResponse({ id, signedAt: "2026-10-03T23:00:00Z", sourceSha256: "a".repeat(64),
      ...(new URL(url).searchParams.get("operation") === "finalize" ? { finalSha256: "b".repeat(64), status: "confirmed" } : {}) });
  });
  const source = new Blob(["%PDF-original"], { type: "application/pdf" });
  const final = new Blob(["%PDF-assinado"], { type: "application/pdf" });
  const prepared = await client.prepareSignatureEvidence({ documentBlob: source, fileName: "ponto.pdf", documentId: "294", signerName: "CLEITON", requestId: "retry-id" });
  assert.equal(prepared.id, id);
  assert.equal(requests[0].url.pathname, "/api/portal-signature-evidence");
  assert.equal(requests[0].url.searchParams.get("operation"), "prepare");
  assert.equal(requests[0].url.searchParams.get("document_id"), "294");
  assert.equal(requests[0].headers.Authorization, "Bearer graph-token");
  assert.equal(requests[0].headers["X-Portal-Message-Id"], "retry-id");
  assert.equal(requests[0].body, source);
  const confirmed = await client.confirmSignatureEvidence({ recordId: id, documentBlob: final, fileName: "ponto-assinado.pdf" });
  assert.equal(confirmed.finalSha256, "b".repeat(64));
  assert.equal(requests[1].url.searchParams.get("record_id"), id);
  assert.equal(requests[1].body, final);
});

test("integridade recusa confirmação incompleta e erros de autorização", async () => {
  const documentBlob = new Blob(["%PDF"], { type: "application/pdf" });
  await assert.rejects(clientWith(async () => jsonResponse({ id: "x" })).prepareSignatureEvidence({ documentBlob, fileName: "p.pdf" }), /integridade/i);
  await assert.rejects(clientWith(async () => jsonResponse({ error: "Conta não autorizada" }, 403)).confirmSignatureEvidence({ recordId: "0".repeat(32), documentBlob, fileName: "p.pdf" }), /Conta não autorizada/);
});

test("galeria consulta dados autenticados sem responder ao formulário", async () => {
  let sent;
  const client = clientWith(async (url, options) => {
    sent = { url, ...options };
    return jsonResponse({ status: "processed", messages: [], launchGallery: { rows: [{ id: "19" }] } });
  });
  assert.equal(typeof client.launchGalleryRequest, "function");
  const result = await client.launchGalleryRequest("snapshot", { filters: { supplier: "A" }, page: 2 });
  assert.equal(result.rows[0].id, "19");
  assert.equal(sent.headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(sent.body), { action: "launch_gallery", operation: "snapshot", payload: { filters: { supplier: "A" }, page: 2 } });
});

test("manual launch refresh uses the current strict VM contract and a fresh no-store request", async () => {
  const sent = [];
  const client = clientWith(async (_url,options) => {
    sent.push(options);
    const body = JSON.parse(options.body);
    if (Object.hasOwn(body.payload,'refresh')) return jsonResponse({error:'Campo de galeria desconhecido'},400);
    return jsonResponse({status:'processed',messages:[],launchGallery:{rows:[{id:String(sent.length)}]}});
  });
  const payload = {filters:{id:'901'},page:1,pageSize:20,sort:'MAIOR ID',refresh:true};
  assert.equal((await client.launchGalleryRequest('snapshot',payload)).rows[0].id,'1');
  assert.equal((await client.launchGalleryRequest('snapshot',payload)).rows[0].id,'2');
  assert.equal(payload.refresh,true,'caller query is untouched');
  for (const options of sent) {
    assert.equal(options.cache,'no-store');
    assert.deepEqual(JSON.parse(options.body).payload,{filters:{id:'901'},page:1,pageSize:20,sort:'MAIOR ID'});
  }
});

test("consulta da galeria encaminha o sinal para permitir cancelar chamadas pendentes", async () => {
  let sent;
  const controller = new AbortController();
  const client = clientWith(async (_url, options) => {
    sent = options;
    return jsonResponse({ status: "processed", messages: [], launchGallery: { rows: [] } });
  });
  await client.launchGalleryRequest("snapshot", {}, { signal: controller.signal });
  assert.equal(sent.signal, controller.signal);
});

test("upload da galeria usa destino separado sem cair na bandeja", async () => {
  let sent;
  const client = clientWith(async (url, options) => {
    sent = { url, ...options };
    return jsonResponse({ status: "processed", messages: [], launchGallery: { ok: true } });
  });
  assert.equal(typeof client.uploadLaunchGalleryFile, "function");
  const file = new File(["pdf"], "nota.pdf", { type: "application/pdf" });
  await client.uploadLaunchGalleryFile("19", file, { operation: "attachment_add", confirm: true });
  const url = new URL(sent.url);
  assert.equal(url.searchParams.get("gallery_id"), "19");
  assert.equal(url.searchParams.get("gallery_operation"), "attachment_add");
  assert.equal(url.searchParams.get("confirm"), "true");
  assert.equal(sent.body, file);
  assert.equal(sent.headers.Authorization, "Bearer graph-token");
  await assert.rejects(client.uploadLaunchGalleryFile("19", file, { operation: "signature", confirm: false }), /confirm/i);
});

test("galeria resposta ausente falha em vez de mostrar lista vazia", async () => {
  const client = clientWith(async () => jsonResponse({ status: "processed", messages: [] }));
  assert.equal(typeof client.launchGalleryRequest, "function");
  await assert.rejects(client.launchGalleryRequest("snapshot", {}), /galeria/);
});

test("galeria atualiza opções dependentes pelo canal autenticado", async () => {
  let body;
  const client = clientWith(async (_url, options) => {
    body = JSON.parse(options.body);
    return jsonResponse({ status: "processed", messages: [], launchGallery: { fields: [] } });
  });
  await client.launchGalleryRequest("schema", { id: 19, scope: "measurement", fields: { NUMEROCONTRATO: "7" } });
  assert.deepEqual(body, { action: "launch_gallery", operation: "schema", payload: {
    id: 19, scope: "measurement", fields: { NUMEROCONTRATO: "7" },
  } });
});

test("consulta anexos com autenticação sem enviar texto nem resposta ao fluxo", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [], attachments: [{ id: "a", fileName: "foto.jpg", mediaUrl: "/api/portal-media/a" }] });
  });
  assert.equal(typeof client.getAttachments, "function");
  const attachments = await client.getAttachments();
  assert.equal(attachments[0].id, "a");
  assert.equal(request.url, `${API_BASE}/api/portal-chat`);
  assert.equal(request.headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(request.body), { action: "attachment_snapshot" });
});

test("snapshot ausente não vira lista vazia nem apaga os anexos conhecidos", async () => {
  const client = clientWith(async () => jsonResponse({ status: "processed", messages: [] }));
  assert.equal(typeof client.getAttachments, "function");
  await assert.rejects(client.getAttachments(), /anexos/);
});

test("consulta provisões vencidas sem enviar texto ou iniciar um fluxo", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({
      status: "processed",
      messages: [],
      pendingProvisions: {
        due: true,
        count: 1,
        rows: [{ supplier: "Fornecedor A", dueDate: "11/09/2026" }],
      },
    });
  });

  const snapshot = await client.getPendingProvisionSnapshot();

  assert.equal(snapshot.rows[0].supplier, "Fornecedor A");
  assert.equal(request.url, `${API_BASE}/api/portal-chat`);
  assert.equal(request.headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(request.body), {
    action: "pending_provisions_snapshot", sourceKind: "provision-description",
  });
});

test("consulta notas sem lançamento sem enviar texto ao fluxo", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [], pendingNotes: {
      count: 1, rows: [{ id: "13", supplier: "Terceiro", label: "13 - Terceiro" }],
    } });
  });
  const snapshot = await client.getPendingNotesSnapshot();
  assert.deepEqual(snapshot.rows.map(row => row.id), ["13"]);
  assert.deepEqual(JSON.parse(request.body), { action: "pending_notes_snapshot" });
});

test("consulta o relatório RHID do dia selecionado com a sessão Microsoft", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({
      status: "processed",
      messages: [],
      attendanceReport: { date: "2026-09-25", rows: [{ Id: 81, NOME_COLABORADOR: "Pessoa A" }] },
    });
  });

  const report = await client.getRhidAttendanceReport("2026-09-25");

  assert.equal(report.rows[0].NOME_COLABORADOR, "Pessoa A");
  assert.equal(request.url, `${API_BASE}/api/portal-chat`);
  assert.equal(request.headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(request.body), { action: "rhid_attendance_report", date: "2026-09-25" });
});

test("consulta RHID com cadastro completo apenas para os indicadores de presenças", async () => {
  const requests = [];
  const registration = { complete: true, people: [{ id: "9", name: "Pessoa A" }] };
  const client = clientWith(async (url, options) => {
    requests.push({ url, ...options });
    return jsonResponse({ status: "processed", messages: [], attendanceReport: {
      date: "2026-10-05", rows: [], registration,
    } });
  });
  const report = await client.getRhidAttendanceReport("2026-10-05", { includeRegistration: true });
  assert.deepEqual(JSON.parse(requests[0].body), {
    action: "rhid_attendance_report", date: "2026-10-05", includeRegistration: true,
  });
  assert.deepEqual(report.registration, registration);
  assert.equal(requests[0].cache, "no-store");
  assert.equal(requests[0].headers.Authorization, "Bearer graph-token");
  await client.getRhidAttendanceReport("2026-10-05");
  assert.deepEqual(JSON.parse(requests[1].body), { action: "rhid_attendance_report", date: "2026-10-05" },
    "existing daily/monthly reports keep their original source and request");
});

test("abre validação RHID vinculada ao ID pendente usando sessão autenticada", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [{ type: "poll", question: "PRESENÇA?", options: [] }] });
  });
  const result = await client.startRhidPendingValidation({ date: "2026-09-25", personKey: "rhid:9", presenceId: "21" });
  assert.equal(result.messages[0].question, "PRESENÇA?");
  assert.equal(request.headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(request.body), {
    action: "rhid_pending_validation_start", date: "2026-09-25", personKey: "rhid:9", presenceId: "21",
  });
  await assert.rejects(client.startRhidPendingValidation({ date: "2026-09-25", personKey: "rhid:9", presenceId: "0" }), /presença inválido/i);
});

test("abre a lista de validação RHID pela data do relatório", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = options;
    return jsonResponse({ status: "processed", messages: [{ type: "poll", question: "QUAL PRESENÇA?", options: [] }] });
  });
  const result = await client.startRhidDayValidation("2026-10-13");
  assert.equal(result.messages[0].question, "QUAL PRESENÇA?");
  assert.deepEqual(JSON.parse(request.body), { action: "rhid_day_validation_start", date: "2026-10-13" });
  await assert.rejects(client.startRhidDayValidation("2026-10-32"), /data válida/i);
});

test("consulta resumo mensal RHID autenticado sem baixar relatórios diários", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [], attendanceMonth: {
      month: "2026-09", presentDates: ["2026-09-28"],
    } });
  });
  assert.deepEqual((await client.getRhidAttendanceMonth("2026-09")).presentDates, ["2026-09-28"]);
  assert.equal(request.headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(request.body), { action: "rhid_attendance_month", month: "2026-09" });
  await assert.rejects(client.getRhidAttendanceMonth("2026-13"), /mês válido/i);
});

test("salva ajuste RHID autenticado com horário e justificativa e recusa justificativa vazia", async () => {
  const requests = [];
  const client = clientWith(async (url, options) => {
    requests.push({ url, ...options });
    return jsonResponse({ status: "processed", messages: [], attendanceAdjustment: { id: 7, time: "17:00" } });
  });
  const payload = { date: "2026-09-25", personKey: "rhid:23", slot: "exit2", time: "17:00", reason: "Batida conferida" };
  const result = await client.saveRhidAttendanceAdjustment(payload);
  assert.equal(result.time, "17:00");
  assert.equal(requests[0].headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(requests[0].body), { action: "rhid_attendance_adjust", ...payload });
  await assert.rejects(client.saveRhidAttendanceAdjustment({ ...payload, reason: "  " }), /justificativa/i);
  assert.equal(requests.length, 1);
});

test('deletes only the identified manual RHID revision through the authenticated VM action', async () => {
  const requests = [];
  const client = clientWith(async (url, options) => {
    requests.push(options);
    return jsonResponse({ status: 'processed', messages: [], attendanceAdjustmentDeletion: { deleted: true, revisionId: '47' } });
  });
  const payload = { date: '2020-10-15', personKey: 'rhid:23', slot: 'exit1', revisionId: '47' };
  assert.deepEqual(await client.deleteRhidAttendanceAdjustment(payload), { deleted: true, revisionId: '47' });
  assert.equal(requests[0].headers.Authorization, 'Bearer graph-token');
  assert.deepEqual(JSON.parse(requests[0].body), { action: 'rhid_attendance_adjust_delete', ...payload });
  await assert.rejects(client.deleteRhidAttendanceAdjustment({ ...payload, revisionId: '*' }), /registro/i);
  assert.equal(requests.length, 1);
});

test("atualização RHID usa a sessão Microsoft e exige conclusão do fluxo", async () => {
  const requests = [];
  const client = clientWith(async (url, options) => {
    requests.push({ url, ...options });
    const action = JSON.parse(options.body).action;
    return jsonResponse({ status: "processed", messages: [], rhidRefresh: {
      status: action === "rhid_refresh" ? "running" : "completed",
      requestId: "a".repeat(32),
    } });
  });
  const refresh = await client.refreshRhidAttendance();
  assert.equal(refresh.status, "running");
  assert.equal(requests[0].headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(requests[0].body), { action: "rhid_refresh" });
  const final = await client.getRhidRefreshStatus(refresh.requestId);
  assert.equal(final.status, "completed");
  assert.deepEqual(JSON.parse(requests[1].body), { action: "rhid_refresh_status", requestId: "a".repeat(32) });
});

test("sincronização de provisões inicia uma vez e consulta o estado autenticado", async () => {
  const requests = [];
  const client = clientWith(async (url, options) => {
    requests.push({url,...options});
    const action=JSON.parse(options.body).action;
    return jsonResponse({status:"processed",messages:[],provisionRefresh:{
      status:action==="provision_refresh"?"running":"completed",requestId:"b".repeat(32),
    }});
  });
  const started=await client.refreshRecurringProvisions();
  assert.equal(started.status,"running");
  assert.equal(requests[0].headers.Authorization,"Bearer graph-token");
  assert.deepEqual(JSON.parse(requests[0].body),{action:"provision_refresh"});
  const finished=await client.getRecurringProvisionRefreshStatus(started.requestId);
  assert.equal(finished.status,"completed");
  assert.deepEqual(JSON.parse(requests[1].body),{action:"provision_refresh_status",requestId:"b".repeat(32)});
  await assert.rejects(client.getRecurringProvisionRefreshStatus("invalid"),/inválido/i);
  assert.equal(requests.length,2);
});

test("relatório RHID rejeita datas inexistentes antes de consultar a VM", async () => {
  let calls = 0;
  const client = clientWith(async () => { calls += 1; return jsonResponse({ status: "processed", messages: [] }); });
  await assert.rejects(client.getRhidAttendanceReport("2026-02-30"), /data/i);
  assert.equal(calls, 0);
});

test("exclui um anexo confirmado sem enviar texto para o fluxo", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [], attachments: [] });
  });

  const result = await client.deleteAttachment("vm-1");

  assert.deepEqual(result.attachments, []);
  assert.equal(request.url, `${API_BASE}/api/portal-chat`);
  assert.deepEqual(JSON.parse(request.body), { action: "attachment_delete", attachmentId: "vm-1" });
  assert.equal(request.headers.Authorization, "Bearer graph-token");
});

test("solicita a exclusão de todos os anexos sem enviar texto ao fluxo", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [], attachments: [] });
  });

  const result = await client.deleteAllAttachments();

  assert.deepEqual(result.attachments, []);
  assert.equal(request.url, `${API_BASE}/api/portal-chat`);
  assert.deepEqual(JSON.parse(request.body), { action: "attachment_delete_all" });
  assert.equal(request.headers.Authorization, "Bearer graph-token");
});

test("falha transitória ao consultar anexos é recuperada sem enviar comando ao fluxo", async () => {
  const bodies = [];
  const client = clientWith(async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    if (bodies.length === 1) throw new TypeError('Load failed');
    return jsonResponse({ status: 'processed', messages: [], attachments: [] });
  }, { retryDelay: async () => {} });
  assert.deepEqual(await client.getAttachments(), []);
  assert.deepEqual(bodies, [{ action: 'attachment_snapshot' }, { action: 'attachment_snapshot' }]);
});

test("queda após enviar resposta não provoca segunda gravação automática", async () => {
  let calls = 0;
  const client = clientWith(async () => { calls++; throw new TypeError('Load failed'); });
  await assert.rejects(client.sendText({ text: 'Confirmar' }), error => {
    assert.equal(error.code, 'NETWORK_UNCERTAIN');
    assert.match(error.message, /Retomar conversa/);
    return true;
  });
  assert.equal(calls, 1);
});

test("queda após envio de cancelamento DDA mantém uma única chamada e o payload da ordem", async () => {
  const bodies = [];
  const client = clientWith(async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    throw new TypeError('Load failed');
  }, { retryDelay: async () => {} });
  const payload = { itemId: 12, key: 'a'.repeat(64), orderId: 'b'.repeat(32), authorization: 'c'.repeat(32) };
  await assert.rejects(client.scheduleDdaPayment('cancel', payload), error => error.code === 'NETWORK_UNCERTAIN');
  assert.deepEqual(bodies, [{ ...payload, action: 'dda_schedule_cancel' }]);
});

test("falha ao ler corpo de resposta também é falha de comunicação, não JSON inválido", async () => {
  const client = clientWith(async () => ({ ok: true, json: async () => { throw new TypeError('Load failed'); } }));
  await assert.rejects(client.sendText({ text: 'Sim' }), error => error.code === 'NETWORK_UNCERTAIN');
});

test("anexo com falha de rede na leitura é baixado novamente sem reenviar arquivo", async () => {
  let calls = 0;
  const client = clientWith(async () => {
    calls++;
    if (calls === 1) return { ok: true, blob: async () => { throw new TypeError('Load failed'); } };
    return new Response('arquivo');
  }, { retryDelay: async () => {} });
  assert.equal(await (await client.fetchMedia({ mediaUrl: '/api/portal-media/id' })).text(), 'arquivo');
  assert.equal(calls, 2);
});

test("cliente do app não expõe leitura ou conclusão da galeria delegada retirada", () => {
  const client = clientWith(async () => { throw new Error('Nenhuma consulta legada deve ser enviada'); });
  assert.equal(typeof client.getDelegatedTasks, 'undefined');
  assert.equal(typeof client.completeDelegatedTask, 'undefined');
});

test("encaminha o cancelamento ao download de mídia", async () => {
  let receivedSignal;
  const client = clientWith(async (_url, options) => {
    receivedSignal = options.signal;
    return new Response("arquivo");
  });
  const controller = new AbortController();
  await client.fetchMedia({ mediaUrl: "/api/portal-media/id" }, { signal: controller.signal });
  assert.equal(receivedSignal, controller.signal);
});

test("envia texto autenticado e exige confirmação estruturada", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [{ type: "text", text: "Certo" }] });
  });

  const result = await client.sendText({ text: "Criar registro", replyId: "create" });

  assert.equal(request.url, `${API_BASE}/api/portal-chat`);
  assert.equal(request.method, "POST");
  assert.equal(request.headers.Authorization, "Bearer graph-token");
  assert.deepEqual(JSON.parse(request.body), {
    messageId: "message-id",
    text: "Criar registro",
    replyId: "create",
  });
  assert.equal(result.messages[0].text, "Certo");
});



test('erro de anexo indisponível preserva somente IDs de arquivo válidos enviados pela VM', async () => {
  const id = 'a'.repeat(64);
  const client = clientWith(async () => jsonResponse({ error: 'Um anexo selecionado não está mais disponível.',
    code: 'ATTACHMENT_UNAVAILABLE', unavailableAttachmentIds: [id, id, '../outro.pdf', null] }, 422));
  await assert.rejects(client.sendText({ replyId: 'portal_transfer_attachments', homeAttachmentIds: [id] }), error => {
    assert.equal(error.code, 'ATTACHMENT_UNAVAILABLE');
    assert.deepEqual(error.unavailableAttachmentIds, [id]);
    assert.equal(error.status, 422);
    return true;
  });
});

test('falha de rede não recebe metadados de limpeza de anexos', async () => {
  const client = clientWith(async () => jsonResponse({ error: 'Serviço indisponível', code: 'ATTACHMENT_UNAVAILABLE',
    unavailableAttachmentIds: ['a'.repeat(64)] }, 503));
  await assert.rejects(client.sendText(), error => {
    assert.equal(error.unavailableAttachmentIds, undefined);
    return true;
  });
});

test("casinha ignora recibos de transferência de clientes antigos", async () => {
  let body;
  const client = clientWith(async (_url, options) => {
    body = JSON.parse(options.body);
    return jsonResponse({ status: "processed", messages: [] });
  });
  const receipt = { requestId: "home-start", contextId: "context", attachmentIds: ["a".repeat(64)] };
  await client.sendText({ replyId: "portal_confirm_main_menu", homeTransferReceipt: receipt });
  assert.equal(body.action, undefined);
  assert.equal(body.operation, undefined);
  assert.equal(body.homeTransferReceipt, undefined);
});

test("seleção em branco do pedido EPI envia somente o replyId, sem texto", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [] });
  });

  await client.sendText({
    text: "0 - EM BRANCO",
    replyId: "document_signing_epi_order_blank",
  });

  assert.deepEqual(JSON.parse(request.body), {
    messageId: "message-id",
    replyId: "document_signing_epi_order_blank",
  });
});

test("opção vazia enviada silenciosamente omite o texto sem depender do rótulo", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [] });
  });

  await client.sendText({ replyId: "payment_provision_form_blank", omitText: true });

  assert.deepEqual(JSON.parse(request.body), {
    messageId: "message-id",
    replyId: "payment_provision_form_blank",
  });
});

test("CPF/CNPJ EPI em branco não envia rótulo nem texto ao backend", async () => {
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [] });
  });

  await client.sendText({
    text: "⬜ EM BRANCO",
    replyId: "document_signing_epi_supplier_document_blank",
  });

  assert.deepEqual(JSON.parse(request.body), {
    messageId: "message-id",
    replyId: "document_signing_epi_supplier_document_blank",
  });
});

test("aceita recuperação estruturada da VM para respostas de texto", async () => {
  const client = clientWith(async () => jsonResponse({
    status: "processed_with_recovery",
    messages: [
      { type: "text", text: "O formulário foi preservado." },
      { type: "poll", question: "Como deseja continuar?", options: [] },
    ],
  }));

  const result = await client.sendText({ text: "compact_all_attachments" });

  assert.equal(result.status, "processed_with_recovery");
  assert.equal(result.messages[0].text, "O formulário foi preservado.");
});

test("não aceita sucesso HTTP com JSON truncado ou confirmação inválida", async () => {
  const truncated = clientWith(async () => new Response("{", { status: 200 }));
  const invalid = clientWith(async () => jsonResponse({ status: "queued" }));

  await assert.rejects(truncated.sendText({ text: "Oi" }), /confirmação válida/);
  await assert.rejects(invalid.sendText({ text: "Oi" }), /confirmação válida/);
});

test("envia arquivo binário com nome codificado e só remove após confirmação", async () => {
  const file = { name: "Foto 1.jpg", size: 4, type: "image/jpeg" };
  let request;
  const client = clientWith(async (url, options) => {
    request = { url, ...options };
    return jsonResponse({ status: "processed", messages: [] });
  });

  await client.sendFile(file);

  assert.equal(request.url, `${API_BASE}/api/portal-upload`);
  assert.equal(request.headers.Authorization, "Bearer graph-token");
  assert.equal(request.headers["X-Portal-File-Name"], encodeURIComponent("Foto 1.jpg"));
  assert.equal(request.headers["X-Portal-Message-Id"], "message-id");
  assert.equal(request.headers["Content-Type"], "image/jpeg");
  assert.equal(request.body, file);
});

test("mantém falha quando upload 2xx não traz confirmação estrita", async () => {
  const client = clientWith(async () => jsonResponse({ status: "processed_with_recovery", messages: [] }));

  await assert.rejects(
    client.sendFile({ name: "foto.jpg", size: 4, type: "image/jpeg" }),
    /confirmação válida/,
  );
});

test("repete upload quando a conexão cai antes da confirmação", async () => {
  const calls = [];
  const client = clientWith(async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) throw new TypeError("Load failed");
    return jsonResponse({ status: "processed", messages: [] });
  }, { retryDelay: async () => {} });
  const file = { name: "semana.pdf", size: 43_120_147, type: "application/pdf" };

  await client.sendFile(file);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers["X-Portal-Message-Id"], "message-id");
  assert.equal(calls[1].options.headers["X-Portal-Message-Id"], "message-id");
  assert.equal(calls[1].options.body, file);
});

test("repete upload quando a VM informa que recebeu o arquivo incompleto", async () => {
  let calls = 0;
  const client = clientWith(async () => {
    calls += 1;
    if (calls === 1) return jsonResponse({ error: "Upload incompleto" }, 422);
    return jsonResponse({ status: "processed", messages: [] });
  }, { retryDelay: async () => {} });

  await client.sendFile({ name: "semana.pdf", size: 43_120_147, type: "application/pdf" });
  assert.equal(calls, 2);
});

test("não repete erro definitivo de upload", async () => {
  let calls = 0;
  const client = clientWith(async () => {
    calls += 1;
    return jsonResponse({ error: "Arquivo excede o limite" }, 413);
  }, { retryDelay: async () => {} });

  await assert.rejects(client.sendFile({ name: "semana.pdf", size: 43_120_147, type: "application/pdf" }), error => {
    assert.equal(error.status, 413);
    return true;
  });
  assert.equal(calls, 1);
});

test("retentativa de compartilhamento usa o mesmo identificador da extensão sem duplicar o evento", async () => {
  const ids = [];
  const client = clientWith(async (_url, options) => {
    ids.push(options.headers["X-Portal-Message-Id"]);
    return jsonResponse({ status: "processed", messages: [] });
  });
  const file = { name: "documento.pdf", size: 3, type: "application/pdf", sourceId: "12345678-1234-4234-8234-123456789abc" };
  await client.sendFile(file);
  await client.sendFile(file);
  assert.deepEqual(ids, ["12345678-1234-4234-8234-123456789abc", "12345678-1234-4234-8234-123456789abc"]);
});

test("nova tentativa do mesmo PDF assinado reutiliza o identificador idempotente", async () => {
  const ids = [];
  const client = clientWith(async (_url, options) => {
    ids.push(options.headers["X-Portal-Message-Id"]);
    return jsonResponse({ status: "processed", messages: [] });
  });
  const file = {
    name: "documento-assinado.pdf",
    size: 3,
    type: "application/pdf",
    uploadMessageId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  };

  await client.sendFile(file);
  await client.sendFile(file);

  assert.deepEqual(ids, [file.uploadMessageId, file.uploadMessageId]);
});

test("propaga mensagem segura do servidor em resposta não 2xx", async () => {
  const client = clientWith(async () => jsonResponse({ error: "sessão expirada" }, 401));

  await assert.rejects(client.sendText({ text: "Oi" }), /sessão expirada/);
});

test("identificador de origem inválido não é encaminhado como cabeçalho", async () => {
  let id;
  const client = clientWith(async (_url, options) => {
    id = options.headers["X-Portal-Message-Id"];
    return jsonResponse({ status: "processed", messages: [] });
  });
  await client.sendFile({ name: "foto.jpg", size: 3, type: "image/jpeg", sourceId: "invalid\r\nHeader: value" });
  assert.equal(id, "message-id");
});

test("recusa ausência de token antes de acessar a rede", async () => {
  let calls = 0;
  const client = clientWith(async () => {
    calls += 1;
    return jsonResponse({ status: "processed", messages: [] });
  }, { tokenProvider: async () => undefined });

  await assert.rejects(client.sendText({ text: "Oi" }), /sessão Microsoft/);
  assert.equal(calls, 0);
});

test("baixa mídia somente da origem e do caminho opaco permitidos", async () => {
  let requestedUrl;
  const client = clientWith(async (url) => {
    requestedUrl = url;
    return new Response(new Blob(["pdf"], { type: "application/pdf" }), { status: 200 });
  });

  const blob = await client.fetchMedia({ mediaUrl: `${API_BASE}/api/portal-media/opaque-id` });
  assert.equal(requestedUrl, `${API_BASE}/api/portal-media/opaque-id`);
  assert.equal(blob.type, "application/pdf");

  await assert.rejects(
    client.fetchMedia({ mediaUrl: "https://evil.example/api/portal-media/id" }),
    /mídia inválido/,
  );
  await assert.rejects(
    client.fetchMedia({ mediaUrl: `${API_BASE}/health` }),
    /mídia inválido/,
  );
});

test('Sicoob reads the latest collection outcome without starting or acknowledging a request', async () => {
  const completedUtc = '2026-11-14T23:02:36+00:00', lastSuccessfulUtc = '2026-11-13T23:10:00+00:00';
  const replies = [
    { status: 'failed', completedUtc, lastSuccessfulUtc },
    { status: 'unknown' },
    { status: 'failed', completedUtc: 'invalid' },
  ];
  const client = clientWith(async (_url, options) => {
    assert.deepEqual(JSON.parse(options.body), { action: 'sicoob_refresh_status', mode: 'latest' });
    return jsonResponse({ status: 'processed', messages: [], sicoobRefresh: replies.shift() });
  });
  assert.deepEqual(await client.getSicoobLatestAttempt(), {
    status: 'failed', completedAt: Date.parse(completedUtc), lastSuccessfulAt: Date.parse(lastSuccessfulUtc),
  });
  assert.equal(await client.getSicoobLatestAttempt(), null);
  await assert.rejects(client.getSicoobLatestAttempt(), /Sicoob/);
});

test('consultas de provisões e saldo renovam token rejeitado uma única vez', async () => {
  for (const [method, payload] of [['getPendingProvisionSnapshot', { pendingProvisions: { rows: [] } }], ['getSicoobBalance', { sicoobBalance: null }], ['getSicoobLatestAttempt', { sicoobRefresh: { status: 'unknown' } }]]) {
    const tokens = [], requests = [];
    const client = createChatClient({ apiBaseUrl: API_BASE, tokenProvider: async (_scopes, options) => { tokens.push(options?.forceRefresh === true); return options?.forceRefresh ? 'fresh' : 'old'; }, fetchImpl: async (_url, options) => {
      requests.push(options.headers.Authorization);
      return requests.length === 1 ? jsonResponse({ code: 'microsoft_token_rejected' }, 401) : jsonResponse({ status: 'processed', messages: [], ...payload });
    } });
    await client[method]();
    assert.deepEqual(requests, ['Bearer old', 'Bearer fresh']);
    assert.deepEqual(tokens, [false, true]);
  }
});

test('saída preserva somente IDs novos e confirma o recibo antes de voltar ao menu', async () => {
  const bodies = [];
  let messageSequence = 0;
  const receipt = { requestId: 'safe-exit', contextId: 'source', attachmentIds: ['green'] };
  const client = clientWith(async (_url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    if (bodies.length === 1) return jsonResponse({ status: 'processed', messages: [], activeFlow: { homeAttachmentTransfer: receipt } });
    return jsonResponse({ status: 'processed', messages: [], activeFlow: null, attachmentsTransferred: true });
  }, { randomUUID: () => `exit-${++messageSequence}` });
  const result = await client.sendText({ replyId: 'portal_confirm_main_menu', homeAttachmentIds: ['green'], expectedContextId: 'source' });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].action, 'home_attachment_transfer');
  assert.deepEqual(bodies[0].attachmentIds, ['green']);
  assert.equal(bodies[0].expectedContextId, 'source');
  assert.equal(bodies[1].operation, 'confirm');
  assert.deepEqual(bodies[1].homeTransferReceipt, receipt);

  assert.notEqual(bodies[0].messageId, bodies[1].messageId);
  assert.equal(result.preserveTransferredAttachmentTray, true);
  assert.ok(bodies.every(body => !body.replyId && !body.text));
});

for (const response of [
  { activeFlow: { homeAttachmentTransfer: { requestId: 'wrong', contextId: 'other', attachmentIds: ['green'] } } },
  { activeFlow: null, attachments: [] },
]) test('sem confirmação de preservação não envia descarte nem confirma recibo inválido', async () => {
  const bodies = [];
  const client = clientWith(async (_url, options) => { bodies.push(JSON.parse(options.body)); return jsonResponse({ status: 'processed', messages: [], ...response }); });
  await assert.rejects(client.sendText({ replyId: 'portal_confirm_main_menu', homeAttachmentIds: ['green'], expectedContextId: 'source' }), /preservação dos anexos/);
  assert.equal(bodies.length, 1);
});

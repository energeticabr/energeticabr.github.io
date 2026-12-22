import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { createChatClient } from '../src/chat/chat-client.js';
import { createCamerasView } from '../src/ui/cameras-view.js';

const flush = () => new Promise(resolve => setImmediate(resolve));
function loadVideoMetadata(video, width, height) {
  Object.defineProperties(video, { videoWidth: { value: width }, videoHeight: { value: height } });
  video.dispatchEvent(new video.ownerDocument.defaultView.Event('loadedmetadata'));
}
function setup(t, { useGrid = false, accountKey, storage, supportsHevc = false, android = false, windowsChrome = false,
  supportsMediaSource = windowsChrome,
  cameraList, timerControl, catalog, startError, waitForStart, visualService, tagService, addCamera, deleteCamera, listYooseeCameras, importYooseeCamera, renewLive, playbackIsGone, moveCamera } = {}) {
  const dom = new JSDOM('<button>Menu</button>', { url: 'https://example.com' });
  t.after(() => dom.window.close());
  const { document, HTMLMediaElement, HTMLDialogElement } = dom.window;
  if (android) Object.defineProperty(dom.window.navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0' });
  if (windowsChrome) {
    Object.defineProperty(dom.window.navigator, 'userAgent', { value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0' });
  }
  if (supportsMediaSource) dom.window.MediaSource = { isTypeSupported: mime => mime.includes('avc1') };
  if (storage) Object.defineProperty(dom.window, 'localStorage', { value: storage });
  if (timerControl) {
    dom.window.setInterval = (callback, delay) => { timerControl.callback = callback; timerControl.delay = delay; return 41; };
    dom.window.clearInterval = id => { timerControl.cleared.push(id); };
  }
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLMediaElement.prototype.canPlayType = type => type.startsWith('video/mp4') && !supportsHevc ? '' : 'maybe';
  HTMLMediaElement.prototype.play = async () => {};
  HTMLMediaElement.prototype.pause = () => {};
  HTMLMediaElement.prototype.load = () => {};
  document.querySelector('button').focus();
  const starts = [], grids = [], moves = [], searches = [], archives = [];
  const start = async (id, { signal, codecs, quality, previousUrl }) => {
    starts.push({ id, signal, codecs, ...(quality && { quality }), ...(previousUrl && { previousUrl }) });
    const failure = startError?.({ id, attempt: starts.length, codecs, quality, window: dom.window });
    if (failure) throw failure;
    if (waitForStart) await waitForStart(id);
    return codecs.includes('hevc') ? 'https://video.example/hevc.m3u8' : 'https://video.example/index.m3u8';
  };
  const view = createCamerasView(document);
  view.open({ accountKey, list: cameraList ?? (async () => catalog ?? Array.from({ length: 10 }, (_, index) => ({
    id: `site-${index + 1}`, label: `Obra ${index + 1}`,
  }))),
    ...visualService, ...tagService, addCamera, deleteCamera, listYooseeCameras, importYooseeCamera,
    start, renewLive, playbackIsGone,
    prepareGrid: useGrid ? (ids, { signal, previousUrl, codecs, quality }) => {
      grids.push({ ids, signal, previousUrl, codecs, ...(quality && { quality }) });
      return start;
    } : undefined,
    move: moveCamera ?? (async (id, direction) => { moves.push({ id, direction }); }),
    listRecordings: async (id, day, options) => { searches.push({ id, day, hour:options.hour }); return [{id:'record-1',start:'2026-11-23 10:00:00',end:'2026-11-23 10:05:00'}]; },
    playRecording: async (id, record, {signal, previousUrl}) => {
      archives.push({ id, record, signal, ...(previousUrl && { previousUrl }) });
      return 'https://video.example/archive.m3u8';
    } });
  return { document, starts, grids, moves, searches, archives, view };
}

for (const platform of ['Windows', 'Android']) {
  test(`usa o HLS.js e os codecs do MediaSource na grade ao vivo no ${platform}`, async t => {
    const hlsStub = `export default class Hls {
      static isSupported() { return true; }
      static Events = { ERROR: 'error', MANIFEST_PARSED: 'manifest' };
      on() {}
      loadSource(url) { this.url = url; }
      attachMedia(video) { video.dataset.testHlsSource = this.url; }
      destroy() {}
    }`;
    const hlsUrl = 'data:text/javascript,' + encodeURIComponent(hlsStub);
    const hooks = registerHooks({
      resolve(specifier, context, nextResolve) {
        return specifier === 'hls.js' ? { url: hlsUrl, shortCircuit: true } : nextResolve(specifier, context);
      },
    });
    t.after(() => hooks.deregister());
    await import('hls.js');
    const { document, starts } = setup(t, { useGrid: true, supportsHevc: true, supportsMediaSource: true,
      windowsChrome: platform === 'Windows', android: platform === 'Android' });
    await flush();
    document.querySelector('[data-camera-grid]').click();
    document.querySelector('[data-camera-select="site-1"]').click();
    document.querySelector('[data-camera-select="site-2"]').click();
    document.querySelector('[data-camera-open-grid]').click();
    await flush();

    assert.deepEqual(starts.map(({ codecs }) => codecs), [['h264'], ['h264']]);
    assert.deepEqual([...document.querySelectorAll('video')].map(video => video.dataset.testHlsSource),
      ['https://video.example/index.m3u8', 'https://video.example/index.m3u8']);
  });
}

test('usa o HLS nativo se a biblioteca de reprodução não carregar no Chrome', async t => {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'hls.js') throw new Error('Não foi possível carregar a biblioteca');
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { document } = setup(t, { windowsChrome: true });
  await flush();
  document.querySelector('[data-camera-open="site-1"]').click();
  await flush();

  assert.equal(document.querySelector('video').src, 'https://video.example/index.m3u8');
});

test('alterna SD e HD somente na câmera selecionada e preserva a qualidade ao abrir os controles', async t => {
  const { document, starts, grids } = setup(t, { useGrid: true, catalog: [
    { id: 'cam-1', label: 'Portão', supportsQuality: true },
    { id: 'cam-2', label: 'Pátio' },
  ] });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  document.querySelector('[data-camera-select="cam-1"]').click();
  document.querySelector('[data-camera-select="cam-2"]').click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const [first, second] = document.querySelectorAll('video');
  const quality = first.parentElement.querySelector('[data-camera-quality]');
  assert.ok(quality);
  assert.equal(second.parentElement.querySelector('[data-camera-quality]'), null);
  first.click();
  assert.equal(quality.hidden, true);
  loadVideoMetadata(first, 640, 360);
  assert.equal(quality.textContent, 'HD');
  assert.equal(quality.getAttribute('aria-label'), 'Mudar Portão · Canal 1 para HD');
  quality.click();
  await flush();
  assert.equal(quality.textContent, 'SD');
  assert.deepEqual(grids.at(-1).ids, ['cam-1']);
  assert.equal(grids.at(-1).quality, 'fhd');
  assert.equal(grids.at(-1).previousUrl, 'https://video.example/index.m3u8');
  quality.click();
  await flush();
  assert.equal(quality.textContent, 'HD');
  assert.equal(grids.at(-1).quality, 'sd');
  assert.deepEqual(starts.map(({ id, quality }) => [id, quality]),
    [['cam-1', undefined], ['cam-2', undefined], ['cam-1', 'fhd'], ['cam-1', 'sd']]);
  assert.equal(starts[1].signal.aborted, false);
  assert.equal(second.isConnected, true);
  second.click();
  second.parentElement.querySelector('[data-camera-dismiss]').click();
  document.querySelector('[data-camera-channel-controls]').click();
  await flush();
  assert.equal(document.querySelector('[data-camera-quality]').textContent, 'HD');
  assert.equal(starts.at(-1).quality, 'sd');
  assert.equal(starts.at(-1).previousUrl, 'https://video.example/index.m3u8');
});

test('exibe o botão de qualidade para a câmera individual que informa suporte', async t => {
  const { document, starts, archives } = setup(t, { catalog: [{ id: 'cam-1', label: 'Portão', supportsQuality: true }] });
  await flush();
  document.querySelector('[data-camera-open="cam-1"]').click();
  await flush();
  const button = document.querySelector('[data-camera-quality]');
  assert.ok(button && button.hidden);
  const video = document.querySelector('video');
  loadVideoMetadata(video, 1920, 1080);
  video.click();
  assert.equal(button.hidden, false);
  assert.equal(button.textContent, 'SD');
  button.click();
  await flush();
  assert.equal(starts.at(-1).quality, 'sd');
  assert.equal(button.textContent, 'HD');
  document.querySelector('[data-camera-recordings]').click();
  document.querySelector('[data-camera-day]').value = '2026-11-23';
  document.querySelector('[data-camera-search]').click();
  await flush();
  document.querySelector('[data-camera-recording]').click();
  await flush();
  assert.equal(button.hidden, true);
  assert.equal(archives.at(-1).previousUrl, 'https://video.example/index.m3u8');
  document.querySelector('[data-camera-live]').click();
  await flush();
  assert.equal(starts.at(-1).previousUrl, 'https://video.example/archive.m3u8');
  assert.equal(starts.at(-1).quality, 'sd');
  assert.equal(button.hidden, false);
});

test('recupera a qualidade anterior se o perfil escolhido ficar indisponível', async t => {
  const { document, starts } = setup(t, {
    catalog: [{ id: 'cam-1', label: 'Portão', supportsQuality: true }],
    startError: ({ quality }) => quality === 'sd' ? Object.assign(new Error('Ocupado'), { status: 429 }) : null,
  });
  await flush();
  document.querySelector('[data-camera-open="cam-1"]').click();
  await flush();
  const button = document.querySelector('[data-camera-quality]');
  const video = document.querySelector('video');
  loadVideoMetadata(video, 640, 360);
  video.click();
  button.click();
  await flush();
  assert.equal(button.textContent, 'SD');
  button.click();
  await flush();
  assert.deepEqual(starts.map(item => item.quality), [undefined, 'fhd', 'sd', 'fhd']);
  assert.equal(button.textContent, 'SD');
  assert.equal(button.disabled, false);
});

test('recupera a qualidade anterior se o vídeo novo falhar antes do primeiro quadro', async t => {
  const { document, starts } = setup(t, {
    catalog: [{ id: 'cam-1', label: 'Portão', supportsQuality: true }],
  });
  await flush();
  document.querySelector('[data-camera-open="cam-1"]').click();
  await flush();
  const button = document.querySelector('[data-camera-quality]');
  const video = document.querySelector('video');
  const { Event } = document.defaultView;
  loadVideoMetadata(video, 640, 360);
  video.click();
  button.click();
  await flush();
  video.dispatchEvent(new Event('playing'));
  button.click();
  await flush();
  assert.equal(button.textContent, 'HD');
  Object.defineProperty(video, 'error', { value: { code: 3 } });
  video.dispatchEvent(new Event('error'));
  await flush();
  assert.deepEqual(starts.map(item => item.quality), [undefined, 'fhd', 'sd', 'fhd']);
  assert.equal(button.textContent, 'SD');
});

test('o mais antes da grade cadastra pelo formulário da marca e atualiza a galeria', async t => {
  const catalog = [];
  const requests = [];
  const client = createChatClient({
    apiBaseUrl: 'https://example.com',
    tokenProvider: async () => 'test-session',
    fetchImpl: async (_, request) => {
      const { action, ...camera } = JSON.parse(request.body);
      if (action === 'list') return Response.json({ channels: catalog, enrollmentApps: ['icsee', 'yoosee'] });
      assert.equal(action, 'add-camera');
      requests.push(camera);
      for (const index of [1, 2, 3]) {
        catalog.push({ id: 'portao-' + index, label: camera.label + ' · Canal ' + index, cameraApp: camera.app,
          cameraGroup: 'portao-1', cameraLabel: camera.label });
      }
      return Response.json({ cameraId: 'portao-1' });
    },
  });
  const { document } = setup(t, { cameraList: client.listCameraChannels, addCamera: client.addCamera });
  await flush();
  const add = document.querySelector('[aria-label="Adicionar câmera"]');
  assert.ok(add && !add.hidden);
  assert.ok(add.nextElementSibling.matches('[data-camera-grid]'));
  add.click();
  const editor = document.querySelector('dialog[data-camera-enrollment]');
  const field = name => editor.querySelector(`[name="${name}"]`);
  field('app').value = 'icsee';
  field('app').dispatchEvent(new document.defaultView.Event('change'));
  assert.equal(field('username').value, '');
  assert.equal(field('username').placeholder, 'admin');
  assert.equal(field('password').type, 'password');
  assert.equal(field('channelCount'), null);
  field('label').value = 'Portão';
  field('cloudId').value = '987654';
  editor.querySelector('form').requestSubmit();
  await flush();
  await flush();
  assert.deepEqual(requests, [{ app: 'icsee', label: 'Portão', cloudId: '987654', username: 'admin', password: '' }]);
  assert.equal(editor.isConnected, false);
  assert.ok(document.querySelector('[data-camera-open="portao-1"]'));
  assert.ok(document.querySelector('[data-camera-open="portao-2"]'));
  assert.ok(document.querySelector('[data-camera-open="portao-3"]'));
});

test('pede confirmação pelo número de série antes de substituir uma câmera', async t => {
  let catalog = [{ id: 'portao', label: 'Câmera antiga' }];
  const requests = [];
  const replacementToken = 'b'.repeat(64);
  const client = createChatClient({
    apiBaseUrl: 'https://example.com', tokenProvider: async () => 'test-session',
    fetchImpl: async (_, request) => {
      const data = JSON.parse(request.body);
      if (data.action === 'list') return Response.json({ channels: catalog, enrollmentApps: ['icsee'] });
      assert.equal(data.action, 'add-camera');
      requests.push(data);
      if (!data.replacementToken) return Response.json({ replacementToken }, { status: 409 });
      catalog = [{ id: 'portao', label: data.label }];
      return Response.json({ cameraId: 'portao' });
    },
  });
  const { document } = setup(t, { accountKey: 'gestor', cameraList: client.listCameraChannels, addCamera: client.addCamera });
  await flush();
  document.querySelector('[data-camera-rename="portao"]').click();
  document.querySelector('[data-camera-name-input]').value = 'Apelido antigo';
  document.querySelector('[data-camera-name-form]').requestSubmit();
  document.querySelector('[aria-label="Adicionar câmera"]').click();
  const editor = document.querySelector('[data-camera-enrollment]');
  const field = name => editor.querySelector(`[name="${name}"]`);
  field('app').value = 'icsee';
  field('app').dispatchEvent(new document.defaultView.Event('change'));
  field('cloudId').value = 'ABC123';
  field('label').value = 'Câmera nova';
  field('username').value = 'operador';
  const form = editor.querySelector('form');
  const popup = () => document.querySelector('[data-camera-replacement]');
  form.requestSubmit();
  await flush();
  assert.equal(popup().querySelector('h2').textContent,
    'Quer cadastrar essa câmera com número de série ABC123 e deletar a existente?');
  popup().querySelector('button').click();
  await flush();
  assert.equal(popup(), null);
  assert.equal(requests.length, 1);
  assert.equal(field('label').value, 'Câmera nova');
  assert.equal(document.querySelector('.camera-group__title').textContent, 'Apelido antigo');
  form.requestSubmit();
  await flush();
  popup().querySelector('[type="submit"]').click();
  await flush();
  assert.equal(requests.length, 3);
  assert.equal(requests[2].username, 'operador');
  assert.deepEqual(requests[2], { ...requests[1], replacementToken });
  assert.equal(editor.isConnected, false);
  assert.equal(document.querySelector('.camera-group__title').textContent, 'Câmera nova');
});

test('seleciona câmeras Yoosee por data e repete somente os cadastros pendentes', async t => {
  const devices = [
    { deviceId: '9007199254740999', label: 'Fundos', addedAt: '2026-11-20T11:00:00Z' },
    { deviceId: '20', label: 'Entrada', addedAt: '2026-12-02T11:00:00Z' },
    { deviceId: '30', label: 'Garagem', addedAt: null },
  ];
  const requests = [];
  const catalog = [{ id: 'existente', label: 'Existente', addedAt: '2026-11-01T10:00:00Z' }];
  let unavailable = true;
  const client = createChatClient({
    apiBaseUrl: 'https://example.com',
    tokenProvider: async () => 'test-session',
    fetchImpl: async (_, request) => {
      const { action, deviceId } = JSON.parse(request.body);
      if (action === 'list') return Response.json({ channels: catalog, enrollmentApps: ['yoosee'] });
      if (action === 'list-yoosee-cameras') return Response.json({ cameras: devices });
      assert.equal(action, 'import-yoosee-camera');
      requests.push(deviceId);
      if (deviceId === devices[0].deviceId && unavailable) return new Response(null, { status: 422 });
      const device = devices.find(item => item.deviceId === deviceId);
      const id = 'camera-' + deviceId;
      catalog.push({ id, label: device.label, cameraApp: 'yoosee', addedAt: '2026-12-03T11:00:00Z' });
      return Response.json({ cameraId: id });
    },
  });
  const { document } = setup(t, { cameraList: client.listCameraChannels, addCamera: client.addCamera,
    listYooseeCameras: client.listYooseeCameras, importYooseeCamera: client.importYooseeCamera });
  await flush();
  document.querySelector('[data-camera-add]').click();
  const editor = document.querySelector('[data-camera-enrollment]');
  const app = editor.querySelector('[name="app"]');
  app.value = 'yoosee';
  app.dispatchEvent(new document.defaultView.Event('change'));
  assert.equal(editor.querySelector('[name="channelCount"]'), null);
  await flush();
  const choices = () => [...editor.querySelectorAll('[type="checkbox"]')];
  assert.deepEqual(choices().map(input => input.value), ['20', devices[0].deviceId, '30']);
  assert.match(choices()[0].parentElement.textContent, /Entrada.*02\/12\/2026/s);
  assert.match(choices()[2].parentElement.textContent, /Data indisponível/);
  const submit = editor.querySelector('[type="submit"]');
  assert.equal(submit.disabled, true);
  choices()[0].click();
  choices()[1].click();
  submit.click();
  await flush();
  assert.deepEqual(requests, ['20', devices[0].deviceId]);
  assert.deepEqual(choices().map(input => input.value), [devices[0].deviceId, '30']);
  assert.match(editor.querySelector('[role="alert"]').textContent, /Fundos/);
  unavailable = false;
  submit.click();
  await flush();
  assert.equal(editor.isConnected, false);
  assert.deepEqual(requests, ['20', devices[0].deviceId, devices[0].deviceId]);
  const headings = [...document.querySelectorAll('.camera-group__title')];
  assert.deepEqual(headings.map(item => item.textContent), ['Entrada', 'Fundos', 'Existente']);
  assert.match(headings[0].closest('.camera-group__heading').textContent, /Adicionada em 03\/12\/2026/);
});

test('confirma a exclusão da câmera pelo nome cadastrado e retira todos os seus canais', async t => {
  let catalog = [
    { id: 'obra-1', label: 'Obra · Canal 1', cameraGroup: 'obra-1' },
    { id: 'obra-2', label: 'Obra · Canal 2', cameraGroup: 'obra-1' },
    { id: 'entrada', label: 'Entrada' },
  ];
  const requests = [];
  const client = createChatClient({
    apiBaseUrl: 'https://example.com', tokenProvider: async () => 'test-session',
    fetchImpl: async (_, request) => {
      const payload = JSON.parse(request.body);
      if (payload.action === 'list') return Response.json({ channels: catalog, canDeleteCamera: true });
      requests.push(payload);
      catalog = catalog.filter(camera => camera.cameraGroup !== payload.cameraId);
      return Response.json({ deletedId: payload.cameraId });
    },
  });
  const { document } = setup(t, { accountKey: 'operador', cameraList: client.listCameraChannels, deleteCamera: client.deleteCamera });
  await flush();
  document.querySelector('[data-camera-rename="obra-1"]').click();
  document.querySelector('[data-camera-name-input]').value = 'Portão principal';
  document.querySelector('[data-camera-name-form]').requestSubmit();
  const open = () => document.querySelector('[data-camera-delete="obra-1"]').click();
  assert.equal(document.querySelector('[data-camera-select-group="obra-1"]').parentElement.nextElementSibling.dataset.cameraDelete, 'obra-1');
  open();
  const editor = () => document.querySelector('[data-camera-delete-form]');
  assert.equal(editor().querySelector('h2').textContent, 'Tem certeza que deseja deletar a câmera Portão principal do sistema?');
  editor().querySelector('button[type="button"]').click();
  assert.equal(editor(), null);
  assert.deepEqual(requests, []);
  assert.ok(document.querySelector('[data-camera-open="obra-2"]'));
  open();
  editor().requestSubmit();
  await flush();
  assert.deepEqual(requests, [{ action: 'delete-camera', cameraId: 'obra-1' }]);
  assert.equal(editor(), null);
  assert.equal(document.querySelector('[data-camera-open="obra-1"]'), null);
  assert.equal(document.querySelector('[data-camera-open="obra-2"]'), null);
  assert.ok(document.querySelector('[data-camera-open="entrada"]'));
});

test('cria, aplica, filtra e retira a tarja de uma câmera física com vários canais', async t => {
  const catalog = [
    { id: 'obra-1', label: 'Obra · canal 1', cameraGroup: 'obra-1' },
    { id: 'obra-2', label: 'Obra · canal 2', cameraGroup: 'obra-1' },
    { id: 'entrada', label: 'Entrada' },
  ];
  let tags = [];
  let connected = true;
  const client = createChatClient({
    apiBaseUrl: 'https://example.com',
    tokenProvider: async () => 'test-session',
    fetchImpl: async (url, request) => {
      assert.equal(new URL(url).pathname, '/api/portal-cameras');
      const payload = JSON.parse(request.body);
      if (payload.action === 'create-tag') tags = [{ id: 1, name: payload.name, cameraIds: [] }];
      else if (payload.action === 'assign-tag') {
        assert.equal(payload.tagId, 1);
        assert.equal(payload.cameraId, 'obra-1');
        if (!connected) return new Response(null, { status: 503 });
        tags = tags.map(tag => ({ ...tag, cameraIds: payload.assigned ? [payload.cameraId] : [] }));
      } else assert.equal(payload.action, 'list-tags');
      return Response.json({ tags });
    },
  });
  const tagService = {
    listTags: client.listCameraTags,
    createTag: client.createCameraTag,
    assignTag: client.assignCameraTag,
  };
  const { document } = setup(t, { catalog, tagService });
  const select = () => document.querySelector('[data-camera-tag-filter]');
  const visible = () => [...document.querySelectorAll('[data-camera-open]')].map(node => node.dataset.cameraOpen);
  await flush();
  assert.deepEqual(visible(), ['obra-1', 'obra-2', 'entrada']);
  document.querySelector('[data-camera-create-tag]').click();
  const create = document.querySelector('[data-camera-tag-editor] form');
  create.querySelector('input').value = '  Obras ativas  ';
  create.querySelector('button[type="submit"]').click();
  await flush();
  assert.equal(document.querySelector('[data-camera-tag-editor]'), null);
  assert.equal(select().options[1].textContent, 'Obras ativas');
  const pencil = document.querySelector('[data-camera-rename="obra-1"]');
  assert.equal(pencil.nextElementSibling.dataset.cameraTags, 'obra-1');
  pencil.nextElementSibling.click();
  const checkbox = document.querySelector('[data-camera-tag-editor] input[type="checkbox"]');
  checkbox.click();
  await flush();
  assert.equal(checkbox.checked, true);
  document.querySelector('[data-camera-tag-close]').click();
  assert.equal(document.querySelector('.camera-group [data-camera-tag-chip]').textContent, 'Obras ativas');
  select().value = '1';
  select().dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
  assert.deepEqual(visible(), ['obra-1', 'obra-2']);
  document.querySelector('[data-camera-grid]').click();
  assert.deepEqual(visible(), ['obra-1', 'obra-2']);
  document.querySelector('[data-camera-tag-clear]').click();
  document.querySelector('[data-camera-select="entrada"]').click();
  select().value = '1';
  select().dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
  assert.equal(document.querySelector('[data-camera-open-grid]').disabled, true, 'retira a seleção oculta da grade');
  document.querySelector('[data-camera-grid]').click();
  assert.deepEqual(visible(), ['obra-1', 'obra-2']);
  document.querySelector('[data-camera-tags="obra-1"]').click();
  const remove = document.querySelector('[data-camera-tag-editor] input[type="checkbox"]');
  connected = false;
  remove.click();
  await flush();
  assert.equal(remove.checked, true, 'restaura a escolha se a remoção falhar');
  assert.ok(document.querySelector('[data-camera-tag-editor] [role="alert"]').textContent);
  connected = true;
  remove.click();
  await flush();
  document.querySelector('[data-camera-tag-close]').click();
  assert.deepEqual(visible(), []);
  assert.match(document.querySelector('[data-camera-tag-empty]').textContent, /Nenhuma câmera/);
  document.querySelector('[data-camera-tag-clear]').click();
  assert.deepEqual(visible(), ['obra-1', 'obra-2', 'entrada']);
});

test('filtra pelo aplicativo e pela tarja sem separar os canais de uma câmera', async t => {
  const client = createChatClient({
    apiBaseUrl: 'https://example.com',
    tokenProvider: async () => 'test-session',
    fetchImpl: async () => Response.json({ channels: [
      { id: 'obra-1', label: 'Obra · canal 1', cameraGroup: 'obra-1', cameraApp: 'icsee' },
      { id: 'obra-2', label: 'Obra · canal 2', cameraGroup: 'obra-1', cameraApp: 'icsee' },
      { id: 'entrada', label: 'Entrada', cameraApp: 'yoosee' },
      { id: 'patio', label: 'Pátio', cameraApp: 'v380' },
      { id: 'sem-app', label: 'Sem aplicativo', cameraApp: 'desconhecido' },
    ] }),
  });
  const { document } = setup(t, {
    cameraList: client.listCameraChannels,
    tagService: {
      listTags: async () => [{ id: 1, name: 'Externas', cameraIds: ['obra-1', 'patio'] }],
      createTag: async () => {},
      assignTag: async () => {},
    },
  });
  const visible = () => [...document.querySelectorAll('[data-camera-open]')].map(node => node.dataset.cameraOpen);
  const totals = () => [...document.querySelectorAll('[data-camera-summary-count]')]
    .filter(node => !node.closest('[hidden]')).map(node => node.textContent);
  const select = (type, value) => {
    const control = document.querySelector(`[data-camera-${type}-filter]`);
    control.value = value;
    control.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
  };
  await flush();
  assert.deepEqual([...document.querySelector('[data-camera-app-filter]').options].map(option => option.value),
    ['', 'yoosee', 'icsee']);
  assert.deepEqual([...document.querySelectorAll('.camera-group__title + [data-camera-app]')]
    .map(node => node.textContent), ['icsee', 'yoosee', 'V380 Pro']);
  select('app', 'yoosee');
  assert.deepEqual(visible(), ['entrada']);
  assert.deepEqual(totals(), ['1', '1', '1', '0', '1']);
  select('tag', '1');
  assert.deepEqual(visible(), []);
  assert.deepEqual(totals(), ['0', '0', '0', '0', '0']);
  select('app', 'icsee');
  assert.deepEqual(visible(), ['obra-1', 'obra-2']);
  assert.deepEqual(totals(), ['1', '2', '1', '0', '1']);
  select('app', '');
  assert.deepEqual(visible(), ['obra-1', 'obra-2', 'patio']);
  assert.deepEqual(totals(), ['2', '3', '2', '0', '2']);
  select('tag', '');
  select('app', 'yoosee');
  document.querySelector('[data-camera-select-group="entrada"]').click();
  select('app', 'icsee');
  document.querySelector('[data-camera-select-group="obra-1"]').click();
  select('app', '');
  assert.deepEqual([...document.querySelectorAll('[data-camera-select]:checked')].map(node => node.dataset.cameraSelect),
    ['obra-1', 'obra-2', 'entrada']);
});

test('mantém a tarja recém-criada quando uma atualização antiga chega depois da criação', async t => {
  let finishRefresh;
  let refreshing = false;
  const tagService = {
    listTags: async () => refreshing ? new Promise(resolve => { finishRefresh = resolve; }) : [],
    createTag: async name => [{ id: 1, name, cameraIds: [] }],
    assignTag: async () => {},
  };
  const { document } = setup(t, { tagService });
  await flush();
  refreshing = true;
  document.querySelector('[data-camera-tab="cameras"]').click();
  document.querySelector('[data-camera-create-tag]').click();
  const modal = document.querySelector('[data-camera-tag-editor]');
  modal.querySelector('input').value = 'Portão';
  modal.querySelector('[type="submit"]').click();
  await flush();
  finishRefresh([]);
  await flush();
  assert.equal(document.querySelector('[data-camera-tag-filter] option[value="1"]').textContent, 'Portão');
});

test('atualiza as opções quando a mesma conta cria uma tarja em outro dispositivo com o editor aberto', async t => {
  let tags = [];
  const timerControl = { cleared: [] };
  const tagService = {
    listTags: async () => tags,
    createTag: async () => {},
    assignTag: async () => {},
  };
  const { document } = setup(t, { tagService, timerControl });
  Object.defineProperty(document, 'hidden', { value: false });
  await flush();
  document.querySelector('[data-camera-tags="site-1"]').click();
  const modal = document.querySelector('[data-camera-tag-editor]');
  assert.equal(modal.querySelector('input'), null);
  tags = [{ id: 2, name: 'Entrada', cameraIds: ['site-1'] }];
  timerControl.callback();
  await flush();
  assert.equal(modal.querySelector('label').textContent, 'Entrada');
  assert.equal(modal.querySelector('input').checked, true);
});

test('uma atualização de tarjas que termina depois da troca de aba mantém o foco no visual', async t => {
  const visual = { id: 'a'.repeat(32), name: 'Entrada', cameraIds: ['site-1'], cameraRevision: 0 };
  let finishRefresh;
  let refreshing = false;
  const tagService = {
    listTags: async () => refreshing ? new Promise(resolve => { finishRefresh = resolve; }) : [],
    createTag: async () => {},
    assignTag: async () => {},
  };
  const { document } = setup(t, { tagService, visualService: { listVisuals: async () => [visual] } });
  await flush();
  refreshing = true;
  document.querySelector('[data-camera-tab="cameras"]').click();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  const button = document.querySelector('[data-camera-visual-open]');
  button.focus();
  finishRefresh([{ id: 1, name: 'Entrada', cameraIds: ['site-1'] }]);
  await flush();
  assert.equal(document.activeElement, button);
});

test('seleciona as câmeras do visual, mantém a ordem e sincroniza a edição no mesmo registro', async t => {
  const original = { id: 'a'.repeat(32), name: 'Portão', cameraRevision: 2, cameraIds: ['site-4', 'site-2', 'site-1'] };
  let saved = original;
  const writes = [];
  const service = {
    listVisuals: async () => [saved],
    editVisualCameras: async (edit, { signal }) => {
      assert.ok(signal);
      writes.push(edit);
      saved = { ...saved, name: 'Portão principal', cameraRevision: 3, cameraIds: edit.cameraIds };
      return saved;
    },
  };
  const first = setup(t, { accountKey: 'conta', visualService: service });
  await flush();
  first.document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  const openEdit = () => first.document.querySelector('[data-camera-visual-edit="0"]').click();
  const toggle = id => first.document.querySelector(`[data-camera-select="${id}"]`).click();
  const checked = () => [...first.document.querySelectorAll('[data-camera-select]:checked')].map(input => input.dataset.cameraSelect);
  openEdit();
  assert.deepEqual(checked(), ['site-1', 'site-2', 'site-4']);
  const preview = first.document.querySelector('[data-camera-open="site-2"]');
  assert.match(preview.getAttribute('aria-label'), /^Desmarcar/);
  preview.focus();
  preview.click();
  assert.equal(first.document.activeElement.dataset.cameraOpen, 'site-2');
  assert.equal(first.document.activeElement.getAttribute('aria-pressed'), 'false');
  first.document.querySelector('[data-camera-create-cancel]').click();
  assert.deepEqual(writes, []);
  assert.equal(first.document.activeElement.dataset.cameraVisualEdit, '0');
  openEdit();
  assert.deepEqual(checked(), ['site-1', 'site-2', 'site-4']);
  toggle('site-2');
  toggle('site-8');
  first.document.querySelector('[data-camera-open-grid]').click();
  await flush();
  assert.deepEqual(writes, [{
    id: original.id, cameraRevision: 2, cameraIds: ['site-4', 'site-1', 'site-8'], previousCameraIds: original.cameraIds,
  }]);
  assert.equal(first.document.querySelector('.camera-visual-card__name').textContent, 'Portão principal');
  assert.equal(first.document.querySelector('.camera-visual-card__count').textContent, '3 câmeras');
  const second = setup(t, { accountKey: 'conta', visualService: service, useGrid: true });
  await flush();
  second.document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  second.document.querySelector('[data-camera-visual-open="0"]').click();
  assert.deepEqual(second.grids[0].ids, ['site-4', 'site-1', 'site-8']);
});

test('mostra câmera indisponível na edição e mantém seleção e comparação ao tentar salvar novamente', async t => {
  const visual = { id: 'b'.repeat(32), name: 'Visual', cameraIds: ['missing-camera', 'site-1'] };
  const writes = [];
  const { document } = setup(t, { accountKey: 'conta', visualService: {
    listVisuals: async () => [visual],
    editVisualCameras: async edit => {
      writes.push(edit);
      if (writes.length === 1) throw new Error('Sem conexão');
      throw Object.assign(new Error('conflito'), { status: 409 });
    },
  } });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  document.querySelector('[data-camera-visual-edit]').click();
  const input = () => document.querySelector('[data-camera-select="missing-camera"]');
  assert.equal(input().checked, true);
  assert.match(input().getAttribute('aria-label'), /Indisponível 1/i);
  input().click();
  document.querySelector('[data-camera-select="site-1"]').click();
  assert.equal(document.querySelector('[data-camera-open-grid]').disabled, true);
  document.querySelector('[data-camera-select="site-3"]').click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  assert.match(document.querySelector('.cameras-list > [role="status"]').textContent, /Tente novamente/);
  assert.equal(document.querySelector('[data-camera-select="site-3"]').checked, true);
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  assert.deepEqual(writes[0], { id: visual.id, cameraRevision: 0, previousCameraIds: visual.cameraIds, cameraIds: ['site-3'] });
  assert.deepEqual(writes[1], writes[0]);
  assert.match(document.querySelector('.cameras-list > [role="status"]').textContent, /outro aparelho/);
  assert.equal(input().checked, false);
});

test('mantém no rascunho uma câmera nova que some do catálogo antes de salvar', async t => {
  const visual = { id: 'a'.repeat(32), name: 'Visual', cameraRevision: 0, cameraIds: ['site-1'] };
  const first = { id: 'site-1', label: 'Obra 1' };
  const second = { id: 'site-2', label: 'Obra 2' };
  let catalog = [first, second];
  const timerControl = { cleared: [] };
  const writes = [];
  const { document } = setup(t, { accountKey: 'conta', cameraList: async () => catalog, timerControl, visualService: {
    listVisuals: async () => [visual],
    editVisualCameras: async edit => { writes.push(edit); return visual; },
  } });
  Object.defineProperty(document, 'hidden', { value: false });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  document.querySelector('[data-camera-visual-edit]').click();
  const input = () => document.querySelector('[data-camera-select="site-2"]');
  input().click();
  catalog = [first];
  timerControl.callback();
  await flush();
  assert.equal(input().checked, true);
  assert.equal(document.querySelector('[data-camera-open-grid]').disabled, true);
  assert.equal(writes.length, 0);
  input().click();
  assert.equal(document.querySelector('[data-camera-open-grid]').disabled, false);
});

test('importa o visual do aparelho de origem e o exibe em outro sem armazenamento compartilhado', async t => {
  const key = 'energetico:camera-visual:v1:conta';
  const localVisual = { name: 'Portão e pátio', cameraIds: ['site-4', 'site-2'] };
  const imported = { ...localVisual, id: 'a'.repeat(64) };
  const alreadyShared = { id: 'b'.repeat(32), name: 'Obra', cameraIds: ['site-1'] };
  let online = false;
  let saved = [];
  let imports = 0;
  const visualService = {
    listVisuals: async () => [...saved, alreadyShared],
    importVisual: async (visual, options) => {
      imports++;
      assert.deepEqual(visual, { ...localVisual, occurrence: 0 });
      assert.ok(options.signal);
      if (!online) throw new Error('Sem conexão');
      saved = [imported];
      return imported;
    },
  };
  const origin = setup(t, { accountKey: 'conta', visualService });
  const storage = origin.document.defaultView.localStorage;
  storage.setItem(key, JSON.stringify([localVisual]));
  await flush();
  assert.equal(imports, 1);
  assert.ok(storage.getItem(key), 'preserva o visual se a importação falhar');
  online = true;
  origin.document.querySelector('[data-camera-tab="visuals"]').click();
  assert.deepEqual([...origin.document.querySelectorAll('[data-camera-visual-card] strong')].map(node => node.textContent),
    [alreadyShared.name, localVisual.name]);
  await flush();
  assert.equal(imports, 2);
  assert.equal(storage.getItem(key), null);
  const destination = setup(t, { accountKey: 'conta', visualService, useGrid: true });
  await flush();
  destination.document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  assert.equal(destination.document.querySelector('[data-camera-visual-card] strong')?.textContent, localVisual.name);
  destination.document.querySelector('[data-camera-visual-open]').click();
  assert.deepEqual(destination.grids[0].ids, localVisual.cameraIds);
  assert.equal(imports, 2);
});

test('conta câmeras sem confirmação como on-line e só sinaliza grupos confirmados off-line', async t => {
  const timerControl = { cleared: [] };
  let offlineCount = 0;
  let entradaStatus = 'unknown';
  const { document } = setup(t, { timerControl, cameraList: async () => [
    { id: 'portao', label: 'Portão', addedAt: '2026-12-03', status: offlineCount === 2 ? 'offline' : 'online' },
    { id: 'obra-1', label: 'Obra · canal 1', cameraGroup: 'obra-1', addedAt: '2026-12-02', status: offlineCount ? 'offline' : 'online' },
    { id: 'obra-2', label: 'Obra · canal 2', cameraGroup: 'obra-1', status: offlineCount ? 'offline' : 'online' },
    { id: 'patio-1', label: 'Pátio · canal 1', cameraGroup: 'patio-1', status: 'offline' },
    { id: 'patio-2', label: 'Pátio · canal 2', cameraGroup: 'patio-1', status: offlineCount === 2 ? 'unknown' : 'online' },
    { id: 'entrada', label: 'Entrada', status: entradaStatus },
  ] });
  const tab = name => document.querySelector(`[data-camera-tab="${name}"]`);
  const visibleTabs = () => [...document.querySelectorAll('[data-camera-tab]:not([hidden])')].map(node => node.textContent);
  const visibleChannels = () => [...document.querySelectorAll('[data-camera-open]')].map(node => node.dataset.cameraOpen);
  const summary = () => document.querySelector('[data-camera-summary]');
  const totals = () => [...summary().querySelectorAll('[data-camera-summary-count]')]
    .filter(node => !node.closest('[hidden]')).map(node => node.textContent);
  assert.deepEqual(visibleTabs(), ['Câmeras', 'Visuais']);
  assert.ok(summary()?.hidden);
  await flush();
  assert.deepEqual(visibleTabs(), ['Câmeras', 'Visuais']);
  assert.equal(summary().hidden, false);
  assert.deepEqual(totals(), ['4', '6', '4', '0', '4']);
  Object.defineProperty(document, 'hidden', { value: false });

  tab('visuals').click();
  assert.equal(summary().hidden, true);
  offlineCount = 2;
  timerControl.callback();
  await flush();
  assert.deepEqual(visibleTabs(), ['Câmeras', 'Visuais', 'INATIVAS (2)']);
  assert.equal(tab('visuals').getAttribute('aria-selected'), 'true');
  tab('cameras').click();
  assert.deepEqual(visibleChannels(), ['patio-1', 'patio-2', 'entrada', 'portao', 'obra-1', 'obra-2']);
  assert.deepEqual(totals(), ['4', '6', '2', '2', '4']);
  const grid = document.querySelector('[data-camera-grid]');
  grid.click();
  assert.deepEqual(visibleChannels(), ['patio-1', 'patio-2', 'entrada', 'portao', 'obra-1', 'obra-2']);
  grid.click();

  tab('inactive').click();
  assert.equal(document.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby'), tab('inactive').id);
  assert.deepEqual(visibleChannels(), ['portao', 'obra-1', 'obra-2']);
  assert.deepEqual(totals(), ['4', '6', '2', '2', '4']);
  assert.equal(document.querySelectorAll('.camera-group').length, 2);
  document.querySelector('[data-camera-rename="portao"]').focus();
  offlineCount = 1;
  timerControl.callback();
  await flush();
  assert.deepEqual(visibleTabs(), ['Câmeras', 'Visuais', 'INATIVAS (1)']);
  assert.deepEqual(visibleChannels(), ['obra-1', 'obra-2']);
  assert.deepEqual(totals(), ['4', '6', '3', '1', '4']);
  assert.equal(document.activeElement, tab('inactive'));
  tab('cameras').click();
  assert.deepEqual(visibleChannels(), ['portao', 'patio-1', 'patio-2', 'entrada', 'obra-1', 'obra-2']);
  tab('inactive').click();
  tab('inactive').focus();

  offlineCount = 0;
  entradaStatus = 'online';
  timerControl.callback();
  await flush();
  assert.deepEqual(visibleTabs(), ['Câmeras', 'Visuais']);
  assert.equal(tab('cameras').getAttribute('aria-selected'), 'true');
  assert.equal(document.activeElement, tab('cameras'));
  assert.deepEqual(visibleChannels(), ['portao', 'obra-1', 'obra-2', 'patio-1', 'patio-2', 'entrada']);
  assert.deepEqual(totals(), ['4', '6', '4', '0', '4']);
});

test('exibe tarja off-line e a data local da última conexão', async t => {
  const { document } = setup(t, { cameraList: async () => [{ id: 'cam-1', label: 'Obra', status: 'offline',
    lastOnlineAt: '2026-11-24T12:00:00Z' }] });
  await flush();
  document.querySelector('[data-camera-tab="inactive"]').click();
  const ribbon = document.querySelector('[data-camera-status]');
  assert.equal(ribbon.textContent, 'OFF-LINE');
  assert.match(document.querySelector('.camera-card__last-online').textContent, /Última vez on-line:/i);
  assert.match(document.querySelector('.camera-card__last-online').textContent, /24\/11\/2026/);
  assert.match(document.querySelector('[data-camera-open="cam-1"]').getAttribute('aria-label'), /Última vez on-line:.*24\/11\/2026/i);
});

test('status desconhecido sem histórico não mostra uma última conexão inventada', async t => {
  const { document } = setup(t, { cameraList: async () => [{ id: 'cam-1', label: 'Obra', status: 'unknown',
    lastOnlineAt: null }] });
  await flush();
  assert.equal(document.querySelector('[data-camera-status]'), null);
  assert.equal(document.querySelector('.camera-card__last-online'), null);
  assert.equal(document.querySelector('.camera-card__wifi').getAttribute('aria-label'), 'Status desconhecido');
});

test('câmera off-line sem horário conhecido informa que ainda não há histórico', async t => {
  const { document } = setup(t, { cameraList: async () => [{ id: 'cam-1', label: 'Obra', status: 'offline',
    lastOnlineAt: null }] });
  await flush();
  document.querySelector('[data-camera-tab="inactive"]').click();
  assert.equal(document.querySelector('[data-camera-status]').textContent, 'OFF-LINE');
  assert.equal(document.querySelector('.camera-card__last-online').textContent, 'Sem registro de conexão');
  assert.match(document.querySelector('[data-camera-open="cam-1"]').getAttribute('aria-label'), /Sem registro de conexão/i);
});

test('o visual salvo mantém canais lentos em conexão enquanto espera pela playlist', async t => {
  let releaseStreams;
  const pending = new Promise(resolve => { releaseStreams = resolve; });
  const ids = ['cam-1', 'cam-2', 'cam-3'];
  const { document, grids, starts } = setup(t, { accountKey: 'conta', useGrid: true,
    catalog: [
      { id: 'cam-1', label: 'Portão', cameraGroup: 'cam-1', status: 'offline' },
      { id: 'cam-2', label: 'Pátio', cameraGroup: 'cam-1', status: 'online' },
      { id: 'cam-3', label: 'Outra câmera', status: 'unknown' },
    ],
    waitForStart: id => id === 'cam-2' ? undefined : pending,
  });
  const { defaultView: window } = document;
  window.localStorage.setItem('energetico:camera-visual:v1:conta',
    JSON.stringify([{ name: 'Visual 1', cameraIds: ids }]));
  await flush();
  const timers = new Map();
  let nextTimer = 0;
  window.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  window.clearTimeout = id => timers.delete(id);
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open]').click();
  await flush();

  const videos = ids.map(id => document.querySelector(`[data-camera-video="${id}"]`));
  const notices = videos.map(video => video.parentElement.querySelector('.cameras-player__status'));
  const header = document.querySelector('.cameras-player__live-state');
  videos[1].dispatchEvent(new window.Event('playing'));
  assert.equal(header.textContent, '1/3 ao vivo');
  for (const [id, { callback, delay }] of timers) {
    if (delay > 90_000) continue;
    timers.delete(id);
    callback();
  }
  assert.deepEqual(notices.map(notice => notice.textContent), ['Conectando…', '', 'Conectando…']);
  assert.deepEqual(notices.map(notice => notice.dataset.loading), ['true', 'false', 'true']);

  releaseStreams();
  await flush();
  assert.ok(videos.every(video => video.src));
  for (const video of [videos[0], videos[2]]) video.dispatchEvent(new window.Event('playing'));
  assert.equal(header.textContent, 'AO VIVO');
  assert.ok(notices.every(notice => notice.textContent === ''));
  assert.equal(grids.length, 1);
  assert.ok(starts.every(({ signal }) => !signal.aborted));
});

test('identifica um canal sem sinal quando outro canal da câmera está on-line, mesmo fora do visual', async t => {
  const { document } = setup(t, { accountKey: 'conta',
    catalog: [
      { id: 'cam-1', label: 'Portão', cameraGroup: 'cam-1', status: 'offline' },
      { id: 'cam-2', label: 'Pátio', cameraGroup: 'cam-1', status: 'online' },
      { id: 'cam-3', label: 'Outra câmera', status: 'offline' },
    ],
    startError: ({ id }) => id !== 'cam-2' ? new Error('Não foi possível abrir o canal') : null,
  });
  document.defaultView.localStorage.setItem('energetico:camera-visual:v1:conta',
    JSON.stringify([{ name: 'Visual 1', cameraIds: ['cam-1', 'cam-3'] }]));
  await flush();

  const open = document.querySelector('[data-camera-open="cam-1"]');
  assert.equal(open.querySelector('[data-camera-status]').textContent, 'Canal sem sinal');
  assert.match(open.getAttribute('aria-label'), /canal sem sinal/i);
  open.click();
  await flush();
  const header = document.querySelector('.cameras-player__live-state');
  assert.equal(header.textContent, 'Canal sem sinal');
  assert.equal(header.dataset.state, 'group');
  document.querySelector('[data-camera-player-back]').click();

  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open]').click();
  await flush();
  const statuses = [...document.querySelectorAll('.cameras-player__status')];
  assert.deepEqual(statuses.map(status => status.textContent), ['Canal sem sinal']);
  assert.deepEqual(statuses.map(status => status.hasAttribute('data-offline')), [false]);
  assert.equal(statuses[0].closest('.cameras-player__tile').querySelector('[data-camera-dismiss]').hidden, false);
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'Canal sem sinal');
});

test('o vídeo de um canal atualiza o estado da câmera mesmo durante uma interrupção breve', async t => {
  const timerControl = { cleared: [] };
  let cameraStatus = 'online';
  const { document } = setup(t, { accountKey: 'conta', timerControl, cameraList: async () => [
    { id: 'cam-1', label: 'Portão', cameraGroup: 'cam-1', status: 'offline' },
    { id: 'cam-2', label: 'Pátio', cameraGroup: 'cam-1', status: cameraStatus },
    { id: 'cam-3', label: 'Outra câmera', status: 'online' },
  ], startError: ({ id }) => id === 'cam-1' ? new Error('Não foi possível abrir o canal') : null });
  const { defaultView: window } = document;
  Object.defineProperty(document, 'hidden', { value: false });
  window.localStorage.setItem('energetico:camera-visual:v1:conta',
    JSON.stringify([{ name: 'Visual 1', cameraIds: ['cam-1', 'cam-2', 'cam-3'] }]));
  await flush();
  const timers = new Map();
  let nextTimer = 0;
  window.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  window.clearTimeout = id => timers.delete(id);
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open]').click();
  await flush();
  cameraStatus = 'offline';
  timerControl.callback();
  await flush();

  const [first, second, other] = document.querySelectorAll('[data-camera-video]');
  const firstStatus = first.closest('.cameras-player__tile').querySelector('.cameras-player__status');
  assert.equal(firstStatus.textContent, 'OFF-LINE');
  other.dispatchEvent(new window.Event('playing'));
  assert.equal(firstStatus.textContent, 'OFF-LINE');
  second.dispatchEvent(new window.Event('playing'));
  assert.equal(firstStatus.textContent, 'Canal sem sinal');
  assert.equal(firstStatus.hasAttribute('data-offline'), false);
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, '2/3 ao vivo');

  second.dispatchEvent(new window.Event('waiting'));
  const elapse = duration => {
    const [id, timer] = [...timers].find(([, { delay }]) => delay === duration);
    timers.delete(id);
    timer.callback();
  };
  elapse(2_000);
  assert.equal(firstStatus.textContent, 'Canal sem sinal');
  elapse(45_000);
  assert.equal(firstStatus.textContent, 'Canal sem sinal');
  second.dispatchEvent(new window.Event('playing'));
  assert.equal(firstStatus.textContent, 'Canal sem sinal');

  assert.equal(document.querySelector('[data-camera-channel-controls]').hidden, true);
  assert.equal(first.getAttribute('aria-keyshortcuts'), 'Enter');
  first.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  const back = document.querySelector('[data-camera-player-back]');
  assert.equal(back.hidden, true);
  first.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  assert.equal(first.parentElement.dataset.focused, 'false');
  assert.equal(back.hidden, false);
  back.click();
  document.querySelector('[data-camera-tab="cameras"]').click();
  document.querySelector('[data-camera-open="cam-1"]').click();
  await flush();
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'Canal sem sinal');
});

test('atualiza a lista e o visual quando vence a evidência de um canal fora da tela', async t => {
  const timerControl = { cleared: [] };
  const { document } = setup(t, { timerControl, catalog: [
    { id: 'cam-1', label: 'Portão', cameraGroup: 'cam-1', status: 'offline' },
    { id: 'cam-2', label: 'Pátio', cameraGroup: 'cam-1', status: 'offline' },
  ], startError: ({ id }) => id === 'cam-1' ? new Error('Não foi possível abrir o canal') : null });
  const { defaultView: window } = document;
  Object.defineProperty(document, 'hidden', { value: false });
  let now = 120_000;
  window.Date.now = () => now;
  await flush();
  const inactiveTab = document.querySelector('[data-camera-tab="inactive"]');
  const cameraTab = document.querySelector('[data-camera-tab="cameras"]');
  inactiveTab.click();
  document.querySelector('[data-camera-open="cam-2"]').click();
  document.querySelector('[data-camera-video="cam-2"]').dispatchEvent(new window.Event('playing'));
  document.querySelector('[data-camera-dismiss]').click();

  const cardStatus = () => document.querySelector('[data-camera-open="cam-1"] [data-camera-status]').textContent;
  const statusTotals = () => [...document.querySelectorAll('[data-camera-summary-count]')]
    .slice(2).filter(node => !node.closest('[hidden]')).map(node => node.textContent);
  assert.equal(inactiveTab.hidden, true);
  assert.equal(cameraTab.getAttribute('aria-selected'), 'true');
  assert.equal(cardStatus(), 'Canal sem sinal');
  assert.deepEqual(statusTotals(), ['1', '0', '1']);
  assert.equal(document.activeElement.dataset.cameraOpen, 'cam-2');
  now += 60_001;
  timerControl.callback();
  await flush();
  assert.equal(inactiveTab.textContent, 'INATIVAS (1)');
  assert.equal(document.activeElement.dataset.cameraOpen, 'cam-2');
  assert.equal(cardStatus(), 'OFF-LINE');
  inactiveTab.click();
  assert.equal(cardStatus(), 'OFF-LINE');
  assert.deepEqual(statusTotals(), ['0', '1', '1']);

  cameraTab.click();
  document.querySelector('[data-camera-grid]').click();
  document.querySelector('[data-camera-select="cam-1"]').click();
  document.querySelector('[data-camera-select="cam-2"]').click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const second = document.querySelector('[data-camera-video="cam-2"]');
  second.dispatchEvent(new window.Event('playing'));
  const header = document.querySelector('.cameras-player__live-state');
  now += 60_001;
  timerControl.callback();
  assert.equal(header.textContent, '1/2 ao vivo');
  assert.equal(document.querySelector('.cameras-player__status').textContent, 'Canal sem sinal');
  second.closest('.cameras-player__tile').querySelector('[data-camera-dismiss]').click();
  assert.equal(header.textContent, 'Canal sem sinal');
  now += 60_001;
  timerControl.callback();
  assert.equal(header.textContent, 'OFF-LINE');
});

test('uma câmera registrada on-line sem vídeo só aparece off-line após a confirmação do catálogo', async t => {
  const timerControl = { cleared: [] };
  let cameraStatus = 'online';
  const { document, starts } = setup(t, { timerControl,
    cameraList: async () => [{ id: 'cam-1', label: 'Câmera 2rp6', status: cameraStatus }],
  });
  const { defaultView: window } = document;
  Object.defineProperty(document, 'hidden', { value: false });
  await flush();
  const timers = new Map();
  let nextTimer = 0;
  window.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  window.clearTimeout = id => timers.delete(id);
  document.querySelector('[data-camera-open="cam-1"]').click();
  await flush();
  const video = document.querySelector('[data-camera-video="cam-1"]');
  const notice = document.querySelector('.cameras-player__status');
  const header = document.querySelector('.cameras-player__live-state');
  const [, deadline] = [...timers].find(([, { delay }]) => delay === 45_000);
  deadline.callback();
  assert.equal(notice.textContent, 'Sem vídeo');
  assert.equal(notice.hasAttribute('data-offline'), false);
  assert.equal(header.textContent, 'Sem vídeo');

  for (const [status, label] of [['offline', 'OFF-LINE'], ['unknown', 'Sem vídeo'], ['online', 'Sem vídeo']]) {
    cameraStatus = status;
    timerControl.callback();
    await flush();
    assert.equal(notice.textContent, label);
    assert.equal(header.textContent, label);
    assert.equal(notice.hasAttribute('data-offline'), status === 'offline');
  }
  assert.equal(document.querySelector('[data-camera-video="cam-1"]'), video);
  assert.equal(starts.length, 1);
  video.dispatchEvent(new window.Event('playing'));
  assert.equal(notice.textContent, '');
  assert.equal(header.textContent, 'AO VIVO');
});

test('oculta câmeras off-line e ao vivo sem reabrir os outros vídeos ou editar o visual salvo', async t => {
  const ids = ['site-1', 'site-2', 'site-3'];
  const timerControl = { cleared: [] };
  let cameraStatus = 'online';
  const { document, starts, grids, view } = setup(t, { useGrid: true, accountKey: 'conta', timerControl,
    cameraList: async () => ids.map((id, index) => ({ id, label: `Obra ${index + 1}`, status: index === 0 ? cameraStatus : 'online' })),
  });
  const { defaultView: window } = document;
  Object.defineProperty(document, 'hidden', { value: false });
  window.localStorage.setItem('energetico:camera-visual:v1:conta', JSON.stringify([{ name: 'Visual 1', cameraIds: ids }]));
  await flush();
  const timers = new Map();
  let nextTimer = 0;
  window.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  window.clearTimeout = id => timers.delete(id);
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open]').click();
  await flush();
  cameraStatus = 'offline';
  timerControl.callback();
  await flush();
  const [offline, ...remaining] = document.querySelectorAll('[data-camera-video]');
  assert.equal(document.querySelectorAll('[data-camera-dismiss]:not([hidden])').length, 3);
  for (const video of remaining) video.dispatchEvent(new window.Event('playing'));
  const [id, deadline] = [...timers].find(([, { delay }]) => delay === 45_000);
  timers.delete(id);
  deadline.callback();
  const tile = offline.closest('.cameras-player__tile');
  const status = tile.querySelector('.cameras-player__status');
  assert.equal(status.textContent, 'OFF-LINE');
  assert.equal(status.dataset.loading, 'false');
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, '2/3 ao vivo');

  offline.click(); offline.click();
  const dismiss = tile.querySelector('[data-camera-dismiss]');
  assert.equal(dismiss.hidden, false);
  assert.equal(dismiss.getAttribute('aria-label'), 'Ocultar Obra 1 · Canal 1 desta visualização');
  dismiss.click();
  assert.equal(starts[0].signal.aborted, true);
  assert.ok(starts.slice(1).every(({ signal }) => !signal.aborted));
  assert.equal(grids.length, 1);
  assert.deepEqual([...document.querySelectorAll('[data-camera-video]')], remaining);
  assert.equal(document.querySelector('.cameras-player__grid').dataset.count, '2');
  assert.equal(document.querySelector('.cameras-player__stage').dataset.focused, 'false');
  assert.equal(document.querySelector('.cameras-player__title').textContent, 'Visual 1');
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');

  const [live, stillPlaying] = remaining;
  live.click(); live.click();
  const dismissLive = live.closest('.cameras-player__tile').querySelector('[data-camera-dismiss]');
  assert.equal(dismissLive.hidden, false);
  dismissLive.click();
  assert.equal(starts[1].signal.aborted, true);
  assert.equal(starts[2].signal.aborted, false);
  assert.equal(starts.length, 3);
  assert.deepEqual([...document.querySelectorAll('[data-camera-video]')], [stillPlaying]);
  assert.equal(document.querySelector('.cameras-player__grid').dataset.count, '1');
  assert.equal(document.querySelector('.cameras-player__stage').dataset.focused, 'false');
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');

  window.dispatchEvent(new window.Event('pagehide'));
  view.resume();
  assert.deepEqual(starts.slice(3).map(({ id }) => id), ['site-3']);
  const controls = document.querySelector('[data-camera-channel-controls]');
  assert.equal(controls.hidden, false);
  controls.click();
  document.querySelector('[data-camera-visual-save-no]').click();
  assert.equal(document.querySelector('[data-camera-video]').dataset.cameraVideo, 'site-3');
  assert.ok(document.querySelector('[data-camera-recordings]'));
  document.querySelector('[data-camera-dismiss]').click();
  document.querySelector('[data-camera-visual-open]').click();
  assert.deepEqual([...document.querySelectorAll('[data-camera-video]')].map(video => video.dataset.cameraVideo), ids.slice(1));
});

test('exibe Sem vídeo quando a abertura não entrega imagem e retira o aviso ao recuperar', async t => {
  const { document } = setup(t);
  await flush();
  const { defaultView: window } = document;
  const timers = new Map();
  let nextTimer = 0;
  window.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  window.clearTimeout = id => timers.delete(id);
  const open = document.querySelector('[data-camera-open]');
  open.click();
  await flush();
  const video = document.querySelector('[data-camera-video]');
  const status = document.querySelector('.cameras-player__status');
  const dismiss = document.querySelector('[data-camera-dismiss]');
  const elapseDeadline = () => {
    const [id, timer] = [...timers].find(([, { delay }]) => delay === 45_000);
    timers.delete(id);
    timer.callback();
  };
  assert.equal(status.dataset.loading, 'true');
  elapseDeadline();
  assert.equal(status.textContent, 'Sem vídeo');
  assert.equal(status.hasAttribute('data-offline'), false);
  assert.equal(status.dataset.loading, 'false');
  assert.equal(dismiss.hidden, false);
  dismiss.focus();
  video.dispatchEvent(new window.Event('playing'));
  assert.equal(status.textContent, '');
  assert.equal(dismiss.hidden, false);
  assert.equal(document.activeElement, dismiss);
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');

  dismiss.click();
  assert.equal(document.querySelector('.cameras-player'), null);
  assert.equal(document.activeElement, document.querySelector('[data-camera-open]'));
});

test('atualiza status a cada minuto enquanto a lista está aberta e cancela ao fechar', async t => {
  const timerControl = { cleared: [] };
  let reads = 0;
  const { document, view } = setup(t, { timerControl, cameraList: async () => {
    reads++;
    return [{ id: 'cam-1', label: 'Obra', status: reads === 1 ? 'online' : 'offline',
      lastOnlineAt: '2026-11-24T12:00:00Z' }];
  } });
  await flush();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  assert.equal(timerControl.delay, 60_000);
  await timerControl.callback();
  await flush();
  assert.equal(reads, 2);
  document.querySelector('[data-camera-tab="inactive"]').click();
  assert.equal(document.querySelector('[data-camera-status]').textContent, 'OFF-LINE');
  view.close();
  assert.deepEqual(timerControl.cleared, [41]);
  await timerControl.callback();
  assert.equal(reads, 2);
});

test('mantém o foco no lápis de um visual ao atualizar o status das câmeras', async t => {
  const timerControl = { cleared: [] };
  let reads = 0;
  const { document } = setup(t, { accountKey: 'conta', timerControl, cameraList: async () => [
    { id: 'cam-1', label: 'Obra', status: ++reads === 1 ? 'online' : 'offline' },
  ] });
  document.defaultView.localStorage.setItem('energetico:camera-visual:v1:conta', JSON.stringify([
    { name: 'Obra', cameraIds: ['cam-1'] },
  ]));
  await flush();
  Object.defineProperty(document, 'hidden', { value: false });
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-rename]').focus();
  await timerControl.callback();
  await flush();
  assert.equal(reads, 2);
  assert.equal(document.activeElement, document.querySelector('[data-camera-visual-rename]'));
  document.querySelector('[data-camera-tab="inactive"]').click();
  assert.equal(document.querySelector('[data-camera-status]').textContent, 'OFF-LINE');
});

const mixedCatalog = [
  { id: 'patio-1', label: 'Pátio · canal 1', cameraGroup: 'patio-1', cameraLabel: 'Pátio' },
  { id: 'other', label: 'Pátio · canal 2' },
  { id: 'patio-2', label: 'Pátio · canal 2', cameraGroup: 'patio-1', cameraLabel: 'Pátio' },
  { id: 'patio-3', label: 'Pátio · canal 3', cameraGroup: 'patio-1', cameraLabel: 'Pátio' },
];

test('marca e desmarca todos os canais da câmera pelo checkbox ao lado do botão de tarjas', async t => {
  const { document } = setup(t, { catalog: mixedCatalog, tagService: {
    listTags: async () => [], createTag: async () => {}, assignTag: async () => {},
  } });
  const groupCheckbox = () => document.querySelector('[data-camera-tags="patio-1"]').nextElementSibling
    ?.querySelector('input[type="checkbox"]') ?? null;
  const channelCheckbox = id => document.querySelector(`[data-camera-select="${id}"]`);
  const checkedChannels = () => [...document.querySelectorAll('[data-camera-select]:checked')]
    .map(input => input.dataset.cameraSelect);
  await flush();
  assert.ok(groupCheckbox(), 'o checkbox da câmera deve ficar à direita do botão +');
  assert.equal(groupCheckbox().checked, false);
  assert.equal(document.querySelector('.cameras-selection').hidden, true);
  groupCheckbox().focus();
  groupCheckbox().click();
  assert.equal(document.querySelector('.cameras-selection').hidden, false);
  assert.deepEqual(checkedChannels(), ['patio-1', 'patio-2', 'patio-3']);
  assert.equal(document.activeElement, groupCheckbox());
  assert.match(document.querySelector('[data-camera-count]').textContent, /^3 de 20/);

  channelCheckbox('other').click();
  channelCheckbox('patio-3').click();
  assert.equal(groupCheckbox().indeterminate, true);
  groupCheckbox().click();
  assert.deepEqual(checkedChannels(), ['patio-1', 'patio-2', 'patio-3', 'other']);
  assert.equal(groupCheckbox().checked, true);
  assert.equal(groupCheckbox().indeterminate, false);
  assert.match(document.querySelector('[data-camera-count]').textContent, /^4 de 20/);

  groupCheckbox().click();
  assert.deepEqual(checkedChannels(), ['other']);
  assert.match(document.querySelector('[data-camera-count]').textContent, /^1 de 20/);
});

test('selecionar a câmera exige espaço na grade para todos os seus canais restantes', async t => {
  const catalog = [...mixedCatalog, ...Array.from({ length: 18 }, (_, index) => ({
    id: `site-${index + 1}`, label: `Obra ${index + 1}`,
  }))];
  const { document } = setup(t, { catalog });
  const groupCheckbox = () => document.querySelector('[data-camera-select-group="patio-1"]');
  const channelCheckbox = id => document.querySelector(`[data-camera-select="${id}"]`);
  await flush();
  document.querySelector('[data-camera-grid]').click();
  assert.ok(groupCheckbox());
  channelCheckbox('patio-1').click();
  for (let i = 1; i <= 18; i++) channelCheckbox(`site-${i}`).click();
  assert.equal(groupCheckbox().disabled, true);
  groupCheckbox().click();
  assert.equal(channelCheckbox('patio-2').checked, false);
  assert.equal(channelCheckbox('patio-3').checked, false);

  channelCheckbox('site-18').click();
  assert.equal(groupCheckbox().disabled, false);
  groupCheckbox().click();
  assert.match(document.querySelector('[data-camera-count]').textContent, /^20 de 20/);
  assert.equal(groupCheckbox().disabled, false);
  groupCheckbox().click();
  assert.match(document.querySelector('[data-camera-count]').textContent, /^17 de 20/);
});

test('devolve o foco ao botão de seleção se a câmera sair do catálogo', async t => {
  let catalog = mixedCatalog;
  const timerControl = { cleared: [] };
  const { document } = setup(t, { timerControl, cameraList: async () => catalog });
  await flush();
  Object.defineProperty(document, 'hidden', { value: false });
  const gridButton = document.querySelector('[data-camera-grid]');
  gridButton.click();
  document.querySelector('[data-camera-select-group="patio-1"]').focus();

  catalog = [{ id: 'other', label: 'Outra câmera' }];
  await timerControl.callback();
  await flush();
  assert.equal(document.activeElement, gridButton);
});

test('usa o apelido anterior do canal principal no cabeçalho da câmera e numera os cartões', async t => {
  const client = createChatClient({
    apiBaseUrl: 'https://example.com',
    tokenProvider: async () => 'test-session',
    fetchImpl: async () => Response.json({ channels: [mixedCatalog[3], mixedCatalog[1], mixedCatalog[2], mixedCatalog[0]] }),
  });
  const { document, grids } = setup(t, { cameraList: client.listCameraChannels, useGrid: true, accountKey: 'conta' });
  document.defaultView.localStorage.setItem('energetico:camera-name:v1:conta:patio-1', 'Portão');
  document.defaultView.localStorage.setItem('energetico:camera-name:v1:conta:patio-2', 'Apelido antigo do canal');
  await flush();

  const group = document.querySelector('.camera-group');
  assert.equal(group?.querySelector('h2')?.textContent, 'Portão');
  assert.equal(group.querySelectorAll('[data-camera-rename]').length, 1);
  assert.ok(group.querySelector('.camera-group__heading [data-camera-rename]'));
  assert.deepEqual([...group.querySelectorAll('.camera-card__heading strong')].map(title => title.textContent),
    ['Canal 1', 'Canal 2', 'Canal 3']);
  assert.deepEqual([...group.querySelectorAll('[data-camera-open]')].map(button => button.dataset.cameraOpen),
    ['patio-1', 'patio-2', 'patio-3']);
  assert.equal(group.querySelector('[data-camera-open="patio-2"]').getAttribute('aria-label'), 'Abrir Portão · Canal 2');
  assert.deepEqual([...document.querySelectorAll('[data-camera-open]')].map(button => button.dataset.cameraOpen),
    ['patio-1', 'patio-2', 'patio-3', 'other']);

  document.querySelector('[data-camera-grid]').click();
  for (const id of ['other', 'patio-3', 'patio-2', 'patio-1']) {
    document.querySelector(`[data-camera-select="${id}"]`).click();
  }
  document.querySelector('[data-camera-open-grid]').click();
  assert.deepEqual(grids[0].ids, ['patio-1', 'patio-2', 'patio-3', 'other']);
});

test('reúne canais da mesma câmera ao abrir um visual salvo com a ordem antiga', async t => {
  const { document, grids } = setup(t, { catalog: mixedCatalog, useGrid: true, accountKey: 'conta' });
  document.defaultView.localStorage.setItem('energetico:camera-visual:v1:conta', JSON.stringify([{
    name: 'Entrada', cameraIds: ['patio-2', 'other', 'patio-1'],
  }]));
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open="0"]').click();
  assert.deepEqual(grids[0].ids, ['patio-2', 'patio-1', 'other']);
  assert.equal(document.querySelector('[data-camera-video="patio-2"]').getAttribute('aria-label'), 'Pátio · Canal 2');
});

test('preserva números informados quando o canal principal chega sem sufixo', async t => {
  const catalog = [{ ...mixedCatalog[0], label: 'Pátio' }, mixedCatalog[2], mixedCatalog[3]];
  const { document } = setup(t, { catalog: [catalog[1], catalog[2], catalog[0]], accountKey: 'conta' });
  document.defaultView.localStorage.setItem('energetico:camera-name:v2:conta:patio-1', 'Portão');
  await flush();
  assert.equal(document.querySelector('.camera-group__title').textContent, 'Portão');
  assert.equal(document.querySelector('[data-camera-rename]').dataset.cameraRename, 'patio-1');
  assert.deepEqual([...document.querySelectorAll('.camera-card')].map(card => [
    card.querySelector('[data-camera-open]').dataset.cameraOpen, card.querySelector('strong').textContent,
  ]), [['patio-1', 'Canal 1'], ['patio-2', 'Canal 2'], ['patio-3', 'Canal 3']]);
});

test('preserva Canal no nome cadastrado de uma câmera de canal único', async t => {
  const { document } = setup(t, { catalog: [{ id: 'station', label: 'Estação Canal 2' }] });
  await flush();
  assert.equal(document.querySelector('.camera-group__title').textContent, 'Estação Canal 2');
  assert.equal(document.querySelector('.camera-card__heading strong').textContent, 'Canal 1');
});

test('mantém o nome da câmera quando a ordem muda e o catálogo repete um número', async t => {
  const timerControl = { cleared: [] };
  const duplicate = { ...mixedCatalog[2], label: mixedCatalog[0].label };
  let catalog = [mixedCatalog[0], duplicate];
  const { document } = setup(t, { cameraList: async () => catalog, accountKey: 'conta', timerControl });
  Object.defineProperty(document, 'hidden', { value: false });
  document.defaultView.localStorage.setItem('energetico:camera-name:v2:conta:patio-1', 'Portão');
  await flush();
  catalog = [duplicate, mixedCatalog[0]].map(channel => ({ ...channel, cameraGroup: duplicate.id }));
  timerControl.callback();
  await flush();

  assert.equal(document.querySelector('.camera-group__title').textContent, 'Portão');
  assert.equal(document.querySelector('[data-camera-open="patio-2"]').getAttribute('aria-label'), 'Abrir Portão · Canal 2');
});

test('renomeia a câmera física uma vez e atualiza todos os seus canais sem perder a seleção', async t => {
  const { document } = setup(t, { catalog: mixedCatalog, accountKey: 'conta' });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  document.querySelector('[data-camera-select="patio-2"]').click();
  document.querySelector('[data-camera-rename="patio-1"]').click();
  const editor = document.querySelector('[data-camera-name-editor]');
  editor.querySelector('input').value = 'Xavantes';
  editor.querySelector('form').dispatchEvent(new document.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(document.querySelector('.camera-group__title').textContent, 'Xavantes');
  assert.equal(document.querySelector('[data-camera-select="patio-2"]').checked, true);
  assert.equal(document.querySelector('[data-camera-open="patio-3"]').getAttribute('aria-label'), 'Selecionar Xavantes · Canal 3');
  assert.equal(document.defaultView.localStorage.getItem('energetico:camera-name:v2:conta:patio-1'), 'Xavantes');
  document.querySelector('[data-camera-grid]').click();
  document.querySelector('[data-camera-open="patio-2"]').click();
  assert.equal(document.querySelector('.cameras-player__title').textContent, 'Xavantes · Canal 2');
});
function simulateFrame(document, video, image) {
  Object.defineProperties(video, {
    readyState: { value: 2, configurable: true },
    videoWidth: { value: 640, configurable: true },
    videoHeight: { value: 360, configurable: true },
  });
  document.defaultView.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
  document.defaultView.HTMLCanvasElement.prototype.toDataURL = () => image;
}

test('abre o vídeo automaticamente em orientação natural e retorna à lista', async t => {
  const { document, starts } = setup(t); await flush();
  document.querySelector('[data-camera-open="site-2"]').click(); await flush();
  const video = document.querySelector('.cameras-player__stage video');
  const plays = [];
  video.play = () => { plays.push(video); return Promise.resolve(); };
  assert.equal(starts[0].id, 'site-2');
  assert.equal(video.autoplay, true);
  assert.equal(video.muted, true);
  assert.equal(video.playsInline, true);
  assert.equal(video.controls, false);
  assert.equal(document.querySelector('.cameras-player__tile-live').hidden, true);
  assert.equal(document.querySelector('.cameras-player__live-state').dataset.connected, 'false');
  assert.equal(document.querySelector('.cameras-list').inert, true);
  const dismiss = document.querySelector('[data-camera-dismiss]');
  assert.equal(document.querySelector('[data-camera-player-back]').hidden, true);
  assert.equal(document.activeElement, dismiss);
  assert.equal(plays.length, 0);
  video.dispatchEvent(new document.defaultView.Event('canplay'));
  await flush();
  assert.deepEqual(plays, [video]);
  assert.equal(document.querySelector('.cameras-player__live-state').dataset.connected, 'false');
  video.dispatchEvent(new document.defaultView.Event('playing'));
  assert.equal(document.querySelector('.cameras-player__tile-live').hidden, false);
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');
  simulateFrame(document, video, 'data:image/jpeg;base64,AAAA');
  video.dispatchEvent(new document.defaultView.Event('playing'));
  dismiss.click();
  assert.equal(starts[0].signal.aborted, true);
  assert.equal(document.querySelector('.cameras-list').inert, false);
  assert.equal(document.activeElement, document.querySelector('[data-camera-open="site-2"]'));
  assert.equal(document.querySelector('[data-camera-open="site-2"] img').src, 'data:image/jpeg;base64,AAAA');
});

test('oferece nova tentativa quando o navegador bloqueia a reprodução automática', async t => {
  const { document } = setup(t); await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const video = document.querySelector('.cameras-player__stage video');
  let attempts = 0;
  video.play = () => {
    attempts++;
    if (attempts === 1) {
      const error = new Error('blocked'); error.name = 'NotAllowedError';
      return Promise.reject(error);
    }
    return Promise.resolve();
  };
  video.dispatchEvent(new document.defaultView.Event('canplay'));
  await flush();
  assert.equal(attempts, 1);
  assert.match(document.querySelector('.cameras-player__status').textContent, /reprodução automática/i);
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'Autoplay bloqueado');
  assert.equal(document.querySelector('.cameras-player__live-state').dataset.state, 'error');
  document.querySelector('[data-camera-play-retry]').click();
  await flush();
  assert.equal(attempts, 2);
  assert.equal(document.querySelector('.cameras-player__live-state').dataset.state, 'connecting');
  video.dispatchEvent(new document.defaultView.Event('playing'));
  assert.equal(document.querySelector('.cameras-player__status').textContent, '');
  assert.equal(document.querySelector('[data-camera-play-retry]').hidden, true);
});

test('preserva o erro terminal e atualiza o cabeçalho durante reconexão', async t => {
  const { document } = setup(t); await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const video = document.querySelector('.cameras-player__stage video');
  const Event = document.defaultView.Event;
  video.dispatchEvent(new Event('playing'));
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');
  video.dispatchEvent(new Event('waiting'));
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');
  video.dispatchEvent(new Event('error'));
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'Transmissão interrompida');
  video.dispatchEvent(new Event('waiting'));
  video.dispatchEvent(new Event('playing'));
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'Transmissão interrompida');
});

test('retoma uma câmera individual quando a rede volta e preserva o áudio escolhido', async t => {
  const { document, starts } = setup(t); await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const window = document.defaultView;
  const video = document.querySelector('video');
  video.dispatchEvent(new window.Event('playing'));
  document.querySelector('[data-camera-audio]').click();
  assert.equal(video.muted, false);
  const timers = new Map();
  let nextTimer = 0;
  window.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  window.clearTimeout = id => timers.delete(id);
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  Object.defineProperty(video, 'error', { configurable: true, value: { code: 2 } });
  video.dispatchEvent(new window.Event('error'));
  await flush();
  assert.equal(starts.length, 1);
  for (const { callback, delay } of timers.values()) {
    if (delay === 45_000) callback();
  }
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'Reconectando…');
  Object.defineProperty(window.navigator, 'onLine', { value: true });
  window.dispatchEvent(new window.Event('online'));
  await flush();
  assert.equal(starts.length, 2);
  assert.equal(video.muted, false);
  video.dispatchEvent(new window.Event('playing'));
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');
});

test('mantém a sessão ao voltar rapidamente e a suspende se o app ficar em segundo plano', async t => {
  const { document, starts, view } = setup(t); await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const window = document.defaultView;
  Object.defineProperty(document, 'hidden', { value: false });
  const video = document.querySelector('video');
  let suspend;
  window.setTimeout = callback => { suspend = callback; return 1; };
  window.clearTimeout = () => { suspend = null; };
  video.dispatchEvent(new window.Event('playing'));
  view.suspend();
  assert.equal(starts[0].signal.aborted, false);
  assert.equal(typeof suspend, 'function');
  view.resume();
  assert.equal(suspend, null);
  await flush();
  assert.equal(starts.length, 1);
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');

  view.suspend();
  suspend();
  assert.equal(starts[0].signal.aborted, true);
  view.resume();
  await flush();
  assert.equal(starts.length, 2);
});

test('aguarda a rede se a chamada de recuperação falhar enquanto o aparelho fica offline', async t => {
  const { document, starts } = setup(t, { startError: ({ attempt, window }) => {
    if (attempt === 2) return Object.assign(new Error('Serviço ocupado'), { status: 429 });
    if (attempt !== 3) return null;
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    return Object.assign(new Error('Rede indisponível'), { code: 'NETWORK_UNAVAILABLE' });
  } });
  await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const window = document.defaultView;
  const video = document.querySelector('video');
  let retry;
  window.setTimeout = (callback, delay) => {
    if (delay === 4_000) { retry = callback; return 1; }
    return 2;
  };
  window.clearTimeout = id => { if (id === 1) retry = null; };
  video.dispatchEvent(new window.Event('playing'));
  Object.defineProperty(video, 'error', { configurable: true, value: { code: 2 } });
  video.dispatchEvent(new window.Event('error'));
  await flush();
  assert.equal(starts.length, 2);
  retry();
  await flush();
  assert.equal(starts.length, 3);
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'Reconectando…');
  Object.defineProperty(window.navigator, 'onLine', { value: true });
  window.dispatchEvent(new window.Event('online'));
  await flush();
  assert.equal(starts.length, 4);
  video.dispatchEvent(new window.Event('playing'));
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');
});

test('preserva o codec direto quando o serviço fica indisponível durante a recuperação', async t => {
  const { document, starts } = setup(t, { supportsHevc: true,
    startError: ({ attempt }) => attempt === 2 || attempt === 3
      ? Object.assign(new Error('Fonte indisponível'), { status: 503 }) : null,
  });
  await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const window = document.defaultView;
  const video = document.querySelector('video');
  let retry;
  window.setTimeout = (callback, delay) => {
    if (delay === 4_000) { retry = callback; return 1; }
    return 2;
  };
  window.clearTimeout = id => { if (id === 1) retry = null; };
  Object.defineProperty(video, 'error', { configurable: true, value: { code: 2 } });
  video.dispatchEvent(new window.Event('error'));
  await flush();
  retry();
  await flush();
  assert.deepEqual(starts.map(item => item.codecs), [['h264', 'hevc'], ['h264', 'hevc'], ['h264', 'hevc']]);
  assert.equal(document.querySelector('.cameras-player__status').textContent, 'Sem vídeo');
  assert.equal(document.querySelector('[data-camera-play-retry]').hidden, false);
});

test('distingue falta de capacidade e falta de acesso de câmera off-line', async t => {
  const { document } = setup(t, {
    catalog: [{ id: 'site-1', label: 'Obra 1', status: 'online' }, { id: 'site-2', label: 'Obra 2', status: 'offline' }],
    startError: ({ id }) => id === 'site-1'
      ? Object.assign(new Error('Serviço ocupado'), { status: 429 })
      : Object.assign(new Error('Acesso negado'), { status: 403 }),
  });
  await flush();
  const window = document.defaultView;
  let retry;
  window.setTimeout = (callback, delay) => {
    if (delay === 4_000) { retry = callback; return 1; }
    return 2;
  };
  window.clearTimeout = () => {};
  document.querySelector('[data-camera-open="site-1"]').click();
  await flush();
  retry();
  await flush();
  assert.equal(document.querySelector('.cameras-player__status').textContent, 'Serviço ocupado');
  assert.equal(document.querySelector('.cameras-player__status').hasAttribute('data-offline'), false);
  document.querySelector('[data-camera-dismiss]').click();
  document.querySelector('[data-camera-tab="inactive"]').click();
  document.querySelector('[data-camera-open="site-2"]').click();
  await flush();
  assert.equal(document.querySelector('.cameras-player__status').textContent, 'Acesso negado');
  assert.equal(document.querySelector('.cameras-player__status').hasAttribute('data-offline'), false);
});

test('pede HEVC apenas quando o aparelho suporta e retorna a H.264 se a mídia falhar', async t => {
  const { document, starts } = setup(t, { supportsHevc: true });
  await flush();
  document.querySelector('[data-camera-open]').click();
  await flush();
  const video = document.querySelector('video');
  assert.equal(video.src, 'https://video.example/hevc.m3u8');
  video.dispatchEvent(new document.defaultView.Event('error'));
  await flush();
  assert.equal(video.src, 'https://video.example/index.m3u8');
  assert.deepEqual(starts.map(({ id, codecs }) => [id, codecs]), [['site-1', ['h264', 'hevc']], ['site-1', []]]);
  assert.equal(starts[0].signal.aborted, true);
});

test('recupera somente a câmera que falhou antes de receber a playlist e mantém a fila da grade', async t => {
  const { document, grids, starts } = setup(t, {
    useGrid: true, startError: ({ id, attempt }) => id === 'site-1' && attempt === 1
      ? Object.assign(new Error('Sem segmentos'), { status: 503 }) : null,
  });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (let index = 0; index < 2; index++) document.querySelectorAll('[data-camera-select]')[index].click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  assert.deepEqual(grids.map(grid => grid.ids), [['site-1', 'site-2'], ['site-1']]);
  assert.deepEqual(starts.filter(item => item.id === 'site-1').map(item => item.codecs), [['h264'], ['h264']]);
});

test('reabre um canal da grade que perde a playlist antes do primeiro quadro', async t => {
  const { document, grids, starts } = setup(t, { useGrid: true });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (let index = 0; index < 8; index++) document.querySelectorAll('[data-camera-select]')[index].click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const [interrupted, ...otherVideos] = document.querySelectorAll('video');
  const { Event } = document.defaultView;
  for (const video of otherVideos) video.dispatchEvent(new Event('playing'));
  Object.defineProperty(interrupted, 'error', { value: { code: 2 } });
  interrupted.dispatchEvent(new Event('error'));
  await flush();

  assert.deepEqual(grids.map(grid => grid.ids.length), [8, 1]);
  assert.equal(starts.at(-1).id, 'site-1');
  assert.equal(starts.filter(start => start.id !== 'site-1' && start.signal.aborted).length, 0);
  interrupted.dispatchEvent(new Event('playing'));
  assert.equal(document.querySelectorAll('.cameras-player__tile-live:not([hidden])').length, 8);
});

test('a grade distingue falhas do serviço de perdas consecutivas da playlist', async t => {
  const failures = [
    ...Array(4).fill({ status: 503 }),
    ...Array(4).fill({ status: 404, code: 'CAMERA_PLAYLIST_UNAVAILABLE' }),
  ];
  const { document, grids } = setup(t, { useGrid: true, catalog: [
    { id: 'site-1', label: 'Obra 1', status: 'offline' },
    { id: 'site-2', label: 'Obra 2', status: 'online' },
  ], startError: ({ id }) => id === 'site-1' && failures.length
    ? Object.assign(new Error('Falha de teste'), failures.shift()) : null });
  await flush();
  const window = document.defaultView;
  const timers = new Map();
  let nextTimer = 0;
  window.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; };
  window.clearTimeout = id => timers.delete(id);
  const retry = async () => {
    const [id, timer] = [...timers].find(([, { delay }]) => delay < 45_000);
    timers.delete(id);
    timer.callback();
    await flush();
  };
  document.querySelector('[data-camera-grid]').click();
  document.querySelector('[data-camera-select="site-1"]').click();
  document.querySelector('[data-camera-select="site-2"]').click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const [slow, healthy] = document.querySelectorAll('[data-camera-video]');
  healthy.dispatchEvent(new window.Event('playing'));
  const status = slow.parentElement.querySelector('.cameras-player__status');
  const retryButton = slow.parentElement.querySelector('[data-camera-play-retry]');
  await retry();
  assert.equal(status.textContent, 'Falha ao conectar');
  assert.equal(status.hasAttribute('data-offline'), false);
  await retry();
  assert.equal(status.textContent, 'Falha de teste');
  assert.equal(status.hasAttribute('data-offline'), false);
  assert.equal(retryButton.hidden, false);
  assert.equal(timers.size, 0);
  retryButton.click();
  await flush();
  assert.equal(status.textContent, 'Reconectando…');
  await retry();
  assert.equal(status.textContent, 'OFF-LINE');
  assert.equal(status.hasAttribute('data-offline'), true);
  await retry();
  assert.equal(status.textContent, 'OFF-LINE');
  assert.equal(retryButton.hidden, false);
  assert.equal(timers.size, 0);
  retryButton.click();
  await flush();
  assert.equal(status.textContent, 'Conectando…');
  slow.dispatchEvent(new window.Event('playing'));
  assert.equal(document.querySelector('.cameras-player__live-state').textContent, 'AO VIVO');
  assert.ok(grids.slice(1).every(({ ids }) => ids.length === 1 && ids[0] === 'site-1'));
});

test('recupera a grade de um erro 502 na abertura sem repetir canais saudáveis', async t => {
  const { document, grids, starts } = setup(t, { useGrid: true,
    startError: ({ id, attempt }) => id === 'site-1' && attempt === 1
      ? Object.assign(new Error('Gateway indisponível'), { status: 502 }) : null,
  });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (let index = 0; index < 2; index++) document.querySelectorAll('[data-camera-select]')[index].click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();

  assert.deepEqual(grids.map(grid => grid.ids), [['site-1', 'site-2'], ['site-1']]);
  assert.deepEqual(starts.map(item => item.id), ['site-1', 'site-2', 'site-1']);
});

test('a grade limita as reconexões de um canal e permite retomá-lo sem reabrir os demais', async t => {
  const { document, grids, starts } = setup(t, { useGrid: true, supportsHevc: true });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (let index = 0; index < 2; index++) document.querySelectorAll('[data-camera-select]')[index].click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const video = document.querySelector('video');
  const notice = video.parentElement.querySelector('[role="status"]');
  const { Event } = document.defaultView;
  const timers = new Map();
  let timerId = 0;
  document.defaultView.setTimeout = (callback, delay) => {
    timers.set(++timerId, { callback, delay });
    return timerId;
  };
  document.defaultView.clearTimeout = id => timers.delete(id);
  const elapse = (select = () => true) => {
    const [id, timer] = [...timers].sort((left, right) => left[1].delay - right[1].delay)
      .find(([, { delay }]) => select(delay));
    timers.delete(id);
    timer.callback();
    return timer.delay;
  };
  video.dispatchEvent(new Event('playing'));
  video.dispatchEvent(new Event('waiting'));
  assert.equal(notice.textContent, '');
  video.dispatchEvent(new Event('playing'));
  assert.equal(timers.size, 0);
  video.dispatchEvent(new Event('waiting'));
  assert.equal(elapse(), 2000);
  assert.equal(notice.textContent, 'Reconectando…');
  assert.equal(elapse(), 18000);
  await flush();
  assert.deepEqual(grids.map(grid => grid.ids), [['site-1', 'site-2'], ['site-1']]);
  assert.deepEqual(starts.at(-1).codecs, ['h264', 'hevc']);
  assert.match(grids.at(-1).previousUrl, /hevc\.m3u8$/);
  video.dispatchEvent(new Event('playing'));
  video.dispatchEvent(new Event('waiting'));
  elapse();
  elapse();
  assert.equal(elapse(), 4000);
  await flush();
  assert.equal(grids.length, 3);
  video.dispatchEvent(new Event('playing'));
  video.dispatchEvent(new Event('waiting'));
  elapse();
  elapse();
  await flush();
  assert.equal(grids.length, 3);
  assert.equal(notice.textContent, 'Reconectando…');
  const delay = elapse();
  assert.ok(delay >= 30000 && delay < 35000);
  await flush();
  assert.equal(grids.length, 4);
  assert.equal(starts.filter(item => item.id === 'site-2').length, 1);
  const lastPlaylist = video.src;
  Object.defineProperty(video, 'error', { value: { code: 2 } });
  video.dispatchEvent(new Event('error'));
  assert.equal(notice.textContent, 'Sem vídeo');
  assert.equal(notice.dataset.loading, 'false');
  assert.equal(timers.size, 0);
  assert.equal(grids.length, 4);
  const retry = video.parentElement.querySelector('[data-camera-play-retry]');
  assert.equal(retry.hidden, false);
  retry.click();
  await flush();
  assert.equal(grids.length, 5);
  assert.equal(grids.at(-1).previousUrl, lastPlaylist);
  assert.equal(notice.textContent, 'Conectando…');
  video.dispatchEvent(new Event('playing'));
  assert.equal(notice.textContent, '');
  assert.equal(retry.hidden, true);
  video.dispatchEvent(new Event('error'));
  await flush();
  video.dispatchEvent(new Event('error'));
  assert.equal(timers.size, 1);
  document.querySelector('[data-camera-dismiss]').click();
  assert.equal(timers.size, 0);
});

for (const savedView of [false, true]) {
  test(`recupera sem fechar ${savedView ? 'o visual salvo' : 'a câmera individual'} quando a reconexão não produz o primeiro quadro`, async t => {
    const cameraIds = ['site-1', 'site-2'];
    const { document, grids, starts } = setup(t, { useGrid: savedView, accountKey: 'conta',
      visualService: { listVisuals: async () => [{ id: 'visual-1', name: 'Visual 1', cameraIds }] },
    });
    await flush();
    if (savedView) {
      document.querySelector('[data-camera-tab="visuals"]').click();
      await flush();
      document.querySelector('[data-camera-visual-open]').click();
    } else document.querySelector('[data-camera-open="site-1"]').click();
    await flush();
    const [affected, healthy] = document.querySelectorAll('video');
    const window = document.defaultView;
    const emit = (video, event) => video.dispatchEvent(new window.Event(event));
    emit(affected, 'playing');
    if (healthy) emit(healthy, 'playing');
    const timers = new Map();
    let timerId = 0;
    window.setTimeout = (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId; };
    window.clearTimeout = id => timers.delete(id);
    const elapse = delay => {
      const entry = [...timers].find(([, timer]) => timer.delay === delay);
      assert.ok(entry, `esperava uma tentativa programada para ${delay} ms`);
      const [id, timer] = entry;
      timers.delete(id);
      timer.callback();
    };
    Object.defineProperty(affected, 'error', { value: { code: 2 } });
    emit(affected, 'error');
    await flush();
    const silentAttempt = starts.at(-1);
    const notice = affected.parentElement.querySelector('.cameras-player__status');
    if (savedView) emit(affected, 'waiting');
    const unavailableDeadline = [...timers].find(([, { delay }]) => delay === 45_000)?.[0];
    assert.equal(notice.textContent, 'Reconectando…');
    elapse(20_000);
    elapse(4_000);
    await flush();
    assert.equal(silentAttempt.signal.aborted, true);
    assert.equal(starts.filter(({ id }) => id === 'site-1').length, 3);
    if (savedView) {
      assert.deepEqual(grids.map(({ ids }) => ids), [cameraIds, ['site-1'], ['site-1']]);
      assert.equal(starts.find(({ id }) => id === 'site-2').signal.aborted, false);
      assert.equal(healthy.parentElement.querySelector('.cameras-player__tile-live').hidden, false);
      assert.equal(document.querySelector('.cameras-player__title').textContent, 'Visual 1');
      assert.ok(timers.has(unavailableDeadline), 'uma nova playlist silenciosa não reinicia o prazo de indisponibilidade');
      elapse(45_000);
      assert.equal(notice.textContent, 'Sem vídeo');
      elapse(20_000);
      elapse([...timers.values()].find(({ delay }) => delay >= 30_000 && delay < 35_000).delay);
      await flush();
      assert.equal(notice.textContent, 'Sem vídeo');
      assert.equal(starts.filter(({ id }) => id === 'site-1').length, 4);
    }
    emit(affected, 'playing');
    assert.equal(notice.textContent, '');
    assert.equal(document.querySelector('video'), affected);
    assert.equal(timers.size, 0);
  });
}

test('renova a transmissão em exibição sem reabrir o vídeo e interrompe a renovação ao sair', async t => {
  const timerControl = { cleared: [] };
  const renewals = [];
  const { document, starts } = setup(t, { timerControl, renewLive: async (urls, { signal }) => renewals.push({ urls, signal }) });
  Object.defineProperty(document, 'hidden', { value: false });
  await flush();
  await timerControl.callback();
  assert.equal(renewals.length, 0);
  document.querySelector('[data-camera-open]').click();
  await flush();
  const video = document.querySelector('video');
  video.dispatchEvent(new document.defaultView.Event('playing'));
  await timerControl.callback();
  await flush();
  await timerControl.callback();
  assert.deepEqual(renewals.map(item => item.urls), [[video.src]]);
  assert.equal(starts.length, 1);
  document.querySelector('[data-camera-dismiss]').click();
  await timerControl.callback();
  assert.equal(renewals.length, 1);
});

test('renova a playlist quando o vídeo volta antes da retentativa agendada', async t => {
  const timerControl = { cleared: [] };
  const renewals = [];
  const { document, starts } = setup(t, { timerControl, renewLive: async urls => renewals.push(urls) });
  Object.defineProperty(document, 'hidden', { value: false });
  await flush();
  document.querySelector('[data-camera-open]').click();
  await flush();
  const { defaultView: window } = document;
  const video = document.querySelector('[data-camera-video]');
  Object.defineProperty(video, 'error', { value: { code: 2 } });
  video.dispatchEvent(new window.Event('error'));
  await flush();
  video.dispatchEvent(new window.Event('playing'));
  let recoveryPending = false;
  window.setTimeout = (_callback, delay) => { recoveryPending = delay === 4_000; return 41; };
  window.clearTimeout = () => { recoveryPending = false; };
  video.dispatchEvent(new window.Event('error'));
  assert.equal(recoveryPending, true);
  video.dispatchEvent(new window.Event('playing'));
  await timerControl.callback();
  assert.equal(recoveryPending, false);
  assert.equal(starts.length, 2);
  assert.deepEqual(renewals, [[video.src]]);
});

test('reabre apenas a playlist perdida assim que o serviço confirma o 404', async t => {
  const { document, grids, starts } = setup(t, { useGrid: true, playbackIsGone: async () => true });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (let index = 0; index < 2; index++) document.querySelectorAll('[data-camera-select]')[index].click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const [stalled, healthy] = document.querySelectorAll('video');
  const window = document.defaultView;
  for (const video of [stalled, healthy]) video.dispatchEvent(new window.Event('playing'));
  const timeouts = new Map();
  let nextTimeout = 0;
  window.setTimeout = (callback, delay) => { timeouts.set(++nextTimeout, { callback, delay }); return nextTimeout; };
  window.clearTimeout = id => timeouts.delete(id);
  stalled.dispatchEvent(new window.Event('waiting'));
  const [[id, timeout]] = timeouts;
  assert.equal(timeout.delay, 2_000);
  timeouts.delete(id);
  timeout.callback();
  await flush();
  assert.deepEqual(grids.map(grid => grid.ids), [['site-1', 'site-2'], ['site-1']]);
  assert.equal(starts.find(item => item.id === 'site-2').signal.aborted, false);
  assert.deepEqual([...timeouts.values()].map(({ delay }) => delay).sort(), [20_000, 45_000],
    'a nova playlist ganha um prazo de recuperação e outro para sinalizar a indisponibilidade');
  stalled.dispatchEvent(new window.Event('playing'));
  assert.equal(timeouts.size, 0);
});

test('a troca de codec envia a playlist antiga somente para a câmera afetada', async t => {
  const { document, grids } = setup(t, { useGrid: true, supportsHevc: true });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (let index = 0; index < 2; index++) document.querySelectorAll('[data-camera-select]')[index].click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const video = document.querySelector('video');
  const oldUrl = video.src;
  video.dispatchEvent(new document.defaultView.Event('error'));
  await flush();
  assert.deepEqual(grids.map(({ ids, previousUrl }) => [ids, previousUrl]),
    [[['site-1', 'site-2'], undefined], [['site-1'], oldUrl]]);
  assert.match(video.src, /index\.m3u8$/);
});

for (const buffered of [false, true]) {
  test(`recupera no Android um canal sem primeiro quadro ${buffered ? 'com vídeo no buffer' : 'com o buffer vazio'}`, async t => {
    const { document, grids, starts } = setup(t, { android: true, useGrid: true, supportsHevc: true });
    await flush();
    const window = document.defaultView;
    const timers = new Map();
    let timerId = 0;
    window.setTimeout = (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId; };
    window.clearTimeout = id => timers.delete(id);
    document.querySelector('[data-camera-grid]').click();
    for (let index = 0; index < 4; index++) document.querySelectorAll('[data-camera-select]')[index].click();
    document.querySelector('[data-camera-open-grid]').click();
    await flush();
    const [stalled, ...healthy] = document.querySelectorAll('video');
    const previousUrl = stalled.src;
    for (const video of healthy) video.dispatchEvent(new window.Event('playing'));
    if (buffered) {
      Object.defineProperty(stalled, 'buffered', { value: { length: 1, start: () => 0, end: () => 5 } });
      stalled.dispatchEvent(new window.Event('waiting'));
    }
    const deadlines = [...timers];
    assert.deepEqual(deadlines.map(([, { delay }]) => delay).sort((a, b) => a - b), [20_000, 45_000]);
    const [id, deadline] = deadlines.find(([, { delay }]) => delay === 20_000);
    timers.delete(id);
    deadline.callback();
    await flush();
    assert.deepEqual(grids.map(grid => grid.ids), [['site-1', 'site-2', 'site-3', 'site-4'], ['site-1']]);
    assert.deepEqual(starts.at(-1).codecs, buffered ? [] : ['h264', 'hevc']);
    assert.equal(grids.at(-1).previousUrl, previousUrl);
    if (!buffered) {
      const [retryId, retryDeadline] = [...timers].find(([, { delay }]) => delay === 20_000);
      timers.delete(retryId);
      retryDeadline.callback();
      await flush();
      const delayedRetry = [...timers].find(([, { delay }]) => delay === 4_000);
      if (delayedRetry) {
        const [delayId, { callback }] = delayedRetry;
        timers.delete(delayId);
        callback();
        await flush();
      }
      assert.deepEqual(grids.at(-1).ids, ['site-1']);
      assert.equal(grids.at(-1).previousUrl, previousUrl);
      assert.deepEqual(starts.filter(({ id }) => id === 'site-1').map(({ codecs }) => codecs),
        [['h264', 'hevc'], ['h264', 'hevc'], []]);
      assert.match(stalled.src, /index\.m3u8$/);
    }
    assert.ok(starts.filter(start => start.id !== 'site-1').every(start => !start.signal.aborted));
    stalled.dispatchEvent(new window.Event('playing'));
    assert.equal(document.querySelectorAll('.cameras-player__tile-live:not([hidden])').length, 4);
    assert.equal(timers.size, 0);
  });
}

test('quadros exibidos no Android encerram a espera mesmo sem novo evento playing', async t => {
  const { document, starts } = setup(t, { android: true, useGrid: true });
  await flush();
  const window = document.defaultView;
  const deadlines = new Map(), frames = new Map();
  let nextId = 0;
  window.setTimeout = (callback, delay) => {
    deadlines.set(++nextId, { callback, delay });
    return nextId;
  };
  window.clearTimeout = id => deadlines.delete(id);
  window.HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
    frames.set(++nextId, { video: this, callback });
    return nextId;
  };
  window.HTMLVideoElement.prototype.cancelVideoFrameCallback = id => frames.delete(id);
  const presentFrame = (video, mediaTime) => {
    for (const [id, frame] of frames) {
      if (frame.video !== video) continue;
      frames.delete(id);
      frame.callback(0, { mediaTime });
      return;
    }
  };
  document.querySelector('[data-camera-grid]').click();
  for (let index = 0; index < 2; index++) document.querySelectorAll('[data-camera-select]')[index].click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const [affected, healthy] = document.querySelectorAll('video');
  const tile = affected.closest('.cameras-player__tile');
  const label = tile.querySelector('.cameras-player__status');
  let paused = true;
  Object.defineProperty(affected, 'paused', { get: () => paused });
  healthy.dispatchEvent(new window.Event('playing'));

  presentFrame(affected, 0);
  assert.equal(label.dataset.loading, 'true', 'um quadro de pré-carregamento com o vídeo pausado não encerra a espera');
  paused = false;
  presentFrame(affected, 1);
  assert.equal(label.dataset.loading, 'true', 'um quadro isolado não comprova que o vídeo está avançando');
  presentFrame(affected, 1);
  assert.equal(label.dataset.loading, 'true', 'o mesmo quadro não encerra a espera');
  presentFrame(affected, 2);
  assert.equal(label.dataset.loading, 'false', 'quadros em avanço encerram a espera sem playing');
  assert.equal(tile.querySelector('.cameras-player__tile-live').hidden, false);
  assert.equal(deadlines.size, 0);
  assert.equal(frames.size, 0);

  affected.dispatchEvent(new window.Event('waiting'));
  const [noticeId, notice] = [...deadlines].find(([, entry]) => entry.delay === 2_000);
  deadlines.delete(noticeId);
  notice.callback();
  assert.equal(label.dataset.loading, 'true');
  presentFrame(affected, 2.5);
  assert.equal(label.dataset.loading, 'true', 'um último quadro bufferizado não cancela a reconexão');
  assert.ok([...deadlines.values()].some(({ delay }) => delay === 18_000));
  presentFrame(affected, 3);
  assert.equal(label.dataset.loading, 'false', 'quadros da transmissão retomada cancelam a reconexão');
  assert.equal(deadlines.size, 0);
  assert.equal(starts.length, 2);
  assert.ok(starts.every(({ signal }) => !signal.aborted));

  affected.dispatchEvent(new window.Event('waiting'));
  const lateFrame = [...frames.values()].find(frame => frame.video === affected);
  assert.ok(lateFrame);
  document.querySelector('[data-camera-player-back]').click();
  assert.equal(frames.size, 0, 'sair do visual descarta a espera por quadros');
  assert.equal(deadlines.size, 0);
  lateFrame.callback(0, { mediaTime: 4 });
  assert.ok(starts.every(({ signal }) => signal.aborted));
});

test('ao retomar a grade restringe a conversão à câmera que precisou de compatibilidade', async t => {
  const { document, grids, view } = setup(t, { useGrid: true, supportsHevc: true });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (let index = 0; index < 2; index++) document.querySelectorAll('[data-camera-select]')[index].click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  const [first] = document.querySelectorAll('video');
  const { Event } = document.defaultView;
  first.dispatchEvent(new Event('error'));
  await flush();
  Object.defineProperty(document, 'hidden', { value: false });
  view.suspend();
  view.resume();
  await flush();

  assert.deepEqual(grids.slice(2).map(({ ids, codecs }) => [ids, codecs]), [
    [['site-1'], []], [['site-2'], ['h264', 'hevc']],
  ]);
});

test('lista dispositivos e abre uma câmera em paisagem, retornando à lista', async t => {
  const { document, starts } = setup(t); await flush();
  assert.equal(document.querySelectorAll('[data-camera-open]').length, 10);
  document.querySelectorAll('[data-camera-open]')[1].click(); await flush();
  assert.equal(starts[0].id, 'site-2');
  const video = document.querySelector('.cameras-player__stage video');
  assert.ok(video);
  simulateFrame(document, video, 'data:image/jpeg;base64,AAAA');
  video.dispatchEvent(new document.defaultView.Event('playing'));
  document.querySelector('[data-camera-player-back]').click();
  assert.equal(starts[0].signal.aborted, true);
  assert.equal(document.querySelectorAll('[data-camera-open]').length, 10);
  assert.equal(document.querySelectorAll('[data-camera-open]')[1].querySelector('img').src, 'data:image/jpeg;base64,AAAA');
  document.querySelector('[data-camera-back]').click();
  assert.equal(document.querySelector('dialog'), null);
  assert.equal(document.activeElement.textContent, 'Menu');
});

test('restaura o último quadro ao vivo depois de reabrir o app, pela conta e câmera', async t => {
  const accountKey = 'camera-viewer-a';
  const original = setup(t, { accountKey }); await flush();
  const { document } = original;
  const { localStorage, Event } = document.defaultView;
  document.querySelector('[data-camera-open="site-2"]').click(); await flush();
  const video = document.querySelector('video');
  simulateFrame(document, video, 'data:image/jpeg;base64,AAAA');
  video.dispatchEvent(new Event('playing'));
  video.currentTime = 4;
  const latest = 'data:image/jpeg;base64,BBBB';
  simulateFrame(document, video, latest);
  document.defaultView.dispatchEvent(new Event('pagehide'));

  const reopened = setup(t, { accountKey, storage: localStorage }); await flush();
  assert.equal(reopened.document.querySelector('[data-camera-open="site-2"] img')?.src, latest);
  assert.equal(reopened.document.querySelector('[data-camera-open="site-1"] img'), null);
  assert.equal(reopened.starts.length, 0);

  reopened.document.querySelector('[data-camera-open="site-2"]').click();
  const singleTile = reopened.document.querySelector('.cameras-player__tile');
  assert.equal(singleTile.querySelector('.cameras-player__saved-frame').hidden, false);
  assert.equal(singleTile.querySelector('.cameras-player__saved-frame img').src, latest);
  assert.equal(singleTile.querySelector('.cameras-player__tile-live').hidden, true);
  singleTile.querySelector('video').dispatchEvent(new reopened.document.defaultView.Event('playing'));
  assert.equal(singleTile.querySelector('.cameras-player__saved-frame').hidden, true);

  const other = setup(t, { accountKey: 'camera-viewer-b', storage: localStorage }); await flush();
  assert.equal(other.document.querySelector('.camera-card__image'), null);
  other.document.querySelector('[data-camera-open="site-2"]').click(); await flush();
  const otherVideo = other.document.querySelector('video');
  assert.equal(other.document.querySelector('.cameras-player__saved-frame').hidden, true);
  const otherImage = 'data:image/jpeg;base64,CCCC';
  simulateFrame(other.document, otherVideo, otherImage);
  otherVideo.dispatchEvent(new other.document.defaultView.Event('playing'));

  original.view.close();
  original.view.clearPreviews(accountKey);
  const signedBackIn = setup(t, { accountKey, storage: localStorage }); await flush();
  assert.equal(signedBackIn.document.querySelector('.camera-card__image'), null);
  const otherReopened = setup(t, { accountKey: 'camera-viewer-b', storage: localStorage }); await flush();
  assert.equal(otherReopened.document.querySelector('[data-camera-open="site-2"] img')?.src, otherImage);
});

test('oculta o PTZ em canais fixos ou sem capacidade informada, mesmo na mesma câmera', async t => {
  const { document, moves } = setup(t, { catalog: [
    { id: 'channel-1', label: 'Canal móvel', cameraGroup: 'channel-1', supportsPtz: true },
    { id: 'channel-2', label: 'Canal fixo', cameraGroup: 'channel-1', supportsPtz: false },
    { id: 'channel-3', label: 'Canal legado', cameraGroup: 'channel-1' },
  ] });
  await flush();
  for (const id of ['channel-2', 'channel-3']) {
    document.querySelector(`[data-camera-open="${id}"]`).click();
    await flush();
    assert.equal(document.querySelector('[data-camera-ptz], [data-camera-move], .cameras-player__ptz'), null);
    for (const control of ['audio', 'snapshot', 'recordings']) {
      assert.ok(document.querySelector(`[data-camera-${control}]`));
    }
    document.querySelector('[data-camera-dismiss]').click();
  }
  assert.deepEqual(moves, []);
});

test('atualiza o PTZ com o novo catálogo sem reabrir a transmissão', async t => {
  const timerControl = { cleared: [] };
  let supportsPtz = true;
  const { document, starts, moves } = setup(t, {
    timerControl,
    cameraList: async () => [{ id: 'site-1', label: 'Obra 1', supportsPtz }],
  });
  Object.defineProperty(document, 'hidden', { value: false });
  await flush();
  document.querySelector('[data-camera-open="site-1"]').click();
  await flush();
  const video = document.querySelector('video');
  video.dispatchEvent(new document.defaultView.Event('playing'));
  document.querySelector('[data-camera-snapshot]').click();
  const status = document.querySelector('.cameras-player__control-status');
  assert.equal(status.textContent, 'A imagem ainda está carregando.');
  document.querySelector('[data-camera-ptz]').click();
  const arrow = document.querySelector('[data-camera-move="up"]');
  arrow.focus();
  assert.equal(document.activeElement, arrow);

  supportsPtz = false;
  timerControl.callback();
  await flush();
  assert.equal(document.querySelector('[data-camera-ptz], .cameras-player__ptz'), null);
  assert.equal(status.textContent, 'A imagem ainda está carregando.');
  assert.equal(document.activeElement, document.querySelector('[data-camera-dismiss]'));
  arrow.click();
  assert.deepEqual(moves, []);

  supportsPtz = true;
  timerControl.callback();
  await flush();
  assert.ok(document.querySelector('[data-camera-ptz]'));
  assert.equal(document.querySelector('.cameras-player__ptz').hidden, true);
  assert.equal(document.querySelector('video'), video);
  assert.equal(starts.length, 1);
});

test('ao abrir o PTZ aproxima o vídeo nativo da borda ao vivo dentro do trecho já carregado', async t => {
  const { document, starts, moves } = setup(t, {
    catalog: [{ id: 'site-1', label: 'Obra 1', supportsPtz: true }],
  });
  await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const { Event } = document.defaultView;
  const video = document.querySelector('video');
  let rangeEnd = 20;
  Object.defineProperties(video, {
    seekable: { value: { length: 1, start: () => 10, end: () => 20 } },
    buffered: { value: { length: 1, start: () => 10, end: () => rangeEnd } },
  });
  video.currentTime = 12;
  video.dispatchEvent(new Event('playing'));
  document.querySelector('[data-camera-ptz]').click();
  assert.equal(video.currentTime, 18.75);
  assert.deepEqual(moves, []);
  assert.equal(starts.length, 1);

  video.currentTime = 12;
  rangeEnd = 13;
  video.dispatchEvent(new Event('timeupdate'));
  assert.equal(video.currentTime, 12, 'deve continuar reproduzindo quando há pouco trecho carregado');

  rangeEnd = 17;
  video.dispatchEvent(new Event('timeupdate'));
  assert.equal(video.currentTime, 16.25, 'limita o avanço ao trecho já carregado');

  document.querySelector('[data-camera-ptz]').click();
  video.currentTime = 12;
  video.dispatchEvent(new Event('timeupdate'));
  assert.equal(video.currentTime, 12, 'só aproxima da borda durante o controle PTZ');
});

test('encerra o aviso do PTZ pendente quando sai do vídeo ao vivo', async t => {
  const command = Promise.withResolvers();
  const { document } = setup(t, {
    catalog: [{ id: 'site-1', label: 'Obra 1', supportsPtz: true }],
    moveCamera: () => command.promise,
  });
  await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const video = document.querySelector('video');
  video.dispatchEvent(new document.defaultView.Event('playing'));
  document.querySelector('[data-camera-ptz]').click();
  document.querySelector('[data-camera-move="up"]').click();
  const feedback = document.querySelector('.cameras-player__control-status');
  assert.equal(feedback.textContent, 'Enviando comando…');

  document.querySelector('[data-camera-recordings]').click();
  document.querySelector('[data-camera-day]').value = '2026-11-23';
  document.querySelector('[data-camera-search]').click(); await flush();
  document.querySelector('[data-camera-recording]').click(); await flush();
  assert.equal(feedback.textContent, '');
  command.resolve();
  await flush();
  assert.equal(feedback.textContent, '');
});

test('movimenta a câmera ao vivo e abre gravação da data escolhida', async t => {
  const { document, moves, searches, archives } = setup(t, {
    accountKey: 'camera-viewer-a',
    catalog: [{ id: 'site-1', label: 'Obra 1', supportsPtz: true }],
  });
  await flush();
  document.querySelector('[data-camera-open]').click(); await flush();
  const { Event, localStorage } = document.defaultView;
  const video = document.querySelector('video');
  const livePreview = 'data:image/jpeg;base64,AAAA';
  simulateFrame(document, video, livePreview);
  video.dispatchEvent(new Event('playing'));
  document.querySelector('[data-camera-ptz]').click();
  assert.equal(document.querySelector('.cameras-player__ptz').hidden, false);
  document.querySelector('[data-camera-move="up"]').click();
  assert.equal(document.querySelector('.cameras-player__control-status').textContent, 'Enviando comando…');
  assert.deepEqual(moves, [{ id: 'site-1', direction: 'up' }], 'envia sem esperar pela reprodução');
  await flush();
  assert.deepEqual(moves, [{id:'site-1', direction:'up'}]);
  document.querySelector('[data-camera-recordings]').click();
  const day = document.querySelector('[data-camera-day]'); day.value='2026-11-23';
  document.querySelector('[data-camera-hour]').value='10';
  document.querySelector('[data-camera-search]').click(); await flush();
  assert.deepEqual(searches, [{id:'site-1',day:'2026-11-23',hour:'10'}]);
  document.querySelector('[data-camera-recording]').click(); await flush();
  assert.equal(archives[0].record,'record-1');
  assert.equal(document.querySelector('.cameras-player__saved-frame').hidden, true);
  assert.equal(document.querySelector('.cameras-player__drawer').dataset.open, 'false');
  assert.equal(document.activeElement, document.querySelector('[data-camera-dismiss]'));
  assert.equal(document.querySelector('[data-camera-move="up"]').disabled, true);
  simulateFrame(document, video, 'data:image/jpeg;base64,CCCC');
  video.dispatchEvent(new Event('playing'));
  document.defaultView.dispatchEvent(new Event('pagehide'));
  assert.equal(localStorage.length, 1);
  assert.equal(localStorage.getItem(localStorage.key(0)), livePreview);
  document.querySelector('[data-camera-live]').click(); await flush();
  video.dispatchEvent(new Event('canplay')); await flush();
  video.dispatchEvent(new Event('playing'));
  assert.equal(document.querySelector('[data-camera-move="up"]').disabled, false);
});
test('adiciona canais à direita da última câmera até completar a grade sem reabrir os vídeos', async t => {
  const ids = Array.from({ length: 21 }, (_, index) => `site-${index + 1}`);
  const { document, starts, grids } = setup(t, {
    useGrid: true, accountKey: 'conta',
    catalog: ids.map((id, index) => ({ id, label: `Obra ${index + 1}` })),
  });
  const { localStorage } = document.defaultView;
  const key = 'energetico:camera-visual:v1:conta';
  const saved = JSON.stringify([{ name: 'Portaria', cameraIds: ids.slice(0, 18) }]);
  localStorage.setItem(key, saved);
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open]').click();
  await flush();

  const videos = () => [...document.querySelectorAll('[data-camera-video]')];
  const add = () => document.querySelector('[data-camera-player-add]');
  const picker = () => document.querySelector('[data-camera-player-picker]');
  const existing = videos();
  assert.ok(add(), 'a grade incompleta oferece o botão de adição');
  assert.equal(add().parentElement.previousElementSibling, existing.at(-1).closest('.cameras-player__slot'));
  add().click();
  const choices = [...picker().querySelectorAll('input[type="checkbox"]')];
  assert.deepEqual(choices.map(input => input.value), ['site-19', 'site-20', 'site-21']);
  choices[0].click();
  picker().querySelector('button[type="button"]').click();
  assert.equal(picker(), null);
  assert.equal(document.activeElement, add());
  assert.deepEqual(videos(), existing);
  assert.equal(grids.length, 1);

  add().click();
  const [first, second, extra] = picker().querySelectorAll('input[type="checkbox"]');
  first.click();
  second.click();
  assert.equal(extra.disabled, true);
  picker().querySelector('button[type="submit"]').click();
  await flush();
  assert.equal(picker(), null);
  assert.equal(add(), null);
  assert.deepEqual(videos().slice(0, 18), existing);
  assert.deepEqual(videos().map(video => video.dataset.cameraVideo), ids.slice(0, 20));
  assert.deepEqual(grids.map(grid => grid.ids), [ids.slice(0, 18), ['site-19', 'site-20']]);
  assert.equal(starts.length, 20);
  assert.ok(starts.every(({ signal }) => !signal.aborted));
  assert.equal(localStorage.getItem(key), saved);

  videos()[19].parentElement.querySelector('[data-camera-dismiss]').click();
  assert.equal(add().parentElement.previousElementSibling, videos().at(-1).closest('.cameras-player__slot'));
  add().click();
  assert.deepEqual([...picker().querySelectorAll('input')].map(input => input.value), ['site-20', 'site-21']);
});

test('libera vagas do visual salvo para substituir câmeras offline durante a sessão', async t => {
  const ids = Array.from({ length: 22 }, (_, index) => `site-${index + 1}`);
  const offline = new Set(['site-19', 'site-20']);
  const timerControl = { cleared: [] };
  const { document, starts, grids } = setup(t, {
    useGrid: true, accountKey: 'conta', timerControl,
    cameraList: async () => ids.map((id, index) => ({ id, label: `Obra ${index + 1}`,
      status: offline.has(id) ? 'offline' : 'online' })),
  });
  Object.defineProperty(document, 'hidden', { value: false });
  const { localStorage } = document.defaultView;
  const key = 'energetico:camera-visual:v1:conta';
  const saved = JSON.stringify([{ name: 'Portaria', cameraIds: ids.slice(0, 20) }]);
  localStorage.setItem(key, saved);
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open]').click();
  await flush();
  const videos = () => [...document.querySelectorAll('[data-camera-video]')];
  const add = () => document.querySelector('[data-camera-player-add]');
  const picker = () => document.querySelector('[data-camera-player-picker]');
  const existing = videos();
  assert.equal(existing.length, 18);
  assert.ok(add(), 'as câmeras offline não reservam a célula vaga');
  add().click();
  assert.deepEqual([...picker().querySelectorAll('input')].map(input => input.value), ['site-21', 'site-22']);
  assert.match(picker().textContent, /Vagas disponíveis: 2/);

  // Canceling leaves the original reservation intact, so a camera can still return.
  offline.delete('site-20');
  timerControl.callback();
  await flush();
  assert.equal(videos().length, 18, 'a escolha em andamento mantém a vaga livre');
  picker().querySelector('button[type="button"]').click();
  await flush();
  assert.equal(videos().length, 19);
  assert.equal(videos().at(-1).dataset.cameraVideo, 'site-20');
  assert.ok(add(), 'a última vaga continua disponível');

  add().click();
  assert.match(picker().textContent, /Vagas disponíveis: 1/);
  picker().querySelector('input[value="site-21"]').click();
  assert.equal(picker().querySelector('input[value="site-22"]').disabled, true);
  offline.delete('site-19');
  timerControl.callback();
  await flush();
  assert.equal(videos().length, 19);
  picker().querySelector('form').requestSubmit();
  await flush();
  assert.equal(picker(), null);
  assert.equal(add(), null);
  assert.deepEqual(videos().slice(0, 18), existing);
  assert.deepEqual(videos().map(video => video.dataset.cameraVideo), [...ids.slice(0, 18), 'site-20', 'site-21']);
  timerControl.callback();
  await flush();
  assert.equal(videos().length, 20, 'a câmera substituída não reaparece nesta sessão');
  assert.deepEqual(grids.map(grid => grid.ids), [ids.slice(0, 18), ['site-20'], ['site-21']]);
  assert.ok(starts.every(({ signal }) => !signal.aborted));
  assert.equal(localStorage.getItem(key), saved);
  document.querySelector('[data-camera-player-back]').click();
  assert.ok(document.querySelector('[data-camera-visual-save-on-exit]'));
  document.querySelector('[data-camera-visual-save-no]').click();
  document.querySelector('[data-camera-visual-open]').click();
  await flush();
  assert.deepEqual(videos().map(video => video.dataset.cameraVideo), ids.slice(0, 20));
  document.querySelector('[data-camera-video="site-19"]').closest('.cameras-player__tile')
    .querySelector('[data-camera-dismiss]').click();
  add().click();
  picker().querySelector('input[value="site-21"]').click();
  picker().querySelector('form').requestSubmit();
  document.querySelector('[data-camera-player-back]').click();
  document.querySelector('[data-camera-visual-save-on-exit] form').requestSubmit();
  await flush();
  assert.deepEqual(JSON.parse(localStorage.getItem(key))[0].cameraIds,
    [...ids.slice(0, 18), 'site-20', 'site-21']);
  document.querySelector('[data-camera-visual-open]').click();
  assert.deepEqual(playerOrder(document), [...ids.slice(0, 18), 'site-20', 'site-21']);
});

test('seletor mostra a última imagem salva de cada canal e informa quando ela não existe', async t => {
  const image = 'data:image/jpeg;base64,AAAA';
  const storage = new Map([['energetico:camera-preview:v1:conta:site-2', image]]);
  const catalog = Array.from({ length: 13 }, (_, index) => ({ id: `site-${index + 1}`, label: `Obra ${index + 1}` }));
  const { document } = setup(t, { catalog, accountKey: 'conta', storage: { getItem: key => storage.get(key) } });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (const { id } of catalog) {
    if (id !== 'site-2' && id !== 'site-3') document.querySelector(`[data-camera-select="${id}"]`).click();
  }
  document.querySelector('[data-camera-open-grid]').click();
  await flush();
  document.querySelector('[data-camera-player-add]').click();
  const picker = document.querySelector('[data-camera-player-picker]');
  const saved = picker.querySelector('input[value="site-2"]').closest('label');
  const missing = picker.querySelector('input[value="site-3"]').closest('label');
  assert.equal(saved.querySelector('img')?.getAttribute('src'), image);
  assert.match(missing.textContent, /Sem imagem disponível/);
  saved.click();
  assert.equal(saved.querySelector('input').checked, true);
});

test('abre uma câmera individual com seus controles e sem o botão de adicionar câmeras', async t => {
  const { document, starts } = setup(t);
  await flush();
  document.querySelector('[data-camera-open="site-1"]').click();
  await flush();
  assert.deepEqual(starts.map(item => item.id), ['site-1']);
  assert.ok(document.querySelector('[data-camera-video="site-1"]'));
  assert.ok(document.querySelector('[data-camera-recordings]'));
  assert.equal(document.querySelector('[data-camera-player-add]'), null);
});

test('retira a opção de adicionar durante o foco ou quando a grade perde a vaga', async t => {
  const catalog = Array.from({ length: 9 }, (_, index) => ({ id: `site-${index + 1}`, label: `Obra ${index + 1}` }));
  const { document } = setup(t, { catalog });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (const { id } of catalog) document.querySelector(`[data-camera-select="${id}"]`).click();
  document.querySelector('[data-camera-open-grid]').click();
  await flush();

  const addButton = () => document.querySelector('[data-camera-player-add]');
  const video = document.querySelector('[data-camera-video="site-1"]');
  assert.ok(addButton());
  video.click();
  video.click();
  assert.equal(video.parentElement.dataset.focused, 'true');
  assert.equal(addButton(), null);
  video.click();
  video.click();
  assert.equal(video.parentElement.dataset.focused, 'false');
  assert.ok(addButton());

  document.querySelector('[data-camera-video="site-9"]').parentElement.querySelector('[data-camera-dismiss]').click();
  assert.equal(document.querySelectorAll('[data-camera-video]').length, 8);
  assert.equal(addButton(), null);
});

test('grade seleciona até vinte canais e abre todas simultaneamente', async t => {
  const lastImage = 'data:image/jpeg;base64,AAAA';
  const storage = new Map([['energetico:camera-preview:v1:owner:site-2', lastImage]]);
  const { document, starts, grids } = setup(t, {
    useGrid: true, accountKey: 'owner', storage: { getItem: key => storage.get(key) },
    catalog: Array.from({ length: 21 }, (_, index) => ({ id: `site-${index + 1}`, label: `Obra ${index + 1}` })),
  }); await flush();
  document.querySelector('[data-camera-grid]').click();
  for (let i = 0; i < 20; i++) {
    document.querySelectorAll('[data-camera-select]')[i].click();
  }
  assert.equal(document.querySelectorAll('[data-camera-select]')[20].disabled, true);
  assert.equal(document.querySelector('[data-camera-count]').textContent, '20 de 20 selecionadas');
  document.querySelector('[data-camera-open-grid]').click();
  const savedFrames = [...document.querySelectorAll('.cameras-player__saved-frame:not([hidden])')];
  assert.deepEqual(savedFrames.map(frame => frame.querySelector('img').src), [lastImage]);
  await flush();
  const selected = Array.from({ length: 20 }, (_, index) => `site-${index + 1}`);
  assert.deepEqual(grids.map(grid => grid.ids), [selected]);
  assert.deepEqual(starts.map(item => item.id), selected);
  const videos = [...document.querySelectorAll('.cameras-player__stage video')];
  assert.equal(videos.length, 20);
  assert.equal(document.querySelector('[data-camera-player-add]'), null);
  assert.ok(videos.every(video => !video.controls && video.muted && video.playsInline));
  const { Event, MouseEvent } = document.defaultView;
  const resumed = [];
  const paused = new Set();
  for (const video of videos) {
    Object.defineProperty(video, 'paused', { get: () => paused.has(video) });
    video.play = async () => {
      paused.delete(video);
      resumed.push(video);
    };
    video.dispatchEvent(new Event('playing'));
  }
  const stage = document.querySelector('.cameras-player__stage');
  const tiles = [...stage.querySelectorAll('.cameras-player__tile')];
  const doubleTap = video => {
    for (let tap = 0; tap < 2; tap++) {
      video.dispatchEvent(new MouseEvent('click', { clientX: 12, clientY: 18 }));
    }
  };
  for (const index of [4, 2, 4]) {
    const focusedVideo = videos[index];
    doubleTap(focusedVideo);
    assert.equal(stage.dataset.focused, 'true');
    assert.deepEqual(tiles.filter(tile => !tile.hasAttribute('inert')), [tiles[index]]);
    assert.ok(tiles.every(tile => !tile.hidden));
    paused.add(videos[0]);
    doubleTap(focusedVideo);
    assert.equal(stage.dataset.focused, 'false');
    assert.ok(tiles.every(tile => !tile.hidden && !tile.hasAttribute('inert')));
    assert.deepEqual([...stage.querySelectorAll('video')], videos);
  }
  assert.deepEqual(resumed, [videos[0], videos[0], videos[0]]);
  assert.deepEqual(starts.map(item => item.id), selected);
  document.querySelector('[data-camera-player-back]').click();
  assert.ok(starts.every(item => item.signal.aborted));
  assert.equal(grids[0].signal.aborted, true);
});

test('edita o nome pelo lápis, persiste por câmera e isola a conta', async t => {
  const storageWindow = new JSDOM('', { url: 'https://storage.example.com' });
  t.after(() => storageWindow.window.close());
  const accountKey = 'bernardo@example.com';
  const storage = storageWindow.window.localStorage;
  const first = setup(t, { accountKey, storage, useGrid: true });
  await flush();
  first.document.querySelector('[data-camera-grid]').click();

  const pencil = first.document.querySelector('[data-camera-rename="site-2"]');
  assert.ok(pencil, 'câmeras com um só canal também podem ser renomeadas');
  const heading = pencil.closest('.camera-group__heading');
  const title = heading.querySelector('h2');
  assert.ok(title.compareDocumentPosition(pencil) & first.document.defaultView.Node.DOCUMENT_POSITION_FOLLOWING,
    'o lápis deve vir depois do nome da câmera');
  assert.equal(pencil.getAttribute('aria-label'), 'Editar nome da câmera Obra 2');
  pencil.click();
  const editor = first.document.querySelector('[data-camera-name-editor]');
  const input = editor?.querySelector('[data-camera-name-input]');
  assert.ok(editor?.open);
  assert.equal(input.value, 'Obra 2');
  assert.equal(input.maxLength, 120);
  assert.equal(first.document.querySelector('.cameras-player'), null, 'editar não deve abrir o vídeo');

  input.value = 'Portão principal';
  editor.querySelector('[data-camera-name-form]').dispatchEvent(new first.document.defaultView.Event('submit', {
    bubbles: true, cancelable: true,
  }));
  await flush();

  assert.equal(first.document.querySelector('[data-camera-open="site-2"]')?.getAttribute('aria-label'), 'Selecionar Portão principal · Canal 1');
  assert.equal(storage.getItem('energetico:camera-name:v2:bernardo%40example.com:site-2'), 'Portão principal');
  assert.equal(first.document.activeElement, first.document.querySelector('[data-camera-rename="site-2"]'));
  assert.equal(first.document.querySelector('[data-camera-count]').textContent, '0 de 20 selecionadas');
  first.document.querySelector('[data-camera-grid]').click();
  first.document.querySelector('[data-camera-open="site-2"]').click(); await flush();
  assert.equal(first.document.querySelector('.cameras-player__title').textContent, 'Portão principal · Canal 1');
  first.view.close();

  const reopened = setup(t, { accountKey, storage });
  await flush();
  assert.equal(reopened.document.querySelector('#camera-group-site-2')?.textContent, 'Portão principal');
  reopened.view.close();

  const otherAccount = setup(t, { accountKey: 'outra-conta@example.com', storage });
  await flush();
  assert.equal(otherAccount.document.querySelector('#camera-group-site-2')?.textContent, 'Obra 2');
  otherAccount.view.close();
});

test('recusa nome vazio, cancela e informa erro quando o armazenamento falha', async t => {
  const key = 'energetico:camera-name:v2:conta:site-1';
  const values = new Map();
  const storage = {
    getItem: name => values.get(name) ?? null,
    setItem(name, value) { throw new Error('storage denied'); },
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    removeItem(name) { values.delete(name); },
  };
  const { document } = setup(t, { accountKey: 'conta', storage });
  await flush();

  const pencil = document.querySelector('[data-camera-rename="site-1"]');
  pencil.click();
  let editor = document.querySelector('[data-camera-name-editor]');
  let input = editor.querySelector('[data-camera-name-input]');
  input.value = '   ';
  editor.querySelector('[data-camera-name-form]').dispatchEvent(new document.defaultView.Event('submit', {
    bubbles: true, cancelable: true,
  }));
  assert.equal(editor.open, true);
  assert.match(editor.querySelector('[role="alert"]').textContent, /digite um nome/i);
  assert.equal(document.querySelector('.camera-group__title').textContent, 'Obra 1');
  assert.equal(storage.getItem(key), null);

  editor.querySelector('[data-camera-name-cancel]').click();
  assert.equal(document.querySelector('[data-camera-name-editor]'), null);
  assert.equal(document.activeElement, pencil);

  pencil.click();
  editor = document.querySelector('[data-camera-name-editor]');
  input = editor.querySelector('[data-camera-name-input]');

  input.value = 'Portão';
  editor.querySelector('[data-camera-name-form]').dispatchEvent(new document.defaultView.Event('submit', {
    bubbles: true, cancelable: true,
  }));
  assert.equal(editor.open, true);
  assert.match(editor.querySelector('[role="alert"]').textContent, /não foi possível salvar/i);
  assert.equal(document.querySelector('.camera-group__title').textContent, 'Obra 1');
  assert.equal(storage.getItem(key), null);

  editor.dispatchEvent(new document.defaultView.Event('cancel', { cancelable: true }));
  assert.equal(document.querySelector('[data-camera-name-editor]'), null);
  assert.equal(document.activeElement, pencil);
});

test('cria visual a partir das câmeras escolhidas, pede o nome e persiste por conta', async t => {
  const accountKey = 'bernardo@example.com';
  const saved = [];
  const visualService = {
    listVisuals: async () => [...saved],
    createVisual: async visual => {
      saved.push(visual);
      return visual;
    },
  };
  const first = setup(t, { accountKey, visualService, useGrid: true });
  await flush();

  const visualsTab = first.document.querySelector('[data-camera-tab="visuals"]');
  assert.ok(visualsTab, 'a tela deve oferecer a aba Visuais');
  visualsTab.click();
  const create = first.document.querySelector('[data-camera-create-visual]');
  assert.ok(create);
  create.click();
  first.document.querySelector('[data-camera-select="site-4"]').click();
  first.document.querySelector('[data-camera-select="site-2"]').click();
  assert.equal(first.document.querySelector('[data-camera-count]').textContent, '2 de 20 selecionadas');
  first.document.querySelector('[data-camera-open-grid]').click();

  const editor = first.document.querySelector('[data-camera-visual-editor]');
  const input = editor?.querySelector('[data-camera-visual-name]');
  assert.ok(editor?.open);
  assert.equal(input.maxLength, 120);
  input.value = 'Portão e pátio';
  editor.querySelector('[data-camera-visual-form]').dispatchEvent(new first.document.defaultView.Event('submit', {
    bubbles: true, cancelable: true,
  }));
  await flush();

  const key = 'energetico:camera-visual:v1:bernardo%40example.com';
  assert.equal(first.document.defaultView.localStorage.getItem(key), null);
  assert.match(saved[0]?.id ?? '', /^[a-f0-9]{32}$/);
  assert.deepEqual(saved, [{ id: saved[0].id, name: 'Portão e pátio', cameraIds: ['site-2', 'site-4'] }]);
  assert.equal(first.document.querySelector('[data-camera-tab="visuals"]').getAttribute('aria-selected'), 'true');
  assert.equal(first.document.querySelector('[data-camera-visual-card] strong').textContent, 'Portão e pátio');
  assert.equal(first.document.querySelector('.cameras-player'), null, 'salvar o visual não deve abrir uma câmera');
  first.view.close();

  const reopened = setup(t, { accountKey, visualService });
  await flush();
  reopened.document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  assert.equal(reopened.document.querySelector('[data-camera-visual-card] strong').textContent, 'Portão e pátio');
  reopened.view.close();

  const otherAccount = setup(t, { accountKey: 'outra-conta@example.com', visualService: { listVisuals: async () => [] } });
  await flush();
  otherAccount.document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  assert.equal(otherAccount.document.querySelectorAll('[data-camera-visual-card]').length, 0);
  assert.match(otherAccount.document.querySelector('[role="status"]').textContent, /nenhum visual/i);
});

test('renomeia o visual escolhido pelo lápis e preserva as câmeras e os demais visuais', async t => {
  const saved = [
    { id: 'a'.repeat(32), name: 'VISUAL 1', cameraIds: ['site-1'] },
    { id: 'b'.repeat(32), name: 'VISUAL 1', cameraIds: ['site-3', 'site-2'] },
  ];
  let server = [...saved];
  let failWrite = false;
  const visualService = {
    listVisuals: async () => [...server],
    renameVisual: async ({ id, name, previousName }) => {
      assert.equal(id, saved[1].id);
      assert.equal(previousName, saved[1].name);
      if (failWrite) throw new Error('Serviço indisponível');
      const next = { ...server.find(visual => visual.id === id), name };
      server = server.map(visual => visual.id === id ? next : visual);
      return next;
    },
  };
  const { document, grids, starts } = setup(t, { visualService, accountKey: 'conta', useGrid: true });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  const pencil = () => document.querySelector('[data-camera-visual-rename="1"]');
  const title = () => document.querySelector('[data-camera-visual-card="1"] strong').textContent;
  const editor = () => document.querySelector('[data-camera-visual-editor]');
  const input = () => editor().querySelector('[data-camera-visual-name]');
  const submit = () => editor().querySelector('[data-camera-visual-form]').dispatchEvent(
    new document.defaultView.Event('submit', { bubbles: true, cancelable: true }),
  );

  assert.equal(pencil()?.getAttribute('aria-label'), 'Editar nome do visual VISUAL 1');
  pencil().click();
  assert.equal(editor().querySelector('h2').textContent, 'Editar nome do visual');
  assert.equal(input().value, 'VISUAL 1');
  input().value = 'Rascunho';
  editor().querySelector('[data-camera-visual-cancel]').click();
  assert.equal(editor(), null);
  assert.equal(document.activeElement, pencil());
  assert.deepEqual(server, saved);

  pencil().click();
  input().value = '  ';
  submit();
  assert.match(editor().querySelector('[role="alert"]').textContent, /digite um nome para o visual/i);
  assert.equal(title(), 'VISUAL 1');
  input().value = '  Portão e pátio  ';
  failWrite = true;
  submit();
  await flush();
  assert.match(editor().querySelector('[role="alert"]').textContent, /não foi possível salvar/i);
  assert.equal(title(), 'VISUAL 1');
  assert.deepEqual(server, saved);

  failWrite = false;
  const addedElsewhere = { id: 'c'.repeat(32), name: 'Entrada', cameraIds: ['site-4'] };
  server = [...saved, addedElsewhere];
  submit();
  await flush();
  assert.equal(editor(), null);
  assert.equal(document.activeElement, pencil());
  assert.equal(title(), 'Portão e pátio');
  assert.deepEqual(server, [saved[0], { ...saved[1], name: 'Portão e pátio' }, addedElsewhere]);
  assert.equal(starts.length, 0);

  const reopened = setup(t, { visualService, accountKey: 'conta', useGrid: true });
  await flush();
  reopened.document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  const open = reopened.document.querySelector('[data-camera-visual-open="1"]');
  assert.equal(open.getAttribute('aria-label'), 'Abrir visual Portão e pátio');
  open.click();
  assert.equal(reopened.document.querySelector('.cameras-player__title').textContent, 'Portão e pátio');
  assert.deepEqual(reopened.grids[0].ids, ['site-3', 'site-2']);
  assert.equal(grids.length, 0);
});

test('abre as câmeras de um visual pela grade na ordem salva', async t => {
  const storageWindow = new JSDOM('', { url: 'https://storage.example.com' });
  t.after(() => storageWindow.window.close());
  const storage = storageWindow.window.localStorage;
  storage.setItem('energetico:camera-visual:v1:conta', JSON.stringify([{
    name: 'Fundos', cameraIds: ['site-4', 'site-2'],
  }]));
  const image = 'data:image/jpeg;base64,AAAA';
  storage.setItem('energetico:camera-preview:v1:conta:site-4', image);
  const { document, grids, starts } = setup(t, { accountKey: 'conta', storage, useGrid: true });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open="0"]').click();
  assert.equal(document.querySelector('.cameras-player__saved-frame:not([hidden]) img')?.src, image);
  await flush();

  assert.deepEqual(grids.map(grid => grid.ids), [['site-4', 'site-2']]);
  assert.deepEqual(starts.map(item => item.id), ['site-4', 'site-2']);
  assert.equal(document.querySelector('.cameras-player__title').textContent, 'Fundos');
  assert.equal(document.querySelectorAll('.cameras-player__stage video').length, 2);
});

function dragChannel(document, from, to, pointerType = 'mouse', { cancel = false } = {}) {
  const video = id => document.querySelector(`[data-camera-video="${id}"]`);
  const source = video(from);
  const grid = source.closest('.cameras-player__grid');
  document.elementFromPoint = x => x > 100 ? video(to) : source;
  const send = (target, type, x) => target.dispatchEvent(new document.defaultView.PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: 1, pointerType, isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: 30,
  }));
  send(source, 'pointerdown', 20);
  send(grid, 'pointermove', 130);
  send(grid, cancel ? 'pointercancel' : 'pointerup', 130);
}

function playerOrder(document) {
  return [...document.querySelectorAll('.cameras-player__grid video')]
    .sort((first, second) => Number(first.closest('.cameras-player__slot').style.order)
      - Number(second.closest('.cameras-player__slot').style.order))
    .map(video => video.dataset.cameraVideo);
}

test('arrasta um canal de um visual salvo, preserva os canais ausentes e reabre na nova ordem', async t => {
  const initial = { id: 'a'.repeat(32), name: 'Entrada', cameraRevision: 0,
    cameraIds: ['patio-2', 'missing-camera', 'other', 'patio-1'] };
  let saved = initial;
  const writes = [];
  const visualService = {
    listVisuals: async () => [saved],
    editVisualCameras: async edit => {
      writes.push(edit);
      saved = { ...saved, cameraIds: edit.cameraIds, cameraRevision: edit.cameraRevision + 1 };
      return saved;
    },
  };
  const open = async () => {
    const view = setup(t, { catalog: mixedCatalog, accountKey: 'conta', visualService, useGrid: true });
    await flush();
    view.document.querySelector('[data-camera-tab="visuals"]').click();
    await flush();
    view.document.querySelector('[data-camera-visual-open]').click();
    return view;
  };
  const { document, starts, grids } = await open();
  assert.deepEqual(playerOrder(document), ['patio-2', 'other', 'patio-1']);
  const patio = document.querySelector('[data-camera-video="patio-1"]');
  dragChannel(document, 'patio-1', 'patio-2');
  assert.deepEqual(playerOrder(document), ['patio-1', 'patio-2', 'other']);
  assert.equal(document.querySelector('[data-camera-video="patio-1"]'), patio);
  await flush();
  assert.equal(starts.length, 3);
  assert.ok(starts.every(({ signal }) => !signal.aborted));
  assert.deepEqual(writes, [{
    id: initial.id, cameraRevision: 0, previousCameraIds: initial.cameraIds,
    cameraIds: ['patio-1', 'missing-camera', 'patio-2', 'other'],
  }]);
  document.querySelector('[data-camera-player-back]').click();
  document.querySelector('[data-camera-visual-open]').click();
  assert.deepEqual(grids.at(-1).ids, ['patio-1', 'patio-2', 'other']);
  assert.deepEqual((await open()).grids[0].ids, ['patio-1', 'patio-2', 'other']);
});

test('permite arrastar com toque e desfaz a mudança de ordem se a gravação falhar', async t => {
  let saved = { id: 'a'.repeat(32), name: 'Entrada', cameraRevision: 0, cameraIds: ['site-1', 'site-2'] };
  let writes = 0;
  const { document } = setup(t, { accountKey: 'conta', visualService: {
    listVisuals: async () => [saved],
    editVisualCameras: async edit => {
      if (++writes === 1) throw new Error('Sem conexão');
      saved = { ...saved, cameraIds: edit.cameraIds, cameraRevision: 1 };
      return saved;
    },
  } });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  document.querySelector('[data-camera-visual-open]').click();
  dragChannel(document, 'site-2', 'site-1', 'touch', { cancel: true });
  assert.deepEqual(playerOrder(document), ['site-1', 'site-2']);
  assert.equal(writes, 0);

  dragChannel(document, 'site-2', 'site-1', 'touch');
  assert.deepEqual(playerOrder(document), ['site-2', 'site-1']);
  await flush();
  assert.deepEqual(playerOrder(document), ['site-1', 'site-2']);
  assert.match(document.querySelector('.cameras-player__visual-notice').textContent, /não foi possível salvar/i);

  dragChannel(document, 'site-2', 'site-1', 'touch');
  await flush();
  assert.deepEqual(saved.cameraIds, ['site-2', 'site-1']);
});

test('arrastar na grade temporária insere antes da câmera de destino mantendo o duplo toque para ampliar', async t => {
  const { document } = setup(t, { useGrid: true });
  await flush();
  document.querySelector('[data-camera-grid]').click();
  for (const id of ['site-1', 'site-2', 'site-3', 'site-4']) document.querySelector(`[data-camera-select="${id}"]`).click();
  document.querySelector('[data-camera-open-grid]').click();
  dragChannel(document, 'site-4', 'site-1', 'touch');
  assert.deepEqual(playerOrder(document), ['site-4', 'site-1', 'site-2', 'site-3']);
  dragChannel(document, 'site-4', 'site-3', 'touch');
  assert.deepEqual(playerOrder(document), ['site-1', 'site-2', 'site-4', 'site-3']);
  dragChannel(document, 'site-4', 'site-3', 'touch');
  assert.deepEqual(playerOrder(document), ['site-1', 'site-2', 'site-4', 'site-3']);
  const video = document.querySelector('[data-camera-video="site-1"]');
  video.click();
  video.click();
  assert.equal(video.closest('.cameras-player__tile').dataset.focused, 'true');
  dragChannel(document, 'site-1', 'site-3', 'touch');
  assert.deepEqual(playerOrder(document), ['site-1', 'site-2', 'site-4', 'site-3']);
});

test('salva as câmeras adicionadas e a nova ordem somente após confirmar a saída do visual', async t => {
  const catalog = Array.from({ length: 10 }, (_, index) => ({ id: `site-${index + 1}`, label: `Obra ${index + 1}` }));
  const originalIds = catalog.slice(0, 9).map(channel => channel.id);
  let saved = { id: 'a'.repeat(32), name: 'Entrada', cameraRevision: 0, cameraIds: originalIds };
  const { document } = setup(t, { catalog, accountKey: 'conta', visualService: {
    listVisuals: async () => [saved],
    editVisualCameras: async edit => {
      saved = { ...saved, cameraIds: edit.cameraIds, cameraRevision: 1 };
      return saved;
    },
  } });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  document.querySelector('[data-camera-visual-open]').click();
  document.querySelector('[data-camera-player-add]').click();
  const picker = document.querySelector('[data-camera-player-picker]');
  picker.querySelector('input[value="site-10"]').click();
  picker.querySelector('form').requestSubmit();
  dragChannel(document, 'site-4', 'site-1');
  await flush();
  const reorderedIds = ['site-4', ...originalIds.slice(0, 3), ...originalIds.slice(4)];
  assert.deepEqual(playerOrder(document), [...reorderedIds, 'site-10']);
  assert.deepEqual(saved.cameraIds, originalIds);
  document.querySelector('[data-camera-player-back]').click();
  const confirmation = document.querySelector('[data-camera-visual-save-on-exit]');
  assert.equal(confirmation.open, true);
  assert.deepEqual(saved.cameraIds, originalIds);
  confirmation.querySelector('form').requestSubmit();
  await flush();
  assert.equal(document.querySelector('.cameras-player'), null);
  assert.deepEqual(saved.cameraIds, [...reorderedIds, 'site-10']);
  assert.match(document.querySelector('.camera-visual-card__count').textContent, /10 câmeras/);
  document.querySelector('[data-camera-visual-open]').click();
  assert.deepEqual(playerOrder(document), [...reorderedIds, 'site-10']);
  document.querySelector('[data-camera-player-back]').click();
  assert.equal(document.querySelector('[data-camera-visual-save-on-exit]'), null);
});

test('mantém as câmeras e ordem salvas quando responde Não depois de uma substituição', async t => {
  const originalIds = Array.from({ length: 10 }, (_, index) => `site-${index + 1}`);
  const catalog = [...originalIds, 'site-11'].map(id => ({ id, label: id }));
  const saved = { id: 'a'.repeat(32), name: 'Entrada', cameraRevision: 0, cameraIds: originalIds };
  const writes = [];
  const { document } = setup(t, { catalog, accountKey: 'conta', visualService: {
    listVisuals: async () => [saved],
    editVisualCameras: async edit => { writes.push(edit); throw new Error('Não deveria salvar'); },
  } });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  document.querySelector('[data-camera-visual-open]').click();
  document.querySelector('[data-camera-video="site-2"]').closest('.cameras-player__tile')
    .querySelector('[data-camera-dismiss]').click();
  document.querySelector('[data-camera-player-add]').click();
  const picker = document.querySelector('[data-camera-player-picker]');
  picker.querySelector('input[value="site-11"]').click();
  picker.querySelector('form').requestSubmit();
  dragChannel(document, 'site-11', 'site-1');
  document.querySelector('[data-camera-player-back]').click();
  assert.equal(document.querySelector('[data-camera-visual-save-on-exit]').open, true);
  document.querySelector('[data-camera-visual-save-no]').click();
  assert.equal(document.querySelector('.cameras-player'), null);
  assert.deepEqual(writes, []);
  document.querySelector('[data-camera-visual-open]').click();
  assert.deepEqual(playerOrder(document), originalIds);
});

test('salva a substituição de uma câmera indisponível sem excluir outras que continuam pendentes', async t => {
  const visibleIds = Array.from({ length: 9 }, (_, index) => `site-${index + 1}`);
  const ids = ['missing-1', ...visibleIds.slice(0, 2), 'missing-2', ...visibleIds.slice(2)];
  const catalog = [...visibleIds, 'site-10'].map(id => ({ id, label: id }));
  const original = { id: 'a'.repeat(32), name: 'Entrada', cameraRevision: 2, cameraIds: ids };
  let saved = original;
  const writes = [];
  const { document } = setup(t, { catalog, accountKey: 'conta', visualService: {
    listVisuals: async () => [saved],
    editVisualCameras: async edit => {
      writes.push(edit);
      if (writes.length === 1) throw new Error('Sem conexão');
      saved = { ...saved, cameraIds: edit.cameraIds, cameraRevision: 3 };
      return saved;
    },
  } });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  document.querySelector('[data-camera-visual-open]').click();
  document.querySelector('[data-camera-player-add]').click();
  const picker = document.querySelector('[data-camera-player-picker]');
  picker.querySelector('input[value="site-10"]').click();
  picker.querySelector('form').requestSubmit();
  document.querySelector('.cameras-view').dispatchEvent(new document.defaultView.Event('cancel', { cancelable: true }));
  const confirmation = document.querySelector('[data-camera-visual-save-on-exit]');
  const expected = [...visibleIds.slice(0, 2), 'missing-2', ...visibleIds.slice(2), 'site-10'];
  confirmation.querySelector('form').requestSubmit();
  await flush();
  assert.match(confirmation.querySelector('[role="alert"]').textContent, /não foi possível atualizar/i);
  assert.equal(confirmation.open, true);
  assert.deepEqual(saved.cameraIds, ids);
  confirmation.querySelector('form').requestSubmit();
  await flush();
  assert.deepEqual(writes, [0, 1].map(() => ({ id: original.id, cameraRevision: 2,
    previousCameraIds: ids, cameraIds: expected })));
  assert.deepEqual(saved.cameraIds, expected);
  assert.equal(document.querySelector('.cameras-player'), null);
});

test('restaura a ordem dos canais restantes se a gravação falhar após ocultar um deles', async t => {
  const saved = { id: 'a'.repeat(32), name: 'Entrada', cameraRevision: 0, cameraIds: ['site-1', 'site-2', 'site-3'] };
  let rejectSave;
  const { document } = setup(t, { accountKey: 'conta', visualService: {
    listVisuals: async () => [saved],
    editVisualCameras: () => new Promise((_, reject) => { rejectSave = reject; }),
  } });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  document.querySelector('[data-camera-visual-open]').click();
  dragChannel(document, 'site-3', 'site-1');
  document.querySelector('[data-camera-video="site-2"]').closest('.cameras-player__tile')
    .querySelector('[data-camera-dismiss]').click();
  rejectSave(new Error('Sem conexão'));
  await flush();
  assert.deepEqual(playerOrder(document), ['site-1', 'site-3']);
});

test('não salva nome vazio nem confirma quando o servidor rejeita o visual', async t => {
  const attempts = [];
  const visualService = {
    listVisuals: async () => [],
    createVisual: async visual => {
      attempts.push(visual);
      throw new Error('Serviço indisponível');
    },
  };
  const { document } = setup(t, { accountKey: 'conta', visualService });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-create-visual]').click();
  document.querySelector('[data-camera-select="site-1"]').click();
  document.querySelector('[data-camera-open-grid]').click();
  const editor = document.querySelector('[data-camera-visual-editor]');
  const input = editor.querySelector('[data-camera-visual-name]');

  input.value = '  ';
  editor.querySelector('[data-camera-visual-form]').dispatchEvent(new document.defaultView.Event('submit', {
    bubbles: true, cancelable: true,
  }));
  assert.equal(editor.open, true);
  assert.match(editor.querySelector('[role="alert"]').textContent, /digite um nome para o visual/i);
  assert.equal(attempts.length, 0);

  input.value = 'Entrada';
  editor.querySelector('[data-camera-visual-form]').dispatchEvent(new document.defaultView.Event('submit', {
    bubbles: true, cancelable: true,
  }));
  await flush();
  assert.equal(editor.open, true);
  assert.equal(attempts.length, 1);
  assert.match(editor.querySelector('[role="alert"]').textContent, /não foi possível salvar/i);
  assert.equal(document.querySelectorAll('[data-camera-visual-card]').length, 0);
});

test('retoma a criação sem duplicar se a resposta se perder e o nome for corrigido', async t => {
  let saved;
  const visualService = {
    listVisuals: async () => saved ? [saved] : [],
    createVisual: async visual => {
      if (saved) {
        assert.deepEqual(visual, saved);
        return saved;
      }
      saved = visual;
      throw new Error('Resposta perdida');
    },
    renameVisual: async ({ id, name, previousName }) => {
      assert.equal(id, saved.id);
      assert.equal(previousName, saved.name);
      saved = { ...saved, name };
      return saved;
    },
  };
  const { document } = setup(t, { accountKey: 'conta', visualService });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-create-visual]').click();
  document.querySelector('[data-camera-select="site-1"]').click();
  document.querySelector('[data-camera-open-grid]').click();
  const editor = document.querySelector('[data-camera-visual-editor]');
  const input = editor.querySelector('[data-camera-visual-name]');
  const submit = () => editor.querySelector('[data-camera-visual-form]').dispatchEvent(
    new document.defaultView.Event('submit', { bubbles: true, cancelable: true }),
  );
  input.value = 'Entrada';
  submit();
  await flush();
  assert.match(editor.querySelector('[role="alert"]').textContent, /não foi possível salvar/i);
  input.value = 'Entrada da obra';
  submit();
  await flush();
  assert.equal(document.querySelector('[data-camera-visual-editor]'), null);
  assert.equal(document.querySelector('[data-camera-visual-card] strong').textContent, 'Entrada da obra');
  assert.equal(document.querySelectorAll('[data-camera-visual-card]').length, 1);
});

test('recoloca a câmera reativada no visual sem reiniciar as outras transmissões', async t => {
  const timerControl = { cleared: [] };
  let recoveredStatus = 'offline';
  const cameraIds = ['cam-1', 'cam-2', 'cam-3'];
  const { document, grids, starts } = setup(t, {
    timerControl, useGrid: true, accountKey: 'conta',
    cameraList: async () => [
      { id: 'cam-1', label: 'Portão', status: 'online' },
      { id: 'cam-2', label: 'Pátio', status: recoveredStatus },
      { id: 'cam-3', label: 'Garagem', status: 'online' },
    ],
  });
  Object.defineProperty(document, 'hidden', { value: false });
  const { defaultView: window } = document;
  const storageKey = 'energetico:camera-visual:v1:conta';
  window.localStorage.setItem(storageKey, JSON.stringify([{ name: 'Visual 1', cameraIds }]));
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open]').click();
  await flush();

  const videos = () => [...document.querySelectorAll('[data-camera-video]')];
  const [portao, garagem] = videos();
  assert.deepEqual(videos().map(video => video.dataset.cameraVideo), ['cam-1', 'cam-3']);
  assert.deepEqual(grids.map(({ ids }) => ids), [['cam-1', 'cam-3']]);
  assert.deepEqual(starts.map(({ id }) => id), ['cam-1', 'cam-3']);
  portao.dispatchEvent(new window.Event('playing'));
  portao.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));

  recoveredStatus = 'unknown';
  timerControl.callback();
  await flush();
  assert.deepEqual(starts.map(({ id }) => id), ['cam-1', 'cam-3']);

  recoveredStatus = 'online';
  timerControl.callback();
  await flush();
  assert.deepEqual(videos().map(video => video.dataset.cameraVideo), cameraIds);
  assert.equal(videos()[0], portao);
  assert.equal(videos()[2], garagem);
  assert.equal(portao.closest('.cameras-player__tile').dataset.focused, 'true');
  assert.ok(videos()[1].closest('.cameras-player__tile').hasAttribute('inert'));
  assert.deepEqual(starts.map(({ id }) => id), ['cam-1', 'cam-3', 'cam-2']);
  assert.ok(starts.every(({ signal }) => !signal.aborted));
  assert.equal(document.querySelector('.cameras-player__visual-notice').hidden, true);
  assert.deepEqual(JSON.parse(window.localStorage.getItem(storageKey))[0].cameraIds, cameraIds);

  document.querySelector('[data-camera-dismiss]').click();
  timerControl.callback();
  await flush();
  assert.deepEqual(videos().map(video => video.dataset.cameraVideo), ['cam-2', 'cam-3']);
  assert.equal(starts.length, 3);
});

test('mantém o visual aberto sem transmissões quando todas as câmeras estão inativas', async t => {
  const timerControl = { cleared: [] };
  let cameraStatus = 'offline';
  const { document, starts } = setup(t, {
    accountKey: 'conta', timerControl,
    cameraList: async () => [{ id: 'cam-1', label: 'Portão', status: cameraStatus }],
  });
  Object.defineProperty(document, 'hidden', { value: false });
  document.defaultView.localStorage.setItem('energetico:camera-visual:v1:conta',
    JSON.stringify([{ name: 'Visual 1', cameraIds: ['cam-1'] }]));
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open]').click();
  assert.equal(document.querySelector('.cameras-player__title').textContent, 'Visual 1');
  assert.match(document.querySelector('.cameras-player__visual-notice').textContent, /nenhuma câmera/i);
  assert.equal(document.querySelectorAll('[data-camera-video]').length, 0);
  assert.deepEqual(starts, []);

  cameraStatus = 'online';
  timerControl.callback();
  await flush();
  assert.equal(document.querySelector('[data-camera-video]').dataset.cameraVideo, 'cam-1');
  assert.ok(document.querySelector('[data-camera-recordings]'));
  assert.deepEqual(starts.map(({ id }) => id), ['cam-1']);
  document.querySelector('[data-camera-dismiss]').click();
  assert.equal(document.activeElement, document.querySelector('[data-camera-visual-open]'));
});

test('abre as câmeras disponíveis do visual sem exibir contagem de indisponíveis', async t => {
  const storageWindow = new JSDOM('', { url: 'https://storage.example.com' });
  t.after(() => storageWindow.window.close());
  const storage = storageWindow.window.localStorage;
  storage.setItem('energetico:camera-visual:v1:conta', JSON.stringify([{
    name: 'Entrada',
    cameraIds: ['missing-1', 'site-2', 'missing-2', 'missing-3', 'site-4', 'missing-4', 'missing-5'],
  }]));
  const { document, grids, starts } = setup(t, { accountKey: 'conta', storage, useGrid: true });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  document.querySelector('[data-camera-visual-open="0"]').click();
  await flush();
  assert.doesNotMatch(document.querySelector('[role="status"]').textContent, /5 câmeras.*não estão disponíveis/i);
  assert.deepEqual(grids.map(grid => grid.ids), [['site-2', 'site-4']]);
  assert.deepEqual(starts.map(item => item.id), ['site-2', 'site-4']);
  assert.equal(document.querySelector('.cameras-player__title').textContent, 'Entrada');
  assert.equal(document.querySelector('.cameras-player__visual-notice').hidden, true);
  document.querySelector('[data-camera-player-back]').click();
  await flush();

  storage.setItem('energetico:camera-visual:v1:conta', JSON.stringify([{
    name: 'Sem câmeras', cameraIds: ['missing-camera'],
  }]));
  const { document: emptyDocument, grids: emptyGrids } = setup(t, {
    accountKey: 'conta', storage, useGrid: true,
  });
  await flush();
  emptyDocument.querySelector('[data-camera-tab="visuals"]').click();
  emptyDocument.querySelector('[data-camera-visual-open="0"]').click();
  assert.equal(emptyDocument.querySelector('.cameras-player'), null);
  assert.match(emptyDocument.querySelector('[role="status"]').textContent, /nenhuma câmera deste visual/i);
  assert.deepEqual(emptyGrids, []);
});

test('ignora entradas inválidas do armazenamento sem perder visuais válidos', async t => {
  const storageWindow = new JSDOM('', { url: 'https://storage.example.com' });
  t.after(() => storageWindow.window.close());
  const storage = storageWindow.window.localStorage;
  storage.setItem('energetico:camera-visual:v1:conta', JSON.stringify([
    null,
    { name: '   ', cameraIds: ['site-1'] },
    { name: 'Sem câmeras', cameraIds: [] },
    { name: 'Pátio', cameraIds: ['site-4', 'site-4', null, 'site-2'] },
  ]));
  const { document, grids } = setup(t, { accountKey: 'conta', storage, useGrid: true });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();

  assert.equal(document.querySelectorAll('[data-camera-visual-card]').length, 1);
  assert.equal(document.querySelector('[data-camera-visual-card] strong').textContent, 'Pátio');
  assert.equal(document.querySelector('.camera-visual-card__count').textContent, '2 câmeras');
  document.querySelector('[data-camera-visual-open="0"]').click();
  await flush();
  assert.deepEqual(grids.map(grid => grid.ids), [['site-4', 'site-2']]);
});

test('exclui somente o visual confirmado e permite cancelar ou tentar novamente', async t => {
  let visuals = ['a', 'b'].map(letter => ({ id: letter.repeat(32), name: 'Portão', cameraIds: ['site-1'] }));
  let target = visuals[1].id;
  let attempts = 0, finish;
  const { document } = setup(t, { accountKey: 'conta', visualService: {
    listVisuals: async () => [...visuals],
    deleteVisual: async id => {
      assert.equal(id, target);
      if (++attempts === 1) throw new Error('offline');
      await new Promise(resolve => { finish = resolve; });
      visuals = visuals.filter(item => item.id !== id);
    },
  } });
  await flush();
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  const trigger = () => document.querySelector('[data-camera-visual-delete="1"]');
  const form = () => document.querySelector('[data-camera-visual-delete-form]');
  const submit = () => form().dispatchEvent(new document.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  trigger().click();
  assert.match(form().querySelector('h2').textContent, /Portão/);
  assert.equal(document.activeElement, form().querySelector('[data-camera-visual-cancel]'));
  document.activeElement.click();
  assert.equal(form(), null);
  assert.equal(attempts, 0);
  assert.equal(document.activeElement, trigger());
  trigger().click();
  submit();
  await flush();
  assert.match(form().querySelector('[role="alert"]').textContent, /Tente novamente/);
  assert.equal(document.querySelectorAll('[data-camera-visual-card]').length, 2);
  submit();
  submit();
  assert.equal(attempts, 2);
  finish();
  await flush();
  assert.equal(form(), null);
  assert.equal(document.querySelectorAll('[data-camera-visual-card]').length, 1);
  document.querySelector('[data-camera-tab="cameras"]').click();
  assert.equal(document.querySelectorAll('.camera-card').length, 10);
  document.querySelector('[data-camera-tab="visuals"]').click();
  await flush();
  target = visuals[0].id;
  document.querySelector('[data-camera-visual-delete="0"]').click();
  submit();
  finish();
  await flush();
  assert.equal(document.querySelectorAll('[data-camera-visual-card]').length, 0);
  assert.match(document.querySelector('[role="status"]').textContent, /Nenhum visual salvo/);
  assert.equal(document.activeElement, document.querySelector('[data-camera-create-visual]'));
});

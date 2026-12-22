import { reportOrientation } from '../native/report-orientation.js';
import { CAMERA_GRID_LIMIT as GRID_LIMIT } from '../chat/camera-grid-limit.js';
import { CAMERA_APPS } from '../chat/camera-apps.js';
import { bindStackedCameraPreview } from './cameras-stacked-preview.js';
import { bindCameraGridDrag } from './cameras-grid-drag.js';
import { createCameraTags } from './cameras-tags.js';
import { openCameraEnrollment } from './camera-enrollment.js';
import { compareCameraAddedAt, formatCameraAddedAt } from './camera-dates.js';

const THUMBNAIL_PREFIX = 'energetico:camera-preview:v1:';
const CAMERA_NAME_PREFIX = 'energetico:camera-name:v2:';
const LEGACY_CAMERA_NAME_PREFIX = 'energetico:camera-name:v1:';
const CAMERA_VISUAL_PREFIX = 'energetico:camera-visual:v1:';
const CAMERA_CHANNEL_SUFFIX = /(?:^\s*|\s*[-·•–—]\s*)canal\s+(\d+)\s*$/i;
const PENCIL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 16.5V20h3.5L18.7 8.8l-3.5-3.5L4 16.5Zm17-10.1a1 1 0 0 0 0-1.4l-2-2a1 1 0 0 0-1.4 0l-1.7 1.7 3.5 3.5L21 6.4Z"/></svg>';
const HLS_MIME = 'application/vnd.apple.mpegurl';
const H264_MIME = 'video/mp4; codecs="avc1.42E01E"';
const HEVC_MIME = 'video/mp4; codecs="hvc1.1.6.L120.B0"';
const GRID_NETWORK_RETRIES = 3;
const GRID_RECONNECT_DELAY_MS = 30_000;
const GRID_RECONNECT_JITTER_MS = 5_000;
const CAMERA_STATUS_REFRESH_MS = 60_000;
const LIVE_RENEWAL_INTERVAL_MS = 5 * 60_000;
const LIVE_WAIT_NOTICE_MS = 2_000;
const LIVE_STALL_MS = 20_000;
const LIVE_VIDEO_UNAVAILABLE_MS = 45_000;
const LIVE_STABLE_MS = 30_000;
const LIVE_RETRY_DELAY_MS = 4_000;
const LIVE_NETWORK_RETRIES = 2;
const LIVE_BACKGROUND_GRACE_MS = 8_000;
const CHANNEL_NO_SIGNAL = 'Canal sem sinal';

function thumbnailStoragePrefix(accountKey) {
  return accountKey ? `${THUMBNAIL_PREFIX}${encodeURIComponent(accountKey)}:` : '';
}

function cameraNameStoragePrefix(accountKey, prefix = CAMERA_NAME_PREFIX) {
  return accountKey ? `${prefix}${encodeURIComponent(accountKey)}:` : '';
}

function cameraVisualStorageKey(accountKey) {
  return accountKey ? `${CAMERA_VISUAL_PREFIX}${encodeURIComponent(accountKey)}` : '';
}

function isThumbnail(value) {
  return typeof value === 'string' && value.length <= 128_000
    && /^data:image\/jpeg;base64,[a-z0-9+/]+=*$/i.test(value);
}

function mediaSourceFor(window) {
  return window?.ManagedMediaSource ?? window?.MediaSource ?? window?.WebKitMediaSource;
}

function preferMediaSource(window, android) {
  const userAgent = window.navigator.userAgent;
  const windowsChromium = /\bWindows\b/.test(userAgent) && /\b(?:Chrome|Chromium)\//.test(userAgent);
  // Native HLS can advertise support and still stall while loading live segments.
  return (android || windowsChromium)
    && mediaSourceFor(window)?.isTypeSupported(H264_MIME) === true;
}

function canPlayHevc(video, preferMse) {
  if (!preferMse && video.canPlayType(HLS_MIME)) return Boolean(video.canPlayType(HEVC_MIME));
  return mediaSourceFor(video.ownerDocument.defaultView)?.isTypeSupported(HEVC_MIME) === true;
}

function hasPlaybackBuffer(video) {
  const { buffered, currentTime } = video;
  for (let index = 0; index < buffered.length; index++) {
    if (buffered.start(index) <= currentTime + 0.1 && buffered.end(index) > currentTime + 0.5) return true;
  }
  return false;
}

function catchUpNativePtz(video) {
  if (video.seeking) return;
  const { seekable, buffered, currentTime } = video;
  if (!seekable.length || !buffered.length) return;
  const live = seekable.length - 1;
  const loaded = buffered.length - 1;
  // Keep enough downloaded video to play smoothly through the seek.
  const target = Math.min(seekable.end(live) - 1.25, buffered.end(loaded) - 0.75);
  if (target > Math.max(currentTime + 1, seekable.start(live), buffered.start(loaded))) {
    video.currentTime = target;
  }
}

function groupCameraChannels(channels) {
  const groups = new Map();
  for (const channel of channels) {
    const key = typeof channel.cameraGroup === 'string' && channel.cameraGroup ? channel.cameraGroup : channel;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(channel);
  }
  return [...groups.values()];
}

function numberCameraChannels(group) {
  const reserved = new Set();
  const numbered = group.map(channel => {
    const number = Number(channel.label.match(CAMERA_CHANNEL_SUFFIX)?.[1]);
    if (!Number.isSafeInteger(number) || number < 1 || reserved.has(number)) return { channel, number: 0 };
    reserved.add(number);
    return { channel, number };
  });
  const representative = numbered.find(({ channel }) => channel.id === channel.cameraGroup);
  if (representative?.number === 0 && !reserved.has(1)) {
    representative.number = 1;
    reserved.add(1);
  }
  let next = 1;
  for (const entry of numbered) {
    if (entry.number) continue;
    while (reserved.has(next)) next++;
    entry.number = next++;
  }
  return numbered.sort((first, second) => first.number - second.number);
}

function channelDisplayName(channel) {
  return `${channel.cameraName} · ${channel.channelLabel}`;
}

function formatCameraLastOnline(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null;
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}

export function createCamerasView(documentRef) {
  let dialog, closeCurrent, suspendCurrent, resumeCurrent;

  function clearPreviews(accountKey) {
    const prefix = thumbnailStoragePrefix(accountKey);
    if (!prefix) return;
    try {
      const storage = documentRef.defaultView?.localStorage;
      for (let index = (storage?.length ?? 0) - 1; index >= 0; index--) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) storage.removeItem(key);
      }
    } catch { /* Preview storage is optional. */ }
  }

  function open({ accountKey, initialTab = 'cameras', list, listVisuals, createVisual, importVisual, renameVisual, editVisualCameras, deleteVisual,
    listTags, createTag, assignTag, addCamera, deleteCamera, listYooseeCameras, importYooseeCamera,
    start, prepareGrid, renewLive, playbackIsGone, move, listRecordings, playRecording }) {
    if (dialog) return true;
    const previousFocus = documentRef.activeElement;
    const page = new AbortController();
    let player, gridRequest, playback = [], playerChannels = [], channels = [], choosing = false;
    let refreshTimer = null, refreshing = false;
    let refreshAfterEnrollment = false;
    let enrollmentApps = [];
    let canDeleteCamera = false, catalogRevision = 0;
    let yooseeShareAccount = '';

    let leaseRenewal = null, nextLeaseRenewal = 0;
    let cameraGroups = [];
    const cameraHues = new Map();
    let activeTab = initialTab, creatingVisual = false, camerasLoaded = false, visuals = [];
    let editingVisual = null;
    let visualRefresh, visualSyncError = false, visualsLoaded = !listVisuals, savingVisual = false;
    const staleVisualOrders = new Set();
    let pendingLegacyVisuals = false;
    let cameraLoadError = '';
    let cameraOrientationBinding = null;
    let nameEditor = null, nameEditorReturnFocus = null, nameEditorCameraId = null;
    let cameraDeletion = null;
    let visualEditor = null, visualEditorReturnFocus = null;
    let playerReturnFocus = null, playerReturnChannelId = null;
    let refreshOpenVisual = null;
    let requestPlayerExit = null;
    let playerSuspended = false;
    let backgroundTimer = null, backgroundSince = null;
    let thumbnailsChanged = false;
    const selected = new Set();
    const thumbnails = new Map();
    const liveChannelSeenAt = new Map();
    const windowRef = documentRef.defaultView;
    const isIPhone = /\biPhone\b/.test(windowRef?.navigator.userAgent ?? '');

    function rememberLiveVideo(item) {
      if (item.mode === 'live' && item.connected) {
        liveChannelSeenAt.set(item.channelId, windowRef.Date.now());
      }
    }

    function hasRecentLiveVideo(channelId) {
      const seenAt = liveChannelSeenAt.get(channelId);
      return seenAt !== undefined && windowRef.Date.now() - seenAt < CAMERA_STATUS_REFRESH_MS;
    }

    function expireLiveVideoEvidence() {
      if (documentRef.hidden || !liveChannelSeenAt.size) return;
      const cutoff = windowRef.Date.now() - CAMERA_STATUS_REFRESH_MS;
      let expired = false;
      for (const [channelId, seenAt] of liveChannelSeenAt) {
        if (seenAt > cutoff) continue;
        liveChannelSeenAt.delete(channelId);
        expired = true;
      }
      if (!expired) return;
      playback[0]?.updateHeader?.();
      if (activeTab === 'visuals') updateInactiveTab();
      else renderUpdatedChannels();
    }

    const android = /\bAndroid\b/i.test(windowRef.navigator.userAgent);
    const preferMse = preferMediaSource(windowRef, android);
    const storagePrefix = thumbnailStoragePrefix(accountKey);
    const nameStoragePrefix = cameraNameStoragePrefix(accountKey);
    const legacyNameStoragePrefix = cameraNameStoragePrefix(accountKey, LEGACY_CAMERA_NAME_PREFIX);
    const visualStorageKey = cameraVisualStorageKey(accountKey);

    function readCameraName(prefix, cameraId) {
      if (!prefix) return '';
      try {
        const name = windowRef?.localStorage?.getItem(prefix + cameraId)?.trim();
        return name && name.length <= 120 ? name : '';
      } catch { return ''; /* Camera names remain usable when storage is unavailable. */ }
    }

    function loadCameraGroups(source) {
      return groupCameraChannels(source).map(group => {
        // Anchor the alias to a public ID independent of the catalog order.
        const byId = [...group].sort((first, second) => first.id.localeCompare(second.id));
        const numbered = numberCameraChannels(byId);
        const primary = numbered[0].channel;
        const cameraNameId = byId[0].id;
        // Space neighboring cameras around the color wheel before filtering the catalog.
        if (!cameraHues.has(cameraNameId)) cameraHues.set(cameraNameId, (212 + cameraHues.size * 137) % 360);
        const cameraName = readCameraName(nameStoragePrefix, cameraNameId)
          || readCameraName(legacyNameStoragePrefix, primary.id)
          || primary.cameraLabel || primary.label.replace(CAMERA_CHANNEL_SUFFIX, '').trim() || 'Câmera';
        const cameraApp = numbered.find(({ channel }) => Object.hasOwn(CAMERA_APPS, channel.cameraApp))?.channel.cameraApp;
        return numbered.map(({ channel, number }) => ({
          ...channel, cameraNameId, cameraName, cameraApp, channelLabel: `Canal ${number}`,
        }));
      });
    }

    function parseVisuals(value) {
      try {
        const saved = JSON.parse(value ?? '[]');
        if (!Array.isArray(saved)) return [];
        const valid = [];
        for (const item of saved) {
          if (!item || typeof item !== 'object' || typeof item.name !== 'string'
              || !Array.isArray(item.cameraIds)) continue;
          const name = item.name.trim().replace(/[\uD800-\uDFFF]/gu, '\ufffd');
          if (!name || name.length > 120) continue;
          const cameraIds = [];
          for (const value of item.cameraIds) {
            if (typeof value !== 'string' && typeof value !== 'number') continue;
            const id = String(value).trim();
            if (/^[a-z0-9-]{1,48}$/.test(id) && !cameraIds.includes(id)) cameraIds.push(id);
            if (cameraIds.length >= GRID_LIMIT) break;
          }
          if (cameraIds.length) valid.push({ name, cameraIds, ...(item.manualOrder === true && { manualOrder: true }) });
        }
        return valid;
      } catch { return []; }
    }

    function loadVisuals() {
      if (!visualStorageKey) return [];
      try {
        return parseVisuals(windowRef?.localStorage?.getItem(visualStorageKey));
      } catch { return []; }
    }

    async function migrateVisuals() {
      const imported = [];
      if (!visualStorageKey || !importVisual) return { imported, pending: [] };
      let storage, snapshot;
      try {
        storage = windowRef?.localStorage;
        snapshot = storage?.getItem(visualStorageKey);
      } catch { return { imported, pending: [] }; }
      if (!snapshot) {
        pendingLegacyVisuals = false;
        return { imported, pending: [] };
      }
      const legacy = parseVisuals(snapshot);
      const occurrences = new Map();
      for (const { name, cameraIds } of legacy) {
        const visual = { name, cameraIds };
        const key = JSON.stringify(visual);
        const occurrence = occurrences.get(key) ?? 0;
        occurrences.set(key, occurrence + 1);
        try {
          imported.push(await importVisual({ ...visual, occurrence }, { signal: page.signal }));
        } catch { break; }
        if (page.signal.aborted) break;
      }
      const pending = legacy.slice(imported.length);
      if (!pending.length && !page.signal.aborted) {
        try {
          if (storage.getItem(visualStorageKey) === snapshot) {
            storage.removeItem(visualStorageKey);
            pendingLegacyVisuals = false;
          }
        } catch { /* Retrying the same import does not duplicate it. */ }
      }
      return { imported: imported.filter(Boolean), pending };
    }

    function savedVisualStatus() {
      if (cameraLoadError) return cameraLoadError;
      if (visualSyncError) return 'Não foi possível sincronizar os visuais. Tente novamente em instantes.';
      if (!camerasLoaded) return 'Carregando câmeras…';
      if (visuals.length) return '';
      return visualsLoaded ? 'Nenhum visual salvo.' : 'Carregando visuais…';
    }

    function refreshVisuals() {
      if (!listVisuals || page.signal.aborted || player || savingVisual || visualEditor || editingVisual) return;
      if (visualRefresh) return visualRefresh;
      visualRefresh = (async () => {
        const { imported, pending } = await migrateVisuals();
        if (page.signal.aborted) return;
        let next;
        let failed = pending.length > 0;
        try {
          next = await listVisuals({ signal: page.signal });
        } catch {
          failed = true;
          next = [...new Map([...visuals.filter(visual => visual.id), ...imported]
            .map(visual => [visual.id, visual])).values()];
        }
        if (page.signal.aborted) return;
        next = [...next, ...pending];
        const changed = JSON.stringify(next) !== JSON.stringify(visuals);
        const updateStatus = changed || failed !== visualSyncError || !visualsLoaded;
        visualSyncError = failed;
        visualsLoaded = true;
        if (changed) {
          const focused = documentRef.activeElement;
          const rename = focused?.dataset.cameraVisualRename;
          const open = focused?.dataset.cameraVisualOpen;
          const edit = focused?.dataset.cameraVisualEdit;
          const remove = focused?.dataset.cameraVisualDelete;
          const focusedId = visuals[rename ?? open ?? edit ?? remove]?.id;
          visuals = next;
          if (activeTab === 'visuals') {
            render();
            const index = focusedId ? visuals.findIndex(visual => visual.id === focusedId) : -1;
            const action = remove !== undefined ? 'delete' : edit !== undefined ? 'edit' : rename !== undefined ? 'rename' : 'open';
            if (index >= 0) dialog.querySelector(`[data-camera-visual-${action}="${index}"]`)?.focus({ preventScroll: true });
          }
        }
        if (activeTab === 'visuals' && updateStatus) status.textContent = savedVisualStatus();
      })().finally(() => { visualRefresh = null; });
      return visualRefresh;
    }

    function loadThumbnails() {
      if (!storagePrefix) return;
      try {
        const storage = windowRef?.localStorage;
        for (const channel of channels) {
          const image = storage?.getItem(storagePrefix + channel.id);
          if (isThumbnail(image)) thumbnails.set(channel.id, image);
        }
      } catch { /* Preview storage is optional. */ }
    }

    function saveThumbnail(item) {
      const { video, channelId } = item;
      if (!item.connected || item.mode !== 'live' || item.controller.signal.aborted
          || video.readyState < 2 || !video.videoWidth || !video.videoHeight
          || item.thumbnailTime === video.currentTime) return;
      try {
        const canvas = documentRef.createElement('canvas');
        const scale = Math.min(1, 384 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = canvas.toDataURL('image/jpeg', 0.65);
        if (!isThumbnail(image)) return;
        thumbnails.set(channelId, image);
        item.thumbnailTime = video.currentTime;
        thumbnailsChanged = true;
        if (storagePrefix) windowRef?.localStorage?.setItem(storagePrefix + channelId, image);
      } catch { /* Canvas or storage access may be unavailable while video can still play. */ }
    }

    function saveCurrentThumbnails() {
      playback.forEach(saveThumbnail);
    }

    function updateSavedFrame(item) {
      const image = item.mode === 'live' ? thumbnails.get(item.channelId) : null;
      item.savedFrame.hidden = !image;
      if (image && item.savedFrameImage.getAttribute('src') !== image) item.savedFrameImage.src = image;
      item.stackedPreview?.refresh();
    }

    dialog = documentRef.createElement("dialog");
    dialog.className = "cameras-view";
    dialog.setAttribute("aria-label", "Câmeras");
    dialog.innerHTML = `
      <header class="cameras-header">
        <div class="cameras-header__bar"><button type="button" data-camera-back aria-label="Voltar">‹</button>
        <h1 id="camera-heading" data-camera-heading>Câmeras</h1>
        <button type="button" data-camera-add aria-label="Adicionar câmera" title="Adicionar câmera" hidden>+</button><button type="button" data-camera-grid aria-label="Selecionar várias câmeras" title="Selecionar várias câmeras">▦</button>
        <button class="cameras-header__create-tag" type="button" data-camera-create-tag hidden disabled>Criar tarja</button></div>
        <nav class="cameras-header__tabs" data-camera-tabs role="tablist" aria-label="Navegação de câmeras">
          <button type="button" id="camera-tab-cameras" role="tab" aria-selected="true" data-camera-tab="cameras">Câmeras</button>
          <button type="button" id="camera-tab-visuals" role="tab" aria-selected="false" data-camera-tab="visuals">Visuais</button>
          <button type="button" id="camera-tab-inactive" role="tab" aria-selected="false" data-camera-tab="inactive" hidden></button>
        </nav>
      </header>
      <main class="cameras-list" id="camera-panel" role="tabpanel" aria-labelledby="camera-tab-cameras">
        <p role="status" aria-live="polite"></p>
        <p class="camera-enrollment__status" data-camera-enrollment-notice role="status"></p>
        <div class="camera-filters" data-camera-filters hidden>
          <div class="camera-filters__field" data-camera-tag-toolbar hidden>
            <label for="camera-tag-filter">Filtrar por tarja</label>
            <div class="camera-filters__control">
              <select id="camera-tag-filter" data-camera-tag-filter disabled><option value="">Todas as câmeras</option></select>
              <button type="button" data-camera-tag-clear aria-label="Limpar filtro de tarja" hidden>×</button>
            </div>
          </div>
          <div class="camera-filters__field">
            <label for="camera-app-filter">Filtrar por aplicativo</label>
            <select id="camera-app-filter" data-camera-app-filter>
              <option value="">Todos</option>
              ${['yoosee', 'icsee'].map(id => `<option value="${id}">${CAMERA_APPS[id]}</option>`).join('')}
            </select>
          </div>
          <span data-camera-tag-status aria-live="polite"></span>
          <button type="button" data-camera-tag-retry hidden>Tentar novamente</button>
        </div>
        <div class="camera-summary" data-camera-summary aria-live="polite" aria-atomic="true" hidden>
          <div class="camera-summary__cluster">
            <span>Câmeras <strong data-camera-summary-count="cameras"></strong></span>
            <span aria-hidden="true">/</span>
            <span>Canais <strong data-camera-summary-count="channels"></strong></span>
          </div>
          <div class="camera-summary__cluster">
            <span>On-line <strong data-camera-summary-count="online"></strong></span>
            <span><span aria-hidden="true">/</span> Off-line <strong data-camera-summary-count="offline"></strong></span>
            <span><span aria-hidden="true">/</span> Total <strong data-camera-summary-count="total"></strong></span>
          </div>
        </div>
        <button class="camera-visuals__create" type="button" data-camera-create-visual hidden>＋ Criar visual</button>
        <div data-camera-cards></div>
      </main>
      <footer class="cameras-selection" hidden><span data-camera-count></span>
        <div class="cameras-selection__actions"><button type="button" data-camera-create-cancel hidden>Cancelar</button>
          <button type="button" data-camera-open-grid disabled>Abrir câmeras</button></div></footer>`;
    const status = dialog.querySelector('[role=status]');
    const cards = dialog.querySelector('[data-camera-cards]');
    const selection = dialog.querySelector('.cameras-selection');
    const background = Array.from(dialog.children);
    const gridButton = dialog.querySelector('[data-camera-grid]');
    const addButton = dialog.querySelector('[data-camera-add]');
    const enrollmentNotice = dialog.querySelector('[data-camera-enrollment-notice]');
    const gridOpen = dialog.querySelector('[data-camera-open-grid]');
    const gridCancel = dialog.querySelector('[data-camera-create-cancel]');
    const cameraBack = dialog.querySelector('[data-camera-back]');
    const count = dialog.querySelector('[data-camera-count]');
    const heading = dialog.querySelector('[data-camera-heading]');
    const tabs = dialog.querySelector('[data-camera-tabs]');
    const cameraTab = dialog.querySelector('[data-camera-tab="cameras"]');
    const visualsTab = dialog.querySelector('[data-camera-tab="visuals"]');
    const inactiveTab = dialog.querySelector('[data-camera-tab="inactive"]');
    const createVisualButton = dialog.querySelector('[data-camera-create-visual]');
    const cameraPanel = dialog.querySelector('#camera-panel');
    const filters = dialog.querySelector('[data-camera-filters]');
    const summary = dialog.querySelector('[data-camera-summary]');
    const summaryCounts = summary.querySelectorAll('[data-camera-summary-count]');
    const appFilter = dialog.querySelector('[data-camera-app-filter]');
    appFilter.addEventListener('change', renderUpdatedChannels);
    const cameraTags = createCameraTags({ view: dialog, listTags, createTag, assignTag, signal: page.signal,
      onChange: () => {
        if (activeTab !== 'visuals' && !creatingVisual && !editingVisual) renderUpdatedChannels();
      } });
    addButton.addEventListener('click', () => {
      if (addButton.hidden) return;
      enrollmentNotice.textContent = '';
      openCameraEnrollment({
        trigger: addButton, apps: enrollmentApps, yooseeShareAccount, addCamera, listYooseeCameras, importYooseeCamera, signal: page.signal,
        onAdded: (app, count, replacementId) => {
          if (appFilter.value && appFilter.value !== app) appFilter.value = '';
          if (cameraTags?.filtering) dialog.querySelector('[data-camera-tag-clear]').click();
          if (replacementId) {
            // The name supplied during replacement supersedes this device's prior nickname.
            try {
              for (const prefix of [nameStoragePrefix, legacyNameStoragePrefix]) {
                if (prefix) windowRef?.localStorage.removeItem(prefix + replacementId);
              }
            } catch { /* Local nicknames are optional. */ }
          }
          enrollmentNotice.textContent = replacementId ? 'Câmera substituída.'
            : count === 1 ? 'Câmera adicionada.' : count + ' câmeras adicionadas.';
          void refreshChannels({ afterEnrollment: true });
        },
      });
    });
    const make = (tag, className, text) => {
      const node = documentRef.createElement(tag);
      node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };

    function closeNameEditor({ restoreFocus = true } = {}) {
      if (!nameEditor) return;
      const editor = nameEditor;
      const cameraId = nameEditorCameraId;
      nameEditor = null;
      nameEditorCameraId = null;
      if (editor.open && typeof editor.close === 'function') editor.close();
      editor.remove();
      if (restoreFocus) {
        const target = nameEditorReturnFocus?.isConnected ? nameEditorReturnFocus
          : dialog.querySelector(`[data-camera-rename="${cameraId}"]`) ?? selectedTab();
        target?.focus?.({ preventScroll: true });
      }
      nameEditorReturnFocus = null;
    }

    function editCameraName({ cameraNameId, cameraName }, trigger) {
      if (nameEditor) return;
      const editor = documentRef.createElement('dialog');
      editor.className = 'camera-name-editor';
      editor.dataset.cameraNameEditor = '';
      editor.setAttribute('aria-labelledby', 'camera-name-editor-title');
      editor.innerHTML = `
        <form class="camera-name-editor__form" data-camera-name-form>
          <h2 id="camera-name-editor-title">Editar nome da câmera</h2>
          <label for="camera-name-editor-input">Nome da câmera</label>
          <input id="camera-name-editor-input" data-camera-name-input type="text" maxlength="120" autocomplete="off">
          <p class="camera-name-editor__error" role="alert" aria-live="polite"></p>
          <div class="camera-name-editor__actions">
            <button type="button" data-camera-name-cancel>Cancelar</button>
            <button type="submit">Salvar</button>
          </div>
        </form>`;
      const form = editor.querySelector('[data-camera-name-form]');
      const input = editor.querySelector('[data-camera-name-input]');
      const error = editor.querySelector('[role="alert"]');
      input.value = cameraName;
      nameEditor = editor;
      nameEditorReturnFocus = trigger;
      nameEditorCameraId = cameraNameId;
      editor.addEventListener('cancel', event => {
        event.preventDefault();
        closeNameEditor();
      });
      editor.querySelector('[data-camera-name-cancel]').addEventListener('click', () => closeNameEditor());
      form.addEventListener('submit', event => {
        event.preventDefault();
        error.textContent = '';
        const label = input.value.trim();
        if (!label || label.length > 120) {
          error.textContent = 'Digite um nome para a câmera com até 120 caracteres.';
          input.focus();
          return;
        }
        try {
          if (!nameStoragePrefix || !windowRef?.localStorage) throw new Error('Camera name storage is unavailable.');
          windowRef.localStorage.setItem(nameStoragePrefix + cameraNameId, label);
        } catch {
          error.textContent = 'Não foi possível salvar o nome da câmera neste dispositivo.';
          input.focus();
          return;
        }
        const current = cameraGroups.find(group => group[0].cameraNameId === cameraNameId);
        for (const channel of current ?? []) channel.cameraName = label;
        render();
        closeNameEditor();
      });
      documentRef.body.append(editor);
      editor.showModal();
      input.focus({ preventScroll: true });
      input.select();
    }

    function confirmCameraDeletion(group, trigger) {
      if (cameraDeletion) return;
      const { cameraName, cameraNameId } = group[0];
      const editor = make('dialog', 'camera-name-editor');
      editor.setAttribute('aria-labelledby', 'camera-delete-title');
      editor.innerHTML = `
        <form class="camera-name-editor__form" data-camera-delete-form>
          <h2 id="camera-delete-title"></h2>
          <p class="camera-name-editor__error" role="alert"></p>
          <div class="camera-name-editor__actions">
            <button type="button">Não</button>
            <button type="submit">Sim, deletar</button>
          </div>
        </form>`;
      const cancel = editor.querySelector('[type="button"]');
      const submit = editor.querySelector('[type="submit"]');
      const error = editor.querySelector('[role="alert"]');
      editor.querySelector('h2').textContent = `Tem certeza que deseja deletar a câmera ${cameraName} do sistema?`;
      cameraDeletion = (restoreFocus = true) => {
        cameraDeletion = null;
        editor.close?.();
        editor.remove();
        if (!restoreFocus) return;
        const target = trigger.isConnected ? trigger : dialog.querySelector(`[data-camera-delete="${cameraNameId}"]`);
        (target ?? selectedTab())?.focus({ preventScroll: true });
      };
      editor.addEventListener('cancel', event => {
        event.preventDefault();
        event.stopPropagation();
        if (!submit.disabled) cameraDeletion();
      });
      cancel.addEventListener('click', () => cameraDeletion());
      editor.querySelector('form').addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        cancel.disabled = submit.disabled = true;
        error.textContent = '';
        try {
          await deleteCamera(cameraNameId, { signal: page.signal });
        } catch {
          if (!page.signal.aborted) {
            error.textContent = 'Não foi possível deletar a câmera. Tente novamente.';
            cancel.disabled = submit.disabled = false;
            submit.focus({ preventScroll: true });
          }
          return;
        }
        if (page.signal.aborted) return;
        catalogRevision++;
        const deleted = cameraGroups.find(item => item[0].cameraNameId === cameraNameId) ?? group;
        for (const { id } of deleted) selected.delete(id);
        cameraGroups = cameraGroups.filter(item => item[0].cameraNameId !== cameraNameId);
        channels = cameraGroups.flat();
        cameraDeletion(false);
        render();
        status.textContent = 'Câmera deletada.';
        selectedTab()?.focus({ preventScroll: true });
        void refreshChannels({ afterEnrollment: true });
      });
      documentRef.body.append(editor);
      editor.showModal();
      cancel.focus({ preventScroll: true });
    }

    function closeVisualEditor({ restoreFocus = true } = {}) {
      if (!visualEditor) return;
      const editor = visualEditor;
      visualEditor = null;
      if (editor.open && typeof editor.close === 'function') editor.close();
      editor.remove();
      if (restoreFocus) {
        const trigger = visualEditorReturnFocus;
        const target = trigger?.isConnected ? trigger
          : trigger?.hasAttribute('data-camera-visual-delete')
            ? dialog.querySelector(`[data-camera-visual-delete="${trigger.dataset.cameraVisualDelete}"]`) ?? createVisualButton
            : dialog.querySelector(`[data-camera-visual-rename="${trigger?.dataset.cameraVisualRename}"]`);
        target?.focus({ preventScroll: true });
      }
      visualEditorReturnFocus = null;
      if (restoreFocus && activeTab === 'visuals') void refreshVisuals();
    }

    function showVisualEditor(editor, trigger) {
      visualEditor = editor;
      visualEditorReturnFocus = trigger;
      editor.addEventListener('cancel', event => {
        event.preventDefault();
        event.stopPropagation();
        if (!savingVisual) closeVisualEditor();
      });
      editor.querySelector('[data-camera-visual-cancel]').addEventListener('click', () => closeVisualEditor());
      documentRef.body.append(editor);
      editor.showModal();
    }

    function confirmVisualDeletion(visual, trigger) {
      if (visualEditor || savingVisual) return;
      const editor = documentRef.createElement('dialog');
      editor.className = 'camera-visual-editor';
      editor.setAttribute('aria-labelledby', 'camera-visual-delete-title');
      editor.innerHTML = `
        <form class="camera-name-editor__form" data-camera-visual-delete-form>
          <h2 id="camera-visual-delete-title"></h2>
          <p class="camera-name-editor__error" role="alert"></p>
          <div class="camera-name-editor__actions">
            <button type="button" data-camera-visual-cancel>Cancelar</button>
            <button type="submit">Excluir visual</button>
          </div>
        </form>`;
      editor.querySelector('h2').textContent = `Excluir o visual “${visual.name}”?`;
      const cancel = editor.querySelector('[data-camera-visual-cancel]');
      const submit = editor.querySelector('[type="submit"]');
      const error = editor.querySelector('[role="alert"]');
      editor.querySelector('form').addEventListener('submit', async event => {
        event.preventDefault();
        if (savingVisual) return;
        savingVisual = cancel.disabled = submit.disabled = true;
        error.textContent = '';
        try {
          if (visualRefresh) await visualRefresh;
          if (page.signal.aborted) return;
          await deleteVisual(visual.id, { signal: page.signal });
        } catch {
          if (!page.signal.aborted) error.textContent = 'Não foi possível excluir o visual. Tente novamente.';
          return;
        } finally {
          savingVisual = cancel.disabled = submit.disabled = false;
        }
        if (page.signal.aborted) return;
        const index = visuals.findIndex(item => item.id === visual.id);
        visuals = visuals.filter(item => item.id !== visual.id);
        closeVisualEditor({ restoreFocus: false });
        render();
        status.textContent = visuals.length ? 'Visual excluído.' : 'Nenhum visual salvo.';
        (dialog.querySelector(`[data-camera-visual-open="${Math.min(index, visuals.length - 1)}"]`) ?? createVisualButton)
          .focus({ preventScroll: true });
        void refreshVisuals();
      });
      showVisualEditor(editor, trigger);
      cancel.focus({ preventScroll: true });
    }

    function openVisualNameEditor(trigger, { cameraIds, visualIndex }) {
      const original = visuals[visualIndex];
      if (visualEditor || (!original && !cameraIds?.length)) return;
      const editor = documentRef.createElement('dialog');
      editor.className = 'camera-visual-editor';
      editor.dataset.cameraVisualEditor = '';
      editor.setAttribute('aria-labelledby', 'camera-visual-editor-title');
      editor.innerHTML = `
        <form class="camera-name-editor__form" data-camera-visual-form>
          <h2 id="camera-visual-editor-title">${original ? 'Editar nome do visual' : 'Nomeie seu visual'}</h2>
          <label for="camera-visual-editor-input">Nome do visual</label>
          <input id="camera-visual-editor-input" data-camera-visual-name type="text" maxlength="120" autocomplete="off">
          <p class="camera-name-editor__error" role="alert" aria-live="polite"></p>
          <div class="camera-name-editor__actions">
            <button type="button" data-camera-visual-cancel>Cancelar</button>
            <button type="submit">${original ? 'Salvar' : 'Salvar visual'}</button>
          </div>
        </form>`;
      const form = editor.querySelector('[data-camera-visual-form]');
      const input = editor.querySelector('[data-camera-visual-name]');
      const error = editor.querySelector('[role="alert"]');
      const cancel = editor.querySelector('[data-camera-visual-cancel]');
      const submit = form.querySelector('[type="submit"]');
      let newVisual;
      if (original) input.value = original.name;
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (savingVisual) return;
        error.textContent = '';
        const name = input.value.trim();
        if (!name || name.length > 120) {
          error.textContent = 'Digite um nome para o visual com até 120 caracteres.';
          input.focus();
          return;
        }
        savingVisual = input.disabled = cancel.disabled = submit.disabled = true;
        let saved;
        try {
          if (visualRefresh) await visualRefresh;
          if (page.signal.aborted) return;
          const options = { signal: page.signal };
          if (original) {
            saved = await renameVisual({ id: original.id, name, previousName: original.name }, options);
          } else {
            newVisual ??= {
              id: Array.from(windowRef.crypto.getRandomValues(new Uint8Array(16)),
                byte => byte.toString(16).padStart(2, '0')).join(''),
              name,
              cameraIds,
            };
            saved = await createVisual(newVisual, options);
            if (saved.name !== name) {
              saved = await renameVisual({ id: saved.id, name, previousName: newVisual.name }, options);
            }
          }
        } catch (failure) {
          if (page.signal.aborted) return;
          error.textContent = failure?.status === 409
            ? 'Este visual foi renomeado em outro aparelho. Feche e abra a edição novamente.'
            : 'Não foi possível salvar este visual na sua conta. Tente novamente.';
          return;
        } finally {
          savingVisual = input.disabled = cancel.disabled = submit.disabled = false;
          if (error.textContent && !page.signal.aborted) input.focus();
        }
        if (page.signal.aborted) return;
        let index = visuals.findIndex(visual => visual.id === saved.id);
        if (index < 0) index = visuals.length;
        visuals[index] = saved;
        closeVisualEditor({ restoreFocus: false });
        creatingVisual = false;
        choosing = false;
        activeTab = 'visuals';
        selected.clear();
        status.textContent = original ? 'Nome do visual atualizado.' : 'Visual salvo na sua conta.';
        render();
        const focusSelector = original ? `[data-camera-visual-rename="${index}"]`
          : `[data-camera-visual-open="${index}"]`;
        dialog.querySelector(focusSelector)?.focus({ preventScroll: true });
        void refreshVisuals();
      });
      showVisualEditor(editor, trigger);
      input.focus({ preventScroll: true });
      if (original) input.select();
    }

    function selectVisualCameras(visual = null) {
      activeTab = 'cameras';
      editingVisual = visual;
      creatingVisual = !visual;
      choosing = true;
      selected.clear();
      for (const id of visual?.cameraIds ?? []) selected.add(id);
      status.textContent = visual?.name ?? `Selecione até ${GRID_LIMIT} câmeras para este visual.`;
      render();
      (dialog.querySelector('[data-camera-select]:checked') ?? dialog.querySelector('[data-camera-select]'))
        ?.focus({ preventScroll: true });
    }

    function closeVisualCameraSelection(message) {
      if (savingVisual) return;
      const editIndex = editingVisual ? visuals.findIndex(visual => visual.id === editingVisual.id) : -1;
      editingVisual = null;
      creatingVisual = false;
      choosing = false;
      activeTab = 'visuals';
      selected.clear();
      status.textContent = message ?? savedVisualStatus();
      render();
      const target = dialog.querySelector(`[data-camera-visual-edit="${editIndex}"]`) ?? createVisualButton;
      target.focus({ preventScroll: true });
      void refreshVisuals();
    }

    async function saveVisualCameras() {
      if (!editingVisual || savingVisual || gridOpen.disabled) return;
      const { id, cameraRevision = 0, cameraIds: previousCameraIds } = editingVisual;
      const cameraIds = [
        ...previousCameraIds.filter(channelId => selected.has(channelId)),
        ...[...selected].filter(channelId => !previousCameraIds.includes(channelId)),
      ];
      savingVisual = true;
      status.textContent = editingVisual.name;
      render();
      let saved;
      try {
        if (visualRefresh) await visualRefresh;
        if (page.signal.aborted) return;
        saved = await writeVisualCameras({ id, cameraRevision, cameraIds, previousCameraIds });
      } catch (failure) {
        if (page.signal.aborted) return;
        status.textContent = failure?.status === 409
          ? 'Este visual foi alterado em outro aparelho. Volte e abra a edição novamente.'
          : 'Não foi possível salvar as câmeras do visual. Tente novamente.';
      } finally {
        savingVisual = false;
      }
      if (page.signal.aborted) return;
      if (!saved) {
        render();
        gridOpen.focus({ preventScroll: true });
        return;
      }
      const index = visuals.findIndex(visual => visual.id === id);
      if (index < 0) visuals.push(saved); else visuals[index] = saved;
      closeVisualCameraSelection('Câmeras do visual atualizadas.');
    }

    async function writeVisualCameras({ id, cameraRevision, cameraIds, previousCameraIds }) {
      const result = await editVisualCameras({ id, cameraRevision, cameraIds, previousCameraIds }, { signal: page.signal });
      if (result.id !== id || result.cameraIds.length !== cameraIds.length
          || result.cameraIds.some((channelId, index) => channelId !== cameraIds[index])) {
        throw new Error('O serviço retornou uma seleção diferente.');
      }
      return result;
    }

    function visualCameraOrder(visual, available) {
      // The account already stores an authoritative order; group only legacy device records.
      if (visual.id || visual.manualOrder) return visual.cameraIds;
      const grouped = groupCameraChannels(visual.cameraIds.map(id => available.get(id)).filter(Boolean)).flat();
      let index = 0;
      return visual.cameraIds.map(id => available.has(id) ? String(grouped[index++].id) : id);
    }

    function visualChannels(visual, { requireOnline = false } = {}) {
      const available = new Map(channels.map(channel => [String(channel.id), channel]));
      const unavailable = new Set();
      for (const group of cameraGroups) {
        const canOpen = requireOnline
          ? group.some(channel => channel.status === 'online' || hasRecentLiveVideo(channel.id))
          : !isInactiveCamera(group);
        if (!canOpen) for (const channel of group) unavailable.add(channel.id);
      }
      const ordered = visualCameraOrder(visual, available).map(id => available.get(id)).filter(Boolean);
      return { ordered, active: ordered.filter(channel => !unavailable.has(channel.id)) };
    }

    async function openVisual(visual, trigger) {
      if (savingVisual || player) return;
      if (staleVisualOrders.has(visual.id)) {
        await refreshVisuals();
        if (visualSyncError || page.signal.aborted || activeTab !== 'visuals' || player) return;
        staleVisualOrders.delete(visual.id);
      }
      visual = visuals.find(entry => visual.id ? entry.id === visual.id : entry === visual);
      if (!visual) return;
      trigger = trigger.isConnected ? trigger : dialog.querySelector(`[data-camera-visual-open="${visuals.indexOf(visual)}"]`);
      const { ordered, active } = visualChannels(visual);
      if (!ordered.length) {
        status.textContent = 'Nenhuma câmera deste visual está disponível agora.';
        return;
      }
      openPlayer(active, trigger, { visual });
    }

    function isInactiveCamera(group) {
      return group.every(channel => channel.status === 'offline' && !hasRecentLiveVideo(channel.id));
    }

    function renderCameraSummary(groups, inactiveGroups) {
      let channels = 0, offline = 0;
      for (const group of groups) {
        channels += group.length;
        if (inactiveGroups.has(group)) offline++;
      }
      const total = groups.length;
      const counts = { cameras: total, channels, online: total - offline, offline, total };
      for (const node of summaryCounts) {
        const count = String(counts[node.dataset.cameraSummaryCount]);
        if (node.textContent !== count) node.textContent = count;
      }
    }

    function updateInactiveTab(count = cameraGroups.filter(isInactiveCamera).length) {
      const label = count ? `INATIVAS (${count})` : '';
      if (inactiveTab.textContent !== label) inactiveTab.textContent = label;
      const moveFocus = !count && documentRef.activeElement === inactiveTab;
      inactiveTab.hidden = !count;
      if (moveFocus) (activeTab === 'visuals' ? visualsTab : cameraTab).focus({ preventScroll: true });
    }

    function selectedTab() {
      return tabs.querySelector('[aria-selected="true"]');
    }

    function render() {
      cards.replaceChildren();
      const inactiveGroups = new Set(cameraGroups.filter(isInactiveCamera));
      if (activeTab === 'inactive' && !inactiveGroups.size) activeTab = 'cameras';
      updateInactiveTab(inactiveGroups.size);
      const selectingVisual = creatingVisual || Boolean(editingVisual);
      const showFilters = activeTab !== 'visuals' && !selectingVisual;
      const tagFilter = showFilters && cameraTags?.filtering;
      const selectedApp = showFilters ? appFilter.value : '';
      const isOnTab = group => activeTab !== 'inactive' || inactiveGroups.has(group);
      const taggedGroups = tagFilter ? cameraGroups.filter(group => cameraTags.matches(group[0])) : cameraGroups;
      const filteredGroups = selectedApp ? taggedGroups.filter(group => group[0].cameraApp === selectedApp) : taggedGroups;
      const visibleGroups = filteredGroups.filter(isOnTab);
      if (!selectingVisual) {
        visibleGroups.sort((first, second) => Number(inactiveGroups.has(first)) - Number(inactiveGroups.has(second))
          || (choosing ? 0 : compareCameraAddedAt(first[0], second[0])));
      }
      if (tagFilter && choosing) {
        const taggedIds = new Set(taggedGroups.flatMap(group => group.map(channel => channel.id)));
        for (const id of selected) if (!taggedIds.has(id)) selected.delete(id);
      }
      const savedCameraIds = editingVisual?.cameraIds ?? [];
      const unavailable = editingVisual
        ? [...new Set([...savedCameraIds, ...selected])].map((id, index) => ({ id, position: index + 1 }))
          .filter(({ id }) => !channels.some(channel => channel.id === id))
        : [];
      const unavailableAddition = unavailable.some(({ id }) => !savedCameraIds.includes(id));
      tabs.hidden = selectingVisual;
      heading.textContent = editingVisual ? 'Editar câmeras' : creatingVisual ? 'Selecione câmeras' : 'Câmeras';
      cameraTab.setAttribute('aria-selected', String(activeTab === 'cameras'));
      visualsTab.setAttribute('aria-selected', String(activeTab === 'visuals'));
      inactiveTab.setAttribute('aria-selected', String(activeTab === 'inactive'));
      cameraPanel.setAttribute('aria-labelledby', selectingVisual ? heading.id : `camera-tab-${activeTab}`);
      createVisualButton.hidden = activeTab !== 'visuals' || selectingVisual;
      createVisualButton.disabled = channels.length === 0;
      gridButton.hidden = selectingVisual || activeTab !== 'cameras';
      addButton.hidden = gridButton.hidden || choosing || !addCamera || !enrollmentApps.length;
      enrollmentNotice.hidden = activeTab !== 'cameras' || selectingVisual;
      filters.hidden = !showFilters;
      summary.hidden = !showFilters || !camerasLoaded;
      if (!summary.hidden) renderCameraSummary(filteredGroups, inactiveGroups);
      appFilter.toggleAttribute('data-filtered', Boolean(selectedApp));
      cameraTags?.render(showFilters);
      selection.hidden = !choosing;
      gridCancel.hidden = !selectingVisual;
      gridCancel.disabled = Boolean(editingVisual && savingVisual);
      cameraBack.disabled = gridCancel.disabled;
      gridButton.setAttribute('aria-pressed', String(choosing));
      count.textContent = `${selected.size} de ${GRID_LIMIT} selecionadas`;
      gridOpen.textContent = editingVisual ? 'Salvar alterações' : creatingVisual ? 'Criar visual' : 'Abrir câmeras';
      gridOpen.disabled = selected.size === 0 || gridCancel.disabled || unavailableAddition;

      if (activeTab === 'visuals' && !selectingVisual) {
        visuals.forEach((visual, index) => {
          const card = make('article', 'camera-visual-card');
          card.dataset.cameraVisualCard = String(index);
          const details = make('div', 'camera-visual-card__details');
          const heading = make('div', 'camera-visual-card__heading');
          const rename = make('button', 'camera-visual-card__rename');
          rename.type = 'button';
          rename.dataset.cameraVisualRename = String(index);
          rename.setAttribute('aria-label', `Editar nome do visual ${visual.name}`);
          rename.title = 'Editar nome do visual';
          rename.innerHTML = PENCIL_ICON;
          rename.disabled = Boolean(listVisuals && !visual.id);
          rename.addEventListener('click', () => openVisualNameEditor(rename, { visualIndex: index }));
          heading.append(make('strong', 'camera-visual-card__name', visual.name), rename);
          details.append(heading);
          details.append(make('span', 'camera-visual-card__count', `${visual.cameraIds.length} ${visual.cameraIds.length === 1 ? 'câmera' : 'câmeras'}`));
          const openButton = make('button', 'camera-visual-card__open', 'Abrir visual');
          openButton.type = 'button'; openButton.dataset.cameraVisualOpen = String(index);
          openButton.disabled = !camerasLoaded;
          openButton.setAttribute('aria-label', `Abrir visual ${visual.name}`);
          openButton.addEventListener('click', () => openVisual(visuals[index], openButton));
          const actions = make('div', 'camera-visual-card__actions');
          actions.append(openButton);
          if (editVisualCameras) {
            const edit = make('button', 'camera-visual-card__edit', 'Editar câmeras');
            edit.type = 'button'; edit.dataset.cameraVisualEdit = String(index);
            edit.disabled = !camerasLoaded || !visual.id;
            edit.setAttribute('aria-label', `Editar câmeras do visual ${visual.name}`);
            edit.addEventListener('click', () => selectVisualCameras(visuals[index]));
            actions.append(edit);
          }
          if (deleteVisual) {
            const remove = make('button', 'camera-visual-card__delete', 'Excluir visual');
            remove.type = 'button'; remove.dataset.cameraVisualDelete = String(index);
            remove.disabled = !visual.id;
            remove.setAttribute('aria-label', `Excluir visual ${visual.name}`);
            remove.addEventListener('click', () => confirmVisualDeletion(visuals[index], remove));
            actions.append(remove);
          }
          card.append(details, actions);
          cards.append(card);
        });
        return;
      }

      if (!selectingVisual) {
        const message = !camerasLoaded ? cameraLoadError || 'Carregando câmeras…'
          : !channels.length ? 'Nenhuma câmera está disponível para sua conta.' : '';
        if (status.textContent !== message) status.textContent = message;
      }
      if ((tagFilter || selectedApp) && !visibleGroups.length && cameraGroups.some(isOnTab)) {
        const empty = make('p', 'camera-filter-empty', selectedApp
          ? 'Nenhuma câmera corresponde aos filtros selecionados.' : 'Nenhuma câmera tem esta tarja.');
        if (tagFilter) empty.dataset.cameraTagEmpty = '';
        empty.setAttribute('role', 'status');
        cards.append(empty);
      }
      for (const group of visibleGroups) {
        const camera = group[0];
        const cluster = make('section', group.length === 1 ? 'camera-group camera-group--single' : 'camera-group');
        cluster.style.setProperty('--camera-group-hue', String(cameraHues.get(camera.cameraNameId)));
        const heading = make('div', 'camera-group__heading');
        const identity = make('div', 'camera-group__identity');
        const actions = make('div', 'camera-group__actions');
        const title = make('h2', 'camera-group__title', camera.cameraName);
        title.id = `camera-group-${camera.cameraNameId}`;
        const rename = make('button', 'camera-group__rename');
        rename.type = 'button'; rename.dataset.cameraRename = camera.cameraNameId;
        rename.disabled = Boolean(editingVisual && savingVisual);
        rename.setAttribute('aria-label', `Editar nome da câmera ${camera.cameraName}`);
        rename.title = 'Editar nome da câmera';
        rename.innerHTML = PENCIL_ICON;
        rename.addEventListener('click', () => editCameraName(camera, rename));
        identity.append(title);
        if (camera.cameraApp) {
          const badge = make('span', 'camera-group__app', CAMERA_APPS[camera.cameraApp]);
          badge.dataset.cameraApp = camera.cameraApp;
          identity.append(badge);
        }
        actions.append(rename);
        heading.append(identity, actions, make('small', 'camera-group__added', formatCameraAddedAt(camera.addedAt)));
        cluster.setAttribute('aria-labelledby', title.id);
        cluster.append(heading);
        if (showFilters) cameraTags?.appendControls(actions, cluster, camera);
        const select = cameraGroupCheckbox(group);
        if (canDeleteCamera && deleteCamera && !creatingVisual && !editingVisual) {
          const remove = make('button', 'camera-group__delete', '×');
          remove.type = 'button';
          remove.dataset.cameraDelete = camera.cameraNameId;
          remove.setAttribute('aria-label', `Deletar câmera ${camera.cameraName}`);
          remove.title = 'Deletar câmera';
          remove.addEventListener('click', () => confirmCameraDeletion(group, remove));
          const controls = make('div', 'camera-group__selection-actions');
          controls.append(select, remove);
          actions.append(controls);
        } else actions.append(select);
        const groupCards = make('div', 'camera-group__cards');
        groupCards.append(...group.map(channel => createCameraCard(channel, inactiveGroups.has(group))));
        cluster.append(groupCards);
        cards.append(cluster);
      }
      unavailable.forEach(({ id, position }) => {
        const label = `Câmera indisponível ${position}`;
        const text = savedCameraIds.includes(id) ? label : `${label} · Desmarque para salvar`;
        const card = make('article', 'camera-card');
        const row = make('label', 'camera-card__heading');
        row.append(make('strong', '', text), cameraCheckbox(id, text));
        card.append(row);
        cards.append(card);
      });
    }

    function cameraGroupCheckbox(group) {
      const { cameraName, cameraNameId } = group[0];
      const unselected = group.filter(channel => !selected.has(channel.id));
      const exceedsLimit = selected.size + unselected.length > GRID_LIMIT;
      const control = make('label', 'camera-group__select');
      const checkbox = documentRef.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.cameraSelectGroup = cameraNameId;
      checkbox.setAttribute('aria-label', `Selecionar todos os canais de ${cameraName}`);
      checkbox.checked = unselected.length === 0;
      checkbox.indeterminate = unselected.length > 0 && unselected.length < group.length;
      checkbox.disabled = savingVisual || (!checkbox.checked && exceedsLimit);
      if (exceedsLimit) control.title = `Limite de ${GRID_LIMIT} canais. Desmarque canais para selecionar a câmera inteira.`;
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          if (!choosing) {
            activeTab = 'cameras';
            choosing = true;
          }
          for (const channel of unselected) selected.add(channel.id);
        } else {
          for (const channel of group) selected.delete(channel.id);
        }
        renderUpdatedChannels();
      });
      control.append(checkbox);
      return control;
    }

    function cameraCheckbox(id, label) {
      const checkbox = documentRef.createElement('input');
      checkbox.type = 'checkbox'; checkbox.dataset.cameraSelect = id;
      checkbox.setAttribute('aria-label', `Selecionar ${label}`);
      checkbox.checked = selected.has(id);
      checkbox.disabled = savingVisual || (!checkbox.checked && selected.size >= GRID_LIMIT);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selected.add(id); else selected.delete(id);
        renderUpdatedChannels();
      });
      return checkbox;
    }

    function createCameraCard(channel, cameraOffline) {
      const card = make('article', 'camera-card');
      const heading = make('div', 'camera-card__heading');
      const channelStatus = hasRecentLiveVideo(channel.id) ? 'online' : channel.status;
      const noSignal = channelStatus === 'offline' && !cameraOffline;
      const cameraStatus = channelStatus === 'online' ? 'online'
        : channelStatus === 'offline' && cameraOffline ? 'offline' : 'unknown';
      const symbol = make('span', `camera-card__wifi camera-card__wifi--${cameraStatus}`, '◉');
      symbol.setAttribute('aria-label', cameraStatus === 'online' ? 'On-line'
        : noSignal ? CHANNEL_NO_SIGNAL : cameraStatus === 'offline' ? 'Off-line' : 'Status desconhecido');
      const title = make('strong', '', channel.channelLabel);
      const displayName = channelDisplayName(channel);
      heading.append(symbol, title);
      if (choosing) heading.append(cameraCheckbox(channel.id, displayName));
      const openButton = make('button', 'camera-card__preview');
      openButton.type = 'button'; openButton.dataset.cameraOpen = channel.id;
      openButton.disabled = Boolean(editingVisual && savingVisual);
      const checked = selected.has(channel.id);
      const previewAction = choosing ? (checked ? 'Desmarcar' : 'Selecionar') : 'Abrir';
      if (choosing) openButton.setAttribute('aria-pressed', String(checked));
      const unavailable = channelStatus === 'offline';
      const lastOnline = unavailable ? formatCameraLastOnline(channel.lastOnlineAt) : null;
      const lastOnlineLabel = lastOnline ? `Última vez on-line: ${lastOnline}` : 'Sem registro de conexão';
      openButton.setAttribute('aria-label', `${previewAction} ${displayName}${unavailable
        ? `, ${noSignal ? 'canal sem sinal' : 'câmera off-line'}. ${lastOnlineLabel}` : ''}`);
      if (thumbnails.has(channel.id)) {
        const image = documentRef.createElement('img');
        image.className = 'camera-card__image'; image.src = thumbnails.get(channel.id); image.alt = '';
        openButton.append(image);
      }
      if (unavailable) {
        const ribbon = make('span', 'camera-card__status-ribbon', noSignal ? CHANNEL_NO_SIGNAL : 'OFF-LINE');
        ribbon.classList.toggle('camera-card__status-ribbon--no-signal', noSignal);
        ribbon.dataset.cameraStatus = '';
        ribbon.setAttribute('role', 'status');
        openButton.append(ribbon, make('span', 'camera-card__last-online', lastOnlineLabel));
      }
      const play = make('span', 'camera-card__play', '▶'); play.setAttribute('aria-hidden', 'true');
      const caption = make('span', 'camera-card__caption', choosing ? `Toque para ${previewAction.toLowerCase()}` : 'Toque para ver ao vivo');
      openButton.append(play, caption);
      openButton.addEventListener('click', () => {
        if (choosing) {
          if (selected.has(channel.id)) selected.delete(channel.id);
          else if (selected.size < GRID_LIMIT) selected.add(channel.id);
          renderUpdatedChannels();
        } else openPlayer([channel], openButton);
      });
      card.append(heading, openButton);
      return card;
    }

    function sameChannels(next) {
      return channels.length === next.length && channels.every((channel, index) => {
        const current = next[index];
        return channel.id === current.id && channel.label === current.label
          && channel.status === current.status && channel.lastOnlineAt === current.lastOnlineAt
          && channel.addedAt === current.addedAt
          && channel.supportsPtz === current.supportsPtz && channel.supportsQuality === current.supportsQuality
          && channel.cameraGroup === current.cameraGroup
          && channel.cameraApp === current.cameraApp
          && channel.cameraName === current.cameraName && channel.channelLabel === current.channelLabel
          && channel.cameraNameId === current.cameraNameId;
      });
    }

    function renderUpdatedChannels() {
      const focused = documentRef.activeElement;
      const focusedOpenId = focused?.dataset?.cameraOpen;
      const focusedSelectId = focused?.dataset?.cameraSelect;
      const focusedSelectGroupId = focused?.dataset?.cameraSelectGroup;
      const focusedCameraId = focused?.dataset?.cameraRename;
      const focusedDeleteId = focused?.dataset?.cameraDelete;
      const focusedTagCameraId = focused?.dataset?.cameraTags;
      render();
      if (focused === gridButton && !gridButton.hidden) gridButton.focus({ preventScroll: true });
      else if (focusedOpenId && activeTab !== 'visuals') {
        const target = Array.from(dialog.querySelectorAll('[data-camera-open]'))
          .find(button => button.dataset.cameraOpen === focusedOpenId) ?? selectedTab();
        target?.focus({ preventScroll: true });
      } else if (focusedSelectId && activeTab === 'cameras' && choosing) Array.from(dialog.querySelectorAll('[data-camera-select]'))
        .find(input => input.dataset.cameraSelect === focusedSelectId)?.focus({ preventScroll: true });
      else if (focusedSelectGroupId) {
        const checkbox = Array.from(dialog.querySelectorAll('[data-camera-select-group]'))
          .find(input => input.dataset.cameraSelectGroup === focusedSelectGroupId);
        const target = checkbox && !checkbox.disabled ? checkbox
          : checkbox?.closest('.camera-group__heading')?.querySelector('[data-camera-rename]:enabled')
            ?? [gridCancel, gridButton, selectedTab()].find(control => control && !control.hidden && !control.disabled);
        target?.focus({ preventScroll: true });
      } else if (focusedCameraId || focusedTagCameraId || focusedDeleteId) {
        const selector = focusedCameraId ? `[data-camera-rename="${focusedCameraId}"]`
          : focusedTagCameraId ? `[data-camera-tags="${focusedTagCameraId}"]` : `[data-camera-delete="${focusedDeleteId}"]`;
        (dialog.querySelector(selector) ?? selectedTab())?.focus({ preventScroll: true });
      }
    }

    async function refreshChannels({ initial = false, afterEnrollment = false } = {}) {
      if (page.signal.aborted || (!initial && !afterEnrollment && documentRef.hidden)) return;
      if (refreshing) {
        refreshAfterEnrollment ||= afterEnrollment;
        return;
      }
      refreshing = true;
      const requestedRevision = catalogRevision;
      try {
        let advertisedApps = [];
        let advertisedDeletion = false;
        const result = await list({ signal: page.signal, onEnrollmentApps: (apps, shareAccount = '') => {
          advertisedApps = apps;
          yooseeShareAccount = shareAccount;
        }, onCanDeleteCamera: allowed => { advertisedDeletion = allowed; } });
        if (page.signal.aborted || requestedRevision !== catalogRevision) return;
        const nextGroups = loadCameraGroups(result);
        const flatNextChannels = nextGroups.flat();
        const initial = !camerasLoaded;
        const changed = initial || !sameChannels(flatNextChannels) || enrollmentApps.join() !== advertisedApps.join()
          || canDeleteCamera !== advertisedDeletion;
        enrollmentApps = advertisedApps;
        canDeleteCamera = advertisedDeletion;
        cameraLoadError = '';
        camerasLoaded = true;
        if (changed) {
          cameraGroups = nextGroups;
          channels = flatNextChannels;
        }
        if (!playerSuspended && !documentRef.hidden) refreshOpenVisual?.();
        if (changed) {
          playback[0]?.updatePtz?.();
          playback[0]?.updateHeader?.();
          loadThumbnails();
          if (editingVisual) {
            renderUpdatedChannels();
            return;
          }
          for (const id of selected) if (!channels.some(channel => channel.id === id)) selected.delete(id);
          if (!initial && activeTab === 'visuals' && !creatingVisual) {
            createVisualButton.disabled = channels.length === 0;
            updateInactiveTab();
            return;
          }
          if (creatingVisual) status.textContent = `Selecione até ${GRID_LIMIT} câmeras para este visual.`;
          else if (activeTab === 'visuals') status.textContent = savedVisualStatus();
          renderUpdatedChannels();
        }
      } catch (error) {
        if (!camerasLoaded && !page.signal.aborted) {
          cameraLoadError = error.message || 'Não foi possível carregar as câmeras.';
          status.textContent = cameraLoadError;
        }
      } finally {
        refreshing = false;
        if (refreshAfterEnrollment) {
          refreshAfterEnrollment = false;
          void refreshChannels({ afterEnrollment: true });
        }
      }
    }

    function detachVideo(item) {
      item.hls?.destroy();
      item.hls = null;
      item.video.pause();
      item.video.removeAttribute('src');
      item.video.load();
    }

    async function renewPlayingCameras() {
      if (!renewLive || !player || playerSuspended || documentRef.hidden || leaseRenewal) return;
      const now = windowRef.Date.now();
      if (now < nextLeaseRenewal) return;
      const urls = playback.filter(item => item.connected && item.liveUrl).map(item => item.liveUrl);
      if (!urls.length) return;
      const attempt = new AbortController();
      leaseRenewal = attempt;
      try {
        await renewLive(urls, { signal: attempt.signal });
        if (!attempt.signal.aborted) nextLeaseRenewal = now + LIVE_RENEWAL_INTERVAL_MS;
      } catch {
        // Retry on the next status tick while the current video remains attached.
      } finally {
        if (leaseRenewal === attempt) leaseRenewal = null;
      }
    }
    function stopLeaseRenewal() {
      leaseRenewal?.abort();
      leaseRenewal = null;
      nextLeaseRenewal = 0;
    }
    function stopPlayer({ restoreFocus = true, preserveReturnFocus = false } = {}) {
      const hadPlayer = Boolean(player);
      const refreshCatalog = hadPlayer && !preserveReturnFocus
        && (activeTab === 'inactive' || liveChannelSeenAt.size > 0 || playback.some(item => item.cameraGroup));
      clearBackgroundTimer();
      stopLeaseRenewal();
      saveCurrentThumbnails();
      gridRequest?.abort(); gridRequest = null;
      for (const item of playback) {
        rememberLiveVideo(item);
        clearUnavailableDeadline(item);
        item.controller.abort();
        item.searchController?.abort();
        item.stackedPreview?.destroy();
        detachVideo(item);
      }
      playback = [];
      playerChannels = [];
      refreshOpenVisual = null;
      requestPlayerExit = null;
      playerSuspended = false;
      player?.remove(); player = null;
      for (const node of background) node.inert = false;
      if (thumbnailsChanged || refreshCatalog) {
        thumbnailsChanged = false;
        if (activeTab === 'visuals') updateInactiveTab();
        else render();
      }
      if (hadPlayer && restoreFocus) {
        const target = playerReturnFocus?.isConnected ? playerReturnFocus
          : playerReturnChannelId
            ? Array.from(dialog.querySelectorAll('[data-camera-open]'))
              .find(button => button.dataset.cameraOpen === playerReturnChannelId)
              ?? selectedTab()
            : dialog.querySelector('[data-camera-back]');
        target?.focus?.({ preventScroll: true });
      }
      if (hadPlayer && !preserveReturnFocus) { playerReturnFocus = null; playerReturnChannelId = null; }
    }
    function suspendPlayer() {
      clearBackgroundTimer();
      if (!player || playerSuspended) return;
      saveCurrentThumbnails();
      playerSuspended = true;
      stopLeaseRenewal();
      gridRequest?.abort(); gridRequest = null;
      for (const item of playback) {
        rememberLiveVideo(item);
        clearUnavailableDeadline(item);
        item.controller.abort();
        if (item.searchController) {
          item.searchController.abort(); item.searchController = null;
          if (item.searchButton) item.searchButton.disabled = false;
          if (item.searchResults?.textContent === 'Consultando gravações…') {
            item.searchResults.textContent = 'Busca interrompida. Toque em Buscar para tentar novamente.';
          }
        }
        item.connected = false;
        item.networkRetries = 0;
        item.playlistFailures = 0;
        item.connectionState = 'connecting'; item.failureLabel = '';
        item.liveBadge.hidden = true;
        if (!item.streamUnavailable) {
          item.status.dataset.loading = 'true';
          item.status.textContent = 'Retomando transmissão…';
        }
        item.updateControls?.(); item.updateHeader?.();
        detachVideo(item);
        updateSavedFrame(item);
      }
    }
    function connectPlayer({ chosen = playerChannels, preserveViewState = false } = {}) {
      const itemsToConnect = chosen.map(channel => playback[playerChannels.indexOf(channel)]);
      const starters = new Map();
      if (playerChannels.length > 1 && prepareGrid) {
        gridRequest ??= new AbortController();
        const batches = new Map();
        for (const item of itemsToConnect) {
          const profile = [item.quality, ...item.codecs].join(',');
          if (!batches.has(profile)) batches.set(profile, []);
          batches.get(profile).push(item);
        }
        for (const items of batches.values()) {
          const startBatch = prepareGrid(items.map(item => item.channelId), {
            signal: gridRequest.signal, codecs: items[0].codecs, quality: items[0].quality,
          });
          for (const item of items) starters.set(item.channelId, startBatch);
        }
      }
      itemsToConnect.forEach((item, index) => {
        void connect(item, chosen[index], item.recordingId ?? null,
          starters.get(item.channelId) ?? start, { preserveViewState });
      });
    }
    function clearBackgroundTimer() {
      if (backgroundTimer !== null) windowRef.clearTimeout(backgroundTimer);
      backgroundTimer = null;
      const since = backgroundSince;
      backgroundSince = null;
      return since;
    }
    function scheduleSuspension() {
      if (!player || playerSuspended || backgroundTimer !== null) return;
      if (!playback.some(item => item.mode === 'live' && item.connected)) {
        suspendPlayer();
        return;
      }
      backgroundSince = windowRef.Date.now();
      backgroundTimer = windowRef.setTimeout(suspendPlayer, LIVE_BACKGROUND_GRACE_MS);
    }
    function resumePlayer() {
      if (!player || documentRef.hidden) return;
      const since = clearBackgroundTimer();
      if (!playerSuspended) {
        if (since === null) return;
        if (windowRef.Date.now() - since < LIVE_BACKGROUND_GRACE_MS) {
          for (const item of playback) {
            if (item.played && item.connectionState !== 'error' && !item.cancelRecovery && item.video.paused) {
              void item.video.play().catch(() => {});
            }
          }
          return;
        }
        suspendPlayer();
      }
      playerSuspended = false;
      connectPlayer({ preserveViewState: true });
    }
    function close() {
      page.abort();
      if (refreshTimer !== null) windowRef?.clearInterval(refreshTimer);
      refreshTimer = null;
      closeNameEditor({ restoreFocus: false });
      cameraDeletion?.(false);
      closeVisualEditor({ restoreFocus: false });
      cameraTags?.close();
      stopPlayer({ restoreFocus: false });
      cameraOrientationBinding?.destroy(); cameraOrientationBinding = null;
      documentRef.removeEventListener('visibilitychange', visibilityChanged);
      windowRef?.removeEventListener('pagehide', pageHidden);
      windowRef?.removeEventListener('pageshow', resumeCameraView);
      if (isIPhone) windowRef.removeEventListener('orientationchange', updateCameraCutoutSide);
      dialog.remove(); dialog = null; closeCurrent = null;
      suspendCurrent = null; resumeCurrent = null;
      previousFocus?.focus?.();
    }
    function visibilityChanged() {
      if (documentRef.hidden) scheduleSuspension();
      else resumeCameraView();
    }
    function pageHidden() { saveCurrentThumbnails(); suspendPlayer(); }
    function resumeCameraView() {
      expireLiveVideoEvidence();
      resumePlayer();
      if (refreshOpenVisual) void refreshChannels();
      if ((activeTab === 'visuals' || pendingLegacyVisuals) && !documentRef.hidden) void refreshVisuals();
      if (activeTab !== 'visuals' && !player && !documentRef.hidden) void cameraTags?.refresh();
    }
    function clearWaiting(item) {
      if (item.waitingFrame !== null) {
        item.video.cancelVideoFrameCallback(item.waitingFrame);
        item.waitingFrame = null;
      }
      if (item.waitingTimer === null) return;
      windowRef.clearTimeout(item.waitingTimer);
      item.waitingTimer = null;
    }
    function markPlaying(item) {
      if (item.controller.signal.aborted || item.connectionState === 'error') return;
      clearWaiting(item);
      item.cancelRecovery?.();
      if (item.playingSince === null || item.connectionState === 'waiting') item.playingSince = windowRef.Date.now();
      item.waitStartedAt = null;
      item.played = true; item.connected = true; item.connectionState = 'playing'; item.failureLabel = '';
      rememberLiveVideo(item);
      setStreamUnavailable(item, false);
      item.status.textContent = ''; item.status.dataset.loading = 'false'; item.retry.hidden = true;
      item.savedFrame.hidden = true;
      item.liveBadge.hidden = item.mode !== 'live';
      if (item.thumbnailTime === null) saveThumbnail(item);
      item.updateControls?.(); item.updateHeader?.();
    }
    function watchLiveFrame(item, previousMediaTime = null) {
      const { video, controller: { signal } } = item;
      if (!android || item.mode !== 'live' || item.waitingFrame !== null || signal.aborted
        || !video.requestVideoFrameCallback || !video.cancelVideoFrameCallback) return;
      // Require advancing video so a single buffered frame cannot cancel stall recovery.
      const frame = video.requestVideoFrameCallback((_, { mediaTime }) => {
        if (signal.aborted || item.waitingFrame !== frame) return;
        item.waitingFrame = null;
        if (video.paused || video.seeking) watchLiveFrame(item);
        else if (previousMediaTime !== null && mediaTime > previousMediaTime) markPlaying(item);
        else watchLiveFrame(item, mediaTime);
      });
      item.waitingFrame = frame;
    }
    function scheduleStallRecovery(item, delay) {
      watchLiveFrame(item);
      item.waitingTimer = windowRef.setTimeout(() => {
        item.waitingTimer = null;
        item.onPlaybackError?.(true, { stalled: true });
      }, delay);
    }
    function clearUnavailableDeadline(item) {
      if (item.unavailableTimer === null) return;
      windowRef.clearTimeout(item.unavailableTimer);
      item.unavailableTimer = null;
    }
    function setStreamUnavailable(item, unavailable) {
      clearUnavailableDeadline(item);
      item.streamUnavailable = unavailable;
      if (unavailable) item.status.dataset.loading = 'false';
    }
    function showWaiting(item, reconnecting, { warning = '', watchVideo = true } = {}) {
      if (item.played) rememberLiveVideo(item);
      item.connected = false;
      item.connectionState = reconnecting ? 'waiting' : 'connecting';
      item.failureLabel = '';
      item.liveBadge.hidden = true;
      if (!item.streamUnavailable) {
        item.status.textContent = warning || (reconnecting ? 'Reconectando…'
          : item.mode === 'playback' ? 'Abrindo gravação…' : 'Conectando…');
        item.status.dataset.loading = String(!warning);
        if (watchVideo && item.mode === 'live' && item.liveUrl && item.unavailableTimer === null) {
          // A grid channel can still be queued for its first media segment.
          item.unavailableTimer = windowRef.setTimeout(() => {
            item.unavailableTimer = null;
            if (windowRef.navigator.onLine === false) return;
            setStreamUnavailable(item, true);
            item.updateHeader?.();
          }, LIVE_VIDEO_UNAVAILABLE_MS);
        }
      }
      item.updateControls?.(); item.updateHeader?.();
    }
    function restartLive(item, channel, previousUrl, { keepUnavailableState = false, fallback } = {}) {
      const open = (id, options) => (item.preview || options.quality) && prepareGrid
        ? prepareGrid([id], { ...options, previousUrl: previousUrl ?? options.previousUrl })(id, options)
        : start(id, { ...options, previousUrl: previousUrl ?? options.previousUrl });
      return connect(item, channel, null, open, { preserveViewState: true, keepUnavailableState, fallback });
    }

    async function connect(item, channel, recordingId = null, startPlayback = start,
      { preserveViewState = false, keepUnavailableState = false, fallback } = {}) {
      const previousUrl = item.quality ? item.playbackUrl : undefined;
      item.playbackUrl = null;
      saveThumbnail(item);
      if (!keepUnavailableState) setStreamUnavailable(item, false);
      item.controller.abort();
      item.onPlaybackError = null;
      detachVideo(item);
      item.controller = new AbortController();
      if (Boolean(item.recordingId) !== Boolean(recordingId)) item.networkRetries = 0;
      item.recordingId = recordingId;
      item.mode = recordingId ? 'playback' : 'live';
      item.updateQuality?.();
      item.liveUrl = null;
      updateSavedFrame(item);
      item.thumbnailTime = null;
      item.played = false;
      item.playingSince = null;
      item.waitStartedAt = null;
      const reconnecting = !recordingId && item.networkRetries > 0;
      const watchFirstFrame = !recordingId && (android || reconnecting || Boolean(fallback));
      item.playAttempted = false; item.retry.hidden = true;
      item.retry.textContent = 'Tentar reproduzir';
      item.reconnect = null;
      if (!preserveViewState) {
        item.video.muted = true; item.video.defaultMuted = true;
        item.collapseDrawer?.();
      }
      if (item.audioButton && !preserveViewState) {
        item.audioButton.setAttribute('aria-pressed', 'false');
        item.audioButton.querySelector('.cameras-player__action-label').textContent = 'Áudio';
      }
      const { signal } = item.controller;
      signal.addEventListener('abort', () => {
        clearWaiting(item);
        item.cancelRecovery?.();
      }, { once: true });
      function restoreQuality() {
        if (!fallback || signal.aborted || item.played) return false;
        item.quality = fallback.quality;
        item.networkRetries = 0;
        void restartLive(item, channel, item.playbackUrl);
        return true;
      }
      showWaiting(item, reconnecting);
      function tryAutoplay() {
        if (signal.aborted || item.cancelRecovery || item.playAttempted
          || item.connectionState === 'error' || item.connectionState === 'playing') return;
        if (watchFirstFrame && item.onPlaybackError && item.waitingTimer === null) {
          scheduleStallRecovery(item, LIVE_STALL_MS);
        }
        item.playAttempted = true;
        item.retry.hidden = true;
        showWaiting(item, reconnecting);
        let attempt;
        try { attempt = item.video.play(); }
        catch (error) { playbackRejected(error); return; }
        Promise.resolve(attempt).catch(playbackRejected);
      }
      function playbackRejected(error) {
        if (signal.aborted || item.cancelRecovery) return;
        if (error?.name !== 'NotAllowedError' && restoreQuality()) return;
        clearWaiting(item);
        setStreamUnavailable(item, false);
        item.connected = false; item.connectionState = 'error';
        item.failureLabel = error?.name === 'NotAllowedError' ? 'Autoplay bloqueado' : 'Falha na reprodução';
        item.liveBadge.hidden = true;
        item.status.dataset.loading = 'false';
        item.status.textContent = error?.name === 'NotAllowedError'
          ? 'A reprodução automática foi bloqueada pelo navegador.' : 'Não foi possível iniciar o vídeo.';
        item.retry.hidden = false;
        item.updateControls?.(); item.updateHeader?.();
      }
      item.retry.onclick = () => {
        if (signal.aborted) return;
        item.playAttempted = false;
        item.retry.hidden = true;
        showWaiting(item, false);
        tryAutoplay();
      };
      item.video.addEventListener('canplay', tryAutoplay, { once: true });
      signal.addEventListener('abort', () => item.video.removeEventListener('canplay', tryAutoplay), { once: true });
      const reopenLive = (previousUrl, keepUnavailableState = false) => {
        void restartLive(item, channel, previousUrl, { keepUnavailableState });
      };
      function retryNetwork({ resumeOfflineAttempt = false, previousUrl, playlistUnavailable = false,
        keepUnavailableState = false, warning = '' } = {}) {
        if (item.cancelRecovery) return true;
        const pauseStarted = item.waitStartedAt ?? windowRef.Date.now();
        if (item.playingSince !== null && pauseStarted - item.playingSince >= LIVE_STABLE_MS) {
          item.networkRetries = 0;
        }
        const online = windowRef.navigator.onLine !== false;
        item.playlistFailures = playlistUnavailable ? item.playlistFailures + 1 : 0;
        if (online && item.playlistFailures > LIVE_NETWORK_RETRIES) setStreamUnavailable(item, true);
        if (!resumeOfflineAttempt) {
          const limit = item.preview ? GRID_NETWORK_RETRIES : LIVE_NETWORK_RETRIES;
          if (item.networkRetries >= limit) return false;
          item.networkRetries++;
        }
        item.playingSince = null;
        if (!keepUnavailableState) clearUnavailableDeadline(item);
        showWaiting(item, true, {
          warning: online && item.networkRetries > LIVE_NETWORK_RETRIES ? warning : '',
          watchVideo: false,
        });
        function recoverWhenOnline() {
          item.cancelRecovery?.();
          if (signal.aborted) return;
          if (windowRef.navigator.onLine === false) {
            windowRef.addEventListener('online', recoverWhenOnline, { once: true });
            item.cancelRecovery = () => {
              windowRef.removeEventListener('online', recoverWhenOnline);
              item.cancelRecovery = null;
            };
            return;
          }
          reopenLive(previousUrl, keepUnavailableState);
        }
        // Spread the last grid retry across channels during a shared outage.
        const retryDelay = item.networkRetries > LIVE_NETWORK_RETRIES
          ? GRID_RECONNECT_DELAY_MS + Math.floor(windowRef.Math.random() * GRID_RECONNECT_JITTER_MS)
          : item.networkRetries > 1 ? LIVE_RETRY_DELAY_MS : 0;
        if (retryDelay && windowRef.navigator.onLine !== false) {
          const timer = windowRef.setTimeout(recoverWhenOnline, retryDelay);
          item.cancelRecovery = () => {
            windowRef.clearTimeout(timer);
            item.cancelRecovery = null;
          };
        } else recoverWhenOnline();
        return true;
      }
      function offerLiveRetry() {
        item.reconnect = () => {
          item.networkRetries = 0;
          item.playlistFailures = 0;
          reopenLive(item.liveUrl);
        };
        item.retry.textContent = 'Tentar novamente';
        item.retry.onclick = item.reconnect;
        if (!item.preview || item.networkRetries >= GRID_NETWORK_RETRIES) item.retry.hidden = false;
        else if (!item.streamUnavailable) item.status.textContent += ' Toque no vídeo para tentar novamente.';
      }
      const showDisconnected = (message, network) => {
        item.cancelRecovery?.();
        saveThumbnail(item);
        item.connected = false;
        item.connectionState = 'error'; item.failureLabel = 'Transmissão interrompida';
        item.onPlaybackError = null;
        setStreamUnavailable(item, !recordingId
          && (item.streamUnavailable || (network && item.networkRetries >= LIVE_NETWORK_RETRIES)));
        detachVideo(item);
        updateSavedFrame(item);
        item.liveBadge.hidden = true;
        item.status.dataset.loading = 'false'; item.retry.hidden = true;
        item.updateControls?.();
        item.updateHeader?.();
        if (!item.streamUnavailable) item.status.textContent = message;
        if (!recordingId) offerLiveRetry();
      };
      try {
        const nativeHls = item.video.canPlayType(HLS_MIME);
        const [url, playerModule] = await Promise.all([
          recordingId ? playRecording(channel.id, recordingId, { signal, previousUrl })
            : startPlayback(channel.id, { signal, codecs: item.codecs, quality: item.quality, previousUrl }),
          nativeHls && (recordingId || !preferMse) ? null : import('hls.js').catch(error => {
            if (!nativeHls) throw error;
            return null;
          }),
        ]);
        if (signal.aborted) return;
        item.playbackUrl = url;
        if (!recordingId) {
          item.liveUrl = url;
          item.playlistFailures = 0;
          if (item.connectionState !== 'playing') showWaiting(item, reconnecting);
        }
        const failed = (network = false, { stalled = false } = {}) => {
          if (signal.aborted || item.cancelRecovery) return;
          if (restoreQuality()) return;
          clearWaiting(item);
          // Silent replacements carry the original no-video deadline until a frame arrives.
          const firstFrameStalled = stalled && !item.played;
          // Android can reject live segments without reporting an error or filling the buffer.
          const repeatedStall = item.networkRetries > 0 && windowRef.navigator.onLine !== false;
          const tryCompatibleCodec = android && stalled && (hasPlaybackBuffer(item.video) || repeatedStall);
          if (!recordingId && (!network || tryCompatibleCodec) && item.codecs.length
            && /\/(?:h264|hevc)\.m3u8$/.test(new URL(url).pathname)) {
            item.codecs = [];
            reopenLive(url, firstFrameStalled);
            return;
          }
          if (!recordingId && network && retryNetwork({
            previousUrl: url, keepUnavailableState: firstFrameStalled, warning: item.played ? '' : 'Falha ao reproduzir',
          })) return;
          showDisconnected('Transmissão interrompida.', network);
        };
        item.onPlaybackError = failed;
        // A replacement playlist can load without ever producing a frame or an error.
        if (watchFirstFrame) scheduleStallRecovery(item, LIVE_STALL_MS);
        const Hls = playerModule?.default;
        const mseSupported = Hls?.isSupported() === true;
        if (nativeHls && !mseSupported) {
          item.video.src = url;
          item.video.load();
          if (item.video.readyState >= 3) tryAutoplay();
        }
        else {
          if (!mseSupported) throw new Error('Reprodução não disponível neste dispositivo.');
          const ptzLive = !recordingId && !item.preview
            && channels.find(entry => entry.id === channel.id)?.supportsPtz === true;
          item.hls = new Hls(recordingId ? { maxBufferLength: 8 } : {
            maxBufferLength: 12, maxMaxBufferLength: 16, backBufferLength: 8,
            ...(ptzLive && { liveSyncDurationCount: 2, liveMaxLatencyDurationCount: 4, maxLiveSyncPlaybackRate: 1.15 }),
          });
          item.hls.on(Hls.Events.ERROR, (_event, details) => {
            if (details.fatal) failed(details.type === Hls.ErrorTypes.NETWORK_ERROR);
          });
          item.hls.on(Hls.Events.MANIFEST_PARSED, tryAutoplay);
          item.hls.loadSource(url); item.hls.attachMedia(item.video);
        }
      } catch (error) {
        if (signal.aborted) return;
        const status = error?.status;
        if (status !== 401 && status !== 403 && restoreQuality()) return;
        const networkUnavailable = error?.code === 'NETWORK_UNAVAILABLE' || error instanceof TypeError;
        const recoverable = networkUnavailable || [404, 408, 429, 500, 502, 503, 504].includes(status);
        const deviceOffline = networkUnavailable && windowRef.navigator.onLine === false;
        const playlistUnavailable = error?.code === 'CAMERA_PLAYLIST_UNAVAILABLE';
        if (!recordingId && recoverable && retryNetwork({
          resumeOfflineAttempt: deviceOffline && item.networkRetries > 0, playlistUnavailable,
          warning: playlistUnavailable ? '' : status === 429 ? 'Serviço ocupado' : 'Falha ao conectar',
        })) return;
        item.connected = false; item.connectionState = 'error'; item.failureLabel = 'Falha ao conectar';
        const retriesExhausted = !item.preview && recoverable && status !== 429 && item.networkRetries >= LIVE_NETWORK_RETRIES;
        const catalogOffline = !recoverable && channels.find(entry => entry.id === channel.id)?.status === 'offline'
          && !hasRecentLiveVideo(channel.id);
        setStreamUnavailable(item, !recordingId && status !== 401 && status !== 403 && status !== 429
          && (item.streamUnavailable || catalogOffline || retriesExhausted));
        item.liveBadge.hidden = true; item.status.dataset.loading = 'false';
        item.retry.hidden = true; item.updateControls?.(); item.updateHeader?.();
        if (!item.streamUnavailable) item.status.textContent = error?.message || 'Não foi possível abrir esta câmera.';
        if (!recordingId) offerLiveRetry();
      }
    }
    function updateCameraCutoutSide() {
      // WebKit can report the same safe inset on both sides of an iPhone in landscape.
      player?.toggleAttribute('data-iphone-cutout-left', windowRef.orientation === 90);
    }

    function openPlayer(chosen, trigger = documentRef.activeElement, { visual = null, quality, playbackUrl } = {}) {
      let preview = chosen.length > 1;
      const visualName = visual?.name ?? '';
      const chosenIds = new Set(chosen.map(channel => String(channel.id)));
      const pending = new Set(visual?.cameraIds.map(String).filter(id => !chosenIds.has(id)));
      const replacingPlayer = Boolean(player);
      if (!replacingPlayer) {
        playerReturnFocus = trigger;
        playerReturnChannelId = playerReturnFocus?.dataset?.cameraOpen || null;
      }
      stopPlayer({ restoreFocus: false, preserveReturnFocus: replacingPlayer });
      for (const node of background) node.inert = true;
      player = make('div', 'cameras-player');
      player.dataset.count = String(chosen.length);
      player.toggleAttribute('data-camera-grid-view', preview);
      if (isIPhone) updateCameraCutoutSide();
      if (chosen.length > 4) player.classList.add('cameras-player--wall');
      player.setAttribute('role', 'group'); player.setAttribute('aria-label', 'Visualizador de câmeras');
      const panel = make('section', 'cameras-player__panel');
      const header = make('header', 'cameras-player__header');
      const back = make('button', 'cameras-player__back', '‹'); back.type = 'button'; back.dataset.cameraPlayerBack = '';
      back.setAttribute('aria-label', 'Voltar para a lista de câmeras');
      back.addEventListener('click', () => leavePlayer());
      const title = make('strong', 'cameras-player__title', visualName || (chosen.length === 1 ? channelDisplayName(chosen[0]) : `${chosen.length} câmeras`));
      const liveState = make('span', 'cameras-player__live-state', 'Conectando…');
      liveState.setAttribute('role', 'status');
      const expand = make('button', 'cameras-player__expand', '⛶'); expand.type = 'button';
      expand.dataset.cameraExpand = ''; expand.setAttribute('aria-label', 'Expandir vídeo'); expand.setAttribute('aria-pressed', 'false');
      expand.addEventListener('click', () => {
        const expanded = player.dataset.expanded !== 'true';
        player.dataset.expanded = String(expanded);
        expand.setAttribute('aria-pressed', String(expanded));
        expand.setAttribute('aria-label', expanded ? 'Restaurar controles' : 'Expandir vídeo');
      });
      header.append(back, title, liveState, expand);
      const visualNotice = visual ? make('p', 'cameras-player__visual-notice') : null;
      if (visualNotice) visualNotice.setAttribute('role', 'status');
      const stage = make('main', 'cameras-player__stage');
      const grid = make('div', 'cameras-player__grid');
      grid.dataset.count = String(chosen.length);
      stage.append(grid);
      const addSlot = make('div', 'cameras-player__vacancy');
      const add = make('button', 'cameras-player__add', '+');
      add.type = 'button';
      add.dataset.cameraPlayerAdd = '';
      add.setAttribute('aria-label', 'Adicionar câmeras');
      add.setAttribute('aria-haspopup', 'dialog');
      add.addEventListener('click', openCameraPicker);
      const tileItems = [];
      let focusedCameraId = null;
      let pendingCameraTap = null;
      let visualOrderMessage = '';
      let saveExitDialog = null;
      let pendingExit = null;
      requestPlayerExit = leavePlayer;
      function updateBackButton() {
        back.hidden = tileItems.length === 1 || Boolean(focusedCameraId);
      }
      function focusPlayerExit() {
        const activeTile = tileItems.find(({ channel }) => String(channel.id) === focusedCameraId) ?? tileItems[0];
        (back.hidden ? activeTile.dismiss : back).focus({ preventScroll: true });
      }
      bindCameraGridDrag(grid, {
        canDrag: () => tileItems.length > 1 && !focusedCameraId && !savingVisual,
        insertBefore: (source, destination) => { void reorderTiles(source, destination); },
      });
      const channelControls = (move || listRecordings)
        ? make('button', 'cameras-player__channel-controls', 'Controles') : null;
      if (channelControls) {
        channelControls.type = 'button';
        channelControls.dataset.cameraChannelControls = '';
        channelControls.hidden = true;
        channelControls.setAttribute('aria-label', 'Abrir controles da câmera');
        channelControls.addEventListener('click', () => {
          const [entry] = tileItems;
          if (tileItems.length === 1) leavePlayer(() => openPlayer([entry.channel], channelControls,
            { quality: entry.item.quality, playbackUrl: entry.item.liveUrl }));
        });
        header.insertBefore(channelControls, expand);
      }
      function availableSlots() {
        return GRID_LIMIT - playerChannels.length;
      }
      function placeAddButton() {
        if (focusedCameraId || addSlot.parentElement !== grid) {
          add.remove();
        } else if (add.parentElement !== addSlot) {
          addSlot.append(add);
        }
      }
      function updateVisualNotice() {
        if (!visualNotice) return;
        const message = playerChannels.length ? '' : 'Nenhuma câmera deste visual está disponível agora.';
        visualNotice.textContent = status.textContent = visualOrderMessage || message;
        visualNotice.hidden = !visualNotice.textContent;
      }
      function layoutTiles() {
        // Move the slots visually without detaching live video and canvas elements.
        const count = tileItems.length;
        updateBackButton();
        const landscapeColumns = [0, 1, 2, 3, 2, 3, 3][count] ?? (count > 16 ? 5 : 4);
        const portraitVacancy = count > 8 && count % 3 !== 0;
        const landscapeVacancy = count > 8 && count % landscapeColumns !== 0;
        if ((portraitVacancy || landscapeVacancy) && availableSlots() > 0) {
          addSlot.toggleAttribute('data-vacancy-portrait', portraitVacancy);
          addSlot.toggleAttribute('data-vacancy-landscape', landscapeVacancy);
          addSlot.style.order = String(count);
          if (addSlot.parentElement !== grid) grid.append(addSlot);
        } else {
          addSlot.remove();
        }
        grid.style.setProperty('--camera-landscape-columns', String(landscapeColumns));
        tileItems.forEach(({ slot }, index) => {
          const last = index === count - 1;
          slot.style.order = String(index);
          slot.toggleAttribute('data-last', last);
          slot.toggleAttribute('data-wide', index >= Math.ceil(count / 2));
          // The odd layouts with up to eight cameras widen the last row to reach the edge.
          if ((index + 1) % landscapeColumns === 0 || (last && count <= 8)) {
            slot.dataset.landscapeRight = index < landscapeColumns ? 'top' : 'row';
          } else {
            delete slot.dataset.landscapeRight;
          }
        });
        placeAddButton();
      }
      function applyTileOrder(order) {
        tileItems.splice(0, tileItems.length, ...order);
        playerChannels = order.map(({ channel }) => channel);
        playback = order.map(({ item }) => item);
        pendingCameraTap = null;
        layoutTiles();
      }
      function currentVisualCameraIds() {
        const visible = playerChannels.map(channel => String(channel.id));
        const retained = new Set([...visible, ...pending]);
        const available = new Map(channels.map(channel => [String(channel.id), channel]));
        let index = 0;
        // Unavailable cameras keep their place unless the user replaces them.
        const ordered = visualCameraOrder(visual, available).filter(id => retained.has(id))
          .map(id => pending.has(id) ? id : visible[index++]);
        return [...ordered, ...visible.slice(index)];
      }
      function hasVisualMembershipChanges() {
        const current = new Set([...playerChannels.map(channel => String(channel.id)), ...pending]);
        return current.size !== visual.cameraIds.length || visual.cameraIds.some(id => !current.has(id));
      }
      function visualUpdateUnavailable() {
        return staleVisualOrders.has(visual.id) || (listVisuals && (!visual.id || !editVisualCameras));
      }
      async function persistPlayerVisual(original, cameraIds) {
        if (visualRefresh) await visualRefresh;
        if (page.signal.aborted) return;
        if (original.id) {
          const saved = await writeVisualCameras({ id: original.id, cameraRevision: original.cameraRevision ?? 0,
            cameraIds, previousCameraIds: original.cameraIds });
          if (page.signal.aborted) return;
          visuals = visuals.map(entry => entry.id === saved.id ? saved : entry);
          visual = saved;
        } else {
          const index = visuals.indexOf(original);
          const local = loadVisuals();
          if (index < 0 || JSON.stringify(local[index]) !== JSON.stringify(original)) {
            throw new Error('O visual salvo foi alterado.');
          }
          const saved = { ...original, cameraIds, manualOrder: true };
          const next = local.map((entry, position) => position === index ? saved : entry);
          windowRef.localStorage.setItem(visualStorageKey, JSON.stringify(next));
          visuals = next;
          visual = saved;
        }
      }
      function leavePlayer(afterExit = stopPlayer) {
        if (saveExitDialog) return;
        if (savingVisual) { pendingExit = afterExit; return; }
        if (!visual) { afterExit(); return; }
        const cameraIds = currentVisualCameraIds();
        const available = new Map(channels.map(channel => [String(channel.id), channel]));
        const previous = visualCameraOrder(visual, available);
        if (cameraIds.length === previous.length && cameraIds.every((id, index) => id === previous[index])) {
          afterExit();
          return;
        }
        const original = visual;
        const confirmation = make('dialog', 'camera-visual-editor');
        saveExitDialog = confirmation;
        confirmation.dataset.cameraVisualSaveOnExit = '';
        confirmation.setAttribute('aria-labelledby', 'camera-visual-save-on-exit-title');
        confirmation.innerHTML = `
          <form class="camera-name-editor__form">
            <h2 id="camera-visual-save-on-exit-title">Deseja atualizar este visual?</h2>
            <p>As câmeras atuais serão exibidas na próxima vez que você abrir o visual.</p>
            <p class="camera-name-editor__error" role="alert"></p>
            <div class="camera-name-editor__actions">
              <button type="button" data-camera-visual-save-no>Não</button>
              <button type="submit" data-camera-visual-save-yes>Sim</button>
            </div>
          </form>`;
        const no = confirmation.querySelector('[data-camera-visual-save-no]');
        const yes = confirmation.querySelector('[data-camera-visual-save-yes]');
        const error = confirmation.querySelector('[role="alert"]');
        function closeConfirmation() {
          confirmation.close?.();
          confirmation.remove();
          saveExitDialog = null;
        }
        confirmation.addEventListener('cancel', event => {
          event.preventDefault();
          event.stopPropagation();
          if (savingVisual) return;
          closeConfirmation();
          focusPlayerExit();
          if (pending.size) restoreVisualCameras();
        });
        no.addEventListener('click', () => {
          if (savingVisual) return;
          closeConfirmation();
          afterExit();
        });
        confirmation.querySelector('form').addEventListener('submit', async event => {
          event.preventDefault();
          if (savingVisual) return;
          if (visualUpdateUnavailable()) {
            error.textContent = 'Saia sem salvar e reabra o visual sincronizado para atualizar as câmeras.';
            return;
          }
          savingVisual = yes.disabled = no.disabled = true;
          error.textContent = '';
          try {
            await persistPlayerVisual(original, cameraIds);
          } catch (failure) {
            if (page.signal.aborted) return;
            if ([404, 409].includes(failure?.status)) staleVisualOrders.add(original.id);
            error.textContent = failure?.status === 409
              ? 'Este visual foi alterado em outro aparelho. Saia sem salvar e reabra o visual.'
              : failure?.status === 404 ? 'Este visual não está mais disponível na conta.'
                : 'Não foi possível atualizar o visual. Tente novamente.';
            return;
          } finally {
            savingVisual = yes.disabled = no.disabled = false;
          }
          if (page.signal.aborted) return;
          closeConfirmation();
          if (activeTab === 'visuals') {
            render();
            playerReturnFocus = dialog.querySelector(`[data-camera-visual-open="${visuals.indexOf(visual)}"]`);
            status.textContent = 'Câmeras do visual atualizadas.';
          }
          afterExit();
        });
        player.append(confirmation);
        confirmation.showModal();
        no.focus({ preventScroll: true });
      }
      async function reorderTiles(source, destination) {
        const from = tileItems.findIndex(({ tile }) => tile === source);
        const to = tileItems.findIndex(({ tile }) => tile === destination);
        if (from < 0 || to < 0 || from === to || from + 1 === to) return;
        const previousOrder = [...tileItems];
        const nextOrder = [...previousOrder];
        const [moved] = nextOrder.splice(from, 1);
        // Insert before the covered tile, taking the vacated source slot into account.
        nextOrder.splice(from < to ? to - 1 : to, 0, moved);
        if (!visual || hasVisualMembershipChanges()) { applyTileOrder(nextOrder); return; }
        const original = visual;
        const savedIds = new Set(original.cameraIds);
        const visibleSavedIds = order => order.map(({ channel }) => String(channel.id)).filter(id => savedIds.has(id));
        const previousIds = visibleSavedIds(previousOrder);
        const reordered = visibleSavedIds(nextOrder);
        if (reordered.every((id, index) => id === previousIds[index])) {
          applyTileOrder(nextOrder);
          return;
        }
        if (visualUpdateUnavailable()) {
          visualOrderMessage = 'Reabra o visual após a sincronização para alterar a ordem das câmeras.';
          updateVisualNotice();
          return;
        }
        // Keep the positions of saved cameras that are missing, offline or hidden.
        const available = new Map(channels.map(channel => [String(channel.id), channel]));
        const visibleIds = new Set(reordered);
        let index = 0;
        const cameraIds = visualCameraOrder(original, available).map(id => visibleIds.has(id) ? reordered[index++] : id);
        applyTileOrder(nextOrder);
        savingVisual = true;
        visualOrderMessage = 'Salvando ordem das câmeras…';
        updateVisualNotice();
        try {
          await persistPlayerVisual(original, cameraIds);
          if (page.signal.aborted) return;
          visualOrderMessage = '';
        } catch (failure) {
          if (page.signal.aborted) return;
          if (stage.isConnected) {
            applyTileOrder([
              ...previousOrder.filter(entry => tileItems.includes(entry)),
              ...tileItems.filter(entry => !previousOrder.includes(entry)),
            ]);
          }
          if ([404, 409].includes(failure?.status)) staleVisualOrders.add(original.id);
          visualOrderMessage = failure?.status === 409
            ? 'Este visual foi alterado em outro aparelho. Reabra o visual para atualizar a ordem.'
            : failure?.status === 404 ? 'Este visual não está mais disponível na conta.'
              : 'Não foi possível salvar a ordem das câmeras. Tente arrastar novamente.';
        } finally {
          savingVisual = false;
          if (!page.signal.aborted) {
            if (stage.isConnected) {
              updateVisualNotice();
              if (pendingExit) {
                const afterExit = pendingExit;
                pendingExit = null;
                leavePlayer(afterExit);
              } else if (pending.size) restoreVisualCameras();
            } else if (activeTab === 'visuals' && !player) {
              status.textContent = visualOrderMessage || savedVisualStatus();
            }
          }
        }
      }
      function updateGrid() {
        const count = playerChannels.length;
        player.dataset.count = grid.dataset.count = String(count);
        player.classList.toggle('cameras-player--wall', count > 4);
        if (!visualName) title.textContent = count === 1 ? channelDisplayName(playerChannels[0]) : `${count} câmeras`;
        layoutTiles();
        updateAudioButton();
        updateHeader();
        updateVisualNotice();
      }
      function enterGridMode() {
        if (!preview) {
          preview = true;
          player.setAttribute('data-camera-grid-view', '');
          controlStatus.textContent = '';
          const first = playback[0];
          first.audioButton = null;
          first.searchController?.abort();
          first.collapseDrawer?.();
          first.updatePtz?.();
        }
        if (tileItems.length === 1) setTilePreview(tileItems[0]);
      }
      function restoreVisualCameras() {
        // Let the user choose a replacement before an unavailable camera reclaims its place.
        if (savingVisual || saveExitDialog || player.querySelector('[data-camera-player-picker]')) return;
        const { ordered, active } = visualChannels(visual, { requireOnline: true });
        const recovered = active.filter(channel => pending.has(String(channel.id)));
        if (!recovered.length) return;
        if (!playback.length) {
          openPlayer(recovered, trigger, { visual });
          return;
        }
        enterGridMode();
        const order = new Map(ordered.map((channel, index) => [channel.id, index]));
        for (const channel of recovered) {
          pending.delete(String(channel.id));
          const index = playerChannels.findIndex(current => (order.get(current.id) ?? Infinity) > order.get(channel.id));
          addCameraTile(channel, index < 0 ? tileItems.length : index);
        }
        if (!pending.size) refreshOpenVisual = null;
        updateGrid();
        connectPlayer({ chosen: recovered });
      }
      function openCameraPicker() {
        const capacity = availableSlots();
        if (player.querySelector('[data-camera-player-picker]') || capacity <= 0) return;
        const currentIds = new Set(playerChannels.map(channel => channel.id));
        const available = channels.filter(channel => !currentIds.has(channel.id) && !pending.has(String(channel.id)));
        saveCurrentThumbnails();
        const picker = make('dialog', 'camera-name-editor');
        picker.dataset.cameraPlayerPicker = '';
        picker.setAttribute('aria-labelledby', 'camera-player-picker-title');
        const form = make('form', 'camera-name-editor__form');
        const heading = make('h2', '', 'Adicionar câmeras');
        heading.id = 'camera-player-picker-title';
        const status = make('p', 'cameras-player__picker-note');
        status.setAttribute('role', 'status');
        const options = make('div', 'camera-tag-editor__choices cameras-player__picker-options');
        const choices = available.map(channel => {
          const label = make('label', '');
          const input = documentRef.createElement('input');
          input.type = 'checkbox';
          input.value = channel.id;
          const frame = make('span', 'cameras-player__picker-frame');
          const image = thumbnails.get(channel.id);
          if (image) {
            const img = documentRef.createElement('img');
            img.src = image;
            img.alt = '';
            frame.append(img);
          } else {
            frame.textContent = 'Sem imagem disponível';
          }
          const name = make('span', 'cameras-player__picker-name');
          name.title = channelDisplayName(channel);
          input.setAttribute('aria-label', name.title);
          name.append(make('span', '', channel.cameraName), make('small', '', channel.channelLabel));
          label.append(input, frame, name);
          options.append(label);
          return { input, channel };
        });
        const buttons = make('div', 'camera-name-editor__actions');
        const cancel = make('button', '', 'Cancelar');
        cancel.type = 'button';
        cancel.dataset.cameraPlayerPickerCancel = '';
        const submit = make('button', '', 'Adicionar');
        submit.type = 'submit';
        submit.hidden = !choices.length;
        buttons.append(cancel, submit);
        form.append(heading, status, options, buttons);
        picker.append(form);
        function closePicker() {
          picker.close?.();
          picker.remove();
          if (pending.size && !playerSuspended && !documentRef.hidden) restoreVisualCameras();
          add.focus({ preventScroll: true });
          if (documentRef.activeElement !== add) focusPlayerExit();
        }
        function updatePicker() {
          const count = choices.filter(({ input }) => input.checked).length;
          status.textContent = choices.length
            ? `${count} selecionadas. Vagas disponíveis: ${capacity}.`
            : 'Todas as câmeras do catálogo já estão na visualização.';
          submit.disabled = count === 0;
          for (const { input } of choices) input.disabled = !input.checked && count >= capacity;
        }
        picker.addEventListener('cancel', event => {
          event.preventDefault();
          event.stopPropagation();
          closePicker();
        });
        cancel.addEventListener('click', closePicker);
        options.addEventListener('change', updatePicker);
        form.addEventListener('submit', event => {
          event.preventDefault();
          const next = choices.filter(({ input }) => input.checked).slice(0, availableSlots());
          if (!next.length) return;
          enterGridMode();
          for (const { channel } of next) {
            // Replacements consume missing positions in this session only.
            if (pending.size) pending.delete(pending.values().next().value);
            addCameraTile(channel);
          }
          if (!pending.size) refreshOpenVisual = null;
          if (focusedCameraId) setCameraFocus(null);
          updateGrid();
          closePicker();
          if (!playerSuspended) connectPlayer({ chosen: next.map(({ channel }) => channel) });
        });
        updatePicker();
        player.append(picker);
        picker.showModal();
        (choices[0]?.input ?? cancel).focus({ preventScroll: true });
      }
      function showCameraName(tile) {
        grid.querySelector('[data-name-visible]')?.removeAttribute('data-name-visible');
        tile?.setAttribute('data-name-visible', '');
      }
      function setCameraFocus(channelId) {
        const wasBackFocused = documentRef.activeElement === back;
        focusedCameraId = channelId;
        pendingCameraTap = null;
        showCameraName();
        stage.dataset.focused = String(Boolean(focusedCameraId));
        updateBackButton();
        if (channelControls) channelControls.hidden = !preview || tileItems.length !== 1;
        placeAddButton();
        // Keep all media elements rendered when another camera covers the grid.
        for (const { tile, item } of tileItems) {
          const focused = focusedCameraId === String(item.channelId);
          tile.dataset.focused = String(focused);
          tile.toggleAttribute('inert', Boolean(focusedCameraId) && !focused);
          item.stackedPreview?.setEnabled(!focusedCameraId && tileItems.length > 1);
          if (!focusedCameraId && item.connected && item.video.paused) {
            void item.video.play().catch(() => {});
          }
        }
        if (wasBackFocused && back.hidden) focusPlayerExit();
      }
      function dismissCamera(item, slot) {
        const index = playback.indexOf(item);
        if (index < 0) return;
        if (playback.length === 1) { leavePlayer(); return; }
        saveThumbnail(item);
        rememberLiveVideo(item);
        clearUnavailableDeadline(item);
        item.controller.abort();
        item.searchController?.abort();
        item.stackedPreview?.destroy();
        detachVideo(item);
        playback.splice(index, 1);
        playerChannels.splice(index, 1);
        tileItems.splice(index, 1);
        slot.remove();
        const count = playerChannels.length;
        if (count === 1) {
          const { video, channel } = tileItems[0];
          video.classList.remove('cameras-player__video--focusable');
          video.removeAttribute('title');
          if (!channel.supportsQuality) {
            video.removeAttribute('tabindex');
            video.removeAttribute('aria-keyshortcuts');
          }
        }
        pendingCameraTap = null;
        if (count === 1 || focusedCameraId === String(item.channelId)) setCameraFocus(null);
        updateGrid();
        focusPlayerExit();
      }
      function setTilePreview({ tile, video, item }) {
        item.preview = true;
        video.classList.add('cameras-player__video--focusable');
        video.title = 'Toque duas vezes para ampliar; toque duas vezes novamente para ver todas as câmeras.';
        video.setAttribute('aria-keyshortcuts', 'Enter');
        video.tabIndex = 0;
        if (!item.stackedPreview) item.stackedPreview = bindStackedCameraPreview(tile, video, item.savedFrame, item.savedFrameImage);
        else item.stackedPreview.setEnabled(true);
      }
      function addCameraTile(channel, index = tileItems.length) {
        const displayName = channelDisplayName(channel);
        const tile = make('div', 'cameras-player__tile');
        const video = documentRef.createElement('video');
        video.autoplay = true; video.muted = true; video.defaultMuted = true; video.controls = false;
        video.playsInline = true; video.preload = 'auto';
        video.setAttribute('autoplay', ''); video.setAttribute('muted', ''); video.setAttribute('playsinline', '');
        video.crossOrigin = 'anonymous'; video.setAttribute('aria-label', displayName);
        video.dataset.cameraVideo = channel.id;
        const label = make('span', 'cameras-player__label', displayName);
        const savedFrame = make('div', 'cameras-player__saved-frame');
        savedFrame.hidden = true;
        const savedFrameImage = make('img', 'cameras-player__saved-image');
        savedFrameImage.alt = '';
        savedFrame.append(savedFrameImage);
        const footer = make('div', 'cameras-player__tile-footer');
        footer.append(label, make('span', 'cameras-player__saved-label', 'Última imagem'));
        const liveBadge = make('span', 'cameras-player__tile-live', '● AO VIVO');
        liveBadge.hidden = true;
        const notice = make('span', 'cameras-player__status', 'Conectando…'); notice.setAttribute('role', 'status'); notice.dataset.loading = 'true';
        const retry = make('button', 'cameras-player__retry', 'Tentar reproduzir'); retry.type = 'button';
        retry.dataset.cameraPlayRetry = ''; retry.hidden = true;
        const dismiss = make('button', 'cameras-player__dismiss', '×'); dismiss.type = 'button';
        dismiss.dataset.cameraDismiss = '';
        dismiss.setAttribute('aria-label', `Ocultar ${displayName} desta visualização`);
        const slot = make('div', 'cameras-player__slot');
        const item = { controller: new AbortController(), video, status: notice, retry, liveBadge, updateHeader,
          savedFrame, savedFrameImage, hls: null,
          mode: 'live', connected: false, connectionState: 'connecting', failureLabel: '', playAttempted: false,
          preview, channelId: channel.id, cameraGroup: channel.cameraGroup, recordingId: null, searchButton: null, searchResults: null,
          noVideoLabel: channel.cameraGroup ? CHANNEL_NO_SIGNAL : 'Sem vídeo',
          thumbnailTime: null, played: false, networkRetries: 0, playlistFailures: 0, playingSince: null, waitStartedAt: null,
          waitingTimer: null, waitingFrame: null, unavailableTimer: null, streamUnavailable: false, cancelRecovery: null, reconnect: null,
          codecs: canPlayHevc(video, preferMse) ? ['h264', 'hevc'] : ['h264'],
          quality: chosen.length === 1 && !tileItems.length ? quality : undefined,
          playbackUrl: chosen.length === 1 && !tileItems.length ? playbackUrl : null };
        tile.append(video, savedFrame, dismiss, liveBadge, notice, retry, footer);
        if (channel.supportsQuality === true) {
          video.tabIndex = 0;
          video.setAttribute('aria-keyshortcuts', 'Enter Space');
          const button = make('button', 'cameras-player__quality');
          button.type = 'button';
          button.dataset.cameraQuality = '';
          function currentQuality() {
            if (item.quality) return item.quality;
            if (!video.videoWidth || !video.videoHeight) return undefined;
            return Math.max(video.videoWidth, video.videoHeight) > 854
              || Math.min(video.videoWidth, video.videoHeight) > 480 ? 'fhd' : 'sd';
          }
          item.updateQuality = () => {
            const current = currentQuality();
            button.hidden = item.mode !== 'live' || !current;
            if (!current) return;
            button.textContent = current === 'fhd' ? 'SD' : 'HD';
            button.setAttribute('aria-label', `Mudar ${displayName} para ${button.textContent}`);
          };
          button.addEventListener('click', async event => {
            if (button.hidden || button.disabled) return;
            if (interceptedDoubleTap(event, button)) { toggleFocus(); return; }
            const fallback = item.liveUrl ? { quality: item.quality } : undefined;
            item.quality = currentQuality() === 'fhd' ? 'sd' : 'fhd';
            pendingCameraTap = null;
            item.networkRetries = 0;
            button.disabled = true;
            try {
              await restartLive(item, channel, item.liveUrl, { fallback });
            } finally {
              button.disabled = false;
            }
          });
          video.addEventListener('loadedmetadata', item.updateQuality);
          video.addEventListener('resize', item.updateQuality);
          dismiss.after(button);
          item.updateQuality();
        }
        video.addEventListener('playing', () => markPlaying(item));
        video.addEventListener('waiting', () => {
          if (item.controller.signal.aborted || item.connectionState === 'error' || item.cancelRecovery) return;
          if (item.mode !== 'live' || !item.played) {
            showWaiting(item, item.played || (item.mode === 'live' && item.networkRetries > 0));
            return;
          }
          if (item.waitingTimer !== null) return;
          watchLiveFrame(item);
          item.waitStartedAt = windowRef.Date.now();
          item.waitingTimer = windowRef.setTimeout(() => {
            showWaiting(item, true);
            scheduleStallRecovery(item, LIVE_STALL_MS - LIVE_WAIT_NOTICE_MS);
            if (playbackIsGone && item.liveUrl) {
              const deadline = item.waitingTimer;
              const { signal } = item.controller;
              void playbackIsGone(item.liveUrl, { signal }).then(gone => {
                if (gone && !signal.aborted && item.waitingTimer === deadline) item.onPlaybackError?.(true);
              }).catch(() => {});
            }
          }, LIVE_WAIT_NOTICE_MS);
        });
        video.addEventListener('error', () => {
          const code = video.error?.code;
          if (!item.controller.signal.aborted) item.onPlaybackError?.(code === 2 || (code === 4 && item.played));
        });
        const resume = () => {
          if (item.reconnect) { item.reconnect(); return; }
          if (item.connected && video.paused) void video.play().catch(() => {});
        };
        const toggleFocus = () => {
          if (playerChannels.length < 2) return;
          const id = String(channel.id);
          setCameraFocus(focusedCameraId === id ? null : id);
        };
        const isDoubleTap = (event, now) => pendingCameraTap?.channelId === channel.id
          && now - pendingCameraTap.time <= 400
          && Math.hypot(event.clientX - pendingCameraTap.x, event.clientY - pendingCameraTap.y) <= 32;
        function interceptedDoubleTap(event, control) {
          if (focusedCameraId || !event.detail || !isDoubleTap(event, Date.now())) return false;
          // The first tap may have revealed this control directly under the second tap.
          const { x, y } = pendingCameraTap;
          const { left, right, top, bottom } = control.getBoundingClientRect();
          return x >= left && x < right && y >= top && y < bottom;
        }
        dismiss.addEventListener('click', event => {
          if (interceptedDoubleTap(event, dismiss)) { toggleFocus(); return; }
          dismissCamera(item, slot);
        });
        video.addEventListener('click', event => {
          if (preview) resume();
          if (playerChannels.length < 2) {
            if (channel.supportsQuality) showCameraName(tile);
            return;
          }
          const now = Date.now();
          if (isDoubleTap(event, now)) {
            toggleFocus();
          } else {
            pendingCameraTap = { channelId: channel.id, time: now, x: event.clientX, y: event.clientY };
            if (!focusedCameraId) showCameraName(tile);
          }
        });
        video.addEventListener('keydown', event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          if (!preview && !channel.supportsQuality) return;
          event.preventDefault();
          if (preview) resume();
          if (event.repeat) return;
          if (playerChannels.length > 1 && event.key === 'Enter') toggleFocus();
          else if (!focusedCameraId && (playerChannels.length > 1 || channel.supportsQuality)) showCameraName(tile);
        });
        const entry = { tile, slot, video, dismiss, item, channel };
        const nextSlot = tileItems[index]?.slot ?? (addSlot.parentElement === grid ? addSlot : null);
        grid.insertBefore(slot, nextSlot);
        playback.splice(index, 0, item);
        tileItems.splice(index, 0, entry);
        playerChannels.splice(index, 0, channel);
        if (preview) setTilePreview(entry);
        if (focusedCameraId) {
          tile.setAttribute('inert', '');
          item.stackedPreview?.setEnabled(false);
        }
        slot.append(tile);
      }
      function updateHeader() {
        const count = playback.length;
        const first = playback[0];
        const playingChannels = new Set(playback.filter(item => item.connectionState === 'playing' && item.mode === 'live')
          .map(item => item.channelId));
        const connected = playingChannels.size;
        const confirmedOfflineChannels = new Set();
        for (const group of cameraGroups) {
          if (group.every(channel => channel.status === 'offline'
            && !playingChannels.has(channel.id) && !hasRecentLiveVideo(channel.id))) {
            for (const channel of group) confirmedOfflineChannels.add(channel.id);
          }
        }
        let allOffline = true;
        for (const item of playback) {
          const offline = item.streamUnavailable && confirmedOfflineChannels.has(item.channelId);
          item.status.toggleAttribute('data-offline', offline);
          if (item.streamUnavailable) {
            const label = offline ? 'OFF-LINE' : item.noVideoLabel;
            if (item.status.textContent !== label) item.status.textContent = label;
          }
          allOffline &&= offline;
        }
        liveState.textContent = count === 1
          ? (first.streamUnavailable ? (allOffline ? 'OFF-LINE' : first.noVideoLabel) : first.connectionState === 'playing'
            ? (first.mode === 'live' ? 'AO VIVO' : 'GRAVAÇÃO')
            : first.connectionState === 'error' ? (first.failureLabel || 'Falha ao reproduzir')
              : first.connectionState === 'waiting' ? 'Reconectando…'
                : first.mode === 'playback' ? 'Abrindo gravação…' : 'Conectando…')
          : (connected === count ? 'AO VIVO' : connected ? `${connected}/${count} ao vivo`
            : allOffline ? 'OFF-LINE'
              : playback.every(item => item.streamUnavailable || item.connectionState === 'error') ? 'Falha ao conectar'
                : playback.some(item => !item.streamUnavailable && item.connectionState === 'waiting') ? 'Reconectando…' : 'Conectando…');
        liveState.dataset.mode = count === 1 && first.mode === 'playback' ? 'playback' : 'live';
        liveState.dataset.connected = String(playback.every(item => item.connectionState === 'playing'));
        liveState.dataset.state = allOffline ? 'error' : count === 1 && !first.streamUnavailable ? first.connectionState : 'group';
      }
      for (const channel of chosen) addCameraTile(channel);
      layoutTiles();

      const actions = make('nav', 'cameras-player__actions'); actions.setAttribute('aria-label', 'Controles da câmera');
      const controlStatus = make('p', 'cameras-player__control-status'); controlStatus.setAttribute('role', 'status');
      const actionButton = (key, glyph, label) => {
        const button = make('button', 'cameras-player__action'); button.type = 'button'; button.dataset[key] = '';
        const icon = make('span', 'cameras-player__action-icon', glyph); icon.setAttribute('aria-hidden', 'true');
        const caption = make('span', 'cameras-player__action-label', label); button.append(icon, caption);
        return button;
      };
      const audioButton = actionButton('cameraAudio', '◖', 'Áudio'); audioButton.setAttribute('aria-pressed', 'false');
      function updateAudioButton() {
        const enabled = tileItems.some(({ video }) => !video.muted);
        audioButton.setAttribute('aria-pressed', String(enabled));
        audioButton.querySelector('.cameras-player__action-label').textContent = enabled ? 'Som ligado' : 'Áudio';
      }
      audioButton.addEventListener('click', () => {
        const muted = tileItems.some(({ video }) => !video.muted);
        for (const { video } of tileItems) video.muted = muted;
        updateAudioButton();
      });
      actions.append(audioButton);
      let drawer;
      if (chosen.length === 1) {
        const { channel } = tileItems[0]; const item = playback[0];
        if (move) {
          const ptzToggle = actionButton('cameraPtz', '⊙', 'PTZ'); ptzToggle.setAttribute('aria-expanded', 'false');
          const ptzPanel = make('aside', 'cameras-player__ptz'); ptzPanel.hidden = true;
          ptzPanel.setAttribute('aria-label', 'Direções da câmera');
          const arrows = make('div', 'cameras-player__arrows'); const buttons = [];
          const sendingMessage = 'Enviando comando…';
          let latestMove;
          const clearPendingMove = () => {
            latestMove = null;
            if (controlStatus.textContent === sendingMessage) controlStatus.textContent = '';
          };
          const catchUpPtz = () => {
            if (ptzToggle.isConnected && !ptzPanel.hidden && item.connected && item.mode === 'live' && !item.hls) {
              catchUpNativePtz(item.video);
            }
          };
          item.video.addEventListener('timeupdate', catchUpPtz);
          for (const [direction, label, symbol] of [['up','Mover para cima','↑'],['left','Mover para a esquerda','←'],['down','Mover para baixo','↓'],['right','Mover para a direita','→']]) {
            const button = make('button', 'cameras-player__arrow', symbol); button.type = 'button'; button.dataset.cameraMove = direction;
            button.setAttribute('aria-label', label); button.disabled = true;
            button.addEventListener('click', async () => {
              if (!ptzToggle.isConnected) return;
              button.disabled = true;
              const { signal } = item.controller;
              const command = Symbol();
              latestMove = command;
              const clearOnAbort = () => { if (latestMove === command) clearPendingMove(); };
              signal.addEventListener('abort', clearOnAbort, { once: true });
              controlStatus.textContent = sendingMessage;
              try {
                await move(channel.id, direction, { signal, playbackUrl: item.liveUrl });
                if (latestMove === command) controlStatus.textContent = 'Comando enviado.';
              } catch (error) {
                if (latestMove === command) controlStatus.textContent = error.message || 'Não foi possível mover a câmera.';
              } finally {
                signal.removeEventListener('abort', clearOnAbort);
                item.updateControls();
              }
            });
            arrows.append(button); buttons.push(button);
          }
          item.updateControls = () => { for (const button of buttons) button.disabled = !item.connected || item.mode !== 'live'; };
          ptzToggle.addEventListener('click', () => {
            const expanded = ptzPanel.hidden; ptzPanel.hidden = !expanded;
            ptzToggle.setAttribute('aria-expanded', String(expanded));
            catchUpPtz();
          });
          ptzPanel.append(arrows);
          item.updatePtz = () => {
            const supported = !preview && channels.find(entry => entry.id === channel.id)?.supportsPtz === true;
            if (supported === ptzToggle.isConnected) return;
            if (supported) {
              actions.prepend(ptzToggle);
              stage.after(ptzPanel);
              item.updateControls();
              return;
            }
            const focused = documentRef.activeElement;
            if (focused === ptzToggle || ptzPanel.contains(focused)) focusPlayerExit();
            clearPendingMove();
            ptzToggle.remove();
            ptzPanel.remove();
            ptzPanel.hidden = true;
            ptzToggle.setAttribute('aria-expanded', 'false');
          };
        }
        item.audioButton = audioButton;
        const snapshotButton = actionButton('cameraSnapshot', '▣', 'Foto');
        snapshotButton.addEventListener('click', () => {
          if (!item.video.videoWidth || !item.video.videoHeight) { controlStatus.textContent = 'A imagem ainda está carregando.'; return; }
          try {
            const canvas = documentRef.createElement('canvas');
            canvas.width = item.video.videoWidth; canvas.height = item.video.videoHeight;
            canvas.getContext('2d').drawImage(item.video, 0, 0, canvas.width, canvas.height);
            const anchor = make('a', '');
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            const safeName = channelDisplayName(channel).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'camera';
            anchor.href = canvas.toDataURL('image/jpeg', 0.9); anchor.download = `energetico-${safeName}-${stamp}.jpg`;
            documentRef.body.append(anchor); anchor.click(); anchor.remove();
            controlStatus.textContent = 'Imagem capturada.';
          } catch { controlStatus.textContent = 'Não foi possível capturar a imagem desta transmissão.'; }
        });
        actions.append(snapshotButton);

        if (listRecordings && playRecording) {
          const recordingsButton = actionButton('cameraRecordings', '▤', 'Gravações'); recordingsButton.setAttribute('aria-expanded', 'false');
          const liveButton = make('button', 'cameras-player__mode-button', 'Ao vivo'); liveButton.type = 'button'; liveButton.dataset.cameraLive = '';
          const liveDot = make('span', 'cameras-player__mode-dot', '●'); liveDot.setAttribute('aria-hidden', 'true'); liveButton.prepend(liveDot);
          const history = make('section', 'cameras-player__drawer'); history.dataset.open = 'false'; history.setAttribute('aria-label', 'Gravações da câmera');
          const handle = make('button', 'cameras-player__drawer-handle', '⌃'); handle.type = 'button';
          handle.dataset.cameraDrawerToggle = ''; handle.setAttribute('aria-label', 'Abrir gravações'); handle.setAttribute('aria-expanded', 'false');
          const drawerTitle = make('strong', 'cameras-player__drawer-title', 'Gravações');
          const filters = make('div', 'cameras-player__filters');
          const day = documentRef.createElement('input'); day.type = 'date'; day.dataset.cameraDay = ''; day.setAttribute('aria-label', 'Data das gravações');
          const now = new Date(); day.value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
          const hour = documentRef.createElement('select'); hour.dataset.cameraHour = ''; hour.setAttribute('aria-label', 'Hora das gravações');
          const allHours = documentRef.createElement('option'); allHours.value = ''; allHours.textContent = 'Dia inteiro'; hour.append(allHours);
          for (let n=0; n<24; n++) {
            const option = documentRef.createElement('option'); option.value = String(n).padStart(2,'0');
            option.textContent = `${option.value}:00 – ${option.value}:59`; hour.append(option);
          }
          hour.value = String(now.getHours()).padStart(2, '0');
          const search = make('button', 'cameras-player__search', 'Buscar'); search.type = 'button'; search.dataset.cameraSearch = '';
          const results = make('div', 'cameras-player__recordings'); results.setAttribute('aria-live', 'polite');
          item.searchButton = search; item.searchResults = results;
          results.textContent = 'Escolha a data e a hora para localizar gravações.';
          function setDrawerOpen(expanded) {
            history.dataset.open = String(expanded);
            handle.setAttribute('aria-expanded', String(expanded));
            handle.setAttribute('aria-label', expanded ? 'Recolher gravações' : 'Abrir gravações');
            recordingsButton.setAttribute('aria-expanded', String(expanded));
          }
          function toggleDrawer() { setDrawerOpen(history.dataset.open !== 'true'); }
          item.collapseDrawer = () => {
            if (history.dataset.open !== 'true') return;
            setDrawerOpen(false);
            focusPlayerExit();
          };
          recordingsButton.addEventListener('click', toggleDrawer);
          handle.addEventListener('click', toggleDrawer);
          liveButton.addEventListener('click', () => { void connect(item, channel); });
          search.addEventListener('click', async () => {
            item.searchController?.abort(); item.searchController = new AbortController();
            const { signal } = item.searchController;
            search.disabled = true; results.textContent = 'Consultando gravações…';
            try {
              const rows = await listRecordings(channel.id, day.value, { signal, hour:hour.value || undefined });
              if (signal.aborted) return;
              results.replaceChildren();
              if (!rows.length) results.textContent = 'Nenhuma gravação neste horário.';
              if (rows.length === 512) results.append(make('p', 'cameras-player__recordings-note', 'Exibindo até 512 trechos. Escolha uma hora para buscar outro período.'));
              for (const record of rows) {
                const open = make('button', 'cameras-player__recording', ''); open.type = 'button'; open.dataset.cameraRecording = record.id;
                const thumbnail = make('span', 'cameras-player__recording-preview', '▶'); thumbnail.setAttribute('aria-hidden', 'true');
                const times = make('span', 'cameras-player__recording-times');
                times.append(make('strong', '', record.start.slice(11,16)), make('small', '', record.end.slice(11,16)));
                open.setAttribute('aria-label', `Reproduzir gravação das ${record.start.slice(11,16)} às ${record.end.slice(11,16)}`);
                open.append(thumbnail, times);
                open.addEventListener('click', () => { void connect(item, channel, record.id); });
                results.append(open);
              }
            } catch (error) { if (!signal.aborted) results.textContent = error.message || 'Não foi possível consultar as gravações.'; }
            finally { if (!signal.aborted) search.disabled = false; }
          });
          filters.append(day, hour, search);
          history.append(handle, drawerTitle, liveButton, filters, results);
          drawer = history;
          actions.append(recordingsButton);
        }
      }
      panel.append(header);
      if (visualNotice) panel.append(visualNotice);
      panel.append(stage);
      panel.append(actions, controlStatus);
      if (drawer) panel.append(drawer);
      player.append(panel); dialog.append(player);
      if (pending.size) refreshOpenVisual = restoreVisualCameras;
      updateVisualNotice();
      if (!playback.length) {
        liveState.textContent = '';
        expand.disabled = true;
        audioButton.disabled = true;
      }
      playback[0]?.updatePtz?.();
      focusPlayerExit();
      connectPlayer();
    }
    closeCurrent = close;
    suspendCurrent = scheduleSuspension;
    resumeCurrent = resumeCameraView;
    documentRef.addEventListener('visibilitychange', visibilityChanged);
    windowRef?.addEventListener('pagehide', pageHidden);
    windowRef?.addEventListener('pageshow', resumeCameraView);
    if (isIPhone) windowRef.addEventListener('orientationchange', updateCameraCutoutSide);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (nameEditor) closeNameEditor();
      else if (visualEditor) closeVisualEditor();
      else if (cameraTags?.open) cameraTags.cancel();
      else if (player) requestPlayerExit?.();
      else if (editingVisual) closeVisualCameraSelection();
      else close();
    });
    cameraBack.addEventListener('click', () => editingVisual ? closeVisualCameraSelection() : close());
    function showCameraTab(tab) {
      activeTab = tab; creatingVisual = false; choosing = false; selected.clear();
      render();
      void cameraTags?.refresh();
    }
    cameraTab.addEventListener('click', () => showCameraTab('cameras'));
    inactiveTab.addEventListener('click', () => showCameraTab('inactive'));
    visualsTab.addEventListener('click', () => {
      activeTab = 'visuals'; creatingVisual = false; choosing = false; selected.clear();
      status.textContent = savedVisualStatus();
      render();
      void refreshVisuals();
    });
    createVisualButton.addEventListener('click', () => {
      if (channels.length) selectVisualCameras();
    });
    gridCancel.addEventListener('click', () => closeVisualCameraSelection());
    gridButton.addEventListener('click', () => { choosing = !choosing; selected.clear(); render(); });
    gridOpen.addEventListener('click', () => {
      if (editingVisual) { void saveVisualCameras(); return; }
      const chosen = channels.filter(channel => selected.has(channel.id));
      if (creatingVisual) openVisualNameEditor(gridOpen, { cameraIds: chosen.map(channel => String(channel.id)) });
      else openPlayer(chosen, gridOpen);
    });
    status.textContent = activeTab === 'visuals' ? savedVisualStatus() : 'Carregando câmeras…';
    render();
    documentRef.body.append(dialog); dialog.showModal();
    cameraOrientationBinding = reportOrientation.bindCameraPlayer(dialog);
    Promise.resolve().then(() => {
      if (page.signal.aborted) return;
      visuals = loadVisuals();
      pendingLegacyVisuals = Boolean(importVisual && visuals.length);
      void refreshChannels({ initial: true });
      void cameraTags?.refresh();
      if (pendingLegacyVisuals || activeTab === 'visuals') void refreshVisuals();
    });
    if (windowRef?.setInterval) refreshTimer = windowRef.setInterval(() => {
      expireLiveVideoEvidence();
      void refreshChannels();
      void renewPlayingCameras();
      if ((activeTab === 'visuals' || pendingLegacyVisuals) && !documentRef.hidden) void refreshVisuals();
      if (activeTab !== 'visuals' && !player && !documentRef.hidden) void cameraTags?.refresh();
    }, CAMERA_STATUS_REFRESH_MS);
    return true;
  }
  return {
    open,
    isOpen: () => Boolean(dialog?.open),
    close: () => closeCurrent?.(),
    suspend: () => suspendCurrent?.(),
    resume: () => resumeCurrent?.(),
    clearPreviews,
  };
}

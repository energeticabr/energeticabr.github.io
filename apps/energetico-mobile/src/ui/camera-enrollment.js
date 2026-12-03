import { compareCameraAddedAt, formatCameraAddedAt } from './camera-dates.js';

const APP_NAMES = { icsee: 'iCSee', yoosee: 'Yoosee' };

const ERRORS = {
  400: 'Confira os dados informados.',
  403: 'Sua conta não tem permissão para cadastrar esta câmera.',
  409: 'Esta câmera já está cadastrada.',
  422: 'Não foi possível receber vídeo do primeiro canal. Confira o número de série, o usuário e a senha da câmera.',
  429: 'Há outro cadastro em andamento. Tente novamente em instantes.',
};

function confirmCameraReplacement(document, serial, signal) {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'camera-name-editor';
    dialog.dataset.cameraReplacement = '';
    dialog.setAttribute('aria-labelledby', 'camera-replacement-title');
    dialog.innerHTML = `
      <form class="camera-name-editor__form">
        <h2 id="camera-replacement-title"></h2>
        <div class="camera-name-editor__actions">
          <button type="button" data-enrollment-cancel>Não</button>
          <button type="submit">Sim, substituir</button>
        </div>
      </form>`;
    dialog.querySelector('h2').textContent = `Quer cadastrar essa câmera com número de série ${serial} e deletar a existente?`;
    const cancel = dialog.querySelector('[type="button"]');
    const abort = () => finish(false);
    function finish(confirmed) {
      signal.removeEventListener('abort', abort);
      if (dialog.open) dialog.close?.();
      dialog.remove();
      resolve(confirmed);
    }
    cancel.addEventListener('click', abort);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      event.stopPropagation();
      abort();
    });
    dialog.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      finish(true);
    });
    signal.addEventListener('abort', abort, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus({ preventScroll: true });
  });
}

export function openCameraEnrollment({ trigger, apps, yooseeShareAccount, addCamera, listYooseeCameras, importYooseeCamera, signal, onAdded }) {
  const document = trigger.ownerDocument;
  const editor = document.createElement('dialog');
  editor.className = 'camera-name-editor';
  editor.dataset.cameraEnrollment = '';
  editor.setAttribute('aria-labelledby', 'camera-enrollment-title');
  editor.innerHTML = `
    <form class="camera-name-editor__form">
      <h2 id="camera-enrollment-title">Adicionar câmera</h2>
      <label>Aplicativo
        <select name="app" required><option value="">Selecione</option></select>
      </label>
      <label data-enrollment-common hidden>Nome da câmera
        <input name="label" type="text" maxlength="100" autocomplete="off" required disabled>
      </label>
      <fieldset data-enrollment-icsee hidden disabled>
        <label>Número de série (Cloud ID)
          <input name="cloudId" type="text" minlength="4" maxlength="64" pattern="[A-Za-z0-9\\-]{4,64}" autocapitalize="none" autocomplete="off" required>
        </label>
        <label>Usuário da câmera
          <input name="username" type="text" placeholder="admin" maxlength="64" autocapitalize="none" autocomplete="off">
        </label>
        <label>Senha da câmera
          <input name="password" type="password" maxlength="128" autocomplete="new-password" aria-describedby="camera-enrollment-password-help">
        </label>
        <small id="camera-enrollment-password-help">Deixe em branco se a câmera não tiver senha.</small>
        <label>Quantidade de canais
          <input name="channelCount" type="number" min="1" max="16" value="1" aria-describedby="camera-enrollment-channels-help" required>
        </label>
        <small id="camera-enrollment-channels-help">O cadastro verifica o primeiro canal.</small>
      </fieldset>
      <fieldset data-enrollment-yoosee hidden disabled>
        <legend>Câmeras disponíveis no Yoosee</legend>
        <p data-yoosee-list-status role="status"></p>
        <button type="button" data-yoosee-retry hidden>Tentar novamente</button>
        <div data-yoosee-choices class="camera-enrollment__choices"></div>
      </fieldset>
      <p class="camera-name-editor__error" role="alert"></p>
      <p class="camera-enrollment__status" role="status"></p>
      <div class="camera-name-editor__actions">
        <button type="button" data-enrollment-cancel>Cancelar</button>
        <button type="submit" disabled>Adicionar</button>
      </div>
    </form>`;
  const form = editor.querySelector('form');
  const app = form.elements.namedItem('app');
  const label = form.elements.namedItem('label');
  const error = editor.querySelector('[role="alert"]');
  const status = editor.querySelector('.camera-enrollment__status');
  const cancel = editor.querySelector('[data-enrollment-cancel]');
  const submit = editor.querySelector('[type="submit"]');
  const choices = editor.querySelector('[data-yoosee-choices]');
  const listStatus = editor.querySelector('[data-yoosee-list-status]');
  const retry = editor.querySelector('[data-yoosee-retry]');
  let busy = false;
  let channelCountChanged = false;
  let catalogRequest;
  let cameras = [];
  const selected = new Set();

  function renderChoices() {
    choices.replaceChildren();
    for (const camera of cameras) {
      const row = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = camera.deviceId;
      checkbox.checked = selected.has(camera.deviceId);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selected.add(camera.deviceId);
        else selected.delete(camera.deviceId);
        render();
      });
      const details = document.createElement('span');
      const name = document.createElement('strong');
      const date = document.createElement('small');
      name.textContent = camera.label;
      date.textContent = formatCameraAddedAt(camera.addedAt);
      details.append(name, date);
      row.append(checkbox, details);
      choices.append(row);
    }
  }

  async function loadYooseeCameras() {
    catalogRequest?.abort();
    const request = new AbortController();
    catalogRequest = request;
    const listSignal = request.signal;
    retry.hidden = true;
    listStatus.textContent = 'Carregando câmeras do Yoosee…';
    try {
      const available = await listYooseeCameras({ signal: listSignal });
      if (listSignal.aborted) return;
      cameras = [...available].sort(compareCameraAddedAt);
      listStatus.textContent = cameras.length ? '' : 'Nenhuma câmera do Yoosee disponível para adicionar.';
      if (!cameras.length && yooseeShareAccount) {
        listStatus.textContent += ' Para trazer outra câmera, compartilhe-a no Yoosee com ' + yooseeShareAccount + '.';
      }
      renderChoices();
    } catch {
      if (listSignal.aborted) return;
      listStatus.textContent = 'Não foi possível carregar as câmeras do Yoosee.';
      retry.hidden = false;
    }
    render();
  }

  retry.addEventListener('click', () => void loadYooseeCameras());
  form.elements.namedItem('channelCount').addEventListener('input', () => { channelCountChanged = true; });

  for (const id of apps) {
    if (id !== 'yoosee' || (listYooseeCameras && importYooseeCamera)) {
      app.add(new document.defaultView.Option(APP_NAMES[id], id));
    }
  }
  function render() {
    label.parentElement.hidden = app.value !== 'icsee';
    label.disabled = busy || label.parentElement.hidden;
    for (const id of Object.keys(APP_NAMES)) {
      const fieldset = editor.querySelector(`[data-enrollment-${id}]`);
      fieldset.hidden = id !== app.value;
      fieldset.disabled = busy || fieldset.hidden;
      for (const input of fieldset.querySelectorAll('input')) input.disabled = fieldset.disabled;
    }
    app.disabled = cancel.disabled = busy;
    submit.disabled = busy || !app.value || (app.value === 'yoosee' && !selected.size);
  }
  function close() {
    catalogRequest?.abort();
    signal.removeEventListener('abort', close);
    if (editor.open) editor.close?.();
    form.reset();
    editor.remove();
    if (!signal.aborted) trigger.focus({ preventScroll: true });
  }
  signal.addEventListener('abort', close, { once: true });
  cancel.addEventListener('click', close);
  editor.addEventListener('cancel', event => {
    event.preventDefault();
    event.stopPropagation();
    if (!busy) close();
  });
  app.addEventListener('change', () => {
    form.elements.namedItem('password').value = '';
    error.textContent = '';
    catalogRequest?.abort();
    cameras = [];
    selected.clear();
    renderChoices();
    render();
    if (app.value === 'yoosee') void loadYooseeCameras();
  });
  async function importSelectedCameras() {
    let added = 0;
    const failed = [];
    const queue = cameras.filter(camera => selected.has(camera.deviceId));
    for (const [index, camera] of queue.entries()) {
      if (signal.aborted) return;
      status.textContent = 'Adicionando câmera ' + (index + 1) + ' de ' + queue.length + '…';
      try {
        await importYooseeCamera(camera.deviceId, { signal });
        selected.delete(camera.deviceId);
        cameras = cameras.filter(item => item.deviceId !== camera.deviceId);
        added++;
      } catch {
        failed.push(camera.label);
      }
    }
    if (signal.aborted) return;
    if (added) onAdded('yoosee', added);
    if (!failed.length) {
      close();
      return;
    }
    renderChoices();
    error.textContent = 'Não foi possível adicionar ' + failed.join(', ') + '. Tente novamente.';
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !app.value) return;
    if (app.value === 'yoosee') {
      if (!selected.size) return;
      busy = true;
      error.textContent = '';
      render();
      try {
        await importSelectedCameras();
      } finally {
        busy = false;
        status.textContent = '';
        render();
      }
      return;
    }
    const fields = Object.fromEntries(new document.defaultView.FormData(form));
    const camera = {
      ...fields,
      label: fields.label.trim(),
      username: fields.username.trim() ? fields.username : 'admin',
      channelCount: Number(fields.channelCount),
    };
    if (channelCountChanged) camera.preserveChannelLayout = false;
    busy = true;
    error.textContent = '';
    status.textContent = 'Verificando a conexão com a câmera…';
    render();
    let replacing = false;
    let focusSubmit = false;
    try {
      let cameraId;
      try {
        cameraId = await addCamera(camera, { signal });
      } catch (failure) {
        if (signal.aborted || !failure?.replacementToken) throw failure;
        status.textContent = '';
        if (!await confirmCameraReplacement(document, camera.cloudId.trim(), signal) || signal.aborted) {
          focusSubmit = true;
          return;
        }
        replacing = true;
        status.textContent = 'Verificando o vídeo para substituir a câmera…';
        cameraId = await addCamera(camera, { signal, replacementToken: failure.replacementToken });
      }
      if (!signal.aborted) {
        close();
        onAdded('icsee', 1, replacing ? cameraId : undefined);
      }
    } catch (failure) {
      if (!signal.aborted) {
        error.textContent = replacing && failure?.status === 409
          ? 'O cadastro da câmera mudou. Tente novamente para confirmar a substituição.'
          : ERRORS[failure?.status] ?? 'Não foi possível concluir o cadastro. Tente novamente.';
        focusSubmit = true;
      }
    } finally {
      busy = false;
      status.textContent = '';
      render();
      if (focusSubmit && !signal.aborted) submit.focus({ preventScroll: true });
    }
  });
  document.body.append(editor);
  editor.showModal();
  app.focus();
}

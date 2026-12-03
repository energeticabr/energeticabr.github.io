const APP_NAMES = { icsee: 'iCSee', yoosee: 'Yoosee' };

const ERRORS = {
  400: 'Confira os dados informados.',
  403: 'Sua conta não tem permissão para cadastrar esta câmera.',
  409: 'Esta câmera já está cadastrada.',
  422: {
    icsee: 'Não foi possível receber vídeo do primeiro canal. Confira o número de série, o usuário e a senha da câmera.',
    yoosee: 'Não foi possível receber vídeo. Confira o ID e se a câmera está online e compartilhada com a conta Yoosee do Energético.',
  },
  429: 'Há outro cadastro em andamento. Tente novamente em instantes.',
};

export function openCameraEnrollment({ trigger, apps, yooseeShareAccount, addCamera, signal, onAdded }) {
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
          <input name="username" type="text" value="admin" maxlength="64" autocapitalize="none" autocomplete="off" required>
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
        <label>ID da câmera
          <input name="deviceId" type="text" inputmode="numeric" pattern="[0-9]{1,20}" maxlength="20" autocomplete="off" aria-describedby="camera-enrollment-yoosee-help" required>
        </label>
        <small id="camera-enrollment-yoosee-help">A câmera deve estar compartilhada com a conta Yoosee do Energético.</small>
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
  const status = editor.querySelector('[role="status"]');
  const cancel = editor.querySelector('[data-enrollment-cancel]');
  const submit = editor.querySelector('[type="submit"]');
  if (yooseeShareAccount) {
    editor.querySelector('#camera-enrollment-yoosee-help').textContent =
      `No Yoosee, compartilhe a câmera com ${yooseeShareAccount}.`;
  }
  let busy = false;

  for (const id of apps) app.add(new document.defaultView.Option(APP_NAMES[id], id));
  function render() {
    label.disabled = busy || !app.value;
    label.parentElement.hidden = !app.value;
    for (const id of Object.keys(APP_NAMES)) {
      const fieldset = editor.querySelector(`[data-enrollment-${id}]`);
      fieldset.hidden = id !== app.value;
      fieldset.disabled = busy || fieldset.hidden;
      for (const input of fieldset.querySelectorAll('input')) input.disabled = fieldset.disabled;
    }
    app.disabled = cancel.disabled = busy;
    submit.disabled = busy || !app.value;
  }
  function close() {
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
    render();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !app.value) return;
    const { app: cameraApp, ...fields } = Object.fromEntries(new document.defaultView.FormData(form));
    const camera = { ...fields, app: cameraApp, label: fields.label.trim() };
    if (cameraApp === 'icsee') camera.channelCount = Number(fields.channelCount);
    busy = true;
    error.textContent = '';
    status.textContent = 'Verificando a conexão com a câmera…';
    render();
    try {
      await addCamera(camera, { signal });
      if (!signal.aborted) {
        close();
        onAdded(cameraApp);
      }
    } catch (failure) {
      if (!signal.aborted) {
        const message = ERRORS[failure?.status];
        error.textContent = (failure?.status === 422 ? message[cameraApp] : message)
          ?? 'Não foi possível concluir o cadastro. Tente novamente.';
      }
    } finally {
      busy = false;
      status.textContent = '';
      render();
    }
  });
  document.body.append(editor);
  editor.showModal();
  app.focus();
}

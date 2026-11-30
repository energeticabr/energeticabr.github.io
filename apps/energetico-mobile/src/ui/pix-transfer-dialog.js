import { bindPixKeyInput, normalizePixKey } from './pix-key-input.js';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

const messages = {
  unauthorized: 'Seu acesso não está habilitado para transferências Pix.',
  unavailable: 'O Sicoob ainda não habilitou o envio de Pix para esta integração.',
  temporary: 'Não foi possível consultar o Sicoob agora. Tente novamente.',
  invalid: 'O Sicoob não conseguiu conferir essa chave Pix.',
  invalid_input: 'Confira a chave Pix e o valor informado.',
  duplicate_pending: 'Já existe uma transferência deste valor para o recebedor. Confira a situação antes de tentar novamente.',
  expired: 'A conferência expirou. Consulte o recebedor novamente.',
  pending: 'Pix aguardando confirmação do Sicoob. Consulte a situação. Se continuar pendente, informe o ID Pix ao banco.',
  paid: 'Pix efetivado pelo Sicoob.',
  rejected: 'O Sicoob rejeitou o Pix.',
  not_sent: 'O Pix não foi enviado ao Sicoob.',
};

export function openPixTransferDialog({ document, returnFocus, request, onClose }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'pix-transfer-dialog';
  dialog.setAttribute('aria-labelledby', 'pix-transfer-title');
  dialog.innerHTML = `
    <header><h2 id="pix-transfer-title">Efetuar transferência</h2>
      <button type="button" data-pix-close aria-label="Fechar">×</button></header>
    <p class="pix-transfer-bank">Pix imediato · Sicoob</p>
    <p role="status" data-pix-feedback></p>
    <p role="status" data-pix-availability hidden></p>
    <label data-pix-history hidden>Transferências recentes<select aria-label="Transferências recentes"></select></label>
    <section data-pix-favorites hidden aria-labelledby="pix-favorites-title">
      <h3 id="pix-favorites-title">Favoritos Pix</h3>
      <label data-pix-favorite-picker hidden>Destinatário salvo<select data-pix-favorite-select></select></label>
      <div class="pix-transfer-actions">
        <button type="button" data-pix-favorite-add>Adicionar favorito</button>
        <button type="button" data-pix-favorite-remove hidden>Remover favorito</button>
      </div>
      <form data-pix-favorite-editor hidden>
        <label>Nome<input name="favoriteName" maxlength="100" required autocomplete="off"></label>
        <label>Chave Pix do favorito<input name="favoriteKey" maxlength="77" required autocomplete="off" spellcheck="false" autocapitalize="none"></label>
        <div class="pix-transfer-actions">
          <button type="button" data-pix-favorite-cancel>Cancelar</button>
          <button type="submit" data-pix-favorite-save class="pix-transfer-primary">Salvar favorito</button>
        </div>
      </form>
      <p role="status" data-pix-favorite-feedback></p>
    </section>
    <form data-pix-transfer-form hidden>
      <label>Chave Pix<input name="pixKey" maxlength="77" required autocomplete="off" spellcheck="false" autocapitalize="none"></label>
      <label>Valor (R$)<input name="amount" inputmode="decimal" maxlength="16" required autocomplete="off" placeholder="0,00"></label>
      <button type="submit" data-pix-transfer-submit class="pix-transfer-primary">Conferir recebedor</button>
    </form>
    <section data-pix-details hidden tabindex="-1" aria-label="Dados da transferência">
      <dl>
        <dt>Recebedor</dt><dd data-pix-beneficiary></dd>
        <dt>CPF ou CNPJ</dt><dd data-pix-document></dd>
        <dt>Valor</dt><dd data-pix-amount></dd>
        <dt data-pix-id-label>ID Pix</dt><dd data-pix-id></dd>
      </dl>
      <div class="pix-transfer-actions">
        <button type="button" data-pix-back hidden>Editar</button>
        <button type="button" data-pix-confirm class="pix-transfer-primary" hidden>Confirmar transferência</button>
        <button type="button" data-pix-status class="pix-transfer-primary" hidden>Consultar situação</button>
        <button type="button" data-pix-new hidden>Nova transferência</button>
      </div>
    </section>
    <button type="button" data-pix-retry hidden>Tentar novamente</button>`;
  const select = selector => dialog.querySelector(selector);
  const form = select('[data-pix-transfer-form]');
  const key = select('[name="pixKey"]');
  const amount = select('[name="amount"]');
  const feedback = select('[data-pix-feedback]');
  const availability = select('[data-pix-availability]');
  const history = select('[data-pix-history]');
  const historySelect = select('[data-pix-history] select');
  const details = select('[data-pix-details]');
  const confirm = select('[data-pix-confirm]');
  const back = select('[data-pix-back]');
  const status = select('[data-pix-status]');
  const newTransfer = select('[data-pix-new]');
  const retry = select('[data-pix-retry]');
  const favoritePanel = select('[data-pix-favorites]');
  const favoritePicker = select('[data-pix-favorite-select]');
  const favoriteEditor = select('[data-pix-favorite-editor]');
  const favoriteName = select('[name="favoriteName"]');
  const favoriteKey = select('[name="favoriteKey"]');
  const favoriteAdd = select('[data-pix-favorite-add]');
  const favoriteRemove = select('[data-pix-favorite-remove]');
  const favoriteFeedback = select('[data-pix-favorite-feedback]');
  const transferKeyInput = bindPixKeyInput(key);
  const favoriteKeyInput = bindPixKeyInput(favoriteKey);
  const abort = new AbortController();
  let busy = false;
  let current;
  let available = false;
  const recent = new Map();
  const favorites = new Map();

  function option(value, label) {
    const item = document.createElement('option');
    item.value = value;
    item.textContent = label;
    return item;
  }

  function renderFavorites(entries, selectedId = favoritePicker.value) {
    favorites.clear();
    for (const entry of entries) favorites.set(entry.id, entry);
    favoritePicker.replaceChildren(option('', 'Selecionar favorito'), ...entries.map(entry =>
      option(entry.id, entry.name + ' · …' + entry.pixKey.slice(-4))));
    favoritePicker.value = favorites.has(selectedId) ? selectedId : '';
    select('[data-pix-favorite-picker]').hidden = !favorites.size;
    favoriteRemove.hidden = !favoritePicker.value;
  }

  function closeFavoriteEditor() {
    favoriteEditor.reset();
    favoriteKeyInput.set('');
    favoriteEditor.hidden = true;
    favoriteAdd.hidden = false;
  }

  function renderHistory() {
    history.hidden = !recent.size || (recent.size === 1 && recent.has(current?.id) && current.status !== 'review');
    historySelect.replaceChildren(option('', 'Selecionar'),
      ...[...recent.values()].map(entry => option(entry.id, entry.beneficiary + ' · ' + money.format(entry.amountCents / 100))));
    historySelect.value = recent.has(current?.id) ? current.id : '';
  }

  function showForm(reset = false) {
    if (reset) {
      form.reset();
      transferKeyInput.set('');
      favoritePicker.value = '';
      favoriteRemove.hidden = true;
    }
    current = null;
    renderHistory();
    details.hidden = true;
    form.hidden = false;
    feedback.textContent = '';
    key.focus();
  }

  function showTransfer(transfer) {
    current = { ...current, ...transfer };
    details.hidden = false;
    form.hidden = true;
    select('[data-pix-beneficiary]').textContent = current.beneficiary;
    select('[data-pix-document]').textContent = current.document;
    select('[data-pix-amount]').textContent = money.format(current.amountCents / 100);
    const endToEndId = current.status === 'review' ? '' : current.endToEndId;
    select('[data-pix-id]').textContent = endToEndId || '';
    select('[data-pix-id]').hidden = select('[data-pix-id-label]').hidden = !endToEndId;
    feedback.textContent = current.status === 'review' ? 'Confira os dados antes de confirmar.' : messages[current.status];
    back.hidden = confirm.hidden = current.status !== 'review';
    status.hidden = current.status !== 'pending';
    newTransfer.hidden = !available || current.status === 'review';
    if (current.id && ['pending', 'paid', 'rejected', 'not_sent'].includes(current.status)) recent.set(current.id, current);
    renderHistory();
  }

  async function run(operation, payload, loadingText, apply, onError) {
    if (busy || abort.signal.aborted) return;
    busy = true;
    const isFavoriteAction = operation.startsWith('favorite_');
    if (!isFavoriteAction) retry.hidden = true;
    const controls = [...dialog.querySelectorAll('input, select, button:not([data-pix-close])')];
    controls.forEach(element => { element.disabled = true; });
    (isFavoriteAction ? favoriteFeedback : feedback).textContent = loadingText;
    try {
      const result = await request(operation, payload, { signal: abort.signal });
      if (!abort.signal.aborted) apply(result);
    } catch {
      if (!abort.signal.aborted) onError();
    } finally {
      busy = false;
      controls.forEach(element => { element.disabled = false; });
      if (!abort.signal.aborted) {
        const action = [status, newTransfer, retry].find(button => !button.hidden);
        if (isFavoriteAction) {
          (!favoriteEditor.hidden ? favoriteName : favorites.size ? favoritePicker : favoriteAdd).focus();
        } else {
          const focusTarget = current?.status === 'review' ? details
            : action || (!form.hidden && select('[data-pix-transfer-submit]')) || select('[data-pix-close]');
          focusTarget.focus();
        }
      }
    }
  }

  function list() {
    return run('list', {}, 'Verificando a conexão com o Sicoob…', result => {
      available = result.status === 'available';
      current = null;
      favoritePanel.hidden = !Array.isArray(result.favorites);
      if (!favoritePanel.hidden) renderFavorites(result.favorites);
      recent.clear();
      for (const entry of result.entries || []) recent.set(entry.id, entry);
      availability.hidden = available || !recent.size;
      availability.textContent = messages[result.status] || messages.temporary;
      if (recent.size) showTransfer(recent.values().next().value);
      else if (available) showForm();
      else feedback.textContent = messages[result.status] || messages.temporary;
      retry.hidden = result.status !== 'temporary';
    }, () => { feedback.textContent = messages.temporary; retry.hidden = false; });
  }

  favoritePicker.addEventListener('change', () => {
    favoriteFeedback.textContent = '';
    const favorite = favorites.get(favoritePicker.value);
    favoriteRemove.hidden = !favorite;
    if (!favorite || !available) return;
    if (form.hidden) showForm(true);
    favoritePicker.value = favorite.id;
    favoriteRemove.hidden = false;
    transferKeyInput.set(favorite.pixKey);
    amount.focus();
  });
  function syncSelectedFavorite(event) {
    if (event.isComposing) return;
    const favorite = favorites.get(favoritePicker.value);
    if (favorite && normalizePixKey(favorite.pixKey) === transferKeyInput.read()) return;
    favoritePicker.value = '';
    favoriteRemove.hidden = true;
  }
  key.addEventListener('input', syncSelectedFavorite);
  key.addEventListener('compositionend', syncSelectedFavorite);
  favoriteAdd.addEventListener('click', () => {
    favoriteFeedback.textContent = '';
    favoriteKeyInput.set(transferKeyInput.read());
    favoriteName.value = current?.status === 'review' ? current.beneficiary : '';
    favoriteEditor.hidden = false;
    favoriteAdd.hidden = true;
    favoriteName.focus();
  });
  select('[data-pix-favorite-cancel]').addEventListener('click', () => {
    closeFavoriteEditor();
    favoriteFeedback.textContent = '';
    favoriteAdd.focus();
  });
  favoriteEditor.addEventListener('submit', event => {
    event.preventDefault();
    const name = favoriteName.value.trim();
    const pixKey = favoriteKeyInput.read();
    const error = () => { favoriteFeedback.textContent = 'Não foi possível salvar o favorito. Tente novamente.'; };
    void run('favorite_save', { name, pixKey }, 'Salvando favorito…', result => {
      if (result.status === 'invalid_input') {
        favoriteFeedback.textContent = 'Confira o nome e a chave Pix do favorito.';
      } else if (result.status === 'saved') {
        renderFavorites(result.favorites);
        closeFavoriteEditor();
        favoriteFeedback.textContent = 'Favorito salvo.';
      } else error();
    }, error);
  });
  favoriteRemove.addEventListener('click', () => {
    const favorite = favorites.get(favoritePicker.value);
    if (!favorite) return;
    const error = () => { favoriteFeedback.textContent = 'Não foi possível remover o favorito. Tente novamente.'; };
    void run('favorite_remove', { id: favorite.id }, 'Removendo favorito…', result => {
      if (result.status === 'removed') {
        renderFavorites(result.favorites, '');
        favoriteFeedback.textContent = 'Favorito removido.';
      } else error();
    }, error);
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const pixKey = transferKeyInput.read();
    const value = /^(\d{1,13})(?:[,.](\d{1,2}))?$/.exec(amount.value.trim());
    const amountCents = value ? Number(value[1]) * 100 + Number((value[2] || '').padEnd(2, '0')) : 0;
    if (!pixKey || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
      feedback.textContent = 'Informe uma chave Pix e um valor maior que zero.';
      return;
    }
    void run('quote', { pixKey, amountCents }, 'Consultando o recebedor no Sicoob…', result => {
      if (['review', 'pending'].includes(result.status)) { current = null; showTransfer(result); }
      else feedback.textContent = messages[result.status] || messages.temporary;
    }, () => { feedback.textContent = messages.temporary; });
  });

  confirm.addEventListener('click', () => {
    if (current?.status !== 'review') return;
    void run('confirm', { id: current.id }, 'Enviando Pix ao Sicoob…', showTransfer, () => showTransfer({ status: 'pending' }));
  });
  status.addEventListener('click', () => {
    void run('status', { id: current.id }, 'Consultando situação no Sicoob…', showTransfer, () => showTransfer({ status: 'pending' }));
  });
  back.addEventListener('click', () => showForm());
  newTransfer.addEventListener('click', () => showForm(true));
  historySelect.addEventListener('change', () => {
    const transfer = recent.get(historySelect.value);
    if (transfer) { current = null; showTransfer(transfer); }
  });
  retry.addEventListener('click', list);
  select('[data-pix-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    abort.abort();
    dialog.remove();
    if (returnFocus?.isConnected) returnFocus.focus();
    onClose?.();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  void list();
  return dialog;
}

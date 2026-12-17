export function createRhidPreviewSignatureStore(indexedDB = globalThis.indexedDB) {
  const memory = new Map();
  let database;
  const key = (account, row) => [account, row.month, String(row.id)];
  const open = () => database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('energetico-rhid-preview-signatures', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('signatures');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  async function loadMonth(account, month) {
    const prefix = [account, month];
    if (!indexedDB) {
      return [...memory.values()].filter(entry => entry.account === account && entry.month === month).map(entry => entry.copy);
    }
    const db = await open();
    return new Promise((resolve, reject) => {
      const range = IDBKeyRange.bound(prefix, [...prefix, []]);
      const request = db.transaction('signatures').objectStore('signatures').getAll(range);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function write(account, row, copy, { signal } = {}) {
    const id = key(account, row);
    const expected = row.signedCopy?.revision;
    const removing = copy === null;
    const conflict = new Error('A assinatura foi atualizada em outra janela. Reabra a galeria RHID.');
    signal?.throwIfAborted();
    if (!indexedDB) {
      const memoryKey = JSON.stringify(id);
      if (memory.get(memoryKey)?.copy.revision !== expected) throw conflict;
      if (removing) memory.delete(memoryKey);
      else memory.set(memoryKey, { account, month: row.month, copy });
      return;
    }
    const db = await open();
    signal?.throwIfAborted();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('signatures', 'readwrite');
      const store = tx.objectStore('signatures');
      const request = store.get(id);
      const cancel = () => tx.abort();
      let stale = false;
      signal?.addEventListener('abort', cancel, { once: true });
      request.onsuccess = () => {
        stale = request.result?.revision !== expected;
        if (stale) tx.abort();
        else if (removing) store.delete(id);
        else store.put(copy, id);
      };
      tx.oncomplete = () => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      };
      tx.onabort = () => {
        signal?.removeEventListener('abort', cancel);
        reject(signal?.reason || (stale ? conflict : tx.error || new Error(removing
          ? 'Não foi possível deletar o documento assinado.'
          : 'Não foi possível guardar a assinatura da prévia.')));
      };
    });
  }

  async function remove(account, row, options) {
    if (!row.signedCopy?.revision) throw new Error('O documento assinado não está disponível para exclusão.');
    await write(account, row, null, options);
  }

  return { loadMonth, save: write, remove };
}

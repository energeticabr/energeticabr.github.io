// The app submits using the signed-in Microsoft account. Power Automate owns processing.
export const DEPRECIATION_REQUEST_LIST = 'c482b5f9-b7da-4c4d-9990-91b429a345d5';
export const DEPRECIATION_REQUEST_TITLE = 'SOLICITADA';

const receipts = new Map([['CONCLUIDA', 'completed'], ['SEM_ITENS', 'empty'], ['FALHOU', 'failed']]);
const REQUEST_RECHECK_WINDOW = 30 * 60 * 1000;

function wait(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, milliseconds);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

export function createAssetDepreciationSync({ repository, assertSession, pollInterval = 5000, maxWait = 180000 }) {
  let request;
  return async function syncDepreciation({ signal } = {}) {
    const checkSession = () => {
      signal?.throwIfAborted();
      assertSession?.();
    };
    checkSession();
    if (request && Date.now() - request.startedAt >= REQUEST_RECHECK_WINDOW) {
      const previous = await repository.getItem('personal', DEPRECIATION_REQUEST_LIST, request.id,
        '$expand=fields', { restrictedFields: ['Title'], signal });
      checkSession();
      request = null;
      const result = receipts.get(previous?.fields?.Title);
      if (result) return result;
    }
    if (!request) {
      const item = await repository.createItem('personal', DEPRECIATION_REQUEST_LIST,
        { Title: DEPRECIATION_REQUEST_TITLE }, { signal });
      if (!/^[1-9]\d*$/.test(String(item?.id))) throw new Error('Solicitação sem número de confirmação.');
      request = { id: String(item.id), startedAt: Date.now() };
    }

    const deadline = Date.now() + maxWait;
    while (true) {
      checkSession();
      const item = await repository.getItem('personal', DEPRECIATION_REQUEST_LIST, request.id,
        '$expand=fields', { restrictedFields: ['Title'], signal });
      checkSession();
      const result = receipts.get(item?.fields?.Title);
      if (result) {
        request = null;
        return result;
      }
      if (Date.now() >= deadline) return 'pending';
      await wait(Math.min(pollInterval, Math.max(0, deadline - Date.now())), signal);
    }
  };
}

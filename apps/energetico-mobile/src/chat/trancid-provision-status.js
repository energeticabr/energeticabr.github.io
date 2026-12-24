import { SHAREPOINT_SITES } from '../../../../portal/config.js';
import { createGraphClient } from '../../../../portal/data/graph-client.js';
import { createSharePointRepository } from '../../../../portal/data/sharepoint-repository.js';

/** Read the current parent markers before offering a Trancid registration. */
export function createTrancidProvisionStatus({ tokenProvider }) {
  const repository = createSharePointRepository(createGraphClient(tokenProvider), SHAREPOINT_SITES);
  return async function readProvisionStates(orders, { signal } = {}) {
    signal?.throwIfAborted();
    const list = await repository.resolveList('personal', ['DESCRITIVOPROVISAO'], { signal });
    if (list?.status !== 'resolved' || !list.id) throw new Error('Não foi possível consultar os descritivos provisão.');
    const items = await repository.getItems('personal', list.id,
      '$select=id&$expand=fields($select=FOLHAOPERACAO,STATUS)', { signal });
    signal?.throwIfAborted();
    const parents = new Map();
    for (const item of items) {
      const marker = item.fields?.FOLHAOPERACAO;
      if (typeof marker === 'string' && /^trancid:\d+$/.test(marker)) {
        if (parents.has(marker)) throw new Error('Há descritivos duplicados para um pedido Trancid.');
        parents.set(marker, item.fields.STATUS || 'CREATED');
      }
    }
    return Object.fromEntries(orders.map(({ orderCode }) => {
      const status = parents.get(`trancid:${orderCode}`);
      return [orderCode, status ? (status === 'EM CADASTRO' ? 'resume' : 'created') : 'available'];
    }));
  };
}

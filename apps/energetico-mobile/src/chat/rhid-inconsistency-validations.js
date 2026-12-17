import { SHAREPOINT_SITES } from '../../../../portal/config.js';
import { createGraphClient } from '../../../../portal/data/graph-client.js';
import { createSharePointRepository } from '../../../../portal/data/sharepoint-repository.js';
import { isValidRhidReportDate } from './rhid-attendance-table.js';

const listName = 'RHID INCONSISTENCIAS VALIDADAS';
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const keyPattern = /^[0-9a-f]{64}$/;

export function createRhidInconsistencyValidations({ tokenProvider, repository } = {}) {
  const repo = repository ?? createSharePointRepository(createGraphClient(tokenProvider), SHAREPOINT_SITES);

  async function resolveList(signal) {
    const list = await repo.resolveList('personal', [listName], { signal });
    if (list?.status !== 'resolved' || !list.id) throw new Error('Registro de validações RHID indisponível.');
    return list.id;
  }

  async function loadMonth(month, { signal } = {}) {
    if (!monthPattern.test(month)) throw new Error('Competência RHID inválida.');
    const listId = await resolveList(signal);
    const rows = await repo.getItems('personal', listId,
      `$expand=fields($select=CHAVE)&$filter=fields/COMPETENCIA eq '${month}'&$top=100`, { signal });
    return new Set(rows.map(row => row.fields?.CHAVE).filter(key => keyPattern.test(key)));
  }

  async function save({ key, date, name }, { signal } = {}) {
    if (!keyPattern.test(key) || !isValidRhidReportDate(date)) throw new Error('Inconsistência RHID inválida.');
    const month = date.slice(0, 7);
    const listId = await resolveList(signal);
    try {
      const created = await repo.createItem('personal', listId, {
        Title: `${date} · ${name}`.slice(0, 255),
        CHAVE: key,
        COMPETENCIA: month,
      }, { signal });
      if (!created?.id) throw new Error('O SharePoint não confirmou a validação RHID.');
    } catch (error) {
      signal?.throwIfAborted();
      // The unique key makes retries safe if a second operator saved or the response was lost.
      const existing = await repo.getItems('personal', listId,
        `$expand=fields($select=CHAVE,COMPETENCIA)&$filter=fields/CHAVE eq '${key}'`, { signal });
      if (!existing.some(row => row.fields?.CHAVE === key && row.fields.COMPETENCIA === month)) throw error;
    }
  }

  return { loadMonth, save };
}

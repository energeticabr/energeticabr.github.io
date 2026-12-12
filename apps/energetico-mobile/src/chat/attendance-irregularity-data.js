import { SHAREPOINT_SITES } from '../../../../portal/config.js';
import { createGraphClient } from '../../../../portal/data/graph-client.js';
import { createSharePointRepository } from '../../../../portal/data/sharepoint-repository.js';
import { createSharePointAttachmentTransport } from '../../../../portal/data/attachments.js';
import { isValidRhidReportDate, shiftRhidReportDate } from './rhid-attendance-table.js';
import { isAttendanceHolidayReason } from './attendance-irregularity.js';

function recordDate(value) {
  const raw = String(value ?? '').trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|[T ]\d{2}:\d{2})/.exec(raw);
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  return iso?.[1] || (br ? `${br[3]}-${br[2]}-${br[1]}` : '');
}

function attendanceRepository(repository, tokenProvider) {
  if (repository) return repository;
  if (typeof tokenProvider !== 'function') throw new Error('A sessão Microsoft é necessária para acessar a presença.');
  const transport = createSharePointAttachmentTransport({ tokenProvider, allowedSites: Object.values(SHAREPOINT_SITES), fetch: globalThis.fetch });
  return createSharePointRepository(createGraphClient(tokenProvider, { fetch: globalThis.fetch }), SHAREPOINT_SITES, { attachmentTransport: transport });
}

/** Keep discovery/schema caches within one guarded auth session, never cache item data or ETags. */
export function createAttendanceIrregularityData({ repository, tokenProvider, assertSession = () => {} } = {}) {
  let source;
  const access = () => {
    assertSession();
    return source ||= attendanceRepository(repository, tokenProvider);
  };
  const run = async (operation, input) => {
    const current = access();
    try { return await operation({ ...input, repository: current, assertSession }); }
    catch (error) {
      if (source === current) source = undefined;
      throw error;
    }
  };
  return {
    read: input => run(readAttendanceIrregularity, input),
    save: input => run(saveAttendanceIrregularity, input),
    listUnjustified: input => run(listUnjustifiedAttendance, input),
    remove: input => run(deletePendingAttendance, input),
  };
}

function missingAttendanceItem(error) {
  return error?.status === 404 && error?.code === 'itemNotFound';
}

async function attendanceItem(repository, id, date, { allowMissing = false } = {}) {
  const recordId = String(id ?? '').trim();
  if (!/^\d+$/.test(recordId) || !isValidRhidReportDate(date)) throw new Error('Registro ou data da presença inválidos.');
  const list = await repository.resolveList('personal', ['DESCRITIVOPRESENCA']);
  if (list.status !== 'resolved' || !list.id) throw new Error('A lista DESCRITIVOPRESENCA não está disponível.');
  const item = await repository.getItem('personal', list.id, recordId, '$expand=fields').catch(error => {
    if (allowMissing && missingAttendanceItem(error)) return null;
    throw error;
  });
  if (item === null && allowMissing) return null;
  if (String(item?.id) !== recordId || recordDate(item?.fields?.DATA) !== date) {
    throw new Error('A data do registro mudou. Atualize as presenças antes de prosseguir.');
  }
  return { listId: list.id, item, recordId };
}

function supplierName(value) {
  return String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR');
}

function pendingWithoutReason(fields) {
  return String(fields?.PRESENCA ?? '').trim().toUpperCase() === 'PENDENTE'
    && !String(fields?.IRREGULARIDADES ?? '').trim();
}

export async function listUnjustifiedAttendance({ repository, assertSession = () => {}, date } = {}) {
  if (!isValidRhidReportDate(date)) throw new Error('Data da presença inválida.');
  const list = await repository.resolveList('personal', ['DESCRITIVOPRESENCA']);
  assertSession();
  if (list.status !== 'resolved' || !list.id) throw new Error('A lista DESCRITIVOPRESENCA não está disponível.');
  const query = new URLSearchParams({
    $expand: 'fields($select=DATA,FORNECEDOR,PRESENCA,IRREGULARIDADES)',
    $filter: `fields/DATA ge '${date}T00:00:00Z' and fields/DATA lt '${shiftRhidReportDate(date, 1)}T00:00:00Z'`,
    $top: '100',
  }).toString();
  const records = new Map();
  const cursors = new Set();
  let cursor;
  for (let pageNumber = 1; pageNumber <= 100; pageNumber += 1) {
    const page = await repository.getItemsPage('personal', list.id, query, {
      pageNumber, cursor, headers: { Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' },
    });
    assertSession();
    if (!Array.isArray(page?.items) || typeof page.hasMore !== 'boolean' || page.hasMore !== Boolean(page.nextLink)) {
      throw new Error('A consulta de presenças retornou uma página incompleta.');
    }
    for (const { id, fields } of page.items) {
      const name = supplierName(fields?.FORNECEDOR);
      if (/^[1-9]\d*$/.test(id) && name && recordDate(fields?.DATA) === date && pendingWithoutReason(fields)) {
        records.set(String(id), { id: String(id), name, date });
      }
    }
    if (!page.hasMore) return [...records.values()];
    cursor = page.nextLink;
    if (!cursor || cursors.has(cursor)) throw new Error('Não foi possível percorrer todas as presenças da data.');
    cursors.add(cursor);
  }
  throw new Error('Não foi possível percorrer todas as presenças da data.');
}

async function deletePendingAttendance({ repository, assertSession, id, date, name }) {
  const expectedName = supplierName(name);
  if (!expectedName) throw new Error('Não foi possível identificar o fornecedor.');
  const record = await attendanceItem(repository, id, date, { allowMissing: true });
  assertSession();
  if (!record) return;
  const { listId, item, recordId } = record;
  if (supplierName(item.fields?.FORNECEDOR) !== expectedName) {
    throw new Error('O fornecedor do registro mudou. Atualize as presenças antes de prosseguir.');
  }
  if (String(item.fields?.PRESENCA ?? '').trim().toUpperCase() !== 'PENDENTE') {
    throw new Error('Esta presença não está mais pendente. Atualize a lista antes de prosseguir.');
  }
  const eTag = item.eTag || item['@odata.etag'] || item['odata.etag'];
  if (typeof eTag !== 'string' || !/^(?:W\/)?"[^"\r\n]+"$/.test(eTag) || /^(?:W\/)?"\*"$/.test(eTag)) {
    throw new Error('Não foi possível confirmar a versão do registro.');
  }
  try {
    await repository.deleteItem('personal', listId, recordId, { eTag });
  } catch (error) {
    if (!missingAttendanceItem(error)) throw error;
  }
  assertSession();
}

/** Read the saved note for this exact presence and date, including after an app reload. */
export async function readAttendanceIrregularity({ repository, tokenProvider, assertSession = () => {}, id, date } = {}) {
  const { item } = await attendanceItem(attendanceRepository(repository, tokenProvider), id, date);
  assertSession();
  return String(item.fields?.IRREGULARIDADES ?? '').trim();
}

/** Save the note and any explicit holiday absence atomically using the current version. */
export async function saveAttendanceIrregularity({ repository, tokenProvider, assertSession = () => {}, id, date, explanation, pendingSupplier } = {}) {
  const recordId = String(id ?? '').trim();
  const note = String(explanation ?? '').trim();
  if (!/^\d+$/.test(recordId) || !isValidRhidReportDate(date)) throw new Error('Registro ou data da presença inválidos.');
  if (!note || note.length > 4000) throw new Error('Digite uma justificativa de até 4.000 caracteres.');
  repository = attendanceRepository(repository, tokenProvider);
  const list = await repository.resolveList('personal', ['DESCRITIVOPRESENCA']);
  if (list.status !== 'resolved' || !list.id) throw new Error('A lista DESCRITIVOPRESENCA não está disponível.');
  const [columns, item] = await Promise.all([
    repository.getColumns('personal', list.id),
    repository.getItem('personal', list.id, recordId, '$expand=fields').catch(error => {
      if (pendingSupplier && missingAttendanceItem(error)) return null;
      throw error;
    }),
  ]);
  const column = columns.find(item => item.name === 'IRREGULARIDADES');
  if (!column?.text?.allowMultipleLines || column.readOnly) throw new Error('A coluna IRREGULARIDADES não está disponível como texto multilinha.');
  assertSession();
  const holiday = isAttendanceHolidayReason(note);
  const fields = { IRREGULARIDADES: note, ...(holiday ? { PRESENCA: 'AUSENTE', MOTIVACAO: 'FERIADO' } : {}) };
  const result = { id: recordId, date, ...(holiday ? { presence: 'AUSENTE' } : {}) };
  if (pendingSupplier) {
    const current = item?.fields;
    const skipped = { id: recordId, date, skipped: true };
    if (String(item?.id) !== recordId || recordDate(current?.DATA) !== date
      || supplierName(current?.FORNECEDOR) !== supplierName(pendingSupplier)) return skipped;
    if (Object.entries(fields).every(([field, value]) => current?.[field] === value)) return result;
    if (!pendingWithoutReason(current)) return skipped;
  }
  if (String(item?.id) !== recordId || recordDate(item?.fields?.DATA) !== date) {
    throw new Error('A data do registro mudou. Atualize as presenças antes de prosseguir.');
  }
  const eTag = item.eTag || item['@odata.etag'] || item['odata.etag'];
  if (!eTag || eTag === '*') throw new Error('Não foi possível confirmar a versão do registro.');
  if (holiday && String(item.fields?.PRESENCA ?? '').trim().toUpperCase() !== 'PENDENTE') {
    if (Object.entries(fields).every(([field, value]) => item.fields?.[field] === value)) {
      return result;
    }
    throw new Error('Esta presença não está mais pendente. Atualize a lista antes de prosseguir.');
  }
  await repository.updateItem('personal', list.id, recordId, fields, { eTag });
  assertSession();
  return result;
}

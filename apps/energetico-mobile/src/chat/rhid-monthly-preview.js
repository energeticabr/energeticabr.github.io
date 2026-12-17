import { portalConfig } from '../../../../portal/config.js';
import { buildRhidMonthlyReport, rhidNameKey } from './rhid-monthly-model.js';

const saoPauloDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function rhidDecemberPreviewDate(account, now = new Date()) {
  const email = String(account?.username || account?.email || '').trim().toLowerCase();
  if (email !== portalConfig.superAdminEmail) return '';
  const date = saoPauloDate.format(now);
  return date.startsWith('2026-12-') ? date : '';
}

export function createRhidMonthlyPreviewData({ endDate, loadSuppliers, loadAttendance, loadLogo, signatures, account }) {
  function checkSnapshot(month, snapshot) {
    if (snapshot?.month !== month || !Array.isArray(snapshot.rows) || !Array.isArray(snapshot.presentDates)
      || snapshot.partial || snapshot.truncated || snapshot.error || snapshot.aborted) {
      throw new Error('Consulta mensal RHID inválida ou incompleta.');
    }
    return snapshot;
  }

  const reportFor = (row, lastDate = endDate) => buildRhidMonthlyReport({
    month: row.month, supplier: row.supplier, snapshot: row.snapshot, endDate: lastDate,
  });
  const dayValues = day => JSON.stringify([day.slots, day.total, day.recorded, day.adjusted, day.unclassifiedPunches]);

  function updateRow(row, snapshot, signedCopy = row.signedCopy) {
    row = { ...row, snapshot, signed: Boolean(signedCopy), signedCopy,
      changedDates: [], changedSupplier: false, comparisonUnavailable: false };
    if (!signedCopy) return row;
    try {
      const { report } = signedCopy;
      const latest = reportFor(row, report.endDate);
      row.changedDates = report.days.filter((day, index) => dayValues(day) !== dayValues(latest.days[index])).map(day => day.date);
      row.changedSupplier = latest.supplier.name !== report.supplier.name;
    } catch {
      row.comparisonUnavailable = true;
    }
    return row;
  }

  function updateRows(rows, snapshot) {
    return rows.map(row => updateRow(row, checkSnapshot(row.month, snapshot)));
  }

  async function loadMonth(month, { signal } = {}) {
    const [suppliers, result, copies] = await Promise.all([
      loadSuppliers({ signal }), loadAttendance(month, { signal }), signatures.loadMonth(account, month),
    ]);
    signal?.throwIfAborted();
    const snapshot = checkSnapshot(month, result);
    const names = new Set(snapshot.rows
      .filter(row => {
        const date = String(row?.DATA_REFERENCIA ?? '').slice(0, 10);
        return date.startsWith(`${month}-`) && date <= endDate;
      })
      .map(row => rhidNameKey(row?.NOME_COLABORADOR)));
    const saved = new Map(copies.map(copy => [copy.report.supplier.id, copy]));
    const directory = new Map(suppliers.map(supplier => [String(supplier.id), supplier]));
    for (const [id, copy] of saved) {
      if (!directory.has(id)) directory.set(id, copy.report.supplier);
    }
    return [...directory].filter(([id, supplier]) => saved.has(id) || names.has(rhidNameKey(supplier.name)))
      .map(([id, supplier]) => updateRow({ id, month, supplier, original: true }, snapshot, saved.get(id)))
      .sort((a, b) => a.supplier.name.localeCompare(b.supplier.name, 'pt-BR'));
  }

  async function renderReports(reports, { signal } = {}) {
    signal?.throwIfAborted();
    const [{ buildRhidMonthlyPdf }, logoBytes] = await Promise.all([
      import('./rhid-monthly-pdf.js'), loadLogo({ signal }),
    ]);
    signal?.throwIfAborted();
    return buildRhidMonthlyPdf(reports, { logoBytes });
  }

  async function openUnsigned(row, { signal, reload = false } = {}) {
    if (reload) {
      const snapshot = checkSnapshot(row.month, await loadAttendance(row.month, { signal }));
      signal?.throwIfAborted();
      row = updateRow(row, snapshot);
    }
    const report = reportFor(row);
    const blob = await renderReports([report], { signal });
    signal?.throwIfAborted();
    return { blob, report, row };
  }

  async function saveSigned(row, blob, report, page, { signal } = {}) {
    const copy = { blob, report, page, revision: globalThis.crypto.randomUUID() };
    await signatures.save(account, row, copy, { signal });
    return updateRow(row, row.snapshot, copy);
  }

  async function deleteSigned(row, { signal } = {}) {
    await signatures.remove(account, row, { signal });
    return updateRow(row, row.snapshot, null);
  }

  async function downloadExistingPdfs(rows, { signal } = {}) {
    if (!rows.some(row => row.signed)) return renderReports(rows.map(row => reportFor(row)), { signal });
    const { PDFDocument } = await import('pdf-lib');
    const combined = await PDFDocument.create();
    for (const row of rows) {
      signal?.throwIfAborted();
      const blob = row.signedCopy?.blob ?? (await openUnsigned(row, { signal })).blob;
      const source = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false });
      const pages = await combined.copyPages(source, source.getPageIndices());
      for (const page of pages) combined.addPage(page);
    }
    signal?.throwIfAborted();
    return new Blob([await combined.save()], { type: 'application/pdf' });
  }

  return {
    loadMonth,
    updateRows,
    openUnsigned,
    saveSigned,
    deleteSigned,
    downloadExistingPdfs,
  };
}

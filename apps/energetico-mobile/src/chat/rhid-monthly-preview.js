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

export function createRhidMonthlyPreviewData({ endDate, loadSuppliers, loadAttendance, loadLogo }) {
  async function loadMonth(month, { signal } = {}) {
    const [suppliers, snapshot] = await Promise.all([loadSuppliers({ signal }), loadAttendance(month, { signal })]);
    signal?.throwIfAborted();
    if (snapshot?.month !== month || !Array.isArray(snapshot.rows) || !Array.isArray(snapshot.presentDates)
      || snapshot.partial || snapshot.truncated || snapshot.error || snapshot.aborted) {
      throw new Error('Consulta mensal RHID inválida ou incompleta.');
    }
    const names = new Set(snapshot.rows
      .filter(row => {
        const date = String(row?.DATA_REFERENCIA ?? '').slice(0, 10);
        return date.startsWith(`${month}-`) && date <= endDate;
      })
      .map(row => rhidNameKey(row?.NOME_COLABORADOR)));
    return suppliers.filter(supplier => names.has(rhidNameKey(supplier.name))).map(supplier => ({
      id: supplier.id, month, supplier, original: true, signed: false, snapshot,
    }));
  }

  async function downloadExistingPdfs(rows, { signal } = {}) {
    signal?.throwIfAborted();
    const reports = rows.map(({ month, supplier, snapshot }) => buildRhidMonthlyReport({ month, supplier, snapshot, endDate }));
    const [{ buildRhidMonthlyPdf }, logoBytes] = await Promise.all([
      import('./rhid-monthly-pdf.js'), loadLogo({ signal }),
    ]);
    signal?.throwIfAborted();
    return buildRhidMonthlyPdf(reports, { logoBytes });
  }

  return {
    loadMonth,
    downloadOriginal: (row, options) => downloadExistingPdfs([row], options),
    downloadExistingPdfs,
  };
}

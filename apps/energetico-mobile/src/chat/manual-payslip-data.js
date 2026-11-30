import { createSupplierPayrollData } from './supplier-payroll-data.js';
import { payrollKey, payrollTaxType } from './supplier-payroll.js';
import { weeklyPayslipLines, WEEKLY_PAYSLIP_RUBRICS } from './weekly-payslip-lines.js';
import { payrollGalleryDay } from './payroll-gallery-filters.js';
import { payrollProvisionId, payrollProvisionTitle } from './payroll-provision-source.js';
import { isPayrollAllocation, readPayrollAllocation } from './payroll-pending-allocation.js';

const rubricFor = value => WEEKLY_PAYSLIP_RUBRICS.find(({ label, payrollType }) =>
  [label, payrollType].some(name => payrollKey(name) === payrollKey(value)))?.id || '';

export function createManualPayslipData({ repository, assertSession, loadHoleriteLogo, loadPaidLaunches,
  readPayrollSource, payroll = createSupplierPayrollData({ repository, assertSession, loadHoleriteLogo }),
}) {
  let catalog, rowsRequest;
  async function loadSuppliers({ signal } = {}) {
    const { suppliers, sheets } = await payroll.loadPayslipCatalog({ signal });
    signal?.throwIfAborted();
    const byName = new Map();
    for (const supplier of suppliers) {
      const name = payrollKey(supplier.label);
      const matches = byName.get(name) ?? [];
      matches.push(supplier);
      byName.set(name, matches);
    }
    const grouped = new Map();
    for (const sheet of sheets) {
      const name = payrollKey(sheet.supplier);
      if (!name || payrollTaxType(sheet.supplier)) continue;
      if (!grouped.has(name)) grouped.set(name, { label: sheet.supplier, sheetIds: new Set() });
      grouped.get(name).sheetIds.add(sheet.id);
    }
    const entries = [...grouped].map(([name, group]) => {
      const matches = byName.get(name) ?? [];
      const supplier = matches.length === 1 ? matches[0] : null;
      const unavailable = !supplier ? 'Confira o cadastro de fornecedor vinculado à folha.'
        : !supplier.branch?.trim() ? 'Preencha a filial no cadastro do fornecedor.' : '';
      return { id: supplier?.id ?? `sheet-${[...group.sheetIds][0]}`, label: supplier?.label ?? group.label,
        branch: supplier?.branch ?? '', unavailable, sheetIds: [...group.sheetIds] };
    }).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' }));
    catalog = new Map(entries.map(supplier => [supplier.id, supplier]));
    rowsRequest = undefined;
    return entries;
  }

  function loadRows(signal) {
    if (!rowsRequest) {
      const request = payroll.loadPayslipRows({ signal }).catch(error => {
        if (rowsRequest === request) rowsRequest = undefined;
        throw error;
      });
      rowsRequest = request;
    }
    return rowsRequest;
  }

  async function loadPayments(rawId, { signal, refresh = false } = {}) {
    const supplier = catalog?.get(String(rawId));
    if (!supplier || supplier.unavailable) throw new Error(supplier?.unavailable || 'Fornecedor da folha indisponível.');
    if (refresh) rowsRequest = undefined;
    const allRows = await loadRows(signal);
    const sheetIds = new Set(supplier.sheetIds), name = payrollKey(supplier.label);
    const rows = allRows.filter(row => sheetIds.has(row.IDFOLHA) && (!row.FORNECEDOR || payrollKey(row.FORNECEDOR) === name));
    const launchOwners = new Map();
    const ownersBySheet = new Map([...catalog.values()].flatMap(entry => entry.sheetIds.map(id => [id, payrollKey(entry.label)])));
    for (const row of allRows) {
      if (!/^[1-9]\d{0,14}$/.test(row.IDLANCAMENTO) || payrollTaxType(row.TIPOPGTO)
        || isPayrollAllocation(row) || row.Title?.startsWith(payrollProvisionTitle(''))) continue;
      const owner = ownersBySheet.get(row.IDFOLHA);
      if (!owner || row.FORNECEDOR && owner !== payrollKey(row.FORNECEDOR)) continue;
      if (!launchOwners.has(row.IDLANCAMENTO)) launchOwners.set(row.IDLANCAMENTO, new Set());
      launchOwners.get(row.IDLANCAMENTO).add(owner);
    }
    const linkedIds = [...launchOwners].filter(([, owners]) => owners.size === 1 && owners.has(name)).map(([id]) => id);
    const launches = await loadPaidLaunches(supplier, { signal, linkedIds });
    const direct = new Map(launches.map(launch => [launch.id, launch]));
    const originIds = new Set([...direct.keys(), ...rows.map(row => row.IDLANCAMENTO)]);
    const allocatedCents = new Map();
    for (const row of allRows) {
      if (!originIds.has(row.IDLANCAMENTO)) continue;
      const allocation = readPayrollAllocation(row);
      if (allocation) allocatedCents.set(row.IDLANCAMENTO, (allocatedCents.get(row.IDLANCAMENTO) ?? 0) + allocation.TOTALCENTAVOS);
    }
    const paymentChoices = new Map();
    const launchByProvision = new Map();
    for (const launch of launches) {
      const owners = launchOwners.get(launch.id);
      if (owners && (owners.size !== 1 || !owners.has(name)) && !allocatedCents.has(launch.id)) continue;
      const remaining = launch.cents - (allocatedCents.get(launch.id) ?? 0);
      if (!Number.isSafeInteger(remaining) || remaining < 0) throw new Error('O rateio ultrapassa o total de um pagamento do fornecedor.');
      if (launch.provisionId) launchByProvision.set(launch.provisionId, launch.id);
      if (!remaining) continue;
      const id = `launch:${launch.id}`;
      paymentChoices.set(id, { ...launch, id, cents: remaining, rubric: rubricFor(launch.label),
        label: remaining === launch.cents ? launch.label : `Saldo de ${launch.label}` });
    }
    const taxed = new Set(), linked = new Set();
    const provisions = [];
    for (const row of rows) {
      const launchId = String(row.IDLANCAMENTO ?? '');
      const launchKey = `launch:${launchId}`;
      if (payrollTaxType(row.TIPOPGTO)) { taxed.add(launchKey); continue; }
      const rubric = rubricFor(row.TIPOPGTO);
      const label = String(row.TIPOPGTO || 'Pagamento de folha');
      const allocation = readPayrollAllocation(row);
      if (allocation) {
        const paidDate = payrollGalleryDay(row.DATA) || direct.get(launchId)?.paidDate;
        if (paidDate) paymentChoices.set(`payroll:${row.id}`, { id: `payroll:${row.id}`, paidDate, label, rubric,
          cents: allocation.TOTALCENTAVOS, method: direct.get(launchId)?.method });
      } else if (payrollProvisionId(row)) {
        provisions.push({ row, rubric, label });
      } else if (paymentChoices.has(launchKey)) {
        const payment = paymentChoices.get(launchKey);
        if (rubric || !linked.has(launchKey)) paymentChoices.set(launchKey, { ...payment, rubric });
        linked.add(launchKey);
      }
    }
    for (const id of taxed) if (!linked.has(id)) paymentChoices.delete(id);
    for (let start = 0; start < provisions.length; start += 4) {
      await Promise.all(provisions.slice(start, start + 4).map(async ({ row, rubric, label }) => {
        const source = await readPayrollSource({ ...row, FORNECEDOR: row.FORNECEDOR || supplier.label }, signal);
        const paidDate = payrollGalleryDay(source.DATA);
        if (source.PGTOAGENDADO !== 'PAGO' || !paidDate || !(source.TOTALCENTAVOS > 0)) return;
        const id = `provision:${source.IDPROVISAO}`;
        const launchId = /^[1-9]\d*$/.test(row.IDLANCAMENTO) ? row.IDLANCAMENTO : launchByProvision.get(source.IDPROVISAO);
        if (allocatedCents.has(launchId)) return;
        if (launchId) paymentChoices.delete(`launch:${launchId}`);
        paymentChoices.set(id, { id, paidDate, label, rubric, cents: source.TOTALCENTAVOS, method: direct.get(launchId)?.method });
      }));
    }
    signal?.throwIfAborted();
    return [...paymentChoices.values()].sort((a, b) => b.paidDate.localeCompare(a.paidDate) || a.id.localeCompare(b.id));
  }

  async function save({ supplierId, date, selections }, { signal } = {}) {
    if (!date || payrollGalleryDay(date) !== date || !Array.isArray(selections) || !selections.length)
      throw new Error('Informe a data e selecione pelo menos um pagamento.');
    await loadSuppliers({ signal });
    const supplier = catalog.get(String(supplierId));
    if (!supplier || supplier.unavailable) throw new Error(supplier?.unavailable || 'Fornecedor da folha indisponível.');
    const payments = selections.some(item => !String(item.id).startsWith('manual:'))
      ? new Map((await loadPayments(supplierId, { signal })).map(payment => [payment.id, payment])) : new Map();
    const grouped = new Map(), seen = new Set();
    for (const selected of selections) {
      const isManual = /^manual:[a-f0-9-]{36}$/i.test(String(selected.id));
      const payment = isManual && selected.paidDate === date && Number.isSafeInteger(selected.cents) && selected.cents > 0
        && typeof selected.description === 'string' && selected.description.trim() && selected.description.length <= 255
        ? { ...selected, label: selected.description.trim() } : payments.get(selected.id);
      if (!payment || payment.cents !== selected.cents || payment.paidDate !== selected.paidDate || seen.has(selected.id))
        throw Object.assign(new Error('Os pagamentos selecionados mudaram. Atualize a lista e confira os valores.'), { code: 'PAYSLIP_PAYMENTS_CHANGED' });
      if (!WEEKLY_PAYSLIP_RUBRICS.some(rubric => rubric.id === selected.rubric))
        throw new Error('Indique a rubrica de cada pagamento selecionado.');
      seen.add(selected.id);
      if (!grouped.has(selected.rubric)) grouped.set(selected.rubric, []);
      grouped.get(selected.rubric).push(payment);
    }
    const rows = [...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([rubrica, rows]) => {
      const cents = rows.reduce((total, row) => total + row.cents, 0);
      if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('O total selecionado não é válido.');
      return { rubrica, quantity: 1, unitValue: (cents / 100).toFixed(2),
        formaPgto: [...new Set(rows.map(row => row.method).filter(Boolean))].sort().join(' / ').slice(0, 255) };
    });
    const lines = weeklyPayslipLines(rows).map(line => ({ ...line, sourcePayments: grouped.get(line.rubrica)
      .map(row => ({ id: row.id, date: row.paidDate, cents: row.cents,
        ...(row.id.startsWith('manual:') ? { description: row.label } : {}) })).sort((a, b) => a.id.localeCompare(b.id)) }));
    signal?.throwIfAborted();
    return payroll.saveManualHolerite({ supplier, date, lines });
  }

  return { loadSuppliers, loadPayments, save, assertNoManualHolerite: payroll.assertNoManualHolerite };
}

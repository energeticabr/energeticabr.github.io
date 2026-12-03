import Decimal from 'decimal.js';
import { ddaSearchKey, isDdaOpenStatus } from './dda-bank-status.js';
import { provisionDayOffset } from './pending-provision-dates.js';

const byDate = (a, b) => a.key && b.key ? a.key.localeCompare(b.key) : Number(Boolean(b.key)) - Number(Boolean(a.key));
const byAmount = (a, b) => (b.amount ?? -Infinity) - (a.amount ?? -Infinity) || a.key.localeCompare(b.key, 'pt-BR');

function summarize(rows) {
  let amount = new Decimal(0), missingAmounts = 0;
  for (const row of rows) {
    if (row.amount == null) missingAmounts++;
    else amount = amount.plus(row.amount);
  }
  return { count: rows.length, amount: missingAmounts ? null : amount.toNumber(), missingAmounts };
}

function groupBy(rows, keyFor, summarizeGroup = summarize) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups].map(([key, items]) => ({ key, ...summarizeGroup(items) }));
}

function byLink(rows) {
  return {
    linked: summarize(rows.filter(row => row.linked)),
    unlinked: summarize(rows.filter(row => !row.linked)),
  };
}

function isPendingProvision(row) {
  return !row.paidDate && !['pago', 'pagamento efetuado'].includes(ddaSearchKey(row.status))
    && ddaSearchKey(row.schedule) !== 'pago';
}

function breakdown(rows) {
  return {
    total: summarize(rows),
    missingDates: rows.filter(row => !row.due).length,
    byDue: groupBy(rows, row => row.due).sort(byDate),
    bySupplier: groupBy(rows, row => row.supplier || 'Fornecedor não informado').sort(byAmount),
  };
}

function weekStart(day) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return provisionDayOffset(day, -((weekday + 1) % 7));
}

// rows are the table's filtered detail lines. DDA links point to their
// description (parent), whose ID belongs to a separate SharePoint list.
export function buildProvisionPerformance({ rows, ddas, filters, today }) {
  const knownLinks = new Set(ddas.map(row => row.provisionId).filter(Boolean));
  const provisions = rows.filter(isPendingProvision).map(row => ({
    due: row.dueDate,
    supplier: row.supplier,
    branch: row.branch,
    parent: row.descriptionId,
    linked: knownLinks.has(row.descriptionId),
    amount: Number.isFinite(row.total) ? row.total : null,
  }));
  const selectedParents = new Set(provisions.map(row => row.parent).filter(Boolean));
  const bills = ddas.filter(row => {
    if (row.paidManually || !isDdaOpenStatus(row.status)) return false;
    if (selectedParents.has(row.provisionId)) return true;
    if (filters.branch || filters.product) return false;
    return !filters.supplier || ddaSearchKey(filters.supplier) === ddaSearchKey(row.supplier);
  });
  const withoutDda = provisions.filter(row => !row.linked);
  const cash = [...bills, ...withoutDda];
  const lastForecastDay = provisionDayOffset(today, 89);
  const upcoming = cash.filter(row => row.due && row.due >= today && row.due <= lastForecastDay);
  const dueBy = end => summarize(upcoming.filter(row => row.due <= end));
  const endOfWeek = provisionDayOffset(weekStart(today), 6);

  return {
    overview: {
      total: summarize(cash),
      missingDates: cash.filter(row => !row.due).length,
      cards: [dueBy(endOfWeek), ...[29, 59, 89].map(days => dueBy(provisionDayOffset(today, days)))],
      weekly: groupBy(upcoming, row => weekStart(row.due)).sort(byDate),
    },
    dda: breakdown(bills),
    withoutDda: breakdown(withoutDda),
    monthly: groupBy(provisions, row => row.due.slice(0, 7), byLink).sort(byDate),
    byBranch: groupBy(provisions, row => row.branch || 'Filial não informada', byLink)
      .sort((a, b) => b.linked.count + b.unlinked.count - a.linked.count - a.unlinked.count || a.key.localeCompare(b.key, 'pt-BR')),
  };
}

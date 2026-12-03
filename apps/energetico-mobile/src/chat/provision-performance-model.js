import Decimal from 'decimal.js';
import { ddaSearchKey, isDdaOpenStatus } from './dda-bank-status.js';
import { provisionDayOffset } from './pending-provision-dates.js';

const byDate = (a, b) => a.key && b.key ? a.key.localeCompare(b.key) : Number(Boolean(b.key)) - Number(Boolean(a.key));
const byAmount = (a, b) => (b.amount ?? -Infinity) - (a.amount ?? -Infinity) || a.key.localeCompare(b.key, 'pt-BR');
const withdrawnStatuses = new Set(['recusado', 'baixado', 'cancelado', 'cancelada', 'retirado']);

function summarize(rows) {
  let amount = new Decimal(0), missingAmounts = 0;
  for (const row of rows) {
    if (row.amount == null) missingAmounts++;
    else amount = amount.plus(row.amount);
  }
  return { count: rows.length, amount: missingAmounts ? null : amount.toNumber(), missingAmounts };
}

function groupBy(rows, keyFor, summarizeGroup = summarize) {
  return [...indexBy(rows, keyFor)].map(([key, items]) => ({ key, ...summarizeGroup(items) }));
}

function indexBy(rows, keyFor) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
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

function isPayableDda(row) {
  return !row.paidManually && isDdaOpenStatus(row.status);
}

function sameAmount(lines, bills) {
  const sum = items => items.reduce((total, item) => total.plus(item.amount), new Decimal(0)).toDecimalPlaces(2);
  return [...lines, ...bills].every(item => item.amount != null) && sum(lines).eq(sum(bills));
}

function reconcileProvisionLinks(lines, ddas) {
  const bills = ddas.filter(row => row.paidManually || !withdrawnStatuses.has(ddaSearchKey(row.status)));
  const matches = new Map();
  if (bills.some(row => !row.paidManually && row.status !== 'Pago' && !isPayableDda(row))) {
    return { matches, uncertain: true };
  }
  if (lines.length === 1 || (bills.length === 1 && sameAmount(lines, bills))) {
    for (const bill of bills) matches.set(bill, lines);
    return { matches, uncertain: false };
  }
  // One boleto can cover multiple products on the same date, or a single
  // installment in a description that also contains other payment dates.
  const byDue = indexBy(lines, line => line.due);
  for (const [due, billsForDay] of indexBy(bills, row => row.due)) {
    const candidates = due ? byDue.get(due) || [] : [];
    const remaining = new Set(candidates);
    for (const bill of billsForDay) {
      const exact = [...remaining].filter(line => sameAmount([line], [bill]));
      if (exact.length !== 1) continue;
      matches.set(bill, exact);
      remaining.delete(exact[0]);
    }
    const unmatchedBills = billsForDay.filter(bill => !matches.has(bill));
    const unmatchedLines = [...remaining];
    if (unmatchedLines.length && unmatchedBills.length && sameAmount(unmatchedLines, unmatchedBills)) {
      for (const bill of unmatchedBills) matches.set(bill, unmatchedLines);
    }
  }
  return { matches, uncertain: matches.size !== bills.length };
}

// rows are the table's filtered detail lines. DDA links point to their
// description (parent), whose ID belongs to a separate SharePoint list.
export function buildProvisionPerformance({ rows, allRows = rows, ddas, filters, today }) {
  const ddaByParent = indexBy(ddas.filter(row => row.provisionId), row => row.provisionId);
  const toLine = row => ({
    source: row,
    due: row.dueDate,
    supplier: row.supplier,
    branch: row.branch,
    parent: row.descriptionId,
    linked: ddaByParent.has(row.descriptionId),
    amount: Number.isFinite(row.total) ? row.total : null,
  });
  const provisions = rows.filter(isPendingProvision).map(toLine);
  const selectedRows = new Set(provisions.map(line => line.source));
  const selectedParents = new Set(provisions.filter(line => line.linked).map(line => line.parent));
  const covered = new Set(), uncertainParents = new Set(), matches = new Map();
  const byParent = indexBy(allRows.filter(row => selectedParents.has(row.descriptionId)).map(toLine), line => line.parent);
  for (const [parent, lines] of byParent) {
    const reconciliation = reconcileProvisionLinks(lines, ddaByParent.get(parent));
    if (reconciliation.uncertain) uncertainParents.add(parent);
    for (const [bill, coveredLines] of reconciliation.matches) {
      matches.set(bill, coveredLines);
      for (const line of coveredLines) covered.add(line.source);
    }
  }
  const uncertainRows = new Set();
  const needsProvisionMatch = Boolean(filters.branch || filters.product);
  const scoped = needsProvisionMatch || Boolean(filters.supplier);
  const bills = ddas.filter(row => {
    if (!isPayableDda(row)) return false;
    if (!scoped) return true;
    if (selectedParents.has(row.provisionId)) {
      const lines = matches.get(row);
      if (!lines) return false;
      const visible = lines.filter(line => selectedRows.has(line.source));
      if (visible.length === lines.length) return true;
      for (const line of visible) uncertainRows.add(line.source);
      return false;
    }
    return !needsProvisionMatch && ddaSearchKey(filters.supplier) === ddaSearchKey(row.supplier);
  });
  const withoutDda = provisions.filter(row => !row.linked);
  const uncovered = provisions.filter(line => line.linked && !covered.has(line.source) && !uncertainParents.has(line.parent));
  const unverified = provisions.filter(line => uncertainRows.has(line.source)
    || (!covered.has(line.source) && uncertainParents.has(line.parent)));
  const cash = [...bills, ...withoutDda, ...uncovered];
  const lastForecastDay = provisionDayOffset(today, 89);
  const upcoming = cash.filter(row => row.due && row.due >= today && row.due <= lastForecastDay);
  const dueBy = end => summarize(upcoming.filter(row => row.due <= end));
  const endOfWeek = provisionDayOffset(weekStart(today), 6);

  return {
    overview: {
      total: summarize(cash),
      missingDates: cash.filter(row => !row.due).length,
      uncoveredProvisions: summarize(uncovered),
      unverifiedProvisions: unverified.length,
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProvisionPerformance } from '../src/chat/provision-performance-model.js';

const today = '2026-12-02';
const provision = (values = {}) => ({
  id: '1', branch: 'Obra A', supplier: 'Fornecedor A', dueDate: today,
  status: 'PAGAMENTO PREVISTO', total: 100, ...values,
});
const dda = (values = {}) => ({
  id: '1', provisionId: '', supplier: 'Razão A', due: today,
  status: 'Em aberto', amount: '100.00', ...values,
});
const run = (rows, ddas, filters = {}) => buildProvisionPerformance({ rows, ddas, filters, today });

test('counts provision lines by their parent link and forecasts bank bills only once', () => {
  const rows = [
    provision({ id: '10', descriptionId: '42', total: 30 }),
    provision({ id: '11', descriptionId: '42', total: 70 }),
    provision({ id: '42', total: 40 }),
    provision({ id: '12', descriptionId: '43', total: 50 }),
    provision({ id: '13', total: 60, status: 'PAGAMENTO EFETUADO' }),
    provision({ id: '14', total: 65, schedule: 'PAGO' }),
    provision({ id: '15', total: 67, paidDate: today }),
  ];
  const ddas = [
    dda({ provisionId: '42', amount: '90.50', status: 'Agendado' }),
    dda({ id: '2', amount: '15.25' }),
    dda({ id: '3', provisionId: '43', status: 'Pago' }),
    dda({ id: '4', status: 'Recusado' }),
    dda({ id: '5', status: 'Em aberto', paidManually: true }),
  ];
  const result = run(rows, ddas);
  assert.deepEqual(result.dda.total, { count: 2, amount: 105.75, missingAmounts: 0 });
  assert.deepEqual(result.withoutDda.total, { count: 1, amount: 40, missingAmounts: 0 });
  assert.deepEqual(result.overview.cards.map(card => card.amount), [145.75, 145.75, 145.75, 145.75]);
  assert.deepEqual(result.monthly.map(group => [group.key, group.linked.count, group.linked.amount, group.unlinked.amount]),
    [['2026-12', 3, 150, 40]]);
  assert.deepEqual(result.dda.byDue.map(group => [group.key, group.count, group.amount]), [[today, 2, 105.75]]);
  assert.deepEqual(result.dda.bySupplier.map(group => group.key), ['Razão A']);
  assert.deepEqual(result.byBranch.map(group => [group.key, group.linked.count, group.unlinked.count]), [['Obra A', 3, 1]]);
});

test('applies branch and product context through selected pending provisions, retaining each matching bank bill once', () => {
  const linked = provision({ descriptionId: '42' });
  const ddas = [dda({ provisionId: '42' }), dda({ id: '2', supplier: 'Fornecedor A' })];
  const result = run([linked], ddas, { branch: 'Obra A', product: 'Produto A' });
  assert.equal(result.dda.total.count, 1);
  assert.equal(result.withoutDda.total.count, 0);
  assert.equal(run([], ddas, { branch: 'Obra B' }).dda.total.count, 0);
  assert.equal(run([], ddas, { supplier: 'fornecedor a' }).dda.total.count, 1);
});

test('reserves pending provisions with only refused or withdrawn DDAs without treating those links as absent', () => {
  const rows = [
    provision({ id: '1', descriptionId: '42', total: 40 }),
    provision({ id: '2', descriptionId: '43', total: 50 }),
    provision({ id: '3', descriptionId: '44', total: 60 }),
    provision({ id: '4', descriptionId: '45', total: 70 }),
  ];
  const ddas = [
    dda({ id: '1', provisionId: '42', status: 'Recusado' }),
    dda({ id: '2', provisionId: '43', status: 'Baixado' }),
    dda({ id: '3', provisionId: '44', status: 'Recusado' }),
    dda({ id: '4', provisionId: '44', status: 'Agendado', amount: '65.00' }),
    dda({ id: '5', provisionId: '45', status: 'Baixado' }),
    dda({ id: '6', provisionId: '45', status: 'Pago' }),
  ];
  const result = run(rows, ddas);
  assert.equal(result.withoutDda.total.count, 0);
  assert.deepEqual(result.overview.uncoveredProvisions, { count: 2, amount: 90, missingAmounts: 0 });
  assert.equal(result.overview.cards[0].amount, 155);
  for (const status of ['Cancelado', 'Cancelada', 'Retirado']) {
    assert.equal(run([rows[0]], [dda({ provisionId: '42', status })]).overview.cards[0].amount, 40);
  }
});

test('uses the entire description to identify covered installments before applying product filters', () => {
  const covered = provision({ id: '1', descriptionId: '42', product: 'A', total: 30 });
  const later = provision({ id: '2', descriptionId: '42', dueDate: '2026-12-10', product: 'B', total: 70 });
  const ddas = [dda({ provisionId: '42', amount: '30.00' })];
  const result = run([covered, later], ddas);
  assert.deepEqual(result.overview.cards.map(card => card.amount), [30, 100, 100, 100]);
  assert.equal(result.withoutDda.total.count, 0);
  assert.equal(result.overview.uncoveredProvisions.amount, 70);
  assert.equal(run([covered, later], [{ ...ddas[0], status: 'Pago' }]).overview.cards[1].amount, 70);
  const scoped = buildProvisionPerformance({ rows: [later], allRows: [covered, later], ddas, filters: { product: 'B' }, today });
  assert.deepEqual(scoped.overview.cards.map(card => card.amount), [0, 70, 70, 70]);
  assert.equal(scoped.dda.total.count, 0);
});

test('marks ambiguous coverage and recognizes a bill for the whole linked description', () => {
  const rows = [
    provision({ descriptionId: '42', total: 30 }),
    provision({ id: '2', descriptionId: '42', dueDate: '2026-12-10', total: 70 }),
  ];
  const ambiguous = run(rows, [dda({ provisionId: '42', amount: '45.00' })]);
  assert.equal(ambiguous.overview.cards[1].amount, 45);
  assert.equal(ambiguous.overview.unverifiedProvisions, 2);
  const total = run(rows, [dda({ provisionId: '42', amount: '100.00' })]);
  assert.equal(total.overview.cards[1].amount, 100);
  assert.equal(total.overview.unverifiedProvisions, 0);
});

test('uses Saturday–Friday weeks and inclusive horizons, while reporting missing values and dates', () => {
  const result = run([
    provision({ id: '1', dueDate: '2026-12-01', total: 25 }),
    provision({ id: '2', dueDate: '2026-12-04', total: 17.1 }),
    provision({ id: '3', dueDate: '2026-12-05', total: null }),
    provision({ id: '4', dueDate: '', total: 8 }),
    provision({ id: '5', dueDate: '2027-01-01', total: 18 }),
  ], [dda({ amount: '0.20' })]);
  assert.deepEqual(result.overview.cards.map(card => card.amount), [17.3, null, null, null]);
  assert.deepEqual(result.overview.weekly.map(group => [group.key, group.amount]),
    [['2026-11-28', 17.3], ['2026-12-05', null], ['2026-12-26', 18]]);
  assert.equal(result.overview.missingDates, 1);
  assert.equal(result.overview.total.missingAmounts, 1);
  assert.deepEqual(result.monthly.map(group => group.key), ['2026-12', '2027-01', '']);
  assert.deepEqual(result.withoutDda.byDue.map(group => group.key), ['2026-12-01', '2026-12-04', '2026-12-05', '2027-01-01', '']);
});

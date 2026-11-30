import test from 'node:test';
import assert from 'node:assert/strict';
import { createManualPayslipData } from '../src/chat/manual-payslip-data.js';

test('usa folhas cadastradas, concilia baixa e rateios e confirma os valores na geração', async () => {
  const saved = [];
  let reads = 0, liveAmount = 10500;
  const payments = [
    { id: '10', IDFOLHA: '100', FORNECEDOR: 'ANA', Title: 'APP-folha-provisao-54', IDPROVISAO: '54',
      IDLANCAMENTO: '5', TIPOPGTO: 'SALÁRIO' },
    { id: '11', IDFOLHA: '200', FORNECEDOR: 'BETO', Title: `IDFOLHA-PENDENTE:${'a'.repeat(64)}:${'b'.repeat(64)}`,
      IDLANCAMENTO: '6', TIPOPGTO: 'AJUDA DE CUSTO', DATA: '2026-11-13', QTD: '1', VALORUNITARIO: '100' },
    { id: '12', IDFOLHA: '100', FORNECEDOR: 'ANA', Title: 'APP-folha-provisao-55', IDPROVISAO: '55', TIPOPGTO: 'SALÁRIO' },
    { id: '13', IDFOLHA: '200', FORNECEDOR: 'BETO', IDLANCAMENTO: '8', TIPOPGTO: 'SALÁRIO' },
  ];
  const data = createManualPayslipData({
    payroll: {
      loadPayslipCatalog: async () => ({
        suppliers: [
          { id: '1', label: 'ANA', branch: 'MATRIZ', status: 'INATIVO' },
          { id: '2', label: 'BETO', branch: 'MATRIZ' },
          { id: '3', label: 'SEM FOLHA', branch: 'MATRIZ' },
        ],
        sheets: [{ id: '100', supplier: 'ANA' }, { id: '101', supplier: 'Ana' }, { id: '200', supplier: 'BETO' }],
      }),
      loadPayslipRows: async () => { reads++; return payments; },
      saveManualHolerite: async draft => { saved.push(draft); return { id: '30', date: draft.date }; },
    },
    loadPaidLaunches: async (supplier, { linkedIds }) => supplier.id === '1' ? [
      { id: '5', cents: 10000, paidDate: '2026-11-13', label: 'Baixa', provisionId: '54' },
      { id: '6', cents: 10000, paidDate: '2026-11-13', label: 'Pagamento rateado' },
      { id: '7', cents: liveAmount, paidDate: '2026-11-13', label: 'Pix', method: 'PIX' },
      { id: '8', cents: 8000, paidDate: '2026-11-13', label: 'Pagamento de Beto' },
    ] : linkedIds.map(id => ({ id, cents: 8000, paidDate: '2026-11-13', label: 'Pagamento de Beto' })),
    readPayrollSource: async row => ({ PGTOAGENDADO: row.id === '10' ? 'PAGO' : 'PENDENTE',
      IDPROVISAO: row.IDPROVISAO, DATA: '2026-11-13', TOTALCENTAVOS: 10000 }),
  });
  assert.deepEqual((await data.loadSuppliers()).map(row => row.label), ['ANA', 'BETO']);
  const [ana, beto] = await Promise.all([data.loadPayments('1'), data.loadPayments('2')]);
  assert.equal(reads, 1);
  assert.deepEqual(ana.map(row => row.id), ['launch:7', 'provision:54']);
  assert.deepEqual(beto.map(row => [row.id, row.cents]), [['launch:8', 8000], ['payroll:11', 10000]]);
  const selections = ana.map(row => ({ ...row, rubric: 'salary' }));
  const draft = { supplierId: '1', date: '2026-11-13', selections };
  liveAmount = 20500;
  await assert.rejects(data.save(draft), { code: 'PAYSLIP_PAYMENTS_CHANGED' });
  assert.deepEqual(saved, []);
  liveAmount = 10500;
  await data.save(draft);
  assert.equal(saved[0].lines.length, 1);
  assert.equal(saved[0].lines[0].total, 205);
  assert.deepEqual(saved[0].lines[0].sourcePayments.map(row => row.id), ['launch:7', 'provision:54']);
});

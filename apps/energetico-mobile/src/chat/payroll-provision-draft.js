import { PAYROLL_RUBRICS, payrollDecimal, payrollTotal, validPayrollDate } from './supplier-payroll.js';
import { payrollCompetenceMonth } from './payroll-tax-competence.js';

export function payrollProvisionPeriod({ date, competence }) {
  if (!validPayrollDate(date)) throw new Error('Selecione uma data de vencimento válida.');
  const month = payrollCompetenceMonth(competence);
  if (!month) throw new Error('Selecione o mês de referência da folha.');
  return { date, competence: month };
}

export function payrollProvisionDraft(draft) {
  const period = payrollProvisionPeriod(draft);
  const ids = new Set();
  const groups = draft.groups.flatMap(({ supplier, amounts }) => {
    const lines = PAYROLL_RUBRICS.flatMap(rubric => {
      const raw = String(amounts[rubric.id] ?? '').trim();
      if (!raw) return [];
      let amount;
      try { amount = payrollDecimal(raw); }
      catch { throw new Error(`${supplier.label} • ${rubric.label}: informe um valor válido.`); }
      if (amount.decimalPlaces() > 2) throw new Error(`${supplier.label} • ${rubric.label}: use até duas casas decimais.`);
      return amount.isZero() ? [] : [{ ...rubric, quantity: 1, unitValue: amount.toNumber() }];
    });
    if (!lines.length) return [];
    if (!/^[1-9]\d{0,14}$/.test(supplier.id) || ids.has(supplier.id))
      throw new Error('A seleção contém um fornecedor inválido ou duplicado.');
    ids.add(supplier.id);
    if (supplier.issue || !supplier.sheet?.id)
      throw new Error(`Confira a folha de ${supplier.label} para essa competência.`);
    return [{ supplier, lines, total: payrollTotal(lines) }];
  });
  if (!groups.length) throw new Error('Preencha pelo menos uma rubrica com valor maior que zero.');
  return { ...period, groups, total: payrollTotal(groups.flatMap(({ lines }) => lines)) };
}

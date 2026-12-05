import Decimal from "decimal.js";
import { payrollTaxType, payrollTaxSheet } from './payroll-tax-competence.js';
export { payrollTaxType, payrollTaxSheet, payrollCompetenceMonth, previousPayrollCompetence } from './payroll-tax-competence.js';
export const PAYROLL_LAUNCH_REPLY_ID = "action_supplier_payroll_launch";
export const PAYROLL_PROVISION_REPLY_ID = "action_payroll_provision_create";
export const PAYROLL_RUBRICS = Object.freeze(
  [
    ["salary", "Salário", "SALÁRIO"],
    ["allowance", "Ajuda de custo", "AJUDA DE CUSTO"],
    ["meal", "Vale alimentação", "VALE REFEIÇÃO"],
    ["award", "Prêmio", "PREMIAÇÃO"],
    ["transport", "Vale transporte", "VALE TRANSPORTE"],
    ["thirteenth", "13º salário", "13 SALÁRIO"],
    ["vacation", "Férias", "FÉRIAS E/OU ENCARGOS"],
    ["inss", "INSS", "INSS"],
    ["fgts", "FGTS", "FGTS"],
  ].map(([id, label, payrollType]) =>
    Object.freeze({ id, label, payrollType }),
  ),
);
export const payrollKey = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
export function payrollReferenceMonth(value) {
  const source = String(value || "").trim();
  const br = source.match(/^(\d{1,2})[/-](\d{4})$/);
  if (br) return Number(br[1]) >= 1 && Number(br[1]) <= 12
    ? `${br[2]}-${br[1].padStart(2, "0")}` : "";
  const iso = source.match(/^(\d{4})[-/](\d{1,2})(?:[-/].*)?$/);
  return iso && Number(iso[2]) >= 1 && Number(iso[2]) <= 12
    ? `${iso[1]}-${iso[2].padStart(2, "0")}` : "";
}
export function isSupplierPayrollMenu(message, flow) {
  if (flow?.id !== "launch") return false;
  const modality = (message?.options || []).some((option) =>
    [option.id, option.reply, option.replyId].some((id) =>
      /^choice:tipo_lancamento:2$/.test(String(id || "")),
    ),
  );
  return (
    modality &&
    (flow.rows || []).some(
      (row) =>
        payrollKey(row.value) === "NOVOPEDIDO" &&
        /PEDIDO|LANCAMENTO/.test(payrollKey(row.label)),
    )
  );
}
export function payrollDecimal(value) {
  const text = String(value ?? "")
    .trim()
    .replace(/^R\$\s*/, "");
  const localized = text.includes(",");
  if (!(localized ? /^\d+(?:\.\d{3})*,\d+$/ : /^\d+(?:\.\d+)?$/).test(text))
    throw new RangeError("Informe um número válido.");
  const decimal = new Decimal(
    localized ? text.replace(/\./g, "").replace(",", ".") : text,
  );
  if (!decimal.isFinite() || decimal.gt(1e12))
    throw new RangeError("O valor informado está fora do limite.");
  return decimal;
}
export function payrollTotal(lines = []) {
  const total = lines.reduce((total, line) => {
    if (String(line.unitValue ?? "").trim() === "") return total;
    return total.plus(
      payrollDecimal(line.quantity)
        .times(payrollDecimal(line.unitValue))
        .plus(payrollDecimal(line.freight ?? '0'))
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
    );
  }, new Decimal(0));
  if (total.times(100).gt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("O total ultrapassa o limite de precisão monetária.");
  }
  return total.toNumber();
}
export function validPayrollDate(value) {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T12:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text
  );
}
export function validatePayrollDraft(draft) {
  if (!validPayrollDate(draft?.date))
    throw new RangeError("Selecione uma data válida.");
  if (!draft.supplier?.id || !draft.supplier?.label)
    throw new RangeError("Selecione o fornecedor cadastrado.");
  if (!String(draft.supplier.branch || "").trim())
    throw new RangeError("O fornecedor não possui filial cadastrada.");
  const validated = validatePayrollLines(draft.lines);
  const pending = validated.lines.filter(line => line.alreadyPaid !== true);
  if (!pending.length && validated.lines.every(line => payrollTaxType(line.payrollType)))
    throw new RangeError("INSS e FGTS já pagos dispensam postagem.");
  if (pending.length && (!draft.product?.id || !draft.product?.label))
    throw new RangeError("Selecione o produto cadastrado.");
  if (pending.length && (!draft.stage?.id || !draft.stage?.label))
    throw new RangeError("Selecione a etapa cadastrada.");
  if (pending.some(line => !payrollTaxType(line.payrollType)) &&
    (!/^[1-9]\d*$/.test(String(draft.sheet?.id || "")) || !draft.sheet?.label))
    throw new RangeError(
      "Selecione o IDFOLHA cadastrado do fornecedor. O vínculo é obrigatório.",
    );
  if (pending.some(line => payrollTaxType(line.payrollType)) && !payrollTaxSheet(draft))
    throw new RangeError('Confirme a competência e selecione o IDFOLHA de INSS/FGTS desse mês.');
  return { ...draft, ...validated };
}
export function supplierPayrollWeek(date) {
  const start = new Date(date + "T12:00:00Z");
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}
export function validatePayrollLines(rawLines = []) {
  const seen = new Set();
  const lines = [];
  for (const line of rawLines) {
    if (String(line.unitValue ?? "").trim() === "") continue;
    const rubric = PAYROLL_RUBRICS.find((r) => r.id === line.rubric);
    if (!rubric || seen.has(rubric.id))
      throw new RangeError("Rubrica inválida ou repetida.");
    seen.add(rubric.id);
    const quantity = payrollDecimal(line.quantity),
      unitValue = payrollDecimal(line.unitValue);
    if (unitValue.isZero()) continue;
    if (!quantity.gt(0))
      throw new RangeError(
        `Informe quantidade maior que zero em ${rubric.label}.`,
      );
    if (line.alreadyPaid !== true && (!line.account?.id || !line.account?.label))
      throw new RangeError(
        `Selecione a forma de pagamento de ${rubric.label}.`,
      );
    lines.push({
      ...line,
      quantity: quantity.toNumber(),
      unitValue: unitValue.toNumber(),
      label: rubric.label,
      payrollType: rubric.payrollType,
      files: line.files || [],
    });
  }
  if (!lines.length)
    throw new RangeError(
      "Preencha pelo menos uma rubrica com valor maior que zero.",
    );
  return { lines, total: payrollTotal(lines) };
}

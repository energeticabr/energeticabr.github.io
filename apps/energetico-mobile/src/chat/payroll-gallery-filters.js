import { matchesGallerySearch } from './gallery-quick-search.js';
import { provisionDateKey, provisionDayOffset } from './pending-provision-dates.js';

export const PAYSLIP_ACCOUNTING_MONTH_FIELD = 'HOLERITE_MES_ANO_CONTABILIDADE';
export const PAYSLIP_ACCOUNTING_MONTH_LABEL = 'HOLERITE MÊS/ANO CONTABILIDADE';
export const PAYSLIP_ACCOUNTING_MONTH_PATTERN = '(0[1-9]|1[0-2])/(?!0000)[0-9]{4}';

export const THIRTEENTH_PAYSLIP_PERIOD = '13-salario';
export const THIRTEENTH_PAYSLIP_LABEL = '13º SALÁRIO';
export const THIRTEENTH_SETTLEMENT_PERIOD = 'acerto-13-salario';
export const THIRTEENTH_SETTLEMENT_LABEL = 'ACERTO 13 SALÁRIO';

export function weeklyPayslipFriday(now) {
  const today = provisionDateKey(now);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return provisionDayOffset(today, (12 - weekday) % 7);
}

export function isThirteenthPayslip(row) {
  return row.rubrics?.length === 1 && row.rubrics[0].rubrica === 'thirteenth';
}

export function thirteenthPayslipPeriod(row) {
  if (!isThirteenthPayslip(row)) return '';
  return /^manual-acerto-13-\d{4}-\d{2}-\d{2}-[1-9]\d*$/.test(row.CHAVE ?? '')
    ? THIRTEENTH_SETTLEMENT_PERIOD : THIRTEENTH_PAYSLIP_PERIOD;
}

export function thirteenthPeriodLabel(period) {
  if (period === THIRTEENTH_SETTLEMENT_PERIOD) return THIRTEENTH_SETTLEMENT_LABEL;
  if (period === THIRTEENTH_PAYSLIP_PERIOD) return THIRTEENTH_PAYSLIP_LABEL;
  return '';
}

const COLUMNS = {
  IDFOLHA: ['id', 'FORNECEDOR', 'MESREFERENCIA'],
  HOLERITE: ['id', 'FORNECEDOR', 'FILIAL', 'SEMANA_INICIO', 'SEMANA_FIM', 'DATA_PAGAMENTO'],
  FOLHAPGTO: ['id', 'FORNECEDOR', 'TIPOPGTO', 'VALORUNITARIO', 'QTD', 'DATA', 'IDFOLHA', 'IDLANCAMENTO'],
};
const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
function numeric(value) {
  let raw = String(value ?? '').trim().replace(/R\$|\s/g, '');
  if (!raw) return NaN;
  if (raw.includes(',')) raw = raw.replace(/\./g, '').replace(',', '.');
  return /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
}
export function payrollGalleryDay(value) {
  const raw = String(value ?? '').trim();
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const key = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : br ? `${br[3]}-${br[2]}-${br[1]}` : '';
  const date = key && new Date(`${key}T12:00:00Z`);
  return date && Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === key ? key : '';
}
const day = payrollGalleryDay;
export function validatePayrollFilters(gallery, filters = {}) {
  const columns = COLUMNS[gallery];
  if (!columns || !filters || typeof filters !== 'object' || Array.isArray(filters)) throw new RangeError('Filtros da galeria inválidos.');
  const allowed = new Set(['search', ...columns, 'VALORUNITARIOmin', 'VALORUNITARIOmax', 'QTDmin', 'QTDmax', 'DATAfrom', 'DATAto']);
  for (const [key,value] of Object.entries(filters)) {
    if (!allowed.has(key) || (gallery !== 'FOLHAPGTO' && !['search',...columns].includes(key))
      || typeof value !== 'string' || value.length > 500) throw new RangeError('Filtro da galeria inválido.');
    if (!value) continue;
    if (['id','IDFOLHA','IDLANCAMENTO'].includes(key) && !/^\d+$/.test(value)) throw new RangeError('Informe um ID numérico no filtro.');
    if (/min$|max$/.test(key) && !Number.isFinite(numeric(value))) throw new RangeError('Informe um número válido no filtro.');
    if (/from$|to$/.test(key) && !day(value)) throw new RangeError('Informe uma data válida no filtro.');
  }
  for (const field of ['VALORUNITARIO','QTD']) if (filters[`${field}min`] && filters[`${field}max`]
    && numeric(filters[`${field}min`]) > numeric(filters[`${field}max`])) throw new RangeError('O mínimo do filtro deve ser menor ou igual ao máximo.');
  if (filters.DATAfrom && filters.DATAto && day(filters.DATAfrom) > day(filters.DATAto)) throw new RangeError('A data inicial deve ser anterior ou igual à final.');
}
export function filterPayrollRows(gallery, rows, filters = {}) {
  validatePayrollFilters(gallery, filters);
  return rows.filter(row => {
    const searchable = COLUMNS[gallery].map(key => row[key]);
    if (gallery === 'FOLHAPGTO') searchable.push(day(row.DATA));
    if (gallery === 'IDFOLHA') searchable.push(row.STATUS);
    if (gallery === 'HOLERITE') {
      for (const field of ['SEMANA_INICIO', 'SEMANA_FIM', 'DATA_PAGAMENTO']) {
        const date = day(row[field]);
        if (date) searchable.push(date, date.split('-').reverse().join('/'));
      }
    }
    if (!matchesGallerySearch(filters.search, searchable)) return false;
    for (const key of COLUMNS[gallery]) {
      if (!filters[key]) continue;
      if (gallery === 'HOLERITE' && key === 'DATA_PAGAMENTO') {
        if (!day(filters[key]) || day(row[key]) !== day(filters[key])) return false;
        continue;
      }
      if (['id','IDFOLHA','IDLANCAMENTO'].includes(key) ? numeric(row[key]) !== numeric(filters[key]) : fold(row[key]) !== fold(filters[key])) return false;
    }
    for (const key of ['VALORUNITARIO','QTD']) {
      const value=numeric(row[key]);
      if (filters[`${key}min`] && (!Number.isFinite(value) || value < numeric(filters[`${key}min`]))) return false;
      if (filters[`${key}max`] && (!Number.isFinite(value) || value > numeric(filters[`${key}max`]))) return false;
    }
    const date = day(row.DATA);
    if (filters.DATAfrom && (!date || date < day(filters.DATAfrom))) return false;
    if (filters.DATAto && (!date || date > day(filters.DATAto))) return false;
    return true;
  });
}
export function payrollFilterOptions(gallery, rows) {
  const keys = gallery === 'HOLERITE' ? ['FORNECEDOR'] : gallery === 'IDFOLHA' ? ['FORNECEDOR','MESREFERENCIA'] : ['FORNECEDOR','TIPOPGTO'];
  return Object.fromEntries(keys.map(key =>
    [key, [...new Set(rows.map(row=>String(row[key] ?? '').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR',{numeric:true}))]));
}

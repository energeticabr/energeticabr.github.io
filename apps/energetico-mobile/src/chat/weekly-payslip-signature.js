import { signatureLayoutGeometry } from '../web/signature-document-layout.js';

export const weeklyPayslipPageSize = [595, 842];
export const weeklyPayslipSignatureLine = 145;

export function weeklyPayslipSignatureSelection() {
  const [pageWidth, pageHeight] = weeklyPayslipPageSize;
  const scale = 0.5;
  const { height } = signatureLayoutGeometry('', { pageWidth, pageHeight, scale, integrity: true });
  return { page: 1, x: 0.5, y: (weeklyPayslipSignatureLine + 8 + height / 2) / pageHeight, scale };
}

export function normalizePayslipCpf(value) {
  const text = String(value ?? '').trim();
  if (!/^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(text)) return '';
  const digits = text.replace(/\D/g, '');
  if (/^(\d)\1{10}$/.test(digits)) return '';
  for (const length of [9, 10]) {
    const sum = [...digits.slice(0, length)].reduce((total, digit, index) => total + Number(digit) * (length + 1 - index), 0);
    if (Number(digits[length]) !== (sum * 10 % 11) % 10) return '';
  }
  return digits;
}

export function formatPayslipCpf(digits) {
  return [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 9)]
    .filter(Boolean).join('.') + (digits.length > 9 ? `-${digits.slice(9)}` : '');
}

export function normalizeRecipientPhone(value) {
  value = String(value ?? '').trim().normalize('NFKC');
  if (!/^\+?[0-9 ().-]+$/.test(value)) return '';
  let digits = value.replace(/[^0-9]/g, '');
  if (!value.startsWith('+') && [10, 11].includes(digits.length)) digits = '55' + digits;
  if (digits.startsWith('55')) return /^55[1-9][1-9](?:9[0-9]{8}|[2-9][0-9]{7})$/.test(digits) ? digits : '';
  return value.startsWith('+') && /^[1-9][0-9]{7,14}$/.test(digits) ? digits : '';
}

export function formatRecipientPhone(value) {
  const phone = normalizeRecipientPhone(value);
  const match = phone.match(/^55([0-9]{2})([0-9]{4,5})([0-9]{4})$/);
  if (match) return `+55 (${match[1]}) ${match[2]}-${match[3]}`;
  return phone ? `+${phone}` : String(value ?? '').trim();
}

export function normalizeRecipientEmail(value) {
  const address = String(value ?? '').trim();
  const [local, domain, ...extra] = address.split('@');
  if (!domain || extra.length || address.length > 254 || local.length > 64
    || !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)) return '';
  return `${local}@${domain.toLowerCase()}`;
}

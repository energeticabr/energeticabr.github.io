import { matchesGallerySearch } from './gallery-quick-search.js';

const DATE_FIELD = /(data|date|criad|modific|modified|pagamento|pgto|liquid|venc|audit)/i;

export function orderGalleryText(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(orderGalleryText).filter(Boolean).join(", ");
  if (typeof value === "object") {
    for (const name of ["LookupValue", "Value", "value", "DisplayName", "displayName", "Title", "title", "Email", "email"]) {
      if (value[name] != null) return orderGalleryText(value[name]);
    }
    return "";
  }
  return String(value);
}

export function formatOrderGalleryDate(name, value) {
  if (!DATE_FIELD.test(name) || value == null || value === "") return null;
  const raw = orderGalleryText(value).trim();
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
  const instant = new Date(raw);
  if (Number.isNaN(instant.getTime())) return null;
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" }).format(instant);
}

export function matchesOrderGallerySearch(query, {id, fields}) {
  return matchesGallerySearch(query, [id,
    ...Object.entries(fields ?? {}).flatMap(([name, value]) => [value, formatOrderGalleryDate(name, value)])]);
}

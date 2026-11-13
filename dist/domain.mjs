export const clean = value => String(value ?? '').trim();
export const upper = value => clean(value).toUpperCase();
export const header = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
export const code = value => upper(value).replace(/\s+/g, '');
export const dimension = value => ['0', '-', '—', '<NULL>'].includes(code(value)) ? '' : code(value);
export const add = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};
export const unique = values => [...new Set(values.filter(Boolean))];
export const single = values => {
  const candidates = unique(values);
  return candidates.length === 1 ? candidates[0] : '';
};

export function amount(value) {
  if (typeof value === 'number') {
    const minor = Math.round(value * 100);
    return Number.isSafeInteger(minor) ? minor : null;
  }
  let raw = clean(value).replace(/[\s₫]/g, '');
  if (!raw || raw === '-' || raw === '—') return null;
  const negative = /^\(.*\)$/.test(raw) || raw.endsWith('-');
  raw = raw.replace(/[()]/g, '').replace(/-$/, '');
  if (/^[+-]?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(raw)) raw = raw.replaceAll('.', '').replace(',', '.');
  else if (/^[+-]?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(raw)) raw = raw.replaceAll(',', '');
  else if (/^[+-]?\d+,\d{1,2}$/.test(raw)) raw = raw.replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) return null;
  const minor = Math.round(Number(raw) * 100) * (negative ? -1 : 1);
  return Number.isSafeInteger(minor) ? minor : null;
}

const pad = value => String(value).padStart(2, '0');
function validDate(year, month, day) {
  year = Number(year);
  month = Number(month);
  day = Number(day);
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() + 1 === month ? year + '-' + pad(month) + '-' + pad(day) : '';
}

export function dateOf(value, monthFirst = false, excel1904 = false) {
  const raw = clean(value);
  const iso = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[ T])/);
  if (iso) return validDate(iso[1], iso[2], iso[3]);
  const split = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:$|[ T])/);
  if (split) {
    const swap = Number(split[2]) > 12 || (Number(split[1]) <= 12 && monthFirst);
    return validDate(split[3], swap ? split[1] : split[2], swap ? split[2] : split[1]);
  }
  if (/^\d{7,8}$/.test(raw)) {
    if (/^(19|20|21)\d{6}$/.test(raw)) {
      const candidate = validDate(raw.slice(0, 4), raw.slice(4, 6), raw.slice(6, 8));
      if (candidate) return candidate;
    }
    const digits = raw.padStart(8, '0');
    return validDate(digits.slice(4), digits.slice(2, 4), digits.slice(0, 2));
  }
  if (/^\d{4,5}(\.\d+)?$/.test(raw) && Number(raw) < 100000) {
    const base = Date.UTC(excel1904 ? 1904 : 1899, excel1904 ? 0 : 11, excel1904 ? 1 : 30);
    return new Date(base + Math.floor(Number(raw)) * 86400000).toISOString().slice(0, 10);
  }
  return '';
}

export function periodOf(value) {
  const raw = clean(value).replace(/\s+/g, '');
  const ym = raw.match(/^(\d{4})[-/.](\d{1,3})$/);
  const my = raw.match(/^(\d{1,2})[-/.](\d{4}|\d{2})$/);
  const packed = raw.match(/^(\d{1,3})((?:19|20|21)\d{2})$/);
  const year = ym?.[1] ?? my?.[2] ?? packed?.[2];
  const month = Number(ym?.[2] ?? my?.[1] ?? packed?.[1]);
  if (year && month >= 1 && month <= 12) return (year.length === 2 ? '20' + year : year) + '-' + pad(month);
  return '';
}

export function invoiceOf(value) {
  const raw = upper(value);
  const match = raw.match(/(?:^|[^A-Z0-9])([A-Z]{2,6})(\d{8})(\d{4,12})[\s.,;:]*$/);
  if (!match) return null;
  const date = dateOf(match[2]);
  const number = match[3].replace(/^0+/, '');
  return date && number ? {key: match[1] + match[2] + match[3], prefix: match[1], date, number} : null;
}

export function centerIdentity(value) {
  const center = dimension(value);
  const match = center.match(/^([A-Z]+)(\d+)(?=\.|$)/);
  return match ? match[1] + match[2].padStart(4, '0') : center;
}

export function invoiceLookupKey(center, date, number) {
  const identity = centerIdentity(center);
  const invoice = dimension(number).replace(/^0+(?=\d)/, '');
  return identity && date && invoice ? [identity, date, invoice].join('|') : '';
}

export function priorPeriod(period) {
  const [year, month] = period.split('-').map(Number);
  return month === 1 ? year - 1 + '-12' : year + '-' + pad(month - 1);
}

export const ctbRangeFor = ({period, ctbRange}) => ctbRange?.period === period ? ctbRange : null;

export function expected131(center) {
  if (center === 'HN0025.LTT') return '131LTT02';
  const suffix = center.match(/\.([A-Z0-9]{3})$/)?.[1];
  return suffix ? '131' + suffix + '01' : '';
}

export function regionOf(center) {
  if (/^TH\d/.test(center)) return 'ATH';
  return /^(?:HN|HP|BN|QN|VP|HY|VIN|HD|BG|NA|ND|TB|HB|NB|PT)\d/.test(center) ? 'AHN' : '';
}

export function sideOf(value, money, source) {
  const side = header(value);
  if (['d', 'dr', 'debit', 'no', 'n'].includes(side)) return 'D';
  if (['c', 'cr', 'credit', 'co'].includes(side)) return 'C';
  if (source === 'gl' || source === 'opening' || source === 'closing') {
    if (money !== null && money !== 0) return money < 0 ? 'C' : 'D';
  }
  return '';
}

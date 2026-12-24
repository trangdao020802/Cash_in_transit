export const clean = value => String(value ?? '').replaceAll('\u00a0', ' ').trim();
export const upper = value => clean(value).toUpperCase();
export const words = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[đĐ]/g, 'd').toLowerCase().replace(/[_/\-.()\t\r\n\u2013\u2014]/g, ' ').replace(/ +/g, ' ').trim();

export function push(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

const dayMs = 86400000;
const epoch = Date.UTC(1899, 11, 30);
const serialLimit = 2958466;
const pad = (value, size = 2) => String(value).padStart(size, '0');
const parts = serial => {
  const date = new Date(epoch + Math.floor(serial + 1e-9) * dayMs);
  return {year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate()};
};

export function serialOf(year, month, day) {
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 ? (date.getTime() - epoch) / dayMs : null;
}

export const dayOf = serial => Number.isFinite(serial) && serial > 0 ? Math.floor(serial + 1e-9) : 0;

export function dateText(serial) {
  if (!dayOf(serial)) return '';
  const {year, month, day} = parts(serial);
  return pad(day) + '/' + pad(month) + '/' + year;
}

export function dateDigits(serial) {
  return dateText(serial).replaceAll('/', '');
}

export function timeText(serial) {
  const minutes = Math.round((serial - dayOf(serial)) * 1440);
  return minutes > 0 && minutes < 1440 ? pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60) : '';
}

function timeFraction(text) {
  const match = clean(text).match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(AM|PM)?/i);
  if (!match) return 0;
  let hour = Number(match[1]);
  if (match[4]) hour = hour % 12 + (match[4].toUpperCase() === 'PM' ? 12 : 0);
  if (hour > 23 || Number(match[2]) > 59) return 0;
  return (hour * 3600 + Number(match[2]) * 60 + Number(match[3] || 0)) / 86400;
}

export function parseDate(value, monthFirst = false) {
  if (typeof value === 'number') return value > 0 && value < serialLimit ? value : null;
  const raw = clean(value);
  if (!raw) return null;
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](.*))?$/);
  if (iso) {
    const serial = serialOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return serial === null ? null : serial + timeFraction(iso[4]);
  }
  const split = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?:[ ,]+(.*))?$/);
  if (!split) return null;
  const year = split[3].length === 2 ? 2000 + Number(split[3]) : Number(split[3]);
  const [month, day] = monthFirst ? [split[1], split[2]] : [split[2], split[1]];
  const serial = serialOf(year, Number(month), Number(day));
  return serial === null ? null : serial + timeFraction(split[4]);
}

export function parseAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let raw = clean(value).replace(/[₫đ]$/i, '').trim();
  if (!raw || raw === '-' || raw === '—') return 0;
  let sign = 1;
  if (/^\(.*\)$/.test(raw)) {
    sign = -1;
    raw = raw.slice(1, -1).trim();
  } else if (/^[+-]/.test(raw)) {
    sign = raw[0] === '-' ? -1 : 1;
    raw = raw.slice(1).trim();
  }
  for (const [group, decimal] of [[',', '.'], ['.', ','], [' ', '.']]) {
    const pattern = new RegExp('^\\d{1,3}(?:\\' + group + '\\d{3})+(?:\\' + decimal + '\\d{1,2})?$');
    if (pattern.test(raw)) return sign * Number(raw.replaceAll(group, '').replace(decimal, '.'));
  }
  if (/^\d+,\d{1,2}$/.test(raw)) raw = raw.replace(',', '.');
  return /^\d+(?:\.\d+)?$/.test(raw) ? sign * Number(raw) : null;
}

export const cents = value => Math.round(value * 100);
export const sameAmount = (left, right) => cents(left) === cents(right);

export function invoiceNumber(value) {
  const number = Number.parseFloat(clean(value).replace(/\s+/g, ''));
  return Number.isFinite(number) ? number : 0;
}
export const invoiceText = value => value > 0 ? pad(value, 8) : '';

export function periodInfo(period) {
  if (!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(period)) throw Error('Chọn tháng cần đối soát.');
  const [year, month] = period.split('-').map(Number);
  const start = serialOf(year, month, 1);
  const end = month === 12 ? serialOf(year + 1, 1, 1) : serialOf(year, month + 1, 1);
  return {
    period, year, month, start, end, label: pad(month) + '/' + year,
    from: period + '-01', to: period + '-' + parts(end - 1).day,
    has: serial => Number.isFinite(serial) && serial >= start && serial < end
  };
}

export function monthLabel(serial) {
  const {year, month} = parts(serial);
  return pad(month) + '/' + year;
}

export function monthStart(serial) {
  const {year, month} = parts(serial);
  return serialOf(year, month, 1);
}

export function voucherOf(value) {
  const token = upper(value);
  if (!/^[A-Z]{3}\d{16}$/.test(token)) return null;
  const date = serialOf(Number(token.slice(7, 11)), Number(token.slice(5, 7)), Number(token.slice(3, 5)));
  const number = Number(token.slice(11));
  return date !== null && number ? {token, date, number, month: monthStart(date)} : null;
}

export function sameSeries(series, example) {
  const left = upper(series);
  const right = upper(example);
  return left.length >= 6 && right.length >= 6 && /^C\d\d/.test(left) && left.slice(3) === right.slice(3);
}

const sharedSeries = 'C26TTP';
const apollo = 'to chuc giao duc va dao tao apollo viet nam';
export const isSharedSeries = series => sameSeries(series, sharedSeries);

export function sharedCenter(company) {
  const issuer = words(company);
  const padded = ' ' + issuer + ' ';
  if (padded.includes(' ' + apollo + ' ') && padded.includes(' tinh thanh hoa ')) return 'TH01.TPU';
  return issuer === apollo || issuer === 'cong ty ' + apollo ? 'HN18.VTP' : '';
}

export function invoiceBelongs(series, company, center) {
  if (!sameSeries(series, center.series)) return false;
  return !isSharedSeries(series) || sharedCenter(company) === upper(center.code);
}

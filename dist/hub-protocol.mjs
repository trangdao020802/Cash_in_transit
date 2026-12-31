import {centerIds, centerScope, regions} from './centers.mjs';
import {clean, periodInfo, serialOf, upper} from './domain.mjs';
import {hdColumns} from './sources.mjs';

export const hubChannel = 'zhn-hub/v2';
export const hubVersion = '2.6.0';
export const hubMatch = 'https://hub24.apollo.vn/*';
export const hubOrigin = 'https://hub24.apollo.vn:7777';
export const retailOrigin = 'https://hub24.apollo.vn:3333';
export const paymentPath = '/report/PaymentList';
export const retailPath = '/retailreport/book-gift-pt-fee';
export const sunPath = '/SunIntergration/dailyinterface';
export const sunPageSize = 100;
export const sunColumns = Object.freeze(['REFERENCE', 'T_DATE', 'ACCOUNT_CODE', 'MAIN_DESC', 'VN_DESC2', 'D_C', 'BASE_AMOUNT', 'L07', 'L08', 'L10']);
// BRs received in the first days of the next month can settle invoices of this period.
export const lateDays = 5;
export const maxRows = 60000;

export const taxOrigin = 'https://hoadondientu.gdt.gov.vn';
// The extension never opens a tab; the site offers these links when a page is needed.
export const openPages = Object.freeze({
  hub: {label: 'Mở Hub', url: hubOrigin + '/'},
  pml: {label: 'Mở Payment List', url: hubOrigin + paymentPath},
  retail: {label: 'Mở RT01', url: retailOrigin + retailPath},
  sun: {label: 'Mở Daily Interface', url: hubOrigin + sunPath},
  tax: {label: 'Mở trang thuế', url: taxOrigin + '/'}
});

const iso = serial => new Date((serial - 25569) * 86400000).toISOString().slice(0, 10);

export function hubJob(job) {
  const source = job?.source;
  if (!['pml', 'retail', 'ctb', 'hd'].includes(source)) throw Error('Nguồn dữ liệu không hợp lệ.');
  const info = periodInfo(job.period);
  const base = {source, period: info.period, from: iso(info.start), to: iso(info.end - 1)};
  if (source === 'hd') {
    const other = Array.isArray(job.other) ? job.other.filter(value => /^\d{10}(?:-\d{3})?$/.test(value)).slice(0, 4) : [];
    return {...base, other, register: job.register === true};
  }
  return {...base, region: job.region, centers: centerScope(job.region, Array.isArray(job.centers) ? job.centers : [])};
}

// Region 1 is North and 2 is South on the Hub. A nationwide choice is read once for each.
export function hubScopes({centers}) {
  const north = new Set(regions.north.centers);
  return [['1', centers.filter(code => north.has(code))], ['2', centers.filter(code => !north.has(code))]]
    .filter(([, codes]) => codes.length).map(([regionId, codes]) => ({regionId, codes, ids: codes.map(code => centerIds[code])}));
}

// Centers go into a Hub address as IDs joined by "_", and `ps` is the number of rows on a page.
export function paymentUrl(job, {regionId, ids}, size) {
  return hubOrigin + paymentPath + '?' + new URLSearchParams({fromDate: job.from, toDate: job.to, region: regionId, centers: ids.join('_'), ps: size});
}

const secret = /token|key|secret|session|auth|pass/i;
function hubPage(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value), {protocol, hostname, username, password, searchParams} = url;
  return protocol === 'https:' && hostname === new URL(hubOrigin).hostname && !username && !password && ![...searchParams.keys()].some(name => secret.test(name)) ? url : null;
}

// The page of a contract or a deposit, which always names its ID.
function contractPage(value) {
  const url = hubPage(value), [, id] = /^\/(?:contract|deposit)\/[a-z-]{1,40}(?:\/(\d{1,15}))?\/?$/i.exec(url?.pathname) ?? [];
  const named = id ?? [...url?.searchParams ?? []].find(([name]) => /^(?:id|contractid|depositid)$/i.test(name))?.[1];
  return url?.origin === hubOrigin && /^\d*[1-9]\d*$/.test(named) ? url.href : '';
}

// Any Hub page but the report itself can be the page of an order.
function orderPage(value) {
  const url = hubPage(value);
  return url && url.pathname !== retailPath && (url.pathname !== '/' || /^#!?\/./.test(url.hash)) ? url.href : '';
}

// The path and the parameter names of an address, without its values.
function shapeOf(value) {
  if (!/^https?:/.test(value ?? '') || !URL.canParse(value)) return '';
  const {pathname, searchParams, hash} = new URL(value);
  return (pathname + (/^#!?\//.test(hash) ? hash.split('?')[0] : '')).replace(/\d+/g, '#') + (searchParams.size ? '?' + [...searchParams.keys()].join('&') : '');
}

// Turns the [code, address, other] cells of a report into {code: address}. The address is always the
// one the Hub put on that code; a code met again keeps its first address. `bare` codes have no address,
// `odd` ones an address that was not accepted, and `shape` shows what such an address looks like.
function linksOf(cells, pattern, accept) {
  const links = new Map(), lost = new Map();
  let shape = '';
  for (const [text, address, other] of cells) {
    const code = upper(text);
    if (!pattern.test(code) || links.has(code)) continue;
    const url = accept(address);
    if (url) {
      links.set(code, url);
      lost.delete(code);
    } else {
      const own = shapeOf(address);
      lost.set(code, lost.get(code) || Boolean(own));
      shape ||= own || shapeOf(other);
    }
  }
  const odd = [...lost.values()].filter(Boolean).length;
  return {links: Object.fromEntries(links), bare: lost.size - odd, odd, shape: lost.size ? shape : ''};
}
export const contractLinks = cells => linksOf(cells, /-(?:CT|DEP)-\d/, contractPage);
export const orderLinks = cells => linksOf(cells, /^(?=.*\d)[A-Z0-9._/-]{6,60}$/, orderPage);

// RT01 is another application, so the size and page are written under every usual name.
export const retailSizes = Object.freeze(['ps', 'pageSize', 'size', 'limit']);
export function retailUrl(job, regionId, centerIds = [], size = 0, page = 1, sizes = retailSizes) {
  const params = new URLSearchParams({regionId, fromDate: job.from, toDate: job.to, isFree: 'false'});
  if (centerIds.length) params.set('centers', centerIds.join('_'));
  if (size) for (const name of sizes) params.set(name, size);
  if (page > 1) for (const name of ['p', 'page']) params.set(name, page);
  return retailOrigin + retailPath + '?' + params;
}

export function sunRanges(job, today) {
  const {end: next} = periodInfo(job.period);
  const ranges = [{from: job.from, to: job.to}];
  if (today >= next) ranges.push({from: iso(next), to: iso(Math.min(today, next + lateDays - 1))});
  return ranges;
}

export const sunParams = (range, region, page) => ({fromDate: range.from, toDate: range.to, sunRegion: region, type: 'CashToBank',
  p: page, ps: sunPageSize, reconciledFromDate: range.from, reconciledToDate: range.to});
export const sunUrl = (range, region) => hubOrigin + sunPath + '?' + new URLSearchParams(sunParams(range, region, 1));

// `key` is how the invoice tool names a search for every sold invoice of the period. Cash-register
// invoices cost a captcha for every page, so they are searched only when a center issues them.
// A month that is still running is searched up to today.
export function taxScope(job, today = todaySerial()) {
  const info = periodInfo(job.period);
  if (today < info.start) throw Error('Kỳ ' + info.label + ' chưa bắt đầu nên chưa có hóa đơn.');
  const [from, to] = [info.start, Math.min(info.end - 1, today)].map(serial => iso(serial).split('-').reverse().join('/'));
  return {from, to, key: ['ban', from, to, job.register ? 'dt,mtt' : 'dt', '', ''].join('|')};
}

const invoiceStates = {1: 'Hóa đơn gốc', 2: 'Hóa đơn thay thế', 3: 'Hóa đơn điều chỉnh', 4: 'Bị thay thế', 5: 'Bị điều chỉnh', 6: 'Đã hủy'};
const officeStates = {0: 'CQT đã nhận', 1: 'Đang kiểm tra điều kiện cấp mã', 2: 'CQT từ chối hóa đơn', 3: 'Đủ điều kiện cấp mã', 4: 'Không đủ điều kiện cấp mã',
  5: 'Đã cấp mã hóa đơn', 6: 'CQT đã nhận không mã', 7: 'Đã kiểm tra định kỳ HĐĐT không có mã', 8: 'CQT đã nhận hóa đơn máy tính tiền'};
export const voidStates = Object.freeze([invoiceStates[4], invoiceStates[6]]);

// The portal sends UTC timestamps; invoice dates follow Vietnam time.
function localSerial(value, withTime) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';
  const serial = (time + 7 * 3600000) / 86400000 + 25569;
  return withTime ? serial : Math.floor(serial);
}

export function taxRow(invoice, index) {
  const row = [index + 1, clean(invoice.khmshdon), clean(invoice.khhdon), clean(invoice.shdon), invoiceStates[invoice.tthai] ?? 'Trạng thái ' + clean(invoice.tthai),
    localSerial(invoice.tdlap), localSerial(invoice.nky, true), officeStates[invoice.ttxly] ?? clean(invoice.ttxly), clean(invoice.mhdon), clean(invoice.nbten),
    clean(invoice.nmten), clean(invoice.nmtnmua), clean(invoice.nmmst), invoice.tgtcthue ?? '', invoice.tgtthue ?? '', invoice.tgtttbso ?? ''];
  if (!row[2] || !row[3] || !row[5] || typeof invoice.tgtttbso !== 'number') {
    throw Error('Cổng thuế trả hóa đơn ' + (row[2] || '?') + ' số ' + (row[3] || '?') + ' thiếu ngày lập hoặc tổng tiền.');
  }
  return row;
}
export const taxColumns = hdColumns;

export const todaySerial = (now = new Date()) => serialOf(now.getFullYear(), now.getMonth() + 1, now.getDate());

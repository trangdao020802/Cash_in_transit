// Stand-ins for the Hub reports, the tax portal and the ZHN site, with synthetic data.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync} from 'node:fs';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {extname, join, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
import {regions} from '../dist/centers.mjs';
import {pmlColumns, retailColumns} from '../dist/sources.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const pad = (value, size = 2) => String(value).padStart(size, '0');
const people = ['An', 'Bình', 'Chi', 'Dũng', 'Hà', 'Lan', 'Minh', 'Nga', 'Phúc', 'Trang'];
export const companies = {'0101000001': 'Công ty TNHH Giáo Dục A', '0101000002-001': 'Tổ chức Giáo dục và Đào tạo Apollo Việt Nam tại tỉnh Thanh Hóa'};
export const branches = [
  {center: 'HN5.NVL', prefix: 'NVL', series: 'C26TVL', l07: 'HN0005.NVL', account: '131NVL01', seller: '0101000001', business: 'AHN'},
  {center: 'HN7.VQ', prefix: 'VQN', series: 'C26TVQ', l07: 'HN0007.VQN', account: '131VQN01', seller: '0101000001', business: 'AHN'},
  {center: 'TH01.TPU', prefix: 'TPU', series: 'C26TTP', l07: 'TH0001.TPU', account: '131TPU01', seller: '0101000002-001', business: 'ATH'}
];

// Every fifth invoice is still in transit at month end; every seventh BR lacks its token.
export function dataset(perCenter = 24) {
  const payments = [], sales = [], invoices = [], ledger = [], bank = [];
  let ref = 0;
  branches.forEach((branch, at) => {
    for (let index = 1; index <= perCenter; index++) {
      const day = 1 + (index * 28 / perCenter | 0), number = index, amount = 1000000 * (at + 2) + index * 1000;
      const student = people[index % 10] + ' ' + branch.prefix + ' ' + index;
      const method = ['Cash', 'Payoo POS', 'Bank Transfer'][index % 3];
      const retail = index % 8 === 0;
      const kind = ['Tuition Cash ', 'Tuition by Card ', 'Tuition by Bank Transfer '][retail ? 0 : index % 3];
      if (retail) {
        sales.push({branch, day, number, amount: amount / 2, student, method: 'Tiền mặt'}, {branch, day, number, amount: amount / 2, student, method: 'Tiền mặt'});
      } else payments.push({branch, day, number, amount, student, method, bank: method === 'Payoo POS' ? 'Payoo POS' : ''});
      invoices.push({branch, day, number, amount, student});
      if (index % 5 === 0) continue;
      const code = 'BRV2610' + pad(++ref, 6);
      const received = Math.min(31, day + 1);
      bank.push([code, received, '112101', kind + branch.prefix, amount, 'D', branch.l07, 'TUIT01']);
      if (index % 7) {
        for (const side of ['C', 'D']) {
          ledger.push({REFERENCE: code, T_DATE: pad(received) + '102026', ACCOUNT_CODE: side === 'C' ? branch.account : '112101', MAIN_DESC: kind, BASE_AMOUNT: amount,
            VN_DESC2: branch.prefix + pad(day) + '102026' + pad(number, 8), D_C: side, L07: branch.l07, L08: 'TUIT01', L10: branch.business});
        }
      }
    }
  });
  return {payments, sales, invoices, ledger, bank};
}

const html = (body, script = '') => '<!DOCTYPE html><meta charset="utf-8"><title>Mô phỏng</title><body>' + body + (script ? '<script>' + script + '</script>' : '');
const table = (heads, rows, id = '') => '<table' + (id ? ' id="' + id + '"' : '') + '><thead><tr>' + heads.map(name => '<th>' + name + '</th>').join('') + '</tr></thead><tbody>' +
  rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
const money = value => value.toLocaleString('en-US');
const centerId = code => String(100 + regions.nationwide.centers.indexOf(code));

// The Hub's Payment List leaves Region blank whatever the address says, and shows rows only
// after Region is chosen and Search is pressed. `mode` is how Search answers:
// 'address' reloads the page with the filter in the address, 'form' redraws the table in
// place, 'manual' has a Region list that is not a <select>, so only a person can pick it.
function paymentPage(url, data, mode) {
  const query = url.searchParams, inPeriod = query.get('fromDate') === '2026-10-01' && query.get('toDate') === '2026-10-31';
  const rows = (inPeriod ? data.payments : []).map((row, index) => ({center: row.branch.center, cells: pmlColumns.map(name => ({'No.': index + 1, 'Center code': row.branch.center, 'Payment type': 'New',
    'Invoice date': pad(row.day) + '/10/2026', 'VAT Invoice No.': pad(row.number, 7), 'Student Name': row.student, KOC: 'Primary', 'Final payment invoice amount': money(row.amount),
    Method: row.method, 'Card Type Bank': row.bank}[name] ?? ''))}));
  const lists = Object.fromEntries(['nationwide', 'north', 'south'].map((name, index) => [index, regions[name].centers.map(code => [centerId(code), code])]));
  const region = mode === 'manual' ? '<ul id="region"><li>Nationwide</li><li data-id="1">North</li><li>South</li></ul>'
    : '<select id="region"><option value="?" selected></option><option value="number:0">Nationwide</option><option value="number:1">North</option><option value="number:2">South</option></select>';
  return html('<div><label>Region</label>' + region + '</div><div><label>Center</label><select id="centers" multiple></select></div><button type="button">Export</button><button type="button" id="search">Search</button>' +
    '<table><tr><td>From</td><td>To</td></tr><tr><td colspan="51">Center summary</td></tr></table><div id="report"></div>' +
    '<div>Show <select id="size"><option value="?" selected></option><option>10</option><option>20</option><option>50</option></select> entries</div>',
  `const mode = ${JSON.stringify(mode)}, rows = ${JSON.stringify(rows)}, lists = ${JSON.stringify(lists)}, heads = ${JSON.stringify(pmlColumns)};
    const query = new URLSearchParams(location.search), at = id => document.getElementById(id), model = {region: null, centers: [], size: null};
    const fill = id => { at('centers').innerHTML = lists[id].map(([value, code]) => '<option value="number:' + value + '">' + code + ' - Center</option>').join(''); model.centers = []; };
    const line = (tag, cells) => '<tr>' + cells.map(cell => '<' + tag + '>' + cell + '</' + tag + '>').join('') + '</tr>';
    const draw = (region, centers, size, page) => {
      const codes = region === null ? [] : lists[region].filter(([id]) => !centers.length || centers.includes(id)).map(item => item[1]);
      const all = rows.filter(row => codes.includes(row.center)), start = (page - 1) * size, part = all.slice(start, start + size);
      at('report').innerHTML = '<table><thead>' + line('th', heads) + '</thead><tbody>' + part.map(row => line('td', row.cells)).join('') + '</tbody></table>' +
        (part.length ? '<div>Showing ' + (start + 1) + ' to ' + (start + part.length) + ' of ' + all.length.toLocaleString('en-US') + ' entries</div>' : '') +
        '<ul class="pagination"><li class="' + (start + part.length < all.length ? '' : 'disabled') + '"><a href="#" id="next">Next</a></li></ul>';
      at('next').onclick = event => { event.preventDefault(); if (start + part.length < all.length) setTimeout(draw, 200, region, centers, size, page + 1); };
    };
    fill(0);
    if (mode === 'manual') for (const item of at('region').children) item.onclick = () => { model.region = item.dataset.id; };
    else at('region').onchange = () => { model.region = at('region').value.split(':')[1]; setTimeout(fill, 500, model.region); };
    at('centers').onchange = () => { model.centers = [...at('centers').selectedOptions].map(option => option.value.split(':')[1]); };
    at('size').onchange = () => { model.size = at('size').value; };
    at('search').onclick = () => {
      if (mode !== 'address') { setTimeout(draw, 400, model.region, model.centers, Number(model.size ?? 20), 1); return; }
      const next = {fromDate: query.get('fromDate'), toDate: query.get('toDate'), region: model.region ?? '', ps: model.size ?? 20};
      if (model.centers.length) next.centers = model.centers.join('_');
      location.search = new URLSearchParams(next);
    };
    const known = mode === 'address' && query.get('centers');
    setTimeout(draw, 300, known ? query.get('region') : null, known ? known.split('_') : [], Math.min(Number(query.get('ps') || 20), 40), Number(query.get('p') || 1));`);
}

// The second table has a heading of two rows, a total on its first line, a selection
// column without a name, and one order code spanning the products of the order.
function retailPage(url, data) {
  const ok = url.searchParams.get('regionId') === '1' && url.searchParams.get('fromDate') === '2026-10-01' && url.searchParams.get('isFree') === 'false';
  const rows = !ok ? [] : data.sales.map((row, index) => retailColumns.map(name => ({'Center code': row.branch.center, 'Center name': 'Center', 'Student name': row.student, 'Order code': 'I' + row.branch.l07 + 'EC' + (index >> 1),
    'E-invoice': row.number, 'Payment date': '10/' + row.day + '/2026', Status: 'Paid', 'Product code': 'SP' + index, 'Product name': 'Sách', Quantity: 1, Price: money(row.amount), Amount: money(row.amount), 'Payment method': row.method}[name] ?? '')));
  return html('<h3>Tổng hợp</h3>' + table(['Center code', 'Order code', 'E-invoice', 'Payment method', 'Amount'], [['HN5.NVL', '1', '1', 'x', '1']]) + '<h3>Báo cáo Đơn hàng và Thanh toán</h3><div id="grid"></div>',
    `const rows = ${JSON.stringify(rows)}, heads = ${JSON.stringify(retailColumns)}, size = 6; let page = 1;
    const line = (tag, cells, span = '') => '<tr>' + cells.map(cell => '<' + tag + span + '>' + cell + '</' + tag + '>').join('') + '</tr>';
    const pair = (first, second) => '<tr><td rowspan="2"></td>' + first.map((cell, index) => '<td' + (index < 9 ? ' rowspan="2"' : '') + '>' + cell + '</td>').join('') + '</tr>' + line('td', second.slice(9));
    const draw = () => {
      const last = Math.max(1, Math.ceil(rows.length / size)), part = rows.slice((page - 1) * size, page * size);
      let body = '<tr aria-hidden="true"><td></td></tr><tr><td colspan="12">Total</td><td>' + rows.length + '</td><td></td><td>1,000</td><td></td></tr>';
      for (let index = 0; index < part.length; index += 2) body += pair(part[index], part[index + 1]);
      document.getElementById('grid').innerHTML = '<table><thead><tr><th rowspan="2"></th><th colspan="9">Order</th><th colspan="6">Product</th></tr>' + line('th', heads) + '</thead></table><table><tbody>' +
        (rows.length ? body : '<tr><td colspan="16">No data</td></tr>') + '</tbody></table>' +
        '<ul class="ant-pagination"><li class="ant-pagination-total-text">' + ((page - 1) * size + 1) + '-' + Math.min(rows.length, page * size) + ' of ' + rows.length + '</li>' +
        '<li class="ant-pagination-next ' + (page < last ? '' : 'ant-pagination-disabled') + '" aria-disabled="' + (page >= last) + '"><button><svg></svg></button></li></ul>';
      document.querySelector('.ant-pagination-next').onclick = () => { if (page < last) { page++; setTimeout(draw, 200); } };
    };
    setTimeout(draw, 300);`);
}

const ledgerPage = data => html('<select><option value="AHN">AHN</option><option value="ATH">ATH</option></select>',
  `const rows = ${JSON.stringify(data.ledger)};
  const service = {getSunDailyInterface: async query => {
    const found = query.fromDate === '2026-10-01' && query.type === 'CashToBank' ? rows.filter(row => row.L10 === query.sunRegion) : [];
    return found.slice((query.p - 1) * query.ps, query.p * query.ps).map(row => ({...row, TotalCount: found.length}));
  }};
  window.angular = {element: () => ({injector: () => ({get: name => name === 'sunIntergrationService' ? service : null}), scope: () => null})};`);

function taxPage(cookie) {
  const signedIn = /jwt=/.test(cookie);
  return html(signedIn ? '<button id="out">Đăng xuất</button>' : '<input id="account"><button id="in">Đăng nhập</button>',
    signedIn ? 'document.getElementById("out").onclick = () => { document.cookie = "jwt=; path=/; max-age=0"; location.reload(); }'
      : 'document.getElementById("in").onclick = () => { document.cookie = "jwt=x." + btoa(JSON.stringify({sub: document.getElementById("account").value, exp: 4000000000})) + ".y; path=/"; location.reload(); }');
}

// Answers the way the portal does: it wants the headers its own page sends, and may ask for
// a captcha before it lists cash-register invoices.
function taxInvoices(request, url, web) {
  const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
  if (!token) return {status: 401, body: {}};
  if (!request.headers['end-point']) return {status: 403, body: {message: 'Forbidden'}};
  if (url.pathname === '/api/captcha') return {body: {key: 'k1', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>'}};
  if (url.pathname.endsWith('/export-xml')) return {status: 500, body: {message: 'Không tồn tại hồ sơ gốc của hóa đơn'}};
  const till = url.pathname.includes('sco-query');
  if (till && web.captcha && url.searchParams.get('cvalue') !== web.captcha) return {status: 403, body: {message: 'Sai mã captcha'}};
  const account = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString()).sub;
  const [from, to] = [...decodeURIComponent(url.search).matchAll(/tdlap=[gl]e=(\d\d)\/(\d\d)\/(\d{4})T/g)].map(([, day, month, year]) => year + month + day);
  const all = web.data.invoices.filter(row => row.branch.seller === account && Boolean(row.till) === till && '202610' + pad(row.day) >= from && '202610' + pad(row.day) <= to);
  if (url.searchParams.get('sort') === 'tdlap:asc') all.reverse();
  const start = Number(url.searchParams.get('state') || 0), size = Number(url.searchParams.get('size'));
  const datas = all.slice(start, start + size).map(row => ({khmshdon: 1, khhdon: row.branch.series, shdon: row.number, tthai: 1, ttxly: 5, tdlap: '2026-10-' + pad(row.day - 1 || 1) + (row.day > 1 ? 'T17:00:00Z' : 'T00:00:00Z'),
    nky: '2026-10-' + pad(row.day) + 'T03:00:00Z', nbten: companies[account], nbmst: account, nmtnmua: row.student, tgtcthue: row.amount, tgtthue: 0, tgtttbso: row.amount, secret: 'không gửi ra ngoài'}));
  return {body: {datas, total: all.length, state: start + size < all.length ? String(start + size) : null}};
}

const types = {'.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.zip': 'application/zip', '.xlsx': 'application/octet-stream', '.woff2': 'font/woff2', '.png': 'image/png'};

// `custom` may answer a request itself and return true.
export async function mockWeb(data = dataset(), custom = () => false) {
  const folder = mkdtempSync(join(tmpdir(), 'zhn-mock-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(folder, 'key.pem'), '-out', join(folder, 'cert.pem'),
    '-days', '2', '-subj', '/CN=mock'], {stdio: 'ignore'});
  const requests = [], web = {data, requests, payment: 'address', captcha: ''};
  const server = createServer({key: readFileSync(join(folder, 'key.pem')), cert: readFileSync(join(folder, 'cert.pem'))}, (request, response) => {
    const url = new URL(request.url, 'https://' + request.headers.host);
    const send = (body, type = 'text/html', status = 200) => { response.writeHead(status, {'content-type': type + '; charset=utf-8'}); response.end(body); };
    if (url.hostname !== 'zhn-doi-soat-hub-gl.vercel.app') requests.push(url.href);
    if (custom(url, response)) return;
    if (url.hostname === 'hub24.apollo.vn') {
      const path = url.pathname.toLowerCase();
      if (path === '/report/paymentlist') return send(paymentPage(url, data, web.payment));
      if (path === '/retailreport/book-gift-pt-fee') return send(retailPage(url, data));
      if (path === '/sunintergration/dailyinterface') return send(ledgerPage(data));
      return send('', 'text/html', 404);
    }
    if (url.hostname === 'hoadondientu.gdt.gov.vn') {
      if (!url.pathname.startsWith('/api/')) return send(taxPage(request.headers.cookie ?? ''));
      const {status = 200, body} = taxInvoices(request, url, web);
      return send(JSON.stringify(body), 'application/json', status);
    }
    try {
      const path = normalize(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname));
      return send(readFileSync(join(dist, path)), types[extname(path)] ?? 'application/octet-stream');
    } catch {
      return send('', 'text/html', 404);
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  const rules = ['hub24.apollo.vn:7777', 'hub24.apollo.vn:3333', 'hoadondientu.gdt.gov.vn', 'zhn-doi-soat-hub-gl.vercel.app'].map(host => 'MAP ' + host + ' 127.0.0.1:' + port).join(',');
  return Object.assign(web, {args: ['--host-resolver-rules=' + rules, '--ignore-certificate-errors', '--no-proxy-server'], close: () => server.close()});
}

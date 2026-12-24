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

function paymentPage(url, data) {
  const query = url.searchParams, region = query.get('region');
  const listed = regions[{0: 'nationwide', 1: 'north', 2: 'south'}[region]].centers;
  const chosen = new Set((query.get('centers') ?? '').split('_').filter(Boolean));
  const all = query.get('fromDate') === '2026-10-01' && query.get('toDate') === '2026-10-31'
    ? data.payments.filter(row => listed.includes(row.branch.center) && (!chosen.size || chosen.has(centerId(row.branch.center)))) : [];
  const size = Math.min(Number(query.get('ps') || 20), 40), page = Number(query.get('p') || 1);
  const part = all.slice((page - 1) * size, page * size);
  const cells = part.map((row, index) => pmlColumns.map(name => ({'No.': index + 1, 'Center code': row.branch.center, 'Payment type': 'New', 'Invoice date': pad(row.day) + '/10/2026',
    'VAT Invoice No.': pad(row.number, 7), 'Student Name': row.student, KOC: 'Primary', 'Final payment invoice amount': money(row.amount), Method: row.method, 'Card Type Bank': row.bank}[name] ?? '')));
  const start = (page - 1) * size;
  const content = '<table><tr><td>From</td><td>To</td></tr><tr><td colspan="51">Center summary</td></tr></table>' + table(pmlColumns, cells) +
    '<div>Showing ' + (all.length ? start + 1 : 0) + ' to ' + (start + part.length) + ' of ' + money(all.length) + ' entries</div><ul class="pagination"><li class="' +
    (start + part.length < all.length ? '' : 'disabled') + '"><a href="#">Next</a></li></ul>';
  return html('<select name="region"><option value="0">Nationwide</option><option value="1">North</option><option value="2">South</option></select><select name="centers" multiple>' +
    listed.map(code => '<option value="number:' + centerId(code) + '">' + code + ' - Center</option>').join('') + '</select><div id="report" aria-busy="true">Loading</div>',
  'setTimeout(() => { const box = document.getElementById("report"); box.removeAttribute("aria-busy"); box.innerHTML = ' + JSON.stringify(content) + '; }, 300)');
}

function retailPage(url, data) {
  const ok = url.searchParams.get('regionId') === '1' && url.searchParams.get('fromDate') === '2026-10-01' && url.searchParams.get('isFree') === 'false';
  const rows = !ok ? [] : data.sales.map((row, index) => retailColumns.map(name => ({'Center code': row.branch.center, 'Center name': 'Center', 'Student name': row.student, 'Order code': 'I' + row.branch.l07 + 'EC' + index,
    'E-invoice': row.number, 'Payment date': '10/' + row.day + '/2026', Status: 'Paid', 'Product name': 'Sách', Quantity: 1, Price: money(row.amount), Amount: money(row.amount), 'Payment method': row.method}[name] ?? '')));
  return html('<h3>Tổng hợp</h3>' + table(['Center code', 'Amount'], [['HN5.NVL', '1']]) + '<h3>Báo cáo Đơn hàng và Thanh toán</h3><div id="grid"></div>',
    `const rows = ${JSON.stringify(rows)}, heads = ${JSON.stringify(retailColumns)}, size = 5; let page = 1;
    const cells = (tag, row) => '<tr>' + row.map(cell => '<' + tag + '>' + cell + '</' + tag + '>').join('') + '</tr>';
    const draw = () => {
      const last = Math.max(1, Math.ceil(rows.length / size));
      document.getElementById('grid').innerHTML = '<table><thead>' + cells('th', heads) + '</thead></table><table><tbody>' +
        (rows.length ? rows.slice((page - 1) * size, page * size).map(row => cells('td', row)).join('') : '<tr><td colspan="15">No data</td></tr>') + '</tbody></table>' +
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

function taxInvoices(request, url, data) {
  const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
  if (!token) return {status: 401, body: {}};
  const account = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString()).sub;
  if (!decodeURIComponent(url.search).includes('search=tdlap=ge=01/10/2026T00:00:00;tdlap=le=31/10/2026T23:59:59')) return {status: 400, body: {}};
  if (url.pathname.includes('sco-query')) return {body: {datas: [], total: 0, state: null}};
  const all = data.invoices.filter(row => row.branch.seller === account);
  const start = Number(url.searchParams.get('state') || 0), size = Number(url.searchParams.get('size'));
  const datas = all.slice(start, start + size).map(row => ({khmshdon: 1, khhdon: row.branch.series, shdon: row.number, tthai: 1, ttxly: 5, tdlap: '2026-10-' + pad(row.day - 1 || 1) + (row.day > 1 ? 'T17:00:00Z' : 'T00:00:00Z'),
    nky: '2026-10-' + pad(row.day) + 'T03:00:00Z', nbten: companies[account], nbmst: account, nmtnmua: row.student, tgtcthue: row.amount, tgtthue: 0, tgtttbso: row.amount, secret: 'không gửi ra ngoài'}));
  return {body: {datas, total: all.length, state: start + size < all.length ? String(start + size) : null}};
}

const types = {'.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.zip': 'application/zip', '.xlsx': 'application/octet-stream', '.woff2': 'font/woff2', '.png': 'image/png'};

export async function mockWeb(data = dataset()) {
  const folder = mkdtempSync(join(tmpdir(), 'zhn-mock-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(folder, 'key.pem'), '-out', join(folder, 'cert.pem'),
    '-days', '2', '-subj', '/CN=mock'], {stdio: 'ignore'});
  const requests = [];
  const server = createServer({key: readFileSync(join(folder, 'key.pem')), cert: readFileSync(join(folder, 'cert.pem'))}, (request, response) => {
    const url = new URL(request.url, 'https://' + request.headers.host);
    const send = (body, type = 'text/html', status = 200) => { response.writeHead(status, {'content-type': type + '; charset=utf-8'}); response.end(body); };
    if (url.hostname !== 'zhn-doi-soat-hub-gl.vercel.app') requests.push(url.href);
    if (url.hostname === 'hub24.apollo.vn') {
      const path = url.pathname.toLowerCase();
      if (path === '/report/paymentlist') return send(paymentPage(url, data));
      if (path === '/retailreport/book-gift-pt-fee') return send(retailPage(url, data));
      if (path === '/sunintergration/dailyinterface') return send(ledgerPage(data));
      return send('', 'text/html', 404);
    }
    if (url.hostname === 'hoadondientu.gdt.gov.vn') {
      if (!url.pathname.startsWith('/api/')) return send(taxPage(request.headers.cookie ?? ''));
      const {status = 200, body} = taxInvoices(request, url, data);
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
  return {data, requests, args: ['--host-resolver-rules=' + rules, '--ignore-certificate-errors', '--no-proxy-server'], close: () => server.close()};
}

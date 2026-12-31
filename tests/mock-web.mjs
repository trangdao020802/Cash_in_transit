// Stand-ins for the Hub reports, the tax portal and the ZHN site, with synthetic data.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync} from 'node:fs';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {extname, join, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
import {centerIds, regions} from '../dist/centers.mjs';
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
          // The Hub may write a column's name in another case than its page does.
          ledger.push({REFERENCE: code, PERIOD: '0102026', T_DATE: pad(received) + '102026', DUE_DATE: null, ACCOUNT_CODE: side === 'C' ? branch.account : '112101', MAIN_DESC: kind, VN_DESC1: 'Thu tiền học phí',
            VN_DESC2: branch.prefix + pad(day) + '102026' + pad(number, 8), VN_DESC3: 'MA02', EN_DESC1: null, EN_DESC2: null, D_C: side, JOURNAL_TYPE: 'CTB', ASSET_CODE: null, ASSET_QTY: 1, ASSET_IND: null, CURRENCY: null,
            CRR_AMOUNT: null, BASE_AMOUNT: amount, COURSE: 'KHOA1', L01: 'MA01', L02: '0', L03: 'MA03', L04: '0', L05: '0', L06: '0', L07: branch.l07, L08: 'TUIT01', L09: 'MA09', L10: branch.business});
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
const centerId = code => centerIds[code];

// The Hub signs people out after a while; every page then shows the sign-in form.
const homePage = signedIn => html(signedIn ? '<h1>Hub</h1><nav><a href="#">1</a><a href="#">Báo cáo <i class="fa fa-angle-right"></i></a></nav>'
  : '<input id="user"><input type="password" id="pass"><button id="in">Đăng nhập</button>',
signedIn ? '' : 'document.getElementById("in").onclick = () => { document.cookie = "hub=1; path=/"; location.href = "/home"; };');

// The page buttons of both reports: numbers around the current page and a bare ">".
const pagerScript = `const pager = (page, last, go) => {
    const shown = Array.from({length: last}, (_, index) => index + 1).filter(value => value === 1 || value === last || Math.abs(value - page) < 2);
    const list = document.createElement('ul');
    list.innerHTML = shown.map(value => '<li' + (value === page ? ' class="active"' : '') + '><a href="#">' + value + '</a></li>').join('') +
      '<li' + (page < last ? '' : ' class="disabled"') + '><a href="#">&gt;</a></li><li' + (page < last ? '' : ' class="disabled"') + '><a href="#">&gt;&gt;</a></li>';
    list.onclick = event => {
      event.preventDefault();
      const label = event.target.closest('a')?.textContent, next = {'>': page + 1, '>>': last}[label] ?? Number(label);
      if (next !== page && next >= 1 && next <= last) setTimeout(go, 100, next);
    };
    return list;
  };`;

// What the live page calls the columns that its exported file names otherwise.
const onlineNames = {'Contract No': 'Contract code', 'Contract type name': 'Contract type', 'Contract business type': 'Business type', 'Status E-invoice': 'Invoice status'};
export const contractOf = ({branch, number, contract}) => contract ?? branch.prefix + '2610-' + (number % 2 ? 'CT' : 'DEP') + '-' + pad(number, 7);
export const contractUrl = row => row.path ?? '/' + (row.number % 2 ? 'contract' : 'deposit') + '/detail/' + (Number(centerId(row.branch.center)) * 1000 + row.number);

// The Hub's Payment List leaves Region blank whatever the address says, but follows the address:
// region, centers and ps. `mode` is what goes differently: 'late' gains a payment after the first
// visit, 'capped' shows 30 rows at most, 'slow' takes six seconds.
function paymentPage(url, data, mode) {
  const query = url.searchParams, inPeriod = query.get('fromDate') === '2026-10-01' && query.get('toDate') === '2026-10-31';
  const ids = (query.get('centers') ?? '').split('_'), side = {1: regions.north.centers, 2: regions.south.centers}[query.get('region')] ?? [];
  const all = (inPeriod ? data.payments : []).filter(({branch}) => side.includes(branch.center) && ids.includes(centerId(branch.center)));
  const asked = Number(query.get('ps') || 20), size = mode === 'capped' ? Math.min(asked, 30) : asked, total = all.length - (mode === 'late' && asked === 50 ? 1 : 0);
  const rows = all.slice(0, Math.min(size, total)).map((row, index) => pmlColumns.map(name => ({'No.': index + 1, 'Center code': row.branch.center, 'Payment type': 'New',
    'Contract No': '<a href="' + contractUrl(row) + '">' + contractOf(row) + '</a>', 'Status E-invoice': row.status ?? 'Paid', 'Invoice date': pad(row.day) + '/10/2026', 'VAT Invoice No.': pad(row.number, 7), 'Student Name': row.student, KOC: 'Primary', 'Final payment invoice amount': money(row.amount),
    Method: row.method, 'Card Type Bank': row.bank}[name] ?? '')));
  return html('<div><label>Region</label><select id="region"><option value="?" selected></option><option>North</option><option>South</option></select></div><button type="button">Search</button>' +
    '<table><tr><td>From</td><td>To</td></tr><tr><td colspan="51">Center summary</td></tr></table><div id="report"></div>' +
    '<div>Show <select id="size"><option value="?" selected></option><option>10</option><option>20</option></select> entries</div>',
  `const rows = ${JSON.stringify(rows)}, total = ${total}, last = ${Math.max(1, Math.ceil(total / size))};
    ${pagerScript}
    const line = (tag, cells) => '<tr>' + cells.map(cell => '<' + tag + '>' + cell + '</' + tag + '>').join('') + '</tr>';
    window.jQuery = {active: 1};
    setTimeout(() => {
      window.jQuery.active = 0;
      const report = document.getElementById('report');
      report.innerHTML = '<table><thead>' + line('th', ${JSON.stringify(pmlColumns.map(name => onlineNames[name] ?? name))}) + '</thead><tbody>' + rows.map(cells => line('td', cells)).join('') + '</tbody></table>' +
        (rows.length ? '<div>Showing 1 to ' + rows.length + ' of ' + total.toLocaleString('en-US') + ' entries</div>' : '');
      if (rows.length) report.append(pager(1, last, () => {}));
    }, ${mode === 'slow' ? 6000 : 300});`);
}

export const orderOf = (row, index) => 'I' + row.branch.l07 + 'EC' + (index >> 1);
export const orderUrl = code => 'https://hub24.apollo.vn:3333/order/detail/' + code.replace(/\D/g, '');

// The second table has a heading of two rows, a total on its first line, a selection column without
// a name, and one order code spanning the products of the order. `mode` is what the address can do:
// 'address' takes centers and pageSize, 'plain' takes neither, 'first' reads only the first center.
// With `lag` a new page shows its number and row count at once and its rows three seconds later.
function retailPage(url, data, mode, lag) {
  const query = url.searchParams, ok = query.get('regionId') === '1' && query.get('fromDate') === '2026-10-01' && query.get('isFree') === 'false';
  const asked = (query.get('centers') ?? '').split('_').filter(Boolean), kept = mode === 'plain' ? [] : mode === 'first' ? asked.slice(0, 1) : asked;
  const size = mode === 'plain' ? 6 : Number(query.get('pageSize') || 6);
  const rows = !ok ? [] : data.sales.filter(row => !kept.length || kept.includes(centerId(row.branch.center))).map((row, index) => retailColumns.map(name => ({'Center code': row.branch.center, 'Center name': 'Center', 'Student name': row.student,
    'Order code': row.bare ? orderOf(row, index) : '<a href="' + orderUrl(orderOf(row, index)) + '">' + orderOf(row, index) + '</a>', 'E-invoice': row.number, 'Payment date': '10/' + row.day + '/2026', Status: row.status ?? 'Paid', 'Product code': row.product ?? 'SP' + index, 'Product name': 'Sách', Quantity: 1,
    Price: money(row.amount), Amount: money(row.amount), 'Payment method': row.method}[name] ?? '')));
  return html('<h3>Tổng hợp</h3>' + table(['Center code', 'Order code', 'E-invoice', 'Payment method', 'Amount'], [['HN5.NVL', '1', '1', 'x', '1']]) + '<h3>Báo cáo Đơn hàng và Thanh toán</h3><div id="grid"></div>',
    `const rows = ${JSON.stringify(rows)}, heads = ${JSON.stringify(retailColumns)}, size = ${size};
    ${pagerScript}
    const line = (tag, cells, span = '') => '<tr>' + cells.map(cell => '<' + tag + span + '>' + cell + '</' + tag + '>').join('') + '</tr>';
    const pair = (first, second) => '<tr><td rowspan="2"></td>' + first.map((cell, index) => '<td' + (index < 9 ? ' rowspan="2"' : '') + '>' + cell + '</td>').join('') + '</tr>' + line('td', second.slice(9));
    const draw = page => {
      const last = Math.max(1, Math.ceil(rows.length / size)), part = rows.slice((page - 1) * size, page * size);
      let body = '<tr aria-hidden="true"><td></td></tr><tr><td colspan="12">Total</td><td>' + rows.length + '</td><td></td><td>1,000</td><td></td></tr>';
      for (let index = 0; index < part.length; index += 2) body += pair(part[index], part[index + 1]);
      const grid = document.getElementById('grid');
      grid.innerHTML = '<table><thead><tr><th rowspan="2"></th><th colspan="9">Order</th><th colspan="6">Product</th></tr>' + line('th', heads) + '</thead></table><table><tbody>' +
        (rows.length ? body : '<tr><td colspan="16">No data</td></tr>') + '</tbody></table>' + (rows.length ? '<div id="count">' + count(page) + '</div>' : '');
      grid.append(pager(page, last, turn));
    };
    const count = page => ((page - 1) * size + 1) + '-' + Math.min(rows.length, page * size) + ' of ' + rows.length;
    const turn = page => {
      if (!${lag}) return draw(page);
      document.getElementById('count').textContent = count(page);
      document.querySelector('#grid ul').replaceWith(pager(page, Math.ceil(rows.length / size), turn));
      setTimeout(draw, 3000, page);
    };
    setTimeout(draw, 300, 1);`);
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
  const start = Number(url.searchParams.get('state') || 0), wanted = Number(url.searchParams.get('size')), size = Math.min(wanted, web.large === 'whole' ? wanted : 50);
  if (!till) {
    web.searches.push({at: Date.now(), id: request.headers['request-id'], size: wanted, sort: url.searchParams.get('sort'), next: Boolean(start)});
    const large = web.searches.filter(search => search.size > 50).length;
    if (wanted > 50 && (web.large === 'refused' || large > web.patience)) return {status: 400, body: {message: 'Số dòng không hợp lệ'}};
  }
  const datas = all.slice(start, start + size).map(row => ({khmshdon: 1, khhdon: row.branch.series, shdon: row.number, tthai: 1, ttxly: 5, tdlap: '2026-10-' + pad(row.day - 1 || 1) + (row.day > 1 ? 'T17:00:00Z' : 'T00:00:00Z'),
    nky: '2026-10-' + pad(row.day) + 'T03:00:00Z', nbten: companies[account], nbmst: account, nmtnmua: row.student, tgtcthue: row.amount, tgtthue: 0, tgtttbso: row.amount, secret: 'không gửi ra ngoài'}));
  // A page that repeats a row of the page before it leaves another row out.
  if (web.slip && start && url.searchParams.get('sort') === 'tdlap:desc') datas[0] = {...datas[0], shdon: all[0].number, khhdon: all[0].branch.series};
  return {body: {datas, total: all.length, state: start + size < all.length ? String(start + size) : null}};
}

const types = {'.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.zip': 'application/zip', '.xlsx': 'application/octet-stream', '.woff2': 'font/woff2', '.png': 'image/png'};

// `custom` may answer a request itself and return true.
export async function mockWeb(data = dataset(), custom = () => false) {
  const folder = mkdtempSync(join(tmpdir(), 'zhn-mock-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(folder, 'key.pem'), '-out', join(folder, 'cert.pem'),
    '-days', '2', '-subj', '/CN=mock'], {stdio: 'ignore'});
  const requests = [], web = {data, requests, payment: 'address', retail: 'address', signedIn: true, framed: true, captcha: '', slip: false, lag: false,
    // How the tax portal answers a search for more than 50 rows: refused, cut to 50, or whole for the first `patience` times.
    large: 'refused', patience: Infinity, searches: []};
  const server = createServer({key: readFileSync(join(folder, 'key.pem')), cert: readFileSync(join(folder, 'cert.pem'))}, (request, response) => {
    const url = new URL(request.url, 'https://' + request.headers.host);
    const send = (body, type = 'text/html', status = 200, headers = {}) => { response.writeHead(status, {'content-type': type + '; charset=utf-8', ...headers}); response.end(body); };
    if (url.hostname !== 'zhn-doi-soat-hub-gl.vercel.app') requests.push(url.href);
    if (custom(url, response)) return;
    if (url.hostname === 'hub24.apollo.vn') {
      const path = url.pathname.toLowerCase();
      if (!web.signedIn && !/hub=1/.test(request.headers.cookie ?? '')) return send(homePage(false));
      if (path === '/home') return send(homePage(true));
      if (path === '/report/paymentlist') return send(paymentPage(url, data, web.payment));
      if (path === '/retailreport/book-gift-pt-fee') return send(retailPage(url, data, web.retail, web.lag), 'text/html', 200, web.framed ? {} : {'x-frame-options': 'DENY'});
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

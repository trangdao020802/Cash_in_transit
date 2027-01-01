import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {ctbColumns, readSource} from '../dist/sources.mjs';
import {readTable} from '../integration/hub-extension/pages.js';
import {readSheets} from '../dist/workbook.mjs';
import {available, hurry, openBrowser, site} from './browser.mjs';
import {centerIds as ids, regions} from '../dist/centers.mjs';
import {day} from './fixtures.mjs';
import {contractOf, contractUrl, mockWeb, orderUrl} from './mock-web.mjs';

const skip = available ? false : 'Máy này không có Playwright.';
const home = 'https://hub24.apollo.vn:7777/home';
let web, context, hubTab;

before(async () => {
  if (skip) return;
  web = await mockWeb();
  context = await openBrowser(web.args);
  hubTab = await context.newPage();
  await hubTab.goto(home);
});
after(async () => {
  await context?.close();
  web?.close();
});

async function openSite() {
  const page = await context.newPage();
  await page.goto(site + 'hub-protocol.mjs');
  return page;
}

const pull = (page, job, onLogin) => {
  const steps = [];
  return page.evaluate(({job}) => new Promise(resolve => {
    const id = crypto.randomUUID(), rows = [], events = [];
    window.addEventListener('message', event => {
      const message = event.data;
      if (message?.direction !== 'bridge' || message.id !== id) return;
      if (message.type === 'started') rows.length = 0;
      if (message.type === 'rows') rows.push(...message.rows);
      else events.push(message);
      if (message.type === 'login') window.asked = message.text;
      if (['done', 'error'].includes(message.type)) resolve({...message, rows, events});
    });
    window.postMessage({channel: 'zhn-hub/v2', direction: 'site', type: 'pull', id, job}, location.origin);
  }), {job}).then(result => ({...result, steps}));
};
const read = (kind, result) => readSource(kind, [{name: kind, rows: [result.headers, ...result.rows].map((cells, index) => ({no: index + 1, cells}))}], '2026-10', 'web');
const hub = {period: '2026-10', region: 'north', centers: ['HN5.NVL', 'HN7.VQ']};

const wantedPayments = () => web.data.payments.filter(row => row.branch.center !== 'TH01.TPU');
const total = rows => rows.reduce((sum, row) => sum + row.amount, 0);

const centerIds = codes => codes.map(code => ids[code]).join('_');
const asked = path => web.requests.map(url => new URL(url)).filter(url => url.pathname === path);

// Runs a pull and checks what every report must respect: no tab is created, and the
// user's Hub tab keeps its page with nothing left behind.
async function quietly(page, job) {
  const created = [], note = tab => created.push(tab.url());
  web.requests.length = 0;
  context.on('page', note);
  const result = await pull(page, job);
  context.off('page', note);
  assert.deepEqual(created, []);
  assert.equal(hubTab.url(), home);
  await hubTab.waitForFunction(() => !document.querySelector('iframe'), null, {timeout: 3000});
  return result;
}

const visits = () => asked('/report/PaymentList').map(url => url.search);
const visit = (region, centers, size) => '?fromDate=2026-10-01&toDate=2026-10-31&region=' + region + '&centers=' + centerIds(centers) + '&ps=' + size;

test('Payment List mở đúng địa chỉ theo center đã chọn, đọc tổng rồi tải đủ một lần', {skip, timeout: 60000}, async () => {
  web.payment = 'address';
  const page = await openSite(), few = await quietly(page, {...hub, source: 'pml'});
  assert.equal(few.type, 'done', few.message);
  const source = read('pml', few), expected = wantedPayments();
  assert.equal(source.rows.length, expected.length);
  assert.equal(total(source.rows), total(expected));
  assert.deepEqual([...new Set(source.rows.map(row => row.center))].sort(), hub.centers);
  assert.deepEqual(few.notes, []);
  assert.deepEqual(visits(), [visit(1, hub.centers, 50)]);
  assert.deepEqual(few.links, Object.fromEntries(expected.map(row => [contractOf(row), 'https://hub24.apollo.vn:7777' + contractUrl(row)])));
  assert.equal(source.rows[0].raw[4], contractOf(expected[0]));

  const centers = [...hub.centers, 'TH01.TPU', 'HN2.TH'], sorted = regions.north.centers.filter(code => centers.includes(code));
  const many = await quietly(page, {...hub, source: 'pml', centers});
  assert.equal(many.type, 'done', many.message);
  assert.ok(web.data.payments.length > 50);
  assert.equal(total(read('pml', many).rows), total(web.data.payments));
  assert.deepEqual(visits(), [visit(1, sorted, 50), visit(1, sorted, web.data.payments.length)]);
  assert.deepEqual(many.notes, ['Center không có dòng nào trong kỳ: HN2.TH.']);
  await page.close();
});

test('Payment List chỉ giữ hóa đơn Paid, và báo mã hợp đồng không có link', {skip, timeout: 60000}, async () => {
  const [first, second] = wantedPayments();
  web.payment = 'address';
  Object.assign(first, {status: 'Adjusted'});
  Object.assign(second, {status: 'Cancelled', path: '/hop-dong/7?ma=x'});
  try {
    const page = await openSite(), result = await quietly(page, {...hub, source: 'pml'});
    assert.equal(result.type, 'done', result.message);
    const source = read('pml', result);
    assert.equal(total(source.rows), total(wantedPayments()) - first.amount - second.amount);
    assert.deepEqual(source.notes, ['Chỉ lấy hóa đơn Paid, đã bỏ 1 dòng Adjusted, 1 dòng Cancelled.']);
    assert.deepEqual(result.notes, ['Chưa gắn được link cho 1 mã hợp đồng: 1 mã có địa chỉ lạ. Link trên Hub có dạng /hop-dong/#?ma.']);
    assert.ok(!(contractOf(second) in result.links));
    await page.close();
  } finally {
    for (const row of [first, second]) { delete row.status; delete row.path; }
  }
});

test('Payment List của South dùng vùng 2, Nationwide gộp cả hai vùng', {skip, timeout: 60000}, async () => {
  const south = {...web.data.payments[0], branch: {...web.data.payments[0].branch, center: 'HCM1.DBP'}};
  web.data.payments.push(south);
  try {
    web.payment = 'address';
    const page = await openSite();
    const one = await quietly(page, {...hub, source: 'pml', region: 'south', centers: ['HCM1.DBP']});
    assert.equal(one.type, 'done', one.message);
    assert.deepEqual([one.rows.length, visits()], [1, [visit(2, ['HCM1.DBP'], 50)]]);
    const both = await quietly(page, {...hub, source: 'pml', region: 'nationwide', centers: ['HCM1.DBP', ...hub.centers]});
    assert.equal(both.type, 'done', both.message);
    assert.equal(total(read('pml', both).rows), total(wantedPayments()));
    assert.deepEqual(visits(), [visit(1, hub.centers, 50), visit(2, ['HCM1.DBP'], 50)]);
    await page.close();
  } finally {
    web.data.payments.pop();
  }
});

test('Payment List có thêm dòng giữa chừng thì tải lại, thiếu dòng thì không nạp', {skip, timeout: 60000}, async () => {
  const page = await openSite(), centers = ['HN5.NVL', 'TH01.TPU', 'HN7.VQ'], count = web.data.payments.length;
  web.payment = 'late';
  const late = await quietly(page, {...hub, source: 'pml', centers});
  assert.equal(late.type, 'done', late.message);
  assert.deepEqual([late.rows.length, visits()], [count, [visit(1, centers, 50), visit(1, centers, count - 1), visit(1, centers, count)]]);
  web.payment = 'capped';
  const capped = await quietly(page, {...hub, source: 'pml', centers});
  web.payment = 'address';
  assert.equal(capped.type, 'error');
  assert.match(capped.message, new RegExp('Payment List báo ' + count + ' dòng nhưng đọc được 30'));
  assert.equal(visits().length, 2);
  await page.close();
});

const wantedSales = () => web.data.sales.filter(row => row.branch.center !== 'TH01.TPU');
test('hợp đồng thu nhiều lần, địa chỉ khác nhau ở từng lần, vẫn có link', {skip, timeout: 60000}, async () => {
  const [first, , second] = wantedPayments(), url = contractUrl(first), code = contractOf(first);
  web.payment = 'address';
  Object.assign(first, {path: url + '?paymentId=71'});
  Object.assign(second, {contract: code, path: url + '?paymentId=72'});
  try {
    const page = await openSite(), result = await quietly(page, {...hub, source: 'pml'});
    assert.equal(result.type, 'done', result.message);
    assert.deepEqual([result.notes, result.links[code]], [[], 'https://hub24.apollo.vn:7777' + url + '?paymentId=71']);
    await page.close();
  } finally {
    for (const row of [first, second]) { delete row.contract; delete row.path; }
  }
});

test('RT01 lấy bảng số 2 đủ dòng của đúng center đã chọn dù tiêu đề hai tầng, có dòng tổng và ô gộp', {skip, timeout: 60000}, async () => {
  web.retail = 'address';
  const page = await openSite();
  const result = await quietly(page, {...hub, source: 'retail'});
  assert.equal(result.type, 'done', result.message);
  const expected = wantedSales();
  assert.deepEqual([result.headers.length, result.rows.length, result.notes], [16, expected.length, []]);
  const source = read('retail', result);
  assert.equal(total(source.rows), total(expected));
  assert.equal(new Set(source.rows.map(row => row.invoice + row.center)).size, expected.length / 2);
  assert.deepEqual(result.links, Object.fromEntries(source.rows.map(row => [row.order, orderUrl(row.order)])));
  const sizes = asked('/retailreport/book-gift-pt-fee').map(url => [url.searchParams.get('centers'), url.searchParams.get('pageSize')]);
  assert.deepEqual(sizes, [[centerIds(hub.centers), null], [centerIds(hub.centers), String(expected.length)]]);
  await page.close();
});

for (const [mode, name, notes] of [['plain', 'trang bỏ qua center và số dòng trên địa chỉ', 1], ['first', 'trang chỉ nhận một center', 1]]) {
  test('RT01 vẫn đủ dòng khi ' + name, {skip, timeout: 120000}, async () => {
    web.retail = mode;
    const page = await openSite();
    const result = await quietly(page, {...hub, source: 'retail'});
    web.retail = 'address';
    assert.equal(result.type, 'done', result.message);
    assert.equal(result.rows.length, web.data.sales.length);
    assert.equal(result.notes.length, notes);
    assert.match(result.notes[0], /chỉ giữ center đã chọn/);
    await page.close();
  });
}

test('RT01 đổi số trang trước, đổi dòng sau thì vẫn không đọc trùng trang', {skip, timeout: 60000}, async () => {
  Object.assign(web, {retail: 'plain', lag: true});
  const page = await openSite();
  const result = await quietly(page, {...hub, source: 'retail'});
  Object.assign(web, {retail: 'address', lag: false});
  assert.equal(result.type, 'done', result.message);
  assert.equal(result.rows.length, web.data.sales.length);
  assert.equal(total(read('retail', result).rows), total(web.data.sales));
  await page.close();
});

test('RT01 không cho đọc nền thì đọc trên tab RT01 người dùng mở, rồi trả tab về chỗ cũ', {skip, timeout: 60000}, async () => {
  web.framed = false;
  const page = await openSite();
  const running = pull(page, {...hub, source: 'retail'});
  await page.waitForFunction(() => window.asked?.includes('Mở RT01 trên một tab'), null, {timeout: 20000});
  const report = await context.newPage(), address = 'https://hub24.apollo.vn:3333/retailreport/book-gift-pt-fee';
  await report.goto(address);
  const result = await running;
  web.framed = true;
  assert.equal(result.type, 'done', result.message);
  assert.equal(result.rows.length, wantedSales().length);
  await report.waitForURL(address);
  await report.close();
  await page.close();
});

test('chưa có tab Hub, rồi phiên hết hạn: chờ người dùng mở và đăng nhập, không tự tạo tab', {skip, timeout: 60000}, async () => {
  web.payment = 'address';
  const page = await openSite();
  await hubTab.goto('about:blank');
  web.signedIn = false;
  const created = [], note = tab => created.push(tab);
  context.on('page', note);
  const running = pull(page, {...hub, source: 'pml'});
  await page.waitForFunction(() => window.asked?.includes('Mở Hub và đăng nhập'));
  await hubTab.goto('https://hub24.apollo.vn:7777/');
  await page.waitForFunction(() => window.asked?.includes('Đăng nhập lại trên tab Hub'), null, {timeout: 20000});
  await hubTab.click('#in');
  const result = await running;
  context.off('page', note);
  web.signedIn = true;
  assert.equal(result.type, 'done', result.message);
  assert.equal(result.events.find(event => event.type === 'login').open, 'hub');
  assert.equal(result.rows.length, wantedPayments().length);
  assert.deepEqual([created.length, hubTab.url()], [0, home]);
  await page.close();
});

test('báo lỗi kèm mô tả trang, không kèm dữ liệu khách hàng', {skip, timeout: 60000}, async () => {
  web.payment = 'address';
  const page = await openSite();
  const result = await quietly(page, {...hub, source: 'pml', period: '2026-09'});
  assert.equal(result.type, 'error');
  assert.match(result.message, /không có dòng nào cho Region North và 2 center/);
  assert.match(result.detail, /report\/PaymentList\?fromDate,toDate,region,centers,ps · bảng /);
  assert.ok(!web.data.payments.some(row => result.detail.includes(row.student)));
  await page.close();
});

test('tiện ích bị Chrome dừng giữa chừng thì tự lấy lại từ đầu', {skip, timeout: 60000}, async () => {
  web.payment = 'slow';
  const page = await openSite();
  const running = pull(page, {...hub, source: 'pml'});
  await page.waitForTimeout(3000);
  const session = await context.browser().newBrowserCDPSession();
  const {targetInfos} = await session.send('Target.getTargets');
  await session.send('Target.closeTarget', {targetId: targetInfos.find(target => target.type === 'service_worker').targetId});
  const result = await running;
  web.payment = 'address';
  assert.equal(result.type, 'done', result.message);
  assert.equal(result.events.filter(event => event.type === 'started').length, 2);
  assert.equal(result.rows.length, wantedPayments().length);
  await hubTab.waitForFunction(() => !document.querySelector('iframe'));
  await page.close();
});

test('nhận đúng nút sang trang dù trang vẽ kiểu nào', {skip, timeout: 30000}, async () => {
  const page = await openSite();
  const next = async (pager, count = 'Showing 1 to 2 of 9 entries') => {
    await page.setContent('<nav><ul><li><a href="#">Báo cáo <i class="fa fa-angle-right"></i></a></li></ul></nav><table><thead><tr><th>Code</th></tr></thead><tbody><tr><td>A</td></tr><tr><td>B</td></tr></tbody></table><p>' + count + '</p>' + pager);
    await page.evaluate(() => document.addEventListener('click', event => { event.preventDefault(); document.title = event.target.closest('[id]')?.id ?? 'sai'; }));
    const {clicked} = await page.evaluate(readTable, {path: '/hub-protocol.mjs', query: {}, anchor: ['code'], keys: ['code'], next: true});
    return clicked ? page.title() : null;
  };
  const item = (text, id, name = '') => '<li class="' + name + '"><a href="#" id="' + id + '">' + text + '</a></li>';
  assert.equal(await next('<ul>' + item('1', 'one', 'active') + item('2', 'two') + item('3', 'three') + '</ul>'), 'two');
  assert.equal(await next('<ul>' + item('1', 'one') + item('2', 'two') + '</ul>'), 'two');
  assert.equal(await next('<ul class="pagination">' + item('«', 'first', 'disabled') + item('‹', 'back', 'disabled') + item('›', 'next') + item('»', 'last') + '</ul>'), 'next');
  assert.equal(await next('<div class="dataTables_paginate"><a id="prev" class="disabled">Trước</a><a id="after">Sau</a></div>'), 'after');
  assert.equal(await next('<div class="pager"><button id="back"><i class="fa fa-angle-left"></i></button><button id="next"><i class="fa fa-angle-right"></i></button><button id="end"><i class="fa fa-angle-double-right"></i></button></div>'), 'next');
  assert.equal(await next('<ul class="ant-pagination"><li id="item" class="ant-pagination-item-active"><a>1</a></li><li id="after" class="ant-pagination-next"><button><svg data-icon="right"></svg></button></li></ul>'), 'after');
  assert.equal(await next('<ul>' + item('1', 'one') + item('5', 'five', 'active') + item('&gt;', 'next', 'disabled') + '</ul>', 'Showing 9 to 9 of 9 entries'), null);
  assert.equal(await next(''), null);
  await page.close();
});

test('CTB lấy cả AHN và ATH', {skip, timeout: 60000}, async () => {
  const page = await openSite();
  const result = await quietly(page, {...hub, source: 'ctb'});
  assert.equal(result.type, 'done', result.message);
  const source = read('ctb', result);
  assert.equal(source.rows.length, web.data.ledger.length);
  assert.deepEqual([...new Set(source.rows.map(row => row.business))], ['AHN', 'ATH']);
  assert.deepEqual(result.headers, [...ctbColumns]);
  assert.deepEqual([result.notes.filter(note => /cột/.test(note)), source.notes], [[], []]);
  const [first] = web.data.ledger;
  assert.deepEqual(source.rows[0].raw, [first.REFERENCE, '0102026', first.T_DATE, '', first.ACCOUNT_CODE, first.MAIN_DESC, 'Thu tiền học phí', first.VN_DESC2, 'MA02', '', '', first.D_C, 'CTB', '', 1, '', '', '', first.BASE_AMOUNT, 'KHOA1',
    'MA01', '0', 'MA03', '0', '0', '0', first.L07, 'TUIT01', 'MA09', first.L10]);

  // A column that the Hub calls something else is named, together with the names that are left over.
  const kept = web.data.ledger.map(row => ({...row}));
  for (const row of web.data.ledger) { row.COURSE_ID = row.COURSE; delete row.COURSE; }
  const other = await quietly(page, {...hub, source: 'ctb'});
  web.data.ledger.splice(0, Infinity, ...kept);
  assert.match(other.notes.at(-1), /^Hub gọi các cột còn lại là: COURSE_ID\.$/);
  assert.match(read('ctb', other).notes[0], /^CTB không có 1 cột nên để trống: COURSE\.$/);
  await page.close();
});

const invoiceDays = source => source.rows.map(row => row.date - day(1) + 1);

test('hóa đơn bán ra lấy bằng công cụ Tải HĐ hàng loạt, lần lượt hai tài khoản', {skip, timeout: 90000}, async () => {
  const page = await openSite();
  const signIn = async (portal, account) => {
    await portal.fill('#account', account);
    await portal.click('#in');
  };
  web.data.invoices.filter((row, index) => index % 10 === 0).forEach(row => { row.till = true; });
  web.captcha = 'ab12';
  const first = pull(page, {source: 'hd', period: '2026-10', register: true});
  await page.waitForFunction(() => window.asked?.includes('Mở trang thuế và đăng nhập'));
  const portal = await context.newPage();
  await portal.goto('https://hoadondientu.gdt.gov.vn/');
  await page.waitForFunction(() => window.asked?.includes('captcha'));
  await signIn(portal, '0101000001');
  await hurry(portal);
  // The portal asks for a captcha before it lists cash-register invoices; the user types it into the tool.
  for (let part = 1; part <= 2; part++) {
    await portal.locator('#capt', {hasText: 'đoạn ' + part + '/2'}).waitFor();
    await portal.locator('#capok:enabled').waitFor();
    await page.waitForFunction(() => window.asked?.includes('mã xác nhận'));
    await portal.fill('#capin', 'ab12');
    await portal.click('#capok');
  }
  const one = await first;
  assert.equal(one.type, 'done', one.message);
  assert.deepEqual(one.accounts, ['0101000001']);
  const asked = one.events.filter(event => event.type === 'login').map(event => event.text).join(' ');
  assert.match(asked, /captcha/);
  assert.match(asked, /mã xác nhận/);
  assert.equal(JSON.stringify(one).includes('không gửi ra ngoài'), false);
  assert.equal(await portal.locator('#qtt-hd-host').count(), 0);

  web.captcha = '';
  const second = pull(page, {source: 'hd', period: '2026-10', other: one.accounts, register: true});
  await page.waitForFunction(() => window.asked?.includes('tài khoản còn lại'));
  await portal.click('#out');
  await signIn(portal, '0101000002-001');
  await hurry(portal);
  const two = await second;
  assert.equal(two.type, 'done', two.message);
  assert.deepEqual(two.accounts, ['0101000002-001']);
  const sources = [read('hd', one), read('hd', two)];
  assert.equal(sources[0].rows.length + sources[1].rows.length, web.data.invoices.length);
  assert.equal(sources[0].rows[0].status, 'Hóa đơn gốc');
  assert.deepEqual(sources.flatMap(invoiceDays).sort((a, b) => a - b), web.data.invoices.map(row => row.day).sort((a, b) => a - b));
  await page.close();
});

// Signs in to the tax portal with enough invoices for several pages, and pulls them at the given pace.
async function manyInvoices(work) {
  const page = await openSite(), before = web.data.invoices, seller = '0101000001';
  const portal = context.pages().find(tab => tab.url().includes('hoadondientu')) ?? await context.newPage();
  await portal.goto('https://hoadondientu.gdt.gov.vn/');
  if (await portal.locator('#out').count()) await portal.click('#out');
  await portal.fill('#account', seller);
  await portal.click('#in');
  await portal.locator('#out').waitFor();
  const list = before.map(({till, ...row}) => row), last = list.filter(row => row.branch.center === 'HN5.NVL').at(-1);
  for (let extra = 1; extra <= 130; extra++) list.push({...last, number: last.number + extra, day: 1 + extra % 28});
  const run = async (gap, job) => {
    web.requests.length = web.searches.length = 0;
    const result = pull(page, {source: 'hd', period: '2026-10', ...job});
    await portal.waitForFunction(gap => window.__qttHD && (window.__qttHD.state.traNghi = gap), gap, {timeout: 20000});
    const {type, message, rows, events} = await result;
    assert.equal(type, 'done', message);
    assert.equal(await portal.locator('#qtt-hd-host').count(), 0);
    assert.equal(await portal.evaluate(() => /native code/.test(window.fetch)), true);
    const sorts = web.requests.map(url => new URL(url)).filter(url => url.pathname.endsWith('/invoices/sold')).map(url => url.pathname + ' ' + url.searchParams.get('sort'));
    return {numbers: rows.map(row => row[2] + ' ' + row[3]).sort(), sorts, searches: [...web.searches], texts: events.map(event => event.text ?? '').join('\n')};
  };
  const wanted = () => web.data.invoices.filter(row => row.branch.seller === seller).map(row => row.branch.series + ' ' + row.number).sort();
  try {
    web.data.invoices = list;
    await work({run, wanted, list});
  } finally {
    Object.assign(web, {captcha: '', slip: false, large: 'refused', patience: Infinity});
    web.data.invoices = before;
  }
  await page.close();
}

test('hóa đơn bán ra chỉ tra một lượt khi đã đủ số, thiếu thì mới quét đối chiếu', {skip, timeout: 80000}, async () => {
  await manyInvoices(async ({run, wanted, list}) => {
    // Cash-register invoices would need a captcha here, so asking for them would stall the pull.
    web.captcha = 'ab12';
    const quick = await run(1500);
    assert.deepEqual(quick.numbers, wanted());
    assert.deepEqual([...new Set(quick.sorts)], ['/api/query/invoices/sold tdlap:desc']);
    // Asking for the whole list costs one search, and only once when the portal refuses it.
    const small = quick.searches.filter(({size}) => size === 50).length;
    assert.ok(small >= 4 && small <= 5, String(small));
    assert.equal(quick.searches.length, small + 1);
    assert.match(quick.texts, /trang thuế chỉ cho 50 dòng mỗi lần/);
    assert.match(quick.texts, /Đang lấy hóa đơn đến \d\d\/10\/2026 · \d+\/\d+/);

    web.slip = true;
    const slipped = await run(20);
    assert.deepEqual(slipped.numbers, wanted());
    assert.ok(slipped.sorts.some(sort => sort.endsWith('tdlap:asc')));

    web.slip = false;
    web.data.invoices = list.filter(row => row.number !== 100);
    const gap = await run(20);
    assert.deepEqual(gap.numbers, wanted());
    assert.ok(gap.sorts.some(sort => sort.endsWith('tdlap:asc')));
  });
});

test('trang thuế cho lấy nhiều dòng thì mỗi đoạn ngày chỉ cần một lần gọi', {skip, timeout: 60000}, async () => {
  await manyInvoices(async ({run, wanted}) => {
    web.large = 'whole';
    const {numbers, searches, texts} = await run(1500);
    assert.deepEqual(numbers, wanted());
    assert.equal(searches[0].size, 50);
    assert.ok(searches.slice(1).every(({size, sort}) => size > 50 && sort === 'tdlap:desc'), JSON.stringify(searches));
    assert.ok(searches.length <= 4, String(searches.length));
    assert.doesNotMatch(texts, /50 dòng/);
    // The searches the extension adds keep the tool's pace, and none of them repeats a request id.
    const waits = searches.slice(1).map(({at}, index) => at - searches[index].at);
    assert.ok(waits.every(wait => wait >= 1450), waits.join());
    assert.equal(new Set(searches.map(({id}) => id)).size, searches.length);
  });
});

test('trang thuế cắt còn 50 dòng, hoặc đổi ý giữa chừng, thì vẫn lấy đủ hóa đơn', {skip, timeout: 60000}, async () => {
  await manyInvoices(async ({run, wanted}) => {
    web.large = 'cut';
    const cut = await run(1500);
    assert.deepEqual(cut.numbers, wanted());
    assert.equal(cut.searches.filter(({size}) => size > 50).length, 1);
    assert.ok(cut.searches.every(({sort}) => sort === 'tdlap:desc'));

    Object.assign(web, {large: 'whole', patience: 1});
    const changed = await run(1500);
    assert.deepEqual(changed.numbers, wanted());
    assert.equal(changed.searches.filter(({size}) => size > 50).length, 2);
    assert.ok(changed.searches.every(({sort}) => sort === 'tdlap:desc'));
  });
});

test('có hóa đơn máy tính tiền thì vẫn lấy cả danh sách hóa đơn điện tử một lần', {skip, timeout: 60000}, async () => {
  await manyInvoices(async ({run, wanted, list}) => {
    web.large = 'whole';
    web.data.invoices = list.map((row, index) => index % 10 ? row : {...row, till: true});
    const {numbers, searches} = await run(20, {register: true});
    assert.deepEqual(numbers, wanted());
    // The tool still compares two searches when cash-register invoices are included.
    assert.ok(searches.some(({sort}) => sort === 'tdlap:asc'));
    assert.equal(searches.filter(({size}) => size === 50).length, 1);
  });
});

test('hóa đơn của tháng đang chạy chỉ tra đến hôm nay', {skip, timeout: 60000}, async () => {
  const page = await openSite(), portal = context.pages().find(tab => tab.url().includes('hoadondientu')) ?? await context.newPage();
  await portal.goto('https://hoadondientu.gdt.gov.vn/');
  if (!await portal.locator('#out').count()) {
    await portal.fill('#account', '0101000001');
    await portal.click('#in');
    await portal.locator('#out').waitFor();
  }
  const now = new Date(), two = value => String(value).padStart(2, '0'), month = two(now.getMonth() + 1), year = now.getFullYear();
  const today = two(now.getDate()) + '/' + month + '/' + year, ending = new Date(year, now.getMonth() + 1, 0).getDate() === now.getDate();
  web.requests.length = 0;
  const running = pull(page, {source: 'hd', period: year + '-' + month});
  await hurry(portal);
  const result = await running;
  assert.equal(result.type, 'done', result.message);
  const ends = web.requests.map(url => /sold\?.*tdlap=le=([\d/]+)/.exec(decodeURIComponent(url))?.[1]).filter(Boolean).map(text => text.split('/').reverse().join());
  assert.equal(ends.sort().at(-1), today.split('/').reverse().join());
  assert.deepEqual(result.notes, ending ? [] : ['Tháng chưa kết thúc: hóa đơn mới lấy đến hết ngày ' + today + '. Lấy lại khi hết tháng.']);
  await page.close();
});

test('file ZIP tự tải bằng công cụ nạp được như lấy từ web', {skip, timeout: 60000}, async () => {
  const portal = await context.newPage();
  await portal.goto('https://hoadondientu.gdt.gov.vn/');
  if (await portal.locator('#out').count()) await portal.click('#out');
  await portal.fill('#account', '0101000001');
  await portal.click('#in');
  await portal.locator('#out').waitFor();
  const run = async direction => {
    await portal.evaluate(direction => {
      document.getElementById('qtt-hd-host')?.shadowRoot.getElementById('bx').click();
      for (const [key, value] of Object.entries({dir: direction, tu: '01/10/2026', den: '31/10/2026'})) localStorage.setItem('qtt-hd-' + key, value);
    }, direction);
    await portal.addScriptTag({path: fileURLToPath(new URL('../integration/hub-extension/tai-hd-hang-loat.js', import.meta.url))});
    await portal.evaluate(() => Object.assign(window.__qttHD.state, {traNghi: 20, gap: 1}));
    await portal.click('#bfind');
    await portal.locator('#bdl:enabled').waitFor();
    const ready = portal.waitForEvent('download');
    await portal.click('#bdl');
    const download = await ready;
    return new File([readFileSync(await download.path())], download.suggestedFilename());
  };
  const file = await run('ban');
  assert.match(file.name, /^HoaDon_BanRa_0101000001_01102026-31102026\.zip$/);
  const source = readSource('hd', await readSheets(file), '2026-10', file.name);
  const expected = web.data.invoices.filter(row => row.branch.seller === '0101000001');
  assert.equal(source.rows.length, expected.length);
  assert.equal(source.rows.reduce((sum, row) => sum + row.total, 0), total(expected));
  assert.deepEqual([source.rows[0].status, source.rows[0].company], ['Hóa đơn gốc', 'Công ty TNHH Giáo Dục A']);
  assert.deepEqual(new Set(source.rows.map(row => row.customer || row.buyer)), new Set(expected.map(row => row.student)));
  await assert.rejects(readSheets(new File([file], file.name.replace('.zip', '_mot-phan.zip'))), /chưa đủ hóa đơn/);
  await portal.close();
});

test('dừng khi công cụ hóa đơn đang quét thì đóng công cụ', {skip, timeout: 60000}, async () => {
  const page = await openSite();
  const portal = context.pages().find(tab => tab.url().includes('hoadondientu'));
  const ids = page.evaluate(() => new Promise(resolve => {
    const id = crypto.randomUUID();
    window.addEventListener('message', event => { if (event.data?.id === id && event.data.type === 'started') resolve(id); });
    window.postMessage({channel: 'zhn-hub/v2', direction: 'site', type: 'pull', id, job: {source: 'hd', period: '2026-10'}}, location.origin);
  }));
  const id = await ids;
  await portal.waitForFunction(() => window.__qttHD?.state.busy, null, {timeout: 20000});
  await page.evaluate(id => window.postMessage({channel: 'zhn-hub/v2', direction: 'site', type: 'cancel', id}, location.origin), id);
  await portal.waitForFunction(() => !window.__qttHD && !document.getElementById('qtt-hd-host'), null, {timeout: 10000});
  await page.close();
});

test('phạm vi sai bị từ chối trước khi mở trang nào', {skip, timeout: 30000}, async () => {
  const page = await openSite();
  const before = web.requests.length;
  const result = await pull(page, {...hub, source: 'pml', region: 'south'});
  assert.deepEqual([result.type, result.message], ['error', 'Chọn ít nhất một center thuộc vùng South.']);
  assert.equal(web.requests.length, before);
  await page.close();
});

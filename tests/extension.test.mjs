import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {readSource} from '../dist/sources.mjs';
import {readSheets} from '../dist/workbook.mjs';
import {available, hurry, openBrowser, site} from './browser.mjs';
import {day} from './fixtures.mjs';
import {mockWeb} from './mock-web.mjs';

const skip = available ? false : 'Máy này không có Playwright.';
let web, context;

before(async () => {
  if (skip) return;
  web = await mockWeb();
  context = await openBrowser(web.args);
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

for (const [mode, name] of [['address', 'Hub ghi bộ lọc lên địa chỉ và giới hạn cỡ trang'], ['form', 'Hub giữ nguyên địa chỉ và lật từng trang']]) {
  test('Payment List tự chọn Region, Center rồi lấy đủ dòng khi ' + name, {skip, timeout: 60000}, async () => {
    web.payment = mode;
    const page = await openSite();
    const result = await pull(page, {...hub, source: 'pml'});
    assert.equal(result.type, 'done', result.message);
    const source = read('pml', result), expected = wantedPayments();
    assert.equal(source.rows.length, expected.length);
    assert.ok(expected.length > 40);
    assert.equal(total(source.rows), total(expected));
    assert.deepEqual(result.notes, []);
    assert.equal(result.events.some(event => event.type === 'login'), false);
    assert.equal(context.pages().filter(tab => tab.url().includes('hub24')).length, 0);
    await page.close();
  });
}

test('Payment List chờ người dùng chọn khi không tự chọn được Region', {skip, timeout: 120000}, async () => {
  web.payment = 'manual';
  const page = await openSite();
  const opened = context.waitForEvent('page');
  const running = pull(page, {...hub, source: 'pml'});
  const report = await opened;
  await page.waitForFunction(() => window.asked?.includes('chọn Region North'), null, {timeout: 90000});
  await report.click('#region li:nth-child(2)');
  await report.selectOption('#size', '50');
  await report.click('#search');
  const result = await running;
  assert.equal(result.type, 'done', result.message);
  assert.equal(result.rows.length, web.data.payments.length);
  await report.close();
  await page.close();
});

test('RT01 lấy bảng số 2 qua mọi trang dù tiêu đề hai tầng, có dòng tổng và ô gộp', {skip, timeout: 60000}, async () => {
  const page = await openSite();
  const result = await pull(page, {...hub, source: 'retail'});
  assert.equal(result.type, 'done', result.message);
  assert.deepEqual([result.headers.length, result.rows.length], [16, web.data.sales.length]);
  const source = read('retail', result);
  assert.equal(total(source.rows), total(web.data.sales));
  assert.deepEqual([...new Set(source.rows.map(row => row.invoice))].length, new Set(web.data.sales.map(row => row.number)).size);
  await page.close();
});

test('tiện ích bị Chrome dừng giữa chừng thì tự lấy lại từ đầu', {skip, timeout: 60000}, async () => {
  web.payment = 'form';
  const page = await openSite();
  const running = pull(page, {...hub, source: 'pml'});
  await page.waitForTimeout(3000);
  const session = await context.browser().newBrowserCDPSession();
  const {targetInfos} = await session.send('Target.getTargets');
  await session.send('Target.closeTarget', {targetId: targetInfos.find(target => target.type === 'service_worker').targetId});
  const result = await running;
  assert.equal(result.type, 'done', result.message);
  assert.equal(result.events.filter(event => event.type === 'started').length, 2);
  assert.equal(result.rows.length, wantedPayments().length);
  await page.close();
});

test('CTB lấy cả AHN và ATH', {skip, timeout: 60000}, async () => {
  const page = await openSite();
  const result = await pull(page, {...hub, source: 'ctb'});
  assert.equal(result.type, 'done', result.message);
  const source = read('ctb', result);
  assert.equal(source.rows.length, web.data.ledger.length);
  assert.deepEqual([...new Set(source.rows.map(row => row.business))], ['AHN', 'ATH']);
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
  const portalReady = context.waitForEvent('page');
  const first = pull(page, {source: 'hd', period: '2026-10'});
  const portal = await portalReady;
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
  const second = pull(page, {source: 'hd', period: '2026-10', other: one.accounts});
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

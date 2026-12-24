import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {readSource} from '../dist/sources.mjs';
import {available, openBrowser, site} from './browser.mjs';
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
      if (message.type === 'rows') rows.push(...message.rows);
      else events.push(message);
      if (['done', 'error'].includes(message.type)) resolve({...message, rows, events});
    });
    window.postMessage({channel: 'zhn-hub/v2', direction: 'site', type: 'pull', id, job}, location.origin);
  }), {job}).then(result => ({...result, steps}));
};
const read = (kind, result) => readSource(kind, [{name: kind, rows: [result.headers, ...result.rows].map((cells, index) => ({no: index + 1, cells}))}], '2026-10', 'web');
const hub = {period: '2026-10', region: 'north', centers: ['HN5.NVL', 'HN7.VQ']};

test('Payment List lấy đủ dòng của center đã chọn, kể cả khi Hub giới hạn cỡ trang', {skip, timeout: 60000}, async () => {
  const page = await openSite();
  const result = await pull(page, {...hub, source: 'pml'});
  assert.equal(result.type, 'done', result.message);
  const source = read('pml', result);
  const expected = web.data.payments.filter(row => row.branch.center !== 'TH01.TPU');
  assert.equal(source.rows.length, expected.length);
  assert.ok(expected.length > 40);
  assert.equal(source.rows.reduce((sum, row) => sum + row.amount, 0), expected.reduce((sum, row) => sum + row.amount, 0));
  assert.deepEqual(result.notes, []);
  assert.ok(web.requests.some(url => /region=1&centers=\d+_\d+&ps=1$/.test(url)));
  assert.equal(context.pages().filter(tab => tab.url().includes('hub24')).length, 0);
  await page.close();
});

test('RT01 lấy bảng số 2 qua mọi trang', {skip, timeout: 60000}, async () => {
  const page = await openSite();
  const result = await pull(page, {...hub, source: 'retail'});
  assert.equal(result.type, 'done', result.message);
  assert.deepEqual([result.headers.length, result.rows.length], [15, web.data.sales.length]);
  const source = read('retail', result);
  assert.equal(source.rows.reduce((sum, row) => sum + row.amount, 0), web.data.sales.reduce((sum, row) => sum + row.amount, 0));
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

test('hóa đơn bán ra chờ đăng nhập rồi lấy lần lượt hai tài khoản', {skip, timeout: 90000}, async () => {
  const page = await openSite();
  const signIn = async (portal, account) => {
    await portal.fill('#account', account);
    await portal.click('#in');
  };
  const portalReady = context.waitForEvent('page');
  const first = pull(page, {source: 'hd', period: '2026-10'});
  const portal = await portalReady;
  await signIn(portal, '0101000001');
  const one = await first;
  assert.equal(one.type, 'done', one.message);
  assert.deepEqual(one.accounts, ['0101000001']);
  assert.ok(one.events.some(event => event.type === 'login' && /captcha/.test(event.text)));
  assert.equal(JSON.stringify(one).includes('không gửi ra ngoài'), false);

  const second = pull(page, {source: 'hd', period: '2026-10', other: one.accounts});
  await portal.waitForTimeout(1500);
  await portal.click('#out');
  await signIn(portal, '0101000002-001');
  const two = await second;
  assert.equal(two.type, 'done', two.message);
  assert.deepEqual(two.accounts, ['0101000002-001']);
  assert.ok(two.events.some(event => event.type === 'login' && /tài khoản còn lại/.test(event.text)));
  const sources = [read('hd', one), read('hd', two)];
  assert.equal(sources[0].rows.length + sources[1].rows.length, web.data.invoices.length);
  assert.equal(sources[0].rows[0].status, 'Hóa đơn gốc');
  assert.deepEqual([...sources[0].rows, ...sources[1].rows].map(row => row.date - day(1) + 1).sort((a, b) => a - b), web.data.invoices.map(row => row.day).sort((a, b) => a - b));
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

import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {readSheets} from '../dist/workbook.mjs';
import {workbook} from '../dist/xlsx-export.mjs';
import {available, hurry, openBrowser, site} from './browser.mjs';
import {ctbColumns} from '../dist/sources.mjs';
import {ctbFull, ctbLine, day, glTable, headOffice, pmlRow, savedInvoices, savedPayments, savedRetail, thanhHoa} from './fixtures.mjs';
import {branches, contractOf, contractUrl, mockWeb} from './mock-web.mjs';

const skip = available ? false : 'Máy này không có Playwright.';
let web, context, page;
const errors = [];

before(async () => {
  if (skip) return;
  web = await mockWeb();
  context = await openBrowser(web.args, {viewport: {width: 1360, height: 900}});
  await (await context.newPage()).goto('https://hub24.apollo.vn:7777/home');
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(site);
  await page.waitForSelector('.source-lines');
});
after(async () => {
  await context?.close();
  web?.close();
});

const state = slot => page.locator('[data-slot="' + slot + '"] .pill').first().innerText();
const settled = () => page.waitForFunction(() => document.querySelector('#content').getAttribute('aria-busy') === 'false');
const go = async hash => { await page.click('.navigation a[href="#' + hash + '"]'); await page.waitForSelector('#content[data-page="' + hash + '"]'); };
// Invoice numbers restart in every center, so a row is found by both.
const paymentRow = async row => {
  const [center, , invoice] = await row.locator('td').allInnerTexts();
  return page.locator('.payment-table tbody tr').filter({has: page.locator('td:nth-child(1)', {hasText: center})}).filter({has: page.locator('td:nth-child(3)', {hasText: invoice})});
};
const save = async selector => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  return {name: file.suggestedFilename(), bytes: Buffer.concat(chunks)};
};

test('danh mục center có sẵn, nhớ chỗ đã sửa và cập nhật được từ file Center', {skip, timeout: 40000}, async () => {
  assert.match(await page.locator('.book').innerText(), /đã ghi nhớ .* 40 center/s);
  const field = (code, name) => page.locator('[data-code="' + code + '"][data-field="' + name + '"]');
  await go('centers');
  await page.click('[data-action="center-filter"][data-value="all"]');
  assert.deepEqual([await field('HN25.LTT', 'account').inputValue(), await field('HN25.LTT', 'prefix').inputValue()], ['131LTT02', 'LET']);
  await field('HP1.LHP', 'series').fill('c26tlh');
  await field('HP1.LHP', 'series').press('Tab');
  await settled();
  await go('load');
  const bytes = await workbook([{name: 'Sheet1', rows: [['l07', 'ký hiệu hóa đơn', 'BUSSINESS', 'tk 131', 'center'], ['HCM001.DBP', 'C26TDB', 'AHC', '131DBP01', 'HCM1.DBP']]}]);
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="workbook"]');
  await (await chooser).setFiles({name: 'Center.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes)});
  await page.waitForFunction(() => document.querySelector('.book').innerText.includes('41 center'));
  await page.reload();
  await page.waitForSelector('.source-lines');
  assert.match(await page.locator('.book').innerText(), /41 center/);
  await go('centers');
  await page.click('[data-action="center-filter"][data-value="all"]');
  assert.deepEqual([await field('HP1.LHP', 'series').inputValue(), await field('HCM1.DBP', 'prefix').inputValue(), await field('HN5.NVL', 'l07').inputValue()], ['C26TLH', 'DBP', 'HN0005.NVL']);
  await go('load');
  assert.deepEqual(errors, []);
});

test('chọn kỳ, vùng, center rồi lấy đủ nguồn và lập bút toán', {skip, timeout: 120000}, async () => {
  await page.fill('[data-input="period"]', '2026-10');
  await page.waitForFunction(() => document.querySelector('#period-label').textContent === 'Kỳ 10/2026');
  await page.selectOption('[data-input="region"]', 'nationwide');
  assert.equal(await page.locator('.center-picker summary').innerText(), 'Tất cả 101 center');
  await page.selectOption('[data-input="region"]', 'north');
  await page.click('.center-picker summary');
  await page.click('[data-action="centers-none"]');
  for (const {center} of branches) await page.check('[name="center"][value="' + center + '"]');
  await page.click('[data-action="centers-done"]');
  assert.equal(await page.locator('.center-picker summary').innerText(), '3/50 center');

  await page.click('[data-action="pull-all"]');
  await page.waitForFunction(() => ['pml', 'retail', 'ctb'].every(slot => document.querySelector('[data-slot="' + slot + '"] .pill').textContent === 'Đã nạp'), null, {timeout: 60000});

  for (const [slot, account] of [['hd1', '0101000001'], ['hd2', '0101000002-001']]) {
    await settled();
    await page.click('[data-action="pull"][data-slot="' + slot + '"]');
    await page.waitForFunction(slot => document.querySelector('[data-slot="' + slot + '"] .pill').textContent === 'Chờ bạn thao tác', slot, {timeout: 20000});
    const link = page.locator('[data-slot="' + slot + '"] .source-open');
    const portal = slot === 'hd1' ? (await Promise.all([context.waitForEvent('page'), link.click()]))[0] : context.pages().find(tab => tab.url().includes('hoadondientu'));
    if (slot === 'hd2') await portal.click('#out');
    await portal.fill('#account', account);
    await portal.click('#in');
    await hurry(portal);
    await page.waitForFunction(slot => document.querySelector('[data-slot="' + slot + '"] .pill').textContent === 'Đã nạp', slot, {timeout: 30000});
    await page.waitForFunction(() => document.visibilityState === 'visible');
  }

  const gl = await workbook([{name: 'RUN112', rows: glTable(web.data.bank.map(([ref, received, ...rest]) => [ref, {v: day(received), format: 'date'}, ...rest]))}]);
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="file"][data-slot="gl"]');
  await (await chooser).setFiles({name: 'RUN112.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(gl)});
  await page.waitForFunction(() => document.querySelector('[data-slot="gl"] .pill').textContent === 'Đã nạp');
  assert.equal(await state('gl'), 'Đã nạp');

  // The menu order is the order of the work, and the source tables come right after loading.
  assert.deepEqual((await page.locator('.navigation a').allInnerTexts()).map(text => text.replace(/\s*!$/, '')), ['Nạp dữ liệu', 'Dữ liệu gốc', 'Kết quả', 'Ghép BR', 'Nộp tiền mặt', 'Bút toán 113', 'Center']);
  await go('data');
  await page.waitForSelector('.raw-table');
  const {payments, sales, bank} = web.data, tabs = await page.locator('.tab-row .segment').allInnerTexts();
  assert.deepEqual(tabs.slice(0, 2).concat(tabs.at(-1)), ['Payment List · ' + payments.length, 'RT01 · ' + sales.length, 'RUN112 · ' + bank.length]);
  assert.equal(tabs.length, 6);
  const sample = payments.at(-1);
  await page.fill('[data-input="raw-query"]', contractOf(sample));
  await page.waitForFunction(() => document.querySelectorAll('.raw-table tbody tr').length === 1);
  const link = page.locator('.raw-table a');
  assert.deepEqual([await link.innerText(), await link.getAttribute('href'), await link.getAttribute('target')], [contractOf(sample), 'https://hub24.apollo.vn:7777' + contractUrl(sample), '_blank']);
  assert.ok((await page.locator('.raw-table thead').innerText()).includes('Contract code'));
  await page.click('.tab-row [data-value="gl"]');
  await page.waitForFunction(() => document.querySelector('.raw-table thead')?.innerText.includes('Transaction Reference'));
  assert.equal(await page.inputValue('[data-input="raw-query"]'), '');
  await page.click('[data-action="raw-page"][aria-label="Trang sau"]');
  await page.waitForFunction(count => document.querySelector('#raw-list .panel-footer').innerText.includes('51–' + Math.min(count, 100)), bank.length);

  // Every table is saved whole, whatever is being searched or shown, under the headings of the page.
  const files = {pml: ['PAYMENT_LIST_10.26.xlsx', payments.length], retail: ['RT01_10.26.xlsx', sales.length], ctb: ['CTB_10.26.xlsx', web.data.ledger.length], hd1: ['HOA_DON_TK1_10.26.xlsx'], hd2: ['HOA_DON_TK2_10.26.xlsx'], gl: ['RUN112_10.26.xlsx', bank.length]};
  for (const [slot, [name, count]] of Object.entries(files)) {
    await page.click('.tab-row [data-value="' + slot + '"]');
    await page.waitForSelector('.raw-table');
    const heads = await page.locator('.raw-table thead th').allTextContents(), shown = Number((await page.locator('.tab-row [aria-pressed="true"]').innerText()).split(' · ')[1]);
    await page.fill('[data-input="raw-query"]', 'không có dòng nào như vậy');
    await page.waitForFunction(() => !document.querySelector('.raw-table'));
    const file = await save('[data-what="raw"]');
    await settled();
    const [sheet] = await readSheets(new File([file.bytes], file.name));
    assert.deepEqual([file.name, sheet.rows.length - 1, sheet.rows[0].cells], [name, count ?? shown, heads], slot);
    if (slot === 'ctb') assert.deepEqual(heads, [...ctbColumns]);
    await page.fill('[data-input="raw-query"]', '');
    await page.waitForSelector('.raw-table');
  }

  await go('receipts');
  const waiting = web.data.invoices.filter(row => row.number % 5 === 0 && row.day > 3);
  assert.deepEqual((await page.locator('.tab-row .segment').allInnerTexts()).slice(-2).map(text => text.split(' · ')[0]), ['113 tháng này', '113 tháng trước']);
  await page.click('.tab-row [data-value="113 tháng này"]');
  assert.equal(await page.locator('.tab-row [aria-pressed="true"]').innerText(), '113 tháng này · ' + waiting.length);
  assert.equal(await page.locator('.payment-table tbody tr').count(), waiting.length);
  assert.equal(await page.locator('[data-input="filter"]').count(), 0);
  const listed = await page.locator('.payment-table tbody tr').evaluateAll(rows => rows.map(row => row.cells[5].innerText));
  assert.ok(listed.every(name => ['Card', 'Trans', 'Cash'].includes(name)) && new Set(listed).size > 1);
  await page.locator('.payment-table [data-action="row"]').first().click();
  assert.equal(await page.locator('#detail [data-action="mark"][data-value="false"]').count(), 1);
  await page.click('#detail [data-close]');
  await page.click('.tab-row [data-value="Card"]');

  await go('result');
  const cells = await page.locator('.result-table tbody tr').evaluateAll(rows => rows.map(row => [row.cells[0].querySelector('button').textContent, row.cells[6].innerText]));
  assert.deepEqual(cells, branches.map(({center}) => [center, 'Khớp']).sort((a, b) => cells.findIndex(row => row[0] === a[0]) - cells.findIndex(row => row[0] === b[0])));
  await go('centers');
  const learned = await page.locator('[data-code="HN5.NVL"][data-field]').evaluateAll(inputs => inputs.map(input => input.value));
  assert.deepEqual(learned.slice(0, 5), ['HN0005.NVL', '131NVL01', 'C26TVL', 'NVL', 'AHN']);

  await go('journal');
  const expected = web.data.invoices.filter(row => row.number % 5 === 0 && row.day > 3);
  assert.match(await page.locator('.view-heading p').innerText(), new RegExp('^' + expected.length + ' hóa đơn'));
  await page.fill('[data-business="AHN"]', 'jv26100000077');
  await page.press('[data-business="AHN"]', 'Tab');
  await page.waitForFunction(() => document.querySelector('td:nth-child(2)').textContent === 'JV26100000077');
  const {name, bytes} = await save('[data-what="journal"]');
  assert.equal(name, 'TIEN_DANG_CHUYEN_10.26.xlsx');
  const [sheet] = await readSheets(new File([bytes], name));
  assert.equal(sheet.rows.length, 1 + 2 * expected.length);
  assert.deepEqual(errors, []);
});

test('trang vừa một màn hình, chỉ bảng cuộn dọc, dòng bảng thoáng', {skip, timeout: 60000}, async () => {
  const measure = () => page.evaluate(() => {
    const root = document.documentElement, main = document.querySelector('#content'), table = main.querySelector('.table-scroll'), foot = main.querySelector('.panel-footer');
    return {
      page: [root.scrollHeight > innerHeight, root.scrollWidth > innerWidth, main.scrollHeight > main.clientHeight + 1], end: foot ? foot.getBoundingClientRect().bottom <= innerHeight : true,
      across: table ? table.scrollWidth > table.clientWidth : false, down: table ? table.scrollHeight > table.clientHeight : false, shown: table?.clientHeight ?? 0, row: main.querySelector('tbody tr')?.getBoundingClientRect().height ?? 0
    };
  });
  for (const [width, height] of [[1920, 945], [1536, 730], [1366, 625], [1280, 585]]) {
    await page.setViewportSize({width, height});
    for (const name of ['load', 'data', 'result', 'receipts', 'journal', 'centers']) {
      await go(name);
      if (name === 'data') await page.waitForSelector('.raw-table');
      const seen = await measure(), at = name + ' ' + width + '×' + height;
      assert.deepEqual([seen.page, seen.end], [[false, false, false], true], at);
      if (name === 'load') continue;
      assert.ok(seen.row >= 40, at + ': dòng cao ' + seen.row);
      if (name !== 'data') assert.equal(seen.across, false, at + ' cuộn ngang');
      // A short table may fit whole; one that does not still shows several rows.
      assert.ok(!seen.down || seen.shown >= 230, at + ': bảng cao ' + seen.shown);
    }
  }
  // Install steps, a long error and the open list of centers must not bring the page's scrollbar back.
  await page.setViewportSize({width: 1366, height: 625});
  await go('load');
  await page.click('.setup summary');
  await page.click('.center-picker summary');
  const seen = await measure();
  assert.deepEqual(seen.page, [false, false, false]);
  assert.ok(await page.evaluate(() => {
    const box = document.querySelector('.center-options').getBoundingClientRect(), last = document.querySelector('.center-options .button-row').getBoundingClientRect();
    return box.bottom <= innerHeight && document.elementFromPoint(last.left + 20, last.bottom - 8)?.closest('.center-options');
  }), 'danh sách center bị che');
  await page.setViewportSize({width: 1360, height: 900});
  await page.click('.center-picker summary');
});

test('chọn BR, bỏ ghép và giữ lựa chọn sau khi tải lại trang', {skip, timeout: 60000}, async () => {
  await go('receipts');
  const row = page.locator('.payment-table tbody tr', {hasText: 'Tự ghép'}).first();
  const same = await paymentRow(row);
  await row.locator('button').click();
  await page.click('#detail [data-action="pair"][data-br=""]');
  await settled();
  assert.match(await same.innerText(), /1 BR cùng tiền/);
  await page.reload();
  await page.waitForSelector('.payment-table');
  assert.match(await same.innerText(), /1 BR cùng tiền/);
  await same.locator('button').click();
  await page.click('#choices [data-action="pair"]');
  await settled();
  assert.match(await same.innerText(), /Ghép tay/);

  const transit = page.locator('.payment-table tbody tr.tone-yellow').first();
  const marked = await paymentRow(transit);
  await transit.locator('button').click();
  await page.click('#detail [data-action="mark"][data-value="false"]');
  await settled();
  assert.match(await marked.innerText(), /Cần kiểm tra/);
  assert.deepEqual(errors, []);
});

test('hóa đơn ở Card và BR ở Trans thì ghép được từ cả hai phía', {skip, timeout: 60000}, async () => {
  const bill = web.data.payments.find((row, index) => row.method === 'Payoo POS' && row.day > 7 && web.data.bank.some(([, , , text, amount]) => amount === row.amount && text.startsWith('Tuition')) &&
    web.data.ledger.some(line => line.VN_DESC2.endsWith(String(row.day).padStart(2, '0') + '102026' + String(row.number).padStart(8, '0'))));
  const ref = web.data.ledger.find(line => line.VN_DESC2 === bill.branch.prefix + String(bill.day).padStart(2, '0') + '102026' + String(bill.number).padStart(8, '0')).REFERENCE;
  const rows = web.data.bank.map(([code, received, account, text, ...rest]) => [code, {v: day(received), format: 'date'}, account, code === ref ? 'Tuition Trans ' + bill.branch.prefix : text, ...rest]);
  const gl = await workbook([{name: 'RUN112', rows: glTable(rows)}]), number = String(bill.number).padStart(8, '0');
  await go('load');
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="file"][data-slot="gl"]');
  await (await chooser).setFiles({name: 'RUN112.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(gl)});
  await settled();
  await go('receipts');
  const tab = name => page.click('.tab-row button:has-text("' + name + ' ·")');
  const invoice = page.locator('.payment-table tbody tr', {hasText: number}).filter({has: page.locator('td:nth-child(1)', {hasText: bill.branch.center})});
  const receipt = page.locator('.payment-table tbody tr').filter({has: page.locator('td:nth-child(6)', {hasText: ref})});
  await page.selectOption('[data-input="center"]', bill.branch.center);
  await page.fill('[data-input="query"]', number);
  await tab('Card');
  assert.match(await invoice.innerText(), new RegExp('Cùng hóa đơn với ' + ref + ' ở sheet Trans'));
  await invoice.locator('button').click();
  await page.click('#detail [data-action="pair"][data-br]:not([data-br=""])');
  await settled();
  assert.match(await invoice.innerText(), new RegExp(ref + '[^]*Ghép tay[^]*BR ở tab Trans'));
  await page.fill('[data-input="query"]', ref);
  await tab('Trans');
  assert.equal(await receipt.count(), 0);
  await page.reload();
  await page.waitForSelector('.payment-table, .empty');
  await tab('Card');
  await invoice.locator('button').click();
  await page.click('#detail [data-action="pair"][data-br=""]');
  await settled();
  await tab('Trans');
  await receipt.locator('button').click();
  await page.click('#detail [data-action="pair"]');
  await settled();
  assert.equal(await receipt.count(), 0);
  await tab('Card');
  assert.match(await invoice.innerText(), /Ghép tay/);
  assert.deepEqual(errors, []);
});

test('BR cùng hóa đơn lệch 1.000 đ thì ghép tay được', {skip, timeout: 60000}, async () => {
  const digits = row => String(row.day).padStart(2, '0') + '102026' + String(row.number).padStart(8, '0');
  const bill = web.data.payments.find(row => row.method === 'Payoo POS' && row.day > 7 && web.data.ledger.some(line => line.VN_DESC2 === row.branch.prefix + digits(row)));
  const ref = web.data.ledger.find(line => line.VN_DESC2 === bill.branch.prefix + digits(bill)).REFERENCE;
  const rows = web.data.bank.map(([code, received, account, text, amount, ...rest]) => [code, {v: day(received), format: 'date'}, account, text, code === ref ? amount + 1000 : amount, ...rest]);
  await go('load');
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="file"][data-slot="gl"]');
  await (await chooser).setFiles({name: 'RUN112.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(await workbook([{name: 'RUN112', rows: glTable(rows)}]))});
  await settled();
  await go('receipts');
  await page.selectOption('[data-input="center"]', bill.branch.center);
  await page.fill('[data-input="query"]', ref);
  await page.click('.tab-row button:has-text("Card ·")');
  const line = page.locator('.payment-table tbody tr').filter({has: page.locator('td:nth-child(6)', {hasText: ref})});
  assert.match(await line.innerText(), /BR chưa ghép[^]*GL lớn hơn Hub 1\.000 đ/);
  await line.locator('button').click();
  assert.match(await page.locator('#detail').innerText(), /GL − Hub[^]*1\.000/);
  await page.click('#detail [data-action="pair"]');
  await settled();
  assert.equal(await line.count(), 1);
  assert.match(await line.innerText(), new RegExp(digits(bill).slice(8) + '[^]*Ghép tay[^]*GL lớn hơn Hub 1\\.000 đ'));
  await go('result');
  assert.match(await page.locator('.kpis').innerText(), /1 khoản ghép tay còn lệch/);
  await go('receipts');
  await page.reload();
  await page.waitForSelector('.payment-table, .empty');
  await page.fill('[data-input="query"]', ref);
  await line.locator('button').click();
  await page.click('#detail [data-action="pair"][data-br=""]');
  await settled();
  assert.match(await line.innerText(), /BR chưa ghép/);
  assert.deepEqual(errors, []);
});

test('RT01 đã Paid chưa có hóa đơn vào Cần xử lý, mở ra có các bước và link phiếu để copy', {skip, timeout: 60000}, async () => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: new URL(site).origin});
  const branch = branches[0], sale = (product, extra) => ({branch, day: 9, number: '', amount: 90000, student: 'Khách lẻ', method: 'Chuyển khoản', product, ...extra});
  const count = web.data.sales.length;
  web.data.sales.push(sale('B0592'), sale('AE10'), sale('PT01', {bare: true}), sale('PT01', {bare: true}));
  try {
    await go('load');
    await page.click('[data-slot="retail"] [data-action="pull"]');
    await page.waitForFunction(total => (text => text.includes('Đã nạp') && text.includes(total + ' dòng'))(document.querySelector('[data-slot="retail"]').innerText), web.data.sales.length, {timeout: 30000});
    await settled();
    assert.match(await page.locator('.source-line[data-slot="retail"]').innerText(), /Chưa gắn được link cho 1 mã phiếu: 1 mã Hub không gắn link/);
    await go('receipts');
    await page.fill('[data-input="query"]', '');
    await page.selectOption('[data-input="center"]', '');
    await page.click('[data-action="sheet"][data-value="Trans"]');
    await page.selectOption('[data-input="filter"]', 'review');
    const rows = page.locator('.payment-table tbody tr').filter({hasText: 'RT01 đã Paid, chưa có hóa đơn'});
    assert.equal(await rows.count(), 2);
    await rows.filter({hasText: 'Sửa TK thành 632'}).locator('[data-action="row"]').click();
    const cards = page.locator('.drawer .detail-card'), link = cards.nth(0).locator('a');
    assert.match(await cards.nth(0).innerText(), /Phiếu RT01[\s\S]*Order code[\s\S]*B0592[\s\S]*AE10/);
    const url = await link.getAttribute('href');
    assert.match(url, /^https:\/\/hub24\.apollo\.vn:3333\/order\/detail\/\d+$/);
    assert.match(await cards.nth(1).innerText(), /Cách xử lý[\s\S]*về bank chưa[\s\S]*fix INV[\s\S]*Copy link phiếu[\s\S]*xóa phiếu[\s\S]*AE10 thành 632/);
    await cards.nth(1).locator('[data-action="copy"]').click();
    await page.waitForFunction(() => document.querySelector('.guide [data-action="copy"]').textContent === 'Đã copy');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), url);
    await page.click('.drawer [data-close]');
    await rows.filter({hasNotText: 'Sửa TK'}).locator('[data-action="row"]').click();
    assert.match(await cards.nth(1).innerText(), /Copy mã phiếu[\s\S]*Chưa có link từ Hub/);
    await page.click('.drawer [data-close]');
    await go('data');
    await page.click('[data-action="raw-slot"][data-value="retail"]');
    await page.waitForFunction(() => document.querySelector('.raw-table thead')?.innerText.includes('Order code'));
    assert.ok(await page.locator('.raw-table a[href^="https://hub24.apollo.vn:3333/order/detail/"]').count() > 0);
  } finally {
    web.data.sales.length = count;
  }
});

test('hóa đơn chưa khớp và BR chưa ghép ghi rõ thiếu dữ liệu ở đâu và cách xử lý', {skip, timeout: 40000}, async () => {
  // One receipt that nobody has put on CTB.
  const rows = [...web.data.bank, ['BRVM012610099', 14, '112101', 'Tuition by Card NVL', 987654, 'D', branches[0].l07, 'TUIT01']].map(([code, received, ...rest]) => [code, {v: day(received), format: 'date'}, ...rest]);
  await go('load');
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="file"][data-slot="gl"]');
  await (await chooser).setFiles({name: 'RUN112.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(await workbook([{name: 'RUN112', rows: glTable(rows)}]))});
  await settled();
  await go('receipts');
  await page.fill('[data-input="query"]', '');
  const cards = page.locator('.drawer .detail-card');
  // A row that is still in transit, then a receipt whose VN_DESC2 is missing on CTB.
  await page.click('[data-action="sheet"][data-value="Card"]');
  await page.selectOption('[data-input="filter"]', 'now');
  await page.locator('.payment-table [data-action="row"]').first().click();
  assert.match(await cards.nth(0).innerText(), /Contract code[\s\S]*-(CT|DEP)-/);
  assert.match(await cards.nth(0).locator('a').getAttribute('href'), /^https:\/\/hub24\.apollo\.vn:7777\/(contract|deposit)\/detail\/\d+$/);
  assert.match(await cards.nth(1).innerText(), /Cách xử lý[\s\S]*đã có trên PML[\s\S]*chưa có trên CTB và GL[\s\S]*về bank chưa/);
  await page.click('.drawer [data-close]');
  await page.selectOption('[data-input="filter"]', 'review');
  const receipt = page.locator('.payment-table tbody tr').filter({hasText: 'BRVM012610099'});
  await receipt.locator('[data-action="row"]').click();
  assert.match(await cards.nth(1).innerText(), /Cách xử lý[\s\S]*đã có trên GL[\s\S]*chưa có trên CTB[\s\S]*sao kê bank[\s\S]*thông tin về hóa đơn/);
  await page.click('.drawer [data-close]');
  await page.selectOption('[data-input="filter"]', 'all');
});

test('trang Nộp tiền mặt xin lịch, liệt kê center nộp muộn; hóa đơn vào Cần xử lý, lịch sửa được ở trang Center', {skip, timeout: 60000}, async () => {
  // Made-up days for the stand-in centers, not the real schedule.
  const table = [['Centre code', 'Centre code (GCM)', 'Ngày kiểm tiền/Cash count Date'], ...branches.map(({l07, center}) => [l07, center, 'Thứ 2, weekly'])];
  const tab = page.locator('.navigation a[href="#cash"]'), rows = page.locator('.late-table tbody tr');
  await go('load');
  assert.match(await page.locator('.book').innerText(), /chưa có lịch nộp tiền mặt/);
  assert.match(await tab.innerText(), /!$/);
  await go('cash');
  assert.match(await page.locator('#content').innerText(), /Chưa có lịch nộp tiền mặt nên web chưa cảnh báo được/);
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="workbook"]');
  await (await chooser).setFiles({name: 'Lich.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(await workbook([{name: 'Sheet1', rows: table}]))});
  await page.waitForSelector('.late-table');
  await settled();
  const listed = await rows.count();
  assert.ok(listed > 0);
  assert.match(await tab.innerText(), new RegExp('\\b' + listed + '$'));
  assert.match(await rows.first().innerText(), /thứ 2\s+26\/10\/2026\s+Trễ \d+ ngày/);
  const [code] = await rows.first().locator('td').allInnerTexts(), count = Number(await rows.first().locator('td').nth(4).innerText());
  await rows.first().locator('[data-action="late"]').click();
  assert.equal(await page.locator('.drawer tbody tr').count(), count);
  assert.match(await page.locator('.drawer .message code').innerText(), new RegExp('^' + code.replace('.', '\\.') + ' còn ' + count + ' hóa đơn tiền mặt chưa thấy BR'));
  await page.locator('.drawer [data-action="row"]').first().click();
  assert.match(await page.locator('.drawer .guide').innerText(), /Hỏi center đã nộp/);
  await page.click('.drawer [data-close]');
  await go('load');
  assert.ok((await page.locator('.book').innerText()).includes('lịch nộp tiền mặt của ' + branches.length + ' center'));
  await go('receipts');
  await page.fill('[data-input="query"]', '');
  await page.click('[data-action="sheet"][data-value="Cash"]');
  await page.selectOption('[data-input="filter"]', 'review');
  const late = page.locator('.payment-table tbody tr').filter({hasText: 'Nộp tiền mặt trễ'});
  assert.ok(await late.count() > 0);
  assert.match(await late.first().innerText(), /Cần xử lý/);
  await late.first().locator('[data-action="row"]').click();
  assert.match(await page.locator('.drawer .guide').innerText(), /thứ 2 hằng tuần[\s\S]*là 26\/10\/2026, đã trễ \d+ ngày[\s\S]*Hỏi center đã nộp[\s\S]*hạn nộp 26\/10\/2026/);
  await page.click('.drawer [data-close]');

  await go('centers');
  const field = page.locator('[data-code="' + branches[0].center + '"][data-field="cashDays"]');
  assert.equal(await field.inputValue(), '2');
  await field.fill('9');
  await field.press('Tab');
  await page.waitForFunction(() => /từ 2 đến 7/.test(document.querySelector('#status').textContent));
  await settled();
  await field.fill('thứ 3 và thứ 6');
  await field.press('Tab');
  await page.waitForFunction(code => document.querySelector('[data-code="' + code + '"][data-field="cashDays"]').value === '3, 6', branches[0].center);
  assert.deepEqual(errors, []);
});

test('file sai chỉ ra dòng lỗi và không thay dữ liệu đang có', {skip, timeout: 30000}, async () => {
  await go('load');
  const before = await page.locator('[data-slot="pml"] .source-count').innerText();
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="file"][data-slot="pml"]');
  await (await chooser).setFiles({name: 'sai.csv', mimeType: 'text/csv', buffer: Buffer.from('Center code,Invoice date\nHN5.NVL,05/10/2026\n')});
  await page.waitForSelector('[data-slot="pml"] .source-error');
  assert.match(await page.locator('[data-slot="pml"] .source-error').innerText(), /thiếu cột/);
  assert.equal(await page.locator('[data-slot="pml"] .source-count').innerText(), before);
  assert.deepEqual(errors, []);
});

test('đã lấy từ web vẫn nạp được một loạt file tải tay, web tự xếp từng file vào đúng mục', {skip, timeout: 60000}, async () => {
  await go('load');
  const bytesOf = async sheets => Buffer.from(await workbook(sheets.map(({name, rows}) => ({name, rows: rows.map(({cells}) => cells)}))));
  const pick = async (selector, files) => {
    const chooser = page.waitForEvent('filechooser');
    await page.click(selector);
    await (await chooser).setFiles(await Promise.all(files.map(async ([name, sheets]) => ({name, mimeType: 'application/octet-stream', buffer: await bytesOf(sheets)}))));
    await settled();
  };
  const line = slot => page.locator('.source-line[data-slot="' + slot + '"]').innerText();
  const head = savedInvoices(headOffice, [['C26TVL', 1, '05/10/2026', 3000000]]), branch = savedInvoices(thanhHoa, [['C26TTP', 1, '06/10/2026', 400000], ['C26TTP', 2, '07/10/2026', 45000]]);
  for (const slot of ['pml', 'retail', 'ctb', 'hd1', 'hd2']) assert.match(await line(slot), /Lấy từ web/, slot);

  // A file in the wrong row names its own row, and the data of that row stays.
  const kept = await line('pml');
  await pick('[data-action="file"][data-slot="pml"]', [['RT01.xlsx', savedRetail([{center: 'HN5.NVL', date: '10/05/2026', order: 'DH1', invoice: '20', amount: 90000}])]]);
  assert.match(await page.locator('[data-slot="pml"] .source-error').innerText(), /File RT01\.xlsx là RT01, không phải Payment List\. Chọn file này ở mục RT01, hoặc bấm Chọn nhiều file/);
  assert.equal((await line('pml')).includes(kept.match(/[\d.]+ dòng/)[0]), true);

  await pick('[data-action="files"]', [['a.xlsx', branch], ['b.xlsx', head],
    ['c.xlsx', savedRetail([{center: 'TH01.TPU', date: '10/07/2026', order: 'DH1', invoice: '2', amount: 45000, method: 'Tiền mặt'}])],
    ['d.xlsx', savedPayments([pmlRow('HN5.NVL', '05/10/2026', 1, 3000000, 'Cash'), pmlRow('TH01.TPU', '06/10/2026', 1, 400000, 'Cash')])],
    ['e.xlsx', ctbFull([ctbLine('BRV1', 'NVL0510202600000001')])]]);
  for (const [slot, name, count] of [['pml', 'd.xlsx', 2], ['retail', 'c.xlsx', 1], ['ctb', 'e.xlsx', 1], ['hd1', 'b.xlsx', 1], ['hd2', 'a.xlsx', 2]]) {
    const text = await line(slot);
    assert.ok(text.includes(name) && text.includes(count + ' dòng') && !/Chưa lấy được/.test(text), slot + ': ' + text);
  }
  assert.match(await page.locator('#status').textContent(), /Đã nạp 5 file: Payment List, RT01, CTB, Hóa đơn bán ra · tài khoản 1, Hóa đơn bán ra · tài khoản 2\./);
  assert.equal(await page.locator('#detail').evaluate(drawer => drawer.open), false);
  await go('result');
  assert.deepEqual(await page.locator('.result-table tbody tr').evaluateAll(rows => rows.map(row => [row.cells[0].querySelector('button').textContent, row.cells[6].innerText])), [['HN5.NVL', 'Khớp'], ['TH01.TPU', 'Khớp']]);

  // One new file replaces only its own account, and the same file in the other row is refused.
  await go('load');
  await pick('[data-action="files"]', [['g.xlsx', savedInvoices(thanhHoa, [['C26TTP', 1, '06/10/2026', 400000]])], ['la.xlsx', [{name: 'Sheet1', rows: [{no: 1, cells: ['abc']}]}]]]);
  assert.match(await page.locator('#detail .file-table').innerText(), /g\.xlsx[\s\S]*Hóa đơn bán ra · tài khoản 2[\s\S]*Đang dùng/);
  assert.match(await page.locator('#detail .file-table').innerText(), /la\.xlsx[\s\S]*Không phải nguồn/);
  await page.click('#detail [data-close]');
  assert.match(await line('hd1'), /b\.xlsx[\s\S]*1 dòng/);
  assert.match(await line('hd2'), /g\.xlsx[\s\S]*1 dòng/);
  await pick('[data-action="file"][data-slot="hd1"]', [['g.xlsx', savedInvoices(thanhHoa, [['C26TTP', 1, '06/10/2026', 400000]])]]);
  assert.match(await page.locator('[data-slot="hd1"] .source-error').innerText(), /đang nằm ở Hóa đơn bán ra · tài khoản 2/);
  assert.match(await line('hd1'), /b\.xlsx/);

  // Two files of one source for the same center and day are both loaded, and a repeated line counts once.
  const twice = pmlRow('HN5.NVL', '05/10/2026', 1, 3000000, 'Cash');
  await pick('[data-action="files"]', [['the.xlsx', savedPayments([twice, pmlRow('HN5.NVL', '05/10/2026', 8, 700000, 'Payoo POS')])], ['tien mat.xlsx', savedPayments([twice, pmlRow('HN5.NVL', '05/10/2026', 9, 200000, 'Cash')])]]);
  assert.match(await line('pml'), /3 dòng[\s\S]*3\.900\.000[\s\S]*Đã bỏ 1 dòng trùng giữa các file/);

  // Two files of one seller that overlap may still share the two rows, since nothing is pushed out.
  await page.click('[data-action="remove"][data-slot="hd1"]');
  await page.click('#confirm-yes');
  await page.waitForFunction(() => document.querySelector('[data-slot="hd1"] .pill').textContent === 'Chưa có');
  await settled();
  await pick('[data-action="file"][data-slot="hd1"]', [['a.xlsx', branch]]);
  assert.match(await line('hd1'), /a\.xlsx[\s\S]*Đã nạp[\s\S]*2 dòng/);
  assert.deepEqual(errors, []);
});

test('dừng giữa chừng thì không nguồn nào bị báo lỗi và lấy lại được', {skip, timeout: 40000}, async () => {
  await page.fill('[data-input="period"]', '2026-09');
  await page.waitForFunction(() => document.querySelector('#period-label').textContent === 'Kỳ 09/2026');
  await page.click('[data-action="pull-all"]');
  await page.click('[data-action="stop"]');
  await page.waitForSelector('[data-action="pull-all"]:not([disabled])');
  assert.deepEqual(await page.locator('.source-lines .pill').allInnerTexts(), Array(6).fill('Chưa có'));
  await page.fill('[data-input="period"]', '2026-10');
  await page.waitForFunction(() => document.querySelector('#period-label').textContent === 'Kỳ 10/2026');
  await page.click('[data-action="pull"][data-slot="pml"]');
  await page.waitForSelector('[data-slot="pml"] [data-action="stop"]');
  await page.waitForFunction(() => document.querySelector('[data-slot="pml"] .pill').textContent === 'Đã nạp', null, {timeout: 20000});
  assert.deepEqual(errors, []);
});

import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {assign, branchOf, choose, inspect, joinFiles} from '../dist/folder.mjs';
import {ctbColumns} from '../dist/sources.mjs';
import {workbook} from '../dist/xlsx-export.mjs';
import {available, openPlain, site} from './browser.mjs';
import {ctbFull, ctbLine, ctbRow, ctbSheets, day, glRow, glSheets, hdRow, hdSheets, headOffice, period, pmlRow, pmlSheets, retailRow, retailSheets, savedInvoices, savedPayments, savedRetail, thanhHoa} from './fixtures.mjs';
import {mockWeb} from './mock-web.mjs';

const look = (sheets, at = period) => inspect(sheets, at, 'x');
const pml = (...rows) => pmlSheets(rows.map(([center, date, invoice, amount = 1000000]) => pmlRow(center, date, invoice, amount, 'Cash')));

test('nhận ra loại file và kỳ của file', () => {
  const kinds = [pml(['HN5.NVL', '05/10/2026', 1]), retailSheets([retailRow('HN5.NVL', '10/25/2026', 2, 90000, 'Tiền mặt')]), hdSheets([hdRow('C26TVL', 1, day(5), 100)]),
    glSheets([glRow('BRV1', day(3), 'Tuition by Card NVL', 100)]), ctbSheets([ctbRow('BRV1', 'NVL0210202600000012')])];
  assert.deepEqual(kinds.map(sheets => look(sheets).kind), ['pml', 'retail', 'hd', 'gl', 'ctb']);
  assert.ok(kinds.every(sheets => look(sheets).source));
  // The same files in another month belong to another period, which is no error. RT01 may write either date order.
  assert.deepEqual(kinds.map(sheets => look(sheets, '2026-12').other), Array(5).fill(true));
  assert.equal(look(retailSheets([retailRow('HN5.NVL', '25/10/2026', 2, 90000, 'Tiền mặt')]), '2026-12').other, true);
  assert.deepEqual(look([{name: 'Sheet1', rows: [{no: 1, cells: ['center', 'l07']}]}]), {});
  assert.deepEqual(look([...kinds[0], ...kinds[1]]), {mixed: true});
  // One line of another month inside this month's file is a mistake to show, not a reason to skip the file.
  assert.match(look(pml(['HN5.NVL', '05/10/2026', 1], ['HN5.NVL', '05/11/2026', 2])).error, /1 dòng cần sửa/);
});

test('CTB lấy cả BR 5 ngày đầu tháng sau và bỏ ngày khác', () => {
  const {source} = look(ctbSheets([ctbRow('BRV1', 'A', 'HN0005.NVL', 'C', 5102026), ctbRow('BRV2', 'B', 'HN0005.NVL', 'C', 5112026), ctbRow('BRV3', 'C', 'HN0005.NVL', 'C', 6112026), ctbRow('BRV4', 'D', 'HN0005.NVL', 'C', 30092026)]));
  assert.deepEqual(source.rows.map(row => row.ref), ['BRV1', 'BRV2']);
});

test('lấy file mới nhất, file cũ chỉ bù phần file mới không có', () => {
  const file = (name, time, sheets) => ({key: name, name, time, ...look(sheets)});
  const used = files => (choose(files).pml ?? []).map(item => [item.name, [...item.cells].map(cell => cell.split('\t')[0])]);
  const full = file('cu', 1, pml(['HN5.NVL', '02/10/2026', 1], ['HN5.NVL', '30/10/2026', 2], ['HN7.VQ', '03/10/2026', 1]));
  const again = file('moi', 2, pml(['HN5.NVL', '01/10/2026', 5], ['HN5.NVL', '31/10/2026', 2], ['HN7.VQ', '03/10/2026', 1]));
  assert.deepEqual(used([full, again]).map(([name]) => name), ['moi']);
  // Another region stays, and so does the first half of the month when the newer file starts later.
  const one = file('mot center', 3, pml(['HN7.VQ', '01/10/2026', 1], ['HN7.VQ', '31/10/2026', 9]));
  assert.deepEqual(used([full, one]), [['mot center', ['HN7.VQ', 'HN7.VQ']], ['cu', ['HN5.NVL', 'HN5.NVL']]]);
  const half = file('nua sau', 4, pml(['HN5.NVL', '16/10/2026', 3], ['HN5.NVL', '30/10/2026', 2]));
  assert.deepEqual(used([full, half]).map(([name, cells]) => [name, cells.length]), [['nua sau', 2], ['cu', 2]]);
});

test('file chọn tay được dùng hết, dòng trùng chỉ tính một lần, dòng gần giống thì được nhắc', () => {
  const file = (name, time, sheets) => ({key: name, name, time, ...look(sheets)});
  const paid = (contract, amount, method, extra = {}) => pmlRow('HN5.NVL', '05/10/2026', 1, amount, method, '', {'Contract No': contract, ...extra});
  const cash = file('tien mat', 1, pmlSheets([paid('HD1', 1000000, 'Cash'), paid('HD2', 2000000, 'Cash')])), card = file('the', 2, pmlSheets([paid('HD3', 3000000, 'Payoo POS'), paid('HD2', 2000000, 'Cash')]));
  // Both cover the same center and day: the folder takes the newer one, people who chose both mean both.
  assert.deepEqual(choose([cash, card]).pml.map(({name}) => name), ['the']);
  const both = choose([cash, card], true).pml;
  assert.deepEqual(both.map(({name, cells}) => [name, cells.size]), [['the', 1], ['tien mat', 1]]);
  const joined = joinFiles(both.map(({source}) => source));
  assert.deepEqual([joined.rows.map(row => row.amount), joined.notes], [[3000000, 2000000, 1000000], ['Đã bỏ 1 dòng trùng giữa các file.']]);
  // The same payment exported twice, with a note added in between, cannot be told from two payments.
  const again = file('xuat lai', 3, pmlSheets([paid('HD1', 1000000, 'Cash', {Telesale: 'Lan'})]));
  const unsure = joinFiles([again.source, cash.source]);
  assert.equal(unsure.rows.length, 3);
  assert.match(unsure.notes.at(-1), /^1 dòng cùng center, mã, ngày và số tiền nhưng khác nội dung giữa các file, web giữ cả hai\./);
  const bills = status => look(savedInvoices(headOffice, [['C26TVL', 1, '05/10/2026', 1000, status]])).source;
  assert.throws(() => joinFiles([bills('Hóa đơn bị thay thế'), bills('Hóa đơn gốc')]), /trùng số nhưng khác dữ liệu\. Nếu đây là hai lần xuất của cùng một báo cáo, chỉ nạp file mới nhất\./);
  const gl = (name, time) => file(name, time, glSheets([glRow('BRV1', day(5), 'Tuition Cash', 1000)]));
  assert.deepEqual(choose([gl('cu', 1), gl('moi', 2)], true).gl.map(({name}) => name), ['moi']);
});

test('file tải tay có cấu trúc khác bản lấy từ web vẫn được nhận ra và đọc đúng', () => {
  const payments = look(savedPayments([pmlRow('HN5.NVL', '05/10/2026', 1, 3000000, 'Cash'), pmlRow('TH01.TPU', '06/10/2026', 2, 500000, 'Cash', '', {'Status E-invoice': 'Adjusted'})]));
  assert.deepEqual([payments.kind, payments.source.rows.map(row => [row.center, row.invoice, row.amount])], ['pml', [['HN5.NVL', 1, 3000000]]]);
  // The orders are listed twice in the file, and only the second list holds amounts.
  const retail = look(savedRetail([{center: 'HN5.NVL', date: '10/01/2026', order: 'DH1', invoice: '0000077', amount: 45000, method: 'Tiền mặt'}, {center: 'TH01.TPU', date: '10/16/2026', order: 'DH2', amount: 0}]));
  assert.deepEqual([retail.kind, retail.source.rows.map(row => [row.order, row.invoice, row.date, row.amount, row.method])], ['retail', [['DH1', 77, day(1), 45000, 'Tiền mặt'], ['DH2', 0, day(16), 0, '']]]);
  const invoices = look(savedInvoices(thanhHoa, [['C26TTP', 12, '15/10/2026', 4200000], ['C26TTP', 11, '01/10/2026', 500000]]));
  assert.deepEqual([invoices.kind, invoices.source.rows.map(row => [row.series, row.number, row.date, row.total, row.status])], ['hd', [['C26TTP', 12, day(15), 4200000, 'Hóa đơn gốc'], ['C26TTP', 11, day(1), 500000, 'Hóa đơn gốc']]]);
  const ctb = look(ctbFull([ctbLine('BRV1', 'NVL0510202600000001'), ctbLine('BRV2', 'NVL0110202600000002', {Period: 102026, T_DATE: 1102026, BASE_AMOUNT: 5000})]));
  assert.deepEqual([ctb.kind, ctb.source.rows.map(row => [row.ref, row.date, row.raw[1], row.raw[18]])], ['ctb', [['BRV1', day(5), '0102026', 12345000], ['BRV2', day(1), '0102026', 5000]]]);
});

test('file không nhận ra thì nói giống nguồn nào nhất và thiếu cột gì', () => {
  const cut = ctbFull([ctbLine('BRV1', 'NVL0510202600000001')]).map(({name, rows}) => ({name, rows: rows.map(({no, cells}) => ({no, cells: cells.slice(0, 26)}))}));
  assert.deepEqual(look(cut), {near: 'Giống CTB nhất, nhưng thiếu cột L07.'});
  assert.deepEqual(look([{name: 'Sheet1', rows: [{no: 1, cells: ['abc', 'Reference']}]}]), {});
});

test('hóa đơn xếp theo đơn vị bán: trụ sở vào tài khoản 1, chi nhánh vào tài khoản 2', () => {
  assert.deepEqual([headOffice, thanhHoa, 'TỔ CHỨC GIÁO DỤC VÀ ĐÀO TẠO APOLLO VIỆT NAM TẠI TỈNH THANH HÓA', 'Công ty A', ''].map(branchOf), ['', 'thanh hoa', 'thanh hoa', '', '']);
  const file = (name, company, ...numbers) => ({name, source: look(savedInvoices(company, numbers.map(number => [company === thanhHoa ? 'C26TTP' : 'C26TVL', number, '05/10/2026', 1000]))).source});
  const head = file('tru so', headOffice, 1), more = file('tru so 2', headOffice, 2, 3), branch = file('chi nhanh', thanhHoa, 1, 2, 3, 4);
  const placed = (files, free = ['hd1', 'hd2']) => assign(files, free).map(([slot, list]) => [slot, ...list.map(({name}) => name)]);
  // The branch has more lines here, so the size of a file says nothing about its account.
  assert.deepEqual(placed([branch, head]), [['hd1', 'tru so'], ['hd2', 'chi nhanh']]);
  assert.deepEqual(placed([branch]), [['hd2', 'chi nhanh']]);
  assert.deepEqual(placed([head, more]), [['hd1', 'tru so', 'tru so 2']]);
  assert.deepEqual(placed([head, branch, more]), [['hd1', 'tru so', 'tru so 2'], ['hd2', 'chi nhanh']]);
  assert.deepEqual(placed([branch], ['hd1']), [['hd1', 'chi nhanh']]);
  assert.deepEqual(placed([head, branch], ['hd2']), [['hd2', 'tru so', 'chi nhanh']]);
});

const skip = available ? false : 'Máy này không có Playwright.';
let web, context, page;
const errors = [];
before(async () => {
  if (skip) return;
  web = await mockWeb();
  context = await openPlain(web.args, {viewport: {width: 1366, height: 625}});
  // The browser's own storage stands in for a folder on the disk: same handles, no system dialog.
  await context.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('ZHN', {create: true}); });
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(site);
  await page.waitForSelector('.source-lines');
  await page.fill('[data-input="period"]', '2026-10');
  await page.waitForFunction(() => document.querySelector('#period-label').textContent === 'Kỳ 10/2026');
});
after(async () => {
  await context?.close();
  web?.close();
});

const bytesOf = async sheets => [...await workbook(sheets.map(({name, rows}) => ({name, rows: Array.from({length: rows.at(-1).no}, (_, index) => rows.find(row => row.no === index + 1)?.cells ?? [])})))];
const drop = async (name, sheets) => page.evaluate(async ([name, bytes]) => {
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('ZHN', {create: true});
  const writer = await (await folder.getFileHandle(name, {create: true})).createWritable();
  await writer.write(new Uint8Array(bytes));
  await writer.close();
}, [name, await bytesOf(sheets)]);
const row = slot => page.locator('.source-line[data-slot="' + slot + '"]').innerText();
const loaded = (slot, count) => page.waitForFunction(([slot, count]) => document.querySelector('#content').getAttribute('aria-busy') === 'false' &&
  document.querySelector('[data-slot="' + slot + '"] .source-count').innerText.startsWith(count + ' dòng'), [slot, count]);
const back = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test('máy không cài được tiện ích: chọn thư mục một lần, file mới tự vào', {skip, timeout: 60000}, async () => {
  assert.doesNotMatch(await page.locator('#content').innerText(), /tiện ích|Lấy từ web/i);
  assert.equal(await page.locator('[data-action="pull"], [data-action="pull-all"], .setup').count(), 0);
  await drop('ReportPaymentList_NORTH.xlsx', pml(['HN5.NVL', '05/10/2026', 1], ['HN5.NVL', '20/10/2026', 2], ['HN7.VQ', '06/10/2026', 1]));
  await drop('BaoCaoChiTietHoaDon.xlsx', hdSheets([hdRow('C26TVL', 1, day(5), 1000000), hdRow('C26TVL', 2, day(20), 1000000)]));
  await drop('BaoCaoChiTietHoaDon (1).xlsx', savedInvoices(thanhHoa, [['C26TTP', 1, '06/10/2026', 1000000]]));
  await drop('Thang khac.xlsx', pml(['HN5.NVL', '05/09/2026', 7]));
  await drop('ghi chu.xlsx', [{name: 'Sheet1', rows: [{no: 1, cells: ['abc']}]}]);
  await page.click('[data-action="folder"]');
  await loaded('pml', 3);
  await loaded('hd1', 2);
  await loaded('hd2', 1);
  assert.match(await row('pml'), /ReportPaymentList_NORTH\.xlsx/);
  assert.match(await page.locator('.folder').innerText(), /Thư mục ZHN[\s\S]*3 file cho kỳ này/);
  await page.click('[data-action="folder-files"]');
  const list = await page.locator('.drawer .file-table').innerText();
  assert.match(list, /Thang khac\.xlsx[\s\S]*Kỳ khác/);
  assert.match(list, /ghi chu\.xlsx[\s\S]*Không phải nguồn/);
  await page.click('.drawer [data-close]');

  // A newer export takes over by itself when the user comes back, and one of the South is added to it.
  await drop('ReportPaymentList_NORTH (1).xlsx', pml(['HN5.NVL', '05/10/2026', 1], ['HN5.NVL', '20/10/2026', 2], ['HN7.VQ', '06/10/2026', 1], ['HN7.VQ', '21/10/2026', 3]));
  await back();
  await loaded('pml', 4);
  assert.doesNotMatch(await row('pml'), /NORTH\.xlsx/);
  await drop('ReportPaymentList_SOUTH.xlsx', pml(['HCM1.DBP', '05/10/2026', 1]));
  await back();
  await loaded('pml', 5);
  assert.deepEqual(errors, []);
});

test('nhớ thư mục sau khi tải lại trang, không tự đưa lại dữ liệu vừa bỏ', {skip, timeout: 60000}, async () => {
  await page.reload();
  await page.waitForSelector('.folder [data-action="folder-read"]');
  assert.match(await page.locator('.folder').innerText(), /Thư mục ZHN/);
  await loaded('pml', 5);
  await page.click('[data-action="remove"][data-slot="pml"]');
  await page.click('#confirm-yes');
  await page.waitForFunction(() => document.querySelector('[data-slot="pml"] .pill').textContent === 'Chưa có');
  await drop('RUN112.xlsx', glSheets([glRow('BRV1', day(3), 'Tuition by Card NVL', 100)]));
  await back();
  await page.waitForTimeout(500);
  assert.match(await row('pml'), /Chưa có/);
  assert.match(await page.locator('.folder').innerText(), /Tạm dừng tự đọc/);
  await page.click('[data-action="folder-read"]');
  await loaded('pml', 5);
  await loaded('gl', 1);
  assert.deepEqual(errors, []);
});

test('chọn nhiều file một lúc khi không dùng thư mục; file lỗi được chỉ rõ', {skip, timeout: 60000}, async () => {
  const pick = async (selector, files) => {
    const chooser = page.waitForEvent('filechooser');
    await page.click(selector);
    await (await chooser).setFiles(await Promise.all(files.map(async ([name, sheets]) => ({name, mimeType: 'application/octet-stream', buffer: Buffer.from(await bytesOf(sheets))}))));
  };
  await pick('[data-action="files"]', [['ctb AHN.xlsx', ctbSheets([ctbRow('BRV1', 'NVL0510202600000001')])], ['Book-Gift-PT Fee.xlsx', retailSheets([retailRow('HN5.NVL', '10/05/2026', 20, 90000, 'Tiền mặt')])],
    ['sai.xlsx', pml(['HN5.NVL', '05/10/2026', 1, 'abc'])]]);
  await page.waitForSelector('.drawer .file-table');
  assert.match(await page.locator('.drawer .file-table').innerText(), /sai\.xlsx[\s\S]*số tiền không hợp lệ[\s\S]*Chưa đọc được/);
  await page.click('.drawer [data-close]');
  await loaded('ctb', 1);
  await loaded('retail', 1);
  await loaded('pml', 5);
  // One source from two files, one for each region.
  await pick('[data-action="file"][data-slot="ctb"]', [['ctb AHN.xlsx', ctbSheets([ctbRow('BRV1', 'NVL0510202600000001')])], ['ctb ATH.xlsx', ctbSheets([ctbRow('BRV2', 'TPU0510202600000001', 'TH0001.TPU')])]]);
  await loaded('ctb', 2);
  // What was chosen by hand stays until something newer than that reaches the folder.
  await back();
  await page.waitForTimeout(500);
  assert.match(await row('ctb'), /ctb AHN\.xlsx, ctb ATH\.xlsx/);
  for (const slot of ['pml', 'retail', 'ctb', 'hd1', 'gl']) {
    await page.click('[data-action="ways"][data-slot="' + slot + '"]');
    assert.ok(await page.locator('.drawer li').count() > 0, slot);
    await page.click('.drawer [data-close]');
  }
  assert.deepEqual(errors, []);
});

test('CTB lưu từ bản web cũ: trang Dữ liệu gốc báo thiếu cột, có thư mục thì tự đọc lại cho đủ', {skip, timeout: 60000}, async () => {
  // Leaves in the browser what the earlier version of the site kept of CTB.
  const age = origin => page.evaluate(origin => new Promise((resolve, reject) => {
    const request = indexedDB.open('zhn-reconciliation');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const base = request.result, store = base.transaction('workspace', 'readwrite').objectStore('workspace'), key = 'v2:period:2026-10', read = store.get(key);
      read.onsuccess = () => {
        const space = read.result, {source, meta} = space.slots.ctb;
        for (const row of source.rows) delete row.raw;
        meta.origin = origin;
        store.put(space, key).onsuccess = () => { base.close(); resolve(); };
      };
    };
  }), origin);
  const note = () => page.locator('#raw-list .control-note').count();
  const show = async () => {
    await page.goto(site + '#data');
    await page.reload();
    await page.click('.tab-row [data-value="ctb"]');
    await page.waitForFunction(() => document.querySelector('.raw-table thead')?.innerText.includes('VN_DESC2'));
    return page.locator('.raw-table thead th').allTextContents();
  };
  await age('file');
  assert.deepEqual(await show(), [...ctbColumns]);
  assert.match(await page.locator('#raw-list .control-note').innerText(), /đủ 30 cột[\s\S]*Nạp lại CTB/);
  await drop('ctb AHN.xlsx', ctbFull([ctbLine('BRV1', 'NVL0510202600000001')]));
  await page.goto(site + '#load');
  await page.reload();
  await loaded('ctb', 1);
  await age('folder');
  await show();
  await page.waitForFunction(() => document.querySelector('.raw-table tbody')?.innerText.includes('KHOA1'));
  assert.equal(await note(), 0);
  await page.goto(site + '#load');
  await page.waitForSelector('.source-lines');
  assert.deepEqual(errors, []);
});

test('trang Nạp dữ liệu không có tiện ích vẫn vừa một màn hình', {skip, timeout: 30000}, async () => {
  for (const [width, height] of [[1920, 945], [1366, 625], [1280, 585]]) {
    await page.setViewportSize({width, height});
    const over = await page.evaluate(() => [document.documentElement.scrollHeight > innerHeight, document.documentElement.scrollWidth > innerWidth, document.querySelector('#content').scrollHeight > document.querySelector('#content').clientHeight + 1]);
    assert.deepEqual(over, [false, false, false], width + '×' + height);
  }
});

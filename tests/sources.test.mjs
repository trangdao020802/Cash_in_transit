import assert from 'node:assert/strict';
import {test} from 'node:test';
import {builtDirectory} from '../dist/center-directory.mjs';
import {regions} from '../dist/centers.mjs';
import {joinSources, mergeInvoices, pmlColumns, readDirectory} from '../dist/sources.mjs';
import {readSheets} from '../dist/workbook.mjs';
import {workbook} from '../dist/xlsx-export.mjs';
import {day, hdRow, hdSheets, glRow, glSheets, pmlRow, pmlSheets, read, retailRow, retailSheets, ctbFull, ctbLine, ctbRow, ctbSheets} from './fixtures.mjs';

test('Payment List tìm đúng dòng tiêu đề và đọc số tiền dạng chữ', () => {
  const source = read('pml', pmlSheets([pmlRow('HN5.NVL', '05/10/2026 09:30', 12, '7,200,000', 'Cash')]));
  assert.equal(source.rows.length, 1);
  assert.deepEqual([source.rows[0].no, source.rows[0].invoice, source.rows[0].amount], [5, 12, 7200000]);
  assert.equal(Math.floor(source.rows[0].date), day(5));
});

test('Payment List chỉ giữ hóa đơn Paid và ghi số dòng đã bỏ', () => {
  const row = (invoice, status) => pmlRow('HN5.NVL', '05/10/2026', invoice, 1000000, 'Cash', '', {'Status E-invoice': status, 'Contract No': 'NVL2610-CT-000' + invoice});
  const source = read('pml', pmlSheets([row(1, 'Paid'), row(2, 'Adjusted'), row(3, 'Cancelled'), row(4, 'Adjusted'), row(5, 'paid ')]));
  assert.deepEqual(source.rows.map(item => item.invoice), [1, 5]);
  assert.deepEqual(source.notes, ['Chỉ lấy hóa đơn Paid, đã bỏ 2 dòng Adjusted, 1 dòng Cancelled.']);
  assert.deepEqual(read('pml', pmlSheets([row(1, 'Paid')])).notes, []);
  assert.throws(() => read('pml', pmlSheets([row(2, 'Adjusted')])), /không có hóa đơn Paid nào của kỳ 10\/2026/);
  // A file without the column still loads, and says that nothing was sifted.
  const bare = read('pml', pmlSheets([row(1, ''), row(2, '')]));
  assert.equal(bare.rows.length, 2);
  assert.match(bare.notes[0], /không có cột Invoice status/);
});

test('Payment List đọc được tên cột trên trang Hub, khác tên cột trong file xuất', () => {
  const online = {'Contract No': 'Contract code', 'Contract type name': 'Contract type', 'Contract business type': 'Business type', 'Status E-invoice': 'Invoice status'};
  const row = pmlRow('HN5.NVL', '05/10/2026', 1, 1000000, 'Cash', '', {'Contract No': 'NVL2610-CT-0001', 'Contract type name': 'Renew', 'Contract business type': 'Upsell'});
  const source = read('pml', [{name: 'PML', rows: [pmlColumns.map(name => online[name] ?? name), row].map((cells, index) => ({no: index + 1, cells}))}]);
  assert.deepEqual([4, 6, 7, 8].map(index => source.rows[0].raw[index]), ['NVL2610-CT-0001', 'Renew', 'Upsell', 'Paid']);
});

test('nguồn sai kỳ hoặc sai số tiền dừng và chỉ rõ dòng', () => {
  const rows = [pmlRow('HN5.NVL', '05/11/2026', 12, 100, 'Cash'), pmlRow('HN5.NVL', '05/10/2026', 13, 'abc', 'Cash')];
  assert.throws(() => read('pml', pmlSheets(rows)), error => {
    assert.match(error.message, /2 dòng cần sửa/);
    assert.match(error.message, /Dòng 5 · Invoice date = 05\/11\/2026 · ngày 05\/11\/2026 nằm ngoài kỳ 10\/2026/);
    assert.match(error.message, /Dòng 6 · Final payment invoice amount = abc · số tiền không hợp lệ/);
    return true;
  });
  const sheets = pmlSheets([]);
  sheets[0].rows[1].cells = sheets[0].rows[1].cells.filter(name => name !== 'KOC');
  assert.throws(() => read('pml', sheets), /thiếu cột KOC/);
});

test('RT01 nhận ngày theo cả hai thứ tự', () => {
  const us = read('retail', retailSheets([retailRow('HN5.NVL', '10/31/2026', 20, 200000, 'Tiền mặt'), retailRow('HN5.NVL', '10/2/2026', 21, 1, 'Tiền mặt')]));
  assert.deepEqual(us.rows.map(row => row.date), [day(31), day(2)]);
  const vn = read('retail', retailSheets([retailRow('HN5.NVL', '31/10/2026', 20, 200000, 'Tiền mặt'), retailRow('HN5.NVL', '02/10/2026', 21, 1, 'Tiền mặt')]));
  assert.deepEqual(vn.rows.map(row => row.date), [day(31), day(2)]);
  assert.equal(vn.rows[0].raw[5], '00000020');
});

test('hóa đơn hai tài khoản được gộp, trùng mà lệch thì báo', () => {
  const one = read('hd', hdSheets([hdRow('C26TVL', 1, day(2), 100), hdRow('C26TVL', 2, day(3), 200)]));
  const two = read('hd', hdSheets([hdRow('C26TVL', 2, day(3), 200), hdRow('C26TVL', 3, day(3), 300)]));
  assert.deepEqual(mergeInvoices([one, two]).map(row => row.number), [1, 2, 3]);
  const changed = read('hd', hdSheets([hdRow('C26TVL', 2, day(3), 201)]));
  assert.throws(() => mergeInvoices([one, changed]), /C26TVL số 00000002 trùng số nhưng khác dữ liệu/);
  const shared = hdSheets([hdRow('C26TTP', 2, day(3), 201)]);
  shared[0].rows[0].cells = shared[0].rows[0].cells.map(name => name === 'Tên công ty' ? 'Khác' : name);
  assert.throws(() => read('hd', shared), /Tên công ty/);
});

test('bảng kê của công cụ tải hóa đơn: nhận bán ra, từ chối mua vào', () => {
  const heads = ['STT', 'Loại', 'Ngày lập', 'Mẫu số', 'Ký hiệu', 'Số HĐ', 'Tên người bán', 'Tên người mua', 'Tổng thanh toán', 'Trạng thái'];
  const line = (type, state) => [1, type, '02/10/2026', '1', 'C26TVL', '12', 'Công ty A', 'An', 100, state];
  const list = (name, ...rows) => [{name, rows: [heads, ...rows].map((cells, index) => ({no: index + 1, cells}))}];
  const [row] = read('hd', list('Bảng kê hóa đơn', line('Bán ra', 'Đã bị hủy'), ['', 'TỔNG'])).rows;
  assert.deepEqual([row.number, row.date, row.total, row.status, row.company, row.buyer], [12, day(2), 100, 'Đã hủy', 'Công ty A', 'An']);
  assert.throws(() => read('hd', list('Bảng kê hóa đơn', line('Mua vào', 'Hóa đơn mới'))), /mua vào/);
  assert.equal(read('hd', [...list('Bảng kê mua vào', line('Mua vào', 'Hóa đơn mới')), ...list('Bảng kê bán ra', line('Bán ra', 'Hóa đơn mới'))]).sheet, 'Bảng kê bán ra');
});

// The headings follow the tax portal's on-screen table and the usual shape of its export; no real file has been seen yet.
const portalHeads = ['STT', 'Ký hiệu mẫu số', 'Ký hiệu hóa đơn', 'Số hóa đơn', 'Ngày lập', 'MST người bán/MST người xuất hàng', 'Tên người bán/Tên người xuất hàng',
  'MST người mua/MST người nhận hàng', 'Tên người mua/Tên người nhận hàng', 'Tổng tiền chưa thuế', 'Tổng tiền thuế', 'Tổng tiền chiết khấu thương mại', 'Tổng tiền phí',
  'Tổng tiền thanh toán', 'Đơn vị tiền tệ', 'Tỷ giá', 'Trạng thái hóa đơn', 'Kết quả kiểm tra hóa đơn'];
const portal = (heads, ...lines) => [{name: 'Sheet1', rows: [['DANH SÁCH HÓA ĐƠN'], ['Từ ngày 01/10/2026 đến ngày 31/10/2026'], heads, ...lines].map((cells, index) => ({no: index + 4, cells}))}];
const portalLine = (number, state) => [number, 1, 'C26TVL', number, '02/10/2026', '0101000001', 'Công ty A', '', 'An', 90, 10, '', '', 100, 'VND', 1, state, 'Đã cấp mã hóa đơn'];

test('file từ nút Xuất hóa đơn của trang thuế: đúng số tiền, tên và trạng thái', () => {
  const rows = read('hd', portal(portalHeads, portalLine(12, 'Hóa đơn mới'), portalLine(13, 'Hóa đơn đã bị hủy'), portalLine(14, 'Hóa đơn đã bị thay thế'), portalLine(15, 'Hóa đơn điều chỉnh'))).rows;
  assert.deepEqual(rows.map(row => row.status), ['Hóa đơn gốc', 'Đã hủy', 'Bị thay thế', 'Hóa đơn điều chỉnh']);
  assert.deepEqual([rows[0].number, rows[0].form, rows[0].series, rows[0].date, rows[0].total, rows[0].company, rows[0].buyer], [12, '1', 'C26TVL', day(2), 100, 'Công ty A', 'An']);
  assert.deepEqual([rows[0].raw[13], rows[0].raw[14]], [90, 10]);
  // A heading that is not known yet is named together with the ones that are there.
  assert.throws(() => read('hd', portal(portalHeads.map(name => name === 'Tổng tiền thanh toán' ? 'Thành tiền' : name), portalLine(12, 'Hóa đơn mới'))),
    /thiếu cột Tổng tiền hóa đơn\. Dòng này đang có các cột: STT, Ký hiệu mẫu số.*Thành tiền/);
});

test('nhiều file của một nguồn được gộp, dòng trùng giữa các file chỉ tính một lần', () => {
  const row = (center, invoice, no) => pmlRow(center, '05/10/2026', invoice, 1000000, 'Cash', '', {'No.': no});
  const north = read('pml', pmlSheets([row('HN5.NVL', 1, 1), row('HN7.VQ', 1, 2)])), again = read('pml', pmlSheets([row('HN7.VQ', 1, 1), row('HCM1.DBP', 1, 2)]));
  const joined = joinSources([north, again]);
  assert.deepEqual(joined.rows.map(item => item.center), ['HN5.NVL', 'HN7.VQ', 'HCM1.DBP']);
  assert.match(joined.notes.at(-1), /bỏ 1 dòng trùng/);
  // Two equal lines inside one file are two sales.
  const sale = retailRow('HN5.NVL', '10/05/2026', 20, 90000, 'Tiền mặt'), twice = read('retail', retailSheets([sale, sale]));
  assert.equal(joinSources([twice, read('retail', retailSheets([sale]))]).rows.length, 2);
});

test('RUN112 chỉ giữ BR Nợ 112 học phí từ đầu kỳ', () => {
  const rows = [glRow('BRV1', day(3), 'Tuition by Card NVL', 100), glRow('BRV0', day(30, 9), 'Tuition by Card NVL', 100),
    glRow('JV1', day(3), 'Tuition by Card NVL', 100), glRow('BRV2', day(2, 11), 'Tuition Cash NVL', 50)];
  assert.deepEqual(read('gl', glSheets(rows)).rows.map(row => row.ref), ['BRV1', 'BRV2']);
  assert.throws(() => read('gl', glSheets([glRow('BRV2', day(2, 11), 'Tuition Cash NVL', 50)])), /không có dòng nào của kỳ 10\/2026/);
  const [link] = read('ctb', ctbSheets([ctbRow('BRV1', 'NVL0210202600000012')])).rows;
  assert.deepEqual([link.token, link.date, link.side], ['NVL0210202600000012', day(5), 'C']);
});

test('RUN112 không còn dòng nào sau khi lọc thì báo cột và giá trị đã loại, không nạp 0 dòng', () => {
  const [sheet] = glSheets([glRow('BRV1', day(3), 'Tuition by Card NVL', 100), glRow('BRV2', day(4), 'Tuition Cash NVL', 50), glRow('JV1', day(4), 'Tuition Cash NVL', 50)]);
  const heads = sheet.rows.find(row => row.no === 7).cells;
  const load = (name, value) => () => read('gl', [{...sheet, rows: sheet.rows.map(row => row.no < 8 ? row
    : {...row, cells: row.cells.map((cell, index) => index === heads.indexOf(name) ? value : cell)})}]);
  assert.throws(load('L08', ''), /RUN112 có 3 dòng kỳ 10\/2026 nhưng không có dòng nào để đối soát.*còn 2 dòng.*L08.*TUIT01.*trống \(2 dòng\).*dòng 8/);
  assert.throws(load('L08', 0), /L08.*"0" \(2 dòng\)/);
  assert.throws(load('Debit/Credit', 'Debit'), /Debit\/Credit.*"Debit" \(2 dòng\)/);
  assert.throws(load('Account Code', 338702), /Account Code.*112.*"338702" \(2 dòng\)/);
  assert.throws(load('Transaction Reference', 'JV7'), /Transaction Reference.*BR/);
  assert.throws(load('Description', 'Nguyen Van A nop tien'), error => /Description.*Tuition/.test(error.message) && !error.message.includes('Nguyen'));
  assert.throws(load('Transaction Date', '12/25/2026'), /Transaction Date.*12\/25\/2026/);
});

test('RUN112 lấy đúng sheet RUN112, tiêu đề dòng 7, dữ liệu từ dòng 8', () => {
  const [run] = glSheets([glRow('BRV1', day(3), 'Tuition by Card NVL', 100)]);
  const other = {name: 'Sheet1', rows: glSheets([glRow('BRV9', day(3), 'Tuition by Card NVL', 900)])[0].rows};
  for (const name of ['RUN112', 'Run 112', 'RUN112 T10']) {
    const source = read('gl', [other, {...run, name}]);
    assert.deepEqual([source.sheet, source.rows.map(row => [row.no, row.ref])], [name, [[8, 'BRV1']]]);
  }
  assert.equal(read('gl', [{...run, name: 'RUN112 T10'}, run]).sheet, 'RUN112');
  assert.equal(read('gl', [other]).rows[0].ref, 'BRV9');
  assert.throws(() => read('gl', [other, {...other, name: 'Sheet2'}]), /không có sheet RUN112/);
  assert.throws(() => read('gl', [{...run, name: 'RUN112 T9'}, {...run, name: 'RUN112 T10'}]), /RUN112 T9, RUN112 T10/);
  const moved = {...run, rows: run.rows.map(row => ({...row, no: row.no - 1}))};
  assert.throws(() => read('gl', [moved]), /dòng 7 phải là tiêu đề, dữ liệu lấy từ dòng 8. Dòng 7 đang thiếu cột Transaction Reference/);
  const renamed = {...run, rows: run.rows.map(row => ({...row, cells: row.cells.map(cell => cell === 'Base Amount' ? 'Amount VND' : cell)}))};
  assert.throws(() => read('gl', [renamed]), /Dòng 7 đang thiếu cột Base Amount/);
});

test('đọc lại file Excel do web xuất và danh mục center', async () => {
  const center = ['HN5.NVL', 'C26TVL', '131NVL01', 'HN0005.NVL', 'NVL', '', 'AHN'];
  const bytes = await workbook([{name: '_PML_DATA', rows: [['Center'], [...Array(30).fill(''), ...center]]}, {name: 'CHECK', rows: [['Bỏ qua']]},
    {name: 'PML', rows: [['A & <B>', {v: 1.5, format: 'money', fill: 'FFFF00'}, {v: day(5), format: 'date'}]]}]);
  const sheets = await readSheets(new File([bytes], 'mau.xlsx'));
  assert.deepEqual(sheets.map(sheet => sheet.name), ['_PML_DATA', 'PML']);
  assert.deepEqual(sheets[1].rows[0].cells, ['A & <B>', 1.5, day(5)]);
  assert.deepEqual(readDirectory(sheets), [{code: 'HN5.NVL', series: 'C26TVL', account: '131NVL01', l07: 'HN0005.NVL', prefix: 'NVL', alias: '', business: 'AHN'}]);
  const [csv] = await readSheets(new File(['a;b\n"x;1";2\n'], 'mau.csv'));
  assert.deepEqual(csv.rows.map(row => row.cells), [['a', 'b'], ['x;1', '2']]);
});

test('danh mục center đọc được từ file Center năm cột và không nhận center ghi hai lần', () => {
  const file = (...lines) => [{name: 'Sheet1', rows: [['l07', 'ký hiệu hóa đơn', 'BUSSINESS', 'tk 131', 'center', null], ...lines].map((cells, index) => ({no: index + 1, cells}))}];
  const line = ['HN0005.NVL', 'C26TVL', 'AHN', '131NVL01', 'HN5.NVL', null];
  assert.deepEqual(readDirectory(file(line, [null, null, null, null, null, null])), [{code: 'HN5.NVL', series: 'C26TVL', account: '131NVL01', l07: 'HN0005.NVL', prefix: '', alias: '', business: 'AHN'}]);
  assert.throws(() => readDirectory(file(line, line)), /HN5\.NVL hai lần/);
  assert.throws(() => readDirectory([{name: 'Sheet1', rows: [{no: 1, cells: ['center', 'l07']}, {no: 2, cells: ['HN5.NVL', 'HN0005.NVL']}]}]), /Cần các cột center, l07/);
});

test('danh mục ghi sẵn trong web: mỗi center một dòng, đủ L07, TK 131, business và mã VN_DESC2', () => {
  assert.equal(new Set(builtDirectory.map(center => center.code)).size, builtDirectory.length);
  assert.equal(new Set(builtDirectory.map(center => center.l07)).size, builtDirectory.length);
  for (const center of builtDirectory) {
    assert.ok(regions.nationwide.centers.includes(center.code), center.code);
    assert.ok(center.l07 && center.account && center.business && center.prefix, center.code);
  }
  assert.equal(builtDirectory.filter(center => center.series).length, 30);
});

test('CTB thiếu cột thì ghi rõ cột nào để trống; gộp hai file không báo hai lần và không đếm dòng hai lần', () => {
  const full = read('ctb', ctbFull([ctbLine('BRV1', 'A'), ctbLine('BRV1', 'A', {COURSE: 'KHOA2'})]));
  assert.deepEqual(full.notes, []);
  assert.deepEqual([full.rows[0].ref, full.rows[0].token, full.rows[0].l07, full.rows[0].side, full.rows[0].date, full.rows[0].business], ['BRV1', 'A', 'HN0005.NVL', 'D', day(5), 'AHN']);
  const north = read('ctb', ctbSheets([ctbRow('BRV1', 'A')])), south = read('ctb', ctbSheets([ctbRow('BRV2', 'B')]));
  assert.match(north.notes[0], /^CTB không có 24 cột nên để trống: Period, DUE_DATE, ACCOUNT_CODE, .*L09\.$/);
  assert.equal(joinSources([north, south]).notes.length, 1);
  // The same line read from a text file and from a spreadsheet is one line; another course is another line.
  const typed = read('ctb', ctbFull([ctbLine('BRV1', 'A', {T_DATE: 5102026, Period: 102026, BASE_AMOUNT: 12345000, ASSET_QTY: 1, L02: 0, L04: 0, L05: 0, L06: 0})]));
  assert.equal(joinSources([full, typed]).rows.length, 2);
});

test('ký tự xuống dòng mà Hub ghi dạng _x000D_ trong file Excel không hiện thành chữ', async () => {
  const [sheet] = await readSheets(new File([await workbook([{name: 'Report', rows: [['HD1_x000D_\nhttps://hub', '_x0041_B', 'C26TVL_x1']]}])], 'a.xlsx'));
  assert.deepEqual(sheet.rows[0].cells, ['HD1\r\nhttps://hub', 'AB', 'C26TVL_x1']);
});

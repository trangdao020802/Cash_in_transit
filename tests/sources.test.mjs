import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mergeInvoices, readDirectory} from '../dist/sources.mjs';
import {readSheets} from '../dist/workbook.mjs';
import {workbook} from '../dist/xlsx-export.mjs';
import {day, hdRow, hdSheets, glRow, glSheets, pmlRow, pmlSheets, read, retailRow, retailSheets, ctbRow, ctbSheets} from './fixtures.mjs';

test('Payment List tìm đúng dòng tiêu đề và đọc số tiền dạng chữ', () => {
  const source = read('pml', pmlSheets([pmlRow('HN5.NVL', '05/10/2026 09:30', 12, '7,200,000', 'Cash')]));
  assert.equal(source.rows.length, 1);
  assert.deepEqual([source.rows[0].no, source.rows[0].invoice, source.rows[0].amount], [5, 12, 7200000]);
  assert.equal(Math.floor(source.rows[0].date), day(5));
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

test('RUN112 chỉ giữ BR Nợ 112 học phí từ đầu kỳ', () => {
  const rows = [glRow('BRV1', day(3), 'Tuition by Card NVL', 100), glRow('BRV0', day(30, 9), 'Tuition by Card NVL', 100),
    glRow('JV1', day(3), 'Tuition by Card NVL', 100), glRow('BRV2', day(2, 11), 'Tuition Cash NVL', 50)];
  assert.deepEqual(read('gl', glSheets(rows)).rows.map(row => row.ref), ['BRV1', 'BRV2']);
  assert.throws(() => read('gl', glSheets([glRow('BRV2', day(2, 11), 'Tuition Cash NVL', 50)])), /không có dòng nào của kỳ 10\/2026/);
  const [link] = read('ctb', ctbSheets([ctbRow('BRV1', 'NVL0210202600000012')])).rows;
  assert.deepEqual([link.token, link.date, link.side], ['NVL0210202600000012', day(5), 'C']);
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

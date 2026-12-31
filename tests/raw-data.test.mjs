import assert from 'node:assert/strict';
import {test} from 'node:test';
import {rawWorkbook} from '../dist/export-files.mjs';
import {rawTable} from '../dist/raw-data.mjs';
import {ctbColumns} from '../dist/sources.mjs';
import {readSheets} from '../dist/workbook.mjs';
import {ctbFull, ctbLine, ctbRow, ctbSheets, day, glRow, glSheets, hdRow, hdSheets, pmlRow, pmlSheets, read, retailRow, retailSheets} from './fixtures.mjs';

const names = table => table.columns.map(column => column.name);
const cell = (table, name, row = 0) => table.rows[row][names(table).indexOf(name)];

test('bảng Payment List gốc: bỏ cột trống, đổi số tiền, gắn link vào mã hợp đồng', () => {
  const url = 'https://hub24.apollo.vn:7777/contract/detail/51';
  const source = read('pml', pmlSheets([
    pmlRow('HN5.NVL', '05/10/2026 09:30', 12, '7,200,000', 'Cash', '', {'Contract No': 'NVL2610-CT-0001', 'Discount amount': '1,500,000', 'Course Fee': 'Primary 2026'}),
    pmlRow('HN7.VQ', '06/10/2026', 13, '900,000', 'Payoo POS', '', {'Contract No': 'VQN2610-DEP-0002'})]));
  const table = rawTable(source, {}, {'NVL2610-CT-0001': url});
  assert.deepEqual(names(table), ['Center code', 'Contract code', 'Payment type', 'Status E-invoice', 'Invoice date', 'VAT Invoice No.', 'Student Name', 'KOC', 'Course Fee', 'Discount amount', 'Final payment invoice amount', 'Method']);
  assert.deepEqual([cell(table, 'Final payment invoice amount'), cell(table, 'Discount amount'), cell(table, 'Course Fee'), cell(table, 'Discount amount', 1)], [7200000, 1500000, 'Primary 2026', '']);
  assert.equal(Math.floor(cell(table, 'Invoice date')), day(5));
  assert.deepEqual([table.links, table.bare, table.count], [{'NVL2610-CT-0001': url}, 1, 2]);
});

test('tìm trong dữ liệu gốc theo chữ không dấu, ngày, số tiền và lật trang', () => {
  const source = read('pml', pmlSheets(Array.from({length: 120}, (_, index) => pmlRow('HN5.NVL', '05/10/2026', index + 1, 1000000 + index, 'Cash'))));
  const find = query => rawTable(source, {query}).count;
  assert.deepEqual([find('hoc vien 77'), find('1.000.076'), find('1000076'), find('05/10/2026'), find('hn5.nvl'), find('không có')], [1, 1, 1, 120, 120, 0]);
  const last = rawTable(source, {page: 9, size: 50});
  assert.deepEqual([last.page, last.rows.length, last.count], [3, 20, 120]);
});

test('mỗi nguồn có đủ cột của bảng gốc', () => {
  const tables = {
    retail: read('retail', retailSheets([retailRow('HN5.NVL', '10/05/2026', 3, 500000, 'Tiền mặt', {Quantity: '2', Price: '250,000'})])),
    hd: read('hd', hdSheets([hdRow('C26TVL', 3, '05/10/2026', 500000)])),
    gl: read('gl', glSheets([glRow('BRV2610000001', day(5), 'Tuition Cash NVL', 500000)])),
    ctb: read('ctb', ctbSheets([ctbRow('BRV2610000001', 'NVL0510202600000003')]))
  };
  const shown = Object.fromEntries(Object.entries(tables).map(([kind, source]) => [kind, rawTable(source, {})]));
  assert.deepEqual([cell(shown.retail, 'Price'), cell(shown.retail, 'Amount'), cell(shown.retail, 'Quantity')], [250000, 500000, 2]);
  assert.deepEqual([cell(shown.hd, 'Tổng tiền hóa đơn'), cell(shown.hd, 'Ký hiệu')], [500000, 'C26TVL']);
  assert.deepEqual([cell(shown.gl, 'Dòng'), cell(shown.gl, 'Transaction Reference'), cell(shown.gl, 'Base Amount')], [8, 'BRV2610000001', 500000]);
  assert.deepEqual([cell(shown.ctb, 'VN_DESC2'), cell(shown.ctb, 'T_DATE')], ['NVL0510202600000003', '05102026']);
});

const hubHeads = ['REFERENCE', 'Period', 'T_DATE', 'DUE_DATE', 'ACCOUNT_CODE', 'MAIN_DESC', 'VN_DESC1', 'VN_DESC2', 'VN_DESC3', 'EN_DESC1', 'EN_DESC2', 'D_C', 'JOURNAL_TYPE', 'ASSET_CODE', 'ASSET_QTY', 'ASSET_IND',
  'CURRENCY', 'CRR_AMOUNT', 'BASE_AMOUNT', 'COURSE', 'L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08', 'L09', 'L10'];

test('CTB có đủ 30 cột như trên Hub, đúng thứ tự, kể cả cột trống', () => {
  assert.deepEqual([...ctbColumns], hubHeads);
  const table = rawTable(read('ctb', ctbFull([ctbLine('BRV1', 'NVL0510202600000003'), ctbLine('BRV1', 'NVL0510202600000003', {D_C: 'C'})])));
  assert.deepEqual(names(table), hubHeads);
  assert.deepEqual(table.rows[0], ['BRV1', '0102026', '05102026', '', '', 'Tuition Bank Transfer NVL', 'Thu tiền học phí', 'NVL0510202600000003', 'MA02', '', '', 'D', 'CTB', '', 1, '', '', '', 12345000, 'KHOA1',
    'MA01', '0', 'MA03', '0', '0', '0', 'HN0005.NVL', 'TUIT01', 'MA09', 'AHN']);
  assert.deepEqual([table.count, table.short], [2, false]);
  // A spreadsheet turns the codes into numbers and drops their first zero.
  const numbers = rawTable(read('ctb', ctbFull([ctbLine('BRV1', 'A', {Period: 102026, T_DATE: 5102026, DUE_DATE: day(7), BASE_AMOUNT: 12345000})])));
  assert.deepEqual(numbers.rows[0].slice(1, 4).concat(numbers.rows[0][18]), ['0102026', '05102026', '07102026', 12345000]);
});

test('tìm CTB theo ngày viết kiểu nào cũng được', () => {
  const source = read('ctb', ctbFull([ctbLine('BRV1', 'A'), ctbLine('BRV2', 'B', {T_DATE: '06102026'})]));
  assert.deepEqual(['05102026', '05/10/2026', '12.345.000', 'khoa1'].map(query => rawTable(source, {query}).count), [1, 1, 2, 2]);
});

test('CTB lưu từ bản web cũ vẫn hiện, và báo là thiếu cột', () => {
  const source = read('ctb', ctbFull([ctbLine('BRV1', 'NVL0510202600000003', {ACCOUNT_CODE: '131NVL01'})]));
  const table = rawTable({...source, rows: source.rows.map(({raw, ...row}) => row)});
  assert.equal(table.short, true);
  assert.deepEqual(names(table), hubHeads);
  assert.deepEqual(['REFERENCE', 'T_DATE', 'ACCOUNT_CODE', 'VN_DESC2', 'D_C', 'L07', 'L10', 'COURSE'].map(name => cell(table, name)), ['BRV1', '05102026', '131NVL01', 'NVL0510202600000003', 'D', 'HN0005.NVL', 'AHN', '']);
});

const reopen = async (source, name) => (await readSheets(new File([await rawWorkbook(source, name)], name + '.xlsx')))[0];

test('file tải về có đủ dòng, cùng cột với bảng trên web, số ra số và giữ số 0 ở đầu', async () => {
  const source = read('pml', pmlSheets(Array.from({length: 120}, (_, index) => pmlRow('HN5.NVL', '05/10/2026', index + 1, '1,000,0' + String(index).padStart(2, '0').slice(-2), 'Cash', '', {'Contract No': 'NVL2610-CT-' + index}))));
  const sheet = await reopen(source, 'PAYMENT_LIST'), table = rawTable(source, {size: 500});
  assert.equal(sheet.name, 'PAYMENT_LIST');
  assert.deepEqual(sheet.rows[0].cells, names(table));
  assert.equal(sheet.rows.length, 121);
  assert.deepEqual(sheet.rows.slice(1).map(row => Array.from(row.cells, value => value ?? '')), table.rows);
  const last = Object.fromEntries(names(table).map((name, index) => [name, sheet.rows[1].cells[index]]));
  assert.deepEqual([last['VAT Invoice No.'], last['Invoice date'], last['Final payment invoice amount']], ['0000001', day(5), 1000000]);
});

test('file tải về của từng bảng đọc lại được đúng dữ liệu cũ', async () => {
  const given = {
    pml: read('pml', pmlSheets([pmlRow('HN5.NVL', '05/10/2026 09:30', 12, '7,200,000', 'Payoo POS', 'Payoo POS')])),
    retail: read('retail', retailSheets([retailRow('HN5.NVL', '10/05/2026', 3, 500000, 'Tiền mặt', {'Order code': 'IHN0005.NVLEC1', Price: '250,000', 'Student code': 'HV1', 'Product code': 'B1', Status: 'Paid', Quantity: 1})])),
    hd: read('hd', hdSheets([hdRow('C26TVL', 3, '05/10/2026', 500000)])),
    ctb: read('ctb', ctbFull([ctbLine('BRV1', 'NVL0510202600000003'), ctbLine('BRV1', 'NVL0510202600000003', {D_C: 'C', BASE_AMOUNT: '-1,500'})]))
  };
  const plain = ({no, raw, ...row}) => row;
  for (const [kind, source] of Object.entries(given)) {
    const again = read(kind, [await reopen(source, kind.toUpperCase())]);
    assert.deepEqual(again.rows.map(plain), source.rows.map(plain), kind);
  }
  const ledger = await reopen(read('gl', glSheets([glRow('BRV2610000001', day(5), 'Tuition Cash NVL', 500000)])), 'RUN112');
  assert.deepEqual(ledger.rows.map(row => row.cells), [['Dòng', 'Transaction Reference', 'Transaction Date', 'Account Code', 'Description', 'Base Amount', 'L07'], [8, 'BRV2610000001', day(5), '112101', 'Tuition Cash NVL', 500000, 'HN0005.NVL']]);
});

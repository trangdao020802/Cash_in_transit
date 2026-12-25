import assert from 'node:assert/strict';
import {test} from 'node:test';
import {rawTable} from '../dist/raw-data.mjs';
import {ctbRow, ctbSheets, day, glRow, glSheets, hdRow, hdSheets, pmlRow, pmlSheets, read, retailRow, retailSheets} from './fixtures.mjs';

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
  assert.deepEqual([cell(shown.ctb, 'VN_DESC2'), cell(shown.ctb, 'T_DATE')], ['NVL0510202600000003', day(5)]);
});

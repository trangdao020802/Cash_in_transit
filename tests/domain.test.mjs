import assert from 'node:assert/strict';
import {test} from 'node:test';
import {regions, centerScope} from '../dist/centers.mjs';
import {
  dateText, dayOf, invoiceBelongs, invoiceNumber, parseAmount, parseDate, periodInfo, sameSeries, serialOf, timeText, voucherOf, words
} from '../dist/domain.mjs';

test('vùng có đúng danh sách center', () => {
  assert.equal(regions.nationwide.centers.length, 101);
  assert.equal(new Set(regions.nationwide.centers).size, 101);
  assert.equal(regions.north.centers.length, 50);
  assert.equal(regions.south.centers.length, 51);
  assert.equal(regions.south.centers.some(code => regions.north.centers.includes(code)), false);
  assert.deepEqual(centerScope('north', ['HN7.VQ', 'HN30.AKH']), ['HN30.AKH', 'HN7.VQ']);
  assert.throws(() => centerScope('north', ['HCM1.DBP']), /North/);
  assert.throws(() => centerScope('north', []), /ít nhất một/);
});

test('đọc ngày theo thứ tự của nguồn', () => {
  assert.equal(parseDate('31/10/2026'), serialOf(2026, 10, 31));
  assert.equal(parseDate('10/31/2026', true), serialOf(2026, 10, 31));
  assert.equal(parseDate('10/31/2026'), null);
  assert.equal(parseDate('31/02/2026'), null);
  assert.equal(parseDate(46326), 46326);
  assert.equal(dateText(serialOf(2026, 10, 5)), '05/10/2026');
  const late = parseDate('31/10/2026 23:54:51');
  assert.equal(dayOf(late), serialOf(2026, 10, 31));
  assert.equal(timeText(late), '23:55');
  assert.equal(timeText(parseDate('10/5/2026 1:05 PM', true)), '13:05');
  assert.equal(periodInfo('2026-02').to, '2026-02-28');
  assert.equal(periodInfo('2026-12').has(parseDate('31/12/2026 23:59')), true);
  assert.equal(periodInfo('2026-12').has(serialOf(2027, 1, 1)), false);
});

test('đọc số tiền', () => {
  for (const [raw, expected] of [['1,234,567', 1234567], ['1.234.567', 1234567], ['(2,000,000)', -2000000], ['-', 0], ['', 0],
    ['147.000', 147000], ['5,760,000.50', 5760000.5], ['1 250 000', 1250000], [-7, -7], ['abc', null], ['12,34,5', null]]) {
    assert.equal(parseAmount(raw), expected, String(raw));
  }
  assert.equal(invoiceNumber('0000511'), 511);
  assert.equal(invoiceNumber(null), 0);
});

test('mã hóa đơn CTB và ký hiệu', () => {
  assert.equal(voucherOf('PCT0610202600000471').number, 471);
  assert.equal(voucherOf('PCT3102202600000471'), null);
  assert.equal(voucherOf('PCT0610202600000000'), null);
  assert.equal(sameSeries('C27TVL', 'C26TVL'), true);
  assert.equal(sameSeries('C26TVQ', 'C26TVL'), false);
  assert.equal(words('  Ngày_hóa-đơn (Đ) '), 'ngay hoa don d');
  const head = 'Tổ Chức Giáo Dục Và Đào Tạo Apollo Việt Nam';
  const branch = 'Chi Nhánh ' + head + ' Tại Tỉnh Thanh Hóa';
  assert.equal(invoiceBelongs('C26TTP', branch, {code: 'TH01.TPU', series: 'C26TTP'}), true);
  assert.equal(invoiceBelongs('C26TTP', branch, {code: 'HN18.VTP', series: 'C26TTP'}), false);
  assert.equal(invoiceBelongs('C26TTP', head, {code: 'HN18.VTP', series: 'C26TTP'}), true);
});

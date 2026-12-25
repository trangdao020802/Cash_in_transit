import assert from 'node:assert/strict';
import test from 'node:test';
import {guideOf, whereText} from '../dist/guide.mjs';
import {emptyDecisions, reconcile} from '../dist/reconcile.mjs';
import {checkSummary} from '../dist/reports.mjs';
import {ctbRow, day, directory, glRow, hdRow, period, pmlRow, retailRow, sources} from './fixtures.mjs';

const solve = (given, decisions = emptyDecisions()) => reconcile({period, directory, sources: sources(given), decisions});
const invoiceOf = (result, number) => result.payments.find(row => row.id && row.invoice === number);
const receiptOf = (result, ref) => result.payments.find(row => !row.id && row.ref === ref);
const has = guide => Object.fromEntries(guide.places.map(place => [place.name, place.has]));
const steps = guide => guide.steps.map(step => step.text).join('\n');
const base = {pml: [pmlRow('HN5.NVL', day(12), 11, 5000000, 'Payoo POS', 'Payoo POS', {'Contract No': 'NVL2610-CT-0000011'})], hd: [hdRow('C26TVL', 11, day(12), 5000000)]};
// Another matched pair keeps the center active on RUN112.
const paired = {gl: glRow('BRV1', day(20), 'Tuition by Card', 700), ctb: ctbRow('BRV1', 'NVL2010202600000099')};
const book = (gl, ctb) => ({...base, gl: [paired.gl, ...gl], ctb: [paired.ctb, ...ctb]});

test('RT01: B và PT đã Paid mà chưa có hóa đơn, AE phải sửa TK thành 632', () => {
  const line = (order, product, extra = {}) => retailRow('HN5.NVL', '10/12/2026', '', 100000, 'Tiền mặt', {'Order code': order, 'Student name': 'A', 'Product code': product, 'Product name': 'Tên ' + product, Price: '100,000', Status: 'Paid', ...extra});
  const result = solve({pml: base.pml, retail: [
    line('IHN0005.NVLEC01', 'B0592'), line('IHN0005.NVLEC01', 'PT01'), line('IHN0005.NVLEC01', 'B0001', {Price: '0', Amount: 0}),
    line('IHN0005.NVLEC02', 'AE10', {'Payment method': 'Chuyển khoản'}), line('IHN0005.NVLEC03', 'AE11', {'E-invoice': '77'}),
    line('IHN0005.NVLEC04', 'B0592', {Status: 'Unpaid'}), line('IHN0005.NVLEC05', 'B0592', {'E-invoice': '78'}), line('IHN0005.NVLEC06', 'UNI01'), line('IHN0005.NVLEC07', 'AE12', {Status: 'Unpaid'})
  ]});
  assert.deepEqual(result.orders.map(({order, sheet, amount, state, tone, items}) => [order, sheet, amount, state, tone, items.map(item => item.code)]), [
    ['IHN0005.NVLEC01', 'Cash', 200000, 'RT01 đã Paid, chưa có hóa đơn', 'orange', ['B0592', 'PT01']],
    ['IHN0005.NVLEC02', 'Trans', 100000, 'Sửa TK thành 632', 'orange', ['AE10']],
    ['IHN0005.NVLEC03', 'Cash', 100000, 'Sửa TK thành 632', 'orange', ['AE11']]
  ]);
  // As before, only lines with an invoice are part of the totals.
  assert.equal(result.reports[0].retailTotal, 200000);
  assert.equal(checkSummary(result)[0].review, 3);
  assert.ok(result.warnings.some(text => /UNI01/.test(text)));
  const guide = guideOf(result.orders[0]);
  assert.equal(guide.steps.length, 3);
  assert.match(guide.steps[0].text, /về bank chưa.*center.*sao kê/);
  assert.match(guide.steps[1].text, /link phiếu.*center nhờ IT fix INV/);
  assert.equal(guide.steps[1].paper, true);
  assert.match(guide.steps[2].text, /center nhờ IT xóa phiếu/);
  assert.match(steps(guideOf(result.orders[1])), /632/);
  assert.equal(guideOf(result.orders[1]).steps.some(step => /xóa phiếu/.test(step.text)), false);
});

test('hóa đơn chưa khớp ghi rõ đang có ở đâu và thiếu ở đâu', () => {
  let row = invoiceOf(solve(book([], [ctbRow('BRV2', 'NVL1210202600000011')])), 11);
  assert.equal(row.state, 'Kiểm tra REFERENCE / số tiền');
  assert.equal(row.contract, 'NVL2610-CT-0000011');
  let guide = guideOf(row);
  assert.deepEqual(has(guide), {PML: true, VNPT: true, CTB: true, GL: false});
  assert.match(guide.summary, /đã có trên PML, VNPT và CTB.*chưa có trên GL/);
  assert.match(steps(guide), /BRV2.*làm doanh thu/s);
  assert.equal(whereText(row), 'Đã có PML, VNPT, CTB · chưa có GL');

  row = invoiceOf(solve({...book([], [ctbRow('BRV2', 'NVL1210202600000011')]), hd: [hdRow('C26TVL', 12, day(12), 1)]}), 11);
  assert.deepEqual(has(guideOf(row)), {PML: true, VNPT: false, CTB: true, GL: false});
  assert.match(steps(guideOf(row)), /VNPT/);

  // The same receipt is on RUN112 under another center, another amount, or a code the web leaves out.
  row = invoiceOf(solve(book([glRow('BRV2', day(13), 'Tuition by Card', 5000000, 'HN0007.VQN')], [ctbRow('BRV2', 'NVL1210202600000011')])), 11);
  assert.match(steps(guideOf(row)), /dòng 9 .*HN0007\.VQN/);
  row = invoiceOf(solve(book([glRow('BRV2', day(13), 'Tuition by Card', 4000000)], [ctbRow('BRV2', 'NVL1210202600000011')])), 11);
  assert.equal(has(guideOf(row)).GL, true);
  assert.match(steps(guideOf(row)), /4\.000\.000 đ.*5\.000\.000 đ/s);
  row = invoiceOf(solve(book([[...glRow('BRV2', day(13), 'Tuition by Card', 5000000).slice(0, 7), 'OTHE01']], [ctbRow('BRV2', 'NVL1210202600000011')])), 11);
  assert.match(steps(guideOf(row)), /dòng 9 .*L08.*OTHE01/);
  assert.equal(has(guideOf(row)).GL, false);
});

test('hóa đơn chưa có BR ở đâu thì hướng dẫn hỏi tiền về bank', () => {
  const row = invoiceOf(solve(book([], [])), 11);
  assert.equal(row.state, 'Tiền đang chuyển tháng này');
  const guide = guideOf(row);
  assert.deepEqual(has(guide), {PML: true, VNPT: true, CTB: false, GL: false});
  assert.match(steps(guide), /về bank chưa/);
});

test('BR chưa ghép nói rõ có trên GL mà thiếu ở đâu', () => {
  let row = receiptOf(solve(book([glRow('BRVM2', day(14), 'Tuition by Card', 9000)], [])), 'BRVM2');
  let guide = guideOf(row);
  assert.deepEqual(has(guide), {GL: true, CTB: false});
  assert.match(guide.summary, /đã có trên GL.*dòng 9.*chưa có trên CTB/);
  assert.match(guide.steps[0].text, /sao kê bank.*nội dung chuyển khoản/);
  assert.match(guide.steps[0].copy, /^BRVM2 · 14\/10\/2026 · 9\.000 đ$/);
  assert.match(guide.steps[1].text, /center.*thông tin.*hóa đơn/);

  row = receiptOf(solve(book([glRow('BRVM2', day(14), 'Tuition by Card', 9000)], [ctbRow('BRVM2', '', 'HN0007.VQN')])), 'BRVM2');
  assert.match(steps(guideOf(row)), /HN0007\.VQN/);
  row = receiptOf(solve(book([glRow('BRVM2', day(14), 'Tuition by Card', 9000)], [ctbRow('BRVM2', '')])), 'BRVM2');
  assert.deepEqual(has(guideOf(row)), {GL: true, CTB: true, 'Số hóa đơn': false});
  assert.match(guideOf(row).summary, /VN_DESC2/);

  // The invoice named on CTB is on VNPT but Payment List holds it with another status.
  const only = {...book([glRow('BRVM2', day(14), 'Tuition by Card', 9000)], [ctbRow('BRVM2', 'NVL1310202600000015')]), hd: [hdRow('C26TVL', 15, day(13), 9000)]};
  guide = guideOf(receiptOf(solve(only), 'BRVM2'));
  assert.deepEqual(has(guide), {GL: true, CTB: true, PML: false, VNPT: true});
  assert.match(guide.summary, /00000015.*VNPT.*chưa có trên PML/);
  only.pml = [...base.pml, pmlRow('HN5.NVL', day(13), 15, 9000, 'Payoo POS', 'Payoo POS', {'Status E-invoice': 'Adjusted'})];
  assert.match(steps(guideOf(receiptOf(solve(only), 'BRVM2'))), /Adjusted/);
});

test('khoản đã khớp thì không cần hướng dẫn, hóa đơn RT01 giữ mã phiếu', () => {
  const result = solve({pml: base.pml, retail: [retailRow('HN5.NVL', '10/12/2026', 21, 7000, 'Tiền mặt', {'Order code': 'IHN0005.NVLEC09'})],
    gl: [glRow('BRV2', day(13), 'Tuition by Card', 5000000)], ctb: [ctbRow('BRV2', 'NVL1210202600000011')]});
  assert.equal(guideOf(invoiceOf(result, 11)), null);
  assert.deepEqual(invoiceOf(result, 21).orders, ['IHN0005.NVLEC09']);
});

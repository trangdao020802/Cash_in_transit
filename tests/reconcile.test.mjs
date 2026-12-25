import assert from 'node:assert/strict';
import {test} from 'node:test';
import {emptyDecisions, pendingSheet, receiptChoices, reconcile, states} from '../dist/reconcile.mjs';
import {carryList, centerTotals, checkLines, checkSummary, journal, settleCarried, totalPub} from '../dist/reports.mjs';
import {centerBundle, periodWorkbook} from '../dist/export-files.mjs';
import {readSheets} from '../dist/workbook.mjs';
import {ctbRow, day, directory, glRow, hdRow, period, pmlRow, retailRow, sources} from './fixtures.mjs';

const run = (input, decisions = {}, centers = directory) =>
  reconcile({period, directory: centers, sources: sources(input), decisions: {...emptyDecisions(), ...decisions}});
const card = (invoice, date, amount, center = 'HN5.NVL') => pmlRow(center, date, invoice, amount, 'Payoo POS', 'Payoo POS');
const token = (invoice, d, month = '10') => 'NVL' + String(d).padStart(2, '0') + month + '2026' + String(invoice).padStart(8, '0');
const states_ = result => result.payments.map(row => [row.invoice ?? row.ref, row.state, row.tone]);

test('ghép theo VN_DESC2 và phân loại phần còn lại', () => {
  const result = run({
    pml: [card(10, day(10), 1000), card(11, day(11), 2000), card(12, day(1), 3000), card(13, day(30), 4000), card(14, day(12), 5000), card(15, day(13), 6000)],
    gl: [glRow('BRV10', day(11), 'Tuition by Card NVL', 1000), glRow('BRV13', day(2, 11), 'Tuition by Card NVL', 4000),
      glRow('BRV14', day(12), 'Tuition by Card NVL', 6100), glRow('BRV99', day(12), 'Tuition by Card NVL', 700), glRow('BRV98', day(3), 'Tuition by Card NVL', 9000),
      glRow('BRV97', day(3), 'Tuition NVL', 1)],
    ctb: [ctbRow('BRV10', token(10, 10)), ctbRow('BRV13', token(13, 30)), ctbRow('BRV14', token(14, 12)), ctbRow('BRV98', token(500, 28, '09'))]
  });
  assert.deepEqual(states_(result), [
    [10, states.matched, 'green'], [11, states.now, 'yellow'], [12, 'Nghi xuất bù đầu tháng', 'orange'], [13, 'BR về 02/11/2026 BRV13', 'yellow'],
    [14, 'Kiểm tra REFERENCE / số tiền', 'orange'], [15, states.now, 'yellow'],
    ['BRV14', 'BRV14 của GL = ' + token(14, 12) + ' của CTB, PML có hóa đơn này nhưng chưa khớp.', 'orange'],
    ['BRV99', 'BRV99 của GL · RUN112 dòng 11 · Không thấy cặp BR + L07 HN0005.NVL trên CTB.', 'orange'],
    ['BRV97', 'RUN112 dòng 13 · Chưa xác định Card/Cash/Trans từ diễn giải.', 'orange']]);
  assert.deepEqual(result.prior.map(row => row.ref), ['BRV98']);
  const [summary] = checkSummary(result);
  assert.deepEqual([summary.received, summary.now, summary.prior], [1000 + 6100 + 700 + 1 + 9000, 12000, 9000]);
  assert.equal(summary.ledgerGap, 21000 - 16801 + 9000 - 12000);
  assert.equal(checkLines(result).filter(line => line.status === states.alone).length, 3);
});

test('tự chọn BR chỉ khi có đúng một cặp cùng tiền', () => {
  const input = {
    pml: [card(10, day(10), 1000), card(11, day(11), 2000), card(12, day(12), 2000), card(20, day(9), 50)],
    gl: [glRow('BRV1', day(12), 'Tuition by Card NVL', 1000), glRow('BRV2', day(12), 'Tuition by Card NVL', 2000), glRow('BRV3', day(13), 'Tuition by Card NVL', 2000),
      glRow('BRV4', day(9), 'Tuition by Card NVL', 50)],
    ctb: [ctbRow('BRV4', token(20, 9))]
  };
  let result = run(input);
  const find = invoice => result.payments.find(row => row.invoice === invoice);
  assert.deepEqual([find(10).state, find(10).ref, find(10).auto], [states.manual, 'BRV1', true]);
  assert.deepEqual([find(11).ref, find(11).choices, find(12).choices], [undefined, 2, 2]);
  const {choices, others} = receiptChoices(result, find(11).id);
  assert.deepEqual([choices.map(choice => choice.ref), others], [['BRV2', 'BRV3'], 1]);

  result = run(input, {pairs: {[find(11).id]: choices[1].br}});
  assert.deepEqual([find(11).ref, find(11).auto, find(12).ref, find(12).auto], ['BRV3', false, 'BRV2', true]);
  const again = run(input, {pairs: {[find(10).id]: ''}});
  assert.equal(again.payments.find(row => row.invoice === 10).ref, undefined);
  assert.equal(again.payments.find(row => row.invoice === 10).choices, 1);
});

test('cùng hóa đơn nhưng khác phương thức thì ghép tay được giữa hai tab', () => {
  const input = {
    pml: [card(717, day(14), 120), card(718, day(15), 120), card(719, day(16), 500), card(720, day(17), 9000)],
    gl: [glRow('BRV245', day(14), 'Tuition Trans NVL', 120), glRow('BRV300', day(15), 'Tuition Trans NVL', 120), glRow('BRV301', day(16), 'Tuition NVL', 500),
      glRow('BRV302', day(17), 'Tuition Trans NVL', 10001)],
    ctb: [ctbRow('BRV245', token(717, 14)), ctbRow('BRV300', token(999, 14)), ctbRow('BRV301', token(719, 16)), ctbRow('BRV302', token(720, 17))]
  };
  const invoice = (result, number) => result.payments.find(row => row.id && row.invoice === number);
  const lone = (result, ref) => result.payments.filter(row => !row.id && row.ref === ref);
  const first = run(input), before = checkSummary(first)[0];
  assert.deepEqual([717, 718, 719, 720].map(number => (invoice(first, number).across ?? []).map(item => [item.sheet, item.ref])),
    [[['Trans', 'BRV245']], [], [[pendingSheet, 'BRV301']], []]);
  assert.deepEqual([invoice(first, 717).ref, invoice(first, 717).state], [undefined, 'Cùng hóa đơn với BRV245 ở sheet Trans']);
  assert.deepEqual(lone(first, 'BRV245')[0].across.map(item => [item.sheet, item.invoice, item.id]), [['Card', 717, invoice(first, 717).id]]);
  assert.match(lone(first, 'BRV245')[0].state, /của CTB, cùng hóa đơn với 00000717 ở sheet Card/);

  const pairs = Object.fromEntries([717, 719].map(number => [invoice(first, number).id, invoice(first, number).across[0].br]));
  const done = run(input, {pairs}), after = checkSummary(done)[0], row = invoice(done, 717);
  assert.deepEqual([row.sheet, row.ref, row.base, row.state, row.tone, row.receiptSheet, row.now], ['Card', 'BRV245', 120, states.manual, 'green', 'Trans', 0]);
  assert.deepEqual([invoice(done, 719).ref, lone(done, 'BRV245').length, lone(done, 'BRV301').length], ['BRV301', 0, 0]);
  assert.deepEqual([after.paid, after.received, after.ledgerGap, after.review], [before.paid, before.received, before.ledgerGap, before.review - 4]);
  assert.deepEqual([centerTotals(done.reports[0]).card, centerTotals(done.reports[0]).trans], [9740, 0]);

  const away = run(input, {moved: [lone(first, 'BRV245')[0].br]});
  assert.deepEqual(invoice(away, 717).across.map(item => [item.sheet, item.ref]), [[pendingSheet, 'BRV245']]);
  assert.equal(invoice(run(input, {pairs: {[row.id]: ''}}), 717).across.length, 1);
});

test('cùng hóa đơn lệch tối đa 1.000 đ thì ghép tay được và vẫn giữ số lệch', async () => {
  const input = {
    pml: [card(576, day(12), 23712000), card(577, day(13), 50000), card(578, day(14), 70000), card(579, day(15), 90000), card(580, day(16), 500)],
    gl: [glRow('BRV258', day(12), 'Tuition by Card NVL', 23713000), glRow('BRV259', day(13), 'Tuition Trans NVL', 49500),
      glRow('BRV260', day(14), 'Tuition by Card NVL', 71001), glRow('BRV261', day(15), 'Tuition by Card NVL', 91000), glRow('BRV262', day(16), 'Tuition by Card NVL', -400)],
    ctb: [ctbRow('BRV258', token(576, 12)), ctbRow('BRV259', token(577, 13)), ctbRow('BRV260', token(578, 14)), ctbRow('BRV261', token(888, 15)), ctbRow('BRV262', token(580, 16))]
  };
  const invoice = (result, number) => result.payments.find(row => row.id && row.invoice === number);
  const lone = (result, ref) => result.payments.find(row => !row.id && row.ref === ref);
  const first = run(input), before = checkSummary(first)[0];
  // Only the same invoice counts: 578 is 1.001 đ apart, 579 belongs to another invoice, 580 has the opposite sign.
  assert.deepEqual([576, 577, 578, 579, 580].map(number => (invoice(first, number).across ?? []).map(item => [item.sheet, item.ref, item.gap])),
    [[['Card', 'BRV258', 1000]], [['Trans', 'BRV259', -500]], [], [], []]);
  assert.deepEqual([invoice(first, 576).ref, invoice(first, 576).tone], [undefined, 'orange']);
  assert.equal(invoice(first, 576).state, 'Cùng hóa đơn với BRV258, GL lớn hơn Hub 1.000 đ');
  assert.equal(invoice(first, 577).state, 'Cùng hóa đơn với BRV259 ở sheet Trans, GL nhỏ hơn Hub 500 đ');
  assert.match(lone(first, 'BRV258').state, /của CTB, cùng hóa đơn với 00000576, GL lớn hơn Hub 1\.000 đ\.$/);
  assert.equal(lone(first, 'BRV258').across[0].id, invoice(first, 576).id);

  const pairs = {[invoice(first, 576).id]: lone(first, 'BRV258').br};
  const done = run(input, {pairs}), after = checkSummary(done)[0], row = invoice(done, 576);
  assert.deepEqual([row.ref, row.amount, row.base, row.gap, row.state, row.tone, row.now], ['BRV258', 23712000, 23713000, 1000, states.manual, 'green', 0]);
  assert.equal(lone(done, 'BRV258'), undefined);
  assert.deepEqual([after.paid, after.received, after.ledgerGap, after.review], [before.paid, before.received, before.ledgerGap, before.review - 2]);
  const line = checkLines(done).find(item => item.invoice === 576);
  assert.deepEqual([line.status, line.difference, line.note], [states.offset, -1000, 'Khớp thủ công · GL lớn hơn Hub 1.000 đ']);
  const sheets = await readSheets(new File([await periodWorkbook(done, {})], 'a.xlsx'));
  const printed = sheets.find(sheet => sheet.name === 'Card').rows.find(item => item.cells[9] === 'BRV258').cells;
  assert.equal(printed[17], 'Khớp thủ công · GL lớn hơn Hub 1.000 đ');
  assert.equal(invoice(run(input, {pairs: {[row.id]: ''}}), 576).across.length, 1);
});

test('chuyển BR sang chờ phân loại và đánh dấu 113 bằng tay', () => {
  const input = {pml: [card(10, day(10), 1000), card(11, day(20), 3000)], gl: [glRow('BRV1', day(12), 'Tuition by Card NVL', 700), glRow('BRV2', day(12), 'Tuition by Card NVL', 1000)],
    ctb: [ctbRow('BRV2', token(10, 10))]};
  const first = run(input);
  const lone = first.payments.find(row => row.ref === 'BRV1');
  const id = first.payments.find(row => row.invoice === 11).id;
  const result = run(input, {moved: [lone.br], marks: {[id]: false}});
  assert.equal(result.payments.find(row => row.ref === 'BRV1').sheet, pendingSheet);
  assert.deepEqual([first, result].map(item => item.payments.find(row => row.invoice === 11).now), [3000, 0]);
});

test('RETAIL, hoàn tiền, Payoo QR và hóa đơn điều chỉnh vào đúng cột', () => {
  const result = run({
    pml: [pmlRow('HN7.VQN', day(5), 7, 500, 'Payoo QR'), pmlRow('HN7.VQ', day(5), 8, 300, 'Cash', '', {'Payment type': 'Refund'}), pmlRow('HN7.VQ', day(5), 9, 5, 'Ví lạ')],
    retail: [retailRow('HN7.VQ', day(6), 30, 150000, 'Tiền mặt'), retailRow('HN7.VQ', day(6), 30, 50000, 'Tiền mặt'), retailRow('HN7.VQ', day(6), 31, 70, 'Chuyển khoản'),
      retailRow('BN9.LA', day(6), 1, 1, 'Tiền mặt')],
    hd: [hdRow('C26TVQ', 7, day(5), 500), hdRow('C26TVQ', 30, day(7), 200000), hdRow('C26TVQ', 40, day(7), -300, 'Hóa đơn điều chỉnh')]
  });
  assert.deepEqual(result.centers.map(center => center.code), ['HN7.VQ']);
  const [report] = result.reports;
  assert.deepEqual(report.rows.map(row => [row.invoice ?? null, row.kind ?? null, row.amount ?? null, row.koc ?? null, row.bill?.invoice ?? null]),
    [[7, 'Trans', 500, 'Primary', 7], [8, 'Cash', -300, 'Primary', null], [9, '', 5, 'Primary', null], [30, 'Cash', 200000, 'PT', 30], [31, 'Trans', 70, 'Material', null], [null, null, null, null, 40]]);
  assert.equal(report.rows[3].date, day(7));
  assert.deepEqual([report.pmlTotal, report.retailTotal, report.invoiceTotal], [805, 200070, 200200]);
  assert.equal(centerTotals(report).status, 'LỆCH');
  const {totals, adjustments} = totalPub(report);
  assert.deepEqual(totals.map(row => row.total), [200270, 200070, 200]);
  assert.equal(adjustments.length, 1);
  assert.match(result.warnings.join('\n'), /Ví lạ · None \(1 dòng\)/);
  assert.match(result.warnings.join('\n'), /BN9\.LA/);
  assert.equal(result.payments[0].state, 'Chưa nạp RUN112');
});

test('bút toán 113 đủ hai vế, center thiếu tài khoản thì báo', () => {
  const input = {pml: [card(10, day(10), 1000), card(11, day(20), 3000), pmlRow('HN99.MOI', day(20), 5, 70, 'Cash')],
    gl: [glRow('BRV2', day(12), 'Tuition by Card NVL', 1000)], ctb: [ctbRow('BRV2', token(10, 10))]};
  let result = run(input);
  const id = result.payments.find(row => row.center === 'HN99.MOI').id;
  result = run(input, {marks: {[id]: true}});
  const {lines, skipped} = journal(result, {AHN: 'JV26100000009'});
  assert.deepEqual(lines.map(line => [line.voucher, line.period, line.date, line.account, line.description, line.amount]), [
    ['JV26100000009', '2026/010', '31102026', '113101', 'Tuition by Card HN5.NVL', 3000], ['JV26100000009', '2026/010', '31102026', '131NVL01', 'Tuition by Card HN5.NVL', -3000]]);
  assert.deepEqual(skipped, [{code: 'HN99.MOI', count: 1, amount: 70}]);
  assert.match(result.warnings.join('\n'), /HN99\.MOI thiếu L07, TK 131, Business/);
  const later = settleCarried(carryList(result), [{side: 'C', l07: 'HN0005.NVL', token: token(11, 20), ref: 'BRV0111', date: day(3, 11)}]);
  assert.deepEqual(later.map(row => row.ref), ['BRV0111', '']);
});

test('center mới lấy L07, ký hiệu và tài khoản từ nguồn khi chỉ có một đáp án', () => {
  const people = invoice => ({'Tên người mua hàng': 'Học viên ' + invoice});
  const input = {
    pml: [pmlRow('HCM1.DBP', day(5), 1, 100, 'Cash'), pmlRow('HCM1.DBP', day(6), 2, 200, 'Cash')],
    retail: [retailRow('HCM1.DBP', day(6), 30, 10, 'Tiền mặt', {'Order code': 'IHCM0001.DBPEC123'})],
    hd: [hdRow('C26TDB', 1, day(5), 100, 'Hóa đơn gốc', people(1)), hdRow('C26TDB', 2, day(6), 200, 'Hóa đơn gốc', people(2))],
    gl: [glRow('BRV1', day(6), 'Tuition Cash DBP', 100, 'HCM0001.DBP')], ctb: [ctbRow('BRV1', 'DBP0510202600000001', 'HCM0001.DBP')]
  };
  const read = sources(input);
  read.ctb.rows[0].account = '131DBP01';
  read.ctb.rows[0].business = 'ATH';
  const result = reconcile({period, directory, sources: read});
  assert.deepEqual(result.centers[0], {code: 'HCM1.DBP', series: 'C26TDB', account: '131DBP01', l07: 'HCM0001.DBP', prefix: 'DBP', alias: '', business: 'ATH'});
  assert.equal(result.payments[0].state, states.matched);
});

test('ZIP từng center và file cả kỳ đọc lại được', async () => {
  const input = sources({pml: [card(10, day(10), 1000), card(4, day(10), 60, 'HN7.VQ')], retail: [retailRow('HN5.NVL', day(6), 30, 150000, 'Tiền mặt')],
    hd: [hdRow('C26TVL', 10, day(10), 1000)], gl: [glRow('BRV2', day(12), 'Tuition by Card NVL', 1000)], ctb: [ctbRow('BRV2', token(10, 10))]});
  const result = reconcile({period, directory, sources: input});
  const {default: JSZip} = await import('../dist/vendor/jszip.min.js').then(module => ({default: module.default ?? globalThis.JSZip}));
  const zip = await JSZip.loadAsync(await centerBundle(result, input, ['HN5.NVL'], () => 'North'));
  const names = Object.values(zip.files).filter(file => !file.dir).map(file => file.name);
  assert.deepEqual(names, ['HN5.NVL/10.26/PML HN5.NVL 10.26.xlsx', 'HN5.NVL/10.26/TOTAL_PUB_HN5.NVL_T10.2026.xlsx']);
  const sheets = await readSheets(new File([await zip.file(names[0]).async('uint8array')], 'a.xlsx'));
  assert.deepEqual(sheets.map(sheet => sheet.name), ['PML', 'PML_Report', 'TOTAL_PUB', 'Card', 'Trans', 'Cash', 'RETAIL', 'HD']);
  const check = await readSheets(new File([await periodWorkbook(result, {})], 'b.xlsx'));
  assert.equal(check[0].name, 'CHECK');
});

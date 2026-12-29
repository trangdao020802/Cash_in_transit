import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assignCashDays, daysText, lastCashDay, parseDays, readCashDays} from '../dist/cash-days.mjs';
import {dateText} from '../dist/domain.mjs';
import {guideOf} from '../dist/guide.mjs';
import {emptyDecisions, reconcile, states} from '../dist/reconcile.mjs';
import {carryList, checkLines, checkSummary, journal, lateCenters, lateMessage} from '../dist/reports.mjs';
import {ctbRow, day, glRow, hdRow, pmlRow, sources} from './fixtures.mjs';

// The centers and their days are made up: the real weekly schedule is never written in this repository.
const period = '2026-12';
const center = (code, l07, prefix, cashDays) => ({code, series: 'C26T' + prefix.slice(1), account: '131' + prefix + '01', l07, prefix, alias: '', business: 'AHN', cashDays});
const directory = [center('HN91.MOT', 'HN0091.MOT', 'MOT', '6'), center('HN92.HAI', 'HN0092.HAI', 'HAI', '3, 6'), center('HN93.BAA', 'HN0093.BAA', 'BAA', ''), {...center('HN95.NAM', '', 'NAM', '6'), prefix: ''}];
const cash = (code, date, invoice, amount, extra) => pmlRow(code, day(date, 12), invoice, amount, 'Cash', '', extra);
// A matched pair in the first center: CTB and RUN112 are both loaded and linked.
const pair = {pml: pmlRow('HN91.MOT', day(5, 12), 1, 700, 'Payoo POS', 'Payoo POS'), gl: glRow('BRV1', day(6, 12), 'Tuition by Card', 700, 'HN0091.MOT'), ctb: ctbRow('BRV1', 'MOT0512202600000001', 'HN0091.MOT')};
const solve = ({pml = [], gl = [], ctb = [], ...rest}, {today = day(29, 12), ...decisions} = {}) => reconcile({period, directory, today,
  sources: sources({pml: [pair.pml, ...pml], gl: [pair.gl, ...gl], ctb: [pair.ctb, ...ctb], ...rest}, period), decisions: {...emptyDecisions(), ...decisions}});
const find = (result, invoice) => result.payments.find(row => row.id && row.invoice === invoice);
const steps = guide => guide.steps.map(step => step.text).join('\n');

test('đọc thứ nộp trong tuần và bỏ thứ không có', () => {
  assert.deepEqual(['Thứ 3, weekly', 'Thứ 6 và thứ 3, Weekly', '3, 6', '6', '', null, 'hằng tuần', 'Thứ 8', '3, 9'].map(parseDays), [[3], [3, 6], [3, 6], [6], [], [], [], [], []]);
  assert.deepEqual([[3], [3, 6]].map(daysText), ['thứ 3', 'thứ 3 và thứ 6']);
});

test('ngày nộp gần nhất như TODAY() - MOD(WEEKDAY(TODAY()) - thứ; 7)', () => {
  const at = (days, today) => dateText(lastCashDay(days, today));
  // 29/12/2026 is a Tuesday.
  assert.deepEqual([2, 3, 4, 5, 6, 7].map(weekday => at([weekday], day(29, 12))), ['28/12/2026', '29/12/2026', '23/12/2026', '24/12/2026', '25/12/2026', '26/12/2026']);
  assert.deepEqual([28, 29, 31].map(date => at([3, 6], day(date, 12))), ['25/12/2026', '29/12/2026', '29/12/2026']);
  assert.equal(at([6], day(29, 12) + 0.9), '25/12/2026');
});

test('hóa đơn Cash chưa có BR trước ngày nộp gần nhất vào Cần xử lý', () => {
  const result = solve({pml: [cash('HN91.MOT', 11, 828, 368000), cash('HN91.MOT', 25, 829, 5000), cash('HN91.MOT', 24, 830, 6000)]});
  const row = find(result, 828);
  assert.deepEqual([row.tone, row.state, row.now, dateText(row.late.due), row.late.days], ['orange', 'Nộp tiền mặt trễ 4 ngày', 0, '25/12/2026', 4]);
  // The deposit day itself is not before the deposit day.
  assert.deepEqual([find(result, 829).late, find(result, 829).state, find(result, 829).now], [undefined, states.now, 5000]);
  assert.equal(find(result, 830).late.days, 4);
  assert.deepEqual(journal(result).lines.filter(line => line.amount > 0).map(line => line.amount), [5000]);
  assert.deepEqual(carryList(result).map(item => item.invoice), [829]);
  assert.equal(checkLines(result).find(line => line.invoice === 828).status, states.check);
  assert.equal(checkSummary(result)[0].review, 2);
});

test('Cách xử lý ghi ngày nộp gần nhất, số ngày trễ và việc cần làm', () => {
  const result = solve({pml: [cash('HN91.MOT', 11, 828, 368000)], hd: [hdRow('C26TOT', 828, day(11, 12), 368000)]});
  let guide = guideOf(find(result, 828));
  assert.match(guide.summary, /đã có trên PML và VNPT, nhưng chưa có trên CTB và GL\. Center nộp tiền mặt thứ 6 hằng tuần, ngày nộp gần nhất là 25\/12\/2026, đã trễ 4 ngày\./);
  assert.match(guide.steps[0].text, /Hỏi center đã nộp khoản tiền mặt này chưa/);
  assert.equal(guide.steps[0].copy, 'HN91.MOT · 00000828 · 11/12/2026 · 368.000 đ · hạn nộp 25/12/2026 · trễ 4 ngày');
  assert.match(steps(guide), /Đã nộp: .*BR lên GL và CTB.*\nChưa nộp: nhắc center nộp.*Đưa vào 113 tháng này/);
  assert.doesNotMatch(steps(guide), /về bank/);

  // On the deposit day the count is still zero.
  const due = find(solve({pml: [cash('HN92.HAI', 24, 9, 1000)]}), 9);
  assert.match(due.state, /^Đến ngày nộp tiền mặt · Chưa thấy BR/);
  assert.equal(due.late.days, 0);
  guide = guideOf(due);
  assert.match(guide.summary, /thứ 3 và thứ 6 hằng tuần, ngày nộp gần nhất là hôm nay, 29\/12\/2026\./);
  assert.match(guide.steps.find(step => step.copy).copy, /hạn nộp 29\/12\/2026$/);
});

test('đánh dấu bằng tay vẫn thắng, khung hướng dẫn vẫn nhắc trễ', () => {
  const input = {pml: [cash('HN91.MOT', 11, 828, 368000)]}, id = find(solve(input), 828).id;
  let row = find(solve(input, {marks: {[id]: true}}), 828);
  assert.deepEqual([row.tone, row.state, row.now, row.late.days], ['yellow', states.now, 368000, 4]);
  assert.match(steps(guideOf(row)), /Chưa nộp: nhắc center nộp.*đang ở 113/);
  row = find(solve(input, {marks: {[id]: false}}), 828);
  assert.deepEqual([row.tone, row.state, row.now, row.marked], ['orange', 'Nộp tiền mặt trễ 4 ngày', 0, true]);
});

test('chỉ nhắc khoản Cash thật sự chưa thấy BR', () => {
  const result = solve({
    pml: [pmlRow('HN91.MOT', day(11, 12), 20, 100, 'Payoo POS', 'Payoo POS'), cash('HN91.MOT', 11, 21, 200), cash('HN91.MOT', 11, 22, 300), cash('HN91.MOT', 11, 23, 400, {'Payment type': 'Refund'}),
      cash('HN91.MOT', 11, 24, 500), cash('HN93.BAA', 11, 25, 600), cash('HN91.MOT', 2, 26, 800), cash('HN92.HAI', 11, 27, 900), cash('HN95.NAM', 11, 28, 950)],
    gl: [glRow('BRV21', day(12, 12), 'Tuition Cash', 200, 'HN0091.MOT'), glRow('BRV24', day(2, 1) + 365, 'Tuition Cash', 500, 'HN0091.MOT')],
    ctb: [ctbRow('BRV21', 'MOT1112202600000021', 'HN0091.MOT'), ctbRow('BRV22', 'MOT1112202600000022', 'HN0091.MOT'), ctbRow('BRV24', 'MOT1112202600000024', 'HN0091.MOT')]
  });
  // Card, matched, on CTB but not on GL, refund, received after the period, no schedule, no L07 to look up.
  assert.deepEqual([20, 21, 22, 23, 24, 25, 28].map(number => find(result, number).late), Array(7).fill(undefined));
  // An early invoice keeps its other hint, and so does a center without any receipt.
  assert.equal(find(result, 26).state, 'Nộp tiền mặt trễ 4 ngày · Nghi xuất bù đầu tháng');
  assert.match(steps(guideOf(find(result, 26))), /xuất bù/);
  assert.match(find(result, 27).state, /^Đến ngày nộp tiền mặt · Chưa thấy BR/);
  assert.ok(result.warnings.includes('Chưa có lịch nộp tiền mặt của HN93.BAA nên web không nhắc nộp trễ. Bổ sung ở trang Center hoặc bằng Cập nhật từ file.'));
});

test('thiếu RUN112, CTB hoặc ngày hôm nay thì không kết luận nộp trễ', () => {
  const given = {pml: [pair.pml, cash('HN91.MOT', 11, 828, 368000)]}, run = (input, today) => reconcile({period, directory, today, sources: sources(input, period)});
  assert.equal(find(run(given, day(29, 12)), 828).late, undefined);
  assert.equal(find(run({...given, gl: [pair.gl]}, day(29, 12)), 828).late, undefined);
  assert.equal(find(run({...given, gl: [pair.gl], ctb: [pair.ctb]}), 828).late, undefined);
  assert.equal(find(run({...given, gl: [pair.gl], ctb: [pair.ctb]}, day(29, 12)), 828).late.days, 4);
});

test('mở lại kỳ đã qua thì mốc nộp dừng ở cuối kỳ, 113 không đổi theo ngày mở', () => {
  const pml = [cash('HN91.MOT', 11, 828, 368000), cash('HN91.MOT', 28, 831, 7000)];
  const [end, later] = [day(31, 12), day(31, 12) + 20].map(today => solve({pml}, {today}));
  assert.deepEqual([end, later].map(result => [dateText(find(result, 828).late.due), find(result, 828).late.days]), [['25/12/2026', 6], ['25/12/2026', 26]]);
  assert.deepEqual([end, later].map(result => carryList(result).map(item => item.invoice)), [[831], [831]]);
});

test('gom khoản quá hạn theo center, center trễ lâu nhất đứng đầu', () => {
  const input = {pml: [cash('HN92.HAI', 24, 9, 1000), cash('HN91.MOT', 20, 829, 5000), cash('HN91.MOT', 11, 828, 368000), cash('HN91.MOT', 26, 830, 6000), cash('HN93.BAA', 11, 25, 600)]};
  const result = solve(input), list = lateCenters(result);
  assert.deepEqual(list.map(({code, days, count, amount, oldest, on}) => [code, days, count, amount, dateText(oldest), on]),
    [['HN91.MOT', 4, 2, 373000, '11/12/2026', [6]], ['HN92.HAI', 0, 1, 1000, '24/12/2026', [3, 6]]]);
  assert.deepEqual(list[0].rows.map(row => row.invoice), [828, 829]);
  assert.deepEqual(result.unscheduled, ['HN93.BAA']);
  assert.equal(lateMessage(list[0]), 'HN91.MOT còn 2 hóa đơn tiền mặt chưa thấy BR, tổng 373.000 đ. Ngày nộp gần nhất là 25/12/2026, đã trễ 4 ngày.\n' +
    '00000828 · 11/12/2026 · 368.000 đ\n00000829 · 20/12/2026 · 5.000 đ\nNhờ center kiểm tra đã nộp chưa và báo lại ngày nộp.');
  assert.match(lateMessage(list[1]), /Ngày nộp gần nhất là hôm nay, 29\/12\/2026\./);
  // Putting an invoice into 113 by hand does not mean that the center has handed in the cash.
  assert.equal(lateCenters(solve(input, {marks: {[find(result, 828).id]: true}}))[0].count, 2);
  assert.deepEqual(lateCenters(solve({pml: []})), []);
});

test('đọc bảng lịch nộp và gắn vào đúng center dù mã ghi khác', () => {
  const heads = ['Centre code', 'Centre code (GCM)', 'Center Name', 'Ngày kiểm tiền/Cash count Date', 'NGÀY NỘP GẦN NHẤT'];
  const file = (...rows) => [{name: 'Sheet1', rows: [[], heads, ...rows].map((cells, index) => ({no: index + 1, cells}))}];
  const rows = readCashDays(file(['HN0091.MOT', 'HN91.MOTT', 'Một', 'Thứ 6, weekly', 46381], ['', 'HN092.HAI', 'Hai', 'Thứ 3 và thứ 6, Weekly'], ['HN0094.BON', 'HN94.BON', 'Mới', 'Thứ 2, weekly'], ['XX0001.LAA', 'XX1.LAA', 'Lạ', 'Thứ 2'], [null, null, null, null]));
  assert.deepEqual(rows.map(row => row.cashDays), ['6', '3, 6', '2', '2']);
  const {found, unknown} = assignCashDays(rows, directory, ['HN94.BON']);
  assert.deepEqual([...found], [['HN91.MOT', '6'], ['HN92.HAI', '3, 6'], ['HN94.BON', '2']]);
  assert.deepEqual(unknown, ['XX1.LAA']);
  assert.deepEqual(readCashDays([{name: 'Sheet1', rows: [{no: 1, cells: ['center', 'l07']}]}]), []);
  assert.throws(() => readCashDays(file(['HN0091.MOT', 'HN91.MOT', 'Một', 'Hằng ngày'])), /HN91\.MOT.*Thứ 2 đến Thứ 7/);
});

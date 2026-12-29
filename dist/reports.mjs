import {dueText} from './cash-days.mjs';
import {clean, dateDigits, dateText, dayOf, invoiceText, periodInfo, push, sameAmount, upper, voucherOf} from './domain.mjs';
import {pendingSheet, rowNote, sheets, states} from './reconcile.mjs';

const sum = (rows, value) => rows.reduce((total, row) => total + (value(row) || 0), 0);
export const paymentSheets = Object.freeze([...sheets, pendingSheet]);

export function centerTotals(report) {
  const by = kind => sum(report.rows, row => row.kind === kind ? row.amount : 0);
  const [card, trans, cash] = sheets.map(by);
  const paid = card + trans + cash;
  const source = report.pmlTotal + report.retailTotal;
  const issued = report.invoiceCount ? report.invoiceTotal : null;
  return {card, trans, cash, paid, source, issued, paidLessSource: paid - source,
    paidLessIssued: issued === null ? null : paid - issued, issuedLessSource: issued === null ? null : issued - source,
    status: issued === null ? 'THIẾU HD' : sameAmount(paid, issued) && sameAmount(paid, source) ? 'KHỚP' : 'LỆCH'};
}

export function totalPub(report) {
  const groups = new Map();
  for (const row of report.rows) {
    if (!row.koc) continue;
    if (!groups.has(row.koc)) groups.set(row.koc, {koc: row.koc, card: 0, trans: 0, cash: 0});
    if (row.kind) groups.get(row.koc)[row.kind.toLowerCase()] += row.amount;
  }
  const rows = [...groups.values()];
  const add = (label, items) => ({koc: label, card: sum(items, row => row.card), trans: sum(items, row => row.trans), cash: sum(items, row => row.cash)});
  const retail = rows.filter(row => ['MATERIAL', 'PT'].includes(upper(row.koc)));
  const totals = [add('Grand Total', rows), add('Total Retail', retail), add('Total CRM', rows.filter(row => !retail.includes(row)))];
  for (const row of [...rows, ...totals]) row.total = row.card + row.trans + row.cash;
  return {rows, totals, adjustments: report.adjustments};
}

export function checkLines(result) {
  const lines = result.payments.map(row => {
    const receiptOnly = !row.id && !row.amount && Boolean(row.ref);
    const difference = (row.amount ?? 0) - (row.base ?? 0) - row.now;
    const status = !result.ready ? 'Chưa đối soát GL' : row.now ? states.now : receiptOnly ? states.alone
      : row.gap ? states.offset : row.tone === 'green' && Math.abs(difference) < 0.005 ? states.matched : states.check;
    return {l07: row.l07, center: row.center, status, invoice: row.invoice, date: row.date, buyer: row.student, sheet: row.sheet,
      amount: row.amount ?? null, ref: row.ref, refDate: row.refDate, account: row.account, base: row.base ?? null, now: row.now || null,
      difference, note: rowNote(row), id: row.id, br: row.br};
  });
  for (const row of result.prior) {
    const voucher = voucherOf(row.token);
    lines.push({l07: row.l07, center: row.center, status: states.prior, invoice: voucher?.number, date: voucher?.date, buyer: '', sheet: row.method,
      amount: null, ref: row.ref, refDate: row.date, account: row.account, base: row.amount, now: null, difference: null,
      note: states.prior + (row.token ? ' · ' + row.token : '')});
  }
  return lines;
}

export function checkSummary(result, lines = checkLines(result)) {
  const byCenter = new Map();
  for (const line of lines) push(byCenter, line.center, line);
  return result.reports.map((report, index) => {
    const own = byCenter.get(report.code) ?? [];
    const {paid, issued} = centerTotals(report);
    const received = sum(own, line => line.base);
    const now = sum(own, line => line.now);
    const prior = sum(own, line => line.status === states.prior ? line.base : 0);
    return {code: report.code, l07: result.centers[index].l07, pml: report.pmlTotal, retail: report.retailTotal, paid, received, now, prior,
      ledgerGap: result.ready ? paid - received + prior - now : null, issued, invoiceGap: issued === null ? null : paid - issued,
      sourceGap: paid - report.pmlTotal - report.retailTotal,
      review: own.filter(line => [states.check, states.alone].includes(line.status)).length + result.orders.filter(order => order.center === report.code).length};
  });
}

// The centers with cash that is past its deposit day and has no receipt, the latest first. An invoice that the user
// has put into 113 still counts: its cash has not arrived.
export function lateCenters({payments}) {
  const groups = new Map();
  for (const row of payments) if (row.late) push(groups, row.center, row);
  return [...groups].map(([code, own]) => {
    const rows = own.sort((a, b) => a.date - b.date || a.invoice - b.invoice);
    return {...rows[0].late, code, count: rows.length, amount: sum(rows, row => row.amount), oldest: rows[0].date, rows};
  }).sort((a, b) => b.days - a.days || b.amount - a.amount);
}

export function lateMessage({code, count, amount, rows, ...late}) {
  const vnd = value => value.toLocaleString('vi-VN') + ' đ', due = dueText(late);
  return [code + ' còn ' + count + ' hóa đơn tiền mặt chưa thấy BR, tổng ' + vnd(amount) + '. ' + due[0].toUpperCase() + due.slice(1),
    ...rows.map(row => [invoiceText(row.invoice), dateText(row.date), vnd(row.amount)].join(' · ')), 'Nhờ center kiểm tra đã nộp chưa và báo lại ngày nộp.'].join('\n');
}

const descriptions = new Map(Object.entries({
  'Payoo POS|Payoo POS': 'Card', 'Payoo POS|None': 'Card', 'Payoo POS - Installment|Payoo POS': 'Card', 'Installment (Credit Card)|Payoo POS': 'Card',
  'Online Payments|VNPAY': 'Online VNPAY', 'Online Payments|Payoo Online': 'Online PAYOO', 'Online Installment (Credit Card)|Payoo Online': 'Online PAYOO',
  'Online Installment (Credit Card)|None': 'Online PAYOO', 'Online Payments - Installment|Payoo Online': 'Online PAYOO',
  'Online Payments - Installment|None': 'Online PAYOO', 'Cash|None': 'Cash', 'Bank transfer|None': 'Bank Transfer'
}).map(([key, label]) => [upper(key), 'Tuition by ' + label]));

const inTransit = result => result.payments.filter(row => row.now);

export function defaultVoucher(period) {
  return 'JV' + period.slice(2, 4) + period.slice(5) + '0000001';
}

// Each 113 invoice becomes a debit on 113101 or 111301 and a credit on the center's 131 account.
export function journal(result, vouchers = {}) {
  const info = periodInfo(result.period);
  const lines = [], skipped = [];
  const rows = inTransit(result);
  for (const center of result.centers) {
    const own = rows.filter(row => row.center === center.code);
    if (!own.length) continue;
    if (!center.account || !center.business || !center.l07) {
      skipped.push({code: center.code, count: own.length, amount: sum(own, row => row.now)});
      continue;
    }
    for (const row of own) {
      const label = descriptions.get(upper(row.method + '|' + (row.bank || 'None')));
      const line = {business: center.business, voucher: clean(vouchers[center.business]) || defaultVoucher(result.period),
        period: info.year + '/' + String(info.month).padStart(3, '0'), date: dateDigits(info.end - 1),
        description: label ? label + ' ' + center.code : 'MISSING TYPE: ' + row.method + '|' + row.bank, l07: center.l07};
      lines.push({...line, account: row.sheet === 'Cash' ? '111301' : '113101', amount: row.now}, {...line, account: center.account, amount: -row.now});
    }
  }
  return {lines, skipped};
}

// The next period uses this list to show when last month's 113 arrived.
export function carryList(result) {
  const centers = new Map(result.centers.map(center => [center.code, center]));
  return inTransit(result).map(({center, l07, sheet, date, invoice, student, method, bank, now}) =>
    ({center, l07, sheet, date, invoice, student, method, bank, amount: now,
      account: centers.get(center)?.account ?? '', business: centers.get(center)?.business ?? ''}));
}

export function settleCarried(list, ctb) {
  const refs = new Map();
  for (const row of ctb) {
    const voucher = row.side === 'D' ? null : voucherOf(row.token);
    const key = voucher && row.l07 + '|' + voucher.token.slice(3);
    if (key && !refs.has(key)) refs.set(key, row);
  }
  return list.map(row => {
    const found = refs.get(row.l07 + '|' + dateDigits(dayOf(row.date)) + invoiceText(row.invoice));
    return {...row, ref: found?.ref ?? '', refDate: found?.date ?? null};
  });
}


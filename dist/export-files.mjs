import {dateText, invoiceBelongs, parseAmount, periodInfo, upper} from './domain.mjs';
import {rawColumns} from './raw-data.mjs';
import {pendingSheet, rowNote, sheets} from './reconcile.mjs';
import {centerTotals, checkLines, checkSummary, journal, paymentSheets, totalPub} from './reports.mjs';
import {counted} from './retail.mjs';
import {hdColumns, pmlAmounts, pmlColumns, retailColumns} from './sources.mjs';
import {bundle, columnName, workbook} from './xlsx-export.mjs';

const tones = {yellow: 'FFFF00', green: '92D050', orange: 'FFC000'};
const band = (values, fill, color = 'FFFFFF') => values.map(v => ({v, bold: true, fill, color, align: 'center'}));
const money = (v, extra) => ({v, format: 'money', ...extra});
const date = (v, format = 'date') => ({v: v || null, format});
const bill = v => ({v: v > 0 ? v : null, format: 'invoice'});
const total = (column, first, last, value, extra) =>
  money(value, last < first ? extra : {f: 'SUM(' + column + first + ':' + column + last + ')', ...extra});
const add = (rows, field) => rows.reduce((result, row) => result + (row[field] ?? 0), 0);

const paymentHeads = ['L07', 'Invoice date', 'VAT Invoice No.', 'Student Name', 'KOC', 'Amount', 'Method', 'Card Type Bank', '',
  'Transaction Reference', 'Transaction Date', 'Account Code', 'Description', 'Base Amount', '', '113 tháng này', '113 tháng trước', 'Kết quả đối soát'];

export function paymentSheet(name, rows, prior, l07 = 'Tất cả') {
  const last = Math.max(4, rows.length + 3);
  const previous = add(prior, 'amount');
  const amount = add(rows, 'amount'), base = add(rows, 'base'), now = add(rows, 'now');
  const cell = (v, extra) => ({v, bold: true, ...extra});
  const live = (column, value) => ({v: value, f: 'SUBTOTAL(109,' + column + '4:' + column + last + ')', format: 'money', bold: true});
  const top = [cell('L07'), cell(l07), cell(amount - base - now, {f: 'F1-N1-P1', format: 'money'}), cell('Lệch PML và GL'), '', live('F', amount),
    '', '', '', '', '', '', '', live('N', base), '', live('P', now), cell(previous, {format: 'money'}), ''];
  const heads = [...band(paymentHeads.slice(0, 8), '2F4F72'), '', ...band(paymentHeads.slice(9, 14), '2A6367'), '', ...band(paymentHeads.slice(15), '55607D')];
  const bands = [...band(['Hóa đơn Hub (PML và RETAIL)', ...Array(7).fill('')], '173354'), '',
    ...band(['Chứng từ BR từ RUN112 (Nợ TK 112)', ...Array(4).fill('')], '174F53'), '', ...band(['Đối soát Hub và GL', '', ''], '3F4964')];
  return {name, freeze: [3, 1], widths: [15, 18, 16, 28, 26, 16, 24, 18, 3, 20, 15, 13, 34, 16, 3, 16, 16, 60], merges: ['A2:H2', 'J2:N2', 'P2:R2'],
    filter: 'A3:R' + last, rows: [top, bands, heads, ...rows.map(row => {
      const shade = row.tone ? {fill: tones[row.tone]} : {};
      return [row.l07, date(row.date, 'time'), bill(row.invoice), row.student, row.koc, row.amount ? money(row.amount, shade) : '', row.method, row.bank, '',
        row.ref, date(row.refDate), row.account, row.description, row.ref ? money(row.base, shade) : '', '', row.now ? money(row.now) : '', '', rowNote(row)];
    })]};
}

function totalPubSheet(reports) {
  const rows = [[{v: 'TOTAL_PUB', bold: true}], []];
  for (const report of reports) {
    const {rows: groups, totals, adjustments} = totalPub(report);
    rows.push(band(['DATA FOR: ' + report.code, ...Array(7).fill('')], '173354').map(cell => ({...cell, align: 'left'})));
    rows.push(band(['KOC Labels', 'Sum of Card', 'Sum of Trans', 'Sum of Cash', 'Sum of TOTAL'], 'BDD7EE', '173354'));
    const first = rows.length + 1, last = rows.length + groups.length;
    const line = (row, extra, formula) => [{v: row.koc, ...extra}, ...['card', 'trans', 'cash'].map((field, index) =>
      money(row[field], {...extra, f: formula?.(columnName(index + 1))})), money(row.total, {...extra, f: 'SUM(B' + (rows.length + 1) + ':D' + (rows.length + 1) + ')'})];
    for (const row of groups) rows.push(line(row, {}));
    const strong = {bold: true, fill: 'ECF2F9', color: '173354'};
    const range = column => column + first + ':' + column + last;
    const [grand, retail, crm] = totals;
    rows.push(line(grand, strong, groups.length ? column => 'SUM(' + range(column) + ')' : null));
    rows.push(line(retail, strong, groups.length ? column => ['Material', 'PT'].map(koc =>
      'SUMIF($A$' + first + ':$A$' + last + ',"' + koc + '",' + range(column) + ')').join('+') : null));
    rows.push(line(crm, strong, column => column + (last + 1) + '-' + column + (last + 2)), []);
    rows.push(band(['Ngày', 'Số HĐ', 'Người mua', 'Tổng tiền', 'Trạng thái', 'Method', 'Card Type Bank', 'Type'], 'FFF2CC', '173354'));
    for (const row of adjustments) rows.push([date(row.date), bill(row.invoice), row.buyer, money(row.total), row.status, row.method, row.bank, row.type]);
    rows.push([]);
  }
  return {name: 'TOTAL_PUB', widths: [44, 18, 30, 18, 22, 28, 20, 18], freeze: [1, 0], rows};
}

function pmlSheet(center, rows, info) {
  const filters = [['Region', center.region], ['Centers', center.code], ['Invoice date', dateText(info.start) + ' - ' + dateText(info.end - 1)],
    ['Group KOC', 'All Group KOC'], ['Invoice status', 'Paid'], ['Contract type', 'All type'], ['Full status', 'All status'],
    ['Is new student', 'False'], ['Virtual account', ''], ['Method type', 'All method type']];
  const cash = rows.reduce((sum, row) => sum + (upper(row.method) === 'CASH' ? row.amount : 0), 0);
  const cells = row => pmlColumns.map((_, index) => {
    const value = row.raw[index];
    if (index === 14) return date(value, 'time');
    if (!pmlAmounts.has(index) || value === '' || value == null) return value ?? '';
    const parsed = parseAmount(value);
    return parsed === null ? value : money(parsed);
  });
  return {name: 'PML', merges: ['A1:J1'], freeze: [16, 0], widths: pmlColumns.map(name => Math.max(12, name.length + 4)).concat(14),
    rows: [[{v: 'Payment list report', bold: true, align: 'center'}], [], ...filters.map(([label, v]) => [label, {v, bold: true}]),
      [center.code, money(cash)], [{v: 'TOTAL', bold: true}, money(cash, {f: 'SUM($B$13:$B$13)', bold: true})], [],
      band([...pmlColumns, 'L07'], '1F3864'), ...rows.map(row => [...cells(row), center.l07])]};
}

function retailSheet(rows) {
  return {name: 'RETAIL', freeze: [1, 0], widths: retailColumns.map(name => Math.max(14, name.length + 6)),
    rows: [band(retailColumns, 'DCE6F1', '173354'), ...rows.map(row => row.raw.map((value, index) =>
      index === 6 ? date(value) : index === 13 ? money(value) : index === 11 || index === 12 ? parseAmount(value) ?? value : value))]};
}

function hdSheet(rows, info) {
  const keep = hdColumns.map((_, index) => index).filter(index => index !== 9);
  return {name: 'HD', freeze: [6, 0], merges: ['A1:C1', 'A2:D2', 'A3:D3'], widths: keep.map(index => Math.max(12, hdColumns[index].length + 5)),
    rows: [['', '', '', '', {v: 'BÁO CÁO CHI TIẾT HÓA ĐƠN', bold: true}], ['Mẫu số: 1/001'],
      ['Từ ngày: ' + dateText(info.start) + '           Đến ngày ' + dateText(info.end - 1)], [], [],
      band(keep.map(index => hdColumns[index]), 'DCE6F1', '173354'),
      ...rows.map(row => keep.map(index => index === 5 || index === 6 ? date(row.raw[index]) : index === 3 ? {v: String(row.raw[3]), format: 'text'}
        : index >= 13 ? money(parseAmount(row.raw[index]) ?? row.raw[index]) : row.raw[index]))]};
}

function reportSheet(report, pmlLast, retailLast) {
  const heads = ['Invoice date', 'VAT Invoice No.', 'Student Name', 'KOC', 'Card', 'Bank transfer', 'Cash', 'Method', 'Bank', 'Type',
    'Ngày HĐ', 'Số HĐ', 'Tên KH', 'Tổng tiền'];
  const last = report.rows.length + 1, at = last + 1, foot = at + 2;
  const sums = centerTotals(report);
  const strong = {bold: true, fill: 'FFF2CC', color: '173354'};
  const rows = report.rows.map(row => [date(row.date), bill(row.invoice), row.student, row.koc,
    ...sheets.map(kind => row.kind === kind ? money(row.amount) : ''), row.method, row.bank, row.kind,
    date(row.bill?.date), bill(row.bill?.invoice), row.bill?.buyer, row.bill ? money(row.bill.total) : '']);
  const footer = [['TỔNG CASH/CARD/TRANS', sums.paid, 'SUM(E' + at + ':G' + at + ')'],
    ['TỔNG TIỀN HÓA ĐƠN', sums.issued ?? '', 'IF(COUNT(N2:N' + last + ')=0,"",N' + at + ')'],
    ['TỔNG PML + RETAIL', sums.source, 'SUM(PML!AF17:AF' + pmlLast + ')+SUM(RETAIL!N2:N' + retailLast + ')'],
    ['TRẠNG THÁI ĐỐI CHIẾU', sums.status, 'IF(ISNUMBER(E' + (foot + 1) + '),IF(AND(E' + foot + '=E' + (foot + 1) + ',E' + foot + '=E' + (foot + 2) + '),"KHỚP","LỆCH"),"THIẾU HD")'],
    ['- LỆCH CASH/CARD/TRANS vs Hóa Đơn', sums.paidLessIssued ?? '', 'IF(ISNUMBER(E' + (foot + 1) + '),E' + foot + '-E' + (foot + 1) + ',"")'],
    ['- LỆCH CASH/CARD/TRANS vs PML+Retail', sums.paidLessSource, 'E' + foot + '-E' + (foot + 2)],
    ['- LỆCH Hóa Đơn vs PML+Retail', sums.issuedLessSource ?? '', 'IF(ISNUMBER(E' + (foot + 1) + '),E' + (foot + 1) + '-E' + (foot + 2) + ',"")']];
  return {name: 'PML_Report', freeze: [1, 0], widths: [13, 14, 30, 40, 18, 18, 18, 28, 16, 9, 13, 12, 32, 18], rows: [band(heads, 'DDEBF7', '173354'), ...rows,
    [{v: '', ...strong}, {v: '', ...strong}, {v: '', ...strong}, {v: 'TOTAL', ...strong}, total('E', 2, last, sums.card, strong), total('F', 2, last, sums.trans, strong),
      total('G', 2, last, sums.cash, strong), ...Array(6).fill({v: '', ...strong}), total('N', 2, last, sums.issued ?? 0, strong)], [],
    ...footer.map(([label, v, f], index) => ['', '', '', {v: label + ':', bold: index < 4}, money(v, {f, bold: index < 4})])]};
}

function centerWorkbooks(result, sources, center, info) {
  const own = row => row.l07 === center.l07 && row.center === center.code;
  const codes = new Set([center.code, center.alias].filter(Boolean).map(upper));
  const report = result.reports.find(item => item.code === center.code);
  const pml = sources.pml.rows.filter(row => codes.has(upper(row.center)));
  const retail = (sources.retail?.rows ?? []).filter(row => codes.has(upper(row.center)) && counted(row));
  const hd = (sources.hd?.rows ?? []).filter(row => invoiceBelongs(row.series, row.company, center));
  const payments = name => paymentSheet(name, result.payments.filter(row => row.sheet === name && own(row)),
    result.prior.filter(row => row.method === name && own(row)), center.l07);
  const waiting = result.payments.some(row => row.sheet === pendingSheet && own(row)) ? [payments(pendingSheet)] : [];
  const [card, trans, cash] = sheets.map(payments);
  const pub = totalPubSheet([report]);
  const tag = String(info.month).padStart(2, '0') + '.' + String(info.year).slice(2);
  const folder = center.code + '/' + tag + '/';
  return [
    {path: folder + 'PML ' + center.code + ' ' + tag + '.xlsx', sheets: [pmlSheet(center, pml, info),
      reportSheet(report, Math.max(17, pml.length + 16), Math.max(2, retail.length + 1)), pub, card, trans, cash, retailSheet(retail), hdSheet(hd, info), ...waiting]},
    {path: folder + 'TOTAL_PUB_' + center.code + '_T' + info.month + '.' + info.year + '.xlsx', sheets: [pub, cash, card, trans, ...waiting]}
  ];
}

export async function centerBundle(result, sources, codes, regionOf, progress = () => {}) {
  const info = periodInfo(result.period);
  const chosen = result.centers.filter(center => codes.includes(center.code));
  const files = [];
  for (const [index, center] of chosen.entries()) {
    progress(index + 1, chosen.length, center.code);
    for (const file of centerWorkbooks(result, sources, {...center, region: regionOf(center.code)}, info)) {
      files.push({path: file.path, bytes: await workbook(file.sheets)});
    }
  }
  return bundle(files);
}

export const journalHeads = ['', 'Business Unit', 'Misc Document No.', 'Trans. Reference', 'Period', 'Trans.Date', 'Account Code', 'Account Name (non-input)',
  'Main Description (max 140)', 'Extra Description (max 60)', 'Asset Code', 'Asset Indicator', 'D/C', 'Trans. Cur.', 'Trans. Amount.', 'Base Amount',
  'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10'];

function journalSheet(result, vouchers) {
  const {lines} = journal(result, vouchers);
  return {name: 'TIỀN ĐANG CHUYỂN ' + result.period.slice(5) + '.' + result.period.slice(2, 4), freeze: [1, 0],
    widths: journalHeads.map(name => Math.max(9, name.length + 4)), filter: 'A1:Z' + (lines.length + 1), rows: [band(journalHeads, '193655'),
      ...lines.map(line => [line.business, line.business, line.voucher, line.voucher, line.period, line.date, line.account, '', line.description,
        'Học phí tiếng anh', '', '', '', '', '', money(line.amount), 0, 0, 0, 0, 0, 0, line.l07, 0, 0, 0])]};
}

function checkSheet(result) {
  const lines = checkLines(result), summary = checkSummary(result, lines);
  const heads = ['Center', 'L07', 'PML', 'RETAIL', 'Card/Cash/Trans', 'Tiền về Nợ 112', '113 tháng này', '113 tháng trước', 'Lệch PML và GL',
    'Tổng tiền hóa đơn', 'Lệch Hub và hóa đơn', 'Lệch Hub và PML + RETAIL', 'Khoản cần kiểm'];
  const fields = ['pml', 'retail', 'paid', 'received', 'now', 'prior', 'ledgerGap', 'issued', 'invoiceGap', 'sourceGap'];
  const first = 3, last = summary.length + 2, strong = {bold: true, fill: 'FFF2CC'};
  const details = ['L07', 'Trạng thái', 'Số HĐ', 'Ngày HĐ', 'Người mua', 'Phương thức', 'Tiền Hub', 'BR', 'Ngày BR', 'Tài khoản', 'Tiền GL', '113', 'Chênh lệch', 'Ghi chú'];
  const at = last + 3;
  return {name: 'CHECK', freeze: [1, 0], widths: [17, 26, 18, 18, 28, 18, 18, 20, 18, 18, 18, 20, 18, 60], filter: 'A' + at + ':N' + (at + Math.max(1, lines.length)), rows: [
    band(heads, '193655'), [{v: 'TỔNG', ...strong}, {v: '', ...strong}, ...fields.map((field, index) => total(columnName(index + 2), first, last, add(summary, field), strong)),
      {v: add(summary, 'review'), ...strong}],
    ...summary.map(row => [row.code, row.l07, ...fields.map(field => row[field] === null ? '' : money(row[field])), row.review]), [], [], band(details, '345376'),
    ...lines.map(line => [line.l07, line.status, bill(line.invoice), date(line.date), line.buyer, line.sheet, line.amount === null ? '' : money(line.amount), line.ref,
      date(line.refDate), line.account, line.base === null ? '' : money(line.base), line.now === null ? '' : money(line.now),
      line.difference === null ? '' : money(line.difference), line.note])]};
}

function priorSheet(result) {
  const heads = ['L07', 'Center', 'Method', 'Transaction Reference', 'Transaction Date', 'Account Code', 'Description', 'Base Amount', 'VN_DESC2', 'GL Period'];
  const start = periodInfo(result.period).start;
  return {name: '113 THIS MONTH', freeze: [1, 0], widths: [16, 14, 10, 20, 16, 14, 40, 16, 26, 12], filter: 'A1:J' + (result.prior.length + 1), rows: [band(heads, '345376'),
    ...result.prior.map(row => [row.l07, row.center, row.method, row.ref, date(row.date), row.account, row.description, money(row.amount), row.token, date(start, 'month')])]};
}

export function carriedSheet(rows) {
  const heads = ['Account Code', 'Card Type Bank', 'Method', 'VAT Invoice No.', 'Invoice date', 'Base Amount', 'BR', 'BR date', 'Center'];
  const groups = Map.groupBy ? Map.groupBy(rows, row => row.account || row.center + ' · Thiếu TK 131')
    : rows.reduce((map, row) => { const key = row.account || row.center + ' · Thiếu TK 131'; map.set(key, [...map.get(key) ?? [], row]); return map; }, new Map());
  const output = [band(heads, '193655')], subtotals = [];
  for (const [account, items] of groups) {
    const first = output.length + 1;
    for (const row of items) output.push([account, row.bank === 'None' ? '' : row.bank, row.method, bill(row.invoice), date(row.date), money(row.amount), row.ref, date(row.refDate), row.center]);
    const strong = {bold: true, fill: 'ECF2F9'};
    subtotals.push('F' + (output.length + 1));
    output.push([{v: account, ...strong}, {v: '', ...strong}, {v: '', ...strong}, {v: '', ...strong}, {v: 'TỔNG', ...strong}, total('F', first, output.length, add(items, 'amount'), strong)]);
  }
  output.push([], [{v: 'ALL CODES', bold: true}, '', '', '', {v: 'GRAND TOTAL', bold: true}, money(add(rows, 'amount'), {bold: true, f: subtotals.join('+') || undefined})]);
  return {name: 'Tổng hợp', freeze: [1, 0], widths: [18, 18, 28, 16, 14, 18, 20, 14, 14], rows: output};
}

export function periodWorkbook(result, vouchers, carried = []) {
  const list = name => paymentSheet(name, result.payments.filter(row => row.sheet === name), result.prior.filter(row => row.method === name));
  return workbook([checkSheet(result), ...paymentSheets.map(list), priorSheet(result), totalPubSheet(result.reports),
    journalSheet(result, vouchers), ...(carried.length ? [carriedSheet(carried)] : [])]);
}

export const journalWorkbook = (result, vouchers) => workbook([journalSheet(result, vouchers)]);

// One loaded source as the page shows it, with every row. A date keeps its time only in a column that has times.
function rawSheet(source, name) {
  const columns = rawColumns(source).map(({name: head, kind, value}) => {
    const values = source.rows.map(value), timed = kind === 'date' && values.some(item => item % 1 > 0), size = timed ? 16 : kind === 'date' ? 10
      : values.reduce((most, item) => Math.max(most, typeof item === 'number' ? item.toLocaleString('en-US').length : String(item).length), 0);
    return {head, width: Math.min(48, Math.max(head.length, size) + 4),
      cells: values.map(item => kind === 'date' ? date(item, timed ? 'time' : 'date') : kind === 'money' && typeof item === 'number' ? money(item) : item)};
  });
  return {name, freeze: [1, 0], widths: columns.map(column => column.width), filter: 'A1:' + columnName(columns.length - 1) + (source.rows.length + 1),
    rows: [band(columns.map(column => column.head), '345376'), ...source.rows.map((_, index) => columns.map(column => column.cells[index]))]};
}

export const rawWorkbook = (source, name) => workbook([rawSheet(source, name)]);

import {
  clean, dateDigits, dateText, invoiceNumber, invoiceText, isSharedSeries, parseAmount, parseDate, periodInfo, sameAmount, serialOf, sharedCenter,
  upper, words
} from './domain.mjs';

export const pmlColumns = Object.freeze(['No.', 'Center name', 'Center code', 'Payment code', 'Contract No', 'Payment type',
  'Contract type name', 'Contract business type', 'Status E-invoice', 'Full status', 'Installment form', 'Telesale', 'EC', 'Created by',
  'Invoice date', 'VAT Invoice No.', 'Learner ID', 'Student ID', 'Student Name', 'Source', 'Sub-Source', 'Company Name', 'Tax code',
  'Group KOC', 'KOC', 'Course Fee', 'Hour/week', 'Package', 'Amount before discount', 'Discount amount', 'Giftcode Amount',
  'Final payment invoice amount', 'Total hour of contract', 'Method', 'Bank for Installment', 'Installment Month', 'Card Type Bank',
  'Card Type', 'Card Fee', 'Installment Fee', 'Giftcode No', 'Voucher Description', 'Discount apply', 'Note', 'Invoice cancel reason',
  'Package before discount', 'Package after discount', 'Gift month', 'Package total', 'Seller email', 'Virtual Account']);
export const pmlAmounts = new Set([25, 28, 29, 30, 31, 38, 39, 48]);
export const retailColumns = Object.freeze(['Center code', 'Center name', 'Student code', 'Student name', 'Order code', 'E-invoice',
  'Payment date', 'Status', 'Created by', 'Product code', 'Product name', 'Quantity', 'Price', 'Amount', 'Payment method']);
export const hdColumns = Object.freeze(['STT', 'Mẫu số', 'Ký hiệu', 'Số hóa đơn', 'Trạng thái HĐ', 'Ngày hóa đơn', 'Ngày phát hành',
  'Trạng thái gửi cơ quan thuế', 'Mã cơ quan thuế', 'Tên công ty', 'Tên khách hàng (Tên đơn vị)', 'Tên người mua hàng',
  'Mã số thuế khách hàng', 'Tổng tiền trước thuế', 'Tổng tiền thuế', 'Tổng tiền hóa đơn']);
// Every column of the Hub's Daily Interface, in the order of its page.
export const ctbColumns = Object.freeze(['REFERENCE', 'Period', 'T_DATE', 'DUE_DATE', 'ACCOUNT_CODE', 'MAIN_DESC', 'VN_DESC1', 'VN_DESC2', 'VN_DESC3',
  'EN_DESC1', 'EN_DESC2', 'D_C', 'JOURNAL_TYPE', 'ASSET_CODE', 'ASSET_QTY', 'ASSET_IND', 'CURRENCY', 'CRR_AMOUNT', 'BASE_AMOUNT', 'COURSE',
  'L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08', 'L09', 'L10']);
export const ctbAmounts = new Set([14, 17, 18]);

// Each entry is [zero-based column, accepted headers, optional]. `also` holds what the Hub's own
// page calls a column that its exported file names otherwise.
const layouts = {
  pml: {label: 'Payment List', columns: pmlColumns, scan: 300, also: {
    4: ['contract code'], 6: ['contract type'], 7: ['business type', 'contract bussiness type'], 8: ['invoice status', 'e invoice status']
  }, fields: [
    [2, 'center code'], [5, 'payment type'], [14, 'invoice date'], [15, 'vat invoice no|vat invoice number'], [18, 'student name'],
    [24, 'koc'], [31, 'final payment invoice amount|final payment amount invoice'], [33, 'method|payment method'], [36, 'card type bank']
  ]},
  retail: {label: 'RT01', columns: retailColumns, scan: Infinity, fields: retailColumns.map((name, index) =>
    [index, name === 'Created by' ? 'created by|create by' : words(name), [1, 2, 8, 10].includes(index)])},
  // VNPT's detail report, the invoice tool's list, or the file behind the tax portal's own export button.
  hd: {label: 'Hóa đơn bán ra', columns: hdColumns, scan: 300, also: {
    1: ['ky hieu mau so', 'ky hieu mau so hoa don'], 7: ['ket qua kiem tra', 'ket qua kiem tra hoa don'], 13: ['tong tien chua thue'],
    12: ['mst nguoi mua', 'ma so thue nguoi mua', 'mst nguoi mua mst nguoi nhan hang']
  }, fields: [
    [2, 'ky hieu|ky hieu hoa don'], [3, 'so hoa don|so hd|e invoice'], [4, 'trang thai hd|trang thai hoa don|trang thai'],
    [5, 'ngay hoa don|ngay hd|ngay lap|ngay lap hoa don'], [15, 'tong tien hoa don|tong tien|tong thanh toan|tong tien thanh toan'], [6, 'ngay phat hanh', true],
    [10, 'ten khach hang ten don vi|ten khach hang|ten don vi', true], [11, 'ten nguoi mua hang|ten nguoi mua|ten nguoi mua ten nguoi nhan hang', true],
    [9, 'ten cong ty|ten nguoi ban|ten nguoi ban ten nguoi xuat hang', true]
  ]},
  gl: {label: 'RUN112', columns: ['Transaction Reference', 'Transaction Date', 'Account Code', 'Description', 'Base Amount',
    'Debit/Credit', 'L07', 'L08'], heading: 7, fields: [
    [0, 'transaction reference|trans reference|reference'], [1, 'transaction date|trans date'], [2, 'account code|acc code|account'],
    [3, 'description|main description'], [4, 'base amount'], [5, 'debit credit|d c'], [6, 'l07|l7|l 07|l 7'], [7, 'l08|l8|l 08|l 8']
  ]},
  ctb: {label: 'CTB', columns: ctbColumns, scan: 30, fields: [
    [0, 'reference|transaction reference'], [7, 'vn desc2|vn desc 2'], [26, 'l07|l7|l 07|l 7'], [11, 'd c|debit credit', true],
    [2, 't date|transaction date', true], [29, 'l10|l 10', true], [4, 'account code|acc code', true]
  ]}
};

export const sourceKinds = Object.freeze(Object.keys(layouts));
export const sourceLabel = kind => layouts[kind]?.label ?? 'Danh mục center';

function matchHeader(layout, cells) {
  const heads = Array.from(cells, value => typeof value === 'string' ? words(value) : '');
  const map = Array(layout.columns.length).fill(-1);
  const missing = [];
  let score = 0;
  for (const [column, names, optional] of layout.fields) {
    const accepted = names.split('|');
    map[column] = heads.findIndex(name => accepted.includes(name));
    if (map[column] >= 0) score += optional ? 0 : 1;
    else if (!optional) missing.push(layout.columns[column]);
  }
  if (!missing.length) {
    const used = new Set(map);
    layout.columns.forEach((name, column) => {
      const accepted = [words(name), ...layout.also?.[column] ?? []];
      if (map[column] < 0) map[column] = heads.findIndex((head, index) => accepted.includes(head) && !used.has(index));
    });
  }
  return {map, missing, score};
}

function findTable(kind, rows) {
  const layout = layouts[kind];
  let best = {score: 0, missing: []};
  for (let index = 0; index < rows.length && rows[index].no <= layout.scan; index++) {
    const match = matchHeader(layout, rows[index].cells);
    if (!match.missing.length) return {index, map: match.map};
    if (match.score > best.score) best = {...match, no: rows[index].no, cells: rows[index].cells};
  }
  return {best};
}

// RUN112 has one fixed place: the sheet RUN112, headings on row 7, data from row 8.
function locateLedger(sheets) {
  const {heading, columns} = layouts.gl;
  const nameOf = sheet => words(sheet.name).replaceAll(' ', '');
  let found = sheets.filter(sheet => nameOf(sheet) === 'run112');
  if (!found.length) found = sheets.filter(sheet => nameOf(sheet).startsWith('run112'));
  if (!found.length && sheets.length === 1) found = sheets;
  if (!found.length) throw Error('File không có sheet RUN112.');
  if (found.length > 1) throw Error('File có nhiều sheet RUN112: ' + found.map(sheet => sheet.name).join(', ') + '. Đặt tên RUN112 cho sheet cần nạp.');
  const [sheet] = found;
  const index = sheet.rows.findIndex(row => row.no === heading);
  const {map, missing} = index < 0 ? {missing: columns} : matchHeader(layouts.gl, sheet.rows[index].cells);
  if (missing.length) {
    throw Error('Sheet ' + sheet.name + ': dòng ' + heading + ' phải là tiêu đề, dữ liệu lấy từ dòng ' + (heading + 1) + '. Dòng ' + heading + ' đang thiếu cột ' + missing.join(', ') + '.');
  }
  return {sheet, index, map};
}

const sameKind = {pml: 'pml', retail: 'retail', hd: 'hd', ctb: 'ctb'};

export function locateSource(kind, sheets) {
  if (kind === 'gl') return locateLedger(sheets);
  // The invoice tool lists purchases on a sheet of the same layout.
  if (kind === 'hd') sheets = sheets.filter(sheet => !words(sheet.name).includes('mua vao'));
  const named = sheets.filter(sheet => sameKind[words(sheet.name)] === kind);
  let hint = null;
  for (const sheet of named.length ? named : sheets) {
    const found = findTable(kind, sheet.rows);
    if (found.map) return {sheet, ...found};
    if (!hint || found.best.score > hint.score) hint = {...found.best, sheet: sheet.name};
  }
  return {hint};
}

function monthFirst(values, info, fallback) {
  const texts = values.filter(value => typeof value === 'string' && clean(value));
  const fits = order => texts.every(value => info.has(parseDate(value, order)));
  const reads = order => texts.every(value => parseDate(value, order) !== null);
  // A file of another period fits neither order, so there the order that gives real dates is taken.
  return !fits(fallback) && (fits(!fallback) || (!reads(fallback) && reads(!fallback))) ? !fallback : fallback;
}

function packedDate(value) {
  const digits = clean(value);
  if (!/^\d{7,8}$/.test(digits)) return parseDate(value);
  const full = digits.padStart(8, '0');
  return serialOf(Number(full.slice(4)), Number(full.slice(2, 4)), Number(full.slice(0, 2)));
}

// The Hub writes 05102026 and 0102026. A spreadsheet may hold a real date there, or a number without its first zero.
const packedText = value => dateDigits(packedDate(value)) || value;
const periodText = value => /^\d{6}$/.test(clean(value)) ? '0' + clean(value) : value;

class Issues {
  constructor(label, sheet) {
    this.label = label;
    this.sheet = sheet;
    this.lines = [];
    this.dated = this.outside = 0;
  }
  day(no, field, value, serial, info) {
    this.dated++;
    if (info.has(serial)) return;
    if (serial) this.outside++;
    this.add(no, field, value, dateIssue(serial, info));
  }
  add(no, field, value, reason) {
    this.lines.push('Dòng ' + no + ' · ' + field + ' = ' + (clean(value).slice(0, 60) || '(trống)') + ' · ' + reason);
  }
  stop() {
    if (!this.lines.length) return;
    const rest = this.lines.length - 5;
    throw Object.assign(Error(this.label + ' · sheet ' + this.sheet + ' có ' + this.lines.length + ' dòng cần sửa.\n' +
      this.lines.slice(0, 5).join('\n') + (rest > 0 ? '\nCòn ' + rest + ' dòng khác.' : '')), {other: this.outside > 0 && this.outside === this.dated});
  }
}

function dateIssue(serial, info) {
  return serial ? 'ngày ' + dateText(serial) + ' nằm ngoài kỳ ' + info.label : 'ngày trống hoặc không hợp lệ';
}

// What makes a RUN112 line a tuition receipt, in the order the lines are sifted. A description
// can name a customer, so an error never quotes it.
const receiptRules = [
  {at: 0, need: 'có mã BR', test: value => /br/i.test(value)},
  {at: 2, need: 'là tài khoản 112', test: value => value.includes('112')},
  {at: 5, need: 'là D (bên Nợ)', test: value => upper(value) === 'D'},
  {at: 3, need: 'có chữ Tuition', test: value => /tuition/i.test(value), hidden: true},
  {at: 7, need: 'là TUIT01', test: value => upper(value) === 'TUIT01'}
];

// Names the rule that removed the last lines and what those lines hold instead.
function noReceipts(inPeriod, refused, info) {
  const stage = refused.findLastIndex(group => group.length), group = refused[stage], {at, need, hidden} = receiptRules[stage];
  const column = layouts.gl.columns[at], count = value => value.toLocaleString('vi-VN') + ' dòng', seen = new Map();
  for (const {value} of group) seen.set(value, (seen.get(value) ?? 0) + 1);
  const values = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([value, times]) => (value ? '"' + value.slice(0, 30) + '"' : 'trống') + ' (' + count(times) + ')');
  return Error('RUN112 có ' + count(inPeriod) + ' kỳ ' + info.label + ' nhưng không có dòng nào để đối soát, nên web không nạp. Lọc đến cột ' + column + ' còn ' + count(group.length) +
    ' và bị loại hết, vì ' + column + ' phải ' + need + (hidden ? '' : ' mà file đang ghi ' + values.join(', ')) + '. Ví dụ: dòng ' + group[0].no + '.');
}

// The names of the same states in the invoice tool's list, and in the tax portal's file with "Hóa đơn" in front.
const listStates = {'hoa don moi': 'Hóa đơn gốc', 'da bi thay the': 'Bị thay thế', 'da bi dieu chinh': 'Bị điều chỉnh', 'da bi huy': 'Đã hủy'};
const stateName = value => listStates[words(value)] ?? listStates[words(value).replace(/^hoa don (?=da bi )/, '')] ?? clean(value);

// The Hub's "E-invoice Status" filter set to Paid, applied to the column of the same name.
// What is left out is remembered, so the page can tell why an invoice is missing.
function onlyPaid(lines, notes, skipped) {
  if (!lines.some(({cells}) => clean(cells[8]))) {
    if (lines.length) notes.push('Payment List không có cột Invoice status nên web không lọc được hóa đơn Paid.');
    return lines;
  }
  const left = new Map();
  const paid = lines.filter(({cells}) => {
    const status = clean(cells[8]) || '(trống)', keep = words(status) === 'paid';
    if (!keep) {
      left.set(status, (left.get(status) ?? 0) + 1);
      skipped.push({center: clean(cells[2]), invoice: invoiceNumber(cells[15]), status});
    }
    return keep;
  });
  if (left.size) notes.push('Chỉ lấy hóa đơn Paid, đã bỏ ' + [...left].map(([status, count]) => count + ' dòng ' + status).join(', ') + '.');
  return paid;
}

const builders = {
  pml(lines, info, issues, map, meta) {
    const used = onlyPaid(lines.filter(({cells}) => clean(cells[2]) && (clean(cells[14]) || clean(cells[31]))), meta.notes, meta.skipped);
    const order = monthFirst(used.map(line => line.cells[14]), info, false);
    return used.map(({no, cells}) => {
      const date = parseDate(cells[14], order);
      const amount = parseAmount(cells[31]);
      issues.day(no, pmlColumns[14], cells[14], date, info);
      if (amount === null) issues.add(no, pmlColumns[31], cells[31], 'số tiền không hợp lệ');
      cells[14] = date;
      cells[31] = amount;
      return {no, raw: cells, center: clean(cells[2]), type: clean(cells[5]), date, invoice: invoiceNumber(cells[15]),
        student: clean(cells[18]), koc: clean(cells[24]), amount, method: clean(cells[33]), bank: clean(cells[36])};
    });
  },
  retail(lines, info, issues) {
    // Orders without an invoice stay for the follow-up list; their blanks are no reason to stop.
    const billed = ({cells}) => clean(cells[5]) !== '';
    const used = lines.filter(line => clean(line.cells[0]) && (billed(line) || clean(line.cells[4])));
    const dated = used.some(billed) ? used.filter(billed) : used, order = monthFirst(dated.map(line => line.cells[6]), info, true);
    return used.map(({no, cells}) => {
      const date = parseDate(cells[6], order);
      const amount = parseAmount(cells[13]);
      const invoice = invoiceNumber(cells[5]);
      const strict = billed({cells});
      if (strict) issues.day(no, retailColumns[6], cells[6], date, info);
      if (strict && amount === null) issues.add(no, retailColumns[13], cells[13], 'số tiền không hợp lệ');
      if (invoice > 0 && /^\d+$/.test(clean(cells[5]))) cells[5] = invoiceText(invoice);
      cells[6] = date;
      cells[13] = amount ?? 0;
      return {no, raw: cells, center: clean(cells[0]), student: clean(cells[3]), order: clean(cells[4]), invoice, date, amount: amount ?? 0,
        method: clean(cells[14])};
    });
  },
  hd(lines, info, issues, map) {
    if (map[10] < 0 && map[11] < 0) throw Error('Hóa đơn bán ra thiếu cột Tên người mua hàng hoặc Tên khách hàng.');
    const used = lines.filter(({cells}) => /^C\d\d[^\s]{3}$/.test(upper(cells[2])));
    if (map[9] < 0 && used.some(({cells}) => isSharedSeries(cells[2]))) {
      throw Error('Hóa đơn bán ra cần cột Tên công ty để phân biệt ký hiệu C26TTP của Thanh Hóa và HN18.VTP.');
    }
    const order = monthFirst(used.map(line => line.cells[5]), info, false);
    return used.map(({no, cells}) => {
      const date = parseDate(cells[5], order);
      const total = parseAmount(cells[15]);
      issues.day(no, hdColumns[5], cells[5], date, info);
      if (total === null) issues.add(no, hdColumns[15], cells[15], 'số tiền không hợp lệ');
      cells[5] = date;
      cells[6] = parseDate(cells[6], order);
      cells[15] = total;
      return {no, raw: cells, form: clean(cells[1]).split('/')[0], series: upper(cells[2]), number: invoiceNumber(cells[3]),
        status: stateName(cells[4]), date, company: clean(cells[9]), customer: clean(cells[10]), buyer: clean(cells[11]), total};
    });
  },
  gl(lines, info, issues, map, meta) {
    const rows = [], refused = receiptRules.map(() => []);
    for (const {no, cells} of lines) {
      const date = parseDate(cells[1]), values = cells.map(clean), [ref, , account, description, base, , l07] = values;
      const failed = receiptRules.findIndex(({at, test}) => !test(values[at]));
      if (!date) {
        if (failed < 0) issues.add(no, 'Transaction Date', cells[1], 'ngày trống hoặc không hợp lệ');
        continue;
      }
      if (info.has(date)) meta.inPeriod = (meta.inPeriod ?? 0) + 1;
      if (date < info.start) continue;
      if (failed >= 0) {
        const {at, hidden} = receiptRules[failed];
        refused[failed].push({no, value: values[at]});
        if (at) meta.skipped.push({no, ref, l07: upper(l07), why: hidden ? layouts.gl.columns[at] + ' không có chữ Tuition' : layouts.gl.columns[at] + ' = ' + (values[at].slice(0, 30) || 'trống')});
        continue;
      }
      const amount = parseAmount(cells[4]);
      if (amount === null) issues.add(no, 'Base Amount', base, 'số tiền không hợp lệ');
      rows.push({no, ref, date, account, description, amount, l07: upper(l07)});
    }
    issues.stop();
    if (meta.inPeriod && !rows.length) throw noReceipts(meta.inPeriod, refused, info);
    return rows;
  },
  ctb(lines, info, issues, map, meta) {
    const absent = ctbColumns.filter((_, column) => map[column] < 0);
    if (absent.length) meta.notes.push('CTB không có ' + absent.length + ' cột nên để trống: ' + absent.join(', ') + '.');
    return lines.filter(({cells}) => /br/i.test(clean(cells[0]))).map(({no, cells}) => {
      const date = packedDate(cells[2]);
      cells[1] = periodText(cells[1]);
      for (const column of [2, 3]) cells[column] = packedText(cells[column]);
      for (const column of ctbAmounts) if (clean(cells[column])) cells[column] = parseAmount(cells[column]) ?? cells[column];
      return {no, raw: cells, ref: clean(cells[0]), token: upper(cells[7]), l07: upper(cells[26]), side: upper(cells[11]).slice(0, 1),
        date, business: upper(cells[29]), account: upper(cells[4])};
    });
  }
};

export function readSource(kind, sheets, period, name) {
  const layout = layouts[kind];
  const info = periodInfo(period);
  const {sheet, index, map, hint} = locateSource(kind, sheets);
  if (!sheet) {
    const detail = hint?.missing?.length ? ' Sheet ' + hint.sheet + ', dòng ' + hint.no + ' thiếu cột ' + hint.missing.join(', ') + '.' +
      ' Dòng này đang có các cột: ' + hint.cells.map(clean).filter(Boolean).map(name => name.slice(0, 40)).slice(0, 40).join(', ') + '.' : '';
    throw Error('Không tìm thấy bảng ' + layout.label + '.' + detail);
  }
  if (kind === 'hd') {
    const type = sheet.rows[index].cells.findIndex(head => words(head) === 'loai');
    if (type >= 0 && sheet.rows.some(row => words(row.cells[type]) === 'mua vao')) throw Error('File này là hóa đơn mua vào. Trên công cụ tải hóa đơn, chọn Bán ra rồi tải lại.');
  }
  const lines = sheet.rows.slice(index + 1).map(({no, cells}) => ({no, cells: map.map(column => column < 0 ? '' : cells[column] ?? '')}));
  const issues = new Issues(layout.label, sheet.name);
  const meta = {notes: [], skipped: []};
  const rows = builders[kind](lines, info, issues, map, meta);
  issues.stop();
  if (kind === 'pml' && !rows.length) throw Error('Payment List không có ' + (meta.notes.length ? 'hóa đơn Paid' : 'dòng') + ' nào của kỳ ' + info.label + '.');
  if (kind === 'gl' && !meta.inPeriod) throw Object.assign(Error('RUN112 không có dòng nào của kỳ ' + info.label + '.'), {other: true});
  if (kind === 'ctb' && !rows.length) throw Error('CTB không có dòng BR nào.');
  return {kind, name, sheet: sheet.name, period, rows, ...meta};
}

// Puts together several files of one source, such as one for each region. Files whose dates or centers
// overlap repeat some lines, so a line counts as often as the file that holds it most.
export function joinSources(parts) {
  const [first] = parts, {kind} = first;
  if (parts.length === 1) return first;
  const total = parts.reduce((sum, part) => sum + part.rows.length, 0), held = new Map();
  // The first column of the Payment List only counts its lines. The codes of CTB are text in one file and numbers in another.
  const keyOf = ({no, raw, ...row}) => JSON.stringify(!raw ? row : kind === 'pml' ? raw.slice(1) : kind === 'ctb' ? raw.map(clean) : raw);
  const rows = kind === 'hd' ? mergeInvoices(parts) : parts.flatMap(part => {
    const own = new Map();
    return part.rows.filter(row => {
      const key = keyOf(row), times = (own.get(key) ?? 0) + 1;
      own.set(key, times);
      if (times <= (held.get(key) ?? 0)) return false;
      held.set(key, times);
      return true;
    });
  });
  const said = parts.flatMap(part => part.notes), notes = kind === 'ctb' ? [...new Set(said)] : said;
  if (rows.length < total) notes.push('Đã bỏ ' + (total - rows.length) + ' dòng trùng giữa các file.');
  return {...first, rows, notes, skipped: parts.flatMap(part => part.skipped)};
}

export function mergeInvoices(sources) {
  const seen = new Map();
  const rows = [];
  for (const source of sources) {
    for (const row of source.rows) {
      const issuer = isSharedSeries(row.series) && sharedCenter(row.company) === 'TH01.TPU' ? 'TH01.TPU' : words(row.company);
      const key = [issuer, row.form, row.series, row.number].join('\t');
      const prior = row.number ? seen.get(key) : null;
      if (!prior) {
        if (row.number) seen.set(key, row);
        rows.push(row);
      } else if (prior.date !== row.date || !sameAmount(prior.total, row.total) || words(prior.status) !== words(row.status)) {
        throw Error('Hóa đơn ' + row.series + ' số ' + invoiceText(row.number) + ' trùng số nhưng khác dữ liệu.');
      }
    }
  }
  return rows;
}

const directorySheet = 'PML DATA';
const directoryLabels = {code: ['center'], l07: ['l07'], series: ['ky hieu hoa don'], account: ['tk 131'], business: ['bussiness', 'business']};
// The center list comes from the accounting workbook, or from a sheet with one line per center.
export function readDirectory(sheets) {
  const sheet = sheets.find(item => upper(words(item.name)) === directorySheet), centers = [];
  if (sheet) {
    for (const {no, cells} of sheet.rows) {
      if (no < 2 || !clean(cells[30])) continue;
      const [code, series, account, l07, prefix, alias, business] = Array.from({length: 7}, (_, index) => clean(cells[30 + index]));
      centers.push({code, series: upper(series), account: upper(account), l07: upper(l07), prefix: upper(prefix), alias, business: upper(business)});
    }
  } else {
    for (const {rows} of sheets) {
      let columns = null;
      for (const {cells} of rows) {
        if (columns) {
          const field = name => clean(cells[columns[name]]);
          if (field('code')) centers.push({code: field('code'), series: upper(field('series')), account: upper(field('account')), l07: upper(field('l07')), prefix: '', alias: '', business: upper(field('business'))});
          continue;
        }
        const labels = Array.from(cells, words);
        const found = Object.entries(directoryLabels).map(([name, options]) => [name, labels.findIndex(label => options.includes(label))]);
        if (found.every(([, column]) => column >= 0)) columns = Object.fromEntries(found);
      }
      if (centers.length) break;
    }
  }
  if (!centers.length) throw Error('File này không có danh mục center. Cần các cột center, l07, ký hiệu hóa đơn, tk 131 và business, hoặc workbook Tiền đang chuyển.');
  const codes = centers.map(center => upper(center.code)), repeated = codes.find((code, index) => codes.indexOf(code) !== index);
  if (repeated) throw Error('Danh mục center ghi ' + repeated + ' hai lần. Bỏ dòng trùng rồi nạp lại.');
  return centers;
}


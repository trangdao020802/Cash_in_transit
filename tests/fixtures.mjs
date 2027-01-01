import {serialOf} from '../dist/domain.mjs';
import {ctbColumns, hdColumns, pmlColumns, readSource, retailColumns} from '../dist/sources.mjs';

export const period = '2026-10';
export const day = (d, month = 10) => serialOf(2026, month, d);
export const directory = [
  {code: 'HN5.NVL', series: 'C26TVL', account: '131NVL01', l07: 'HN0005.NVL', prefix: 'NVL', alias: '', business: 'AHN'},
  {code: 'HN7.VQ', series: 'C26TVQ', account: '131VQN01', l07: 'HN0007.VQN', prefix: 'VQN', alias: 'HN7.VQN', business: 'AHN'}
];

const place = (columns, values) => columns.map(name => values[name] ?? '');
const sheet = (name, rows, first = 1) => [{name, rows: rows.map((cells, index) => ({no: first + index, cells}))}];

export const pmlRow = (center, date, invoice, amount, method, bank = '', extra = {}) => place(pmlColumns, {
  'Center code': center, 'Payment type': 'New', 'Status E-invoice': 'Paid', 'Invoice date': date, 'VAT Invoice No.': String(invoice).padStart(7, '0'),
  'Student Name': 'Học viên ' + invoice, KOC: 'Primary', 'Final payment invoice amount': amount, Method: method, 'Card Type Bank': bank, ...extra});
export const pmlSheets = rows => sheet('PML', [['Payment list report'], pmlColumns, ...rows], 3);
export const retailRow = (center, date, invoice, amount, method, extra = {}) => place(retailColumns, {
  'Center code': center, 'Student name': 'Học viên ' + invoice, 'E-invoice': String(invoice), 'Payment date': date, Amount: amount, 'Payment method': method, ...extra});
export const retailSheets = rows => sheet('RETAIL', [retailColumns, ...rows]);
export const hdRow = (series, number, date, total, status = 'Hóa đơn gốc', extra = {}) => place(hdColumns, {
  'Mẫu số': '1/001', 'Ký hiệu': series, 'Số hóa đơn': String(number), 'Trạng thái HĐ': status, 'Ngày hóa đơn': date, 'Tên công ty': 'Công ty A',
  'Tên người mua hàng': 'Học viên ' + number, 'Tổng tiền hóa đơn': total, ...extra});
export const hdSheets = rows => sheet('HD', [hdColumns, ...rows], 6);
const glHeads = ['Transaction Reference', 'Transaction Date', 'Account Code', 'Description', 'Base Amount', 'Debit/Credit', 'L07', 'L08'];
export const glRow = (ref, date, description, amount, l07 = 'HN0005.NVL') => [ref, date, '112101', description, amount, 'D', l07, 'TUIT01'];
// The export opens with six lines of parameters: headings on row 7, data from row 8.
export const glTable = rows => [['BU', 'AHN+ATH'], ['PERRIOD', '10/2026'], ['Acc code', '<<112%'], ['Asset Code', '<ALL>'], ['T8', '<ALL>'], [], glHeads, ...rows];
export const glSheets = rows => sheet('RUN112', glTable(rows));
export const ctbRow = (ref, token, l07 = 'HN0005.NVL', side = 'C', date = 5102026) => [ref, date, token, side, l07, 'AHN'];
export const ctbSheets = rows => sheet('CTB', [['REFERENCE', 'T_DATE', 'VN_DESC2', 'D_C', 'L07', 'L10'], ...rows]);
// One line with every column of the Daily Interface, the way the Hub writes it.
export const ctbLine = (ref, token, extra = {}) => place(ctbColumns, {REFERENCE: ref, Period: '0102026', T_DATE: '05102026', MAIN_DESC: 'Tuition Bank Transfer NVL', VN_DESC1: 'Thu tiền học phí', VN_DESC2: token,
  VN_DESC3: 'MA02', D_C: 'D', JOURNAL_TYPE: 'CTB', ASSET_QTY: '1', BASE_AMOUNT: '12,345,000', COURSE: 'KHOA1', L01: 'MA01', L02: '0', L03: 'MA03', L04: '0', L05: '0', L06: '0', L07: 'HN0005.NVL', L08: 'TUIT01', L09: 'MA09', L10: 'AHN', ...extra});
export const ctbFull = rows => sheet('CTB', [ctbColumns, ...rows]);

export const read = (kind, sheets, at = period) => readSource(kind, sheets, at, kind);
export const sources = ({pml = [], retail = [], hd = [], gl, ctb}, at = period) => ({
  pml: read('pml', pmlSheets(pml), at), retail: read('retail', retailSheets(retail), at), hd: read('hd', hdSheets(hd), at),
  ...(gl ? {gl: read('gl', glSheets(gl), at)} : {}), ...(ctb ? {ctb: read('ctb', ctbSheets(ctb), at)} : {})});

// The reports as people save them by hand. They hold the same lines as the web reads, in another shape:
// titles and summary tables on top, other column names and orders, dates and amounts as text.
export const headOffice = 'Tổ Chức Giáo Dục Và Đào Tạo Apollo Việt Nam', thanhHoa = 'Chi Nhánh Tổ Chức Giáo Dục Và Đào Tạo Apollo Việt Nam Tại Tỉnh Thanh Hóa';
// F.03 Payment list: filters, then a total for each center and method, then the lines.
export const savedPayments = rows => sheet('Report', [['Payment list report'], [], ['Region', 'North'], ['Centers', 'HN5.NVL, TH01.TPU'], ['Invoice status', 'All Status'], [],
  ['Center code', 'Cash', 'Payoo POS', 'Bank transfer', 'TOTAL'], ['HN5.NVL', 1, 0, 0, 1], ['TOTAL', 1, 0, 0, 1], [], pmlColumns, ...rows]);
// RT01: totals by product, then the orders without amounts, and only then the table with amounts.
const savedSales = ['Center code', 'Center name', 'Student code', 'Student name', 'Order code', 'E-invoice', 'Payment date', 'Status', 'Create by', 'Product code', 'Product name', 'Quantity', 'Price', 'Amount', 'Payment method'];
export const savedRetail = rows => {
  const lines = rows.map(({center, date, order, invoice = '', code = 'B0001', amount, method = ''}) => ({center, date, order, invoice, code, amount, method}));
  return sheet('Report', [['RT.01 - Book/Gift/PT Fee Report'], [], ['Date', '10/01/2026 - 10/31/2026'], ['Center', 'HN5.NVL, TH01.TPU'], [],
    ['Product code', 'Product name', 'Beginning balance', 'Delivered this period', 'Others', 'Ending balance', 'Total price', 'Total amount delivery this period'], ['B0001', 'Sách A', 10, 1, 0, 9, 0, 0], [], [],
    ['Center code', 'Center name', 'Student code', 'Student name', 'Order code', 'E-invoice', 'Status', 'Payment date', 'Create by', 'Product name', 'Payment method'],
    ...lines.map(row => [row.center, 'Tên center', 'HV1', 'Học viên', row.order, row.invoice, 'Paid', row.date, 'Nhân viên', 'Sách A', row.method]), [], [], savedSales,
    ...lines.map(row => [row.center, 'Tên center', 'HV1', 'Học viên', row.order, row.invoice, row.date, 'Paid', 'Nhân viên', row.code, 'Sách A', 1, row.amount, row.amount, row.method])]);
};
// VNPT's detail report has 13 columns, without the state at the tax office and the buyer's tax code.
const savedBills = ['STT', 'Mẫu số', 'Ký hiệu', 'Số hóa đơn', 'Trạng thái HĐ', 'Ngày hóa đơn', 'Ngày phát hành', 'Tên công ty', 'Tên khách hàng (Tên đơn vị)', 'Tên người mua hàng', 'Tổng tiền trước thuế', 'Tổng tiền thuế', 'Tổng tiền hóa đơn'];
export const savedInvoices = (company, rows) => sheet('Sheet1', [['', '', '', '', 'BÁO CÁO CHI TIẾT HÓA ĐƠN'], ['Mẫu số: 1/001'], ['Từ ngày:01/10/2026           Đến ngày 31/10/2026'], [], [], savedBills,
  ...rows.map(([series, number, date, total, status = 'Hóa đơn gốc'], index) => [index + 1, '1/001', series, String(number).padStart(8, '0'), status, date, date + ' 21:27:22', company, '', 'Học viên ' + number, total, 0, total])]);

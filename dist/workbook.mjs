import sax from './vendor/sax.mjs';
import {amount, clean, code, dateOf, dimension, header, periodOf, sideOf, upper} from './domain.mjs';
import {hubReportColumns, hubReports, isHubReportRow} from './hub-protocol.mjs';

const aliases = Object.fromEntries(Object.entries({
  ref: ['REFERENCE', 'Transaction Reference', 'Trans Reference', 'TrnRef', 'Mã chứng từ', 'Mã chứng từ JV', 'Mã BR', 'BR'],
  period: ['Period', 'Period (YYYY/PPP)', 'Accounting Period', 'Kỳ', 'Kỳ kế toán', 'Prd'],
  date: ['T_DATE', 'Transaction Date', 'TransDate (DDMMYYYY)', 'TrnDte', 'Ngày giao dịch', 'Ngày thu'],
  account: ['ACCOUNT_CODE', 'Account Code', 'AccCde', 'TK', 'Tài khoản'],
  mappedAccount: ['ACC CODE', 'TK 131'],
  desc: ['MAIN_DESC', 'Description', 'Main Description', 'Diễn giải'],
  vnDesc1: ['VN_DESC1'],
  invoice: ['VN_DESC2', 'Mã hóa đơn', 'Invoice Code', 'Mã HĐ'],
  invoiceNo: ['VAT Invoice No.', 'Invoice Number', 'Invoice No', 'Số hóa đơn', 'Số HĐ'],
  invoiceDate: ['Invoice Date', 'Ngày hóa đơn', 'Ngày HĐ', 'Ngày xuất hóa đơn'],
  link: ['VN_DESC3', 'Mã BR liên kết', 'BR liên kết'],
  side: ['D_C', 'Debit/Credit', 'D/C', 'DC', 'Nợ/Có'],
  journal: ['JOURNAL_TYPE', 'Journal Type', 'JnlTyp', 'Loại nhật ký'],
  money: ['BASE_AMOUNT', 'Base Amount', 'BseAmt', 'Số tiền', 'Tổng tiền', 'Thành tiền'],
  course: ['COURSE', 'CRM Course', 'Khóa học'],
  l06: ['L06', 'L6'],
  center: ['L07', 'L7', 'Center', 'Mã trung tâm', 'Trung tâm', 'TC0'],
  category: ['L08', 'L8', 'TC1'],
  region: ['L10', 'BU', 'Business Unit', 'Region', 'Main layout'],
  crm: ['CRM Transaction Type', 'CRM Type', 'Loại giao dịch CRM'],
  jn: ['Journal Number', 'JN', 'JnlNo', 'Số JN'],
  line: ['Journal Line Number', 'JLN', 'JnlLn'],
  method: ['Method', 'Phương thức'],
  phase: ['Nhóm', 'Giai đoạn']
}).map(([field, names]) => [field, names.map(header)]));

const headerFields = {
  pml: ['ref', 'money', 'center', 'category', 'side', 'journal'],
  gl: ['ref', 'date', 'account', 'money', 'center', 'side', 'journal'],
  cr: ['money'],
  opening: ['account', 'money', 'center'],
  closing: ['account', 'money', 'center'],
  balance: ['account', 'money', 'invoiceNo'],
  jv: ['period', 'phase', 'ref', 'jn'],
  roster: []
};

const label = {pml: 'PML', gl: 'RUN112', cr: 'CR01', opening: 'Revert', closing: 'Tiền đang chuyển', balance: 'Tổng hợp', jv: 'Đối chiếu JV', roster: 'Final'};
const scanLimit = 45;

function detectHeader(row, kind) {
  const heads = row.map(header);
  const fields = Object.fromEntries(Object.entries(aliases).map(([field, names]) => [field, heads.findIndex(h => names.includes(h))]));
  const has = field => fields[field] >= 0;
  if (!headerFields[kind].every(has)) return null;
  if (kind === 'cr' && !((has('ref') && (has('side') || has('invoiceDate'))) || has('invoiceNo'))) return null;
  if (['pml', 'cr'].includes(kind) && !['date', 'period', 'invoiceDate', 'ref'].some(has)) return null;
  if (kind === 'pml' && !has('date') && !has('period')) return null;
  if (kind === 'gl' && fields.jn < 0 && fields.line === 1) fields.jn = 0;
  return fields;
}

function monthFromSheet(name) {
  const match = clean(name).match(/(\d{1,2}[./-]\d{2,4})$/);
  return match ? periodOf(match[1]) : '';
}

class Collector {
  constructor(kind, name, excel1904 = false, monthFirst = false) {
    this.kind = kind;
    this.name = name;
    this.excel1904 = excel1904;
    this.monthFirst = monthFirst;
    this.rows = [];
    this.fields = null;
    this.meta = {period: '', bu: '', sheetPeriod: monthFromSheet(name), errors: 0, skipped: 0, missingPeriod: 0};
    this.roster = new Set();
  }

  take(row, rowNo) {
    if (this.kind === 'roster') {
      const match = dimension(row[0]);
      if (/^[A-Z0-9]+\.[A-Z0-9]{2,6}$/.test(match)) this.roster.add(match);
      return;
    }
    if (!this.fields) {
      if (rowNo > scanLimit) return;
      const key = header(row[0]);
      if (['perriod', 'period', 'ky'].includes(key)) this.meta.period ||= periodOf(row[1]);
      if (key === 'bu' && clean(row[1])) this.meta.bu = code(row[1]);
      this.fields = detectHeader(row, this.kind);
      if (this.fields) this.meta.headerRow = rowNo;
      return;
    }
    const get = field => row[this.fields[field]];
    const {kind, meta} = this;
    const ref = dimension(get('ref'));
    const account = dimension(get('account'));
    const center = dimension(get('center'));
    const jn = dimension(get('jn'));
    if (kind === 'jv') {
      const phase = header(get('phase'));
      const period = periodOf(get('period'));
      if (period && ['mo', 'cuoi'].includes(phase) && (/^JV[A-Z0-9]+$/.test(ref) || /^\d+$/.test(jn))) this.rows.push({ref, jn, phase, period, row: rowNo, sheet: this.name});
      return;
    }
    const rawInvoice = clean(get('invoice'));
    const invoiceNo = dimension(get('invoiceNo'));
    if (!ref && !account && !invoiceNo && !rawInvoice) return;
    const value = amount(get('money'));
    if (value === null) {
      this.meta.skipped++;
      if (clean(get('money'))) this.meta.errors++;
      return;
    }
    const declaredPeriod = periodOf(get('period'));
    let date = dateOf(get('date'), this.monthFirst, this.excel1904);
    const expectedPeriod = declaredPeriod || meta.period;
    if (expectedPeriod && date.slice(0, 7) !== expectedPeriod) {
      const alternative = dateOf(get('date'), !this.monthFirst, this.excel1904);
      if (alternative.slice(0, 7) === expectedPeriod) date = alternative;
    }
    const invoiceDate = dateOf(get('invoiceDate'), this.monthFirst, this.excel1904);
    const period = declaredPeriod || (date || invoiceDate).slice(0, 7) || meta.period;
    if (!period && !['balance', 'opening', 'closing', 'cr'].includes(kind)) this.meta.missingPeriod++;
    this.rows.push({
      ref, account, center, jn, line: dimension(get('line')), value,
      date, period, invoiceDate, invoiceNo, rawInvoice, link: clean(get('link')), marker: header(get('invoiceDate')),
      mappedAccount: dimension(get('mappedAccount')), desc: clean(get('desc')), vnDesc1: clean(get('vnDesc1')),
      side: sideOf(get('side'), value, kind), journal: dimension(get('journal')),
      crm: dimension(get('crm')), course: dimension(get('course')), l06: dimension(get('l06')), category: dimension(get('category')),
      region: dimension(get('region')), method: clean(get('method')), row: rowNo, sheet: this.name
    });
  }

  result(fileName) {
    if (this.kind === 'roster') return this.roster.size ? {fileName, sheet: this.name, centers: [...this.roster]} : null;
    if (!this.fields) return null;
    return {fileName, sheet: this.name, rows: this.rows, meta: this.meta};
  }
}

export function readHubReport({report, region, total, rows}, period) {
  const kind = hubReports[report];
  if (!Object.hasOwn(hubReports, report) || !['AHN', 'ATH'].includes(region) ||
      !Array.isArray(rows) || rows.length !== total) throw Error('Báo cáo Hub thiếu dữ liệu theo kỳ và BU đã chọn.');
  const sheet = report + ' ' + region;
  const collector = new Collector(kind, sheet);
  collector.meta.period = period;
  collector.meta.bu = region;
  collector.take(hubReportColumns(report), 1);
  for (const [index, row] of rows.entries()) {
    if (!isHubReportRow(report, row)) throw Error('Hub trả thiếu cột trên ' + sheet + '.');
    collector.take(row, index + 2);
  }
  if (collector.rows.length !== total) {
    throw Error(sheet + ' có ' + (total - collector.rows.length) + ' dòng thiếu mã chứng từ hoặc số tiền hợp lệ.');
  }
  const source = collector.result('Hub trực tiếp');
  for (const row of source.rows) {
    if (!['AHN', 'ATH'].includes(row.region)) row.region = region;
    row.hubRegion = region;
    row.hubPeriod = period;
    row.sourceFile = 'Apollo Hub';
  }
  return source;
}

const decoder = new TextDecoder();
const signature = {end: 0x06054b50, central: 0x02014b50, file: 0x04034b50};

function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.byteLength - 22;
  while (end >= Math.max(0, bytes.byteLength - 65557) &&
    (view.getUint32(end, true) !== signature.end || end + 22 + view.getUint16(end + 20, true) !== bytes.byteLength)) end--;
  if (end < Math.max(0, bytes.byteLength - 65557)) throw Error('Tệp bảng tính bị lỗi hoặc đang được bảo vệ bằng mật khẩu.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== signature.central) throw Error('Không đọc được danh sách sheet trong tệp.');
    const nameSize = view.getUint16(at + 28, true);
    const extraSize = view.getUint16(at + 30, true);
    const commentSize = view.getUint16(at + 32, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameSize));
    entries.set(name, {
      method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true),
      expanded: view.getUint32(at + 24, true), offset: view.getUint32(at + 42, true)
    });
    at += 46 + nameSize + extraSize + commentSize;
  }
  return {
    has: name => entries.has(name),
    stream(name) {
      const entry = entries.get(name);
      if (!entry || view.getUint32(entry.offset, true) !== signature.file) throw Error('Không tìm thấy thành phần bảng tính ' + name);
      const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
      if (entry.expanded > 768 * 1024 * 1024 || start + entry.size > bytes.byteLength) throw Error('Sheet vượt quá dung lượng xử lý.');
      const stream = new Blob([bytes.subarray(start, start + entry.size)]).stream();
      if (entry.method === 0) return stream;
      if (entry.method !== 8) throw Error('Định dạng nén của tệp chưa được hỗ trợ.');
      return stream.pipeThrough(new DecompressionStream('deflate-raw'));
    }
  };
}

async function xml(stream, handlers, stop = () => false) {
  const parser = sax.parser(true, {position: false, strictEntities: true});
  parser.onopentag = handlers.open;
  parser.onclosetag = handlers.close;
  parser.ontext = parser.oncdata = handlers.text;
  parser.ondoctype = () => { throw Error('Tệp chứa cấu trúc XML không hỗ trợ.'); };
  parser.onerror = error => { throw error; };
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  try {
    while (!stop()) {
      const next = await reader.read();
      if (next.done) {
        parser.close();
        return;
      }
      parser.write(next.value);
    }
  } finally {
    await reader.cancel();
  }
}

const local = name => name.split(':').at(-1);

function sheetKind(name) {
  const key = header(name);
  if (key === 'pml' || key === 'hubdauvao' || key === 'cashtobank' || key === 'hubpml') return 'pml';
  if (key === 'run112' || key === 'glrun112') return 'gl';
  if (['cr01', 'cro01', 'invoicedetail', 'hoadon'].includes(key)) return 'cr';
  if (key === 'final') return 'roster';
  if (key.startsWith('revert')) return 'opening';
  if (key.startsWith('tiendangchuyen')) return 'closing';
  if (key === 'tonghop') return 'balance';
  if (key === 'doichieujv') return 'jv';
  return '';
}

function targets(names, wanted) {
  if (wanted === 'all') return names.flatMap(name => sheetKind(name) ? [{name, kind: sheetKind(name)}] : []);
  const matches = names.filter(name => sheetKind(name) === wanted);
  return (matches.length ? matches : names.filter(name => !sheetKind(name))).map(name => ({name, kind: wanted}));
}

function put(result, kind, found) {
  if (!found) return;
  if (kind === 'opening' || kind === 'closing') {
    (result[kind] ||= []).push(found);
  } else if (!result[kind] || (found.rows?.length ?? 0) > (result[kind].rows?.length ?? 0)) {
    result[kind] = found;
  }
}

function columnIndex(reference) {
  let value = 0;
  for (const char of reference) {
    const letter = char.charCodeAt(0) - 64;
    if (letter < 1 || letter > 26) break;
    value = value * 26 + letter;
  }
  return value ? value - 1 : 0;
}

async function xlsxSheet(zip, path, collector, strings) {
  let row, rowNo = 0, col, type, target = '', raw = '', inline = '', nextCol = 0;
  await xml(zip.stream(path), {
    open(node) {
      const {attributes: a} = node;
      switch (local(node.name)) {
        case 'row': row = []; rowNo = Number(a.r) || rowNo + 1; nextCol = 0; break;
        case 'c':
          if (!row) break;
          col = a.r ? columnIndex(a.r) : nextCol;
          nextCol = col + 1;
          type = a.t; raw = ''; inline = '';
          break;
        case 'v': target = 'value'; break;
        case 't': if (type === 'inlineStr') target = 'inline'; break;
      }
    },
    close(name) {
      switch (local(name)) {
        case 'v': case 't': target = ''; break;
        case 'c':
          if (!row || col >= 256) break;
          if (type === 's' && raw !== '') row[col] = strings[Number(raw)] ?? '';
          else if (type === 'inlineStr') row[col] = inline;
          else if (type !== 'e' && raw !== '') row[col] = type === 'str' || type === 'd' || type === 'b' ? raw : Number(raw);
          break;
        case 'row': collector.take(row, rowNo); row = null; break;
      }
    },
    text(value) {
      if (target === 'value') raw += value;
      if (target === 'inline') inline += value;
    }
  }, () => collector.kind !== 'roster' && rowNo > scanLimit && !collector.fields);
}

async function readXlsx(zip, wanted, fileName, progress) {
  const sheets = new Map();
  const rels = new Map();
  const strings = [];
  let excel1904 = false;
  await xml(zip.stream('xl/workbook.xml'), {open(node) {
    if (local(node.name) === 'workbookPr') excel1904 = ['1', 'true'].includes(node.attributes.date1904);
    if (local(node.name) === 'sheet') sheets.set(node.attributes.name, node.attributes['r:id']);
  }});
  await xml(zip.stream('xl/_rels/workbook.xml.rels'), {open(node) {
    if (local(node.name) !== 'Relationship') return;
    const {Id, Target, TargetMode} = node.attributes;
    if (TargetMode !== 'External') rels.set(Id, Target.startsWith('/') ? Target.slice(1) : 'xl/' + Target);
  }});
  if (zip.has('xl/sharedStrings.xml')) {
    let entry = '', inText = false, phonetic = false;
    await xml(zip.stream('xl/sharedStrings.xml'), {
      open(node) {
        const name = local(node.name);
        if (name === 'si') entry = '';
        if (name === 'rPh') phonetic = true;
        if (name === 't') inText = !phonetic;
      },
      close(name) {
        name = local(name);
        if (name === 'rPh') phonetic = false;
        if (name === 't') inText = false;
        if (name === 'si') strings.push(entry);
      },
      text(value) { if (inText) entry += value; }
    });
  }
  const result = {};
  for (const {name, kind} of targets([...sheets.keys()], wanted)) {
    const path = rels.get(sheets.get(name));
    if (!path || !zip.has(path)) continue;
    progress(name);
    const collector = new Collector(kind, name, excel1904);
    await xlsxSheet(zip, path, collector, strings);
    put(result, kind, collector.result(fileName));
    if (wanted !== 'all' && result[kind] && !Array.isArray(result[kind])) break;
  }
  return result;
}

async function readOds(zip, wanted, fileName, progress) {
  const result = {};
  let collector, tableDepth = 0, row, rowNo = 0, repeatRows = 1, cell, col = 0, inText = false, skipTable = false;
  let name = '', kind = '';
  await xml(zip.stream('content.xml'), {
    open(node) {
      const a = node.attributes;
      switch (node.name) {
        case 'table:table':
          tableDepth++;
          if (tableDepth !== 1) break;
          name = a['table:name'] || '';
          kind = sheetKind(name);
          skipTable = wanted === 'all' ? !kind : (kind && kind !== wanted) || Boolean(result[wanted] && !Array.isArray(result[wanted]));
          collector = skipTable ? null : new Collector(wanted === 'all' ? kind : wanted, name, false, true);
          rowNo = 0;
          if (collector) progress(name);
          break;
        case 'table:table-row':
          if (!collector || tableDepth !== 1) break;
          repeatRows = Number(a['table:number-rows-repeated']) || 1;
          row = [];
          col = 0;
          break;
        case 'table:table-cell': case 'table:covered-table-cell':
          if (!row || tableDepth !== 1) break;
          cell = {value: a['office:date-value'] ?? a['office:string-value'] ?? (a['office:value'] === undefined ? '' : Number(a['office:value'])), text: '', repeat: Number(a['table:number-columns-repeated']) || 1};
          break;
        case 'text:p':
          if (cell) {
            if (cell.text) cell.text += ' ';
            inText = true;
          }
          break;
        case 'text:s': if (cell && inText) cell.text += ' '.repeat(Math.min(Number(a['text:c']) || 1, 200)); break;
      }
    },
    close(tag) {
      switch (tag) {
        case 'text:p': inText = false; break;
        case 'table:table-cell': case 'table:covered-table-cell':
          if (!cell || tableDepth !== 1) break;
          if (cell.value !== '' || cell.text) {
            for (let i = col; i < Math.min(256, col + cell.repeat); i++) row[i] = cell.value !== '' ? cell.value : cell.text;
          }
          col += cell.repeat;
          cell = null;
          break;
        case 'table:table-row':
          if (row && tableDepth === 1) {
            if (row.length) {
              const previous = collector.rows.length;
              collector.take(row, rowNo + 1);
              if (collector.rows.length > previous && repeatRows > 100000) throw Error('Tệp ODS có hơn 100.000 dòng dữ liệu lặp.');
              if (collector.rows.length > previous || rowNo < scanLimit) {
                const repeats = collector.rows.length > previous ? repeatRows : Math.min(repeatRows, scanLimit - rowNo);
                for (let i = 2; i <= repeats; i++) collector.take(row, rowNo + i);
              }
            }
            rowNo += repeatRows;
            row = null;
          }
          break;
        case 'table:table':
          if (tableDepth === 1 && collector) put(result, collector.kind, collector.result(fileName));
          if (tableDepth === 1) collector = null;
          tableDepth--;
          break;
      }
    },
    text(value) { if (inText && cell) cell.text += value; }
  }, () => wanted !== 'all' && Boolean(result[wanted] && !Array.isArray(result[wanted])));
  return result;
}

function readCsv(text, wanted, fileName) {
  const lines = text.split(/\r?\n/, scanLimit);
  const delimiters = ['\t', ';', ','];
  let delimiter = ',';
  let best = 0;
  for (const line of lines) {
    for (const candidate of delimiters) {
      const fields = line.split(candidate).map(value => value.replace(/^"|"$/g, ''));
      const hasHeaders = (wanted === 'all' ? ['pml', 'gl', 'cr'] : [wanted]).some(kind => detectHeader(fields, kind));
      const count = (line.replace(/"(?:""|[^"])*"/g, '').split(candidate).length - 1) + (hasHeaders ? 10000 : 0);
      if (count > best) { best = count; delimiter = candidate; }
    }
  }
  const kinds = wanted === 'all' ? ['gl', 'pml', 'cr'] : [wanted];
  const collectors = kinds.map(kind => new Collector(kind, fileName));
  let row = [], field = '', quoted = false, rowNo = 0;
  function finishRow() {
    row.push(field);
    rowNo++;
    for (const collector of collectors) collector.take(row, rowNo);
    field = ''; row = [];
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && (quoted || field === '')) {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (quoted) field += char;
    else if (char === delimiter) { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      finishRow();
    } else field += char;
  }
  if (quoted) throw Error('Tệp CSV có ô văn bản chưa đóng dấu ngoặc kép.');
  if (row.length || field) finishRow();
  const found = collectors.find(collector => collector.kind === 'gl' && collector.fields) ??
    collectors.find(collector => collector.kind === 'cr' && collector.fields &&
      collector.rows.some(row => row.journal === 'CR01') && !collector.rows.some(row => row.journal === 'CTB')) ??
    collectors.find(collector => collector.fields);
  if (!found) return {};
  const result = {};
  put(result, found.kind, found.result(fileName));
  return result;
}

export async function readWorkbook(file, wanted = 'all', progress = () => {}) {
  if (file.size > 100 * 1024 * 1024) throw Error('Tệp vượt quá 100 MB. Hãy xuất riêng các sheet nguồn.');
  const extension = file.name.split('.').at(-1)?.toLowerCase();
  let result;
  if (['csv', 'tsv', 'txt'].includes(extension)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let content;
    if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
      content = new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes);
    } else content = decoder.decode(bytes);
    result = readCsv(content, wanted, file.name);
  } else if (['xlsx', 'xlsm', 'ods'].includes(extension)) {
    const zip = zipEntries(new Uint8Array(await file.arrayBuffer()));
    result = zip.has('xl/workbook.xml') ? await readXlsx(zip, wanted, file.name, progress)
      : await readOds(zip, wanted, file.name, progress);
  } else throw Error('Chọn tệp .xlsx, .xlsm, .ods, .csv hoặc .tsv.');
  const usable = ['pml', 'gl', 'cr', 'opening', 'closing', 'balance', 'jv'].some(kind => Boolean(result[kind]));
  if (!usable) {
    const expected = wanted === 'all' ? 'PML, RUN112 hoặc CR01' : label[wanted];
    throw Error('Không tìm thấy tiêu đề hợp lệ cho ' + expected + '. Hãy kiểm tra sheet và tên cột của tệp.');
  }
  return result;
}

import sax from './vendor/sax.mjs';
import {clean, words} from './domain.mjs';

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
    names: [...entries.keys()],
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
// Excel files write a character that XML cannot hold as _x000D_.
const unescaped = text => text.replace(/_x([0-9a-f]{4})_/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
const wantedSheets = new Set(['pml', 'retail', 'hd', 'ctb', 'run112', 'pml data']);
const blank = value => value === undefined || value === null || (typeof value === 'string' && !clean(value));

// A reconciliation workbook also holds its own reports. Only its source sheets are read.
function sheetsToRead(names) {
  return names.some(name => words(name) === 'pml data') ? names.filter(name => wantedSheets.has(words(name))) : names;
}

function collector(name) {
  const rows = [];
  return {name, rows, take(cells, no) { if (cells.some(value => !blank(value))) rows.push({no, cells}); }};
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

async function xlsxSheet(zip, path, sheet, strings) {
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
          else if (type === 'inlineStr') row[col] = unescaped(inline);
          else if (type !== 'e' && raw !== '') row[col] = type === 'str' ? unescaped(raw) : ['d', 'b'].includes(type) ? raw : Number(raw);
          break;
        case 'row': sheet.take(row, rowNo); row = null; break;
      }
    },
    text(value) {
      if (target === 'value') raw += value;
      if (target === 'inline') inline += value;
    }
  });
}

async function readXlsx(zip, progress) {
  const names = new Map();
  const rels = new Map();
  const strings = [];
  let macDates = false;
  await xml(zip.stream('xl/workbook.xml'), {open(node) {
    if (local(node.name) === 'workbookPr' && ['1', 'true'].includes(node.attributes.date1904)) macDates = true;
    if (local(node.name) === 'sheet') names.set(node.attributes.name, node.attributes['r:id']);
  }});
  if (macDates) throw Error('File dùng lịch ngày 1904. Lưu lại bằng Excel với lịch 1900 rồi nạp.');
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
        if (name === 'si') strings.push(unescaped(entry));
      },
      text(value) { if (inText) entry += value; }
    });
  }
  const sheets = [];
  for (const name of sheetsToRead([...names.keys()])) {
    const path = rels.get(names.get(name));
    if (!path || !zip.has(path) || !path.includes('worksheets/')) continue;
    progress(name);
    const sheet = collector(name);
    await xlsxSheet(zip, path, sheet, strings);
    sheets.push({name, rows: sheet.rows});
  }
  return sheets;
}

function readCsv(text, name) {
  const sample = text.split(/\r?\n/, 40).map(line => line.replace(/"(?:""|[^"])*"/g, ''));
  const delimiter = ['\t', ';', ','].map(mark => [mark, Math.max(...sample.map(line => line.split(mark).length))])
    .reduce((best, item) => item[1] > best[1] ? item : best)[0];
  const sheet = collector(name);
  let row = [], field = '', quoted = false, rowNo = 0;
  function finishRow() {
    row.push(field);
    sheet.take(row, ++rowNo);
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
  return [{name, rows: sheet.rows}];
}

export async function readSheets(file, progress = () => {}) {
  if (file.size > 100 * 1024 * 1024) throw Error('Tệp vượt quá 100 MB. Hãy xuất riêng từng báo cáo.');
  const extension = file.name.split('.').at(-1)?.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (['csv', 'tsv', 'txt'].includes(extension)) {
    const wide = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    const content = wide ? new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes) : decoder.decode(bytes);
    return readCsv(content, file.name);
  }
  if (!['xlsx', 'xlsm', 'zip'].includes(extension)) throw Error('Chọn tệp .xlsx, .xlsm, .csv hoặc .tsv.');
  let zip = zipEntries(bytes);
  if (extension === 'zip') {
    // The invoice tool packs its list next to the XML files, and names what it could not fetch.
    if (/_mot-phan\.zip$/i.test(file.name) || zip.has('HD-chua-tai-duoc.txt')) {
      throw Error('File ZIP này chưa đủ hóa đơn: công cụ dừng giữa chừng hoặc có hóa đơn chưa tải được. Chạy lại công cụ cho đủ rồi nạp lại.');
    }
    const list = zip.names.find(name => /^[^/]+\.xlsx$/i.test(name));
    if (!list) throw Error('File ZIP không có bảng kê Excel. Trên công cụ tải hóa đơn, tick "Bảng kê Excel" rồi tải lại.');
    zip = zipEntries(new Uint8Array(await new Response(zip.stream(list)).arrayBuffer()));
  }
  if (!zip.has('xl/workbook.xml')) throw Error('Tệp này không phải workbook Excel.');
  return readXlsx(zip, progress);
}

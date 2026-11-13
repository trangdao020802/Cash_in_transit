import * as zipModule from './vendor/jszip.min.js';

const sheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const documentRelations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelations = 'http://schemas.openxmlformats.org/package/2006/relationships';
const contentTypes = 'http://schemas.openxmlformats.org/package/2006/content-types';
const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const shades = {teal: 2, blue: 3, purple: 4, center: 5};
const xml = value => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&apos;');

function cellRef(column, row) {
  let letters = '';
  for (let index = column + 1; index > 0; index = Math.floor((index - 1) / 26)) {
    letters = String.fromCharCode(65 + (index - 1) % 26) + letters;
  }
  return letters + row;
}

function cellXml(ref, value, style = 0) {
  const cell = '<c r="' + ref + '" s="' + style + '"';
  if (typeof value === 'number') return cell + '><v>' + value + '</v></c>';
  return cell + ' t="inlineStr"><is><t xml:space="preserve">' + xml(String(value ?? '—').slice(0, 32767)) + '</t></is></c>';
}

function dataCell(value, kind, total) {
  if (kind === 'money' && Number.isFinite(value)) {
    const style = value % 100 ? (total ? 12 : 11) : (total ? 10 : 7);
    return {value: value / 100, style};
  }
  if (kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) {
    return {value: Date.parse(value + 'T00:00:00Z') / 86400000 + 25569, style: 8};
  }
  return {value: value === '' || value == null ? '—' : value, style: total ? 9 : kind === 'money' ? 7 : 0};
}

function worksheetXml(sheet, notes) {
  const {columns, rows, groups, headers = [], freezeColumns = 0} = sheet;
  if (!columns.length || rows.length + headers.length + (groups ? 2 : 1) > 1048576) {
    throw Error('Bảng vượt giới hạn số dòng của Excel.');
  }
  const output = [];
  const merges = [];
  let row = 1;
  let headerStyles = columns.map(() => 1);
  function appendHeader(values) {
    const cells = values.map((value, index) => cellXml(cellRef(index, row), value, headerStyles[index]));
    output.push('<row r="' + row + '" ht="' + (groups ? 31 : 27) + '" customHeight="1">' + cells.join('') + '</row>');
    row++;
  }
  if (groups) {
    const labels = ['L07'];
    headerStyles = [shades.center];
    for (const {label, shade, count} of groups) {
      const first = labels.length;
      if (count > 1) merges.push(cellRef(first, row) + ':' + cellRef(first + count - 1, row));
      labels.push(label, ...Array(count - 1).fill(''));
      headerStyles.push(...Array(count).fill(shades[shade] ?? 1));
    }
    appendHeader(labels);
  }
  appendHeader(columns.map(column => column.label));
  for (const header of headers) appendHeader(header);
  const firstDataRow = row;
  const widths = columns.map((column, index) => Math.max(14, column.width ?? 0,
    ...[column.label, ...headers.map(header => header[index])].map(value => String(value ?? '').length + 5)));
  for (const values of rows) {
    let lines = 1;
    const cells = values.map((entry, index) => {
      if (sheet.mergedRows && entry === null) return '';
      const {value, span, source} = entry && typeof entry === 'object' ? entry : {value: entry, span: 1};
      const ref = cellRef(index, row);
      if (span > 1) merges.push(ref + ':' + cellRef(index, row + span - 1));
      if (source) notes.push({ref, source, row: row - 1, column: index});
      const data = dataCell(value, columns[index].kind, sheet.total && row === firstDataRow);
      if (typeof data.value === 'string' && span <= 1) {
        const wrapped = data.value.split('\n').reduce((count, line) => count + Math.max(1, Math.ceil(line.length / widths[index])), 0);
        lines = Math.max(lines, wrapped);
      }
      return cellXml(ref, data.value, data.style);
    });
    output.push('<row r="' + row + '" ht="' + Math.min(144, 7 + lines * 14) + '" customHeight="1">' + cells.join('') + '</row>');
    row++;
  }
  const lastCell = cellRef(columns.length - 1, row - 1);
  const pane = freezeColumns ? 'bottomRight' : 'bottomLeft';
  const firstCell = cellRef(freezeColumns, firstDataRow);
  return declaration + '<worksheet xmlns="' + sheetNamespace + '"><dimension ref="A1:' + lastCell + '"/>' +
    '<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ' +
    (freezeColumns ? 'xSplit="' + freezeColumns + '" ' : '') + 'ySplit="' + (firstDataRow - 1) + '" topLeftCell="' +
    firstCell + '" activePane="' + pane + '" state="frozen"/><selection pane="' + pane + '" activeCell="' +
    firstCell + '" sqref="' + firstCell + '"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="21"/><cols>' +
    widths.map((width, index) => '<col min="' + (index + 1) + '" max="' + (index + 1) + '" width="' + width + '" customWidth="1"/>').join('') +
    '</cols><sheetData>' + output.join('') + '</sheetData>' +
    (sheet.filter && rows.length && !merges.length ? '<autoFilter ref="A1:' + lastCell + '"/>' : '') +
    (merges.length ? '<mergeCells count="' + merges.length + '">' +
      merges.map(ref => '<mergeCell ref="' + ref + '"/>').join('') + '</mergeCells>' : '') +
    (notes.length ? '<legacyDrawing xmlns:r="' + documentRelations + '" r:id="rId2"/>' : '') + '</worksheet>';
}

function noteDrawing(notes) {
  return '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" ' +
    'xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/>' +
    '</o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe">' +
    '<v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>' +
    notes.map(({row, column}, index) => '<v:shape id="_x0000_s' + (1025 + index) + '" type="#_x0000_t202" ' +
      'style="position:absolute;width:185pt;height:40pt;visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto">' +
      '<v:textbox/><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:AutoFill>False</x:AutoFill>' +
      '<x:Row>' + row + '</x:Row><x:Column>' + column + '</x:Column></x:ClientData></v:shape>').join('') + '</xml>';
}

function styleXml() {
  const font = (name, size, bold = false) => '<font>' + (bold ? '<b/>' : '') + '<sz val="' + size +
    '"/><color rgb="FF3C2030"/><name val="' + name + '"/></font>';
  const fills = ['F9DFED', 'E3EFE8', 'E3ECF7', 'F0E6EF', 'F2E7D6', 'F0E5D5'];
  const xf = (fontId, fillId = 0, alignment = 'left', numFmtId = 0, wrap = true) =>
    '<xf numFmtId="' + numFmtId + '" fontId="' + fontId + '" fillId="' + fillId +
    '" borderId="1" xfId="0" applyAlignment="1" applyNumberFormat="1"><alignment horizontal="' +
    alignment + '" vertical="center" wrapText="' + Number(wrap) + '"/></xf>';
  const header = fill => xf(1, fill, 'center', 0, false);
  return declaration + '<styleSheet xmlns="' + sheetNamespace + '">' +
    '<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0;[Red]-#,##0;0"/>' +
    '<numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="#,##0.0#;[Red]-#,##0.0#;0"/></numFmts><fonts count="3">' +
    font('Aptos Narrow', 11) + font('Aptos', 11, true) + font('Aptos Narrow', 11, true) + '</fonts><fills count="8">' +
    '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    fills.map(fill => '<fill><patternFill patternType="solid"><fgColor rgb="FF' + fill +
      '"/><bgColor indexed="64"/></patternFill></fill>').join('') + '</fills>' +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left/><right style="thin"><color rgb="FFE0CEBE"/></right><top/><bottom style="thin"><color rgb="FFECE1D3"/></bottom><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="13">' +
    xf(0) + [2, 3, 4, 5, 6].map(header).join('') + xf(0) + xf(0, 0, 'right', 164) + xf(0, 0, 'left', 165) +
    xf(2, 7) + xf(2, 7, 'right', 164) + xf(0, 0, 'right', 166) + xf(2, 7, 'right', 166) +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
}

export async function createWorkbook(sheets) {
  if (!sheets.length) throw Error('Chưa có dữ liệu để xuất Excel.');
  const JSZip = zipModule.default ?? globalThis.JSZip;
  const zip = new JSZip();
  const ids = sheets.map((_, index) => index + 1);
  const relationships = entries => declaration + '<Relationships xmlns="' + packageRelations + '">' +
    entries.map(({id, type, target}) => '<Relationship Id="rId' + id + '" Type="' + documentRelations + '/' +
      type + '" Target="' + target + '"/>').join('') + '</Relationships>';
  const noteSheets = [];
  sheets.forEach((sheet, index) => {
    const id = ids[index];
    const notes = [];
    zip.file('xl/worksheets/sheet' + id + '.xml', worksheetXml(sheet, notes));
    if (!notes.length) return;
    noteSheets.push(id);
    zip.file('xl/worksheets/_rels/sheet' + id + '.xml.rels', relationships([
      {id: 1, type: 'comments', target: '../comments' + id + '.xml'},
      {id: 2, type: 'vmlDrawing', target: '../drawings/notes' + id + '.vml'}
    ]));
    zip.file('xl/comments' + id + '.xml', declaration + '<comments xmlns="' + sheetNamespace +
      '"><authors><author>ZHN</author></authors><commentList>' + notes.map(({ref, source}) =>
        '<comment ref="' + ref + '" authorId="0"><text><t>' + xml(source) + '</t></text></comment>').join('') + '</commentList></comments>');
    zip.file('xl/drawings/notes' + id + '.vml', noteDrawing(notes));
  });
  zip.file('[Content_Types].xml', declaration + '<Types xmlns="' + contentTypes + '">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    (noteSheets.length ? '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' : '') +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    ids.map(id => '<Override PartName="/xl/worksheets/sheet' + id +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
    noteSheets.map(id => '<Override PartName="/xl/comments' + id +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>').join('') + '</Types>');
  zip.file('_rels/.rels', relationships([{id: 1, type: 'officeDocument', target: 'xl/workbook.xml'}]));
  zip.file('xl/workbook.xml', declaration + '<workbook xmlns="' + sheetNamespace + '" xmlns:r="' + documentRelations +
    '"><bookViews><workbookView/></bookViews><sheets>' + sheets.map((sheet, index) =>
      '<sheet name="' + xml(sheet.name) + '" sheetId="' + ids[index] + '" r:id="rId' + ids[index] + '"/>').join('') + '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', relationships([...ids.map(id =>
    ({id, type: 'worksheet', target: 'worksheets/sheet' + id + '.xml'})),
  {id: ids.length + 1, type: 'styles', target: 'styles.xml'}]));
  zip.file('xl/styles.xml', styleXml());
  const bytes = await zip.generateAsync({type: 'uint8array', compression: 'DEFLATE'});
  return new Blob([bytes], {type: mimeType});
}

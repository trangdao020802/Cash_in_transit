import * as zipModule from './vendor/jszip.min.js';

const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packages = 'http://schemas.openxmlformats.org/package/2006/';
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const xml = value => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const formats = {money: '#,##0;[Red](#,##0);"-"', date: 'dd/mm/yyyy', time: 'dd/mm/yyyy hh:mm', invoice: '00000000', month: 'mm/yyyy', text: '@'};

export function columnName(index) {
  let name = '';
  for (let at = index + 1; at > 0; at = Math.floor((at - 1) / 26)) name = String.fromCharCode(65 + (at - 1) % 26) + name;
  return name;
}

class Styles {
  constructor() {
    this.fonts = new Map([['|', 0]]);
    this.fills = new Map([['none', 0], ['gray125', 1]]);
    this.xfs = new Map([['0|0|0||', 0]]);
  }
  index(map, key) {
    if (!map.has(key)) map.set(key, map.size);
    return map.get(key);
  }
  id({bold = false, color = '', fill = '', format = '', align = '', wrap = false} = {}) {
    const font = this.index(this.fonts, (bold ? 'b' : '') + '|' + color);
    const shade = fill ? this.index(this.fills, fill) : 0;
    const number = format ? 164 + Object.keys(formats).indexOf(format) : 0;
    return this.index(this.xfs, [number, font, shade, align, wrap ? 1 : ''].join('|'));
  }
  xml() {
    const fonts = [...this.fonts.keys()].map(key => {
      const [bold, color] = key.split('|');
      return '<font>' + (bold ? '<b/>' : '') + '<sz val="11"/>' + (color ? '<color rgb="FF' + color + '"/>' : '') + '<name val="Aptos Narrow"/></font>';
    });
    const fills = [...this.fills.keys()].map(key => ['none', 'gray125'].includes(key) ? '<fill><patternFill patternType="' + key + '"/></fill>'
      : '<fill><patternFill patternType="solid"><fgColor rgb="FF' + key + '"/><bgColor indexed="64"/></patternFill></fill>');
    const xfs = [...this.xfs.keys()].map(key => {
      const [number, font, fill, align, wrap] = key.split('|');
      return '<xf numFmtId="' + number + '" fontId="' + font + '" fillId="' + fill + '" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1">' +
        '<alignment vertical="center"' + (align ? ' horizontal="' + align + '"' : '') + (wrap ? ' wrapText="1"' : '') + '/></xf>';
    });
    const list = (name, items) => '<' + name + ' count="' + items.length + '">' + items.join('') + '</' + name + '>';
    return declaration + '<styleSheet xmlns="' + main + '">' +
      list('numFmts', Object.values(formats).map((code, index) => '<numFmt numFmtId="' + (164 + index) + '" formatCode="' + xml(code) + '"/>')) +
      list('fonts', fonts) + list('fills', fills) + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' + list('cellXfs', xfs) +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }
}

// A cell is a plain value or {v: value, f: formula without "=", ...style}.
function cellXml(ref, cell, styles) {
  const rich = cell !== null && typeof cell === 'object' ? cell : {v: cell};
  const style = styles.id(rich);
  const value = rich.v;
  const open = '<c r="' + ref + '"' + (style ? ' s="' + style + '"' : '');
  if (rich.f) {
    const text = typeof value === 'string';
    return open + (text ? ' t="str"' : '') + '><f>' + xml(rich.f) + '</f>' + (value === undefined || value === null ? '' : '<v>' + xml(value) + '</v>') + '</c>';
  }
  if (value === undefined || value === null || value === '') return style ? open + '/>' : '';
  if (typeof value === 'number') return open + '><v>' + value + '</v></c>';
  return open + ' t="inlineStr"><is><t xml:space="preserve">' + xml(String(value).slice(0, 32767)) + '</t></is></c>';
}

function sheetXml({rows, widths = [], merges = [], freeze, filter}, styles) {
  const body = rows.map((cells, index) => cells?.length
    ? '<row r="' + (index + 1) + '">' + cells.map((cell, column) => cellXml(columnName(column) + (index + 1), cell, styles)).join('') + '</row>' : '').join('');
  const [top = 0, left = 0] = freeze ?? [];
  const pane = top && left ? 'bottomRight' : top ? 'bottomLeft' : 'topRight';
  return declaration + '<worksheet xmlns="' + main + '"><sheetViews><sheetView workbookViewId="0" showGridLines="0">' +
    (freeze ? '<pane' + (left ? ' xSplit="' + left + '"' : '') + (top ? ' ySplit="' + top + '"' : '') + ' topLeftCell="' + columnName(left) + (top + 1) +
      '" activePane="' + pane + '" state="frozen"/>' : '') + '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>' +
    (widths.length ? '<cols>' + widths.map((width, index) => '<col min="' + (index + 1) + '" max="' + (index + 1) + '" width="' + width + '" customWidth="1"/>').join('') + '</cols>' : '') +
    '<sheetData>' + body + '</sheetData>' + (filter ? '<autoFilter ref="' + filter + '"/>' : '') +
    (merges.length ? '<mergeCells count="' + merges.length + '">' + merges.map(ref => '<mergeCell ref="' + ref + '"/>').join('') + '</mergeCells>' : '') + '</worksheet>';
}

const relations = items => declaration + '<Relationships xmlns="' + packages + 'relationships">' + items.map(([type, target], index) =>
  '<Relationship Id="rId' + (index + 1) + '" Type="' + office + '/' + type + '" Target="' + target + '"/>').join('') + '</Relationships>';

const newZip = () => new (zipModule.default ?? globalThis.JSZip)();

export async function workbook(sheets) {
  const zip = newZip();
  const styles = new Styles();
  const sheetName = name => xml(name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  sheets.forEach((sheet, index) => zip.file('xl/worksheets/sheet' + (index + 1) + '.xml', sheetXml(sheet, styles)));
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  zip.file('[Content_Types].xml', declaration + '<Types xmlns="' + packages + 'content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="' + type + 'sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' + type + 'styles+xml"/>' +
    sheets.map((_, index) => '<Override PartName="/xl/worksheets/sheet' + (index + 1) + '.xml" ContentType="' + type + 'worksheet+xml"/>').join('') + '</Types>');
  zip.file('_rels/.rels', relations([['officeDocument', 'xl/workbook.xml']]));
  zip.file('xl/_rels/workbook.xml.rels', relations([...sheets.map((_, index) => ['worksheet', 'worksheets/sheet' + (index + 1) + '.xml']), ['styles', 'styles.xml']]));
  const filters = sheets.map((sheet, index) => sheet.filter ? '<definedName name="_xlnm._FilterDatabase" localSheetId="' + index + '" hidden="1">\'' +
    sheetName(sheet.name).replaceAll("'", "''") + "'!" + sheet.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2') + '</definedName>' : '').join('');
  zip.file('xl/workbook.xml', declaration + '<workbook xmlns="' + main + '" xmlns:r="' + office + '"><bookViews><workbookView/></bookViews><sheets>' +
    sheets.map((sheet, index) => '<sheet name="' + sheetName(sheet.name) + '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>').join('') + '</sheets>' +
    (filters ? '<definedNames>' + filters + '</definedNames>' : '') + '<calcPr fullCalcOnLoad="1"/></workbook>');
  zip.file('xl/styles.xml', styles.xml());
  return zip.generateAsync({type: 'uint8array', compression: 'DEFLATE'});
}

export async function bundle(files) {
  const zip = newZip();
  for (const {path, bytes} of files) zip.file(path, bytes);
  return zip.generateAsync({type: 'uint8array'});
}

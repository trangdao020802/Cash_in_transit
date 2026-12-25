import {clean, dateText, parseAmount, upper, words} from './domain.mjs';
import {hdColumns, pmlAmounts, pmlColumns, retailColumns} from './sources.mjs';

// Every column as {name, kind, value(row)}; kind is text, date, money or link.
const fromReport = (columns, kinds, names = {}) => columns.map((name, index) => {
  const kind = kinds[index] ?? 'text';
  return {name: names[index] ?? name, kind, value: ({raw}) => kind === 'money' && clean(raw[index]) ? parseAmount(raw[index]) ?? raw[index] : raw[index] ?? ''};
});
const fromFields = list => list.map(([name, field, kind = 'text']) => ({name, kind, value: row => row[field] ?? ''}));

const tables = {
  pml: fromReport(pmlColumns, {4: 'link', 14: 'date', ...Object.fromEntries([...pmlAmounts].map(index => [index, 'money']))}, {4: 'Contract code'}),
  retail: fromReport(retailColumns, {4: 'link', 6: 'date', 11: 'money', 12: 'money', 13: 'money'}),
  hd: fromReport(hdColumns, {5: 'date', 6: 'date', 13: 'money', 14: 'money', 15: 'money'}),
  gl: fromFields([['Dòng', 'no'], ['Transaction Reference', 'ref'], ['Transaction Date', 'date', 'date'], ['Account Code', 'account'], ['Description', 'description'],
    ['Base Amount', 'amount', 'money'], ['L07', 'l07']]),
  ctb: fromFields([['REFERENCE', 'ref'], ['VN_DESC2', 'token'], ['T_DATE', 'date', 'date'], ['D_C', 'side'], ['L07', 'l07'], ['L10', 'business'], ['ACC CODE', 'account']])
};

const number = new Intl.NumberFormat('vi-VN', {maximumFractionDigits: 2});
// An amount can be looked up the way the page shows it or as bare digits.
const searchText = (kind, value) => kind === 'date' ? dateText(value) : kind === 'money' && typeof value === 'number' ? number.format(value) + ' ' + value : value;

// One page of a loaded source, without the columns that hold nothing. `links` maps contract or
// order codes to their Hub addresses; `bare` counts the codes that have none.
export function rawTable({kind, rows}, {query = '', page = 1, size = 50} = {}, links = {}) {
  const columns = tables[kind].filter(column => rows.some(row => clean(column.value(row)) !== ''));
  const wanted = words(query);
  const found = wanted ? rows.filter(row => words(columns.map(({kind: type, value}) => searchText(type, value(row))).join(' ')).includes(wanted)) : rows;
  const at = Math.min(Math.max(1, page), Math.max(1, Math.ceil(found.length / size)));
  const part = found.slice((at - 1) * size, at * size), linked = columns.find(column => column.kind === 'link');
  const codes = list => [...new Set(linked ? list.map(row => clean(linked.value(row))).filter(Boolean) : [])];
  return {
    columns: columns.map(({name, kind: type}) => ({name, kind: type})), rows: part.map(row => columns.map(column => column.value(row))), page: at, size, count: found.length,
    links: Object.fromEntries(codes(part).filter(code => links[upper(code)]).map(code => [code, links[upper(code)]])), bare: codes(rows).filter(code => !links[upper(code)]).length
  };
}

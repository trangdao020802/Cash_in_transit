import {ctbRangeFor, regionOf} from './domain.mjs';

const ledgerColumns = [
  {label: 'REFERENCE', key: 'ref', width: 22}, {label: 'Period', key: 'period'},
  {label: 'T_DATE', key: 'date', kind: 'date'}, {label: 'ACCOUNT_CODE', key: 'account'},
  {label: 'MAIN_DESC', key: 'desc', kind: 'text', width: 38},
  {label: 'VN_DESC1', key: 'vnDesc1', kind: 'text', width: 34},
  {label: 'VN_DESC2', key: 'rawInvoice', width: 28}, {label: 'VN_DESC3', key: 'link', width: 24},
  {label: 'D_C', key: 'side'}, {label: 'JOURNAL_TYPE', key: 'journal'},
  {label: 'BASE_AMOUNT', key: 'value', kind: 'money'}, {label: 'COURSE', key: 'course'},
  {label: 'L07', key: 'center'}, {label: 'L08', key: 'category'}, {label: 'L10', key: 'region'}
];
const reconcileColumns = [
  {label: 'Center code', key: 'center'}, {label: 'Invoice date', key: 'invoiceDate', kind: 'date'},
  {label: 'Transaction date', key: 'transactionDate', kind: 'date'}, {label: 'VAT Invoice No.', key: 'invoiceNo'},
  {label: 'Final payment amount invoice', key: 'value', kind: 'money'}, {label: 'Payment code', key: 'paymentCode', width: 26}
];

export function hubTables(sources, settings, mode) {
  const {period, bu} = settings;
  const inBu = region => bu === 'ALL' || region === bu;
  const range = ctbRangeFor(settings);
  const tables = [];
  for (const [key, name] of [['pml', 'Hub PML'], ['cr', 'CR01']]) {
    const source = sources[key];
    if (!source) continue;
    const hasSnapshot = source.meta.hubScopes?.some(item => item.period === period && inBu(item.region));
    if (!hasSnapshot && mode !== 'demo') continue;
    const records = source.rows.filter(row => (row.hubPeriod || row.period) === period &&
      inBu(row.hubRegion || regionOf(row.center) || row.region) && (row.hubPeriod || mode === 'demo') &&
      (key !== 'pml' || !range || (row.date >= range.fromDate && row.date <= range.toDate)));
    const columns = key === 'pml' ? ledgerColumns : [...ledgerColumns.filter(column => column.key !== 'vnDesc1'), {label: 'L06', key: 'l06'}];
    tables.push({key, name, columns, records});
  }
  const opening = sources.hubOpening?.find(source => source.meta.period === period);
  if (opening) {
    const columns = opening.details ? reconcileColumns : [
      {label: 'Center code', key: 'center'}, {label: 'Số khoản', key: 'count', kind: 'number'},
      {label: 'Số tiền', key: 'value', kind: 'money'}
    ];
    const records = (opening.details ?? opening.rows).filter(row => inBu(regionOf(row.center)));
    tables.push({key: 'hubOpening', name: 'Tiền chuyển kỳ trước', columns, records});
  }
  return tables;
}

export function hubTableRows({columns, records}, start = 0, count = records.length) {
  return records.slice(start, start + count).map(row => columns.map(({key}) => row[key]));
}

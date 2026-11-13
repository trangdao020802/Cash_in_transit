import {amount, clean, dateOf, dimension, priorPeriod} from './domain.mjs';

export const hubOrigin = 'https://hub24.apollo.vn:7777';
export const hubPath = '/SunIntergration/dailyinterface';
export const hubChannel = 'zhn-hub/v1';
export const hubReports = Object.freeze({CashToBank: 'pml', InvoiceDetail: 'cr'});
export const hubColumns = Object.freeze([
  'REFERENCE', 'Period', 'T_DATE', 'ACCOUNT_CODE', 'MAIN_DESC', 'VN_DESC2', 'VN_DESC3',
  'D_C', 'JOURNAL_TYPE', 'BASE_AMOUNT', 'COURSE', 'L07', 'L08', 'L10'
]);
export const hubCtbColumns = Object.freeze([...hubColumns, 'VN_DESC1']);
export const hubCrColumns = Object.freeze([...hubColumns, 'L06']);
export const hubReportColumns = report => report === 'CashToBank' ? hubCtbColumns : hubCrColumns;
export const isHubReportRow = (report, row) => Array.isArray(row) && (row.length === hubColumns.length ||
  row.length === hubReportColumns(report).length);
export const hubPageSize = 100;
export const reconciliationPath = '/report/ReconciliationReport';
export const reconciliationProbeSize = 50;
export const reconciliationDetailVersion = 2;
export const reconciliationColumns = Object.freeze([
  'Center code', 'Invoice date', 'Transaction date', 'VAT Invoice No.', 'Final payment amount invoice', 'Payment code'
]);

export function hubScope(period, bu) {
  if (typeof period !== 'string' || !/^2[01]\d\d-(?:0[1-9]|1[0-2])$/.test(period) ||
      !['ALL', 'AHN', 'ATH'].includes(bu)) throw Error('Chọn kỳ kế toán và BU hợp lệ.');
  return {period, bu, regions: bu === 'ALL' ? ['AHN', 'ATH'] : [bu]};
}

export function monthRange(period) {
  const [year, month] = period.split('-').map(Number);
  return {fromDate: period + '-01', toDate: period + '-' + new Date(Date.UTC(year, month, 0)).getUTCDate()};
}

export function hubParams(period, region, report, page = 1) {
  const {fromDate, toDate} = monthRange(period);
  const params = {fromDate, toDate, sunRegion: region, type: report, p: page, ps: hubPageSize};
  if (report === 'CashToBank') {
    params.reconciledFromDate = fromDate;
    params.reconciledToDate = toDate;
  }
  return params;
}

export function hubViewUrl(period, region, report = 'CashToBank', range) {
  const params = hubParams(period, region, report);
  if (range && report === 'CashToBank') {
    params.fromDate = params.reconciledFromDate = range.fromDate;
    params.toDate = params.reconciledToDate = range.toDate;
  }
  return hubOrigin + hubPath + '?' + new URLSearchParams(params);
}

export function reconciliationUrl(period, page = 1, pageSize = reconciliationProbeSize) {
  const params = new URLSearchParams({...monthRange(priorPeriod(period)), region: 1, ps: pageSize, paymentType: 0});
  if (page > 1) params.set('p', page);
  return hubOrigin + reconciliationPath + '?' + params;
}

export function openingHubRows(rows, period) {
  const previous = priorPeriod(period);
  const details = [];
  for (const [centerCode, issued, received, vat, payment, paymentCode] of rows) {
    const invoiceDate = dateOf(issued);
    const invoiceNo = dimension(vat);
    const transactionDate = dateOf(received);
    if (!invoiceNo || invoiceDate.slice(0, 7) !== previous ||
        (transactionDate && transactionDate.slice(0, 7) < period)) continue;
    const center = dimension(centerCode);
    const value = amount(payment);
    if (!center || value === null) throw Error('Reconciliation Report có dòng chuyển kỳ thiếu mã trung tâm hoặc số tiền.');
    details.push({center, invoiceDate, invoiceNo, transactionDate, value, paymentCode: dimension(paymentCode),
      dateIssue: Boolean(clean(received) && !transactionDate)});
  }
  return details;
}

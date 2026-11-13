import {expected131, invoiceOf, priorPeriod, regionOf} from './domain.mjs';
import {reconciliationDetailVersion} from './hub-protocol.mjs';

export const demoPeriod = '2026-10';

export function demoSources() {
  const pml = [], gl = [], cr = [];
  const centers = ['HN0031.AHG', 'HN0003.HQV', 'HN0034.HTN', 'TH0001.TPU', 'HN0025.LTT', 'HN0033.DAH', 'HN0014.TMI'];
  const cases = [
    [0, 'missing', 18500000], [1, 'delta', 32160000], [3, 'transfer', 13500000],
    [2, 'missing', 4600000], [4, 'hub-only', 9400000], [5, 'gl-only', 7340000],
    [6, 'missing-gl', 24900000], [1, 'event', 315000], [2, 'mapping', 18750000],
    [3, 'match', 46120000], [0, 'match', 86400000], [4, 'match', 52480000],
    [1, 'match', 63500000], [2, 'match', 16420000], [3, 'match', 55720000],
    [4, 'match', 71900000], [6, 'match', 46560000], [5, 'match', 35520000],
    [1, 'match', 32400000], [0, 'match', 18620000], [3, 'match', 21940000],
    [6, 'invoice-only', 15420000]
  ];
  function row(list, sheet, fields) {
    list.push({
      ref: '', account: '', center: '', jn: '', line: '', value: 0, date: '', period: '', invoiceDate: '', invoiceNo: '',
      rawInvoice: '', link: '', mappedAccount: '', desc: '', side: '', journal: '', crm: '', course: '', category: '',
      region: '', row: list.length + (sheet === 'RUN112' ? 8 : 2), sheet, ...fields
    });
  }
  cases.forEach(([index, kind, value], i) => {
    const center = centers[index];
    const region = regionOf(center);
    const tk = expected131(center);
    const date = '2026-10-' + String(31 - i).padStart(2, '0');
    const invoiceDate = kind === 'transfer' ? '2026-09-30' : date;
    const invoice = center.slice(-3) + invoiceDate.slice(8) + invoiceDate.slice(5, 7) + invoiceDate.slice(0, 4) + String(361 + i).padStart(8, '0');
    const ref = 'BRV' + String(2 + index).padStart(2, '0') + '2610' + String(47 - i).padStart(4, '0');
    const base = {center, region, date, period: demoPeriod, category: kind === 'event' ? 'OTHE01' : 'TUIT01',
      course: kind === 'event' ? 'MATERIAL' : 'ATPRI'};
    const hasInvoice = !['missing', 'gl-only', 'event'].includes(kind);
    const hasPml = !['gl-only', 'invoice-only'].includes(kind);
    const hasGlReceipt = !['hub-only', 'invoice-only'].includes(kind);
    const glValue = (value + (kind === 'delta' ? -1260000 : 0)) * 100;
    if (hasPml) for (const side of ['D', 'C']) row(pml, 'PML', {
      ...base, ref, value: value * 100, rawInvoice: hasInvoice ? invoice : '', side, journal: 'CTB',
      desc: kind === 'event' ? 'Thu tiền sự kiện' : 'Thu học phí qua ngân hàng',
      vnDesc1: kind === 'transfer' ? (side === 'D' ? 'Tiền về tài khoản ngân hàng' : 'Đối trừ học phí kỳ trước') : ''
    });
    if (hasGlReceipt) {
      const posted = {...base, ref, journal: 'CTB', jn: String(216061 + i), desc: 'Cash to Bank'};
      if (kind === 'mapping') posted.category = 'OTHE01';
      row(gl, 'RUN112', {...posted, account: '112115', value: glValue, side: 'D', line: '1'});
      row(gl, 'RUN112', {...posted, account: ['missing', 'event'].includes(kind) ? '338801' : tk, value: -glValue, side: 'C', line: '2'});
    }
    if (!hasInvoice) return;
    const invoiced = {...base, ref: invoice, date: invoiceDate, period: invoiceDate.slice(0, 7), desc: 'Hóa đơn học phí'};
    for (const side of ['D', 'C']) row(cr, 'CR01', {...invoiced, value: value * 100, side, journal: 'CR01', link: kind === 'invoice-only' ? '' : ref});
    if (kind === 'missing-gl') return;
    const posting = {...invoiced, journal: 'ZIF', crm: 'CR01', jn: String(216181 + i)};
    row(gl, 'RUN112', {...posting, account: tk, value: value * 100, side: 'D', line: '1'});
    row(gl, 'RUN112', {...posting, account: '338702', value: -value * 100, side: 'C', line: '2'});
  });
  const make = (sheet, rows, bu = '') => ({fileName: sheet + '_mau.xlsx', sheet, rows, meta: {bu, period: demoPeriod, errors: 0, skipped: 0, missingPeriod: 0}});
  const previous = priorPeriod(demoPeriod);
  const transfer = pml.find(row => row.side === 'D' && invoiceOf(row.rawInvoice)?.date.slice(0, 7) === previous);
  const invoice = invoiceOf(transfer.rawInvoice);
  const pendingValue = 240000000;
  const details = [
    {center: 'TH01.TPU', invoiceDate: invoice.date, invoiceNo: invoice.number, transactionDate: transfer.date,
      value: transfer.value, paymentCode: 'DEMO-PAY-01', dateIssue: false},
    {center: 'TH01.TPU', invoiceDate: invoice.date, invoiceNo: '0000397', transactionDate: '',
      value: pendingValue, paymentCode: 'DEMO-PAY-02', dateIssue: false}
  ];
  const hubOpening = [{fileName: 'Hub mẫu', sheet: 'Reconciliation Report', details,
    rows: [{center: 'TH01.TPU', value: transfer.value + pendingValue, count: details.length}],
    meta: {period: demoPeriod, reportPeriod: previous, detailVersion: reconciliationDetailVersion, count: details.length, sourceCount: details.length}}];
  return {pml: make('PML', pml), gl: make('RUN112', gl, 'AHN+ATH'), cr: make('CR01', cr), hubOpening};
}

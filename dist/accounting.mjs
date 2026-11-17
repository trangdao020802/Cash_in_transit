import {add, expected131, single} from './domain.mjs';

function leg(side, account, value, line) {
  const source = line ? [line.sourceFile, line.sheet + ' #' + line.row, line.jn && 'JN ' + line.jn,
    line.line && 'JLN ' + line.line].filter(Boolean).join(' · ') : '';
  return {side, account, value: side === 'C' ? Math.abs(value) : value, date: line?.date || '', source};
}

function ctbLegs(rows, amount, tk131, event) {
  const legs = rows.filter(line => line.side).map(line => leg(line.side,
    line.account || (line.side === 'D' ? '112' : event ? '338801' : line.mappedAccount || tk131), line.value, line));
  if (rows.length && amount != null) {
    if (!legs.some(line => line.side === 'D')) legs.push(leg('D', '112', amount));
    if (!legs.some(line => line.side === 'C')) legs.push(leg('C', event ? '338801' : tk131, amount));
  }
  return legs;
}

function cr01Legs(invoice, prior, tk131) {
  const creditAccount = prior === 'prior' ? '338801' : prior === 'review' ? '' : '338702';
  const legs = [];
  for (const line of invoice.rows) {
    if (!line.side) continue;
    const vat = line.account === '333101' || ['05', '5'].includes(line.l06) ||
      line.crm === 'CR01-TAX' || line.journal === 'CR01-TAX';
    let account = line.account;
    if (line.side === 'D') account ||= line.mappedAccount || tk131;
    else if (vat) account = '333101';
    else if (!account || (prior === 'prior' && ['338702', '338701'].includes(account))) account = creditAccount;
    legs.push(leg(line.side, account, line.value, line));
  }
  if (invoice.gross > 0 && !legs.some(line => line.side === 'D')) legs.push(leg('D', tk131, invoice.gross));
  if (invoice.gross > 0 && creditAccount && !legs.some(line => line.side === 'C')) {
    legs.push(leg('C', creditAccount, invoice.gross));
  }
  return legs;
}

export function checkEntries(row) {
  const {pml = [], receipt = [], hub, invoice, route, manual = [], manualDraft, holdDraft, event} = row.accounting;
  const tk131 = hub?.tk131 || single(pml.map(line => line.mappedAccount)) || expected131(row.center) || invoice?.tk131 || '';
  const entries = [];
  function append(title, origin, lines) {
    if (lines.length) entries.push({title, origin, lines: lines.slice().sort((a, b) => b.side.localeCompare(a.side))});
  }

  function run112(title, rows) {
    const journals = new Map();
    for (const line of rows) {
      if (line.side && line.account) add(journals, line.jn + '|' + line.date, leg(line.side, line.account, line.value, line));
    }
    for (const lines of journals.values()) append(title, 'Đã ghi trên RUN112', lines);
  }

  append('Thu tiền · CTB', 'Định khoản theo Hub PML', ctbLegs(pml, row.pmlAmount, tk131, event));
  run112('Thu tiền · CTB', receipt);
  if (holdDraft) {
    const bank = receipt.filter(line => line.side === 'D' && line.account.startsWith('112'));
    append('Sửa bút toán thu chờ hóa đơn', 'Sửa tay nếu xác nhận chưa xuất hóa đơn', [
      ...bank.map(line => leg('D', line.account, line.value)), leg('C', '338801', row.gl112)
    ]);
  }
  if (hub) append('Ghi nhận hóa đơn · CR01', 'Định khoản theo Hub CR01', cr01Legs(hub, route, tk131));
  run112('Ghi nhận hóa đơn · CR01', invoice?.rows ?? []);
  run112('Điều chỉnh tiền thu kỳ trước', manual);
  if (manualDraft) {
    append('Điều chỉnh tiền thu kỳ trước', manualDraft === 'repair' ? 'Cần kiểm và sửa tay' : 'Cần lập tay', [
      leg('D', '338801', hub.gross), leg('C', tk131, hub.gross)
    ]);
  }
  return entries;
}

export function checkEntriesSheet(rows) {
  return {name: 'Bút toán Nợ Có', freezeColumns: 2, filter: true, columns: [
    {label: 'Chứng từ', width: 28}, {label: 'L07', width: 16}, {label: 'Bút toán', width: 29},
    {label: 'Nguồn / thao tác', width: 39}, {label: 'Vế'}, {label: 'Tài khoản'},
    {label: 'Ngày giao dịch', kind: 'date'}, {label: 'Số tiền (₫)', kind: 'money'}
  ], rows: rows.flatMap(row => checkEntries(row).flatMap(({title, origin, lines}) =>
    lines.map(line => [row.pmlRef || row.glRef || row.glInvoice || row.crInvoice || '', row.center, title, origin,
      line.side === 'D' ? 'Nợ' : 'Có', {value: line.account, source: line.source}, line.date, line.value])))};
}

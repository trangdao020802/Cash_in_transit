import {add, centerIdentity, code, ctbRangeFor, expected131, invoiceLookupKey, invoiceOf, priorPeriod, regionOf, single, unique} from './domain.mjs';

const paid = row => row.journal === 'CTB' || row.crm === 'CTB' || row.journal === 'BR' || row.crm === 'BR' || /^BR[A-Z0-9]/.test(row.ref);
const ctb = row => row.journal === 'CTB' || row.crm === 'CTB' || (!row.journal && !row.crm && /^BR/.test(row.ref));
const invoicePosting = row => ['CR01', 'CR01-TAX', 'ZIF'].includes(row.crm) ||
  (!row.crm && ['CR01', 'CR01-TAX', 'ZIF'].includes(row.journal));
const invoiceTax = row => row.crm === 'CR01-TAX' || row.journal === 'CR01-TAX';
const account = (row, prefix) => row.account.startsWith(prefix);
const crTax = row => account(row, '333101') || invoiceTax(row) || ['05', '5'].includes(row.l06);
const debit = (row, prefix) => row.side === 'D' && account(row, prefix);
const credit = (row, prefix) => row.side === 'C' && account(row, prefix);
const tuition = (row, matched = '') => (row.category || matched) === 'TUIT01';
const creditValue = row => Math.abs(row.value);
const sum = (rows, pick = row => row.value) => rows.reduce((total, row) => total + pick(row), 0);
const selectSum = (rows, filter, pick) => sum(rows.filter(filter), pick);
const diff = (a, b) => a === null || b === null ? null : a - b;
const groupKey = (center, ref) => center + '|' + ref;
const journalKey = row => groupKey(row.center, row.jn);
const bankKey = row => groupKey(journalKey(row), row.ref);
const unresolved = 'L07 chưa xác định';

export const statuses = {
  mismatch: {text: 'Lệch đã xác minh', tone: 'red'},
  'missing-invoice': {text: 'BR chưa thấy mã HĐ', tone: 'red'},
  'gl-invoice-missing': {text: 'Chưa thấy HĐ trên GL', tone: 'amber'},
  mapping: {text: 'Kiểm mapping', tone: 'amber'},
  'hub-only': {text: 'Chỉ có trên Hub', tone: 'amber'},
  'gl-only': {text: 'Chỉ có trên GL', tone: 'amber'},
  transfer: {text: 'Tiền đang chuyển', tone: 'blue'},
  'prior-cash': {text: 'Thu kỳ trước · HĐ kỳ này', tone: 'blue'},
  'prior-cash-review': {text: 'Kiểm thu kỳ trước', tone: 'amber'},
  'prior-cash-missing': {text: 'Cần lập điều chỉnh tay', tone: 'amber'},
  'cash-on-hold': {text: 'Đã treo Có 338801', tone: 'blue'},
  'invoice-only': {text: 'HĐ chưa ghép BR', tone: 'blue'},
  pending: {text: 'Chờ đối chiếu', tone: 'neutral'},
  matched: {text: 'Khớp', tone: 'green'},
  event: {text: 'Thu sự kiện', tone: 'neutral'}
};

function prepareRows(sources, period) {
  const pml = sources.pml?.rows ?? [];
  const cr = sources.cr?.rows ?? [];
  const gl = sources.gl?.rows ?? [];
  const knownByAccount = new Map();
  const knownByRef = new Map();
  const knownByJournal = new Map();
  const regions = new Map();
  function index(rows) {
    for (const row of rows) {
      if (!row.center) continue;
      if (row.region === 'AHN' || row.region === 'ATH') add(regions, row.center, row.region);
      if (row.ref) add(knownByRef, row.ref, row.center);
      if (row.jn && row.ref) add(knownByJournal, groupKey(row.jn, row.ref), row.center);
      const tk = row.mappedAccount || (account(row, '131') ? row.account : expected131(row.center));
      if (tk) add(knownByAccount, tk, row.center);
    }
  }

  function resolve(row, fallbackRegion = '') {
    const center = row.center ||
      (row.jn && row.ref && single(knownByJournal.get(groupKey(row.jn, row.ref)) ?? [])) ||
      (account(row, '131') && single(knownByAccount.get(row.account) ?? [])) ||
      single(knownByRef.get(row.ref) ?? []);
    const region = ['AHN', 'ATH'].includes(row.region) ? row.region : single(regions.get(center) ?? []) || regionOf(center) || fallbackRegion;
    return {...row, center: center || unresolved, region};
  }
  const fallback = ['AHN', 'ATH'].includes(sources.gl?.meta?.bu) ? sources.gl.meta.bu : '';
  const resolveGl = row => resolve(row, fallback);
  index(pml);
  index(gl);
  const previous = priorPeriod(period);
  const archived = sourceDoc(sources, 'closing', previous);
  const direct = {
    pml: pml.filter(row => row.period === period).map(row => resolve(row)),
    ctbLookup: pml.filter(row => row.center && (row.period === period || row.period === previous)).map(row => resolve(row)),
    gl: gl.filter(row => row.period === period).map(resolveGl),
    archived: archived ? {sheet: archived.sheet, rows: archived.rows.map(row => resolve(row))} : null
  };
  index(cr);
  return {pml: pml.map(row => resolve(row)), gl: gl.map(resolveGl), cr: cr.map(row => resolve(row)), direct, resolve};
}

function receiptAmount(rows, inCtbRange) {
  const priority = [
    row => debit(row, '112'),
    row => !row.account && row.side === 'D',
    row => credit(row, '131'),
    row => !row.account && row.side === 'C',
    row => !row.account && !row.side
  ];
  for (const matches of priority) {
    const legs = rows.filter(matches);
    if (legs.length) return sum(inCtbRange ? legs.filter(inCtbRange) : legs, row => row.side === 'C' ? creditValue(row) : row.value);
  }
  return null;
}

function ctbDescription(rows) {
  return {
    mainDesc: unique(rows.map(row => row.desc)).join('\n'),
    vnDesc1: unique(rows.map(row => row.vnDesc1)).join('\n')
  };
}

function transitGlPostings(rows, ctbLines) {
  return rows.filter(row => debit(row, '112') || credit(row, '131'))
    .sort((a, b) => a.jn.localeCompare(b.jn) || b.side.localeCompare(a.side))
    .map(({account, side, date, value, jn, line}) => {
      const sameSide = ctbLines.filter(row => row.side === side);
      const sameAccount = sameSide.filter(row => row.account === account);
      const candidates = sameAccount.length ? sameAccount : sameSide.filter(row => !row.account);
      const sameAmount = candidates.filter(row => Math.abs(row.value) === Math.abs(value));
      const amountMatches = sameAmount.length ? sameAmount : candidates;
      const sameDate = date ? amountMatches.filter(row => row.date === date) : [];
      const matches = sameDate.length ? sameDate : amountMatches;
      return {account, side, date, value, jn, line, mainDesc: single(matches.map(row => row.desc)),
        vnDesc1: single(matches.map(row => row.vnDesc1))};
    });
}

function receiptGroups(pml, gl) {
  const groups = new Map();
  const adjustmentJournals = new Set(gl.filter(row => row.jn && debit(row, '338801')).map(journalKey));
  const bankReferences = new Set(gl.filter(row => debit(row, '112')).map(bankKey));
  for (const [source, rows] of [['pml', pml], ['gl', gl]]) {
    for (const row of rows) {
      if (!paid(row) || invoicePosting(row)) continue;
      if (source === 'gl') {
        if (!['112', '131', '338801', '338702'].some(prefix => account(row, prefix)) || debit(row, '338801')) continue;
        if (row.jn && adjustmentJournals.has(journalKey(row)) && !bankReferences.has(bankKey(row))) continue;
      }
      const key = groupKey(row.center, row.ref || '#' + source + row.row);
      if (!groups.has(key)) groups.set(key, {key, center: row.center, ref: row.ref, pml: [], gl: []});
      groups.get(key)[source].push(row);
    }
  }
  for (const group of groups.values()) {
    const pmlClass = classification(group.pml);
    const glClass = classification(group.gl);
    group.pmlCategory = single(pmlClass.map(row => row.category));
    group.glCategory = single(glClass.map(row => row.category));
    group.category = group.pmlCategory || group.glCategory;
    group.event = [pmlClass, glClass].every(rows => rows.length && rows.every(row => row.course === 'MATERIAL' && row.category === 'OTHE01'));
    group.pmlCtbAmount = receiptAmount(group.pml.filter(ctb));
    group.glBank = group.gl.filter(row => debit(row, '112'));
    group.glCtb = group.glBank.filter(ctb);
    const journals = new Map();
    for (const row of group.gl) add(journals, groupKey(row.jn, row.date), row);
    group.cashBalances = [...journals.values()].map(lines => ({
      bank: selectSum(lines, row => debit(row, '112') && tuition(row, group.category)),
      credit131: selectSum(lines, row => credit(row, '131'), creditValue),
      credit801: selectSum(lines, row => credit(row, '338801'), creditValue)
    }));
  }
  return [...groups.values()];
}

function invoiceSpec(row, source) {
  const parsed = source === 'gl' ? invoiceOf(row.ref) : invoiceOf(row.rawInvoice) || invoiceOf(row.ref);
  if (parsed) return parsed;
  const number = /^\d+$/.test(row.invoiceNo) ? row.invoiceNo.replace(/^0+/, '') : '';
  if (number && row.invoiceDate) return {key: row.ref || number + ' / ' + row.invoiceDate, number, date: row.invoiceDate};
  return row.ref && !/^BR/.test(row.ref) ? {key: row.ref, number: '', date: row.invoiceDate || row.date} : null;
}

function invoicesFrom(rows, source) {
  const groups = new Map();
  for (const row of rows) {
    if (source === 'gl' && !invoicePosting(row)) continue;
    if (source === 'cr' && row.journal && !invoicePosting(row) && !row.invoiceNo) continue;
    const spec = invoiceSpec(row, source);
    if (!spec) continue;
    const id = groupKey(row.center, spec.key);
    if (!groups.has(id)) groups.set(id, {id, spec, center: row.center, region: row.region, rows: []});
    groups.get(id).rows.push(row);
  }
  for (const group of groups.values()) {
    const {rows} = group;
    group.periods = unique(rows.map(row => row.period || group.spec.date?.slice(0, 7)));
    group.links = unique(rows.map(row => code(row.link)).filter(ref => /^BR[A-Z0-9]+$/.test(ref)));
    if (source === 'gl') {
      const main = rows.filter(row => debit(row, '131') && !invoiceTax(row));
      const postingKeys = unique(main.map(row => row.jn ? row.jn + '|' + row.date : row.date));
      group.ambiguous = postingKeys.length > 1;
      const postingRows = postingKeys.length === 1 && main.some(row => row.jn)
        ? rows.filter(row => (row.jn + '|' + row.date) === postingKeys[0]) : rows;
      group.gross = main.length ? sum(main) : null;
      group.credit338 = selectSum(postingRows, row => credit(row, '338702'), creditValue);
      group.credit801 = selectSum(postingRows, row => credit(row, '338801'), creditValue);
      group.credit701 = selectSum(postingRows, row => credit(row, '338701'), creditValue);
      group.vat = selectSum(postingRows, row => credit(row, '333101'), creditValue);
      group.tk131 = single(main.map(row => row.account));
      group.delta = group.gross === null ? null : group.gross - group.credit338 - group.credit801 - group.credit701 - group.vat;
    } else {
      const main = rows.filter(row => row.side === 'D' || !row.side);
      group.gross = main.length ? sum(main) : selectSum(rows, row => row.side === 'C', creditValue);
      group.tk131 = single(main.map(row => row.mappedAccount || (account(row, '131') ? row.account : '')));
      group.credit801 = selectSum(rows, row => credit(row, '338801'), creditValue);
      group.vat = selectSum(rows, row => row.side === 'C' && crTax(row), creditValue);
    }
  }
  return [...groups.values()];
}

const invoiceHasPriorCashCredit = invoice => invoice?.gross > 0 && invoice.credit801 > 0 &&
  invoice.credit801 + invoice.vat === invoice.gross && !invoice.credit338 && !invoice.credit701 && !invoice.ambiguous;

function cr01CreditByCenter(rows, routes) {
  const invoices = new Map();
  for (const row of rows) {
    if ((row.journal || row.crm) && !invoicePosting(row)) continue;
    const ref = row.ref || invoiceSpec(row, 'cr')?.key;
    add(invoices, groupKey(row.center, ref || '#' + row.row), row);
  }
  const totals = new Map();
  for (const lines of invoices.values()) {
    const {center} = lines[0];
    const total = totals.get(center) ?? {value: 0, incomplete: false};
    totals.set(center, total);
    if (lines.every(row => routes.get(row) === 'prior')) continue;
    if (lines.some(row => routes.has(row))) {
      total.incomplete = true;
      continue;
    }
    const credits = lines.filter(row => row.side === 'C');
    const implicit = credits.filter(row => !row.account && row.value !== 0 && !crTax(row));
    const explicit = credits.filter(row => credit(row, '338702'));
    const debitAmount = selectSum(lines, row => row.side === 'D', creditValue);
    // InvoiceDetail can omit account codes. Only map a single remaining credit on a balanced invoice.
    const hasUnclassified = lines.some(row => !row.side && row.value !== 0 && !invoiceTax(row));
    if (!credits.length || hasUnclassified || credits.some(row => credit(row, '338701') || credit(row, '338801')) ||
        (implicit.length && (implicit.length !== 1 || explicit.length || sum(credits, creditValue) !== debitAmount))) {
      total.incomplete = true;
    } else {
      total.value += sum(explicit, creditValue) + sum(implicit, creditValue);
    }
  }
  return totals;
}

function invoiceIndex(groups) {
  const exact = new Map();
  const natural = new Map();
  const links = new Map();
  for (const group of groups) {
    const {center, spec} = group;
    add(exact, groupKey(center, spec.key), group);
    if (spec.number && spec.date) add(natural, groupKey(center, spec.date + '|' + spec.number), group);
    for (const ref of group.links) add(links, groupKey(center, ref), group);
  }
  return {exact, natural, links};
}

function findInvoice(index, center, spec) {
  if (!spec) return [];
  const exact = index.exact.get(groupKey(center, spec.key)) ?? index.exact.get(groupKey(unresolved, spec.key));
  if (exact?.length) return exact;
  if (!spec.number || !spec.date) return [];
  return index.natural.get(groupKey(center, spec.date + '|' + spec.number)) ?? [];
}

function classification(rows) {
  const withClassification = rows.filter(row => row.course || row.category);
  const bank = withClassification.filter(row => debit(row, '112'));
  return bank.length ? bank : withClassification;
}

function analyzeReceipts(groups, crIndex, glIndex) {
  const claims = new Map();
  for (const group of groups) {
    const {pml, gl, center, ref} = group;
    group.pmlAmount = receiptAmount(pml);
    group.gl112 = group.glBank.length ? sum(group.glBank) : null;
    group.gl131 = selectSum(gl, row => credit(row, '131'), creditValue);
    group.gl801 = selectSum(gl, row => credit(row, '338801'), creditValue);
    group.ctb338 = selectSum(gl, row => credit(row, '338702'), creditValue);
    group.ctb131 = selectSum(gl, row => debit(row, '131'));
    group.creditAccounts = unique(gl.filter(row => credit(row, '131')).map(row => row.account));
    group.pmlCodes = unique(pml.map(row => row.rawInvoice));
    const parsed = [...new Map(group.pmlCodes.map(invoiceOf).filter(Boolean).map(spec => [spec.key, spec])).values()];
    const linked = crIndex.links.get(groupKey(center, ref)) ?? [];
    let candidates = parsed.length === 1 ? findInvoice(crIndex, center, parsed[0]) : [];
    if (!parsed.length) candidates = linked;
    const contradictsLink = parsed.length === 1 && linked.length && linked.some(item => !candidates.includes(item));
    group.crInvoice = candidates.length === 1 ? candidates[0] : null;
    group.invoiceConflict = parsed.length > 1 || candidates.length > 1 || contradictsLink ||
      (group.pmlCodes.length > 1 && parsed.length !== 1);
    group.invoice = parsed.length === 1 ? parsed[0] : group.crInvoice?.spec ?? null;
    const glMatches = findInvoice(glIndex, center, group.invoice);
    group.glInvoice = glMatches.length === 1 ? glMatches[0] : null;
    group.invoiceConflict ||= glMatches.length > 1 || Boolean(group.glInvoice?.ambiguous);
    group.date = single(pml.map(row => row.date)) || single(group.glBank.map(row => row.date)) ||
      pml.find(row => row.date)?.date || group.glBank.find(row => row.date)?.date || '';
    if (!group.event && group.invoice && !group.invoiceConflict) {
      const identity = group.glInvoice?.id || group.crInvoice?.id || groupKey(center, group.invoice.key);
      add(claims, identity, group);
    }
  }
  for (const matches of claims.values()) {
    if (matches.length <= 1) continue;
    for (const group of matches) group.invoiceConflict = true;
  }
  return groups;
}

function makeReceiptRow(group, coverage, period, route) {
  const {pml, gl, center, pmlAmount, gl112, gl131, gl801, event, invoiceConflict} = group;
  const glInvoice = invoiceConflict ? null : group.glInvoice;
  const pmlRef = pml.find(row => row.ref)?.ref ?? '';
  const glRef = gl.find(row => row.ref)?.ref ?? '';
  const invoiceDate = group.invoice?.date || glInvoice?.spec.date || '';
  const transfer = Boolean(invoiceDate && invoiceDate.slice(0, 7) < period);
  const futureInvoice = Boolean(invoiceDate && invoiceDate.slice(0, 7) > period);
  const wrongInvoiceAccount = Boolean(glInvoice?.credit701 || (route === 'prior'
    ? glInvoice?.credit338 : !route && glInvoice?.credit801));
  const delta112 = diff(gl112, pmlAmount);
  const delta131 = glInvoice?.gross == null || !gl.length ? null : glInvoice.gross - gl131;
  const deltaInvoice = glInvoice?.delta ?? null;
  const hasAccountMismatch = group.creditAccounts.length > 1 || Boolean(glInvoice?.tk131 &&
    group.creditAccounts.some(tk => tk !== glInvoice.tk131));
  const mapping = center === unresolved || !group.ref || invoiceConflict || hasAccountMismatch ||
    (group.pmlCategory && group.glCategory && group.pmlCategory !== group.glCategory) ||
    (group.category === 'OTHE01' && !event);
  const bankUnbalanced = group.category === 'TUIT01' && gl112 !== null &&
    (gl112 !== gl131 + gl801 || group.cashBalances.some(({bank, credit131, credit801}) => bank !== credit131 + credit801));
  const hubInvoiceDelta = diff(glInvoice?.gross ?? null, group.crInvoice?.gross ?? null);
  const notes = [];
  const noCurrentInvoice = !group.invoice || futureInvoice;
  const noInvoiceReceipt = !mapping && !event && !bankUnbalanced && noCurrentInvoice && group.category === 'TUIT01' && gl112 > 0;
  const onHold = noInvoiceReceipt && gl112 === gl801 && !gl131;
  const holdDraft = noInvoiceReceipt && gl112 === gl131 && !gl801;
  if (onHold) notes.push('Đã ghi Nợ 112 / Có 338801. Theo dõi hóa đơn khi phát hành.');
  if (holdDraft) {
    notes.push('Nếu xác minh chưa xuất hóa đơn trong kỳ, sửa tay bút toán thu sang Nợ 112 / Có 338801.');
  }
  let status;
  if (event) {
    status = 'event';
    notes.push('Hai nguồn cùng Material / OTHE01. Loại khỏi học phí. Định khoản Nợ 112 / Có 338801.');
    if (gl112 !== gl801 || gl131) notes.push('Kiểm tra vế Có 338801 trên RUN112.');
  } else {
    if (delta112) notes.push('BASE_AMOUNT của PML khác Nợ 112 trên RUN112.');
    if (bankUnbalanced) notes.push('Kiểm Nợ 112 và các vế Có 131 / 338801 theo từng JN của BR.');
    if (deltaInvoice) notes.push('Số tiền Nợ và Có của hóa đơn trên RUN112 đang chênh.');
    if (wrongInvoiceAccount) notes.push('Kiểm tài khoản Có của hóa đơn trên RUN112 theo kỳ thu tiền.');
    if (hubInvoiceDelta) notes.push('Tổng tiền hóa đơn CR01 khác Nợ 131 hóa đơn trên RUN112.');
    if (mapping) {
      if (invoiceConflict) notes.push('BR có nhiều mã hóa đơn hoặc mã hóa đơn liên kết với nhiều BR. Kiểm tra liên kết nguồn.');
      if (hasAccountMismatch) notes.push('TK Có 131 khi thu khác TK Nợ 131 của hóa đơn hoặc có nhiều TK Có 131.');
      if (group.pmlCategory !== group.glCategory && pml.length && gl.length) notes.push('Kiểm tra mã L08 và CRM Course trên hai nguồn.');
      if (center === unresolved || !group.ref) notes.push('Cần xác định L07 hoặc mã tham chiếu.');
    }
    if (transfer) notes.push('Hóa đơn kỳ trước, BR thuộc kỳ hiện tại. Tra hồ sơ tiền đang chuyển và bút toán đối ứng.');
    if (futureInvoice) notes.push('Ngày hóa đơn thuộc kỳ sau. Kiểm tra thời điểm phát hành.');
    if (gl801 && !onHold) notes.push('RUN112 có ghi Có 338801. Đối chiếu chứng từ thu với hồ sơ hóa đơn.');
    if (group.ctb338 || group.ctb131) notes.push('Cùng mã BR trên RUN112 có vế Nợ 131 hoặc Có 338702. Xem chi tiết JN.');
    if (group.crInvoice && !group.pmlCodes.length) notes.push('VN_DESC2 trống. Mã hóa đơn lấy từ CR01 liên kết đúng BR.');
    if (group.pmlCodes.length && !group.invoice) notes.push('VN_DESC2 chưa có mã hóa đơn đầy đủ ở cuối nội dung.');
    if (mapping) status = 'mapping';
    else if (delta112 || bankUnbalanced || deltaInvoice || hubInvoiceDelta || wrongInvoiceAccount) status = 'mismatch';
    else if (transfer) status = 'transfer';
    else if (onHold) status = 'cash-on-hold';
    else if (futureInvoice) status = 'mapping';
    else if (!group.invoice && group.category === 'TUIT01') {
      status = 'missing-invoice';
      notes.push(coverage.cr ? 'Chưa thấy mã hóa đơn trong VN_DESC2 hoặc liên kết BR trên CR01.' : 'Chưa thấy mã hóa đơn trong VN_DESC2. Nạp CR01 để xác minh.');
    } else if (!gl.length) {
      status = coverage.glReceipt ? 'hub-only' : 'pending';
      notes.push(coverage.glReceipt ? 'Chưa thấy Transaction Reference tương ứng trong RUN112.' : 'RUN112 chưa có BR / CTB trong phạm vi kỳ.');
    } else if (!pml.length) {
      status = coverage.pml ? 'gl-only' : 'pending';
      notes.push(coverage.pml ? 'Chưa thấy REFERENCE tương ứng trong PML.' : 'Chưa có PML đúng kỳ.');
    } else if (group.invoice && !glInvoice) {
      status = coverage.gl ? 'gl-invoice-missing' : 'pending';
      notes.push('Tra mã hóa đơn trong RUN112 theo L07 và mã hóa đơn.');
    } else if (delta131 || gl801 || delta112 === null || !group.invoice || glInvoice?.gross === null) {
      status = 'pending';
      if (delta131) notes.push('Nợ 131 hóa đơn còn chênh với Có 131 khi thu.');
    } else {
      status = 'matched';
      notes.push('Đã ghép BR theo mã tham chiếu và hóa đơn theo L07.');
    }
  }
  return {
    id: 'br|' + group.key, center, status, pmlRef, glRef,
    pmlInvoice: group.pmlCodes.join(' / '), glInvoice: glInvoice?.spec.key || '',
    invoiceNo: group.invoice?.number || '', crInvoice: group.crInvoice?.spec.key || '',
    pmlAmount, gl112, delta112, delta131, gl801: gl.length ? gl801 : null,
    gl131: gl.length ? gl131 : null, ctb338: gl.length ? group.ctb338 : null, ctb131: gl.length ? group.ctb131 : null, invoiceDebit: glInvoice?.gross ?? null,
    gl338: glInvoice?.credit338 ?? null, invoice801: glInvoice?.credit801 ?? null, vat: glInvoice?.vat ?? null,
    deltaInvoice, invoiceAccountIssue: wrongInvoiceAccount,
    hubInvoiceGross: group.crInvoice?.gross ?? null,
    debitAccount: glInvoice?.tk131 || '', creditAccount: group.creditAccounts.join(', '),
    date: group.date, invoiceDate, notes: notes.join(' '),
    ...(transfer && !event && group.ref ? {
      ctbDescription: ctbDescription(pml.filter(ctb)),
      glPostings: transitGlPostings(gl, pml.filter(ctb))
    } : {}),
    evidence: [...pml, ...gl, ...(group.crInvoice?.rows ?? []), ...(group.glInvoice?.rows ?? [])],
    accounting: {pml, receipt: gl, hub: group.crInvoice, invoice: glInvoice, route, holdDraft, event},
    tuition: group.category === 'TUIT01'
  };
}

function makeInvoiceRow(hub, gl, hasGl) {
  const source = gl || hub;
  const mismatch = gl?.delta || gl?.credit701 || diff(gl?.gross ?? null, hub?.gross ?? null);
  const status = gl?.ambiguous ? 'mapping' : mismatch ? 'mismatch' :
    gl?.credit801 || hub?.credit801 ? 'prior-cash-review' :
      gl ? 'invoice-only' : hasGl ? 'gl-invoice-missing' : 'pending';
  let notes = 'Hóa đơn chưa ghép BR theo mã hóa đơn và L07. Tra phương thức thu, kỳ thu và JV.';
  if (gl?.credit801 || hub?.credit801) notes = 'Tra chứng từ thu kỳ trước và bút toán tay Nợ 338801 / Có 131 cùng L07.';
  if (status === 'mapping') notes = 'Hóa đơn xuất hiện ở nhiều JN. Kiểm tra các dòng RUN112.';
  if (status === 'mismatch') notes = 'Kiểm tra số hóa đơn, vế Nợ 131, Có 338702 hoặc 338801 và VAT.';
  if (!gl && !hub?.credit801) notes = 'CR01 có hóa đơn. Tra bút toán hóa đơn theo mã trên RUN112.';
  return {
    id: 'invoice|' + source.id, center: source.center, status, pmlRef: '', glRef: '', pmlInvoice: '',
    glInvoice: gl?.spec.key || '', crInvoice: hub?.spec.key || '', invoiceNo: source.spec.number || '',
    pmlAmount: null, gl112: null, delta112: null, delta131: gl?.gross ?? null, gl801: null,
    gl131: null, invoiceDebit: gl?.gross ?? null, gl338: gl?.credit338 ?? null, invoice801: gl?.credit801 ?? null, vat: gl?.vat ?? null,
    deltaInvoice: gl?.delta ?? null, hubInvoiceGross: hub?.gross ?? null, debitAccount: gl?.tk131 || '',
    invoiceAccountIssue: Boolean(gl?.credit701),
    creditAccount: '', date: '', invoiceDate: source.spec.date || '', notes, evidence: [...(hub?.rows ?? []), ...(gl?.rows ?? [])],
    accounting: {hub, invoice: gl, route: hub?.credit801 || gl?.credit801 ? 'review' : undefined}
  };
}

function priorCashRow(key, center, hub, invoice, lines, route, status, notes, manualDraft = '') {
  const debits = lines.filter(row => debit(row, '338801'));
  const credits = lines.filter(row => credit(row, '131'));
  const spec = hub?.spec || invoice?.spec;
  return {
    id: 'prior-cash|' + key, center, status, date: debits[0]?.date || spec?.date,
    glRef: unique(lines.map(row => row.ref)).join(' / '),
    debit801: debits.length ? sum(debits) : null, gl131: lines.length ? sum(credits, creditValue) : null,
    creditAccount: single(credits.map(row => row.account)),
    crInvoice: hub?.spec.key, invoiceNo: spec?.number, invoiceDate: spec?.date,
    glInvoice: invoice?.spec.key, invoiceDebit: invoice?.gross, debitAccount: invoice?.tk131,
    gl338: invoice?.credit338, invoice801: invoice?.credit801, vat: invoice?.vat, deltaInvoice: invoice?.delta,
    hubInvoiceGross: hub?.gross, notes,
    evidence: [...lines, ...(hub?.rows ?? []), ...(invoice?.rows ?? [])],
    accounting: {hub, invoice, route, manual: lines, manualDraft}
  };
}

function adjustmentBatches(journals) {
  const batches = [];
  for (const [key, lines] of journals) {
    const byRef = new Map();
    for (const row of lines) add(byRef, row.ref, row);
    const pairedRefs = byRef.size > 1 && !byRef.has('') && [...byRef.values()].every(rows =>
      rows.some(row => debit(row, '338801')) && rows.some(row => credit(row, '131')));
    if (pairedRefs) {
      for (const [ref, rows] of byRef) batches.push([groupKey(key, ref), rows]);
    } else batches.push([key, lines]);
  }
  return batches;
}

function priorCashAdjustments(rows, hubInvoices, hubIndex, glIndex, period) {
  const journals = new Map();
  const bankReferences = new Set(rows.filter(row => debit(row, '112')).map(bankKey));
  for (const row of rows) {
    if (row.jn && !invoicePosting(row) && (debit(row, '338801') ||
        (credit(row, '131') && !bankReferences.has(bankKey(row))))) {
      add(journals, journalKey(row), row);
    }
  }
  const checks = [];
  const byInvoice = new Map();
  const ambiguousHub = new Set();
  for (const [key, lines] of adjustmentBatches(journals)) {
    const debitLines = lines.filter(row => debit(row, '338801'));
    const creditLines = lines.filter(row => credit(row, '131'));
    const debit801 = sum(debitLines);
    const credit131 = sum(creditLines, creditValue);
    if (debit801 <= 0) continue;
    const {center} = debitLines[0];
    const refs = unique(lines.flatMap(row => [row.ref, row.link, row.rawInvoice]).map(code));
    const matches = new Set(refs.flatMap(ref => [
      ...findInvoice(hubIndex, center, invoiceOf(ref) ?? {key: ref}), ...(hubIndex.links.get(groupKey(center, ref)) ?? [])
    ]).filter(invoice => invoice.periods.includes(period) && invoice.center === center));
    const hub = matches.size === 1 ? [...matches][0] : null;
    if (!creditLines.length && !matches.size) continue;
    if (!hub) {
      for (const item of matches) ambiguousHub.add(item);
      checks.push(priorCashRow(key, center, null, null, lines, 'review', 'prior-cash-review',
        'Tra chứng từ thu kỳ trước và hóa đơn CR01 theo cùng L07 và mã tham chiếu.'));
      continue;
    }
    add(byInvoice, hub, {key, lines, debit801, credit131});
  }

  const routes = new Map();
  const lineRoutes = new Map();
  const handledGl = new Set();
  const handledCr = new Set();
  for (const hub of hubInvoices) {
    const {center} = hub;
    const glMatches = findInvoice(glIndex, center, hub.spec).filter(item => item.periods.includes(period) && item.center === center);
    const invoice = glMatches.length === 1 ? glMatches[0] : null;
    const matches = byInvoice.get(hub) ?? [];
    if (!matches.length && !hub.credit801 && !glMatches.some(item => item.credit801) && !ambiguousHub.has(hub)) continue;
    const uniqueLink = center !== unresolved && matches.length <= 1 && !ambiguousHub.has(hub);
    const journal = matches[0];
    const invoiceCorrect = invoiceHasPriorCashCredit(invoice) && invoice.gross === hub.gross &&
      Boolean(invoice.tk131) && (!hub.tk131 || invoice.tk131 === hub.tk131);
    const hubExplicit = invoiceHasPriorCashCredit(hub) && hub.rows.some(row => row.side === 'D') &&
      hub.rows.every(row => row.side === 'D' || (row.side === 'C' && (credit(row, '338801') || crTax(row))));
    const prior = uniqueLink && hub.gross > 0 && (journal ? journal.debit801 === hub.gross : hubExplicit);
    const route = prior ? 'prior' : 'review';
    routes.set(hub, route);
    for (const row of hub.rows) lineRoutes.set(row, route);

    if (!uniqueLink) {
      for (const {key, lines} of matches) {
        checks.push(priorCashRow(key, center, hub, null, lines, route, 'prior-cash-review',
          'L07 hoặc mã tham chiếu chưa xác định duy nhất. Kiểm tra liên kết giữa hóa đơn và từng JN.'));
      }
      continue;
    }
    handledCr.add(hub.id);
    if (invoice) handledGl.add(invoice.id);
    if (!journal) {
      const draft = prior || invoiceCorrect;
      const notes = draft
        ? 'Xác minh chứng từ thu kỳ trước rồi lập tay Nợ 338801 / Có 131 theo L07.'
        : 'Kiểm số tiền đã thu kỳ trước và bút toán Nợ 338801 / Có 131 theo L07.';
      checks.push(priorCashRow('invoice|' + hub.id, center, hub, invoice, [], route,
        draft ? 'prior-cash-missing' : 'prior-cash-review', notes, draft ? 'create' : ''));
      continue;
    }
    const {key, lines, debit801, credit131} = journal;
    const target131 = hub.tk131 || invoice?.tk131 || expected131(center);
    const creditAccount = single(lines.filter(row => credit(row, '131')).map(row => row.account));
    const balanced = debit801 === credit131 && creditAccount && creditAccount === target131 &&
      (!invoice?.tk131 || invoice.tk131 === target131) && unique(lines.map(row => row.date)).length <= 1;
    const notes = [balanced ? 'Đã ghi Nợ 338801 / Có 131 cùng L07 và JN.'
      : 'Kiểm vế Có 131 của trung tâm và số tiền trong JN điều chỉnh.'];
    if (!prior) notes.push('Tiền điều chỉnh khác tổng hóa đơn CR01. Kiểm phần tiền đã thu kỳ trước.');
    if (!invoiceCorrect) notes.push('Kiểm bút toán hóa đơn Nợ 131 / Có 338801 trên RUN112.');
    checks.push(priorCashRow(key, center, hub, invoice, lines, route, prior && balanced && invoiceCorrect
      ? 'prior-cash' : 'prior-cash-review', notes.join(' '), prior && !balanced ? 'repair' : ''));
  }
  return {checks, routes, lineRoutes, handledGl, handledCr};
}

export const finalGroups = [
  {label: 'CTB HỌC PHÍ', shade: 'teal', columns: [
    ['hubCtb', 'CTB học phí PML', 'BASE_AMOUNT'],
    ['glCtb', 'Nợ 112 CTB RUN112', 'CTB · TUIT01'],
    ['ctbDelta', 'Chênh CTB GL − PML', '3 − 2']
  ]},
  {label: 'CÓ TK 338702', shade: 'blue', columns: [
    ['hub338', 'Có 338702 CR01', 'InvoiceDetail · Có 338702'],
    ['gl338Posted', 'Có 338702 RUN112', 'Mọi loại nhật ký'],
    ['hubGl338', 'Chênh 338702 GL − CR01', '6 − 5']
  ]},
  {label: 'TIỀN CHUYỂN KỲ TRƯỚC VỀ KỲ NÀY', shade: 'purple', columns: [
    ['transitOpening', 'Tiền đang chuyển kỳ trước', 'Hồ sơ Nợ 111 + 113 hoặc Hub'],
    ['transitPml', 'PML của HĐ kỳ trước', 'CTB · BASE_AMOUNT'],
    ['transitReceived', 'Nợ 112 kỳ này theo BR', 'RUN112 · cùng L07 và BR'],
    ['transitDelta', 'GL − hồ sơ kỳ trước', '10 − 8 · L07 có hồ sơ'],
    ['transitUnrecorded', 'GL tại L07 thiếu hồ sơ', 'Nợ 112 đã ghép BR']
  ]},
  {label: 'TIỀN THỰC TẾ TRONG KỲ', shade: 'teal', columns: [
    ['cashBank', 'Nợ 112 học phí', 'RUN112 · tiền về trong kỳ'],
    ['cashTransitIn', 'Trừ tiền chuyển kỳ trước', 'HĐ kỳ trước · tiền về kỳ này'],
    ['cashOnHold', 'Trừ thu chờ hóa đơn', 'Nợ 112 / Có 338801 đã ghi'],
    ['actualCash', 'Tiền thực tế của kỳ', 'Nợ 112 − tiền chuyển kỳ trước − thu chờ hóa đơn'],
    ['period113', '113 kỳ này', 'Nợ 113 cuối kỳ'],
    ['hubCash', 'CRM + RETAIL − 113', 'Có 338702 CR01 − 113 kỳ này'],
    ['cashDelta', 'Chênh tiền thực tế − Hub', 'Tiền thực tế − (CRM + RETAIL − 113)']
  ]}
];

export const hubTransitGroup = {label: 'TIỀN CHUYỂN KỲ TRƯỚC · RECONCILE', shade: 'purple', columns: [
  ['transitOpening', 'Tiền đang chuyển đầu kỳ', 'HĐ kỳ trước · tiền chưa về cuối kỳ trước'],
  ['transitHubReceived', 'Đã về kỳ này', 'Transaction date thuộc kỳ này'],
  ['transitHubOutstanding', 'Chưa về trong kỳ', 'Ngày trống, sau kỳ hoặc cần kiểm']
]};

function comparisonCoverage(pml, gl) {
  return {
    pml: pml.some(paid), gl: gl.length > 0,
    glCtb: gl.some(row => ctb(row) && debit(row, '112'))
  };
}

function compareCtb(groups, coverage, inCtbRange) {
  const hubTransfers = groups.filter(group => group.pmlCtbAmount !== null && group.category === 'TUIT01' && !group.event);
  const glTransfers = groups.filter(group => group.glCtb.length && !group.event && (group.glCategory || group.pmlCategory) === 'TUIT01');
  const hubAmount = group => inCtbRange
    ? receiptAmount(group.pml.filter(ctb), inCtbRange)
    : group.pmlCtbAmount;
  const hubCtb = coverage.pml ? sum(hubTransfers, hubAmount) : null;
  const glCtb = coverage.glCtb ? sum(glTransfers, group => inCtbRange ? selectSum(group.glCtb, inCtbRange) : sum(group.glCtb)) : null;
  return {hubTransfers, glTransfers, hubAmount, hubCtb, glCtb, ctbDelta: diff(glCtb, hubCtb)};
}

function compare338702(total, gl, coverage) {
  const hub338 = coverage.cr && !total?.incomplete ? total?.value ?? 0 : null;
  const gl338Posted = coverage.gl ? selectSum(gl, row => credit(row, '338702'), creditValue) : null;
  return {hub338, gl338Posted, hubGl338: diff(gl338Posted, hub338)};
}

function monthlyCash(gl, groups, receipts, hubRecords, hub338, period113, coverage) {
  const priorByRef = new Map();
  const groupsByRef = new Map(groups.map(group => [group.ref, group]));
  const tuitionReceipts = new Set(groups.filter(group => !group.event && (group.glCategory || group.pmlCategory) === 'TUIT01'));
  const missingReceiptData = groups.some(group => tuitionReceipts.has(group) && group.pmlCtbAmount !== null) &&
    !groups.some(group => tuitionReceipts.has(group) && group.glBank.length);
  const hasCashData = coverage.gl && !missingReceiptData;
  let transitKnown = coverage.pml || Boolean(hubRecords);
  for (const row of receipts) {
    const group = groupsByRef.get(row.pmlRef);
    if (row.gl112 === null || !tuitionReceipts.has(group)) {
      if (row.status === 'mapping') transitKnown = false;
      continue;
    }
    priorByRef.set(row.pmlRef, selectSum(group.glBank, line => tuition(line, group.category)));
  }
  for (const record of hubRecords ?? []) {
    if (record.status === 'date-issue') transitKnown = false;
    if (record.status !== 'received') continue;
    const group = groupsByRef.get(record.ctbRef);
    if (group?.event || (group?.category && group.category !== 'TUIT01')) continue;
    if (record.ctbStatus !== 'matched' || !group?.glBank.length || !record.glPostings.some(line => line.side === 'D')) {
      transitKnown = false;
      continue;
    }
    const bank = group.glBank.filter(row => row.date.slice(0, 7) === record.transactionDate.slice(0, 7) && tuition(row, group.category));
    if (!bank.length) {
      transitKnown = false;
      continue;
    }
    priorByRef.set(record.ctbRef, sum(bank));
  }
  const bank = selectSum(gl, row => {
    const group = row.ref && groupsByRef.get(row.ref);
    return debit(row, '112') && !group?.event && tuition(row, group?.category);
  });
  let held = 0;
  let holdKnown = true;
  for (const group of tuitionReceipts) {
    if (!group.glBank.length || priorByRef.has(group.ref)) continue;
    for (const {bank, credit131, credit801} of group.cashBalances) {
      if (!credit801) continue;
      if (bank === credit801 + credit131) held += credit801;
      else holdKnown = false;
    }
  }
  const priorCash = sum([...priorByRef.values()], value => value);
  const cashBank = hasCashData ? bank : null;
  const cashTransitIn = hasCashData && transitKnown ? priorCash : null;
  const cashOnHold = hasCashData && transitKnown && holdKnown ? held : null;
  const actualCash = diff(diff(cashBank, cashTransitIn), cashOnHold);
  const hubCash = diff(hub338, period113);
  return {cashBank, cashTransitIn, cashOnHold, actualCash, period113, hubCash, cashDelta: diff(actualCash, hubCash)};
}

function byCenter(rows) {
  const index = new Map();
  for (const row of rows) add(index, row.center, row);
  return index;
}

function transitReceipts(groups, period, previous, coverage) {
  const receipts = [];
  for (const group of groups) {
    if (group.event || !group.ref) continue;
    const current = group.pml.filter(row => ctb(row) && tuition(row, group.category) && row.date.slice(0, 7) === period);
    const prior = current.filter(row => invoiceOf(row.rawInvoice)?.date.slice(0, 7) === previous ||
      (!invoiceOf(row.rawInvoice) && row.invoiceNo && row.invoiceDate.slice(0, 7) === previous));
    if (!prior.length) continue;
    const mixed = current.length !== prior.length;
    const bank = group.glBank.filter(row => row.date.slice(0, 7) === period);
    const pmlAmount = receiptAmount(prior);
    const gl112 = mixed || !bank.length ? null : sum(bank);
    const difference = diff(gl112, pmlAmount);
    const status = mixed ? 'mapping' : pmlAmount === null ? 'pending' : gl112 === null ?
      (coverage.gl ? 'hub-only' : 'pending') : difference ? 'mismatch' : 'matched';
    receipts.push({
      id: 'br|' + group.key, center: group.center, pmlRef: group.ref, glRef: gl112 === null ? '' : group.ref,
      pmlInvoice: unique(prior.map(row => row.rawInvoice || row.invoiceNo)).join(' / '),
      invoiceDate: single(prior.map(row => invoiceOf(row.rawInvoice)?.date || row.invoiceDate)),
      date: single(prior.map(row => row.date)), pmlAmount, gl112, difference, status,
      ctbDescription: ctbDescription(prior),
      glPostings: mixed ? [] : transitGlPostings(group.gl, prior),
      jn: gl112 === null ? '' : unique(bank.map(row => row.jn)).join(' / ')
    });
  }
  return receipts.sort((a, b) => a.center.localeCompare(b.center) || a.date.localeCompare(b.date) || a.pmlRef.localeCompare(b.pmlRef));
}

function expectedTransit(archive, inBu) {
  if (!archive) return {amounts: null, source: ''};
  const amounts = new Map();
  for (const row of archive.rows) {
    if (inBu(row) && (debit(row, '111') || debit(row, '113'))) {
      amounts.set(row.center, (amounts.get(row.center) ?? 0) + row.value);
    }
  }
  return {amounts, source: archive.sheet};
}

function ctbInvoiceIndex(rows, wanted) {
  const references = new Map();
  for (const row of rows) {
    if (!row.ref || !ctb(row)) continue;
    const spec = invoiceOf(row.rawInvoice);
    const key = invoiceLookupKey(row.center, spec?.date || row.invoiceDate, spec?.number || row.invoiceNo);
    if (!wanted.has(key)) continue;
    const identity = [key, row.center, row.ref, row.period].join('|');
    if (!references.has(identity)) references.set(identity, {key, rows: []});
    references.get(identity).rows.push(row);
  }
  const index = new Map();
  for (const {key, rows: lines} of references.values()) {
    const {center, ref, region, rawInvoice} = lines[0];
    add(index, key, {center, ref, region, rawInvoice, date: single(lines.map(line => line.date)), value: receiptAmount(lines), lines});
  }
  return index;
}

function hubTransit(report, ctbLookup, gl, groups, period, inBu) {
  if (!Array.isArray(report?.details)) return null;
  const regionsPulled = new Set(report.meta.lookupRegions ?? []);
  const ctbRows = [...ctbLookup.filter(row => row.period === period || !regionsPulled.has(row.region)),
    ...(report.ctbRows ?? []).filter(inBu)];
  const lookupKey = row => invoiceLookupKey(row.center, row.invoiceDate, row.invoiceNo);
  const matches = ctbInvoiceIndex(ctbRows, new Set(report.details.map(lookupKey)));
  const known = new Map([...ctbRows, ...gl].filter(row => row.center !== unresolved).map(row => [row.center, row.region]));
  const centersById = new Map();
  for (const center of known.keys()) add(centersById, centerIdentity(center), center);
  const knownRegions = new Set([...ctbRows.map(row => row.region), ...regionsPulled]);
  const records = [];
  const claimed = new Map();
  for (const row of report.details) {
    const key = lookupKey(row);
    const options = matches.get(key) ?? [];
    const sameAmount = options.filter(option => option.value === row.value);
    const candidates = sameAmount.length ? sameAmount : options;
    const sameDate = row.transactionDate ? candidates.filter(option => option.date === row.transactionDate) : [];
    const best = sameDate.length ? sameDate : candidates;
    const match = single(best.map(option => groupKey(option.center, option.ref))) ? best[0] : null;
    const ctbCenter = match?.center || single(options.map(option => option.center));
    const center = ctbCenter || (known.has(row.center) ? row.center : single(centersById.get(centerIdentity(row.center)) ?? [])) || row.center;
    const region = match?.region || known.get(center) || regionOf(center);
    if (!inBu({center, region})) continue;
    const status = row.dateIssue ? 'date-issue' : !row.transactionDate ? 'unreceived' :
      row.transactionDate.slice(0, 7) === period ? 'received' : 'later';
    const ctbStatus = match ? (match.value === row.value ? 'matched' : 'amount') : options.length ? 'multiple' :
      knownRegions.has(region) ? 'missing' : 'waiting';
    const record = {...row, center, hubCenter: row.center, status, ctbStatus, ctbCenter,
      ctbRef: match?.ref || '', ctbInvoice: match?.rawInvoice || '', ctbValue: match?.value ?? null, glPostings: []};
    records.push(record);
    if (match) add(claimed, groupKey(match.center, match.ref), {record, lines: match.lines});
  }
  const glByRef = new Map(groups.map(group => [group.key, group.gl]));
  for (const [key, claims] of claimed) {
    if (claims.length > 1) {
      for (const {record} of claims) record.ctbStatus = 'multiple';
      continue;
    }
    const {record, lines} = claims[0];
    record.ctbDescription = ctbDescription(lines);
    record.glPostings = transitGlPostings(glByRef.get(key) ?? [], lines);
  }
  records.sort((a, b) => a.center.localeCompare(b.center) || a.invoiceDate.localeCompare(b.invoiceDate) ||
    a.invoiceNo.localeCompare(b.invoiceNo));
  return {records, byCenter: byCenter(records), source: report.sheet};
}

function compareHubGl(pml, gl, {crTotals, crRegions, closing113, period, previous, archive, report, ctbLookup, inBu, inCtbRange}) {
  const coverage = comparisonCoverage(pml, gl);
  coverage.cr = crTotals.size > 0 || crRegions.size > 0;
  const pmlByCenter = byCenter(pml);
  const glByCenter = byCenter(gl);
  const groups = receiptGroups(pml, gl);
  const groupsByCenter = byCenter(groups);
  const hub = hubTransit(report, ctbLookup, gl, groups, period, inBu);
  const receipts = transitReceipts(groups, period, previous, coverage);
  const receiptsByCenter = byCenter(receipts);
  const {amounts, source} = hub ? {amounts: null, source: hub.source} : expectedTransit(archive, inBu);
  const transitCenters = hub?.byCenter.keys() ?? amounts?.keys() ?? [];
  const centers = unique([...pmlByCenter.keys(), ...glByCenter.keys(), ...crTotals.keys(), ...transitCenters]).sort((a, b) => a.localeCompare(b));
  const rows = centers.map(center => {
    const centerGroups = groupsByCenter.get(center) ?? [];
    const centerGl = glByCenter.get(center) ?? [];
    const centerCr = crTotals.get(center);
    const {hubCtb, glCtb, ctbDelta} = compareCtb(centerGroups, coverage, inCtbRange);
    const ledger = compare338702(centerCr, centerGl, {...coverage, cr: Boolean(centerCr || crRegions.has(regionOf(center)))});
    const matched = receiptsByCenter.get(center) ?? [];
    const records = hub ? hub.byCenter.get(center) ?? [] : null;
    const cash = monthlyCash(centerGl, centerGroups, matched, records, ledger.hub338, closing113(center), coverage);
    const direct = {center, hubCtb, glCtb, ctbDelta,
      ...ledger, ...cash};
    if (hub) {
      const transitOpening = sum(records);
      const transitHubReceived = selectSum(records, row => row.status === 'received');
      return {...direct, transitOpening, transitHubReceived, transitHubOutstanding: transitOpening - transitHubReceived};
    }
    const transitOpening = amounts?.get(center) ?? null;
    const transitPml = coverage.pml ? sum(matched, row => row.pmlAmount ?? 0) : null;
    const transitReceived = coverage.pml && coverage.gl ? sum(matched, row => row.gl112 ?? 0) : null;
    const complete = matched.every(row => row.gl112 !== null && row.pmlAmount !== null);
    return {...direct,
      transitOpening, transitPml, transitReceived,
      transitDelta: complete ? diff(transitReceived, transitOpening) : null,
      transitUnrecorded: amounts && transitOpening === null ? transitReceived : null
    };
  });
  coverage.crIncomplete = [...crTotals.values()].some(total => total.incomplete);
  return {rows, coverage, transit: {receipts: hub ? [] : receipts, previous, source, hubRecords: hub?.records ?? null,
    needsRefresh: Boolean(report && !hub)}};
}

function sourceDoc(sources, kind, period) {
  return sources[kind]?.find(item => item.meta.sheetPeriod === period);
}

function hubOpeningByCenter(rows, knownCenters, resolve, inScope) {
  const totals = new Map();
  const exact = new Set(knownCenters);
  const centerNumber = center => {
    const parts = center.match(/^([A-Z]+)(\d+)(?=\.)/);
    return parts ? parts[1] + parts[2].padStart(4, '0') : '';
  };
  const byNumber = new Map();
  for (const center of exact) {
    const key = centerNumber(center);
    if (key) add(byNumber, key, center);
  }
  for (const row of rows) {
    const key = centerNumber(row.center);
    const padded = key ? key + row.center.slice(row.center.indexOf('.')) : row.center;
    const center = exact.has(padded) ? padded : exact.has(row.center) ? row.center : single(byNumber.get(key) ?? []) || padded;
    if (inScope(resolve({center, account: '', ref: '', jn: ''}))) {
      totals.set(center, (totals.get(center) ?? 0) + row.value);
    }
  }
  return totals;
}

function journalChecks(allRows, specs, phase, period) {
  const configuration = specs.filter(row => row.phase === phase && row.period === period);
  if (!configuration.length) return null;
  const byJn = new Map();
  const byRef = new Map();
  for (const row of allRows) {
    if (row.jn) add(byJn, row.jn, row);
    if (row.ref) add(byRef, row.ref, row);
  }
  const selected = new Set();
  for (const spec of configuration) {
    const rows = spec.jn ? (byJn.get(spec.jn) ?? []) : (byRef.get(spec.ref) ?? []);
    const matches = rows.filter(row => !spec.ref || spec.ref === row.ref);
    if (!matches.length) return null;
    for (const row of matches) selected.add(row);
  }
  const centers = new Map();
  const side = phase === 'mo' ? 'D' : 'C';
  for (const row of selected) {
    if (!centers.has(row.center)) centers.set(row.center, {a131: 0, a111: 0, a113: 0});
    const totals = centers.get(row.center);
    if (account(row, '131') && row.side === side) totals.a131 += side === 'D' ? row.value : creditValue(row);
    else if (account(row, '111') && row.side && row.side !== side) totals.a111 += row.side === 'D' ? row.value : creditValue(row);
    else if (account(row, '113') && row.side && row.side !== side) totals.a113 += row.side === 'D' ? row.value : creditValue(row);
  }
  return centers;
}

function pairCount(rows) {
  const groups = new Map();
  for (const row of rows) {
    if ((row.journal === 'JV' || /^JV/.test(row.ref)) && row.jn) add(groups, groupKey(row.center, row.jn), row);
  }
  let count = 0;
  for (const group of groups.values()) {
    const d131 = selectSum(group, row => debit(row, '131'));
    const c131 = selectSum(group, row => credit(row, '131'), creditValue);
    const d801 = selectSum(group, row => debit(row, '338801'));
    const c801 = selectSum(group, row => credit(row, '338801'), creditValue);
    if (d131 > 0 && d131 === c801) count++;
    if (d801 > 0 && d801 === c131) count++;
  }
  return count;
}

function summarize(center, context) {
  const {gl, hubInvoices, glInvoices, groups, detail, coverage, opening, closing, hubOpening, documents, combined, balanceRows, inCtbRange} = context;
  const active = groups.filter(group => group.category === 'TUIT01' && !group.event);
  const {hubTransfers, glTransfers, hubAmount, hubCtb, glCtb, ctbDelta} = compareCtb(groups, coverage, inCtbRange);
  const withInvoice = hubTransfers.filter(group => group.pmlCodes.some(value => invoiceOf(value)));
  const withoutInvoice = hubTransfers.filter(group => !group.pmlCodes.some(value => invoiceOf(value)));
  const bankAll = coverage.gl ? selectSum(gl, row => debit(row, '112') && tuition(row)) : null;
  const openDelta = opening ? opening.a131 - opening.a111 - opening.a113 : null;
  const closeDelta = closing ? closing.a131 - closing.a111 - closing.a113 : null;
  const openingAmount = hubOpening ?? (combined ? (openDelta === 0 ? opening.a131 : null) : documents.opening);
  const closingAmount = combined ? (closeDelta === 0 ? closing.a131 : null) : documents.closing;
  const gl338 = coverage.glInvoice ? sum(glInvoices, group => group.credit338) : null;
  // Opening and closing balances use all CTB activity in the accounting period.
  const expected112 = hubCtb !== null && openingAmount !== null && closingAmount !== null ?
    sum(hubTransfers, group => group.pmlCtbAmount) + openingAmount - closingAmount : null;
  return {
    center, bankAll, opening: openingAmount, bankLessOpening: diff(bankAll, openingAmount), ctbDelta,
    hubWithInvoice: coverage.pml ? sum(withInvoice, hubAmount) : null,
    hubWithoutInvoice: coverage.pml ? sum(withoutInvoice, hubAmount) : null,
    closing: closingAmount, hubCtb,
    balanceDelta: balanceRows.length && closingAmount !== null ? sum(balanceRows) - closingAmount : null,
    invoice131: coverage.glInvoice ? sum(glInvoices, group => group.gross ?? 0) : null,
    vat: coverage.glInvoice ? sum(glInvoices, group => group.vat) : null, gl338,
    receipt131: coverage.glReceipt ? sum(groups.filter(group => !group.event), group => group.gl131) : null,
    net131: coverage.gl ? selectSum(gl, row => account(row, '131'), row => row.side === 'C' ? -creditValue(row) : row.value) : null,
    invoiceDelta: coverage.glInvoice ? sum(glInvoices, group => group.delta ?? 0) : null,
    linked: coverage.glInvoice ? groups.filter(group => group.glInvoice && !group.invoiceConflict && !group.event).length : null,
    unlinked801: coverage.glReceipt ? sum(active.filter(group => !group.invoice), group => group.gl801) : null,
    onlyGlAmount: coverage.pml && coverage.glReceipt ? sum(active.filter(group => !group.pml.length), group => group.gl112 ?? 0) : null,
    events: coverage.pml && coverage.glReceipt ? sum(groups.filter(group => group.event), group => group.pmlAmount ?? 0) : null,
    opening113: opening?.a113 ?? null, opening111: opening?.a111 ?? null, openingDelta: openDelta,
    closing113: closing?.a113 ?? null, closing111: closing?.a111 ?? null, closingDelta: closeDelta,
    opening131: opening?.a131 ?? null, openingDocumentDelta: diff(opening?.a131 ?? null, hubOpening ?? documents.opening),
    closing131: closing?.a131 ?? null, closingDocumentDelta: diff(closing?.a131 ?? null, documents.closing),
    pairs: coverage.gl ? pairCount(gl) : null, glCtb,
    creditCtb: coverage.glCtb ? sum(glTransfers, group =>
      selectSum(group.gl, row => ctb(row) && credit(row, '131') && (!inCtbRange || inCtbRange(row)), creditValue)) : null,
    oneSource: coverage.pml && coverage.glReceipt ? active.filter(group => Boolean(group.pml.length) !== Boolean(group.gl.length)).length : null,
    moneyIssues: coverage.pml && coverage.glReceipt ? detail.filter(row => row.tuition && row.delta112).length : null,
    mappingIssues: detail.filter(row => row.tuition && row.status === 'mapping').length,
    hubInvoice: coverage.cr ? sum(hubInvoices, group => group.gross ?? 0) : null,
    net113: coverage.gl ? selectSum(gl, row => account(row, '113'), row => row.side === 'C' ? -creditValue(row) : row.value) : null,
    expected112, net112Delta: diff(bankAll, expected112)
  };
}

export function totalRows(rows) {
  const result = {center: 'TỔNG'};
  if (!rows.length) {
    for (const {columns} of finalGroups) for (const [key] of columns) result[key] = null;
    for (const [key] of hubTransitGroup.columns) result[key] = null;
    return result;
  }
  const requireAll = new Set(['opening', 'closing', 'bankLessOpening', 'openingDocumentDelta', 'closingDocumentDelta',
    'expected112', 'net112Delta', 'hub338', 'hubGl338', 'cashBank', 'cashTransitIn', 'cashOnHold',
    'actualCash', 'period113', 'hubCash', 'cashDelta']);
  for (const key of Object.keys(rows[0])) {
    if (key === 'center') continue;
    const values = rows.map(row => row[key]).filter(value => value !== null);
    result[key] = values.length && (!requireAll.has(key) || values.length === rows.length) ? sum(values, value => value) : null;
  }
  if (rows.some(row => row.transitOpening != null && row.transitDelta === null)) result.transitDelta = null;
  return result;
}

export function reconcile(sources, settings) {
  const {period, bu = 'ALL', useRoster = false} = settings;
  const range = ctbRangeFor(settings);
  const inCtbRange = range ? row => row.date >= range.fromDate && row.date <= range.toDate : null;
  const {pml, gl, cr, direct, resolve} = prepareRows(sources, period);
  const roster = useRoster && sources.roster?.centers.length ? new Set(sources.roster.centers) : null;
  const inBu = row => bu === 'ALL' || row.region === bu;
  const inScope = row => inBu(row) && (!roster || roster.has(row.center));
  const inPeriod = row => row.period === period;
  const pmlPeriod = pml.filter(row => inPeriod(row) && inScope(row));
  const glPeriod = gl.filter(row => inPeriod(row) && inScope(row));
  const crPeriod = cr.filter(row => (row.period || invoiceSpec(row, 'cr')?.date?.slice(0, 7)) === period && inBu(row));
  const crRegions = new Set(crPeriod.map(row => row.region).filter(Boolean));
  const snapshots = sources.cr?.meta?.hubScopes ?? [];
  for (const snapshot of snapshots) {
    if (snapshot.period === period && inBu(snapshot)) crRegions.add(snapshot.region);
  }
  const crAll = invoicesFrom(cr.filter(inBu), 'cr');
  const glAll = invoicesFrom(gl.filter(inBu), 'gl');
  const inInvoicePeriod = group => group.periods.includes(period);
  const allCrIndex = invoiceIndex(crAll);
  const allGlIndex = invoiceIndex(glAll);
  const adjustments = priorCashAdjustments(gl.filter(row => inPeriod(row) && inBu(row)), crAll.filter(inInvoicePeriod),
    allCrIndex, allGlIndex, period);
  const crTotals = cr01CreditByCenter(crPeriod, adjustments.lineRoutes);
  const scopedCr = crAll.filter(inScope);
  const scopedGl = glAll.filter(inScope);
  const hubInvoices = scopedCr.filter(inInvoicePeriod);
  const glInvoices = scopedGl.filter(inInvoicePeriod);
  const glIndex = roster ? invoiceIndex(scopedGl) : allGlIndex;
  const crIndex = roster ? invoiceIndex(scopedCr) : allCrIndex;
  const coverage = {
    ...comparisonCoverage(pmlPeriod, glPeriod), glReceipt: glPeriod.some(row => paid(row) && debit(row, '112')),
    glInvoice: glInvoices.length > 0, cr: hubInvoices.length > 0
  };
  const groups = analyzeReceipts(receiptGroups(pmlPeriod, glPeriod), crIndex, glIndex);
  const visibleGroups = inCtbRange ? groups.filter(group => {
    const ctbLines = [...group.pml, ...group.gl].filter(ctb);
    return !ctbLines.length || ctbLines.some(inCtbRange);
  }) : groups;
  const rows = visibleGroups.map(group => makeReceiptRow(group, coverage, period, adjustments.routes.get(group.crInvoice)));
  const attachedGl = new Set([...adjustments.handledGl,
    ...groups.filter(group => group.glInvoice && !group.invoiceConflict).map(group => group.glInvoice.id)]);
  const attachedCr = new Set([...adjustments.handledCr,
    ...groups.filter(group => group.crInvoice && !group.invoiceConflict).map(group => group.crInvoice.id)]);
  for (const item of glInvoices) {
    if (attachedGl.has(item.id)) continue;
    const hub = findInvoice(crIndex, item.center, item.spec);
    const match = hub.length === 1 ? hub[0] : null;
    rows.push(makeInvoiceRow(match, item, coverage.gl));
    if (match) attachedCr.add(match.id);
  }
  for (const item of hubInvoices) if (!attachedCr.has(item.id)) rows.push(makeInvoiceRow(item, null, coverage.gl));
  rows.push(...adjustments.checks.filter(row => !roster || roster.has(row.center)));
  const previous = priorPeriod(period);
  const sourceOpening = sourceDoc(sources, 'opening', previous);
  const sourceClosing = sourceDoc(sources, 'closing', period);
  const openDocs = sourceOpening?.rows.map(row => resolve(row)).filter(inScope) ?? [];
  const closingRows = sourceClosing?.rows.map(row => resolve(row)).filter(inBu) ?? [];
  const closeDocs = closingRows.filter(inScope);
  const openingJv = journalChecks(gl.filter(inPeriod), sources.jv?.rows ?? [], 'mo', period);
  const closingJv = journalChecks(gl.filter(inPeriod), sources.jv?.rows ?? [], 'cuoi', period);
  const closingByCenter = byCenter(closingRows);
  const closingRegions = new Set(closingRows.map(row => row.region).filter(Boolean));
  const closingJvRegions = new Set(closingJv ? [...closingJv.keys()].map(regionOf).filter(Boolean) : []);
  const closing113 = center => {
    if (closingJv?.has(center)) return closingJv.get(center).a113;
    if (closingByCenter.has(center) || closingRegions.has(regionOf(center))) {
      return selectSum(closingByCenter.get(center) ?? [], row => debit(row, '113'));
    }
    return closingJvRegions.has(regionOf(center)) ? 0 : null;
  };
  const balanceRows = sources.balance?.meta?.period === period ? sources.balance.rows.filter(row => row.marker === 'tong') : [];
  const report = sources.hubOpening?.find(item => item.meta.period === period);
  const detailed = Array.isArray(report?.details);
  const hubOpening = detailed ? hubOpeningByCenter(report.rows, [
    ...(sources.roster?.centers ?? []), ...pml.filter(inPeriod).map(row => row.center), ...gl.filter(inPeriod).map(row => row.center),
    ...hubInvoices.map(row => row.center), ...openDocs.map(row => row.center), ...closeDocs.map(row => row.center)
  ], resolve, inScope) : new Map();
  const centers = unique([...(roster ? [...roster].filter(center => inScope(resolve({center, account: '', ref: '', jn: ''}))) : []),
    ...pmlPeriod.map(row => row.center), ...glPeriod.map(row => row.center), ...hubInvoices.map(row => row.center),
    ...openDocs.map(row => row.center), ...closeDocs.map(row => row.center), ...hubOpening.keys()]);
  const indexes = Object.fromEntries(Object.entries({gl: glPeriod, hubInvoices, glInvoices, groups, detail: rows, openDocs, closeDocs})
    .map(([key, list]) => [key, byCenter(list)]));
  const emptyJv = {a131: 0, a111: 0, a113: 0};
  const summaries = centers.sort((a, b) => a.localeCompare(b)).map(center => {
    const scoped = Object.fromEntries(Object.entries(indexes).map(([key, index]) => [key, index.get(center) ?? []]));
    return summarize(center, {...scoped, coverage, inCtbRange, combined: bu === 'ALL' && (sources.gl?.meta?.bu === 'AHN+ATH' || Boolean(sources.jv)),
      opening: openingJv ? openingJv.get(center) ?? emptyJv : null, closing: closingJv ? closingJv.get(center) ?? emptyJv : null,
      hubOpening: detailed ? hubOpening.get(center) ?? 0 : null,
      documents: {
        opening: sourceOpening ? selectSum(scoped.openDocs, row => account(row, '131'), row => row.side === 'C' ? -creditValue(row) : row.value) : null,
        closing: sourceClosing ? selectSum(scoped.closeDocs, row => account(row, '131'), row => row.side === 'D' ? -row.value : creditValue(row)) : null
      },
      balanceRows: balanceRows.filter(row => row.account === expected131(center))
    });
  });
  const priority = Object.keys(statuses);
  rows.sort((a, b) => priority.indexOf(a.status) - priority.indexOf(b.status) ||
    Math.abs(b.delta112 ?? b.pmlAmount ?? b.gl112 ?? 0) - Math.abs(a.delta112 ?? a.pmlAmount ?? a.gl112 ?? 0) ||
    (a.pmlRef || a.glRef || a.glInvoice || a.crInvoice || '').localeCompare(b.pmlRef || b.glRef || b.glInvoice || b.crInvoice || ''));
  return {
    rows, summaries, total: totalRows(summaries), coverage,
    final: compareHubGl(direct.pml.filter(inBu), direct.gl.filter(inBu),
      {crTotals, crRegions, closing113, period, previous, archive: direct.archived, report,
        ctbLookup: direct.ctbLookup.filter(inBu), inBu, inCtbRange}),
    scopeCounts: {pml: pmlPeriod.length, gl: glPeriod.length, cr: hubInvoices.length},
    eventCount: groups.filter(group => group.event).length,
    notes: {
      unassigned: pmlPeriod.filter(row => row.center === unresolved).length + glPeriod.filter(row => row.center === unresolved).length,
      roster: roster?.size ?? 0, previous, hasOpening: Boolean(detailed || sourceOpening || openingJv), hasClosing: Boolean(sourceClosing || closingJv)
    }
  };
}

import {
  cents, clean, dateDigits, dateText, dayOf, invoiceBelongs, invoiceText, periodInfo, push, sameAmount, upper, voucherOf, words
} from './domain.mjs';

export const sheets = Object.freeze(['Card', 'Trans', 'Cash']);
export const pendingSheet = 'BR chờ phân loại';
export const states = Object.freeze({
  matched: 'Khớp chứng từ', manual: 'Khớp thủ công', now: 'Tiền đang chuyển tháng này', prior: 'Tiền đang chuyển tháng trước',
  alone: 'BR chưa ghép hóa đơn', check: 'Cần kiểm tra', offset: 'Ghép tay, còn lệch tiền'
});
// The largest difference between the Hub and the GL that the user may accept by hand.
const maxGap = 1000;
const gapOf = (amount, base) => (cents(base) - cents(amount)) / 100;
export const gapText = gap => gap ? 'GL ' + (gap > 0 ? 'lớn' : 'nhỏ') + ' hơn Hub ' + Math.abs(gap).toLocaleString('vi-VN') + ' đ' : '';
export const rowNote = row => row.state + (row.gap ? ' · ' + gapText(row.gap) : '');
const severalTokens = 'Nhiều VN_DESC2';
const mark = '\u241f';

const paymentKinds = new Map(Object.entries({
  'Payoo POS|': 'Card', 'Payoo POS|Payoo POS': 'Card', 'Payoo POS|None': 'Card',
  'Installment (Credit Card)|Payoo POS': 'Card', 'Payoo POS - Installment|Payoo POS': 'Card',
  'Online Payments|VNPAY': 'Trans', 'Online Payments|Payoo Online': 'Trans',
  'Online Installment (Credit Card)|': 'Trans', 'Online Installment (Credit Card)|None': 'Trans',
  'Online Installment (Credit Card)|Payoo Online': 'Trans', 'Bank transfer|': 'Trans', 'Bank transfer|None': 'Trans',
  'Online Payments - Installment|Payoo Online': 'Trans', 'Online Payments - Installment|': 'Trans',
  'Online Payments - Installment|None': 'Trans', 'Cash|': 'Cash', 'Cash|None': 'Cash'
}).map(([key, kind]) => [key.toUpperCase(), kind]));

function retailTrade(invoice, sale) {
  const raw = sale.method.toLowerCase().normalize('NFC');
  const [method, bank, kind] = raw.includes('payoo qr') ? ['Online Payments', 'Payoo Online', 'Trans']
    : /chuyển|khoản/.test(raw) ? ['Bank transfer', 'None', 'Trans']
      : /tiền mặt|tien mat/.test(raw) ? ['Cash', 'None', 'Cash'] : ['Payoo POS', 'None', 'Card'];
  return {date: sale.date, invoice, student: sale.student, koc: sale.amount === 200000 ? 'PT' : 'Material',
    amount: sale.amount, method, bank, kind, retail: true};
}

export const receiptMethod = description => {
  const text = ' ' + words(description) + ' ';
  if (/ trans | bank transfer | online | qr/.test(text)) return 'Trans';
  return text.includes(' card ') ? 'Card' : text.includes(' cash ') ? 'Cash' : pendingSheet;
};

const invoiceKey = (sheet, l07, row) => row.invoice > 0 && dayOf(row.date) && l07
  ? [sheet, l07, dayOf(row.date), invoiceText(row.invoice), cents(row.amount), clean(row.student), clean(row.koc)].join(mark) : '';
const receiptKey = (sheet, row) =>
  [sheet, row.l07, row.ref, dayOf(row.date), row.account, row.description, cents(row.amount)].join(mark);

// Only centers in Payment List take part, in the order of the saved directory.
export function centersOf(pml, directory) {
  const known = new Map();
  for (const center of directory) {
    known.set(upper(center.code), center);
    if (center.alias) known.set(upper(center.alias), center);
  }
  const present = new Map();
  for (const row of pml) {
    const center = known.get(upper(row.center));
    const code = center?.code ?? row.center;
    if (!present.has(upper(code))) present.set(upper(code), center ?? {code, series: '', account: '', l07: '', prefix: '', alias: '', business: ''});
  }
  const ordered = directory.filter(center => present.has(upper(center.code)));
  const added = [...present.values()].filter(center => !known.has(upper(center.code)));
  return [...ordered, ...added].map(center => ({...center}));
}

const unique = (map, key, value) => map.set(key, map.has(key) && map.get(key) !== value ? '' : value);

// Missing directory fields are filled only when the source rows point to a single answer.
export function completeCenters(centers, directory, {pml, retail, hd, ctb}) {
  const byCode = new Map();
  for (const center of centers) for (const code of [center.code, center.alias]) if (code) byCode.set(upper(code), center);

  const orders = new Map();
  for (const row of retail) {
    const center = byCode.get(upper(row.center));
    if (!center) continue;
    const order = upper(row.order).replace(/^I/, '');
    const l07 = order.slice(0, Math.max(0, order.indexOf('EC', order.indexOf('.') + 3)));
    if (/\d\./.test(l07) && !l07.includes(' ')) unique(orders, center, l07);
  }
  const owners = new Map(directory.filter(center => center.l07).map(center => [center.l07, center.code]));
  for (const [center, l07] of orders) if (l07) unique(owners, l07, center.code);
  for (const [center, l07] of orders) {
    if (l07 && !center.l07 && owners.get(l07) === center.code) {
      center.l07 = l07;
      center.prefix ||= l07.slice(l07.indexOf('.') + 1);
    }
  }

  if (centers.some(center => !center.series)) {
    const evidence = (row, number, amount, person) => person && number > 0 && dayOf(row.date)
      ? [dayOf(row.date), number, cents(amount), words(person)].join(mark) : '';
    const known = new Set([...directory, ...centers].map(center => center.series).filter(Boolean));
    const invoices = new Map();
    for (const row of pml) {
      const key = evidence(row, row.invoice, row.amount, row.student);
      const center = byCode.get(upper(row.center));
      if (key && center) unique(invoices, key, center);
    }
    const owner = new Map(), candidate = new Map(), seen = new Map();
    for (const row of hd) {
      if (known.has(row.series)) continue;
      for (const person of [row.customer, row.buyer]) {
        const center = invoices.get(evidence(row, row.number, row.total, person));
        if (!center) continue;
        unique(owner, row.series, center);
        if (center.series) continue;
        unique(candidate, center, row.series);
        if (!seen.has(center)) seen.set(center, new Set());
        seen.get(center).add(row.series + mark + row.number);
      }
    }
    for (const [center, series] of candidate) {
      const count = [...seen.get(center)].filter(key => key.startsWith(series + mark)).length;
      if (series && owner.get(series) === center && count >= 2) center.series = series;
    }
  }

  const accounts = new Map(), businesses = new Map();
  for (const row of ctb) {
    if (!row.account.startsWith('131') || !row.business) continue;
    unique(accounts, row.l07, row.account);
    unique(businesses, row.l07, row.business);
  }
  for (const center of centers) {
    center.account ||= accounts.get(center.l07) || '';
    center.business ||= businesses.get(center.l07) || '';
  }
  return centers;
}

export const missingFields = center => [['l07', 'L07'], ['account', 'TK 131'], ['business', 'Business'], ['series', 'ký hiệu hóa đơn']]
  .filter(([field]) => !center[field]).map(([, label]) => label);

function buildReport(center, pml, retail, hd, unknownKinds) {
  const codes = new Set([center.code, center.alias].filter(Boolean).map(upper));
  const raw = new Map(), sales = new Map(), issued = new Set();
  const left = [], right = [], adjustments = [];
  let pmlTotal = 0, retailTotal = 0;
  for (const row of pml) {
    if (!codes.has(upper(row.center))) continue;
    let method = row.method, bank = row.bank || 'None', amount = row.amount;
    if (row.invoice > 0) raw.set(row.invoice, row);
    if (/payoo qr/i.test(method + '|' + bank)) [method, bank] = ['Online Payments', 'Payoo Online'];
    pmlTotal += amount;
    if (/refund/i.test(row.type)) amount = -Math.abs(amount);
    const kind = paymentKinds.get(upper(method + '|' + bank)) ?? '';
    if (!kind && amount) unknownKinds.set(method + ' · ' + bank, (unknownKinds.get(method + ' · ' + bank) ?? 0) + 1);
    left.push({date: row.date, invoice: row.invoice, student: row.student, koc: row.koc, amount, method, bank, kind});
  }
  for (const row of retail) {
    if (!codes.has(upper(row.center))) continue;
    retailTotal += row.amount;
    if (row.invoice <= 0) continue;
    const sale = sales.get(row.invoice);
    if (sale) sale.amount += row.amount;
    else sales.set(row.invoice, {date: row.date, student: row.student, amount: row.amount, method: row.method});
  }
  for (const row of hd) {
    if (!invoiceBelongs(row.series, row.company, center)) continue;
    const entry = {date: row.date, invoice: row.number, buyer: row.buyer || row.customer, total: row.total};
    right.push(entry);
    if (row.number > 0) issued.add(row.number);
    if (words(row.status).includes('dieu chinh')) {
      const source = raw.get(row.number);
      adjustments.push({...entry, status: row.status, method: source?.method ?? '', bank: source?.bank ?? '', type: source?.type ?? ''});
    }
  }
  for (const [invoice, sale] of sales) if (!raw.has(invoice) && !issued.has(invoice)) left.push(retailTrade(invoice, sale));
  left.sort((a, b) => a.invoice - b.invoice);
  right.sort((a, b) => a.invoice - b.invoice);

  const rows = [];
  for (let i = 0, j = 0; i < left.length || j < right.length;) {
    const trade = left[i], bill = right[j];
    const takeTrade = Boolean(trade) && (!bill || trade.invoice <= bill.invoice);
    const takeBill = Boolean(bill) && (!trade || bill.invoice < trade.invoice || (bill.invoice === trade.invoice && bill.invoice > 0));
    let entry = takeTrade ? trade : null;
    if (takeTrade) i++;
    if (takeBill) {
      j++;
      if (!entry && sales.has(bill.invoice)) {
        entry = {...retailTrade(bill.invoice, sales.get(bill.invoice)), date: bill.date};
        sales.delete(bill.invoice);
      }
    }
    rows.push({...entry, bill: takeBill ? bill : null});
  }
  return {code: center.code, l07: center.l07, rows, adjustments, pmlTotal, retailTotal,
    invoiceCount: right.length, invoiceTotal: right.reduce((sum, row) => sum + row.total, 0)};
}

function readLedger(rows, centers, ctb, info) {
  const active = new Map(centers.filter(center => center.l07).map(center => [center.l07, center.code]));
  const vouchers = new Map(), tokens = new Map(), byRef = new Map();
  for (const row of ctb) {
    if (!active.has(row.l07)) continue;
    const key = row.l07 + '|' + upper(row.ref);
    if (!vouchers.has(key)) vouchers.set(key, {month: 0, token: ''});
    const voucher = voucherOf(row.token);
    if (!voucher) continue;
    const entry = vouchers.get(key);
    if (!entry.month) Object.assign(entry, {month: voucher.month, token: voucher.token});
    else {
      if (entry.month !== voucher.month) entry.month = -1;
      if (entry.token !== voucher.token) entry.token = severalTokens;
    }
    const tokenKey = row.l07 + '|' + voucher.token;
    if (!tokens.has(tokenKey)) tokens.set(tokenKey, new Set());
    tokens.get(tokenKey).add(upper(row.ref));
  }
  let linked = false;
  const ledger = rows.filter(row => active.has(row.l07)).map(row => {
    const link = vouchers.get(row.l07 + '|' + upper(row.ref));
    const mixed = link && (link.month === -1 || link.token === severalTokens);
    const prior = !link ? 0 : link.month > 0 && link.month < info.start ? link.month : mixed ? -1 : 0;
    if (link?.month === info.start && info.has(row.date)) linked = true;
    const method = receiptMethod(row.description);
    return {...row, method, center: active.get(row.l07), prior, token: link?.token ?? '', inCtb: Boolean(link),
      current: info.has(row.date), id: receiptKey(method, row)};
  });
  for (const entry of ledger) push(byRef, entry.l07 + '|' + upper(entry.ref), entry);
  return {ledger, tokens, byRef, linked};
}

function findPosting(trade, sheet, center, books, info) {
  const day = dayOf(trade.date);
  if (!center.l07 || !day || trade.invoice <= 0 || trade.invoice >= 1e8 || !Number.isInteger(trade.invoice)) return {};
  const suffix = dateDigits(day) + invoiceText(trade.invoice);
  const refs = [center.l07.slice(-3), center.prefix].filter(prefix => prefix?.length === 3)
    .map(prefix => books.tokens.get(center.l07 + '|' + prefix + suffix)).find(Boolean);
  if (!refs) return {};
  const current = [], later = [];
  for (const ref of refs) {
    for (const entry of books.byRef.get(center.l07 + '|' + ref) ?? []) {
      if (entry.method !== sheet || !sameAmount(entry.amount, trade.amount) || entry.prior !== 0) continue;
      if (entry.current) current.push(entry);
      else if (entry.date >= info.end) later.push(entry);
    }
  }
  return {tracked: true, posting: current.length === 1 ? current[0] : null,
    future: !current.length && later.length === 1 ? later[0] : null};
}

export function receiptNote(entry) {
  if (!entry.inCtb) return entry.ref + ' của GL · RUN112 dòng ' + entry.no + ' · Không thấy cặp BR + L07 ' + entry.l07 + ' trên CTB.';
  if (voucherOf(entry.token)) return entry.ref + ' của GL = ' + entry.token + ' của CTB, không có trong PML.';
  return entry.token ? entry.ref + ' của GL có nhiều VN_DESC2 trên CTB.' : entry.ref + ' của GL chưa có VN_DESC2 hợp lệ trên CTB.';
}

const withReceipt = entry => ({ref: entry.ref, refDate: entry.date, account: entry.account, description: entry.description,
  base: entry.amount, br: entry.id, glRow: entry.no, token: entry.token, inCtb: entry.inCtb});

function centerPayments(center, report, books, info, options, output) {
  const {pairs, auto, marks, moved, earlyDays} = options;
  const {ledger} = books;
  const trades = report.rows.filter(row => row.kind && row.amount);
  const active = ledger.some(entry => entry.l07 === center.l07 && entry.current);
  const found = new Map(trades.map(trade => [trade, findPosting(trade, trade.kind, center, books, info)]));
  const firstMatched = Math.min(...trades.filter(trade => trade.amount > 0 && found.get(trade).posting).map(trade => trade.invoice));

  // A receipt picked by hand can sit on another tab, so picks are settled for all tabs at once.
  const entries = ledger.filter(entry => entry.l07 === center.l07 && entry.current && entry.prior <= 0);
  const count = (items, key) => items.reduce((map, item) => map.set(key(item), (map.get(key(item)) ?? 0) + 1), new Map());
  const id = trade => invoiceKey(trade.kind, center.l07 || center.code, trade);
  const invoiceCounts = count(trades, id), receiptCounts = count(entries, entry => entry.id);
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const chosen = new Map(), reserved = new Set();
  for (const [key, times] of invoiceCounts) {
    const entry = key && times === 1 ? byId.get(pairs.get(key)) : null;
    if (entry && receiptCounts.get(entry.id) === 1) {
      chosen.set(key, entry);
      reserved.add(entry);
    }
  }
  const settled = trades.map(trade => {
    const key = id(trade);
    const match = found.get(trade);
    const hand = chosen.get(key);
    const posting = hand ?? (reserved.has(match.posting) ? null : match.posting);
    return {trade, key, hand: Boolean(hand), posting, tracked: match.tracked || Boolean(hand), future: match.future};
  });
  const claims = count(settled.filter(line => line.posting), line => line.posting);
  const used = new Set([...claims].filter(([, times]) => times === 1).map(([entry]) => entry));

  for (const sheet of sheets) {
    const lines = settled.filter(line => line.trade.kind === sheet);
    const pending = entries.filter(entry => entry.method === sheet && !used.has(entry));
    const review = new Map();
    for (const entry of [...pending, ...lines.map(line => line.future).filter(Boolean)]) push(review, cents(entry.amount), entry);

    for (const {trade, key, hand, posting, tracked, future} of lines) {
      const row = {sheet, l07: center.l07, center: center.code, id: key, date: trade.date, invoice: trade.invoice, student: trade.student,
        koc: trade.koc, amount: trade.amount, method: trade.method, bank: trade.bank, tone: '', state: '', now: 0, prior: 0};
      output.push(row);
      if (!options.ready) { row.state = 'Chưa nạp RUN112'; continue; }
      row.tone = 'orange';
      row.state = 'Chưa đủ dữ liệu hóa đơn';
      const day = dayOf(trade.date);
      const dayOfMonth = Number(dateDigits(day).slice(0, 2));
      if (used.has(posting)) {
        Object.assign(row, withReceipt(posting), {tone: 'green', state: hand ? states.manual : states.matched, auto: hand && auto.has(key)});
        if (posting.method !== sheet) row.receiptSheet = posting.method;
        const gap = hand ? gapOf(trade.amount, posting.amount) : 0;
        if (gap) row.gap = gap;
      } else if (future) {
        row.state = 'BR về ' + dateText(future.date) + ' ' + future.ref;
        if (books.linked && trade.amount > 0) row.tone = 'yellow';
      } else if (!active) {
        row.state = center.l07 ? 'Chưa thấy BR đủ điều kiện của center trên RUN112 trong kỳ' : 'Center chưa có L07';
      } else if (tracked || posting) {
        row.state = 'Kiểm tra REFERENCE / số tiền';
      } else if (trade.invoice > 0 && day) {
        const receipts = review.get(cents(trade.amount)) ?? [];
        if (dayOfMonth <= earlyDays || (dayOfMonth <= 7 && earlyDays > 0 && trade.invoice < firstMatched && Number.isFinite(firstMatched))) {
          row.state = 'Nghi xuất bù đầu tháng';
        } else if (receipts.some(entry => dayOf(entry.date) >= day && dayOf(entry.date) - day <= 7)) {
          row.state = 'Có BR cùng tiền, chưa rõ liên kết';
        } else if (trade.amount > 0 && books.linked) {
          row.tone = 'yellow';
          row.state = states.now;
        }
      }
      if (row.tone !== 'green' && marks.has(key)) {
        row.marked = true;
        row.tone = marks.get(key) ? 'yellow' : 'orange';
        row.state = marks.get(key) ? states.now : states.check;
      }
      if (row.tone === 'yellow') row.now = trade.amount;
    }
    for (const entry of pending) {
      const away = moved.has(entry.id);
      output.push({sheet: away ? pendingSheet : sheet, from: sheet, l07: center.l07, center: center.code, id: '', ...withReceipt(entry),
        now: 0, prior: 0, tone: 'orange', single: receiptCounts.get(entry.id) === 1,
        state: away ? entry.ref + ' · Chuyển từ ' + sheet + ' · Chờ phân loại' : receiptNote(entry)});
    }
  }
}

const poolKey = (l07, amount) => l07 + '|' + cents(amount);

function receiptPools(rows, info) {
  const pools = new Map();
  for (const row of rows) {
    if (!sheets.includes(row.sheet)) continue;
    const key = row.sheet + '|' + poolKey(row.l07, row.id ? row.amount : row.base ?? row.amount);
    if (!pools.has(key)) pools.set(key, {invoices: [], receipts: []});
    const pool = pools.get(key);
    if (row.id && !row.ref) pool.invoices.push(row);
    else if (!row.id && row.ref && !row.amount && row.single) pool.receipts.push(row);
  }
  return row => {
    if (!row.id || !row.l07 || !info.has(row.date) || (row.ref && row.state !== states.manual)) return {choices: [], others: 0};
    const pool = pools.get(row.sheet + '|' + poolKey(row.l07, row.amount)) ?? {invoices: [], receipts: []};
    const suffix = dateDigits(row.date) + invoiceText(row.invoice);
    const rank = item => [item.token.endsWith(suffix) ? 0 : 1, Math.abs(dayOf(item.refDate) - dayOf(row.date)), item.refDate, item.ref, item.glRow];
    const choices = pool.receipts.filter(item => !item.taken).map(item => ({item, rank: rank(item)})).sort((a, b) => {
      const at = a.rank.findIndex((value, index) => value !== b.rank[index]);
      return at < 0 ? 0 : a.rank[at] < b.rank[at] ? -1 : 1;
    }).map(({item}) => item);
    return {choices, others: pool.invoices.filter(item => item !== row && !item.taken).length};
  };
}

export function receiptChoices(result, id) {
  const matches = result.payments.filter(row => row.id === id);
  if (matches.length !== 1) throw Error(matches.length ? 'Có nhiều dòng hóa đơn giống nhau. Kiểm tra dòng trùng trước khi chọn BR.' : 'Không còn thấy hóa đơn này.');
  const {choices, others} = receiptPools(result.payments, periodInfo(result.period))(matches[0]);
  return {row: matches[0], others, choices: choices.map(({br, ref, refDate, token, inCtb, glRow, base}) => ({br, ref, refDate, token, inCtb, glRow, base}))};
}

function pickSingles(rows, info, blocked) {
  const choose = receiptPools(rows, info);
  const times = rows.reduce((map, row) => row.id ? map.set(row.id, (map.get(row.id) ?? 0) + 1) : map, new Map());
  const picks = [];
  for (const row of rows) {
    if (!row.id || row.ref || times.get(row.id) !== 1) continue;
    const {choices, others} = choose(row);
    row.choices = choices.length;
    if (choices.length !== 1 || others || blocked.has(row.id)) continue;
    choices[0].taken = row.taken = true;
    picks.push([row.id, choices[0].br]);
  }
  return picks;
}

// A receipt can carry the VN_DESC2 of an invoice and still not match it: the customer paid another way
// than the Hub recorded, or a slightly different amount. The user decides whether to pair them.
function linkInvoices(rows, info) {
  const key = (l07, invoice) => l07 + '|' + invoice;
  const near = (row, item) => Math.sign(row.amount) === Math.sign(item.base) && Math.abs(gapOf(row.amount, item.base)) <= maxGap &&
    (row.sheet !== item.sheet || gapOf(row.amount, item.base) !== 0);
  const about = (from, {sheet, gap}) => (sheet === from.sheet ? '' : ' ở sheet ' + sheet) + (gap ? ', ' + gapText(gap) : '');
  const times = rows.reduce((map, row) => row.id ? map.set(row.id, (map.get(row.id) ?? 0) + 1) : map, new Map());
  const invoices = new Map();
  for (const row of rows) {
    if (row.id && row.l07 && times.get(row.id) === 1 && info.has(row.date) && (!row.ref || row.state === states.manual)) {
      push(invoices, key(row.l07, dateDigits(row.date) + invoiceText(row.invoice)), row);
    }
  }
  for (const item of rows) {
    const voucher = !item.id && item.single ? voucherOf(item.token) : null;
    const same = voucher ? (invoices.get(key(item.l07, voucher.token.slice(3))) ?? []).filter(row => near(row, item)) : [];
    for (const row of same) {
      const gap = gapOf(row.amount, item.base);
      (row.across ??= []).push({sheet: item.sheet, br: item.br, ref: item.ref, refDate: item.refDate, base: item.base, glRow: item.glRow, gap});
      (item.across ??= []).push({sheet: row.sheet, id: row.id, invoice: row.invoice, date: row.date, student: row.student, amount: row.amount, ref: row.ref ?? '', gap});
      if (!row.ref && row.tone === 'orange' && !row.marked) row.state = 'Cùng hóa đơn với ' + row.across.map(other => other.ref + about(row, other)).join('; ');
    }
    if (same.length && item.sheet !== pendingSheet) {
      item.state = item.ref + ' của GL = ' + item.token + ' của CTB, cùng hóa đơn với ' + item.across.map(other => invoiceText(other.invoice) + about(item, other)).join('; ') + '.';
    }
  }
}

export const emptyDecisions = () => ({pairs: {}, moved: [], marks: {}, earlyDays: 3});

export function reconcile({period, directory, sources, decisions = emptyDecisions()}) {
  const info = periodInfo(period);
  const pml = sources.pml?.rows ?? [], retail = sources.retail?.rows ?? [], hd = sources.hd?.rows ?? [], ctb = sources.ctb?.rows ?? [];
  if (!pml.length) throw Error('Nạp Payment List trước khi đối soát.');
  const centers = completeCenters(centersOf(pml, directory), directory, {pml, retail, hd, ctb});
  const unknownKinds = new Map();
  const reports = centers.map(center => buildReport(center, pml, retail, hd, unknownKinds));
  const books = readLedger(sources.gl?.rows ?? [], centers, ctb, info);
  const userPairs = Object.entries(decisions.pairs);
  const pairs = new Map(userPairs.filter(([, br]) => br));
  const blocked = new Set(userPairs.filter(([, br]) => !br).map(([id]) => id));
  const auto = new Set();
  const options = {pairs, auto, marks: new Map(Object.entries(decisions.marks)), moved: new Set(decisions.moved),
    earlyDays: decisions.earlyDays, ready: Boolean(sources.gl)};
  let payments;
  for (let round = 0; round < 12; round++) {
    payments = [];
    centers.forEach((center, index) => centerPayments(center, reports[index], books, info, options, payments));
    const picks = pickSingles(payments, info, blocked);
    if (!picks.length) break;
    for (const [id, br] of picks) {
      pairs.set(id, br);
      auto.add(id);
    }
  }
  const prior = [], paired = new Set(payments.filter(row => row.id && row.br).map(row => row.br));
  const repeats = books.ledger.reduce((map, entry) => map.set(entry.id, (map.get(entry.id) ?? 0) + 1), new Map());
  for (const entry of books.ledger) {
    if (!entry.current) continue;
    if (entry.prior > 0) prior.push({...entry, month: entry.prior});
    else if (entry.method === pendingSheet && !paired.has(entry.id)) {
      payments.push({sheet: pendingSheet, l07: entry.l07, center: entry.center, id: '', ...withReceipt(entry), now: 0, prior: 0, tone: 'orange',
        single: repeats.get(entry.id) === 1, state: 'RUN112 dòng ' + entry.no + ' · Chưa xác định Card/Cash/Trans từ diễn giải.'});
    }
  }
  linkInvoices(payments, info);
  prior.sort((a, b) => a.l07.localeCompare(b.l07) || a.date - b.date || a.ref.localeCompare(b.ref));

  const warnings = [];
  const active = new Set(centers.map(center => upper(center.code)).concat(centers.map(center => upper(center.alias)).filter(Boolean)));
  const outside = [...new Set(retail.filter(row => !active.has(upper(row.center))).map(row => row.center))];
  if (unknownKinds.size) warnings.push('Payment List có cách thu chưa biết: ' + [...unknownKinds].map(([name, n]) => name + ' (' + n + ' dòng)').join(', ') + '.');
  if (outside.length) warnings.push('RT01 có ' + outside.length + ' center không có trong Payment List nên chưa vào đối soát: ' + outside.join(', ') + '.');
  if (sources.hd && !reports.some(report => report.invoiceCount)) warnings.push('Hóa đơn bán ra chưa có dòng nào khớp ký hiệu của các center.');
  if (sources.gl && !sources.ctb) warnings.push('Chưa có CTB nên chưa nối được BR với số hóa đơn.');
  else if (sources.gl && !books.linked) warnings.push('CTB chưa có BR nào mang VN_DESC2 của kỳ ' + info.label + '.');
  for (const center of centers) {
    const missing = missingFields(center).filter(label => label !== 'ký hiệu hóa đơn' || sources.hd);
    if (missing.length) warnings.push(center.code + ' thiếu ' + missing.join(', ') + '.');
  }
  return {period, centers, reports, payments, prior, warnings, ready: options.ready, linked: books.linked};
}


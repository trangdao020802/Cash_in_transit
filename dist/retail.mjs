import {clean, parseAmount, push, upper, words} from './domain.mjs';

const payoo = [/payoo qr/, ['Online Payments', 'Payoo Online', 'Trans']];
const ways = [payoo, [/chuyển|khoản/, ['Bank transfer', 'None', 'Trans']], [/tiền mặt|tien mat/, ['Cash', 'None', 'Cash']]];
// The way RT01 names a payment, as Payment List would: [method, card type bank, sheet].
export const retailWay = method => {
  const text = method.toLowerCase().normalize('NFC');
  return ways.find(([pattern]) => pattern.test(text))?.[1] ?? ['Payoo POS', 'None', 'Card'];
};

// One product line of RT01. B and PT are goods and tests that need an invoice, AE is booked to account 632.
export function saleOf({raw = [], amount = 0}) {
  const code = upper(raw[9]), status = clean(raw[7]), price = clean(raw[12]) ? parseAmount(raw[12]) : amount;
  return {code, name: clean(raw[10]), quantity: raw[11] ?? '', price, amount, status, paid: words(status) === 'paid', billed: clean(raw[5]) !== '',
    kind: /^(?:B|PT)/.test(code) ? 'retail' : code.startsWith('AE') ? 'cost' : code ? 'other' : ''};
}

// As in the workbook, only lines with an invoice are part of the totals.
export const counted = row => clean(row.raw?.[5]) !== '';

const unbilled = 'RT01 đã Paid, chưa có hóa đơn', booked = 'Sửa TK thành 632';

// The RT01 orders that need someone to act, one row for each order: goods sold without an invoice,
// and AE goods, which belong to account 632 with or without one.
export function openOrders(centers, retail) {
  const owners = new Map(centers.flatMap(center => [center.code, center.alias].filter(Boolean).map(code => [upper(code), center])));
  const orders = new Map();
  for (const row of retail) {
    const center = owners.get(upper(row.center)), sale = saleOf(row);
    if (!center || sale.price === 0) continue;
    const issue = sale.kind === 'cost' && (sale.billed || sale.paid) ? booked : sale.kind === 'retail' && !sale.billed && sale.paid ? unbilled : '';
    if (issue) push(orders, center.code + '|' + (row.order || 'Dòng ' + row.no), {row, center, sale, issue});
  }
  return [...orders.values()].map(lines => {
    const [{row, center, sale}] = lines, [method, bank, sheet] = retailWay(row.method), issues = [unbilled, booked].filter(name => lines.some(line => line.issue === name));
    return {order: row.order, orders: row.order ? [row.order] : [], center: center.code, l07: center.l07, sheet, date: row.date, invoice: Math.max(0, ...lines.map(line => line.row.invoice)), student: row.student,
      koc: 'RT01', method, bank, amount: lines.reduce((sum, line) => sum + line.row.amount, 0), status: sale.status, tone: 'orange', state: issues.join(' · '), unbilled: issues.includes(unbilled), booked: issues.includes(booked),
      items: lines.map(({sale: {code, name, quantity, amount}, issue}) => ({code, name, quantity, amount, issue}))};
  }).sort((a, b) => a.center.localeCompare(b.center) || (a.date ?? 0) - (b.date ?? 0));
}

export function otherProducts(centers, retail) {
  const codes = new Set(centers.flatMap(center => [center.code, center.alias].filter(Boolean).map(upper))), found = new Map();
  for (const row of retail) {
    const sale = saleOf(row);
    if (codes.has(upper(row.center)) && sale.kind === 'other' && sale.price !== 0 && !sale.billed && sale.paid) found.set(sale.code, (found.get(sale.code) ?? 0) + 1);
  }
  return found;
}

import {clean, dateText, dayOf, upper, words} from './domain.mjs';

// The weekdays a center hands in its cash, numbered as in Vietnamese and in Excel's WEEKDAY: 2 is Monday, 7 is Saturday.
// This file holds no real schedule. The user loads one from a file and the browser keeps it.
export function parseDays(value) {
  const days = (clean(value).match(/\d+/g) ?? []).map(Number);
  return days.every(day => day >= 2 && day <= 7) ? [...new Set(days)].sort() : [];
}
export const daysText = days => days.map(day => 'thứ ' + day).join(' và ');

// TODAY() - MOD(WEEKDAY(TODAY()) - day; 7), and the nearest one for a center with several days.
export const lastCashDay = (days, today) => Math.max(...days.map(day => dayOf(today) - (dayOf(today) - day) % 7));

// When a late center should have handed in its cash, for the guide of an invoice and the message to the center.
export const dueText = ({due, days, closed}) => 'ngày nộp ' + (closed ? 'cuối trong kỳ' : 'gần nhất') + ' là ' + (days ? dateText(due) + ', đã trễ ' + days + ' ngày.' : 'hôm nay, ' + dateText(due) + '.');

const labels = {code: ['centre code gcm', 'center code gcm', 'center'], l07: ['centre code', 'center code', 'l07'], days: ['ngay kiem tien cash count date', 'ngay kiem tien', 'cash count date', 'thu nop tien mat']};

// The rows of a cash count schedule, or none when the file has no such table.
export function readCashDays(sheets) {
  for (const {rows} of sheets) {
    let columns = null;
    const found = [];
    for (const {no, cells} of rows) {
      if (columns) {
        const code = clean(cells[columns.code]), days = parseDays(cells[columns.days]);
        if (!code) continue;
        if (!days.length) throw Error('Lịch nộp tiền mặt của ' + code + ' (dòng ' + no + ') cần ghi từ Thứ 2 đến Thứ 7.');
        found.push({code, l07: upper(cells[columns.l07]), cashDays: days.join(', ')});
        continue;
      }
      const heads = Array.from(cells, words), at = Object.fromEntries(Object.entries(labels).map(([name, options]) => [name, heads.findIndex(head => options.includes(head))]));
      if (at.code >= 0 && at.days >= 0) columns = at;
    }
    if (found.length) return found;
  }
  return [];
}

// The schedule writes some codes another way: BN01 for BN1, or the L07 ending instead of the Hub's.
const plain = code => upper(code).replace(/^([A-Z]+)0+(?=\d)/, '$1');
export function assignCashDays(rows, directory, others = []) {
  const codes = new Map([...others, ...directory.map(center => center.code)].map(code => [plain(code), code]));
  const owners = new Map(directory.filter(center => center.l07).map(center => [center.l07, center.code]));
  const found = new Map(), unknown = [];
  for (const {code, l07, cashDays} of rows) {
    const owner = codes.get(plain(code)) ?? owners.get(l07);
    owner ? found.set(owner, cashDays) : unknown.push(code);
  }
  return {found, unknown};
}

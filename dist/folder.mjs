import {clean, dayOf, isSharedSeries, periodInfo, push, sharedCenter, upper, words} from './domain.mjs';
import {lateDays} from './hub-protocol.mjs';
import {joinSources, locateSource, readSource, sourceKinds, sourceLabel} from './sources.mjs';

// What is remembered about a file is dropped when this number changes. Raise it with every change
// to how a file is recognized or read.
export const lookVersion = 3;

// Files of one source share the work by these: a newer file replaces an older one only for the
// centers, invoice series or regions that it holds itself.
const shares = {
  pml: row => upper(row.center),
  retail: row => upper(row.center),
  hd: row => upper(row.series) + (isSharedSeries(row.series) ? '|' + sharedCenter(row.company) : ''),
  ctb: row => row.business,
  gl: () => ''
};
export const shareOf = (kind, row) => shares[kind](row);
const cellOf = (kind, row) => shareOf(kind, row) + '\t' + (kind === 'gl' ? 0 : dayOf(row.date));

// The sources whose table is in a file, by the columns of the table and never by the name of the file.
export const kindsIn = sheets => sourceKinds.filter(kind => {
  try { return Boolean(locateSource(kind, sheets).sheet); } catch { return false; }
});

// The source that an unknown file looks most like, when at least half of the needed columns are there.
function nearest(sheets) {
  const likeness = ({score = 0, missing = []}) => score / (score + missing.length || 1);
  const [close] = sourceKinds.filter(kind => kind !== 'gl').map(kind => ({kind, ...locateSource(kind, sheets).hint})).sort((a, b) => likeness(b) - likeness(a));
  return likeness(close) >= 0.5 ? {near: 'Giống ' + sourceLabel(close.kind) + ' nhất, nhưng thiếu cột ' + close.missing.join(', ') + '.'} : {};
}

// Tells what a file holds for a period: its kind, its rows, and one cell for every share and day in it.
// `other` marks a file of another period, `mixed` a workbook that already gathers several sources.
export function inspect(sheets, period, name) {
  const kinds = kindsIn(sheets);
  if (kinds.length !== 1) return kinds.length ? {mixed: true} : nearest(sheets);
  const [kind] = kinds, info = periodInfo(period);
  let source;
  try {
    source = readSource(kind, sheets, period, name);
  } catch (error) {
    return error.other ? {kind, other: true} : {kind, error: error.message};
  }
  if (kind === 'ctb') {
    if (!source.rows.some(row => row.date)) return {kind, error: 'CTB không có cột T_DATE nên web không biết file này của kỳ nào.'};
    source.rows = source.rows.filter(row => row.date >= info.start && row.date < info.end + lateDays);
  }
  if (!source.rows.length) return {kind, other: true};
  const days = source.rows.map(row => dayOf(row.date)).filter(day => day >= info.start && day < info.end + lateDays);
  return {kind, source, cells: [...new Set(source.rows.map(row => cellOf(kind, row)))], from: Math.min(...days), to: Math.max(...days)};
}

// Picks the files to use, newest first. An older file adds only what no newer one covers, such as
// another region or the first half of the month. Files chosen `byHand` are all meant, so each is used whole,
// except RUN112, which always comes from one file. Returns {kind: [{...file, cells: Set}]}.
export function choose(files, byHand = false) {
  const picks = {};
  for (const file of files.filter(item => item.cells).sort((a, b) => b.time - a.time || b.name.localeCompare(a.name))) {
    const newer = picks[file.kind] ??= [];
    const free = byHand && file.kind !== 'gl' ? file.cells : file.cells.filter(cell => {
      const [share, day] = cell.split('\t');
      return !newer.some(item => item.shares.has(share) && (!Number(day) || (day >= item.from && day <= item.to)));
    });
    if (free.length) newer.push({...file, cells: new Set(free), shares: new Set(file.cells.map(cell => cell.split('\t')[0]))});
  }
  return picks;
}

export const keepCells = (source, cells) => ({...source, rows: source.rows.filter(row => cells.has(cellOf(source.kind, row)))});

// Joins files of one source, where a repeated line counts once. A payment that two files write differently is
// either two payments or one that was changed between two exports: both lines stay, and the note says so.
const codeColumns = {pml: [4], retail: [4, 9]}, newestOnly = ' Nếu đây là hai lần xuất của cùng một báo cáo, chỉ nạp file mới nhất.';
export function joinFiles(parts) {
  let joined;
  try {
    joined = joinSources(parts);
  } catch (error) {
    throw Error(error.message + newestOnly);
  }
  const columns = codeColumns[joined.kind];
  if (!columns || parts.length < 2) return joined;
  const stays = new Set(joined.rows), seen = new Set(), keyOf = row => JSON.stringify([row.center, row.date, row.amount, ...columns.map(index => clean(row.raw[index]))]);
  let unsure = 0;
  for (const {rows} of parts) {
    unsure += rows.filter(row => stays.has(row) && seen.has(keyOf(row))).length;
    for (const row of rows) seen.add(keyOf(row));
  }
  return unsure ? {...joined, notes: [...joined.notes, unsure + ' dòng cùng center, mã, ngày và số tiền nhưng khác nội dung giữa các file, web giữ cả hai.' + newestOnly]} : joined;
}

// The place of the branch that sells on an invoice, '' for the head office. VNPT and the tax portal
// write the same name in different cases, and only VNPT puts "Chi nhánh" in front.
export function branchOf(company) {
  const name = words(company);
  return name.match(/ tai (?:tinh |thanh pho |tp )?(.+)$/)?.[1] ?? (name.startsWith('chi nhanh') ? name : '');
}

// Divides invoice files between the free slots, one seller to a slot: the head office belongs to account 1
// and a branch to account 2. Returns [[slot, files]].
export function assign(files, free) {
  const sellers = new Map(), size = list => list.reduce((sum, {source}) => sum + source.rows.length, 0);
  for (const file of files) {
    const names = new Set(file.source.rows.map(row => branchOf(row.company)));
    push(sellers, names.size === 1 ? [...names][0] : '', file);
  }
  const groups = [...sellers].sort(([a, one], [b, two]) => Boolean(a) - Boolean(b) || size(two) - size(one));
  const open = groups.length === 1 && groups[0][0] ? free.slice(-1) : free;
  return open.map((slot, index) => [slot, (index === open.length - 1 ? groups.slice(index) : groups.slice(index, index + 1)).flatMap(([, list]) => list)]).filter(([, list]) => list.length);
}

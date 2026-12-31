import {dayOf, isSharedSeries, periodInfo, sharedCenter, upper} from './domain.mjs';
import {lateDays} from './hub-protocol.mjs';
import {locateSource, readSource, sourceKinds} from './sources.mjs';

// What is remembered about a file is dropped when this number changes. Raise it with every change
// to how a file is recognized or read.
export const lookVersion = 1;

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

// Tells what a file holds for a period: its kind, its rows, and one cell for every share and day in it.
// `other` marks a file of another period, `mixed` a workbook that already gathers several sources.
export function inspect(sheets, period, name) {
  const kinds = sourceKinds.filter(kind => {
    try { return Boolean(locateSource(kind, sheets).sheet); } catch { return false; }
  });
  if (kinds.length !== 1) return kinds.length ? {mixed: true} : {};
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
// another region or the first half of the month. Returns {kind: [{...file, cells: Set}]}.
export function choose(files) {
  const picks = {};
  for (const file of files.filter(item => item.cells).sort((a, b) => b.time - a.time || b.name.localeCompare(a.name))) {
    const newer = picks[file.kind] ??= [];
    const free = file.cells.filter(cell => {
      const [share, day] = cell.split('\t');
      return !newer.some(item => item.shares.has(share) && (!Number(day) || (day >= item.from && day <= item.to)));
    });
    if (free.length) newer.push({...file, cells: new Set(free), shares: new Set(file.cells.map(cell => cell.split('\t')[0]))});
  }
  return picks;
}

export const keepCells = (source, cells) => ({...source, rows: source.rows.filter(row => cells.has(cellOf(source.kind, row)))});

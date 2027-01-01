import {assignCashDays, parseDays, readCashDays} from './cash-days.mjs';
import {builtDirectory, directoryVersion} from './center-directory.mjs';
import {centerIds, regions} from './centers.mjs';
import {clean, monthLabel, periodInfo, serialOf, upper, words} from './domain.mjs';
import {centerBundle, journalWorkbook, periodWorkbook, rawWorkbook} from './export-files.mjs';
import {assign, branchOf, choose, inspect, joinFiles, keepCells, kindsIn, lookVersion, shareOf} from './folder.mjs';
import {voidStates} from './hub-protocol.mjs';
import {centerTotals, carryList, checkSummary, defaultVoucher, journal, settleCarried, totalPub} from './reports.mjs';
import {lacksColumns, rawTable} from './raw-data.mjs';
import {emptyDecisions, missingFields, receiptChoices, reconcile} from './reconcile.mjs';
import {mergeInvoices, readDirectory, readSource, sourceLabel} from './sources.mjs';
import {readSheets} from './workbook.mjs';

const slots = {pml: 'pml', retail: 'retail', ctb: 'ctb', gl: 'gl', hd1: 'hd', hd2: 'hd'};
const rawFiles = {pml: 'PAYMENT_LIST', retail: 'RT01', ctb: 'CTB', gl: 'RUN112', hd1: 'HOA_DON_TK1', hd2: 'HOA_DON_TK2'};
const slotLabel = slot => sourceLabel(slots[slot]) + ({hd1: ' · tài khoản 1', hd2: ' · tài khoản 2'}[slot] ?? '');
const fields = ['series', 'account', 'l07', 'prefix', 'alias', 'business', 'cashDays'];
const now = new Date();
const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
const blank = period => ({period, slots: {}, decisions: emptyDecisions(), vouchers: {}});

let settings = {period: today, region: 'north', centers: [...regions.north.centers]};
let directory = [];
let space = blank(settings.period);
let carried = [];
let result = null, problem = '', stored = true;
// The folder the user chose, what is known of its files for the open period, and the rows read so far.
let folder = null, looked = {}, listed = [];
const parsed = new Map();
let queue = Promise.resolve();

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('zhn-reconciliation', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('workspace');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
database.catch(() => {});

async function load(key) {
  try {
    const store = (await database).transaction('workspace').objectStore('workspace');
    return await new Promise((resolve, reject) => {
      const request = store.get('v2:' + key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch {
    stored = false;
    return undefined;
  }
}

async function save(entries) {
  try {
    const transaction = (await database).transaction('workspace', 'readwrite');
    const store = transaction.objectStore('workspace');
    for (const [key, value] of Object.entries(entries)) value === null ? store.delete('v2:' + key) : store.put(value, 'v2:' + key);
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
    stored = true;
  } catch {
    stored = false;
  }
}

const saveSpace = () => save({['period:' + space.period]: space});

function previous(period) {
  const [year, month] = period.split('-').map(Number);
  return month === 1 ? year - 1 + '-12' : year + '-' + String(month - 1).padStart(2, '0');
}

async function open(period) {
  periodInfo(period);
  settings.period = period;
  space = {...blank(period), ...await load('period:' + period)};
  carried = await load('carry:' + previous(period)) ?? [];
  const known = await load('files:' + period);
  looked = known?.version === lookVersion ? known.files : {};
  listed = [];
  parsed.clear();
}

const currentSources = () => {
  const {pml, retail, ctb, gl, hd1, hd2} = space.slots;
  const bills = [hd1, hd2].filter(Boolean).map(slot => slot.source);
  return {pml: pml?.source, retail: retail?.source, ctb: ctb?.source, gl: gl?.source, hd: bills.length ? {rows: mergeInvoices(bills)} : undefined};
};

// Runs the workbook's rules on whatever is loaded and keeps what later periods need.
async function compute() {
  const at = new Date();
  result = null;
  problem = '';
  if (!space.slots.pml) return;
  try {
    result = reconcile({period: space.period, directory, sources: currentSources(), decisions: space.decisions,
      today: serialOf(at.getFullYear(), at.getMonth() + 1, at.getDate())});
  } catch (error) {
    problem = error.message;
    return;
  }
  let learned = false;
  for (const center of result.centers) {
    let entry = directory.find(item => item.code === center.code);
    if (!entry) {
      if (!center.l07) continue;
      directory.push(entry = {code: center.code, series: '', account: '', l07: '', prefix: '', alias: '', business: ''});
    }
    for (const field of fields) {
      if (!entry[field] && center[field]) {
        entry[field] = center[field];
        learned = true;
      }
    }
  }
  if (learned) await save({directory});
  if (result.ready) await save({['carry:' + space.period]: carryList(result)});
}

function warnings() {
  const list = [...result.warnings];
  const missing = [['retail', 'RT01'], ['ctb', 'CTB'], ['gl', 'RUN112']].filter(([key]) => !space.slots[key]).map(([, name]) => name);
  if (!space.slots.hd1 && !space.slots.hd2) missing.push('hóa đơn bán ra');
  if (missing.length) list.unshift('Chưa nạp ' + missing.join(', ') + ' nên kết quả chưa đầy đủ.');
  const canceled = [space.slots.hd1, space.slots.hd2].filter(Boolean).flatMap(slot => slot.source.rows).filter(row => voidStates.some(state => words(state) === words(row.status)));
  if (canceled.length) {
    list.push(canceled.length + ' hóa đơn đã hủy hoặc bị thay thế vẫn được cộng vào tổng hóa đơn như trong file Excel: ' +
      canceled.slice(0, 5).map(row => row.series + ' ' + row.number).join(', ') + (canceled.length > 5 ? '…' : '') + '.');
  }
  return list;
}

// The Payment List contract or the RT01 orders behind a row, each with its Hub address when the Hub gave one.
function withPapers(row) {
  const {pml, retail} = space.slots, codes = row.contract ? [row.contract] : row.orders ?? [], links = (row.contract ? pml : retail)?.links ?? {};
  return codes.length ? {...row, papers: codes.map(code => [code, links[upper(code)] ?? ''])} : row;
}

function snapshot() {
  const view = {settings, stored, problem, directory, period: space.period, decisions: {earlyDays: space.decisions.earlyDays}, vouchers: space.vouchers, folder, files: listed, hold: Boolean(space.hold),
    slots: Object.fromEntries(Object.entries(space.slots).map(([key, slot]) => [key, slot.meta])), carriedCount: carried.length};
  const ctb = space.slots.ctb?.source.rows ?? [];
  view.carried = settleCarried(carried, ctb);
  view.carriedPeriod = monthLabel(periodInfo(previous(space.period)).start);
  if (!result) return view;
  const checks = checkSummary(result);
  const {lines, skipped} = journal(result, space.vouchers);
  view.result = {
    ready: result.ready, linked: result.linked, unscheduled: result.unscheduled, warnings: warnings(), payments: [...result.payments, ...result.orders].map(withPapers), prior: result.prior,
    centers: result.centers.map((center, index) => ({...center, missing: missingFields(center), totals: centerTotals(result.reports[index]), check: checks[index],
      pml: result.reports[index].pmlTotal, retail: result.reports[index].retailTotal, pub: totalPub(result.reports[index])})),
    journal: lines, skipped, businesses: [...new Set(result.centers.map(center => center.business).filter(Boolean))].sort(), voucher: defaultVoucher(space.period)
  };
  return view;
}

const regionOf = code => regions.south.centers.includes(code) ? 'South' : 'North';

function keepChosen(source, meta) {
  if (meta.origin !== 'web' || !meta.centers || !['pml', 'retail'].includes(source.kind)) return source;
  const codes = new Set(meta.centers.map(upper));
  for (const center of directory) if (codes.has(upper(center.code)) && center.alias) codes.add(upper(center.alias));
  const rows = source.rows.filter(row => codes.has(upper(row.center)));
  if (source.kind === 'pml' && !rows.length) throw Error('Payment List không có dòng nào của các center đã chọn.');
  if (source.kind === 'pml' && rows.length < source.rows.length) {
    const others = [...new Set(source.rows.filter(row => !codes.has(upper(row.center))).map(row => row.center))];
    meta.notes = [...meta.notes, 'Đã bỏ ' + (source.rows.length - rows.length) + ' dòng của center không chọn: ' + others.slice(0, 8).join(', ') + (others.length > 8 ? '…' : '') + '.'];
  }
  return {...source, rows};
}

const sortHint = ', hoặc bấm Chọn nhiều file để web tự xếp.';

// A file chosen in the row of the other account would load its invoices twice and push out those of this row.
function checkAccount(slot, source) {
  const other = {hd1: 'hd2', hd2: 'hd1'}[slot], rowsIn = name => space.slots[name]?.source.rows ?? [];
  const sellerOf = row => branchOf(row.company), keyOf = row => [sellerOf(row), row.form, row.series, row.number].join('|');
  const keys = new Set(rowsIn(other).map(keyOf)), sellers = new Set(source.rows.map(sellerOf));
  const twice = source.rows.filter(row => keys.has(keyOf(row))).length;
  if (twice && (twice === source.rows.length || rowsIn(slot).some(row => !sellers.has(sellerOf(row))))) throw Error(twice + ' hóa đơn trong file này đang nằm ở ' + slotLabel(other) + '. Chọn file này ở mục đó' + sortHint);
}

// `books` holds the sheets of each chosen file.
function put(slot, books, details, links) {
  const kind = slots[slot], source = joinFiles(books.map(({name, sheets}) => {
    try {
      return readSource(kind, sheets, space.period, details.name);
    } catch (error) {
      const [found, ...more] = name ? kindsIn(sheets) : [];
      if (found && !more.length && found !== kind) throw Error('File ' + name + ' là ' + sourceLabel(found) + ', không phải ' + sourceLabel(kind) + '. Chọn file này ở mục ' + sourceLabel(found) + sortHint);
      throw books.length > 1 ? Error('File ' + name + ': ' + error.message) : error;
    }
  }));
  if (details.origin !== 'web') checkAccount(slot, source);
  keep(slot, source, details, links);
}

function keep(slot, {notes, ...found}, details, links = {}) {
  const meta = {name: '', origin: 'file', notes: [], ...details, at: Date.now()};
  meta.notes = [...meta.notes, ...notes];
  const source = keepChosen(found, meta);
  if (slots[slot] === 'hd') {
    const other = space.slots[slot === 'hd1' ? 'hd2' : 'hd1'];
    if (meta.origin === 'web' && other?.meta.accounts?.some(account => meta.accounts?.includes(account))) {
      throw Error('Hai ô hóa đơn đang lấy cùng một mã số thuế ' + meta.accounts[0] + '.');
    }
    if (other) mergeInvoices(slot === 'hd1' ? [source, other.source] : [other.source, source]);
  }
  meta.count = source.rows.length;
  meta.total = source.rows.reduce((sum, row) => sum + (row.amount ?? row.total ?? 0), 0);
  space.slots[slot] = {source, meta, links};
}

const fileKey = ({name, size, lastModified}) => [name, size, lastModified].join('|');

async function look(file, key, chosen = false) {
  let seen;
  try {
    // A report cannot have been made before the period it covers. The date of a file that someone chose can be wrong, for example after unzipping.
    const [year, month] = space.period.split('-').map(Number);
    seen = !chosen && file.lastModified < new Date(year, month - 1, 1).getTime() ? {other: true} : inspect(await readSheets(file), space.period, file.name);
  } catch (error) {
    // Excel or a running download can hold a file for a moment, so it is read again next time.
    seen = {error: error.message, busy: error instanceof DOMException};
  }
  const {source, ...rest} = seen;
  looked[key] = rest;
  if (source) parsed.set(key, source);
}

// Puts the chosen parts of one kind into their slots and returns the slot of each part. An invoice slot is
// left alone when it holds what the new files do not: any series for the folder, which works by itself,
// but only another seller for files chosen by hand, which replace their account like a file chosen in its row.
function place(kind, parts, origin) {
  const own = Object.keys(slots).filter(slot => slots[slot] === kind), before = {...space.slots}, placed = new Map();
  const pieces = parts.map(({key, name, cells}) => ({key, name, source: keepCells(parsed.get(key), cells)}));
  const shareIn = row => origin === 'file' ? branchOf(row.company) : shareOf(kind, row);
  const held = new Set(pieces.flatMap(({source}) => source.rows.map(shareIn)));
  for (const slot of own) if (own.length === 1 || space.slots[slot]?.source.rows.every(row => held.has(shareIn(row)))) delete space.slots[slot];
  const free = own.filter(slot => !space.slots[slot]);
  try {
    if (!free.length) throw Error('Hai ô hóa đơn đang giữ hóa đơn không có trong file mới. Bỏ một ô rồi đọc lại.');
    for (const [slot, group] of own.length === 1 ? [[own[0], pieces]] : assign(pieces, free)) {
      keep(slot, joinFiles(group.map(({source}) => source)), {name: group.map(({name}) => name).join(', '), origin});
      for (const {key} of group) placed.set(key, slot);
    }
  } catch (error) {
    space.slots = before;
    throw error;
  }
  return placed;
}

// Sorts a set of files by what they hold and loads the newest ones of the open period. Without `force`,
// a source is left alone when nothing new came for it or when the user chose its file more recently.
async function gather({files, force = false, origin = 'folder'}, progress) {
  if (force) space.hold = false;
  else if (space.hold) return {same: true};
  const byHand = origin === 'file', keys = files.map(fileKey), fresh = files.filter((file, index) => {
    const seen = looked[keys[index]];
    return byHand || !seen || seen.busy || (force && seen.error);
  });
  for (const [index, file] of fresh.entries()) {
    progress('Đang đọc ' + file.name + (fresh.length > 1 ? ' · ' + (index + 1) + '/' + fresh.length : ''));
    await look(file, fileKey(file), byHand);
  }
  if (origin === 'folder') looked = Object.fromEntries(keys.map(key => [key, looked[key]]));
  if (fresh.length) await save({['files:' + space.period]: {version: lookVersion, files: looked}});
  const known = files.map((file, index) => ({...looked[keys[index]], key: keys[index], name: file.name, time: file.lastModified, file}));
  const picks = choose(known, byHand), failed = {}, kept = new Set(), placed = new Map();
  for (const [kind, parts] of Object.entries(picks)) {
    const held = Object.keys(slots).filter(slot => slots[slot] === kind && space.slots[slot]).map(slot => space.slots[slot]), metas = held.map(({meta}) => meta);
    // What an earlier version of the site read from these files without all its columns is read again.
    const chosen = metas.filter(meta => meta.origin !== 'folder'), used = new Set(held.some(({source}) => lacksColumns(source)) ? [] : space.used?.[kind]);
    if (!force && chosen.some(meta => meta.at > Math.max(...parts.map(part => part.time)))) {
      kept.add(kind);
      continue;
    }
    if (origin === 'folder' && metas.length && !chosen.length && parts.every(part => used.has(part.key))) continue;
    try {
      for (const part of parts) if (!parsed.has(part.key)) await look(part.file, part.key);
      if (parts.some(part => !parsed.has(part.key))) throw Error('File vừa thay đổi trong lúc đọc. Đọc lại một lần nữa.');
      for (const [key, slot] of place(kind, parts, origin)) placed.set(key, slot);
      space.used = {...space.used, [kind]: parts.map(part => part.key)};
    } catch (error) {
      failed[kind] = error.message;
    }
  }
  listed = known.map(({key, name, time, kind, other, mixed, error, near, from, to}) => {
    const used = picks[kind]?.some(part => part.key === key), wrong = error ?? (used ? failed[kind] : undefined);
    return {name, time, slot: placed.get(key), label: placed.has(key) ? slotLabel(placed.get(key)) : kind ? sourceLabel(kind) : '', from, to, state: wrong ? 'error' : other ? 'other' : mixed ? 'mixed' : !kind ? 'none' : kept.has(kind) ? 'kept' : used ? 'used' : 'old', detail: wrong ?? near ?? ''};
  }).sort((a, b) => b.time - a.time);
  const wrong = listed.filter(file => file.state === 'error').length;
  if (!placed.size) {
    if (force) await saveSpace();
    if (force && !Object.keys(picks).length && !wrong) return {same: true, message: 'Chưa thấy file nào của kỳ ' + periodInfo(space.period).label + '.'};
    return {same: true, message: wrong && (force || fresh.length) ? wrong + ' file chưa đọc được. Bấm Xem các file để biết lý do.' : force ? 'Không có file mới hơn.' : ''};
  }
  await saveSpace();
  const filled = Object.keys(slots).filter(slot => [...placed.values()].includes(slot)).map(slotLabel);
  return {message: 'Đã nạp ' + placed.size + ' file: ' + filled.join(', ') + '.' + (wrong ? ' Còn ' + wrong + ' file chưa đọc được.' : '')};
}

function centerEntry(code) {
  let entry = directory.find(item => item.code === code);
  if (!entry) directory.push(entry = {code, series: '', account: '', l07: '', prefix: '', alias: '', business: ''});
  return entry;
}

function mergeDirectory(entries) {
  for (const entry of entries) {
    const known = directory.find(item => upper(item.code) === upper(entry.code));
    if (known) Object.assign(known, Object.fromEntries(fields.filter(field => entry[field]).map(field => [field, entry[field]])));
    else directory.push({...entry, prefix: entry.prefix || entry.l07.split('.')[1] || ''});
  }
}

// Puts the site's own center list into this browser once, without touching what is already there.
async function rememberCenters() {
  if (await load('directoryVersion') === directoryVersion) return;
  for (const entry of builtDirectory) {
    const known = directory.find(item => upper(item.code) === upper(entry.code));
    if (!known) directory.push({...entry});
    else for (const field of fields) known[field] ||= entry[field];
  }
  await save({directory, directoryVersion});
}

// Keeps the weekly cash schedule in this browser. A center of the Hub that is not in the list yet is added to hold it.
function mergeCashDays(rows) {
  const {found, unknown} = assignCashDays(rows, directory, Object.keys(centerIds));
  for (const [code, cashDays] of found) centerEntry(code).cashDays = cashDays;
  return 'Đã ghi lịch nộp tiền mặt của ' + found.size + ' center.' + (unknown.length ? ' Không nhận ra mã ' + unknown.join(', ') + '.' : '');
}

// The accounting workbook supplies the center list and any source sheet of this period. A file may hold only the cash schedule.
async function importWorkbook(file, progress) {
  const sheets = await readSheets(file, progress), schedule = readCashDays(sheets);
  let centers = [];
  try {
    centers = readDirectory(sheets);
  } catch (error) {
    if (!schedule.length) throw error;
  }
  mergeDirectory(centers);
  const noted = schedule.length ? mergeCashDays(schedule) : '';
  if (!centers.length) {
    await save({directory});
    return noted;
  }
  const filled = [], skipped = [];
  for (const [slot, kind] of Object.entries(slots)) {
    if (slot === 'hd2' || space.slots[slot] || (slot === 'hd1' && space.slots.hd2)) continue;
    try {
      put(slot, [{name: file.name, sheets}], {name: file.name});
      filled.push(sourceLabel(kind));
    } catch {
      skipped.push(sourceLabel(kind));
    }
  }
  await save({directory});
  return 'Đã cập nhật ' + centers.length + ' center' + (filled.length ? ' và nạp ' + filled.join(', ') + ' của kỳ này từ file.' : '.') +
    (filled.length && skipped.length ? ' Chưa có: ' + skipped.join(', ') + '.' : '') + (noted && ' ' + noted);
}

function invoiceRow(id) {
  const row = result?.payments.find(item => item.id === id);
  if (!row) throw Error('Không còn thấy hóa đơn này. Tải lại trang rồi thử lại.');
  return row;
}

const actions = {
  async open({period}) {
    await open(period);
    await save({settings});
  },
  async scope({region, centers}) {
    settings.region = region;
    settings.centers = centers;
    await save({settings});
    return {quiet: true};
  },
  async source({slot, files = [], sheets, meta = {}, links}, progress) {
    const books = sheets ? [{sheets}] : [];
    for (const file of files) books.push({name: file.name, sheets: await readSheets(file, progress)});
    put(slot, books, {name: files.map(file => file.name).join(', '), ...meta}, links);
    await saveSpace();
  },
  gather,
  async folder({handle}) {
    folder = handle;
    space.hold = false;
    await save({folder});
    return {same: true};
  },
  // The folder would bring removed data straight back, so it waits until the user asks for it.
  async remove({slot}) {
    delete space.slots[slot];
    space.hold = Boolean(folder);
    await saveSpace();
  },
  async workbook({file}, progress) {
    const message = await importWorkbook(file, progress);
    await saveSpace();
    return {message};
  },
  async pair({id, br}) {
    invoiceRow(id);
    if (br) {
      for (const [key, value] of Object.entries(space.decisions.pairs)) if (value === br) delete space.decisions.pairs[key];
    }
    space.decisions.pairs[id] = br;
    if (br) delete space.decisions.marks[id];
    await saveSpace();
  },
  async mark({id, value}) {
    invoiceRow(id);
    if (value === null) delete space.decisions.marks[id];
    else space.decisions.marks[id] = value;
    await saveSpace();
  },
  async move({br, away}) {
    const moved = new Set(space.decisions.moved);
    away ? moved.add(br) : moved.delete(br);
    space.decisions.moved = [...moved];
    await saveSpace();
  },
  async early({days}) {
    if (!Number.isInteger(days) || days < 0 || days > 15) throw Error('Nhập số ngày từ 0 đến 15.');
    space.decisions.earlyDays = days;
    await saveSpace();
  },
  async voucher({business, value}) {
    space.vouchers[business] = clean(value).toUpperCase();
    await saveSpace();
  },
  async center({code, field, value}) {
    if (!fields.includes(field)) throw Error('Trường không hợp lệ.');
    const days = field === 'cashDays' ? parseDays(value) : [];
    if (field === 'cashDays' && clean(value) && !days.length) throw Error('Ghi thứ nộp tiền mặt từ 2 đến 7, ví dụ 3 hoặc 3, 6.');
    centerEntry(code)[field] = field === 'cashDays' ? days.join(', ') : upper(value);
    await save({directory});
  },
  async clear() {
    space = {...blank(space.period), hold: Boolean(folder)};
    await save({['period:' + space.period]: folder ? space : null, ['carry:' + space.period]: null});
  }
};

function loadedSlot(slot) {
  const loaded = space.slots[slot];
  if (!loaded) throw Error('Nguồn này chưa được nạp.');
  return loaded;
}

const readers = {
  choices: ({id}) => receiptChoices(result, id),
  raw({slot, query, page}) {
    const {source, links} = loadedSlot(slot);
    return rawTable(source, {query, page}, links);
  },
  async download({what, codes, slot}, progress) {
    const tag = space.period.slice(5) + '.' + space.period.slice(2, 4), type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (what === 'raw') return {name: rawFiles[slot] + '_' + tag + '.xlsx', type, bytes: await rawWorkbook(loadedSlot(slot).source, rawFiles[slot])};
    if (!result) throw Error('Nạp Payment List trước khi tải file.');
    if (what === 'centers') {
      const bytes = await centerBundle(result, currentSources(), codes, regionOf, (index, count, code) => progress('Lập file ' + code + ' · ' + index + '/' + count));
      return {name: 'PML_TOTAL_PUB_' + tag + '.zip', type: 'application/zip', bytes};
    }
    if (what === 'journal') return {name: 'TIEN_DANG_CHUYEN_' + tag + '.xlsx', type, bytes: await journalWorkbook(result, space.vouchers)};
    return {name: 'DOI_SOAT_' + tag + '.xlsx', type, bytes: await periodWorkbook(result, space.vouchers, settleCarried(carried, space.slots.ctb?.source.rows ?? []))};
  }
};

const starting = (async () => {
  settings = {...settings, ...await load('settings')};
  directory = await load('directory') ?? [];
  folder = await load('folder') ?? null;
  await rememberCenters();
  await open(settings.period);
  await compute();
})();

self.onmessage = ({data: {request, action, fields}}) => {
  const reply = (message, transfer = []) => self.postMessage({request, ...message}, transfer);
  const progress = text => reply({progress: text});
  queue = queue.then(async () => {
    await starting;
    try {
      if (action === 'start') return reply({view: snapshot()});
      if (Object.hasOwn(readers, action)) {
        const value = await readers[action](fields, progress);
        return reply({value}, value.bytes ? [value.bytes.buffer] : []);
      }
      const done = await actions[action](fields, progress);
      if (done?.quiet) return reply({value: null});
      if (!done?.same) {
        progress('Đang đối soát');
        await compute();
      }
      reply({view: snapshot(), message: done?.message});
    } catch (error) {
      reply({error: error?.message || 'Không xử lý được dữ liệu.'});
    }
  });
};

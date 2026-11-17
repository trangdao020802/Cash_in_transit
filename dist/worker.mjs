import {readHubReport, readWorkbook} from './workbook.mjs';
import {reconcile} from './reconcile.mjs';
import {demoPeriod, demoSources} from './demo.mjs';
import {dateOf, invoiceLookupKey, invoiceOf, priorPeriod, regionOf} from './domain.mjs';
import {hubReports, hubScope, reconciliationDetailVersion} from './hub-protocol.mjs';
import {hubTables, hubTableRows} from './hub-tables.mjs';
import {checkEntries, checkEntriesSheet} from './accounting.mjs';

const original = {period: demoPeriod, bu: 'ALL', useRoster: false};
let workspace = {mode: 'demo', sources: demoSources(), settings: {...original}};
let lastResult;
let sourceTables = [];
let queue = Promise.resolve();
let database;
let storageOkay = true;

function db() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('zhn-reconciliation', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function savedWorkspace() {
  try {
    const store = (await db()).transaction('workspace').objectStore('workspace');
    return await new Promise((resolve, reject) => {
      const request = store.get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch {
    storageOkay = false;
    return null;
  }
}

async function save() {
  try {
    const transaction = (await db()).transaction('workspace', 'readwrite');
    const store = transaction.objectStore('workspace');
    if (workspace.mode === 'demo') store.delete('current');
    else store.put(workspace, 'current');
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
    storageOkay = true;
  } catch {
    storageOkay = false;
  }
}

function preferredPeriod(sources) {
  if (sources.gl?.meta.period) return sources.gl.meta.period;
  const periods = new Map();
  for (const row of (sources.pml ?? sources.gl ?? sources.cr)?.rows ?? []) {
    if (row.period) periods.set(row.period, (periods.get(row.period) ?? 0) + 1);
  }
  return [...periods].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] ?? '';
}

function sourcesInfo(sources) {
  const info = {};
  const describe = ({fileName, sheet, rows, meta, centers}) => ({fileName, sheet, count: rows?.length ?? centers?.length ?? 0, meta});
  for (const [key, entry] of Object.entries(sources)) info[key] = Array.isArray(entry) ? entry.map(describe) : describe(entry);
  return info;
}

function present(id, feedback) {
  const {mode, sources, settings} = workspace;
  lastResult = reconcile(sources, settings);
  sourceTables = hubTables(sources, settings, mode);
  const periods = [...new Set([...['pml', 'gl', 'cr'].flatMap(key => (sources[key]?.rows ?? []).map(row => row.period)),
    ...(sources.hubOpening ?? []).map(item => item.meta.period)].filter(Boolean))].sort().reverse();
  const {rows, ...rest} = lastResult;
  self.postMessage({
    type: 'result', id, mode, settings, storageOkay, feedback, periods, sources: sourcesInfo(sources),
    hubTables: sourceTables.map(({key, name, columns, records}) => ({key, name, columns, count: records.length})),
    result: {...rest, rows: rows.map(({evidence, accounting, ...row}) => ({
      ...row, evidenceCount: evidence.length,
      sourceHint: evidence.map(line => (line.sourceFile ? line.sourceFile + ' · ' : '') + line.sheet + ' #' + line.row + (line.jn ? ' · JN ' + line.jn : '')).join(' / ')
    }))}
  });
}

async function loadFiles(files, slot, id) {
  if (!files.length || (slot === 'all' && files.length > 1)) throw Error('Chọn một sổ ZHN hoặc chọn tệp theo từng nguồn.');
  const batches = [];
  for (const file of files) {
    batches.push(await readWorkbook(file, slot, sheet => self.postMessage({type: 'progress', id, sheet})));
  }
  if (batches.length === 1) return batches[0];
  const inputs = batches.map(batch => batch[slot]);
  const metadata = inputs.map(input => input.meta);
  const periods = new Set(metadata.map(meta => meta.period).filter(Boolean));
  const regions = new Set(metadata.map(meta => meta.bu).filter(Boolean));
  const seen = new Set();
  const rows = [];
  for (const input of inputs) {
    const keys = new Set();
    for (const row of input.rows) {
      const key = [row.period, row.region || input.meta.bu, row.center, row.ref || row.invoiceNo, row.jn].join('|');
      if (seen.has(key)) throw Error('Các tệp nguồn có chứng từ trùng phạm vi. Kiểm tra ' + input.fileName + ' · ' + (row.ref || row.invoiceNo) + '.');
      keys.add(key);
      rows.push({...row, sourceFile: input.fileName});
    }
    for (const key of keys) seen.add(key);
  }
  const meta = {
    ...metadata[0],
    period: periods.size === 1 ? [...periods][0] : '',
    bu: regions.size === 1 ? [...regions][0] : regions.size > 1 ? 'AHN+ATH' : '',
    errors: metadata.reduce((total, item) => total + item.errors, 0),
    skipped: metadata.reduce((total, item) => total + item.skipped, 0),
    missingPeriod: metadata.reduce((total, item) => total + item.missingPeriod, 0)
  };
  return {[slot]: {fileName: inputs.map(input => input.fileName).join(' · '), sheet: inputs.map(input => input.sheet).join(' + '), rows, meta}};
}

function updateHubSource(previous, batches, scope, at) {
  const remaining = (previous?.rows ?? []).filter(row => {
    const region = row.hubRegion || (['AHN', 'ATH'].includes(row.region) ? row.region : regionOf(row.center) || previous.meta?.bu);
    return (row.hubPeriod || row.period) !== scope.period || !scope.regions.includes(region);
  });
  const snapshots = (previous?.meta?.hubScopes ?? []).filter(snapshot =>
    snapshot.period !== scope.period || !scope.regions.includes(snapshot.region));
  return {
    fileName: 'Hub trực tiếp', sheet: batches[0].report,
    rows: [...remaining, ...batches.flatMap(batch => batch.source.rows)],
    meta: {
      ...previous?.meta, period: '', bu: '',
      errors: remaining.length ? previous?.meta?.errors ?? 0 : 0,
      skipped: remaining.length ? previous?.meta?.skipped ?? 0 : 0,
      missingPeriod: remaining.length ? previous?.meta?.missingPeriod ?? 0 : 0,
      hubScopes: [...snapshots, ...batches.map(batch => ({period: scope.period, region: batch.region, count: batch.total, at}))]
    }
  };
}

function normalizeOpeningDetails(opening, scope) {
  const {rows, lookup, reportPeriod, sourceCount} = opening;
  const error = 'Reconciliation Report trả sai chi tiết hóa đơn hoặc kỳ báo cáo.';
  if (rows.length > sourceCount || rows.some(row => !row || typeof row.center !== 'string' || !row.center ||
      typeof row.invoiceNo !== 'string' || !row.invoiceNo || !Number.isSafeInteger(row.value) ||
      typeof row.invoiceDate !== 'string' || dateOf(row.invoiceDate) !== row.invoiceDate || row.invoiceDate.slice(0, 7) !== reportPeriod ||
      typeof row.transactionDate !== 'string' || (row.transactionDate &&
        (dateOf(row.transactionDate) !== row.transactionDate || row.transactionDate.slice(0, 7) < scope.period)) ||
      typeof row.paymentCode !== 'string' || typeof row.dateIssue !== 'boolean' || (row.dateIssue && row.transactionDate))) throw Error(error);
  if (!Array.isArray(lookup) || lookup.some(batch => !batch || !scope.regions.includes(batch.region)) ||
      new Set(lookup.map(batch => batch.region)).size !== lookup.length) throw Error(error);

  const keys = new Set(rows.map(row => invoiceLookupKey(row.center, row.invoiceDate, row.invoiceNo)));
  const ctbRows = lookup.flatMap(batch => readHubReport({...batch, report: 'CashToBank'}, reportPeriod).rows.filter(row => {
    const spec = invoiceOf(row.rawInvoice);
    return spec && keys.has(invoiceLookupKey(row.center, spec.date, spec.number));
  }));
  const totals = new Map();
  for (const row of rows) {
    const total = totals.get(row.center) ?? {center: row.center, value: 0, count: 0};
    total.value += row.value;
    total.count++;
    if (!Number.isSafeInteger(total.value)) throw Error(error);
    totals.set(row.center, total);
  }
  return {
    rows: [...totals.values()], details: rows, ctbRows,
    metadata: {detailVersion: reconciliationDetailVersion, lookupRegions: lookup.map(batch => batch.region), count: rows.length}
  };
}

function updateHubOpening(previous, opening, scope, at) {
  const {period} = scope;
  const {reportPeriod, sourceCount, rows, version} = opening;
  const error = 'Reconciliation Report trả sai số dòng hoặc kỳ báo cáo.';
  if (reportPeriod !== priorPeriod(period) || !Number.isSafeInteger(sourceCount) || sourceCount < 0 || !Array.isArray(rows)) throw Error(error);
  const saved = previous ?? [];
  const base = {fileName: 'Hub trực tiếp', sheet: 'Reconciliation Report', meta: {period, reportPeriod, sourceCount, at}};
  const remaining = saved.filter(item => item.meta.period !== period);
  if (version === reconciliationDetailVersion) {
    const {metadata, ...details} = normalizeOpeningDetails(opening, scope);
    return [...remaining, {...base, ...details, meta: {...base.meta, ...metadata}}];
  }
  if (version !== undefined || rows.some(row => !row || typeof row.center !== 'string' || !row.center ||
      !Number.isSafeInteger(row.value) || !Number.isSafeInteger(row.count) || row.count < 1)) throw Error(error);
  const count = rows.reduce((total, row) => total + row.count, 0);
  if (count > sourceCount || new Set(rows.map(row => row.center)).size !== rows.length) throw Error(error);
  if (saved.some(item => item.meta.period === period && item.meta.detailVersion === reconciliationDetailVersion)) return saved;
  return [...remaining, {...base, rows, meta: {...base.meta, count}}];
}

async function syncHub(message) {
  const scope = hubScope(message.period, message.bu);
  const keys = Object.keys(hubReports).flatMap(report => scope.regions.map(region => report + '|' + region));
  if (!Array.isArray(message.reports) || message.reports.length !== keys.length) throw Error('Phiên nạp Hub thiếu báo cáo.');
  const reports = new Map(message.reports.map(batch => [batch.report + '|' + batch.region, batch]));
  if (!keys.every(key => reports.has(key))) throw Error('Phiên nạp Hub thiếu báo cáo của kỳ hoặc BU đã chọn.');
  const normalized = keys.map(key => {
    const batch = reports.get(key);
    return {...batch, source: readHubReport(batch, scope.period)};
  });
  const saved = workspace.mode === 'local' ? workspace : await savedWorkspace();
  const sources = {...saved?.sources};
  const at = new Date().toISOString();
  for (const [report, slot] of Object.entries(hubReports)) {
    sources[slot] = updateHubSource(sources[slot], normalized.filter(batch => batch.report === report), scope, at);
  }
  if (message.opening) sources.hubOpening = updateHubOpening(sources.hubOpening, message.opening, scope, at);
  workspace = {mode: 'local', sources, settings: {
    ...original, ...saved?.settings, period: scope.period, bu: scope.bu,
    useRoster: Boolean(sources.roster && (saved?.settings?.useRoster ?? workspace.settings.useRoster))
  }};
  await save();
  const number = new Intl.NumberFormat('vi-VN');
  const counts = Object.keys(hubReports).map(report => report + ' ' + number.format(normalized
    .filter(batch => batch.report === report).reduce((sum, batch) => sum + batch.total, 0)) + ' dòng');
  if (message.opening) {
    counts.push('Chuyển kỳ trước ' + number.format(sources.hubOpening.find(item => item.meta.period === scope.period).meta.count) + ' dòng');
  }
  present(message.id, 'Đã nạp từ Hub · ' + counts.join(' · ') + (message.openingError ? '. ' + message.openingError : ''));
}

async function handle(message) {
  const {action, id} = message;
  if (action === 'boot' || action === 'resume') {
    const previous = await savedWorkspace();
    if (previous?.mode === 'local' && previous.sources && previous.settings) workspace = previous;
    present(id, action === 'resume' && previous ? 'Đã mở dữ liệu đã nạp' : undefined);
  } else if (action === 'import') {
    const {files, slot} = message;
    const incoming = await loadFiles(files, slot, id);
    const wasLocal = workspace.mode === 'local';
    const sources = slot === 'all' && !/\.(csv|tsv|txt)$/i.test(files[0].name) ? incoming :
      {...(wasLocal ? workspace.sources : {}), ...incoming};
    const preferred = preferredPeriod(sources);
    if (incoming.balance && !incoming.balance.meta.period) incoming.balance.meta.period = preferred;
    const settings = wasLocal ? {...workspace.settings} : {...original};
    if (preferred && (slot === 'all' || !wasLocal || !Object.keys(workspace.sources).length || message.followPeriod)) {
      settings.period = preferred;
    }
    if (!sources.roster) settings.useRoster = false;
    workspace = {mode: 'local', sources, settings};
    await save();
    present(id, 'Đã nạp ' + (files.length === 1 ? files[0].name : files.length + ' tệp nguồn'));
  } else if (action === 'sync-hub') {
    await syncHub(message);
  } else if (action === 'filter') {
    const settings = {...workspace.settings, ...message.settings};
    if (message.settings.ctbRange) {
      const {fromDate, toDate} = message.settings.ctbRange;
      if (!fromDate || !toDate || dateOf(fromDate) !== fromDate || dateOf(toDate) !== toDate || fromDate > toDate) {
        throw Error('Chọn khoảng ngày CTB hợp lệ.');
      }
      settings.ctbRange = {period: settings.period, fromDate, toDate};
    }
    workspace.settings = settings;
    present(id);
    if (workspace.mode === 'local') await save();
  } else if (action === 'remove') {
    delete workspace.sources[message.slot];
    await save();
    present(id, 'Đã xóa nguồn dữ liệu');
  } else if (action === 'demo' || action === 'reset') {
    workspace = action === 'demo' ? {mode: 'demo', sources: demoSources(), settings: {...original}} :
      {mode: 'local', sources: {}, settings: {...workspace.settings, useRoster: false}};
    if (action === 'reset') await save();
    present(id, action === 'demo' ? 'Đã mở dữ liệu mẫu' : 'Đã xóa dữ liệu đã nạp');
  } else if (action === 'detail') {
    const record = lastResult?.rows.find(item => item.id === message.rowId);
    if (record) {
      const {accounting, ...row} = record;
      self.postMessage({type: 'detail', id, row: {...row, entries: checkEntries(record)}});
    }
  } else if (action === 'source-page') {
    const table = sourceTables.find(item => item.key === message.key);
    if (!table) return;
    const {page, pageSize} = message;
    self.postMessage({type: 'source-page', id, key: table.key, page,
      rows: hubTableRows(table, (page - 1) * pageSize, pageSize)});
  } else if (action === 'export-xlsx') {
    const {createWorkbook} = await import('./xlsx-export.mjs');
    const sheets = message.sheets ?? sourceTables.map(table =>
      ({name: table.name, columns: table.columns, rows: hubTableRows(table), filter: true}));
    if (message.checkRowIds) {
      const records = new Map(lastResult.rows.map(row => [row.id, row]));
      const rows = message.checkRowIds.map(id => records.get(id)).filter(Boolean);
      sheets.push(checkEntriesSheet(rows));
    }
    const blob = await createWorkbook(sheets);
    self.postMessage({type: 'export-xlsx', id, name: message.name, blob});
  }
}

self.onmessage = ({data}) => {
  queue = queue.then(() => handle(data)).catch(error => {
    self.postMessage({type: 'error', id: data.id, message: error?.message || 'Không đọc được tệp. Kiểm tra định dạng và thử lại.'});
  });
};

import {invoiceLookupKey, invoiceOf, priorPeriod} from './domain.mjs';
import {
  hubOrigin, hubPath, hubColumns, hubReportColumns, hubPageSize, hubReports, hubScope, hubParams, hubViewUrl,
  reconciliationPath, reconciliationProbeSize, reconciliationColumns, reconciliationUrl, reconciliationDetailVersion, openingHubRows
} from './hub-protocol.mjs';

const zhnOrigins = new Set(chrome.runtime.getManifest().content_scripts
  .filter(script => script.js.includes('zhn-bridge.js'))
  .flatMap(script => script.matches.map(match => new URL(match).origin)));

function hubReportTab(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === hubOrigin && parsed.pathname.toLowerCase() === hubPath.toLowerCase();
  } catch {
    return false;
  }
}

// Chrome runs this function in the Hub tab. The site's read-only service applies
// the current browser session to its own API request.
export async function readSunPage(origin, path, columns, params) {
  if (location.origin !== origin || location.pathname.toLowerCase() !== path.toLowerCase()) return {ready: false};
  let service;
  try {
    const angular = window.angular;
    service = angular?.element(document.documentElement).injector()?.get('sunIntergrationService');
  } catch {
    return {ready: false};
  }
  if (typeof service?.getSunDailyInterface !== 'function') return {ready: false};
  if (!params) return {ready: true};
  let timer;
  try {
    const records = await Promise.race([
      service.getSunDailyInterface(params),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('timeout')), 25000); })
    ]);
    if (!Array.isArray(records)) return {error: 'Hub trả dữ liệu báo cáo sai định dạng.'};
    const total = records.length ? Number(records[0].TotalCount) : 0;
    if (!Number.isSafeInteger(total) || total < records.length ||
        records.some(row => !row || typeof row !== 'object' || !Object.hasOwn(row, 'REFERENCE') ||
          !Object.hasOwn(row, 'BASE_AMOUNT'))) {
      return {error: 'Hub trả thiếu số dòng hoặc trường kế toán.'};
    }
    return {total, rows: records.map(row => columns.map(key => {
      const value = row[key];
      return ['string', 'number'].includes(typeof value) ? value : '';
    }))};
  } catch {
    return {error: 'Hub từ chối hoặc trả báo cáo quá chậm. Kiểm tra phiên đăng nhập Hub rồi thử lại.'};
  } finally {
    clearTimeout(timer);
  }
}

async function execute(tabId, params) {
  const [response] = await chrome.scripting.executeScript({
    target: {tabId},
    world: 'MAIN',
    func: readSunPage,
    args: [hubOrigin, hubPath, hubReportColumns(params?.type), params ?? null]
  });
  return response?.result;
}

async function waitForHub(tabId, stopped) {
  const end = Date.now() + 26000;
  while (!stopped() && Date.now() < end) {
    try {
      if ((await execute(tabId, null))?.ready) return true;
    } catch {
      // The Hub tab can redirect during sign-in or still be opening.
    }
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  return false;
}

async function getPage(tabId, scope, region, report, page) {
  const data = await execute(tabId, hubParams(scope.period, region, report, page));
  if (data?.error) throw Error(data.error);
  if (!Array.isArray(data?.rows) || !Number.isSafeInteger(data.total)) {
    throw Error('Mở lại Sun Daily Interface và thử nạp từ Hub.');
  }
  return data;
}

async function readReport(tabId, scope, region, report, post, stopped) {
  const first = await getPage(tabId, scope, region, report, 1);
  const total = first.total;
  const pages = Math.max(1, Math.ceil(total / hubPageSize));
  const fingerprints = new Set();
  const deliver = (page, data) => {
    const expected = Math.min(hubPageSize, total - (page - 1) * hubPageSize);
    if (data.total !== total || data.rows.length !== expected) {
      throw Error(report + ' ' + region + ' thay đổi số dòng trong lúc nạp. Hãy nạp lại.');
    }
    const fingerprint = JSON.stringify(data.rows);
    if (fingerprints.has(fingerprint)) throw Error(report + ' ' + region + ' trả trùng trang ' + page + '.');
    fingerprints.add(fingerprint);
    post({type: 'page', report, region, page, pages, total, rows: data.rows});
  };

  if (stopped()) return;
  deliver(1, first);
  for (let next = 2; next <= pages && !stopped(); next += 3) {
    const pageNumbers = Array.from({length: Math.min(3, pages - next + 1)}, (_, index) => next + index);
    const batch = await Promise.allSettled(pageNumbers.map(page => getPage(tabId, scope, region, report, page)));
    if (stopped()) return;
    for (let i = 0; i < batch.length; i++) {
      const result = batch[i];
      if (result.status === 'rejected') throw result.reason;
      deliver(pageNumbers[i], result.value);
    }
  }
}

export function readReconciliationPage(origin, path, expected, columns) {
  if (location.origin !== origin || location.pathname.toLowerCase() !== path.toLowerCase()) return null;
  const query = new URLSearchParams(location.search);
  if (!Object.entries(expected).every(([key, value]) => query.get(key) === value)) return null;
  if (Number(query.get('p') || 1) !== Number(expected.p || 1)) return null;

  const label = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
  const names = columns.map(label);
  for (const table of document.querySelectorAll('table')) {
    const headings = Array.from(table.tHead?.rows[0]?.cells ?? [], cell => label(cell.innerText));
    const indexes = names.map(name => headings.indexOf(name));
    if (indexes.some(index => index < 0) || !table.getClientRects().length) continue;
    const bodyRows = Array.from(table.tBodies[0]?.rows ?? []);
    const empty = bodyRows.length === 1 && bodyRows[0].cells.length === 1 &&
      ['no data found', 'no data available in table'].includes(label(bodyRows[0].cells[0].innerText));
    const rows = empty ? [] : bodyRows;
    const pagination = document.querySelector('.pagination-description')?.innerText;
    const range = pagination?.match(/showing\s+([\d,.]+)\s+to\s+([\d,.]+)\s+of\s+([\d,.]+)\s+entries/i);
    if (!range) return empty ? {start: 0, end: 0, total: 0, rows: []} : null;
    const [start, end, total] = range.slice(1).map(value => Number(value.replace(/[,.]/g, '')));
    if (!Number.isSafeInteger(total) || (total ? start < 1 || end < start || end > total : start !== 0 || end !== 0) ||
        rows.length !== (total ? end - start + 1 : 0) || rows.some(row => row.cells.length !== headings.length)) return null;
    return {start, end, total, rows: rows.map(row => indexes.map(index => row.cells[index].innerText.trim()))};
  }
  return null;
}

async function waitForReconciliation(tabId, url, stopped) {
  const deadline = Date.now() + 31000;
  const query = Object.fromEntries(new URL(url).searchParams);
  while (!stopped() && Date.now() < deadline) {
    const [response] = await chrome.scripting.executeScript({
      target: {tabId},
      world: 'MAIN',
      func: readReconciliationPage,
      args: [hubOrigin, reconciliationPath, query, reconciliationColumns]
    }).catch(() => []);
    if (response?.result) return response.result;
    await new Promise(resolve => setTimeout(resolve, 600));
  }
  if (!stopped()) throw Error('Chưa đọc được Reconciliation Report. Kiểm tra quyền xem báo cáo và phiên Hub rồi nạp lại.');
}

async function readOpeningReport(scope, post, stopped) {
  const report = 'Reconciliation Report';
  const reportPeriod = priorPeriod(scope.period);
  const probeUrl = reconciliationUrl(scope.period);
  post({type: 'progress', report, region: 'North · ' + reportPeriod});
  const tab = await chrome.tabs.create({url: probeUrl, active: false});
  const changed = 'Reconciliation Report đổi phạm vi trong lúc nạp. Hãy nạp lại.';
  const read = async (page, pageSize) => {
    post({type: 'progress', report, region: 'North · ' + reportPeriod + ' · ' + (page === 1 ? pageSize + ' dòng' : 'Trang ' + page)});
    const url = reconciliationUrl(scope.period, page, pageSize);
    await chrome.tabs.update(tab.id, {url});
    return waitForReconciliation(tab.id, url, stopped);
  };
  try {
    const probe = await waitForReconciliation(tab.id, probeUrl, stopped);
    if (stopped()) return;
    const {total} = probe;
    const start = total ? 1 : 0;
    if (probe.start !== start || probe.end > reconciliationProbeSize) throw Error(changed);
    const first = total && total !== reconciliationProbeSize ? await read(1, total) : probe;
    if (stopped()) return;
    if (first.total !== total || first.start !== start) throw Error(changed);
    const pageSize = first.end;
    const rows = first.rows;
    // A server-side page size limit can leave some rows on later pages.
    for (let page = 2; rows.length < total && !stopped(); page++) {
      const data = await read(page, pageSize);
      if (stopped()) return;
      if (data.total !== total || data.start !== rows.length + 1 || data.end !== Math.min(page * pageSize, total)) {
        throw Error(changed);
      }
      for (const row of data.rows) rows.push(row);
    }
    if (stopped()) return;
    return {
      version: reconciliationDetailVersion, reportPeriod, sourceCount: total,
      rows: openingHubRows(rows, scope.period), lookup: []
    };
  } finally {
    if (tab.id != null) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function readPreviousCtb(tabId, scope, opening, post, stopped) {
  const keys = new Set(opening.rows.map(row => invoiceLookupKey(row.center, row.invoiceDate, row.invoiceNo)));
  const center = hubColumns.indexOf('L07');
  const invoice = hubColumns.indexOf('VN_DESC2');
  const failed = [];
  if (!keys.size) return failed;
  for (const region of scope.regions) {
    if (stopped()) break;
    const rows = [];
    const progress = 'Tra hóa đơn CTB kỳ ' + opening.reportPeriod;
    post({type: 'progress', report: progress, region});
    try {
      await readReport(tabId, {period: opening.reportPeriod}, region, 'CashToBank', page => {
        post({type: 'progress', report: progress, region: region + ' · ' + page.page + '/' + page.pages});
        for (const row of page.rows) {
          const spec = invoiceOf(row[invoice]);
          if (spec && keys.has(invoiceLookupKey(row[center], spec.date, spec.number))) rows.push(row);
        }
      }, stopped);
      if (!stopped()) opening.lookup.push({region, total: rows.length, rows});
    } catch {
      failed.push(region);
    }
  }
  return failed;
}

async function pull(scope, post, stopped) {
  const tabs = await chrome.tabs.query({url: 'https://hub24.apollo.vn/*'});
  if (stopped()) return;
  const existing = tabs.find(tab => hubReportTab(tab.url));
  const tab = existing ?? await chrome.tabs.create({url: hubViewUrl(scope.period, scope.regions[0]), active: false});
  let keepOpen = false;
  try {
    if (!await waitForHub(tab.id, stopped)) {
      if (stopped()) return;
      if (!existing) {
        keepOpen = true;
        await chrome.tabs.update(tab.id, {active: true}).catch(() => {});
      }
      throw Error('Mở Sun Daily Interface, đăng nhập Hub rồi bấm nạp lại.');
    }
    for (const report of Object.keys(hubReports)) {
      for (const region of scope.regions) {
        if (stopped()) return;
        post({type: 'progress', report, region});
        await readReport(tab.id, scope, region, report, post, stopped);
      }
    }
    if (stopped()) return;
    try {
      const opening = await readOpeningReport(scope, post, stopped);
      if (stopped()) return;
      const failed = await readPreviousCtb(tab.id, scope, opening, post, stopped);
      if (!stopped()) post({type: 'opening', opening,
        message: failed.length ? 'Tra CTB kỳ trước chưa đủ dữ liệu ' + failed.join(' + ') + '.' : ''});
    } catch (error) {
      if (!stopped()) post({type: 'opening', message: error.message});
    }
    if (!stopped()) post({type: 'done'});
  } finally {
    if (!existing && !keepOpen && tab.id != null) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

chrome.runtime.onConnect.addListener(port => {
  let allowed = false;
  try { allowed = port.sender?.frameId === 0 && zhnOrigins.has(new URL(port.sender.url).origin); } catch {}
  if (!allowed || port.name !== 'zhn-hub') {
    port.disconnect();
    return;
  }
  let disconnected = false;
  let started = false;
  port.onDisconnect.addListener(() => { disconnected = true; });
  port.onMessage.addListener(message => {
    if (started || typeof message?.id !== 'string' || message.id.length > 64) return;
    started = true;
    const post = payload => {
      if (disconnected) return;
      try { port.postMessage({...payload, id: message.id}); } catch { disconnected = true; }
    };
    try {
      const scope = hubScope(message.period, message.bu);
      post({type: 'started'});
      void pull(scope, post, () => disconnected)
        .catch(error => post({type: 'error', message: error?.message || 'Không đọc được báo cáo Hub.'}));
    } catch (error) {
      post({type: 'error', message: error.message});
    }
  });
});

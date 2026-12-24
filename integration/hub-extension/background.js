import {
  hubJob, hubMatch, hubOrigin, lateDays, maxRows, northRegionId, paymentPath, paymentUrl, retailOrigin, retailPath, retailUrl, sunColumns, sunPageSize,
  sunParams, sunPath, sunRanges, sunUrl, taxColumns, taxOrigin, taxPageSize, taxRow, taxSearch, taxServices, todaySerial
} from './hub-protocol.mjs';
import {readFilters, readSunPage, readTable, readTaxPage, readTaxSession} from './pages.js';

const siteOrigins = new Set(chrome.runtime.getManifest().content_scripts.flatMap(script => script.matches.map(match => new URL(match).origin)));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const minutes = 60000;
const loginText = 'Đăng nhập trên trang vừa mở, web sẽ tự lấy tiếp.';
class Stopped extends Error {}

// Region IDs read from the Hub's own filter, kept while this worker is alive.
const regionIds = {north: northRegionId};

function sameReport(url, origin, path, query) {
  try {
    const parsed = new URL(url);
    return parsed.origin === origin && parsed.pathname.toLowerCase().replace(/\/$/, '') === path.toLowerCase() &&
      Object.entries(query).every(([key, value]) => parsed.searchParams.get(key) === value) ? parsed : null;
  } catch {
    return null;
  }
}

class Run {
  constructor(job, post, stopped) {
    this.job = job;
    this.post = post;
    this.stopped = stopped;
    this.opened = new Set();
    this.started = Date.now();
  }
  step(text) {
    this.text = text;
    this.beat = Date.now();
    this.post({type: 'progress', text});
  }
  // Also keeps the service worker and the page's idle timer alive on slow reports.
  tick() {
    if (this.stopped()) throw new Stopped();
    if (Date.now() - (this.beat ?? 0) > 5000) {
      this.beat = Date.now();
      this.post({type: 'progress', text: this.text + ' · ' + Math.round((Date.now() - this.started) / 1000) + ' giây'});
    }
  }
  async open(url) {
    const tab = await chrome.tabs.create({url, active: false});
    this.opened.add(tab.id);
    return tab.id;
  }
  async close() {
    for (const id of this.opened) await chrome.tabs.remove(id).catch(() => {});
  }
  // Leaves the tab with the user, who has to act in it.
  async show(id) {
    this.opened.delete(id);
    const tab = await chrome.tabs.update(id, {active: true}).catch(() => null);
    if (tab?.windowId) await chrome.windows.update(tab.windowId, {focused: true}).catch(() => {});
  }
  async inside(tabId, func, args = [], world = 'MAIN') {
    try {
      const [response] = await chrome.scripting.executeScript({target: {tabId}, world, func, args});
      return response?.result ?? null;
    } catch {
      if (!await chrome.tabs.get(tabId).catch(() => null)) throw Error('Tab báo cáo đã bị đóng. Bấm lấy lại.');
      return null; // The tab is still loading or redirecting.
    }
  }
  // Polls a page function until `accept` returns a value. A sign-in page is shown
  // to the user once and gets its own waiting time.
  async wait(tabId, limit, read, accept, late) {
    let deadline = Date.now() + limit, shown = false, returnTo = null, last = null;
    for (;;) {
      this.tick();
      const data = await read();
      if (data?.login) {
        if (!shown) {
          shown = true;
          deadline = Date.now() + 10 * minutes;
          this.asked = true;
          await this.show(tabId);
          this.post({type: 'login', text: loginText});
        }
        returnTo = this.url;
      } else if (data) {
        last = data;
        if (data.error) throw Error(data.error);
        const value = accept(data);
        if (value !== undefined) return value;
        // Some sign-in pages return to the home page instead of the report.
        if (returnTo && data.waiting === 'path') {
          await pause(1500);
          await chrome.tabs.update(tabId, {url: returnTo}).catch(() => {});
          returnTo = null;
          deadline = Date.now() + limit;
        }
      }
      if (Date.now() > deadline) return late(last);
      await pause(700);
    }
  }
}

// Reads a table once its content has stopped changing.
async function settle(run, tabId, spec, limit, label, skip) {
  let mark = null, same = 0;
  await run.wait(tabId, limit, () => run.inside(tabId, readTable, [spec]), data => {
    if (data.down) throw Error('Hub tạm thời không phản hồi. Lấy lại sau ít phút.');
    if (!data.headers || data.mark === skip) { mark = null; return undefined; }
    same = data.mark === mark ? same + 1 : 0;
    mark = data.mark;
    return same >= (data.count ? 1 : 8) ? true : undefined;
  }, async last => {
    await run.show(tabId);
    if (last?.mark === skip && skip) throw Error(label + ' không chuyển sang trang tiếp theo.');
    throw Error('Chưa đọc được bảng ' + label + ' sau ' + Math.round(limit / minutes) + ' phút' +
      (last?.waiting === 'query' ? ' vì trang Hub đổi bộ lọc' : '') + '. Tab Hub đang mở để bạn kiểm tra; khi bảng hiện đủ, bấm lấy lại hoặc nạp file xuất từ Hub.');
  });
  const data = await run.inside(tabId, readTable, [{...spec, rows: true}]);
  if (!data?.rows || data.mark !== mark) throw Error(label + ' thay đổi trong lúc đọc. Bấm lấy lại.');
  return data;
}

function deliver(run, headers, rows, extra = {}) {
  if (rows.length > maxRows) throw Error('Báo cáo có hơn ' + maxRows.toLocaleString('vi-VN') + ' dòng. Chọn ít center hơn rồi lấy lại.');
  for (let start = 0; start < rows.length; start += 1000) run.post({type: 'rows', rows: rows.slice(start, start + 1000)});
  run.post({type: 'done', headers, total: rows.length, ...extra});
}

async function hubFilters(run, tabId, region, centers) {
  let best = {regions: {}, centers: {}};
  return run.wait(tabId, 45000, () => run.inside(tabId, readFilters, [centers]), data => {
    if (Object.keys(data.centers).length >= Object.keys(best.centers).length) best = data;
    Object.assign(regionIds, data.regions);
    if (data.ready && regionIds[region] && (!centers.length || Object.keys(data.centers).length === centers.length)) return data;
    return undefined;
  }, () => best);
}

const paymentSpec = {path: paymentPath, anchor: ['centercode', 'invoicedate', 'vatinvoiceno'], rows: false};
const range = job => ({fromDate: job.from, toDate: job.to});

async function chosenTab(origin, path, job) {
  const tabs = await chrome.tabs.query({url: hubMatch});
  const tab = tabs.find(item => sameReport(item.url, origin, path, range(job)));
  return tab ? {id: tab.id, url: new URL(tab.url)} : null;
}

// Finds the Hub's IDs for the region and centers. When the filter cannot be
// read, a Payment List tab the user has already filtered supplies them.
async function paymentScope(run, tabId) {
  const {job} = run;
  const notes = [];
  run.step('Đọc danh sách Region và Center trên Hub');
  let filters = await hubFilters(run, tabId, job.region, regionIds[job.region] ? job.centers : []);
  const manual = await chosenTab(hubOrigin, paymentPath, job);
  const own = manual && manual.id !== tabId && manual.url.searchParams.get('region') ? manual.url.searchParams : null;
  const regionId = regionIds[job.region] ?? own?.get('region');
  if (!regionId) {
    await run.show(tabId);
    throw Error('Chưa đọc được mã vùng trên Hub. Trong tab Payment List vừa mở, chọn Region, Center và kỳ, bấm xem báo cáo, rồi quay lại bấm lấy lại.');
  }
  regionIds[job.region] = regionId;
  if (Object.keys(filters.centers).length < job.centers.length) {
    run.url = paymentUrl(job, regionId, [], 1);
    await chrome.tabs.update(tabId, {url: run.url});
    await pause(800);
    filters = await hubFilters(run, tabId, job.region, job.centers);
  }
  let ids = job.centers.map(code => filters.centers[code]).filter(Boolean);
  const absent = job.centers.filter(code => !filters.centers[code]);
  if (!ids.length) {
    ids = own?.get('centers')?.split('_').filter(Boolean) ?? [];
    notes.push(ids.length ? 'Đã dùng Center đang chọn trong tab Payment List của bạn.'
      : 'Chưa đọc được trình đơn Center trên Hub nên đã lấy cả vùng rồi lọc theo center đã chọn.');
  } else if (absent.length) {
    notes.push('Trình đơn Center trên Hub không có: ' + absent.join(', ') + '.');
  }
  return {regionId, ids, notes};
}

async function readPayments(run) {
  const {job} = run;
  run.url = paymentUrl(job, regionIds[job.region] ?? northRegionId, [], 1);
  const tabId = await run.open(run.url);
  const {regionId, ids, notes} = await paymentScope(run, tabId);
  const load = async (size, page) => {
    run.url = paymentUrl(job, regionId, ids, size, page);
    await chrome.tabs.update(tabId, {url: run.url});
    await pause(800);
    const query = Object.fromEntries(new URL(run.url).searchParams);
    return settle(run, tabId, {...paymentSpec, query}, 30 * minutes, 'Payment List');
  };
  run.step('Đếm số dòng Payment List');
  const probe = await load(1, 1);
  const total = probe.total ?? (probe.more ? null : probe.count);
  if (total === null) {
    await run.show(tabId);
    throw Error('Payment List không cho biết tổng số dòng nên chưa thể lấy đủ. Xuất Excel từ Hub rồi nạp file.');
  }
  if (total > maxRows) throw Error('Payment List có ' + total.toLocaleString('vi-VN') + ' dòng. Chọn ít center hơn rồi lấy lại.');
  let rows = probe.rows, headers = probe.headers;
  if (total > rows.length) {
    run.step('Tải ' + total.toLocaleString('vi-VN') + ' dòng Payment List');
    const first = await load(total, 1);
    ({rows, headers} = first);
    const size = rows.length;
    for (let page = 2; rows.length < total && size; page++) {
      run.step('Payment List · trang ' + page + ' · ' + rows.length + '/' + total);
      const data = await load(size, page);
      if (!data.count || (data.start !== undefined && data.start !== rows.length + 1)) break;
      rows = rows.concat(data.rows);
    }
  }
  if (rows.length !== total) throw Error('Payment List báo ' + total + ' dòng nhưng đọc được ' + rows.length + '. Bấm lấy lại.');
  deliver(run, headers, rows, {notes});
}

async function readRetail(run) {
  const {job} = run;
  const label = 'RT01';
  const manual = await chosenTab(retailOrigin, retailPath, job);
  let regionId = regionIds[job.region] ?? manual?.url.searchParams.get('regionId');
  if (!regionId) {
    run.step('Đọc mã vùng trên Hub');
    run.url = paymentUrl(job, northRegionId, [], 1);
    const filterTab = await run.open(run.url);
    await hubFilters(run, filterTab, job.region, []);
    regionId = regionIds[job.region];
    if (!regionId) {
      await run.show(filterTab);
      throw Error('Chưa đọc được mã vùng trên Hub. Lấy Payment List trước, hoặc mở RT01, chọn vùng và kỳ rồi bấm lấy lại.');
    }
  }
  const query = {regionId, ...range(job)};
  const spec = {path: retailPath, query, loose: true, anchor: ['ordercode', 'einvoice', 'paymentmethod'], single: ['quantity', 'price', 'amount']};
  run.step('Mở báo cáo RT01');
  run.url = retailUrl(job, regionId);
  // A table the user already has on screen is read in place, from its first page.
  const ready = manual?.url.searchParams.get('regionId') === regionId ? await run.inside(manual.id, readTable, [spec]) : null;
  const usable = ready?.headers && ready.count && (ready.start === undefined ? !ready.pager : ready.start === 1);
  const tabId = usable ? manual.id : await run.open(run.url);
  let data = await settle(run, tabId, spec, 5 * minutes, label);
  const {headers, total} = data;
  let rows = data.rows;
  const seen = new Set([data.mark]);
  for (let page = 2; data.more && (total === null || rows.length < total); page++) {
    run.step('RT01 · trang ' + page + ' · ' + rows.length + (total === null ? '' : '/' + total) + ' dòng');
    const clicked = await run.inside(tabId, readTable, [{...spec, next: true}]);
    if (!clicked?.clicked) break;
    data = await settle(run, tabId, {...spec, loose: true, query: {...query}}, 2 * minutes, label, data.mark);
    if (seen.has(data.mark)) throw Error('RT01 trả trùng trang ' + page + '. Bấm lấy lại.');
    seen.add(data.mark);
    rows = rows.concat(data.rows);
    if (rows.length > maxRows) break;
  }
  if (total !== null && rows.length !== total) {
    await run.show(tabId);
    throw Error('RT01 báo ' + total + ' dòng nhưng đọc được ' + rows.length + '. Chọn hiện nhiều dòng hơn trên tab RT01 rồi lấy lại, hoặc nạp file xuất.');
  }
  deliver(run, headers, rows, {notes: total === null && seen.size > 1 ? ['RT01 không hiện tổng số dòng; đã đọc ' + seen.size + ' trang đến trang cuối.'] : []});
}

async function readLedger(run) {
  const {job} = run;
  const ranges = sunRanges(job, todaySerial());
  run.step('Mở Daily Interface');
  run.url = sunUrl(ranges[0], 'AHN');
  const tabs = await chrome.tabs.query({url: hubMatch});
  const tabId = tabs.find(tab => sameReport(tab.url, hubOrigin, sunPath, {}))?.id ?? await run.open(run.url);
  const {regions: listed} = await run.wait(tabId, 45000, () => run.inside(tabId, readSunPage, [hubOrigin, sunPath, sunColumns, null]),
    data => data.ready ? data : undefined, async () => {
      await run.show(tabId);
      throw Error('Chưa mở được Daily Interface. Kiểm tra quyền xem báo cáo trên Hub rồi lấy lại.');
    });
  const regions = [...new Set(['AHN', 'ATH', ...(job.region === 'north' ? [] : listed)])];
  const rows = [];
  for (const part of ranges) {
    for (const region of regions) {
      const label = 'CTB ' + region + ' · ' + part.from.split('-').reverse().join('/') + ' – ' + part.to.split('-').reverse().join('/');
      const page = async number => {
        const data = await run.inside(tabId, readSunPage, [hubOrigin, sunPath, sunColumns, sunParams(part, region, number)]);
        if (data?.login) throw Error('Phiên Hub đã hết hạn. Đăng nhập lại rồi bấm lấy lại.');
        if (data?.error) throw Error(label + ': ' + data.error);
        if (!Array.isArray(data?.rows)) throw Error(label + ': tab Daily Interface đã chuyển trang. Bấm lấy lại.');
        return data;
      };
      run.step(label);
      const first = await page(1);
      const pages = Math.max(1, Math.ceil(first.total / sunPageSize));
      const seen = new Set();
      const add = (number, data) => {
        const expected = Math.min(sunPageSize, first.total - (number - 1) * sunPageSize);
        const mark = JSON.stringify(data.rows);
        if (data.total !== first.total || data.rows.length !== expected) throw Error(label + ' đổi số dòng trong lúc lấy. Bấm lấy lại.');
        if (data.rows.length && seen.has(mark)) throw Error(label + ' trả trùng trang ' + number + '. Bấm lấy lại.');
        seen.add(mark);
        for (const row of data.rows) rows.push(row);
      };
      add(1, first);
      for (let next = 2; next <= pages; next += 3) {
        run.tick();
        run.step(label + ' · trang ' + next + '/' + pages);
        const numbers = [next, next + 1, next + 2].filter(number => number <= pages);
        const batch = await Promise.all(numbers.map(page));
        batch.forEach((data, index) => add(numbers[index], data));
      }
    }
  }
  // Only bank receipts link an invoice to the ledger.
  const receipts = rows.filter(row => /br/i.test(String(row[0])));
  if (rows.length > maxRows * 10) throw Error('CTB có quá nhiều dòng.');
  for (let start = 0; start < receipts.length; start += 1000) run.post({type: 'rows', rows: receipts.slice(start, start + 1000)});
  run.post({type: 'done', headers: [...sunColumns], total: receipts.length, notes: ranges.length > 1 ? ['Gồm cả BR ' + lateDays + ' ngày đầu tháng sau.'] : []});
}

async function readInvoices(run) {
  const {job} = run;
  run.step('Mở cổng hóa đơn điện tử');
  const tabs = await chrome.tabs.query({url: taxOrigin + '/*'});
  const tabId = tabs[0]?.id ?? await run.open(taxOrigin + '/');
  let refused = null, asked = '';
  const ask = async text => {
    if (asked === text) return;
    asked = text;
    run.asked = true;
    await run.show(tabId);
    run.text = 'Chờ đăng nhập cổng thuế';
    run.post({type: 'login', text});
  };
  const session = async () => {
    const deadline = Date.now() + 15 * minutes;
    for (;;) {
      run.tick();
      const data = await run.inside(tabId, readTaxSession, [], 'ISOLATED');
      if (data?.mark && data.mark !== refused) {
        if (!job.other.includes(data.account)) return data;
        refused = data.mark;
      }
      if (data?.login) await ask('Đăng nhập cổng thuế trên trang vừa mở, gõ captcha, web sẽ tự lấy tiếp.');
      else if (data) await ask('Cổng thuế đang mở tài khoản đã lấy. Đăng xuất rồi đăng nhập tài khoản còn lại, web sẽ tự lấy tiếp.');
      if (Date.now() > deadline) throw Error('Quá 15 phút chưa đăng nhập cổng thuế. Bấm lấy lại khi sẵn sàng.');
      await pause(1500);
    }
  };
  const search = taxSearch(job);
  const page = async (service, state) => {
    for (let attempt = 0; ; attempt++) {
      run.tick();
      const data = await run.inside(tabId, readTaxPage, [service, search, taxPageSize, state], 'ISOLATED');
      if (data?.limited && attempt < 3) {
        run.step('Cổng thuế yêu cầu chờ, thử lại sau 30 giây');
        for (let left = 0; left < 30; left++) { run.tick(); await pause(1000); }
        continue;
      }
      if (data?.limited) throw Error('Cổng thuế báo tra cứu quá nhiều lần. Đợi ít phút rồi lấy lại.');
      if (data?.error) throw Error(data.error);
      if (data || attempt > 3) return data;
      await pause(1000);
    }
  };
  for (;;) {
    const {account, mark} = await session();
    const invoices = [], sellers = new Set(account && /^\d{10}(?:-\d{3})?$/.test(account) ? [account] : []);
    let retry = false;
    for (const service of taxServices) {
      const label = service === 'query' ? 'Hóa đơn bán ra' : 'Hóa đơn từ máy tính tiền';
      run.step(label);
      let state = null, count = 0, total = null;
      do {
        const data = await page(service, state);
        if (!data || data.login) { retry = true; break; }
        if (total !== null && data.total !== total) throw Error(label + ' thay đổi trong lúc lấy. Bấm lấy lại.');
        total = data.total;
        count += data.rows.length;
        for (const row of data.rows) {
          if (row.nbmst) sellers.add(row.nbmst);
          invoices.push(row);
        }
        if (job.other.some(value => sellers.has(value))) { refused = mark; retry = true; break; }
        run.step(label + ' · ' + count + '/' + total);
        if (count < total && (!data.state || !data.rows.length || data.state === state)) throw Error(label + ' báo ' + total + ' dòng nhưng chỉ trả ' + count + '. Bấm lấy lại.');
        state = data.state;
        if (count < total) await pause(400);
      } while (count < total);
      if (retry) break;
      if (count !== total) throw Error(label + ' báo ' + total + ' dòng nhưng trả ' + count + '. Bấm lấy lại.');
    }
    if (retry) continue;
    deliver(run, [...taxColumns], invoices.map(taxRow), {accounts: [...sellers]});
    return;
  }
}

const readers = {pml: readPayments, retail: readRetail, ctb: readLedger, hd: readInvoices};

chrome.runtime.onConnect.addListener(port => {
  let allowed = false;
  try { allowed = port.sender?.frameId === 0 && siteOrigins.has(new URL(port.sender.url).origin); } catch {}
  if (!allowed || port.name !== 'zhn-hub') {
    port.disconnect();
    return;
  }
  let closed = false, started = false;
  port.onDisconnect.addListener(() => { closed = true; });
  port.onMessage.addListener(async message => {
    if (started || typeof message?.id !== 'string' || message.id.length > 64) return;
    started = true;
    const post = payload => {
      if (closed) return;
      try { port.postMessage({...payload, id: message.id}); } catch { closed = true; }
    };
    let run;
    try {
      const job = hubJob(message.job);
      run = new Run(job, post, () => closed);
      post({type: 'started'});
      await readers[job.source](run);
      // The user signed in on another tab, so bring them back to the ZHN page.
      if (run.asked) await run.show(port.sender.tab.id);
    } catch (error) {
      if (!(error instanceof Stopped)) post({type: 'error', message: error?.message || 'Không đọc được dữ liệu trên web.'});
    } finally {
      await run?.close();
    }
  });
});

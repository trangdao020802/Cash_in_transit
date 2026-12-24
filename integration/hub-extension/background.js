import {regions} from './centers.mjs';
import {
  hubJob, hubMatch, hubOrigin, lateDays, maxRows, northRegionId, paymentPath, paymentUrl, retailOrigin, retailPath, retailUrl, sunColumns, sunPageSize,
  sunParams, sunPath, sunRanges, sunUrl, taxColumns, taxOrigin, taxRow, taxScope, todaySerial
} from './hub-protocol.mjs';
import {
  closeInvoiceTool, prepareInvoiceTool, readInvoiceTool, readSunPage, readTable, readTaxSession, setScope, startInvoiceTool, stillPressed
} from './pages.js';
import {pmlColumns, retailColumns} from './sources.mjs';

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
    this.post({type: 'progress', text});
  }
  // Chrome stops a worker that stays silent, even while it waits for a slow page.
  pulse() {
    if (this.waiting) this.post({type: 'login', text: this.waiting});
    else if (this.text) this.post({type: 'progress', text: this.text + ' · ' + Math.round((Date.now() - this.started) / 1000) + ' giây'});
  }
  tick() {
    if (this.stopped()) throw new Stopped();
  }
  // Hands the tab to the user with one instruction.
  async ask(tabId, text) {
    if (this.waiting === text) return;
    this.waiting = text;
    this.asked = true;
    await this.show(tabId);
    this.post({type: 'login', text});
  }
  resume() {
    if (!this.waiting) return;
    this.waiting = '';
    this.post({type: 'progress', text: this.text});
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
  // Runs at once: waiting for a slow page to finish loading would outlast the worker.
  async inside(tabId, func, args = [], world = 'MAIN') {
    try {
      const [response] = await chrome.scripting.executeScript({target: {tabId}, world, func, args, injectImmediately: true});
      return response?.result ?? null;
    } catch {
      if (!await chrome.tabs.get(tabId).catch(() => null)) throw Error('Tab báo cáo đã bị đóng. Bấm lấy lại.');
      return null; // The tab is still loading or redirecting.
    }
  }
  // Polls a page function until `accept` returns a value. A sign-in page is shown
  // to the user once and gets its own waiting time.
  async wait(tabId, limit, read, accept, late) {
    let deadline = Date.now() + limit, returnTo = null, last = null;
    for (;;) {
      this.tick();
      const data = await read();
      if (data?.login) {
        if (this.waiting !== loginText) deadline = Date.now() + 10 * minutes;
        await this.ask(tabId, loginText);
        returnTo = this.url;
      } else if (data) {
        if (this.waiting === loginText) this.resume();
        last = data;
        if (data.error) {
          await this.show(tabId);
          throw Error(data.error);
        }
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

// Reads a table once its content has stopped changing. `skip` is the page just read;
// `before` is the table as it was when Search was pressed.
async function settle(run, tabId, spec, limit, label, {skip, before} = {}) {
  let mark = null, since = 0;
  const started = Date.now();
  await run.wait(tabId, limit, async () => {
    const data = await run.inside(tabId, readTable, [spec]);
    const stale = before && data?.mark === before && Date.now() - started < 20000;
    return stale && await run.inside(tabId, stillPressed) ? {waiting: 'search'} : data;
  }, data => {
    if (data.down) throw Error('Hub tạm thời không phản hồi. Lấy lại sau ít phút.');
    if (!data.headers || data.mark === skip) { mark = null; return undefined; }
    if (data.mark !== mark) { mark = data.mark; since = Date.now(); return undefined; }
    // An empty table is believed only after the page has been quiet for a while.
    const quiet = data.count ? 600 : data.busy ? Infinity : data.empty ? 20000 : 90000;
    return Date.now() - since > quiet || undefined;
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

// Reads the pages after `first` with the report's own Next button.
async function followPages(run, tabId, spec, label, first) {
  const {total} = first, seen = new Set([first.mark]);
  let {rows} = first, data = first;
  for (let page = 2; data.more && (total === null || rows.length < total) && rows.length <= maxRows; page++) {
    run.step(label + ' · trang ' + page + ' · ' + rows.length + (total === null ? '' : '/' + total) + ' dòng');
    const clicked = await run.inside(tabId, readTable, [{...spec, anyPage: true, next: true}]);
    if (!clicked?.clicked) break;
    data = await settle(run, tabId, {...spec, anyPage: true}, 5 * minutes, label, {skip: data.mark});
    if (seen.has(data.mark)) throw Error(label + ' trả trùng trang ' + page + '. Bấm lấy lại.');
    seen.add(data.mark);
    rows = rows.concat(data.rows);
  }
  if (total !== null && rows.length !== total) {
    await run.show(tabId);
    throw Error(label + ' báo ' + total + ' dòng nhưng đọc được ' + rows.length + '. Chọn hiện nhiều dòng hơn trên tab ' + label + ' rồi lấy lại, hoặc nạp file xuất.');
  }
  return {rows, notes: total === null && seen.size > 1 ? [label + ' không hiện tổng số dòng; đã đọc ' + seen.size + ' trang đến trang cuối.'] : []};
}

function deliver(run, headers, rows, extra = {}) {
  if (rows.length > maxRows) throw Error('Báo cáo có hơn ' + maxRows.toLocaleString('vi-VN') + ' dòng. Chọn ít center hơn rồi lấy lại.');
  for (let start = 0; start < rows.length; start += 1000) run.post({type: 'rows', rows: rows.slice(start, start + 1000)});
  run.post({type: 'done', headers, total: rows.length, ...extra});
}

const plainName = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const paymentSpec = {path: paymentPath, query: {}, loose: true, anchor: ['centercode', 'invoicedate', 'vatinvoiceno'], keys: ['centercode', 'invoicedate'],
  columns: pmlColumns.map(plainName)};
const range = job => ({fromDate: job.from, toDate: job.to});

async function chosenTab(origin, path, job) {
  const tabs = await chrome.tabs.query({url: hubMatch});
  const tab = tabs.find(item => sameReport(item.url, origin, path, range(job)));
  return tab ? {id: tab.id, url: new URL(tab.url)} : null;
}

// Sets Region, Center and page size on the report's own form. Returns the centers
// missing from the Hub's list, or null when the form cannot be worked.
async function pickScope(run, tabId, region, codes) {
  let ready = 0, blind = 0, picked = 0, whole = false;
  return run.wait(tabId, minutes, () => run.inside(tabId, setScope, [{path: paymentPath, region, codes: whole ? [] : codes, trust: picked > 3}]), data => {
    Object.assign(regionIds, data.ids);
    if (data.acted === 'region') picked++;
    if (data.waiting === 'centers' && ++blind > 25) whole = true;
    // The Center list is refilled after Region changes, so the form has to hold still.
    ready = data.ready ? ready + 1 : 0;
    return ready > 2 ? {absent: whole ? null : data.absent} : undefined;
  }, () => null);
}

async function search(run, tabId, region, codes) {
  const scope = await pickScope(run, tabId, region, codes);
  if (!scope) return null;
  const before = (await run.inside(tabId, readTable, [paymentSpec]))?.mark;
  const pressed = await run.inside(tabId, setScope, [{path: paymentPath, region, codes: scope.absent ? codes : [], trust: true, press: true}]);
  if (!pressed?.pressed) return null;
  await pause(1000);
  return {...scope, ...await settle(run, tabId, paymentSpec, 10 * minutes, 'Payment List', {before})};
}

async function readPayments(run) {
  const {job} = run, label = 'Payment List', place = regions[job.region].label, notes = [];
  run.url = paymentUrl(job, regionIds[job.region] ?? northRegionId, [], 20);
  const tabId = await run.open(run.url);
  const scoped = async () => {
    run.step('Chọn Region ' + place + ' và ' + job.centers.length + ' center trên Hub');
    const found = await search(run, tabId, job.region, job.centers);
    if (found?.rows.length) return found;
    // The form did not answer: the user picks once and the rest carries on by itself.
    await run.ask(tabId, (found ? 'Hub chưa hiện dòng nào cho Region ' + place + '.' : 'Web chưa chọn được bộ lọc trên Hub.') +
      ' Trên tab Payment List vừa mở, chọn Region ' + place + ', Center và ngày rồi bấm Search; web sẽ tự đọc tiếp.');
    await run.wait(tabId, 15 * minutes, () => run.inside(tabId, readTable, [paymentSpec]), data => data.count > 0 || undefined, () => {
      throw Error('Quá 15 phút Payment List chưa có dòng nào. Kiểm tra Region, Center và ngày trên Hub rồi bấm lấy lại.');
    });
    run.resume();
    return settle(run, tabId, paymentSpec, 10 * minutes, label);
  };
  const guard = total => {
    if (total > maxRows) throw Error('Payment List có ' + total.toLocaleString('vi-VN') + ' dòng. Chọn ít center hơn rồi lấy lại.');
  };
  let found = await scoped();
  if (found.absent === null) notes.push('Chưa đọc được trình đơn Center trên Hub nên đã lấy cả vùng rồi lọc theo center đã chọn.');
  else if (found.absent?.length) notes.push('Trình đơn Center trên Hub không có: ' + found.absent.join(', ') + '.');
  guard(found.total);

  // Once Search has put the whole filter in the address, one page can hold every row.
  const address = new URL((await chrome.tabs.get(tabId)).url);
  if (found.total > found.rows.length && address.href !== run.url && address.searchParams.get('region')) {
    const {total} = found;
    const load = async (size, page) => {
      address.searchParams.set('ps', size);
      address.searchParams.set('p', page);
      run.url = address.href;
      await chrome.tabs.update(tabId, {url: run.url});
      await pause(800);
      return settle(run, tabId, {...paymentSpec, query: Object.fromEntries(address.searchParams), loose: false}, 30 * minutes, label);
    };
    run.step('Tải ' + total.toLocaleString('vi-VN') + ' dòng Payment List');
    let data = await load(total, 1), {rows} = data;
    const size = rows.length;
    for (let page = 2; size && rows.length < total; page++) {
      run.step('Payment List · trang ' + page + ' · ' + rows.length + '/' + total + ' dòng');
      data = await load(size, page);
      if (!data.count || (data.start !== undefined && data.start !== rows.length + 1)) break;
      rows = rows.concat(data.rows);
    }
    if (rows.length === total) {
      deliver(run, data.headers, rows, {notes});
      return;
    }
    // The address was not enough after all, so go back to the form and turn the pages.
    found = await scoped();
    guard(found.total);
  }
  const pages = await followPages(run, tabId, paymentSpec, label, found);
  deliver(run, found.headers, pages.rows, {notes: [...notes, ...pages.notes]});
}

async function readRetail(run) {
  const {job} = run;
  const label = 'RT01';
  const manual = await chosenTab(retailOrigin, retailPath, job);
  let regionId = regionIds[job.region] ?? manual?.url.searchParams.get('regionId');
  if (!regionId) {
    run.step('Đọc mã vùng trên Hub');
    run.url = paymentUrl(job, northRegionId, [], 20);
    const filterTab = await run.open(run.url);
    await pickScope(run, filterTab, job.region, []);
    regionId = regionIds[job.region];
    if (!regionId) {
      await run.show(filterTab);
      throw Error('Chưa đọc được mã vùng trên Hub. Lấy Payment List trước, hoặc mở RT01, chọn vùng và kỳ rồi bấm lấy lại.');
    }
  }
  const query = {regionId, ...range(job)};
  const spec = {path: retailPath, query, loose: true, anchor: ['ordercode', 'einvoice', 'paymentmethod'],
    keys: ['ordercode', 'productname', 'productcode', 'amount'], columns: retailColumns.map(plainName), single: ['quantity', 'price', 'amount']};
  run.step('Mở báo cáo RT01');
  run.url = retailUrl(job, regionId);
  // A table the user already has on screen is read in place, from its first page.
  const ready = manual?.url.searchParams.get('regionId') === regionId ? await run.inside(manual.id, readTable, [spec]) : null;
  const usable = ready?.headers && ready.count && (ready.start === undefined ? !ready.pager : ready.start === 1);
  const tabId = usable ? manual.id : await run.open(run.url);
  const first = await settle(run, tabId, spec, 10 * minutes, label);
  const {rows, notes} = await followPages(run, tabId, spec, label, first);
  if (!rows.length) notes.push('RT01 không có dòng nào cho vùng và kỳ này.');
  deliver(run, first.headers, rows, {notes});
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

// Sold invoices come from the "Tải HĐ hàng loạt" tool, which runs on the tax portal
// at the pace the portal allows. The user signs in and types every captcha.
async function readInvoices(run) {
  const {job} = run, scope = taxScope(job);
  run.step('Mở trang thuế và công cụ Tải HĐ hàng loạt');
  const tabs = await chrome.tabs.query({url: taxOrigin + '/*'});
  const tabId = tabs[0]?.id ?? await run.open(taxOrigin + '/');
  const act = (func, args) => run.inside(tabId, func, args);
  run.asked = true;
  await run.show(tabId);

  const session = async () => {
    const deadline = Date.now() + 15 * minutes;
    for (let last = null; ;) {
      run.tick();
      const data = await run.inside(tabId, readTaxSession, [], 'ISOLATED');
      const other = data?.mark && job.other.includes(data.account);
      if (data?.mark && !other) {
        // Signing in reloads the page, so the session is used once it has held still.
        const state = data.mark === last ? await act(prepareInvoiceTool, [scope.from, scope.to]) : null;
        if (state?.busy) throw Error('Công cụ Tải HĐ hàng loạt đang chạy trên trang thuế. Đợi công cụ xong rồi bấm lấy lại.');
        if (state) return data.account;
        last = data.mark;
      } else last = null;
      if (data?.login) await run.ask(tabId, 'Đăng nhập trang thuế trên tab vừa mở và gõ captcha, công cụ sẽ tự chạy.');
      else if (other) await run.ask(tabId, 'Trang thuế đang mở tài khoản đã lấy. Đăng xuất rồi đăng nhập tài khoản còn lại, công cụ sẽ tự chạy.');
      if (Date.now() > deadline) throw Error('Quá 15 phút chưa đăng nhập trang thuế. Bấm lấy lại khi sẵn sàng.');
      await pause(1000);
    }
  };
  // Returns null when the page was reloaded under the tool.
  const scan = async () => {
    await act(closeInvoiceTool);
    try {
      await chrome.scripting.executeScript({target: {tabId}, world: 'MAIN', files: ['tai-hd-hang-loat.js']});
    } catch {
      return null;
    }
    if (!await act(startInvoiceTool)) return null;
    const deadline = Date.now() + 45 * minutes;
    for (;;) {
      run.tick();
      const data = await act(readInvoiceTool, [scope.key]);
      if (data?.gone) return null;
      if (data?.error) throw Error('Công cụ Tải HĐ hàng loạt báo: ' + data.error);
      if (data?.changed) throw Error('Điều kiện tìm trên công cụ không còn là hóa đơn bán ra ' + scope.from + ' – ' + scope.to + '. Bấm lấy lại.');
      if (data?.rows) return data.rows;
      if (data?.captcha) await run.ask(tabId, 'Trang thuế hỏi mã xác nhận cho hóa đơn máy tính tiền. Gõ mã vào ô của công cụ, phần còn lại tự chạy.');
      else if (data?.relogin) await run.ask(tabId, 'Phiên trang thuế đã hết hạn. Đăng nhập lại trên trang đó, công cụ tự chạy tiếp.');
      else if (data?.partial) await run.ask(tabId, 'Công cụ báo danh sách có thể còn thiếu. Đợi ít phút rồi bấm "Quét lại 1 lượt" trên trang thuế, web sẽ tự nhận.');
      else if (data?.busy) {
        run.resume();
        run.text = 'Công cụ đang quét hóa đơn bán ra' + (data.percent ? ' · ' + data.percent : '');
      }
      if (Date.now() > deadline) throw Error('Công cụ Tải HĐ hàng loạt chạy quá 45 phút chưa xong. Bấm lấy lại sau.');
      await pause(1000);
    }
  };

  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const account = await session();
      run.resume();
      run.step('Công cụ đang quét hóa đơn bán ra');
      const invoices = await scan();
      if (!invoices) continue;
      const now = await run.inside(tabId, readTaxSession, [], 'ISOLATED');
      const sellers = new Set([account, ...invoices.map(row => row.nbmst)].filter(value => /^\d{10}(?:-\d{3})?$/.test(value ?? '')));
      if ((now?.mark && now.account !== account) || job.other.some(value => sellers.has(value))) {
        throw Error('Tài khoản trang thuế đã đổi trong lúc quét. Bấm lấy lại.');
      }
      await act(closeInvoiceTool);
      deliver(run, [...taxColumns], invoices.map(taxRow), {accounts: [...sellers]});
      return;
    }
    throw Error('Trang thuế tải lại nhiều lần nên công cụ chưa chạy xong. Bấm lấy lại.');
  } catch (error) {
    if (error instanceof Stopped) await act(closeInvoiceTool).catch(() => {});
    throw error;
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
    let run, pulse;
    try {
      const job = hubJob(message.job);
      run = new Run(job, post, () => closed);
      post({type: 'started'});
      pulse = setInterval(() => run.pulse(), 5000);
      await readers[job.source](run);
      // The user signed in on another tab, so bring them back to the ZHN page.
      if (run.asked) await run.show(port.sender.tab.id);
    } catch (error) {
      if (!(error instanceof Stopped)) post({type: 'error', message: error?.message || 'Không đọc được dữ liệu trên web.'});
    } finally {
      clearInterval(pulse);
      await run?.close();
    }
  });
});

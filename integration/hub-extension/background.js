import {regions} from './centers.mjs';
import {upper} from './domain.mjs';
import {
  hubJob, hubMatch, hubOrigin, lateDays, maxRows, northRegionId, paymentPath, paymentUrl, retailOrigin, retailPath, retailSizes, retailUrl, sunColumns,
  sunPageSize, sunParams, sunPath, sunRanges, sunUrl, taxColumns, taxOrigin, taxRow, taxScope, todaySerial
} from './hub-protocol.mjs';
import {
  closeInvoiceTool, describePage, frameName, frameState, growPage, mountFrame, prepareInvoiceTool, readInvoiceTool, readScope, readSunPage, readTable,
  readTaxSession, removeFrame, setScope, startInvoiceTool, stillPressed, watchInvoiceTool
} from './pages.js';
import {pmlColumns, retailColumns} from './sources.mjs';

const siteOrigins = new Set(chrome.runtime.getManifest().content_scripts.flatMap(script => script.matches.map(match => new URL(match).origin)));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const minutes = 60000;
const loginText = 'Phiên Hub đã hết. Đăng nhập lại trên tab Hub, web sẽ tự lấy tiếp.';
const missingText = 'Chưa có tab Hub nào đang mở. Mở Hub và đăng nhập, web sẽ tự lấy tiếp.';
class Stopped extends Error {}
class Incomplete extends Error {}

// Region and center IDs read from the Hub's own filter, kept while this worker is alive.
const known = {regions: {north: northRegionId}, centers: {}};
const frames = new Set();

function sameReport(url, origin, path, query) {
  try {
    const parsed = new URL(url);
    return parsed.origin === origin && parsed.pathname.toLowerCase().replace(/\/$/, '') === path.toLowerCase() &&
      Object.entries(query).every(([key, value]) => (parsed.searchParams.get(key) ?? value) === value);
  } catch {
    return false;
  }
}

class Run {
  constructor(job, post, stopped, id) {
    this.job = job;
    this.post = post;
    this.stopped = stopped;
    this.frame = 'zhn-report:' + id;
    this.started = Date.now();
    this.losses = 0;
  }
  step(text) {
    this.text = text;
    this.post({type: 'progress', text});
  }
  // Chrome stops a worker that stays silent, even while it waits for a slow page.
  pulse() {
    if (this.waiting) this.post({type: 'login', text: this.waiting, open: this.link});
    else if (this.text) this.post({type: 'progress', text: this.text + ' · ' + Math.round((Date.now() - this.started) / 1000) + ' giây'});
  }
  tick() {
    if (this.stopped()) throw new Stopped();
  }
  // Asks the user for one thing. `tabId` is brought forward when they have to act in it;
  // `link` names the page the site offers to open when no tab has it.
  async ask(text, {tabId, link = ''} = {}) {
    if (this.waiting === text) return;
    Object.assign(this, {waiting: text, link, asked: true});
    if (tabId) await this.show(tabId);
    this.post({type: 'login', text, open: link});
  }
  resume(text = this.waiting) {
    if (!this.waiting || this.waiting !== text) return;
    this.waiting = '';
    this.post({type: 'progress', text: this.text});
  }
  async show(id) {
    const tab = await chrome.tabs.update(id, {active: true}).catch(() => null);
    if (tab?.windowId) await chrome.windows.update(tab.windowId, {focused: true}).catch(() => {});
  }

  // Waits until the user has a tab that `accept` takes. This extension never creates one.
  async tab(pattern, accept, text, link) {
    for (const deadline = Date.now() + 15 * minutes; ;) {
      this.tick();
      const tabs = (await chrome.tabs.query({url: pattern})).filter(tab => accept(tab.url));
      const tab = tabs.find(item => !item.discarded) ?? tabs[0];
      if (tab) {
        // Chrome unloads tabs it has not shown for long; such a tab answers only after a reload.
        if (tab.discarded) await chrome.tabs.reload(tab.id).then(() => pause(2000));
        this.resume(text);
        return tab.id;
      }
      await this.ask(text, {link});
      if (Date.now() > deadline) throw Error('Quá 15 phút chưa thấy trang cần mở. Bấm lấy lại khi sẵn sàng.');
      await pause(1000);
    }
  }
  // Loads an address in the hidden frame, or in the tab the user opened for this report.
  async go(url) {
    this.url = url;
    this.mounted = Date.now();
    if (this.place && !this.place.frame) {
      await chrome.tabs.update(this.place.tabId, {url});
      await pause(800);
      return;
    }
    const {origin} = new URL(url);
    const tabs = await chrome.tabs.query({url: hubMatch});
    const near = tabs.find(tab => !tab.discarded && new URL(tab.url).origin === origin);
    const tabId = near?.id ?? await this.tab(hubMatch, () => true, missingText, 'hub');
    if (this.place && this.place.tabId !== tabId) await this.close();
    frames.add(this.frame);
    this.place = {tabId, frame: true, frameId: null};
    await this.call({tabId}, mountFrame, [this.frame, url, [...frames]], 'ISOLATED');
  }
  async close() {
    frames.delete(this.frame);
    const {place} = this;
    this.place = null;
    if (place?.frame) await this.call({tabId: place.tabId}, removeFrame, [this.frame], 'ISOLATED');
    else if (place?.back) await chrome.tabs.update(place.tabId, {url: place.back}).catch(() => {});
  }
  // Runs at once: waiting for a slow page to finish loading would outlast the worker.
  async call(target, func, args, world) {
    let timer;
    try {
      return await Promise.race([chrome.scripting.executeScript({target, world, func, args, injectImmediately: true}),
        new Promise(resolve => { timer = setTimeout(resolve, 90000, null); })]);
    } catch {
      return null; // The page is still loading or redirecting.
    } finally {
      clearTimeout(timer);
    }
  }
  async inside(func, args = [], world = 'MAIN') {
    const {place} = this, {tabId} = place;
    if (!place.frame) {
      const response = await this.call({tabId}, func, args, world);
      if (!response && !await chrome.tabs.get(tabId).catch(() => null)) throw Error('Tab đang đọc đã bị đóng. Bấm lấy lại.');
      return response?.[0]?.result ?? null;
    }
    if (place.frameId === null) {
      const all = await this.call({tabId, allFrames: true}, frameName, [], 'MAIN');
      place.frameId = all?.find(item => item.frameId && item.result === this.frame)?.frameId ?? null;
      if (place.frameId === null) {
        const state = (await this.call({tabId}, frameState, [this.frame], 'ISOLATED'))?.[0]?.result;
        if (state ? !state.present : !await chrome.tabs.get(tabId).catch(() => null)) return {lost: true};
        // A frame that has loaded but takes no script holds the browser's refusal page.
        return state?.loaded ? {refused: true} : null;
      }
    }
    const response = await this.call({tabId, frameIds: [place.frameId]}, func, args, world);
    if (!response) place.frameId = null;
    return response?.[0]?.result ?? null;
  }
  // Polls a page function until `accept` returns a value, reloading the frame when the user
  // signs in, reloads or closes the Hub tab.
  async wait(limit, read, accept, late) {
    let deadline = Date.now() + limit, last = null, refused = 0, away = 0;
    const again = async () => {
      await this.go(this.url);
      deadline = Date.now() + limit;
    };
    for (;;) {
      this.tick();
      const data = await read();
      refused = data?.refused ? refused + 1 : 0;
      if (data?.lost) {
        if (this.paging) throw Error('Tab Hub vừa tải lại hoặc bị đóng trong lúc đọc. Bấm lấy lại.');
        if (++this.losses > 40) throw Error('Tab Hub tải lại liên tục nên chưa đọc được báo cáo. Kiểm tra tab Hub rồi lấy lại.');
        await again();
      } else if (refused > 2) {
        await this.borrow();
        await again();
      } else if (data?.login) {
        if (this.waiting !== loginText) deadline = Date.now() + 15 * minutes;
        await this.ask(loginText, {tabId: this.place.tabId});
        // The user may sign in on any Hub tab, so the frame looks again from time to time.
        if (this.place.frame && Date.now() - this.mounted > 8000) await this.go(this.url);
      } else if (data && !refused) {
        if (this.waiting === loginText) {
          this.resume();
          deadline = Date.now() + limit;
        }
        last = data;
        if (data.error) throw Error(data.error);
        const value = accept(data);
        if (value !== undefined) return value;
        // Signing in can end on the Hub's home page instead of the report.
        if (data.waiting === 'path' && Date.now() - this.mounted > 6000) {
          if (++away > 3) throw Error('Hub mở trang khác thay cho báo cáo. Kiểm tra quyền xem báo cáo này trên tab Hub rồi lấy lại.');
          await again();
        }
      }
      if (Date.now() > deadline) return late(last);
      await pause(700);
    }
  }
  // A report that refuses to load inside another page is read in the tab the user has it in.
  async borrow() {
    const {origin, pathname} = new URL(this.url), retail = origin === retailOrigin, name = retail ? 'RT01' : 'Payment List';
    await this.close();
    const tabId = await this.tab(hubMatch, url => sameReport(url, origin, pathname, {}),
      'Hub không cho đọc ' + name + ' ở chế độ nền. Mở ' + name + ' trên một tab rồi để đó, web sẽ đọc ngay trên tab ấy.', retail ? 'retail' : 'pml');
    this.place = {tabId, frame: false, back: (await chrome.tabs.get(tabId)).url};
  }
}

// Reads a table once its content has stopped changing. `skip` is the page just read, `before`
// the table as it was when Search was pressed, `expect` the number of rows asked for.
// With `soft` a table that never comes gives null instead of an error.
async function settle(run, spec, limit, label, {skip, before, expect = 0, soft} = {}) {
  let mark = null, since = 0;
  const started = Date.now();
  const ready = await run.wait(limit, async () => {
    const data = await run.inside(readTable, [spec]);
    const stale = before && data?.mark === before && Date.now() - started < (data.watched && !data.busy ? 5000 : 20000);
    return stale && await run.inside(stillPressed) ? {waiting: 'search'} : data;
  }, data => {
    if (data.down) throw Error('Hub tạm thời không phản hồi. Lấy lại sau ít phút.');
    if (!data.headers || data.mark === skip) { mark = null; return undefined; }
    if (data.mark !== mark) { mark = data.mark; since = Date.now(); return undefined; }
    // An empty table is believed only after the page has been quiet for a while.
    const quiet = data.count ? data.count < expect ? 12000 : 600 : data.busy ? Infinity : data.watched ? 10000 : data.empty ? 20000 : 90000;
    return Date.now() - since > quiet || undefined;
  }, last => {
    if (soft) return null;
    if (last?.mark === skip && skip) throw new Incomplete(label + ' không chuyển sang trang tiếp theo.');
    throw Error('Chưa đọc được bảng ' + label + ' sau ' + Math.round(limit / minutes) + ' phút' +
      (last?.waiting === 'query' ? ' vì trang Hub đổi bộ lọc' : '') + '. Mở báo cáo này trên tab Hub để kiểm tra rồi lấy lại, hoặc nạp file xuất từ Hub.');
  });
  if (!ready) return null;
  const data = await run.inside(readTable, [{...spec, rows: true}]);
  if (!data?.rows || data.mark !== mark) throw Error(label + ' thay đổi trong lúc đọc. Bấm lấy lại.');
  return data;
}

// Reads the pages after `first` with the report's own page buttons.
async function followPages(run, spec, label, first) {
  const {total} = first, seen = new Set([first.mark]);
  let {rows} = first, data = first;
  run.paging = true;
  try {
    for (let page = 2; data.more && (total === null || rows.length < total) && rows.length <= maxRows; page++) {
      run.step(label + ' · trang ' + page + ' · ' + rows.length + (total === null ? '' : '/' + total) + ' dòng');
      const clicked = await run.inside(readTable, [{...spec, anyPage: true, next: true}]);
      if (!clicked?.clicked) break;
      data = await settle(run, {...spec, anyPage: true}, 5 * minutes, label, {skip: data.mark});
      if (seen.has(data.mark)) throw new Incomplete(label + ' trả trùng trang ' + page + '. Bấm lấy lại.');
      seen.add(data.mark);
      rows = rows.concat(data.rows);
    }
  } finally {
    run.paging = false;
  }
  if (total !== null && rows.length !== total) {
    throw new Incomplete(label + ' báo ' + total + ' dòng nhưng đọc được ' + rows.length + ', nên web không nạp để tránh thiếu tiền. Nạp file xuất từ Hub, và gửi ảnh phần Chi tiết kỹ thuật để chỉnh lại.');
  }
  return {rows, notes: total === null && seen.size > 1 ? [label + ' không hiện tổng số dòng; đã đọc ' + seen.size + ' trang đến trang cuối.'] : []};
}

// Gets every row of a report whose first page has been read: first with the page size in the
// address, then with the page's own size list, and only then page by page.
// report: {label, spec, limit, sizes, url(size, page)}
async function everyRow(run, report, first) {
  const {label, spec, limit} = report, {total} = first, size = first.rows.length;
  if (total > maxRows) throw Error(label + ' có ' + total.toLocaleString('vi-VN') + ' dòng. Chọn ít center hơn rồi lấy lại.');
  if (total === null || size >= total) return followPages(run, spec, label, first);
  const byAddress = async () => {
    run.step('Tải ' + total.toLocaleString('vi-VN') + ' dòng ' + label);
    await run.go(report.url(total, 1));
    let data = await settle(run, spec, limit, label, {expect: total, soft: true});
    if (!data || data.count <= size) return null;
    const step = data.count, goal = data.total ?? total;
    let {rows} = data;
    for (let page = 2; rows.length < goal; page++) {
      run.step(label + ' · trang ' + page + ' · ' + rows.length + '/' + goal + ' dòng');
      await run.go(report.url(step, page));
      data = await settle(run, {...spec, anyPage: true}, limit, label, {expect: Math.min(step, goal - rows.length), soft: true});
      if (!data?.count || (data.start !== undefined && data.start !== rows.length + 1)) return null;
      rows = rows.concat(data.rows);
    }
    return rows.length === goal ? {rows, notes: []} : null;
  };
  const whole = await byAddress();
  if (whole) return whole;

  run.step('Mở lại ' + label);
  await run.go(report.url(0, 1));
  let page = await settle(run, spec, 10 * minutes, label);
  for (let tries = 0; tries < 4; tries++) {
    const grown = await run.inside(growPage);
    if (grown?.opening) { await pause(800); continue; }
    if (!grown?.size || grown.size <= page.count) break;
    const larger = await settle(run, spec, minutes, label, {skip: page.mark, soft: true});
    if (!larger) break;
    page = larger;
    // The page may have written the size into its address, which gives away the name it uses.
    const name = report.sizes && [...new URL(page.address).searchParams].find(([, value]) => value === String(grown.size))?.[0];
    if (name && !report.sizes.includes(name)) {
      report.sizes = [...report.sizes, name];
      const found = await byAddress();
      if (found) return found;
      await run.go(report.url(0, 1));
      page = await settle(run, spec, 10 * minutes, label);
    }
    break;
  }
  return followPages(run, spec, label, page);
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
const allCenters = new Set(regions.nationwide.centers.map(upper));

// Compares the Center code column with the chosen centers. A few reports write a center
// under a second code, which shares the part before the dot.
function centersIn(job, {headers, rows}) {
  const column = headers.findIndex(label => plainName(label) === 'centercode');
  const chosen = new Map(job.centers.map(code => [upper(code), code])), stems = new Map(job.centers.map(code => [upper(code).split('.')[0], code]));
  const present = new Set(), strays = new Set();
  for (const row of rows) {
    const code = upper(row[column]);
    if (!code) continue;
    const own = chosen.get(code) ?? (allCenters.has(code) ? undefined : stems.get(code.split('.')[0]));
    own ? present.add(own) : strays.add(code);
  }
  return {present, strays: [...strays]};
}

// Turns the chosen centers into the IDs that the Hub's addresses use. The one-day range
// keeps this first visit light: only the Center list is read.
async function scopeIds(run) {
  const {region, centers} = run.job;
  const lacking = () => centers.filter(code => !known.centers[code]);
  if (!known.regions[region] || lacking().length) {
    run.step('Đọc mã ' + centers.length + ' center trên Hub');
    await run.go(paymentUrl({...run.job, to: run.job.from}, known.regions[region] ?? northRegionId, [], 20));
    let held = '', since = 0;
    await run.wait(minutes, () => run.inside(readScope, [{path: paymentPath, region, codes: centers}]), data => {
      if (!data.centers) return undefined;
      Object.assign(known.regions, data.regions);
      Object.assign(known.centers, data.centers);
      const left = lacking(), mark = left.join();
      if (known.regions[region] && !left.length) return true;
      if (mark !== held) { held = mark; since = Date.now(); }
      // The list has stopped filling, so the rest is not on the Hub.
      return Date.now() - since > (left.length < centers.length ? 8000 : data.complete ? 20000 : Infinity) || undefined;
    }, () => null);
  }
  return {regionId: known.regions[region], ids: centers.map(code => known.centers[code]).filter(Boolean), absent: lacking()};
}

// Sets Region, Center and page size on the report's own form. Returns the centers
// missing from the Hub's list, or null when the form cannot be worked.
async function pickScope(run, region, codes) {
  let ready = 0, blind = 0, picked = 0, unknown = 0, whole = false;
  return run.wait(minutes, () => run.inside(setScope, [{path: paymentPath, region, codes: whole ? [] : codes, trust: picked > 3}]), data => {
    if (data.acted === 'region') picked++;
    if (data.waiting === 'centers' && ++blind > 25) whole = true;
    if (data.waiting === 'region' && ++unknown > 20) return null;
    // The Center list is refilled after Region changes, so the form has to hold still.
    ready = data.ready ? ready + 1 : 0;
    return ready > 2 ? {absent: whole ? null : data.absent} : undefined;
  }, () => null);
}

async function paymentsByForm(run, regionId) {
  const {job} = run, label = 'Payment List', place = regions[job.region].label;
  run.step('Chọn Region ' + place + ' và ' + job.centers.length + ' center trên bộ lọc Hub');
  await run.go(paymentUrl(job, regionId ?? northRegionId, [], 20));
  const scope = await pickScope(run, job.region, job.centers);
  const before = scope && (await run.inside(readTable, [paymentSpec]))?.mark;
  const pressed = scope && await run.inside(setScope, [{path: paymentPath, region: job.region, codes: scope.absent ? job.centers : [], trust: true, press: true}]);
  if (pressed?.pressed) {
    await pause(1000);
    const first = await settle(run, paymentSpec, 10 * minutes, label, {before});
    if (!first.count) throw Error('Payment List không có dòng nào cho Region ' + place + ' và ' + job.centers.length + ' center đã chọn trong kỳ này.');
    return {...first, ...await followPages(run, paymentSpec, label, first)};
  }

  // The form did not answer: the user searches once in their own tab and the web reads it there.
  const text = 'Web chưa chọn được bộ lọc trên Hub. Trên tab Hub, mở Payment List, chọn Region ' + place + ', Center và ngày rồi bấm Search; web sẽ tự đọc tiếp.';
  await run.ask(text, {link: 'pml'});
  for (const deadline = Date.now() + 15 * minutes; ; await pause(1500)) {
    run.tick();
    const tabs = (await chrome.tabs.query({url: hubMatch})).filter(tab => sameReport(tab.url, hubOrigin, paymentPath, range(job)));
    for (const tab of tabs) {
      const seen = (await run.call({tabId: tab.id}, readTable, [paymentSpec], 'MAIN'))?.[0]?.result;
      if (!seen?.count) continue;
      await run.close();
      run.place = {tabId: tab.id, frame: false};
      run.resume(text);
      const first = await settle(run, paymentSpec, 10 * minutes, label);
      return {...first, ...await followPages(run, paymentSpec, label, first)};
    }
    if (Date.now() > deadline) throw Error('Quá 15 phút Payment List chưa có dòng nào. Kiểm tra Region, Center và ngày trên Hub rồi bấm lấy lại.');
  }
}

async function readPayments(run) {
  const {job} = run, label = 'Payment List', {regionId, ids, absent} = await scopeIds(run), notes = [];
  let found = null;
  if (regionId && ids.length) {
    run.step('Mở Payment List với ' + ids.length + ' center đã chọn');
    const report = {label, spec: {...paymentSpec, query: range(job)}, limit: 30 * minutes, url: (size, page) => paymentUrl(job, regionId, ids, size || 50, page)};
    await run.go(report.url(50, 1));
    const first = await settle(run, report.spec, 10 * minutes, label, {soft: true});
    if (first?.count && !centersIn(job, first).strays.length) {
      try {
        found = {...first, ...await everyRow(run, report, first)};
      } catch (error) {
        if (!(error instanceof Incomplete)) throw error;
      }
    }
    if (found && absent.length) notes.push('Trình đơn Center trên Hub không có: ' + absent.join(', ') + '.');
  }
  found ??= await paymentsByForm(run, regionId);
  const {present} = centersIn(job, found), empty = job.centers.filter(code => !present.has(code) && !absent.includes(code));
  if (empty.length) notes.push('Center không có dòng nào trong kỳ: ' + empty.join(', ') + '.');
  deliver(run, found.headers, found.rows, {notes: [...notes, ...found.notes]});
}

async function readRetail(run) {
  const {job} = run, label = 'RT01', {regionId, ids} = await scopeIds(run);
  if (!regionId) throw Error('Chưa đọc được mã vùng ' + regions[job.region].label + ' trên Hub. Lấy Payment List trước rồi lấy lại RT01.');
  const spec = {path: retailPath, query: {regionId, ...range(job)}, loose: true, anchor: ['ordercode', 'einvoice', 'paymentmethod'],
    keys: ['ordercode', 'productname', 'productcode', 'amount'], columns: retailColumns.map(plainName), single: ['quantity', 'price', 'amount']};
  const read = async centers => {
    const report = {label, spec, limit: 5 * minutes, sizes: [...retailSizes], url: (size, page) => retailUrl(job, regionId, centers, size, page, report.sizes)};
    run.step('Mở RT01' + (centers.length ? ' với ' + centers.length + ' center đã chọn' : ' của cả vùng'));
    await run.go(report.url(0, 1));
    const first = await settle(run, spec, (centers.length ? 4 : 10) * minutes, label, {soft: centers.length > 0});
    if (!first || (centers.length && !first.count)) return null;
    return {...first, ...await everyRow(run, report, first)};
  };
  const notes = [];
  let found = ids.length ? await read(ids) : null;
  // One center left out of several would mean the page misread the list, so the whole region is read instead.
  const lone = found && job.centers.length > 1 && !centersIn(job, found).strays.length && centersIn(job, found).present.size < 2;
  if (!found || lone) found = await read([]);
  if (centersIn(job, found).strays.length) notes.push('RT01 không lọc center theo địa chỉ, nên web tải cả vùng rồi chỉ giữ center đã chọn.');
  if (!found.rows.length) notes.push('RT01 không có dòng nào cho vùng và kỳ này.');
  deliver(run, found.headers, found.rows, {notes: [...notes, ...found.notes]});
}

async function readLedger(run) {
  const {job} = run;
  const ranges = sunRanges(job, todaySerial());
  run.step('Mở Daily Interface');
  const open = (await chrome.tabs.query({url: hubMatch})).find(tab => !tab.discarded && sameReport(tab.url, hubOrigin, sunPath, {}));
  if (open) run.place = {tabId: open.id, frame: false};
  else await run.go(sunUrl(ranges[0], 'AHN'));
  const {regions: listed} = await run.wait(45000, () => run.inside(readSunPage, [hubOrigin, sunPath, sunColumns, null]),
    data => data.ready ? data : undefined, () => {
      throw Error('Chưa mở được Daily Interface. Mở trang này trên tab Hub để kiểm tra quyền xem rồi lấy lại.');
    });
  const regions = [...new Set(['AHN', 'ATH', ...(job.region === 'north' ? [] : listed)])];
  const rows = [];
  for (const part of ranges) {
    for (const region of regions) {
      const label = 'CTB ' + region + ' · ' + part.from.split('-').reverse().join('/') + ' – ' + part.to.split('-').reverse().join('/');
      const page = async number => {
        const data = await run.inside(readSunPage, [hubOrigin, sunPath, sunColumns, sunParams(part, region, number)]);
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
  const tabId = await run.tab(taxOrigin + '/*', () => true, 'Chưa có tab trang thuế nào đang mở. Mở trang thuế và đăng nhập, công cụ sẽ tự chạy.', 'tax');
  run.place = {tabId, frame: false};
  const act = (func, args) => run.inside(func, args);
  run.asked = true;
  await run.show(tabId);

  const session = async () => {
    const deadline = Date.now() + 15 * minutes;
    for (let last = null; ;) {
      run.tick();
      const data = await run.inside(readTaxSession, [], 'ISOLATED');
      const other = data?.mark && job.other.includes(data.account);
      if (data?.mark && !other) {
        // Signing in reloads the page, so the session is used once it has held still.
        const state = data.mark === last ? await act(prepareInvoiceTool, [scope.from, scope.to]) : null;
        if (state?.busy) throw Error('Công cụ Tải HĐ hàng loạt đang chạy trên trang thuế. Đợi công cụ xong rồi bấm lấy lại.');
        if (state) return data.account;
        last = data.mark;
      } else last = null;
      if (data?.login) await run.ask('Đăng nhập trang thuế và gõ captcha trên tab đang mở, công cụ sẽ tự chạy.', {tabId});
      else if (other) await run.ask('Trang thuế đang mở tài khoản đã lấy. Đăng xuất rồi đăng nhập tài khoản còn lại, công cụ sẽ tự chạy.', {tabId});
      if (Date.now() > deadline) throw Error('Quá 15 phút chưa đăng nhập trang thuế. Bấm lấy lại khi sẵn sàng.');
      await pause(1000);
    }
  };
  // Returns null when the page was reloaded under the tool.
  const scan = async () => {
    await act(closeInvoiceTool);
    if (!job.register) await act(watchInvoiceTool);
    try {
      await chrome.scripting.executeScript({target: {tabId}, world: 'MAIN', files: ['tai-hd-hang-loat.js']});
    } catch {
      return null;
    }
    if (!await act(startInvoiceTool, [job.register])) return null;
    const deadline = Date.now() + 45 * minutes;
    for (;;) {
      run.tick();
      const data = await act(readInvoiceTool, [scope.key, scope.to, job.from, job.to]);
      if (data?.gone) return null;
      if (data?.error) throw Error('Công cụ Tải HĐ hàng loạt báo: ' + data.error);
      if (data?.changed) throw Error('Điều kiện tìm trên công cụ không còn là hóa đơn bán ra ' + scope.from + ' – ' + scope.to + '. Bấm lấy lại.');
      if (data?.rows) return data.rows;
      if (data?.captcha) await run.ask('Trang thuế hỏi mã xác nhận cho hóa đơn máy tính tiền. Gõ mã vào ô của công cụ, phần còn lại tự chạy.', {tabId});
      else if (data?.relogin) await run.ask('Phiên trang thuế đã hết hạn. Đăng nhập lại trên trang đó, công cụ tự chạy tiếp.', {tabId});
      else if (data?.partial) await run.ask('Công cụ báo danh sách có thể còn thiếu. Đợi ít phút rồi bấm "Quét lại 1 lượt" trên trang thuế, web sẽ tự nhận.', {tabId});
      else if (data?.busy) {
        run.resume();
        const {part} = data;
        run.text = data.slowed ? 'Trang thuế đang giới hạn nhịp tra, công cụ chờ 15 giây rồi chạy tiếp'
          : data.again ? 'Số hóa đơn chưa khớp, công cụ đang quét đối chiếu'
          : part ? 'Đang lấy hóa đơn đến ' + part.until + ' · ' + part.got + '/' + (part.total ?? '?')
          : 'Công cụ đang quét hóa đơn bán ra' + (data.percent ? ' · ' + data.percent : '');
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
      const now = await run.inside(readTaxSession, [], 'ISOLATED');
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
    let run, pulse, job;
    try {
      job = hubJob(message.job);
      run = new Run(job, post, () => closed, message.id);
      post({type: 'started'});
      pulse = setInterval(() => run.pulse(), 5000);
      await readers[job.source](run);
      // The user acted in another tab, so bring them back to the ZHN page.
      if (run.asked) await run.show(port.sender.tab.id);
    } catch (error) {
      if (!(error instanceof Stopped)) {
        const detail = run?.place && job.source !== 'hd' ? await run.inside(describePage).catch(() => null) : null;
        post({type: 'error', message: error?.message || 'Không đọc được dữ liệu trên web.', detail: typeof detail === 'string' ? detail : ''});
      }
    } finally {
      clearInterval(pulse);
      await run?.close().catch(() => {});
    }
  });
});

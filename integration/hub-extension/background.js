import {regions} from './centers.mjs';
import {upper} from './domain.mjs';
import {
  contractLinks, hubJob, hubMatch, hubOrigin, hubScopes, lateDays, maxRows, orderLinks, paymentPath, paymentUrl, retailOrigin, retailPath, retailSizes, retailUrl, sunColumns,
  sunPageSize, sunParams, sunPath, sunRanges, sunUrl, taxColumns, taxOrigin, taxRow, taxScope, todaySerial
} from './hub-protocol.mjs';
import {
  closeInvoiceTool, describePage, frameName, frameState, growPage, mountFrame, prepareInvoiceTool, readInvoiceTool, readSunPage, readTable,
  readTaxSession, removeFrame, startInvoiceTool, watchInvoiceTool
} from './pages.js';
import {pmlColumns, retailColumns} from './sources.mjs';

const siteOrigins = new Set(chrome.runtime.getManifest().content_scripts.flatMap(script => script.matches.map(match => new URL(match).origin)));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const minutes = 60000;
const loginText = 'Phiên Hub đã hết. Đăng nhập lại trên tab Hub, web sẽ tự lấy tiếp.';
const missingText = 'Chưa có tab Hub nào đang mở. Mở Hub và đăng nhập, web sẽ tự lấy tiếp.';
class Stopped extends Error {}
const short = (label, total, count) => Error(label + ' báo ' + total + ' dòng nhưng đọc được ' + count + ', nên web không nạp để tránh sai tiền. Nạp file xuất từ Hub, và gửi ảnh phần Chi tiết kỹ thuật để chỉnh lại.');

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
async function settle(run, spec, limit, label, {skip, expect = 0, soft} = {}) {
  let mark = null, since = 0;
  const ready = await run.wait(limit, () => run.inside(readTable, [spec]), data => {
    if (data.down) throw Error('Hub tạm thời không phản hồi. Lấy lại sau ít phút.');
    // A page can show its new number long before its new rows, so the rows themselves must differ.
    if (!data.headers || data.mark === skip?.mark || data.body === skip?.body) { mark = null; return undefined; }
    if (data.mark !== mark) { mark = data.mark; since = Date.now(); return undefined; }
    // Rows that do not add up to what the page says are given a minute to arrive, and an
    // empty table is believed only after the page has been quiet for a while.
    const said = data.end === undefined ? null : data.end - data.start + 1 === data.count;
    const quiet = !data.count ? data.busy ? Infinity : data.watched || data.empty ? 30000 : 90000
      : data.count >= expect && said !== false ? 600 : said ? 12000 : minutes;
    return Date.now() - since > quiet || undefined;
  }, last => {
    if (soft) return null;
    if (skip && last?.headers) throw Error(label + ' không chuyển sang trang tiếp theo.');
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
  let {rows, links = []} = first, data = first;
  run.paging = true;
  try {
    for (let page = 2; data.more && (total === null || rows.length < total) && rows.length <= maxRows; page++) {
      run.step(label + ' · trang ' + page + ' · ' + rows.length + (total === null ? '' : '/' + total) + ' dòng');
      const clicked = await run.inside(readTable, [{...spec, anyPage: true, next: true}]);
      if (!clicked?.clicked) break;
      data = await settle(run, {...spec, anyPage: true}, 5 * minutes, label, {skip: data});
      if (seen.has(data.mark)) throw Error(label + ' trả trùng trang ' + page + '. Bấm lấy lại.');
      seen.add(data.mark);
      rows = rows.concat(data.rows);
      links = links.concat(data.links ?? []);
    }
  } finally {
    run.paging = false;
  }
  if (total !== null && rows.length !== total) {
    throw short(label, total, rows.length);
  }
  return {rows, links, notes: total === null && seen.size > 1 ? [label + ' không hiện tổng số dòng; đã đọc ' + seen.size + ' trang đến trang cuối.'] : []};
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
    let {rows, links = []} = data;
    for (let page = 2; rows.length < goal; page++) {
      run.step(label + ' · trang ' + page + ' · ' + rows.length + '/' + goal + ' dòng');
      await run.go(report.url(step, page));
      data = await settle(run, {...spec, anyPage: true}, limit, label, {expect: Math.min(step, goal - rows.length), soft: true});
      if (!data?.count || (data.start !== undefined && data.start !== rows.length + 1)) return null;
      rows = rows.concat(data.rows);
      links = links.concat(data.links ?? []);
    }
    return rows.length === goal ? {rows, links, notes: []} : null;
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
    const larger = await settle(run, spec, minutes, label, {skip: page, soft: true});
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
const paymentSpec = {path: paymentPath, query: {}, loose: true, anchor: ['centercode', 'invoicedate', 'vatinvoiceno'], keys: ['centercode', 'invoicedate'], link: ['contractcode', 'contractno'],
  columns: pmlColumns.map(plainName)};
const range = job => ({fromDate: job.from, toDate: job.to});
const allCenters = new Set(regions.nationwide.centers.map(upper));

// Compares the Center code column with the chosen centers. A few reports write a center
// under a second code, which shares the part before the dot.
function centersIn(codes, {headers, rows}) {
  const column = headers.findIndex(label => plainName(label) === 'centercode');
  const chosen = new Map(codes.map(code => [upper(code), code])), stems = new Map(codes.map(code => [upper(code).split('.')[0], code]));
  const present = new Set(), strays = new Set();
  for (const row of rows) {
    const code = upper(row[column]);
    if (!code) continue;
    const own = chosen.get(code) ?? (allCenters.has(code) ? undefined : stems.get(code.split('.')[0]));
    own ? present.add(own) : strays.add(code);
  }
  return {present, strays: [...strays]};
}

// Says how many codes have no link, and why, so the rule can be corrected from a picture of the note.
function linkNotes(name, {bare, odd, shape}) {
  if (!bare && !odd) return [];
  const why = [bare ? bare + ' mã Hub không gắn link' : '', odd ? odd + ' mã có địa chỉ lạ' : ''].filter(Boolean).join(', ');
  return ['Chưa gắn được link cho ' + (bare + odd) + ' ' + name + ': ' + why + '.' + (shape ? ' Link trên Hub có dạng ' + shape + '.' : '')];
}

// Payment List takes the whole choice from its address. The first 50 rows come with the
// total under the table, then the same address is opened again for that many rows.
async function readPayments(run) {
  const {job} = run, label = 'Payment List', place = regions[job.region].label, spec = {...paymentSpec, query: range(job)}, parts = [], notes = [];
  for (const scope of hubScopes(job)) {
    const open = async (size, expect) => {
      await run.go(paymentUrl(job, scope, size));
      return settle(run, spec, (expect ? 30 : 10) * minutes, label, {expect});
    };
    run.step('Mở Payment List với ' + scope.codes.length + ' center đã chọn');
    let data = await open(50);
    while (data.total > data.count) {
      const {total} = data;
      if (total > maxRows) throw Error(label + ' có ' + total.toLocaleString('vi-VN') + ' dòng. Chọn ít center hơn rồi lấy lại.');
      run.step('Tải ' + total.toLocaleString('vi-VN') + ' dòng Payment List');
      data = await open(total, total);
      // A payment made in the meantime raises the total, which is worth another try.
      if (data.count < total) break;
    }
    if (data.total === null && data.count >= 50) throw Error('Không thấy tổng số dòng ở chân bảng Payment List, nên web không biết đã đủ dòng chưa. Gửi ảnh phần Chi tiết kỹ thuật để chỉnh lại.');
    if (data.total !== null && data.count !== data.total) throw short(label, data.total, data.count);
    const {present, strays} = centersIn(scope.codes, data), empty = scope.codes.filter(code => !present.has(code));
    if (empty.length) notes.push('Center không có dòng nào trong kỳ: ' + empty.join(', ') + '.');
    if (strays.length) notes.push('Hub trả thêm center ngoài lựa chọn, web không tính: ' + strays.join(', ') + '.');
    parts.push(data);
  }
  const rows = parts.flatMap(part => part.rows);
  if (!rows.length) throw Error('Payment List không có dòng nào cho Region ' + place + ' và ' + job.centers.length + ' center đã chọn trong kỳ này.');
  const {headers} = parts.find(part => part.count), found = contractLinks(parts.flatMap(part => part.links)), {links} = found;
  notes.push(...linkNotes('mã hợp đồng', found));
  deliver(run, headers, rows, {notes, links});
}

async function readRetail(run) {
  const {job} = run, label = 'RT01', parts = [], notes = new Set();
  for (const {regionId, codes, ids} of hubScopes(job)) {
    const spec = {path: retailPath, query: {regionId, ...range(job)}, loose: true, anchor: ['ordercode', 'einvoice', 'paymentmethod'],
      keys: ['ordercode', 'productname', 'productcode', 'amount'], columns: retailColumns.map(plainName), single: ['quantity', 'price', 'amount'], link: ['ordercode']};
    const read = async centers => {
      const report = {label, spec, limit: 5 * minutes, sizes: [...retailSizes], url: (size, page) => retailUrl(job, regionId, centers, size, page, report.sizes)};
      run.step('Mở RT01' + (centers.length ? ' với ' + centers.length + ' center đã chọn' : ' của cả vùng'));
      await run.go(report.url(0, 1));
      const first = await settle(run, spec, (centers.length ? 4 : 10) * minutes, label, {soft: centers.length > 0});
      if (!first || (centers.length && !first.count)) return null;
      return {...first, ...await everyRow(run, report, first)};
    };
    let found = await read(ids);
    // One center left out of several would mean the page misread the list, so the whole region is read instead.
    const lone = found && codes.length > 1 && !centersIn(codes, found).strays.length && centersIn(codes, found).present.size < 2;
    if (!found || lone) found = await read([]);
    if (centersIn(codes, found).strays.length) notes.add('RT01 không lọc center theo địa chỉ, nên web tải cả vùng rồi chỉ giữ center đã chọn.');
    for (const note of found.notes) notes.add(note);
    parts.push(found);
  }
  const rows = parts.flatMap(part => part.rows);
  if (!rows.length) notes.add('RT01 không có dòng nào cho vùng và kỳ này.');
  const found = orderLinks(parts.flatMap(part => part.links)), {links} = found;
  for (const note of linkNotes('mã phiếu', found)) notes.add(note);
  deliver(run, (parts.find(part => part.rows.length) ?? parts[0]).headers, rows, {notes: [...notes], links});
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
  const rows = [], found = new Set(), spare = new Set();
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
        for (const name of data.found) found.add(name);
        for (const name of data.spare) spare.add(name);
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
  // A heading stays blank for a column the Hub did not send, so that the site can name it.
  run.post({type: 'done', headers: sunColumns.map(name => found.has(name) ? name : ''), total: receipts.length, notes: [
    ...(ranges.length > 1 ? ['Gồm cả BR ' + lateDays + ' ngày đầu tháng sau.'] : []), ...(found.size < sunColumns.length && spare.size ? ['Hub gọi các cột còn lại là: ' + [...spare].join(', ') + '.'] : [])]});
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
    await act(watchInvoiceTool, [!job.register]);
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
          : part ? 'Đang lấy hóa đơn đến ' + part.until + ' · ' + part.got + '/' + (part.total ?? '?') + (data.small ? ' · trang thuế chỉ cho 50 dòng mỗi lần' : '')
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
      const notes = scope.to === job.to.split('-').reverse().join('/') ? [] : ['Tháng chưa kết thúc: hóa đơn mới lấy đến hết ngày ' + scope.to + '. Lấy lại khi hết tháng.'];
      deliver(run, [...taxColumns], invoices.map(taxRow), {accounts: [...sellers], notes});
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

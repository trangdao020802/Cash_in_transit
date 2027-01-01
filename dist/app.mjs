import {daysText, parseDays} from './cash-days.mjs';
import {regions} from './centers.mjs';
import {dateText, invoiceText, periodInfo, upper, words} from './domain.mjs';
import {guideOf, whereText} from './guide.mjs';
import {gapText} from './reconcile.mjs';
import {hubChannel, hubVersion, lateDays, openPages} from './hub-protocol.mjs';
import {lateCenters, lateMessage} from './reports.mjs';

const paths = {
  logo: '<path d="M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
  right: '<path d="m9 6 6 6-6 6"/>', left: '<path d="m15 6-6 6 6 6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  download: '<path d="M12 4v12m-4-4 4 4 4-4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.5-4L3 9m0-5v5h5M4 13a8 8 0 0 0 14.5 4l2.5-2m0 5v-5h-5"/>',
  alert: '<path d="m11 4-8 14a1.3 1.3 0 0 0 1 2h16a1.3 1.3 0 0 0 1-2L13 4a1.2 1.2 0 0 0-2 0Zm1 5v4m0 3h.01"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8.4 12 2.3 2.4 4.9-5.1"/>'
};
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] ?? '') + '</svg>';
const glyph = name => '<span data-icon="' + name + '">' + icon(name) + '</span>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
const number = new Intl.NumberFormat('vi-VN', {maximumFractionDigits: 2});
const money = value => value == null || value === '' ? '<span class="null">—</span>' : number.format(value);
const $ = selector => document.querySelector(selector);
const content = $('#content'), drawer = $('#detail'), drawerBody = $('#detail-content'), confirmation = $('#confirmation'), fileInput = $('#file');
for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = icon(node.dataset.icon);

const names = {load: 'Nạp dữ liệu', data: 'Dữ liệu gốc', result: 'Kết quả', receipts: 'Ghép BR', cash: 'Nộp tiền mặt', journal: 'Bút toán 113', centers: 'Center'};
const sheetFile = '.xlsx,.xlsm,.csv,.tsv,.txt';
const slots = {
  pml: {name: 'Payment List', from: 'Hub · Payment List', job: 'pml'},
  retail: {name: 'RT01', from: 'Hub · Báo cáo Đơn hàng và Thanh toán (bảng số 2)', job: 'retail'},
  ctb: {name: 'CTB', from: 'Hub · Daily Interface, AHN và ATH', job: 'ctb'},
  hd1: {name: 'Hóa đơn bán ra · tài khoản 1', from: 'VNPT hoặc trang thuế', job: 'hd', other: 'hd2'},
  hd2: {name: 'Hóa đơn bán ra · tài khoản 2', from: 'VNPT hoặc trang thuế', job: 'hd', other: 'hd1'},
  gl: {name: 'RUN112', from: 'File sổ GL tài khoản 112 · sheet RUN112, dữ liệu từ dòng 8'}
};
// Short names and what was left out of each source, for the page that shows the loaded rows.
const sourceTabs = {
  pml: ['Payment List', ''], retail: ['RT01', ''], ctb: ['CTB', 'Chỉ gồm các dòng có mã BR.'],
  hd1: ['HĐ tài khoản 1', ''], hd2: ['HĐ tài khoản 2', ''], gl: ['RUN112', 'Chỉ gồm các BR học phí đạt điều kiện lọc của file.']
};
const pendingTab = 'BR chờ phân loại', nowTab = '113 tháng này', priorTab = '113 tháng trước';
const paymentTabs = ['Card', 'Trans', 'Cash', pendingTab, nowTab, priorTab];
const paymentFilters = {
  all: ['Tất cả', () => true], review: ['Cần xử lý', row => row.tone === 'orange'], choose: ['Có BR để chọn', row => (row.choices && !row.ref) || (row.across && !(row.id && row.ref))],
  now: ['113 tháng này', row => row.now], matched: ['Đã khớp', row => row.tone === 'green']
};

const ui = {view: null, busy: '', sheet: 'Card', filter: 'all', center: '', query: '', page: 1, journalPage: 1, journalTab: 'now', centerFilter: 'present', centerQuery: '', file: null, raw: {slot: 'pml', query: '', page: 1, turn: 0}};
const hub = {version: '', old: false, job: null, stop: false, errors: {}, details: {}};
// Without the extension every source comes from files: a folder the browser may read, or files picked by hand.
const byFile = () => !hub.version && !hub.old;
const folder = {state: '', seen: '', at: 0};

/* Worker requests */
const worker = new Worker('./worker.mjs', {type: 'module'});
const waiting = new Map();
let nextId = 0;
worker.onmessage = ({data}) => {
  const request = waiting.get(data.request);
  if (!request) return;
  if (data.progress) {
    if (ui.busy) setBusy(data.progress);
    return;
  }
  waiting.delete(data.request);
  data.error ? request.reject(Error(data.error)) : request.resolve(data);
};
worker.onerror = () => { content.innerHTML = '<div class="empty"><strong>Trang chưa mở được</strong>Tải lại trang bằng Ctrl + F5.</div>'; };
const ask = (action, fields = {}) => new Promise((resolve, reject) => {
  const request = ++nextId;
  waiting.set(request, {resolve, reject});
  worker.postMessage({request, action, fields});
});

let toastTimer;
function announce(text, error = false) {
  const toast = $('#status');
  toast.innerHTML = (error ? glyph('alert') : ui.busy ? '<span class="spinner"></span>' : glyph('check')) + '<span>' + esc(text) + '</span>';
  toast.className = 'status-toast visible' + (error ? ' error' : '');
  clearTimeout(toastTimer);
  if (!ui.busy) toastTimer = setTimeout(() => toast.classList.remove('visible'), error ? 9000 : 4000);
}
function setBusy(text) {
  ui.busy = text;
  content.setAttribute('aria-busy', Boolean(text));
  if (text) announce(text);
  else $('#status').classList.remove('visible');
}

// Runs one change in the worker and redraws the page with its answer.
async function change(action, fields, text = 'Đang xử lý') {
  if (ui.busy) return false;
  setBusy(text);
  try {
    const answer = await ask(action, fields);
    setBusy('');
    if (answer.view) ui.view = answer.view;
    if (answer.message) announce(answer.message);
    render();
    return true;
  } catch (error) {
    setBusy('');
    announce(error.message.split('\n')[0], true);
    render();
    return error;
  }
}

/* Extension */
const post = (type, fields = {}) => window.postMessage({channel: hubChannel, direction: 'site', type, ...fields}, location.origin);
window.addEventListener('message', ({source, origin, data}) => {
  if (source !== window || origin !== location.origin || data?.direction !== 'bridge') return;
  if (data.type === 'ready') {
    if (data.channel === hubChannel) Object.assign(hub, {version: data.version, old: data.version !== hubVersion});
    else if (!hub.version) hub.old = true;
    if (route() === 'load' && ui.view && !hub.job) render();
    return;
  }
  const {job} = hub;
  if (data.channel !== hubChannel || !job || data.id !== job.id) return;
  clearTimeout(job.timer);
  job.timer = setTimeout(() => job.finish(Error('Tiện ích không phản hồi. Tải lại trang rồi lấy lại.')), 150000);
  if (data.type === 'started') job.rows.length = 0;
  else if (data.type === 'rows') for (const row of data.rows) job.rows.push(row);
  else if (data.type === 'error') job.finish(Object.assign(Error(data.message), {detail: data.detail}));
  else if (data.type === 'done') {
    job.finish(data.total === job.rows.length ? null : Error('Dữ liệu nhận về thiếu dòng. Bấm lấy lại.'), data);
  } else if (data.text) {
    job.text = data.text;
    job.login = data.type === 'login';
    job.open = Object.hasOwn(openPages, data.open ?? '') ? openPages[data.open] : null;
    const line = $('.source-line[data-slot="' + job.slot + '"]');
    if (line) line.outerHTML = sourceRow(job.slot);
  }
});

const receive = (slot, job) => new Promise((resolve, reject) => {
  const entry = {id: crypto.randomUUID(), slot, rows: [], text: 'Đang tìm tab Hub', login: false};
  entry.finish = (error, data) => {
    clearTimeout(entry.timer);
    if (hub.job === entry) hub.job = null;
    error ? reject(error) : resolve({...data, rows: entry.rows});
  };
  entry.timer = setTimeout(() => entry.finish(Error('Tiện ích chưa phản hồi. Tải lại trang rồi lấy lại.')), 15000);
  hub.job = entry;
  post('pull', {id: entry.id, job});
});

async function pull(list) {
  if (hub.job || ui.busy) return;
  hub.stop = false;
  const {period, settings} = ui.view;
  for (const slot of list) hub.errors[slot] = hub.details[slot] = '';
  for (const slot of list) {
    if (hub.stop) break;
    const {job: source, other} = slots[slot];
    try {
      // The third letter of a series is M on invoices from a cash register.
      const register = ui.view.directory.some(center => /^[CK]\d\dM/.test(upper(center.series)));
      const wait = receive(slot, {source, period, region: settings.region, centers: settings.centers, other: ui.view.slots[other]?.accounts ?? [], register});
      render();
      const data = await wait;
      const table = [data.headers, ...data.rows].map((cells, index) => ({no: index + 1, cells}));
      const meta = {origin: 'web', name: slots[slot].from, notes: data.notes ?? [], accounts: data.accounts, region: settings.region, centers: settings.centers};
      if (source === 'hd') delete meta.centers;
      while (ui.busy) await new Promise(resolve => setTimeout(resolve, 100));
      const done = await change('source', {slot, sheets: [{name: source.toUpperCase(), rows: table}], meta, links: data.links}, 'Đang kiểm tra ' + slots[slot].name);
      if (done instanceof Error) hub.errors[slot] = done.message;
    } catch (error) {
      if (!hub.stop) {
        hub.errors[slot] = error.message;
        hub.details[slot] = error.detail;
      }
    }
    render();
  }
}

function stopPull() {
  if (!hub.job) return;
  hub.stop = true;
  post('cancel', {id: hub.job.id});
  hub.job.finish(Error('Đã dừng.'));
}

/* Folder of exported files */
const sheetName = /^(?!~\$|\.).+\.(?:xlsx|xlsm|csv|tsv|zip)$/i;

async function folderFiles(handle) {
  const files = [];
  for await (const entry of handle.values()) {
    if (entry.kind !== 'file' || !sheetName.test(entry.name)) continue;
    // A file can be renamed or removed while the folder is being listed.
    const file = await entry.getFile().catch(() => null);
    if (file?.size) files.push(file);
  }
  return files;
}

// Reads the folder again. Without `force` this happens by itself whenever the user comes back to the
// page, and does nothing while the folder and the period are the same as last time.
async function readFolder(force = false) {
  const handle = ui.view?.folder;
  if (!handle || !byFile() || ui.busy || folder.reading) return;
  folder.reading = true;
  try {
    const before = folder.state;
    folder.state = await handle.queryPermission({mode: 'read'});
    if (folder.state !== before && route() === 'load') render();
    if (folder.state !== 'granted') return;
    const files = await folderFiles(handle), {period} = ui.view;
    const seen = period + '\n' + files.map(file => [file.name, file.size, file.lastModified].join('|')).sort().join('\n');
    if (!force && seen === folder.seen) return;
    Object.assign(folder, {seen, at: Date.now()});
    if (await change('gather', {files, force}, 'Đang đọc thư mục ' + handle.name) !== true) folder.seen = '';
  } catch {
    folder.seen = '';
    announce('Không đọc được thư mục ' + handle.name + '. Chọn lại thư mục, hoặc bấm Chọn nhiều file.', true);
  } finally {
    folder.reading = false;
  }
}

async function pickFolder() {
  let handle;
  try {
    handle = await window.showDirectoryPicker({id: 'zhn', mode: 'read'});
  } catch {
    return announce('Chưa chọn được thư mục. Nếu máy không cho chọn, bấm Chọn nhiều file.', true);
  }
  if (await change('folder', {handle}, 'Đang mở thư mục ' + handle.name) === true) await readFolder(true);
}

// Chrome shows its question only right after a click.
async function allowFolder() {
  folder.state = await ui.view.folder.requestPermission({mode: 'read'}).catch(() => 'denied');
  if (folder.state === 'granted') return readFolder(true);
  render();
  announce('Chrome chưa cho đọc thư mục này. Bấm lại và chọn Cho phép, hoặc bấm Chọn nhiều file.', true);
}

/* Shared pieces */
const route = () => Object.hasOwn(names, location.hash.slice(1)) ? location.hash.slice(1) : 'load';
const button = (label, action, {tone = 'secondary', glyph: name = '', disabled = false, data = {}} = {}) => '<button type="button" class="button ' + tone + '" data-action="' + action + '"' +
  Object.entries(data).map(([key, value]) => ' data-' + key + '="' + esc(value) + '"').join('') + (disabled ? ' disabled' : '') + '>' + (name ? glyph(name) : '') + esc(label) + '</button>';
const pill = (tone, text) => '<span class="pill ' + tone + '">' + esc(text) + '</span>';
const heading = (title, text = '', actions = '') => '<div class="view-heading"><div><h1>' + esc(title) + '</h1>' + (text ? '<p>' + text + '</p>' : '') + '</div>' +
  (actions ? '<div class="button-row">' + actions + '</div>' : '') + '</div>';
const table = (heads, rows, {className = '', label = '', foot = ''} = {}) => '<div class="table-scroll" tabindex="0" role="region" aria-label="' + esc(label) + '"><table class="' + className + '"><thead><tr>' +
  heads.map(name => '<th scope="col">' + name + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody>' + foot + '</table></div>';
const segments = (options, selected, action) => '<div class="overview-tabs">' + options.map(([key, text]) =>
  '<button type="button" class="segment" data-action="' + action + '" data-value="' + esc(key) + '" aria-pressed="' + (key === selected) + '">' + esc(text) + '</button>').join('') + '</div>';
// Several notes fold into one line, which leaves the height of the page to its table.
const notes = list => list.length < 2 ? list.map(text => '<div class="control-note">' + glyph('alert') + '<span>' + esc(text) + '</span></div>').join('')
  : '<details class="control-note"><summary>' + glyph('alert') + '<span>' + esc(list[0]) + '</span><b>Xem cả ' + list.length + ' lưu ý</b></summary><ul>' + list.slice(1).map(text => '<li>' + esc(text) + '</li>').join('') + '</ul></details>';
const kpi = (label, value, note, negative = false) => '<div class="kpi"><div class="kpi-head">' + esc(label) + '</div><div class="kpi-value' + (negative ? ' negative' : '') + '">' + value + '</div><div class="kpi-note">' + esc(note) + '</div></div>';
const stamp = time => {
  const at = new Date(time), pad = value => String(value).padStart(2, '0');
  return pad(at.getHours()) + ':' + pad(at.getMinutes()) + ' ' + pad(at.getDate()) + '/' + pad(at.getMonth() + 1);
};
const add = (rows, read) => rows.reduce((total, row) => total + (read(row) || 0), 0);

function pager(count, page, size, action) {
  const pages = Math.max(1, Math.ceil(count / size));
  return '<div class="panel-footer"><span>' + (count ? number.format((page - 1) * size + 1) + '–' + number.format(Math.min(count, page * size)) + ' / ' + number.format(count) + ' dòng' : 'Không có dòng nào') + '</span>' +
    (pages > 1 ? '<div class="pagination"><button type="button" class="icon-button" data-action="' + action + '" data-value="' + (page - 1) + '" aria-label="Trang trước"' + (page > 1 ? '' : ' disabled') + '>' + icon('left') + '</button><span>' +
      page + '/' + pages + '</span><button type="button" class="icon-button" data-action="' + action + '" data-value="' + (page + 1) + '" aria-label="Trang sau"' + (page < pages ? '' : ' disabled') + '>' + icon('right') + '</button></div>' : '') + '</div>';
}

const emptyResult = () => '<section class="panel empty"><strong>' + (ui.view.problem ? 'Chưa đối soát được' : 'Chưa có Payment List của kỳ này') + '</strong>' +
  esc(ui.view.problem || 'Nạp Payment List trước rồi quay lại trang này.') + '<br><a class="button primary" href="#load">Nạp dữ liệu</a></section>';

/* Load page */
function centerPicker() {
  const {region, centers} = ui.view.settings, all = regions[region].centers, chosen = new Set(centers);
  return '<details class="center-picker"><summary>' + (chosen.size === all.length ? 'Tất cả ' + all.length + ' center' : chosen.size + '/' + all.length + ' center') + '</summary>' +
    '<div class="center-options"><input type="search" data-input="picker" placeholder="Tìm center" aria-label="Tìm center"><fieldset aria-label="Center">' + all.map(code => '<label data-code="' + esc(code) + '"><input type="checkbox" name="center" value="' + esc(code) + '"' +
      (chosen.has(code) ? ' checked' : '') + '>' + esc(code) + '</label>').join('') + '</fieldset><div class="button-row">' + button('Bỏ chọn', 'centers-none', {tone: 'ghost'}) + button('Chọn tất cả', 'centers-all', {tone: 'ghost'}) +
    button('Xong', 'centers-done', {tone: 'primary'}) + '</div></div></details>';
}

// How to get the file of each source, with the dates of the open period.
function waysOf(slot) {
  const info = periodInfo(ui.view.period), from = dateText(info.start), to = dateText(info.end - 1), {job} = slots[slot];
  return {
    pml: [['Hub · F.03 - Payment list', 'pml', ['Chọn Region, Center và Invoice date ' + from + ' đến ' + to + ', rồi bấm Search.', 'Bấm Export. File có tên dạng ReportPaymentList_….xlsx.', 'Không cần lọc Paid, web tự bỏ hóa đơn Adjusted và Cancelled.']]],
    retail: [['Hub · RT01, bảng số 2', 'retail', ['Chọn cùng vùng và ngày như Payment List: ' + from + ' đến ' + to + '.', 'Tải file Excel của báo cáo. File có tên dạng Book-Gift-PT Fee_….xlsx.']]],
    ctb: [['Hub · Daily Interface', 'sun', ['Chọn loại CashToBank, ngày ' + from + ' đến ' + dateText(info.end + lateDays - 1) + ', để có cả BR về ' + lateDays + ' ngày đầu tháng sau.', 'Tải file Excel cho cả AHN và ATH. Tải riêng từng vùng cũng được.']]],
    hd: [['Cách 1: VNPT', '', ['Mở trang VNPT của từng tài khoản và tải báo cáo chi tiết hóa đơn từ ' + from + ' đến ' + to + '.', 'File có tên dạng BaoCaoChiTietHoaDon.xlsx. Mỗi tài khoản một file.']],
      ['Cách 2: trang thuế', 'tax', ['Vào tra cứu hóa đơn điện tử bán ra, chọn ngày lập ' + from + ' đến ' + to + ', rồi bấm Tìm kiếm.', 'Bấm nút Xuất hóa đơn, bên phải hình máy in, và gõ captcha. File có tên DANH SÁCH HÓA ĐƠN.xlsx.',
        'Nạp xong, so số dòng trên web với số kết quả trang thuế báo.']]]
  }[job] ?? [['Sổ GL tài khoản 112', '', ['Chọn file có sheet RUN112, tiêu đề ở dòng 7 và dữ liệu từ dòng 8.']]];
}
const waysText = slot => waysOf(slot).map(([title, page, steps]) => '<div class="detail-card guide"><h3>' + esc(title) + '</h3><ol>' + steps.map(step => '<li>' + esc(step) + '</li>').join('') + '</ol>' +
  (page ? '<a class="source-open" href="' + openPages[page].url + '" target="_blank" rel="noopener">' + esc(openPages[page].label) + '</a>' : '') + '</div>').join('');

const fileStates = {used: ['green', 'Đang dùng'], kept: ['neutral', 'Bạn đã chọn file khác'], old: ['neutral', 'Có file mới hơn'], other: ['neutral', 'Kỳ khác'], mixed: ['neutral', 'File tổng hợp, không dùng'], none: ['neutral', 'Không phải nguồn'], error: ['red', 'Chưa đọc được']};
function filesDetail() {
  const {files, period} = ui.view;
  openDrawer('Các file cho kỳ ' + periodInfo(period).label, '<div class="detail-card">' + (files.length ? table(['File', 'Mục', 'Trạng thái'], files.map(file => '<tr><td>' + esc(file.name) + '<small>' + stamp(file.time) + '</small>' + (file.detail ? '<small' + (file.state === 'error' ? ' class="negative"' : '') + '>' + esc(file.detail) + '</small>' : '') +
    '</td><td>' + esc(file.label || '—') + (file.from ? '<small>' + dateText(file.from) + ' – ' + dateText(file.to) + '</small>' : '') + '</td><td>' + pill(...fileStates[file.state]) + '</td></tr>'), {className: 'file-table', label: 'Các file đã đọc'}) : '<p>Chưa đọc file Excel hoặc CSV nào.</p>') + '</div>');
}
function folderHelp() {
  openDrawer('Dùng một thư mục', '<div class="detail-card guide"><h3>Làm một lần</h3><ol><li>Tạo một thư mục, ví dụ ZHN nằm trong Downloads. Chrome thường không cho chọn thẳng thư mục Downloads.</li><li>Bấm Chọn thư mục và chọn thư mục đó.</li>' +
    '<li>Để file tải về đúng chỗ: trong Chrome, mở Cài đặt, mục Tệp đã tải xuống, bật Hỏi vị trí lưu từng tệp trước khi tải xuống.</li></ol></div>' +
    '<div class="detail-card guide"><h3>Mỗi lần có số liệu mới</h3><ol><li>Xuất file từ Hub, VNPT hoặc trang thuế và lưu vào thư mục đó. Không cần đổi tên file.</li><li>Quay lại trang này. Web tự đọc file mới, nhận loại file và lấy bản mới nhất của kỳ đang mở.</li></ol></div>' +
    '<div class="detail-card"><h3>Lấy file từng nguồn</h3><div class="button-row">' + ['pml', 'retail', 'ctb', 'hd1', 'gl'].map(slot => button(slot === 'hd1' ? 'Hóa đơn bán ra' : slots[slot].name, 'ways', {tone: 'ghost', data: {slot}})).join('') + '</div></div>');
}

const many = (tone, locked) => button('Chọn nhiều file', 'files', {tone, glyph: 'upload', disabled: locked});
function folderBar(locked) {
  const {folder: handle, files, hold} = ui.view;
  if (!window.showDirectoryPicker) return '<div class="folder"><span>Trình duyệt này không đọc được thư mục.</span>' + many('primary', locked) + '</div>';
  if (!handle) return '<div class="folder"><button type="button" class="button ghost" data-action="folder-help">Cách làm</button>' + many('secondary', locked) + button('Chọn thư mục', 'folder', {tone: 'primary', disabled: locked}) + '</div>';
  const used = files.filter(file => file.state === 'used').length, wrong = files.filter(file => file.state === 'error').length;
  const line = folder.state !== 'granted' ? 'Chrome cần bạn cho phép đọc lại' : hold ? 'Tạm dừng tự đọc vì bạn vừa bỏ dữ liệu' : used + ' file cho kỳ này' + (wrong ? ' · ' + wrong + ' file lỗi' : '') + (folder.at ? ' · đọc lúc ' + stamp(folder.at).split(' ')[0] : '');
  return '<div class="folder"><span><strong>Thư mục ' + esc(handle.name) + '</strong><small' + (wrong ? ' class="negative"' : '') + '>' + esc(line) + '</small></span>' + many('ghost', locked) + button('Đổi thư mục', 'folder', {tone: 'ghost', disabled: locked}) +
    (folder.state !== 'granted' ? button('Cho phép đọc thư mục', 'folder-allow', {tone: 'primary', disabled: locked})
      : button('Xem các file', 'folder-files', {tone: 'ghost'}) + button('Đọc lại thư mục', 'folder-read', {tone: 'primary', glyph: 'sync', disabled: locked})) + '</div>';
}

function sourceRow(slot) {
  const {name, from, job} = slots[slot], meta = ui.view.slots[slot], active = hub.job?.slot === slot, error = hub.errors[slot];
  const state = active ? pill('blue', hub.job.login ? 'Chờ bạn thao tác' : 'Đang lấy') : error ? pill('red', 'Chưa lấy được') : meta ? pill('green', 'Đã nạp') : pill('neutral', 'Chưa có');
  const detail = active ? '<span class="source-progress"><span class="spinner"></span><span>' + esc(hub.job.text) + '</span></span>' +
      (hub.job.login && hub.job.open ? '<a class="source-open" href="' + hub.job.open.url + '" target="_blank" rel="noopener">' + esc(hub.job.open.label) + '</a>' : '')
    : meta ? esc((meta.origin === 'web' ? 'Lấy từ web' : meta.name) + ' · ' + stamp(meta.at) +
      (meta.accounts?.length ? ' · MST ' + meta.accounts.join(', ') : '')) : esc(from);
  const locked = Boolean(hub.job) || Boolean(ui.busy);
  return '<div class="source-line" data-slot="' + slot + '"><div class="source-name"><strong>' + esc(name) + '</strong><small>' + detail + '</small></div><div>' + state + '</div>' +
    '<div class="source-count">' + (meta ? '<strong>' + number.format(meta.count) + ' dòng</strong>' + (slot === 'ctb' ? '' : '<small>' + number.format(meta.total) + ' đ</small>') : '') + '</div><div class="button-row">' +
    (active ? button('Dừng', 'stop') : (byFile() ? button('Cách lấy file', 'ways', {tone: 'ghost', data: {slot}}) : job ? button(meta ? 'Lấy lại' : 'Lấy từ web', 'pull', {glyph: 'sync', disabled: locked || !hub.version || hub.old, data: {slot}}) : '') +
      button('Chọn file', 'file', {tone: job && !byFile() ? 'ghost' : 'secondary', glyph: 'upload', disabled: locked, data: {slot}}) + (meta ? '<button type="button" class="icon-button" data-action="remove" data-slot="' + slot + '" aria-label="Bỏ ' + esc(name) + '"' + (locked ? ' disabled' : '') + '>' + icon('x') + '</button>' : '')) +
    '</div>' + (error && !active ? '<div class="source-error"><p>' + esc(error) + '</p>' + (hub.details[slot] ? '<details><summary>Chi tiết kỹ thuật</summary><code>' + esc(hub.details[slot]) + '</code></details>' : '') + '</div>' : '') + (meta?.notes?.length && !active ? '<p class="source-note">' + esc(meta.notes.join(' ')) + '</p>' : '') + '</div>';
}

function setup() {
  const steps = '<ol><li>Tải tiện ích và giải nén ra một thư mục cố định.</li><li>Mở <code>chrome://extensions</code>, bật Chế độ dành cho nhà phát triển' + (hub.old ? ', gỡ bản cũ' : '') +
    '.</li><li>Bấm Tải tiện ích đã giải nén, chọn thư mục vừa giải nén, rồi tải lại trang này.</li></ol>';
  const title = hub.version && !hub.old ? 'Tiện ích đã kết nối · bản ' + esc(hub.version) : hub.old ? 'Cập nhật tiện ích lên bản ' + hubVersion : 'Cài tiện ích để lấy dữ liệu trực tiếp';
  return '<details class="setup' + (hub.version && !hub.old ? '"' : ' panel" open') + '><summary>' + title + '</summary><div class="setup-body">' + steps +
    '<a class="button secondary" href="./ZHN_Hub_Connect.zip" download>' + glyph('download') + 'Tải tiện ích ' + hubVersion + '</a></div></details>';
}

function renderLoad() {
  const {settings, period, directory, result} = ui.view, info = periodInfo(period), scheduled = directory.filter(center => center.cashDays).length, locked = Boolean(hub.job) || Boolean(ui.busy);
  const ready = hub.version && !hub.old, manual = byFile();
  return heading('Nạp dữ liệu', manual ? 'Chọn kỳ và thư mục chứa các file đã xuất. Có file mới thì quay lại trang này, web tự đọc.' : 'Lấy dữ liệu từ web theo kỳ, vùng và center, hoặc bấm Chọn nhiều file để nạp các file đã xuất, web tự xếp vào từng mục.', result ? '<a class="button primary" href="#result">Xem kết quả</a>' : '') +
    (ui.view.stored ? '' : notes(['Trình duyệt không cho lưu dữ liệu. Tải lại trang sẽ phải nạp lại từ đầu.'])) + (ui.view.problem ? notes([ui.view.problem]) : '') +
    '<section class="panel scope"><div class="scope-fields"><label class="field">Kỳ<input type="month" data-input="period" value="' + period + '" min="2020-01" max="2099-12"' + (locked ? ' disabled' : '') + '></label>' +
    (manual ? '' : '<label class="field">Vùng<select data-input="region"' + (locked ? ' disabled' : '') + '>' + Object.entries(regions).map(([key, {label}]) => '<option value="' + key + '"' + (key === settings.region ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>' +
    '<div class="field"><span>Center</span>' + centerPicker() + '</div>') + '<div class="field"><span>Ngày</span><span class="scope-dates">' + dateText(info.start) + ' – ' + dateText(info.end - 1) + '</span></div></div>' +
    (manual ? folderBar(locked) : '<div class="button-row">' + many('secondary', locked) + button('Lấy Payment List, RT01, CTB', 'pull-all', {tone: 'primary', glyph: 'sync', disabled: locked || !ready || !settings.centers.length}) + '</div>') + '</section>' + (ready || manual ? '' : setup()) +
    '<section class="panel fill source-lines" aria-label="Nguồn dữ liệu">' + Object.keys(slots).map(sourceRow).join('') + '</section>' +
    '<section class="panel load-tools"><div class="book"><strong>Danh mục center</strong><span title="Chọn file Center, file lịch nộp tiền mặt hoặc workbook Tiền đang chuyển">Web đã ghi nhớ mã và tài khoản của ' + directory.length +
    ' center, ' + (scheduled ? 'lịch nộp tiền mặt của ' + scheduled + ' center' : 'chưa có lịch nộp tiền mặt') + '. Chỉ chọn file khi danh mục hoặc lịch đổi.</span>' + button('Cập nhật từ file', 'workbook', {glyph: 'upload', disabled: locked}) + '</div>' + (ready ? setup() : '') +
    (Object.keys(ui.view.slots).length ? button('Xóa dữ liệu kỳ ' + info.label, 'clear', {tone: 'ghost', disabled: locked}) : '') + '</section>';
}

/* Source data page */
function renderData() {
  const loaded = Object.keys(slots).filter(slot => ui.view.slots[slot]), title = 'Dữ liệu gốc kỳ ' + periodInfo(ui.view.period).label;
  if (!loaded.length) return heading(title) + '<section class="panel empty"><strong>Chưa có dữ liệu của kỳ này</strong>Nạp dữ liệu trước rồi quay lại trang này.<br><a class="button primary" href="#load">Nạp dữ liệu</a></section>';
  if (!loaded.includes(ui.raw.slot)) Object.assign(ui.raw, {slot: loaded[0], query: '', page: 1});
  const [name, about] = sourceTabs[ui.raw.slot];
  return heading(title, 'Các dòng web đã nạp và đang dùng để đối soát, chỉ để xem.') + '<section class="panel fill"><div class="tab-row">' +
    segments(loaded.map(slot => [slot, sourceTabs[slot][0] + ' · ' + number.format(ui.view.slots[slot].count)]), ui.raw.slot, 'raw-slot') + '</div><div class="check-tools">' +
    '<input type="search" data-input="raw-query" value="' + esc(ui.raw.query) + '" placeholder="Tìm trong ' + esc(name) + '" aria-label="Tìm trong ' + esc(name) + '">' + (about ? '<span class="tool-note">' + esc(about) + '</span>' : '') +
    button('Tải cả bảng', 'download', {glyph: 'download', disabled: !ui.view.slots[ui.raw.slot].count, data: {what: 'raw', slot: ui.raw.slot}}) + '</div><div id="raw-list" class="list"></div></section>';
}

const rawCell = ({kind}, value, links) => {
  if (kind === 'date') return '<td>' + dateText(value) + '</td>';
  if (kind === 'money') return '<td class="money">' + (typeof value === 'number' ? number.format(value) : esc(value)) + '</td>';
  const text = esc(value);
  if (kind === 'link' && links[value]) return '<td><a href="' + esc(links[value]) + '" target="_blank" rel="noopener noreferrer">' + text + '</a></td>';
  return '<td' + (text.length > 40 ? ' title="' + text + '"' : '') + '>' + text + '</td>';
};

// The rows stay in the worker, which hands over one page of them at a time.
async function showRaw() {
  const {slot, query, page} = ui.raw, turn = ++ui.raw.turn;
  let markup;
  try {
    const {value} = await ask('raw', {slot, query, page}), {columns, rows, links, bare, count, size, short} = value;
    if (turn === ui.raw.turn) ui.raw.page = value.page;
    // An exported file never carries the links, so only a report read from the Hub is worth another try.
    markup = (short ? notes(['CTB này được nạp trước khi web giữ đủ ' + columns.length + ' cột, nên các cột khác đang trống. Nạp lại CTB ở trang Nạp dữ liệu để có đủ.']) : '') + (bare && ui.view.slots[slot]?.origin === 'web' && !byFile() ? notes([number.format(bare) + (slot === 'retail' ? ' mã phiếu' : ' mã hợp đồng') + ' chưa có link. Lấy lại ' + sourceTabs[slot][0] + ' từ web bằng tiện ích ' + hubVersion + '; mã nào vẫn thiếu thì lý do ghi ở trang Nạp dữ liệu.']) : '') +
      (rows.length ? table(columns.map(column => esc(column.name)), rows.map(row => '<tr>' + row.map((item, index) => rawCell(columns[index], item, links)).join('') + '</tr>'), {className: 'raw-table', label: sourceTabs[slot][0]})
        : '<div class="empty"><strong>Không có dòng phù hợp</strong>' + (query ? 'Đổi nội dung tìm để xem dòng khác.' : '') + '</div>') + pager(count, value.page, size, 'raw-page');
  } catch (error) {
    markup = '<div class="empty"><strong>Chưa đọc được dữ liệu</strong>' + esc(error.message) + '</div>';
  }
  const list = $('#raw-list');
  if (list && turn === ui.raw.turn) list.innerHTML = markup;
}

/* Result page */
function renderResult() {
  const {result} = ui.view;
  if (!result) return heading('Kết quả') + emptyResult();
  const {centers} = result, sum = key => add(centers, center => center.check[key]);
  const review = sum('review'), wrong = centers.filter(center => center.totals.status === 'LỆCH').length, gap = result.ready ? sum('ledgerGap') : null, accepted = result.payments.filter(row => row.gap).length;
  const cell = value => '<td class="money' + (value && Math.abs(value) >= 0.5 ? ' negative' : '') + '">' + money(value) + '</td>';
  const rows = centers.map(({code, l07, totals, check}) => '<tr><td><button type="button" class="ref-button" data-action="center" data-code="' + esc(code) + '">' + esc(code) + '</button><small>' + esc(l07 || 'Thiếu L07') + '</small></td>' +
    [totals.card, totals.trans, totals.cash, totals.paid].map(value => '<td class="money">' + money(value) + '</td>').join('') + '<td class="money">' + money(totals.issued) + '</td><td>' +
    pill({KHỚP: 'green', LỆCH: 'red'}[totals.status] ?? 'neutral', {KHỚP: 'Khớp', LỆCH: 'Lệch'}[totals.status] ?? 'Thiếu hóa đơn') + '</td>' +
    [check.received, check.now, check.prior].map(value => '<td class="money">' + money(result.ready ? value : null) + '</td>').join('') + cell(check.ledgerGap) + '<td>' +
    (check.review ? '<button type="button" class="ref-button" data-action="review" data-code="' + esc(code) + '">' + check.review + ' khoản</button>' : '<span class="null">0</span>') + '</td></tr>');
  const total = [add(centers, c => c.totals.card), add(centers, c => c.totals.trans), add(centers, c => c.totals.cash), sum('paid'), add(centers, c => c.totals.issued)];
  const foot = '<tfoot><tr><td>Tổng</td>' + total.map(value => '<td class="money">' + money(value) + '</td>').join('') + '<td></td>' + ['received', 'now', 'prior'].map(key => '<td class="money">' + money(result.ready ? sum(key) : null) + '</td>').join('') + cell(gap) + '<td>' + review + '</td></tr></tfoot>';
  return heading('Kết quả kỳ ' + periodInfo(ui.view.period).label, centers.length + ' center có trong Payment List.', button('Từng center (ZIP)', 'download', {glyph: 'download', data: {what: 'centers'}}) +
    button('File cả kỳ', 'download', {tone: 'primary', glyph: 'download', data: {what: 'period'}})) + notes(result.warnings) +
    '<div class="kpis">' + kpi('Card + Trans + Cash', money(sum('paid')), wrong ? wrong + ' center lệch với hóa đơn hoặc nguồn' : 'Khớp nguồn và hóa đơn đã nạp') + kpi('Tiền về Nợ 112', money(result.ready ? sum('received') : null), result.ready ? 'Trên RUN112 trong kỳ' : 'Chưa nạp RUN112') +
    kpi('113 tháng này', money(result.ready ? sum('now') : null), result.payments.filter(row => row.now).length + ' hóa đơn') + kpi('Lệch PML và GL', money(gap), [review ? review + ' khoản cần kiểm tra' : '', accepted ? accepted + ' khoản ghép tay còn lệch' : ''].filter(Boolean).join(' · ') || 'Không còn khoản cần kiểm tra', gap && Math.abs(gap) >= 0.5) + '</div>' +
    '<section class="panel fill">' + table(['Center', 'Card', 'Trans', 'Cash', 'Tổng', 'Hóa đơn', 'Đối chiếu', 'Tiền về 112', '113 tháng này', '113 tháng trước', 'Lệch GL', 'Cần kiểm'], rows, {className: 'result-table', label: 'Kết quả theo center', foot}) + '</section>';
}

function centerDetail(code) {
  const center = ui.view.result.centers.find(item => item.code === code);
  const {totals, pub, check} = center;
  const gaps = [['Card + Trans + Cash so với hóa đơn', totals.paidLessIssued], ['Card + Trans + Cash so với PML + RT01', totals.paidLessSource], ['Hóa đơn so với PML + RT01', totals.issuedLessSource]];
  const line = row => '<tr><td>' + esc(row.koc) + '</td>' + ['card', 'trans', 'cash', 'total'].map(key => '<td class="money">' + money(row[key]) + '</td>').join('') + '</tr>';
  openDrawer(code, '<div class="detail-card"><dl class="detail-grid">' + [['L07', center.l07], ['TK 131', center.account], ['Ký hiệu hóa đơn', center.series], ['Business', center.business]].map(([name, value]) =>
    '<div><dt>' + name + '</dt><dd>' + esc(value || 'Chưa có') + '</dd></div>').join('') + '</dl></div><div class="detail-card"><h3>Đối chiếu nguồn</h3><dl class="detail-grid">' + [['PML', check.pml], ['RT01', check.retail], ['Tổng tiền hóa đơn', totals.issued], ...gaps].map(([name, value]) =>
    '<div><dt>' + name + '</dt><dd>' + money(value) + '</dd></div>').join('') + '</dl></div><div class="detail-card"><h3>TOTAL_PUB</h3>' + table(['Nhóm', 'Card', 'Trans', 'Cash', 'Tổng'], [...pub.rows, ...pub.totals].map(line), {label: 'TOTAL_PUB'}) + '</div>' +
    (pub.adjustments.length ? '<div class="detail-card"><h3>Hóa đơn điều chỉnh</h3>' + table(['Ngày', 'Số HĐ', 'Người mua', 'Tiền', 'Trạng thái'], pub.adjustments.map(row => '<tr><td>' + dateText(row.date) + '</td><td>' + invoiceText(row.invoice) + '</td><td>' + esc(row.buyer) +
      '</td><td class="money">' + money(row.total) + '</td><td>' + esc(row.status) + '</td></tr>'), {label: 'Hóa đơn điều chỉnh'}) + '</div>' : '') +
    '<div class="button-row">' + button('Tải file của center', 'download', {tone: 'primary', glyph: 'download', data: {what: 'centers', code}}) + button('Xem Card · Trans · Cash', 'review', {data: {code, filter: 'all'}}) + '</div>');
}

/* Receipt matching page */
const inScope = row => (!ui.center || row.center === ui.center) && (!ui.query || words([row.center, row.student, invoiceText(row.invoice), row.ref, row.koc, row.description, row.token, ...(row.papers ?? []).map(([code]) => code)].join(' ')).includes(words(ui.query)) ||
  (/^\d[\d.,]*$/.test(ui.query) && String(row.amount ?? row.base ?? '').startsWith(ui.query.replace(/[.,]/g, ''))));
function paymentRows() {
  const {result} = ui.view;
  if (ui.sheet === priorTab) return result.prior.filter(inScope);
  if (ui.sheet === nowTab) return result.payments.filter(row => row.now && inScope(row));
  return result.payments.filter(row => row.sheet === ui.sheet && inScope(row) && paymentFilters[ui.filter][1](row));
}
const stateText = row => row.tone !== 'green' ? [row.state, row.tone === 'orange' ? whereText(row) : ''].filter(Boolean).join(' · ') : row.auto ? 'Cặp cùng tiền duy nhất' : row.state === 'Khớp thủ công' ? 'Bạn đã chọn' + (row.receiptSheet ? ' · BR ở tab ' + row.receiptSheet : '') + (row.gap ? ' · ' + gapText(row.gap) : '') : 'Theo VN_DESC2 trên CTB';
const choiceText = row => !row.id && row.across ? 'Chọn hóa đơn' : !row.ref && (row.choices || row.across) ? 'Chọn BR' : 'Mở';
const toneOf = row => row.tone === 'green' ? pill('green', row.auto ? 'Tự ghép' : row.state === 'Khớp thủ công' ? 'Ghép tay' : 'Khớp') : row.tone === 'yellow' ? pill('amber', '113') : row.tone === 'orange' ? pill('red', row.late ? 'Cần xử lý' : row.id || row.amount || row.items ? 'Cần kiểm tra' : 'BR chưa ghép') : pill('neutral', 'Chưa có GL');

function paymentTable() {
  const rows = paymentRows(), size = 50;
  ui.page = Math.min(Math.max(1, ui.page), Math.max(1, Math.ceil(rows.length / size)));
  const part = rows.slice((ui.page - 1) * size, ui.page * size), all = ui.view.result.payments;
  const prior = ui.sheet === priorTab, now = ui.sheet === nowTab;
  const body = prior ? part.map(row => '<tr><td>' + esc(row.center) + '</td><td>' + esc(row.ref) + '</td><td>' + dateText(row.date) + '</td><td class="money">' + money(row.amount) + '</td><td>' + esc(row.method) + '</td><td>' + esc(row.token) + '</td><td class="wide">' + esc(row.description) + '</td></tr>')
    : part.map(row => '<tr class="tone-' + (row.tone || 'none') + '"><td>' + esc(row.center) + '</td><td>' + (row.date ? dateText(row.date) : '') + '</td><td>' + invoiceText(row.invoice) + '</td><td class="wide">' + esc(row.student) + '<small>' + esc([row.order, row.koc, row.method, row.bank === 'None' ? '' : row.bank].filter(Boolean).join(' · ')) +
      '</small></td><td class="money">' + (row.amount === undefined ? '' : money(row.amount)) + '</td>' + (now ? '<td>' + esc(row.sheet) + '</td>'
        : '<td>' + esc(row.ref) + '<small>' + (row.refDate ? dateText(row.refDate) : '') + '</small></td><td class="money">' + (row.base === undefined ? '' : money(row.base)) + '</td>') + '<td class="wide">' + toneOf(row) +
      '<small>' + esc(stateText(row)) + (row.choices && !row.ref ? ' · ' + row.choices + ' BR cùng tiền' : '') + '</small></td><td><button type="button" class="button ghost small" data-action="row" data-index="' + all.indexOf(row) + '">' + choiceText(row) + '</button></td></tr>');
  return (rows.length ? table(prior ? ['Center', 'BR', 'Ngày BR', 'Tiền GL', 'Sheet', 'VN_DESC2', 'Diễn giải'] : ['Center', 'Ngày HĐ', 'Số HĐ', 'Học viên', 'Tiền Hub', ...(now ? ['Tab'] : ['BR', 'Tiền GL']), 'Trạng thái', ''], body, {className: 'payment-table', label: ui.sheet}) : '<div class="empty"><strong>Không có dòng phù hợp</strong>Đổi bộ lọc để xem dòng khác.</div>') +
    pager(rows.length, ui.page, size, 'page');
}

function renderReceipts() {
  const {result, decisions} = ui.view;
  if (!result) return heading('Ghép BR') + emptyResult();
  const count = name => name === priorTab ? result.prior.length : result.payments.filter(row => name === nowTab ? row.now : row.sheet === name).length;
  return heading('Ghép BR', 'Mở một dòng để xem cách xử lý, chọn BR, bỏ ghép hoặc đổi khoản 113. Cùng số hóa đơn thì ghép được cả khi khác phương thức hoặc lệch tối đa 1.000 đ.') + (result.ready ? '' : notes(['Nạp RUN112 và CTB để ghép tiền về.'])) +
    '<section class="panel fill"><div class="tab-row">' + segments(paymentTabs.map(name => [name, name + ' · ' + number.format(count(name))]), ui.sheet, 'sheet') + '</div><div class="check-tools">' +
    '<label>Center<select data-input="center"><option value="">Tất cả</option>' + result.centers.map(({code}) => '<option' + (code === ui.center ? ' selected' : '') + '>' + esc(code) + '</option>').join('') + '</select></label>' +
    ([nowTab, priorTab].includes(ui.sheet) ? '' : '<label>Trạng thái<select data-input="filter">' + Object.entries(paymentFilters).map(([key, [label]]) => '<option value="' + key + '"' + (key === ui.filter ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>') +
    '<input type="search" data-input="query" value="' + esc(ui.query) + '" placeholder="Số HĐ, học viên, BR, số tiền" aria-label="Tìm dòng">' +
    '<label title="Hóa đơn chưa có BR trong những ngày này được giữ lại để kiểm tra, chưa đưa vào 113">Nghi xuất bù đến ngày<input type="number" data-input="early" min="0" max="15" value="' + decisions.earlyDays + '"></label></div><div id="payment-list" class="list">' + paymentTable() + '</div></section>';
}

// The same invoice in the Hub and the GL, with another way of paying or a slightly different amount.
function acrossCard(row) {
  if (!row.across) return '';
  const pair = (id, br) => '<td>' + button('Ghép', 'pair', {tone: 'primary', data: {id, br}}) + '</td></tr>';
  const apart = row.across.some(item => item.gap), gap = item => apart ? '<td class="money">' + money(item.gap) + '</td>' : '';
  const text = [row.across.some(item => item.sheet !== row.sheet) ? 'Ghép xong, dòng này nằm ở tab của hóa đơn và BR không còn là khoản chưa ghép.' : '',
    apart ? 'Web không lập bút toán cho phần lệch, số này vẫn nằm trong cột Lệch GL ở trang Kết quả.' : ''].filter(Boolean).join(' ');
  const lines = row.id ? row.across.map(item => '<tr><td>' + esc(item.ref) + '<small>RUN112 dòng ' + item.glRow + '</small></td><td>' + dateText(item.refDate) + '</td><td>' + esc(item.sheet) + '</td><td class="money">' + money(item.base) + '</td>' + gap(item) + pair(row.id, item.br))
    : row.across.map(item => '<tr><td>' + invoiceText(item.invoice) + '<small>' + esc(item.student) + (item.ref ? ' · đang ghép ' + esc(item.ref) : '') + '</small></td><td>' + dateText(item.date) + '</td><td>' + esc(item.sheet) + '</td><td class="money">' + money(item.amount) + '</td>' + gap(item) + pair(item.id, row.br));
  return '<div class="detail-card"><h3>Cùng hóa đơn</h3><p>' + text + '</p>' +
    table([row.id ? 'BR' : 'Số HĐ', 'Ngày', 'Tab', row.id ? 'Tiền GL' : 'Tiền Hub', ...(apart ? ['GL − Hub'] : []), ''], lines, {label: 'Cùng hóa đơn'}) + '</div>';
}

// The contract or order codes of a row, each opening its page on the Hub when the Hub gave its address.
const paperLinks = row => (row.papers ?? []).map(([code, url]) => url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(code) + '</a>' : esc(code)).join('<br>');
const copyButton = (label, text) => button(label, 'copy', {tone: 'secondary small', data: {text}});

// What is already known about a row and what to do next.
function guideCard(row) {
  const guide = guideOf(row);
  if (!guide) return '';
  const name = row.contract ? 'hợp đồng' : 'phiếu', mark = {true: ['yes', 'Có'], false: ['no', 'Chưa'], null: ['unknown', 'Chưa rõ']};
  const papers = () => (row.papers ?? []).map(([code, url]) => '<div class="copy-line"><code>' + esc(url || code) + '</code>' + copyButton(url ? 'Copy link ' + name : 'Copy mã ' + name, url || code) + '</div>' +
    (url ? '' : '<small>Chưa có link từ Hub. Tìm ' + name + ' trên Hub theo mã này.</small>')).join('');
  return '<div class="detail-card guide"><h3>Cách xử lý</h3><p>' + esc(guide.summary) + '</p>' +
    (guide.places.length ? '<ul class="places">' + guide.places.map(({name: place, has, text}) => '<li class="' + mark[has][0] + '"><b>' + esc(place) + ' · ' + mark[has][1] + '</b><span>' + esc(text) + '</span></li>').join('') + '</ul>' : '') +
    '<ol>' + guide.steps.map(step => '<li>' + esc(step.text) + (step.copy ? '<div class="copy-line"><code>' + esc(step.copy) + '</code>' + copyButton('Copy', step.copy) + '</div>' : '') + (step.paper ? papers() : '') + '</li>').join('') + '</ol></div>';
}

function orderCard(row, fact) {
  return '<div class="detail-card"><h3>Phiếu RT01</h3>' + fact([['Order code', paperLinks(row)], ['Ngày thanh toán', row.date ? dateText(row.date) : ''], ['Học viên', esc(row.student)], ['Phương thức', esc(row.method)], ['Status', esc(row.status)], ['Tiền', money(row.amount)], ['Số hóa đơn', invoiceText(row.invoice) || 'Chưa có']]) +
    table(['Product code', 'Tên', 'SL', 'Tiền'], row.items.map(item => '<tr><td>' + esc(item.code) + '</td><td class="wide">' + esc(item.name) + '</td><td>' + esc(item.quantity) + '</td><td class="money">' + money(item.amount) + '</td></tr>'), {label: 'Sản phẩm'}) + '</div>';
}

async function rowDetail(index) {
  const row = ui.view.result.payments[index];
  const fact = list => '<dl class="detail-grid">' + list.filter(([, value]) => value !== '' && value != null).map(([name, value]) => '<div><dt>' + name + '</dt><dd>' + value + '</dd></div>').join('') + '</dl>';
  const guide = guideCard(row), invoice = row.items ? orderCard(row, fact) : row.id || row.amount !== undefined ? '<div class="detail-card"><h3>Hóa đơn</h3>' + fact([['Số', invoiceText(row.invoice)], [row.contract ? 'Contract code' : 'Order code', paperLinks(row)], ['Ngày', row.date ? dateText(row.date) : ''], ['Học viên', esc(row.student)], ['KOC', esc(row.koc)], ['Phương thức', esc([row.method, row.bank].filter(Boolean).join(' · '))], ['Tiền Hub', money(row.amount)]]) + '</div>' : '';
  const receipt = row.ref ? '<div class="detail-card"><h3>BR</h3>' + fact([['Mã', esc(row.ref)], ['Ngày', dateText(row.refDate)], ['Tài khoản', esc(row.account)], ['Tiền GL', money(row.base)], ['VN_DESC2', esc(row.token)], ['Dòng RUN112', row.glRow], ['Diễn giải', esc(row.description)]]) + '</div>' : '';
  const acts = [];
  if (row.id && row.ref && row.state === 'Khớp thủ công') acts.push(button('Bỏ ghép BR này', 'pair', {data: {id: row.id, br: ''}}));
  if (row.id && row.tone && row.tone !== 'green') {
    acts.push(row.now ? button('Bỏ khỏi 113, cần kiểm tra', 'mark', {data: {id: row.id, value: 'false'}}) : button('Đưa vào 113 tháng này', 'mark', {data: {id: row.id, value: 'true'}}));
    if (row.marked) acts.push(button('Theo web tự tính', 'mark', {tone: 'ghost', data: {id: row.id, value: ''}}));
  }
  if (!row.id && row.br && row.from) acts.push(row.sheet === pendingTab ? button('Trả về ' + row.from, 'move', {data: {br: row.br, away: ''}}) : button('Chuyển sang BR chờ phân loại', 'move', {data: {br: row.br, away: '1'}}));
  openDrawer(row.center + ' · ' + (invoiceText(row.invoice) || row.ref || row.order), '<div class="detail-title">' + toneOf(row) + '<p>' + esc(stateText(row)) + '</p></div>' + (invoice ? invoice + guide + receipt : receipt + guide) + acrossCard(row) + '<div id="choices"></div>' + (acts.length ? '<div class="button-row">' + acts.join('') + '</div>' : ''));
  if (!row.id || (row.ref && row.state !== 'Khớp thủ công') || !ui.view.result.ready) return;
  try {
    const {value} = await ask('choices', {id: row.id});
    const box = $('#choices');
    if (!box || (row.across && !value.choices.length)) return;
    box.innerHTML = '<div class="detail-card"><h3>' + (row.ref ? 'Đổi sang BR khác' : 'BR cùng số tiền') + '</h3>' + (value.choices.length ? (value.others ? '<p>Còn ' + value.others + ' hóa đơn khác cùng số tiền chưa ghép.</p>' : '') +
      table(['BR', 'Ngày', 'VN_DESC2', ''], value.choices.map(choice => '<tr><td>' + esc(choice.ref) + '<small>RUN112 dòng ' + choice.glRow + '</small></td><td>' + dateText(choice.refDate) + '</td><td>' + esc(choice.token || (choice.inCtb ? 'Không hợp lệ' : 'Không có trên CTB')) + '</td><td>' +
        button('Ghép', 'pair', {tone: 'primary', data: {id: row.id, br: choice.br}}) + '</td></tr>'), {label: 'BR có thể ghép'}) : '<p>Không có BR nào cùng center, phương thức và số tiền còn trống.</p>') + '</div>';
  } catch (error) {
    announce(error.message, true);
  }
}

/* Late cash page */
// Why no center can be called late yet, or '' when the list below is complete.
function cashGap() {
  const {result, slots: loaded, directory} = ui.view, link = '<a class="button primary" href="#load">Nạp dữ liệu</a>';
  if (!directory.some(center => center.cashDays)) {
    return '<section class="panel empty"><strong>Chưa có lịch nộp tiền mặt nên web chưa cảnh báo được</strong>Chọn file Excel có hai cột “Centre code (GCM)” và “Ngày kiểm tiền/Cash count Date”. Chỉ cần nạp một lần, trình duyệt này sẽ nhớ.<br>' +
      button('Nạp file lịch', 'workbook', {tone: 'primary', glyph: 'upload', disabled: Boolean(ui.busy || hub.job)}) + '</section>';
  }
  if (!result) return emptyResult();
  const missing = [[loaded.gl, 'RUN112'], [loaded.ctb, 'CTB']].filter(([has]) => !has).map(([, name]) => name);
  const why = missing.length ? 'Chưa nạp ' + missing.join(' và ') : result.linked ? '' : 'CTB chưa có BR nào mang VN_DESC2 của kỳ ' + periodInfo(ui.view.period).label;
  return why && '<section class="panel empty"><strong>' + why + '</strong>Cần cả RUN112 và CTB của kỳ này mới biết khoản tiền mặt nào chưa có BR.<br>' + link + '</section>';
}
const lateList = () => ui.view.result && !cashGap() ? lateCenters(ui.view.result) : [];
const latePill = ({days}) => days ? pill('red', 'Trễ ' + days + ' ngày') : pill('amber', 'Đến ngày nộp hôm nay');

function renderCash() {
  const about = 'Hóa đơn Cash chưa có BR và có ngày trước ngày nộp gần nhất của center.', gap = cashGap();
  if (gap) return heading('Center nộp tiền mặt muộn', about) + gap;
  const {result} = ui.view, list = lateList(), late = list.filter(item => item.days), checked = result.centers.filter(center => parseDays(center.cashDays).length).length;
  const rows = list.map(item => '<tr><td>' + esc(item.code) + '</td><td>' + esc(daysText(item.on)) + '</td><td>' + dateText(item.due) + '</td><td>' + latePill(item) + '</td><td class="money">' + item.count + '</td><td class="money">' + money(item.amount) +
    '</td><td>' + dateText(item.oldest) + '</td><td>' + button('Xem và nhắc', 'late', {tone: 'ghost small', data: {code: item.code}}) + '</td></tr>');
  return heading('Center nộp tiền mặt muộn', about, button('Đổi lịch từ file', 'workbook', {glyph: 'upload', disabled: Boolean(ui.busy || hub.job)})) +
    notes(result.unscheduled.length ? ['Chưa có lịch nộp của ' + result.unscheduled.join(', ') + ' nên web chưa nhắc các center này. Ghi thứ nộp ở trang Center.'] : []) +
    '<section class="panel fill">' + (rows.length ? table(['Center', 'Lịch nộp', 'Ngày nộp gần nhất', 'Số ngày trễ', 'Số hóa đơn', 'Tiền chưa có BR', 'Hóa đơn cũ nhất', ''], rows, {className: 'late-table', label: 'Center nộp tiền mặt muộn'})
      : '<div class="empty"><strong>Không có center nào nộp muộn</strong>Mọi hóa đơn Cash trước ngày nộp gần nhất đều đã có BR.</div>') +
    '<div class="panel-footer"><span>' + (late.length ? late.length + ' center nộp muộn · ' : '') + 'đã kiểm ' + checked + ' center có lịch trong kỳ</span></div></section>';
}

function lateDetail(code) {
  const item = lateList().find(entry => entry.code === code), all = ui.view.result.payments;
  if (!item) return;
  openDrawer(code + ' · Nộp tiền mặt', '<div class="detail-title">' + latePill(item) + '<p>Center nộp ' + esc(daysText(item.on)) + ' hằng tuần, ngày nộp gần nhất ' + dateText(item.due) + '.</p></div>' +
    '<div class="detail-card"><h3>Hóa đơn chưa có BR</h3>' + table(['Số HĐ', 'Ngày', 'Học viên', 'Tiền', ''], item.rows.map(row => '<tr><td>' + invoiceText(row.invoice) + (row.now ? '<small>Đã đưa vào 113</small>' : '') + '</td><td>' + dateText(row.date) + '</td><td class="wide">' + esc(row.student) + '</td><td class="money">' + money(row.amount) + '</td><td>' +
      button('Mở', 'row', {tone: 'ghost small', data: {index: all.indexOf(row)}}) + '</td></tr>'), {label: 'Hóa đơn chưa có BR'}) + '</div>' +
    '<div class="detail-card"><h3>Lời nhắc gửi center</h3><div class="copy-line message"><code>' + esc(lateMessage(item)) + '</code>' + copyButton('Copy', lateMessage(item)) + '</div></div>');
}

/* Journal page */
function carriedList() {
  const {carried} = ui.view;
  if (!carried.length) return '<div class="empty">Có khi kỳ trước đã được đối soát trên web này.</div>';
  return table(['Center', 'TK 131', 'Số HĐ', 'Ngày HĐ', 'Học viên', 'Tiền', 'BR', 'Ngày BR'], carried.map(row => '<tr><td>' + esc(row.center) + '</td><td>' + esc(row.account) + '</td><td>' + invoiceText(row.invoice) + '</td><td>' + dateText(row.date) + '</td><td>' + esc(row.student) + '</td><td class="money">' + money(row.amount) + '</td><td>' +
    (row.ref ? esc(row.ref) : pill('amber', 'Chưa về')) + '</td><td>' + (row.refDate ? dateText(row.refDate) : '') + '</td></tr>'), {label: 'Tổng hợp 113 kỳ trước'}) +
    '<div class="panel-footer"><span>' + carried.filter(row => row.ref).length + '/' + carried.length + ' hóa đơn đã thấy BR trên CTB kỳ này</span></div>';
}

function journalList() {
  const {result: {journal, businesses, voucher}, vouchers} = ui.view, size = 100;
  ui.journalPage = Math.min(Math.max(1, ui.journalPage), Math.max(1, Math.ceil(journal.length / size)));
  return '<div class="check-tools">' + businesses.map(business => '<label>Số JV ' + esc(business) + '<input type="text" data-input="voucher" data-business="' + esc(business) + '" value="' + esc(vouchers[business] || voucher) + '" maxlength="30"></label>').join('') + '</div>' +
    (journal.length ? table(['Business', 'Số JV', 'Kỳ', 'Ngày', 'Tài khoản', 'Diễn giải', 'Số tiền', 'L07'], journal.slice((ui.journalPage - 1) * size, ui.journalPage * size).map(line => '<tr><td>' + esc(line.business) + '</td><td>' + esc(line.voucher) + '</td><td>' + line.period + '</td><td>' + line.date + '</td><td>' + esc(line.account) + '</td><td>' +
      esc(line.description) + '</td><td class="money">' + money(line.amount) + '</td><td>' + esc(line.l07) + '</td></tr>'), {label: 'Bút toán 113'}) : '<div class="empty">Khi RUN112 và CTB đã nạp, các hóa đơn chưa về tiền sẽ có ở đây.</div>') + pager(journal.length, ui.journalPage, size, 'journal-page');
}

function renderJournal() {
  const {result, carried, carriedPeriod} = ui.view, label = periodInfo(ui.view.period).label;
  if (!result) return heading('Bút toán 113') + emptyResult() + (carried.length ? '<section class="panel fill"><div class="tab-row"><strong>Tổng hợp 113 kỳ ' + carriedPeriod + '</strong></div>' + carriedList() + '</section>' : '');
  const {journal, skipped} = result, debit = add(journal, line => Math.max(0, line.amount));
  return heading('Bút toán 113 kỳ ' + label, journal.length ? journal.length / 2 + ' hóa đơn · ' + number.format(debit) + ' đ' : 'Kỳ này chưa có khoản 113.', button('Tải bút toán', 'download', {tone: 'primary', glyph: 'download', disabled: !journal.length, data: {what: 'journal'}})) +
    notes(skipped.map(item => item.code + ' thiếu L07, TK 131 hoặc Business nên ' + item.count + ' hóa đơn (' + number.format(item.amount) + ' đ) chưa vào bút toán. Bổ sung ở trang Center.')) +
    '<section class="panel fill"><div class="tab-row">' + segments([['now', 'Bút toán kỳ ' + label + ' · ' + number.format(journal.length)], ['carried', 'Tổng hợp 113 kỳ ' + carriedPeriod + ' · ' + number.format(carried.length)]], ui.journalTab, 'journal-tab') + '</div>' +
    (ui.journalTab === 'carried' ? carriedList() : journalList()) + '</section>';
}

/* Center page */
const centerFields = [['l07', 'L07'], ['account', 'TK 131'], ['series', 'Ký hiệu hóa đơn'], ['prefix', 'Mã VN_DESC2'], ['business', 'Business'], ['alias', 'Mã khác trên Hub'], ['cashDays', 'Thứ nộp tiền mặt']];
function centerTable() {
  const {directory, result} = ui.view, known = new Map(directory.map(item => [item.code, item]));
  const present = new Set(result?.centers.map(center => center.code));
  const codes = [...new Set([...present, ...directory.map(item => item.code), ...regions.nationwide.centers])];
  const lacking = code => { const item = known.get(code); return !item?.l07 || !item.account || !item.business || !item.series; };
  const wanted = codes.filter(code => (ui.centerFilter === 'all' || (ui.centerFilter === 'present' ? !present.size || present.has(code) : lacking(code))) && (!ui.centerQuery || words(code).includes(words(ui.centerQuery))));
  return (wanted.length ? table(['Center', ...centerFields.map(([, label]) => label)], wanted.map(code => '<tr><td>' + esc(code) + (lacking(code) ? '<small>Thiếu thông tin</small>' : '') + '</td>' + centerFields.map(([field, label]) =>
    '<td><input type="text" data-input="directory" data-code="' + esc(code) + '" data-field="' + field + '" value="' + esc(known.get(code)?.[field]) + '" aria-label="' + label + ' của ' + esc(code) + '" maxlength="30"></td>').join('') + '</tr>'), {className: 'center-table', label: 'Danh mục center'})
    : '<div class="empty"><strong>Không có center phù hợp</strong></div>') + '<div class="panel-footer"><span>' + wanted.length + ' center</span></div>';
}
const renderCenters = () => heading('Center', 'Web tự điền từ RT01, hóa đơn và CTB khi chỉ có một đáp án. Sửa trực tiếp trong bảng.') + '<section class="panel fill"><div class="check-tools">' +
  segments([['present', 'Có trong kỳ'], ['missing', 'Thiếu thông tin'], ['all', 'Tất cả']], ui.centerFilter, 'center-filter') + '<input type="search" data-input="center-query" value="' + esc(ui.centerQuery) + '" placeholder="Tìm center" aria-label="Tìm center"></div><div id="center-list" class="list">' + centerTable() + '</div></section>';

/* Drawing and events */
const pages = {load: renderLoad, data: renderData, result: renderResult, receipts: renderReceipts, cash: renderCash, journal: renderJournal, centers: renderCenters};
// Another tab or page of a table starts at its first row; any other redraw keeps the place.
function render(top = false) {
  const {view} = ui;
  if (!view) return;
  const page = route(), focus = document.activeElement?.closest('[data-input]')?.dataset;
  document.title = names[page] + ' · ZHN';
  $('#period-label').textContent = 'Kỳ ' + periodInfo(view.period).label;
  // The count is seen from every page; the mark says that no schedule has been loaded, so nothing is being checked.
  const unpaid = view.directory.some(center => center.cashDays) ? lateList().length : '!', tab = $('.navigation a[href="#cash"]');
  tab.innerHTML = names.cash + (unpaid ? ' <b class="nav-count">' + unpaid + '</b>' : '');
  for (const link of document.querySelectorAll('.navigation a')) link.hash.slice(1) === page ? link.setAttribute('aria-current', 'page') : link.removeAttribute('aria-current');
  const scroller = () => content.querySelector('.table-scroll, .source-lines'), scroll = top ? 0 : scroller()?.scrollTop ?? 0;
  content.innerHTML = pages[page]();
  if (page === 'data') showRaw();
  if (content.dataset.page === page) {
    const list = scroller();
    if (list) list.scrollTop = scroll;
    if (focus?.code) content.querySelector('[data-code="' + CSS.escape(focus.code) + '"][data-field="' + focus.field + '"]')?.focus();
  }
  content.dataset.page = page;
}

function openDrawer(title, body) {
  $('#detail-title').textContent = title;
  drawerBody.innerHTML = body;
  if (!drawer.open) drawer.showModal();
  drawerBody.scrollTop = 0;
}

function confirmAction(title, text, yes) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-yes').textContent = yes;
  confirmation.showModal();
  return new Promise(resolve => confirmation.addEventListener('close', () => resolve(confirmation.returnValue === 'confirm'), {once: true}));
}

async function download({what, code, slot}) {
  if (ui.busy) return;
  setBusy('Đang lập file');
  try {
    const {value} = await ask('download', {what, slot, codes: code ? [code] : ui.view.result?.centers.map(center => center.code)});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([value.bytes], {type: value.type}));
    link.download = value.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    setBusy('');
    announce('Đã tải ' + value.name + '.');
  } catch (error) {
    setBusy('');
    announce(error.message, true);
  }
}

const setCenters = centers => {
  ui.view.settings.centers = centers;
  render();
  ask('scope', {region: ui.view.settings.region, centers}).catch(error => announce(error.message, true));
};
const chosenCenters = () => [...content.querySelectorAll('[name="center"]:checked')].map(input => input.value);

function chooseFile(target, accept, multiple) {
  ui.file = target;
  Object.assign(fileInput, {accept, multiple});
  fileInput.click();
}

const handlers = {
  'pull-all': () => pull(['pml', 'retail', 'ctb']),
  pull: ({slot}) => pull([slot]),
  stop: stopPull,
  file: ({slot}) => chooseFile(slot, sheetFile + (slots[slot].job === 'hd' ? ',.zip' : ''), slot !== 'gl'),
  files: () => chooseFile('many', sheetFile + ',.zip', true),
  workbook: () => chooseFile('workbook', '.xlsm,.xlsx', false),
  ways: ({slot}) => openDrawer('Cách lấy file ' + slots[slot].name.split(' · ')[0], waysText(slot)),
  folder: pickFolder,
  'folder-allow': allowFolder,
  'folder-read': () => readFolder(true),
  'folder-files': filesDetail,
  'folder-help': folderHelp,
  async remove({slot}) {
    if (await confirmAction('Bỏ ' + slots[slot].name + '?', 'Dữ liệu này sẽ được gỡ khỏi kỳ ' + periodInfo(ui.view.period).label + '. Các lựa chọn ghép BR vẫn được giữ.', 'Bỏ dữ liệu')) {
      hub.errors[slot] = '';
      await change('remove', {slot});
    }
  },
  async clear() {
    if (await confirmAction('Xóa dữ liệu kỳ ' + periodInfo(ui.view.period).label + '?', 'Mọi nguồn đã nạp, lựa chọn ghép BR và số JV của kỳ này sẽ bị xóa. Danh mục center được giữ lại.', 'Xóa dữ liệu')) {
      hub.errors = {};
      await change('clear', {}, 'Đang xóa');
    }
  },
  'centers-all': () => { for (const input of content.querySelectorAll('[name="center"]')) if (!input.closest('label').hidden) input.checked = true; },
  'centers-none': () => { for (const input of content.querySelectorAll('[name="center"]')) if (!input.closest('label').hidden) input.checked = false; },
  'centers-done'() {
    const centers = chosenCenters();
    centers.length ? setCenters(centers) : announce('Chọn ít nhất một center.', true);
  },
  center: ({code}) => centerDetail(code),
  late: ({code}) => lateDetail(code),
  review({code, filter = 'review'}) {
    Object.assign(ui, {center: code, filter, query: '', page: 1});
    if (filter === 'review') ui.sheet = paymentTabs.slice(0, 4).find(sheet => ui.view.result.payments.some(row => row.sheet === sheet && row.center === code && row.tone === 'orange')) ?? 'Card';
    if (drawer.open) drawer.close();
    location.hash = 'receipts';
  },
  download,
  sheet({value}) { Object.assign(ui, {sheet: value, page: 1}); render(true); },
  page({value}) { ui.page = Number(value); $('#payment-list').innerHTML = paymentTable(); },
  'raw-slot'({value}) { Object.assign(ui.raw, {slot: value, query: '', page: 1}); render(true); },
  'raw-page'({value}) { ui.raw.page = Number(value); showRaw(); },
  'journal-tab'({value}) { ui.journalTab = value; render(true); },
  'journal-page'({value}) { ui.journalPage = Number(value); render(true); },
  'center-filter'({value}) { ui.centerFilter = value; render(true); },
  row: ({index}) => rowDetail(Number(index)),
  // The answer is written on the button, because the detail panel covers the notices of the page.
  async copy({text}, target) {
    const label = target.dataset.label ??= target.textContent;
    try {
      await navigator.clipboard.writeText(text);
      target.textContent = 'Đã copy';
    } catch {
      getSelection().selectAllChildren(target.previousElementSibling);
      target.textContent = 'Nhấn Ctrl + C';
    }
    setTimeout(() => { target.textContent = label; }, 2500);
  },
  async pair({id, br}) { drawer.close(); await change('pair', {id, br}, br ? 'Đang ghép BR' : 'Đang bỏ ghép'); },
  async mark({id, value}) { drawer.close(); await change('mark', {id, value: value === '' ? null : value === 'true'}); },
  async move({br, away}) { drawer.close(); await change('move', {br, away: Boolean(away)}); }
};

document.addEventListener('click', event => {
  const target = event.target.closest('[data-action]');
  if (target && !target.disabled) return void handlers[target.dataset.action]?.({...target.dataset}, target);
  if (event.target.closest('[data-close]') || event.target === drawer) drawer.close();
  const picker = content.querySelector('.center-picker[open]');
  if (picker && !picker.contains(event.target)) {
    if (chosenCenters().length) handlers['centers-done']();
    else render();
  }
  if (event.target.closest('#menu')) {
    const open = $('#site-navigation').classList.toggle('open');
    $('#menu').setAttribute('aria-expanded', open);
  } else if (!event.target.closest('#site-navigation') || event.target.closest('a')) {
    $('#site-navigation').classList.remove('open');
    $('#menu').setAttribute('aria-expanded', 'false');
  }
});

document.addEventListener('input', ({target}) => {
  const kind = target.dataset.input;
  if (kind === 'query') { Object.assign(ui, {query: target.value.trim(), page: 1}); $('#payment-list').innerHTML = paymentTable(); }
  if (kind === 'raw-query') { Object.assign(ui.raw, {query: target.value.trim(), page: 1}); showRaw(); }
  if (kind === 'center-query') { ui.centerQuery = target.value.trim(); $('#center-list').innerHTML = centerTable(); }
  if (kind === 'picker') for (const label of content.querySelectorAll('.center-options label')) label.hidden = !words(label.dataset.code).includes(words(target.value));
});

document.addEventListener('change', async ({target}) => {
  const {input: kind, business, code, field} = target.dataset;
  if (target === fileInput) {
    const files = [...fileInput.files], [file] = files, slot = ui.file;
    fileInput.value = '';
    if (!file) return;
    if (slot === 'many') {
      if (await change('gather', {files, force: true, origin: 'file'}, 'Đang đọc ' + files.length + ' file') !== true) return;
      for (const {slot: filled} of ui.view.files) if (filled) hub.errors[filled] = '';
      render();
      if (ui.view.files.some(item => item.state !== 'used')) filesDetail();
      return;
    }
    if (slot === 'workbook') return void change('workbook', {file}, 'Đang đọc ' + file.name);
    hub.errors[slot] = '';
    const done = await change('source', {slot, files}, 'Đang đọc ' + files.map(item => item.name).join(', '));
    if (done instanceof Error) { hub.errors[slot] = done.message; render(); }
  } else if (kind === 'period') {
    if (/^20\d\d-\d\d$/.test(target.value)) {
      hub.errors = {};
      Object.assign(ui, {center: '', query: '', page: 1, journalPage: 1, journalTab: 'now'});
      Object.assign(ui.raw, {query: '', page: 1});
      await change('open', {period: target.value}, 'Đang mở kỳ');
      await readFolder();
    } else target.value = ui.view.period;
  } else if (kind === 'region') {
    ui.view.settings.region = target.value;
    setCenters([...regions[target.value].centers]);
  } else if (kind === 'center') { Object.assign(ui, {center: target.value, page: 1}); render(); }
  else if (kind === 'filter') { Object.assign(ui, {filter: target.value, page: 1}); render(); }
  else if (kind === 'early') await change('early', {days: Number(target.value)});
  else if (kind === 'voucher') await change('voucher', {business, value: target.value});
  else if (kind === 'directory' && upper(target.value) !== upper(ui.view.directory.find(item => item.code === code)?.[field])) await change('center', {code, field, value: target.value}, 'Đang lưu ' + code);
});

window.addEventListener('hashchange', () => {
  if (drawer.open) drawer.close();
  render();
  content.focus({preventScroll: true});
  window.scrollTo(0, 0);
});
// Coming back from the tab where a report was exported is the moment to look for new files.
for (const [target, type] of [[window, 'focus'], [document, 'visibilitychange']]) {
  target.addEventListener(type, () => { if (document.visibilityState === 'visible' && !drawer.open) readFolder(); });
}
window.addEventListener('beforeunload', event => { if (hub.job) event.preventDefault(); });

try {
  ui.view = (await ask('start')).view;
  content.setAttribute('aria-busy', 'false');
  render();
  post('probe');
  // An installed 1.x extension answers only on its own channel.
  window.postMessage({channel: 'zhn-hub/v1', direction: 'site', type: 'probe'}, location.origin);
  // An installed extension has answered by then; without one the folder is read right away.
  setTimeout(readFolder, 600);
} catch (error) {
  content.innerHTML = '<div class="empty"><strong>Trang chưa mở được</strong>' + esc(error.message) + '</div>';
}

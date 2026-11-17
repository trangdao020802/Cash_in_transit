import {ctbRangeFor} from './domain.mjs';
import {finalGroups, hubTransitGroup, statuses, totalRows} from './reconcile.mjs';
import {hubChannel, hubPageSize, hubReports, hubScope, hubViewUrl, isHubReportRow, monthRange, reconciliationDetailVersion, reconciliationUrl} from './hub-protocol.mjs';

const paths = {
  logo: '<path d="M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/>',
  report: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 20V4m0 6h13m-13 5h13"/>',
  list: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="m7 9 1 1 2-2m2 1h5m-10 6 1 1 2-2m2 1h5"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7"/>',
  book: '<path d="M12 6v15m0-15a7.5 7.5 0 0 0-9-2v15a7.5 7.5 0 0 1 9 2 7.5 7.5 0 0 1 9-2V4a7.5 7.5 0 0 0-9 2Z"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  download: '<path d="M12 4v12m-4-4 4 4 4-4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  bank: '<path d="m3 9 9-5 9 5M3 9h18M5 11v6m4-6v6m6-6v6m4-6v6M3 20h18"/>',
  diff: '<path d="M4 7h14m-4-4 4 4-4 4m6 6H6m4-4-4 4 4 4"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M21 11h-6a2 2 0 0 0 0 4h6m-6-2h.01M5 5l13-2"/>',
  file: '<path d="M6 3h8l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h4M8 12h6m-6 4h6"/>',
  alert: '<path d="m11 4-8 14a1.3 1.3 0 0 0 1 2h16a1.3 1.3 0 0 0 1-2L13 4a1.2 1.2 0 0 0-2 0Zm1 5v4m0 3h.01"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8.4 12 2.3 2.4 4.9-5.1"/>',
  circle: '<circle cx="12" cy="12" r="8"/><path d="M9 12h6"/>',
  pin: '<path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  external: '<path d="M13 4h7v7m0-7-9 9M19 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6"/>'
};

const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || '') + '</svg>';
const glyph = (name, className = '') => '<span class="' + className + '" data-icon="' + name + '">' + icon(name) + '</span>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
const format = new Intl.NumberFormat('vi-VN', {maximumFractionDigits: 2});
const fmt = value => format.format(value);
const money = value => value == null ? '—' : fmt(value / 100);
const date = value => value ? value.split('-').reverse().join('/') : '—';
const periodLabel = value => value.split('-').reverse().join('/');
const refOf = row => row.pmlRef || row.glRef || row.glInvoice || row.crInvoice || 'Chứng từ thiếu mã';
const names = {overview: 'Tổng quan', final: 'Final', check: 'CHECK', sources: 'Nguồn dữ liệu', guide: 'Hướng dẫn'};
const sourceTypes = {
  pml: {name: 'Hub PML', icon: 'wallet', shade: '', desc: 'CashToBank · REFERENCE, VN_DESC2 và BASE_AMOUNT'},
  gl: {name: 'GL RUN112', icon: 'bank', shade: 'blue', desc: 'Sổ GL · Transaction Reference, tài khoản, JN và số tiền'},
  cr: {name: 'CR01', icon: 'file', shade: 'amber', desc: 'InvoiceDetail · hóa đơn Hub và mã BR liên kết'},
  hubOpening: {name: 'Tiền chuyển kỳ trước', icon: 'diff', shade: 'blue', desc: 'Reconciliation Report · North'}
};
const overviewTabs = {review: 'Tất cả', 'missing-invoice': 'Thiếu mã HĐ', mismatch: 'Lệch tiền', transfer: 'Chuyển kỳ'};
const attention = row => !['matched', 'event', 'prior-cash'].includes(row.status);
const content = document.querySelector('#content');
const drawer = document.querySelector('#detail');
const detailContent = document.querySelector('#detail-content');
const fileInput = document.querySelector('#file');
const confirmation = document.querySelector('#confirmation');
const cellSource = document.querySelector('#cell-source');
const worker = new Worker('./worker.mjs', {type: 'module'});
const state = {
  data: null, activity: null, centers: new Set(), filter: 'review', query: '', page: 1,
  transitFilter: 'all', transitQuery: '', transitPage: 1,
  overviewFilter: 'review', fileSlot: 'all', drawerId: 0, canResume: false
};
const sourcePages = new Map();
let requestId = 0;
let toastTimer;
let sourceCell;
const hub = {connected: false, reconciliation: false, ctbVnDesc1: false, crL06: false, setupOpen: false, job: null};
const hubReady = () => hub.reconciliation && hub.ctbVnDesc1 && hub.crL06;

for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = icon(node.dataset.icon);

function view() {
  const key = location.hash.slice(1);
  return Object.hasOwn(names, key) ? key : 'overview';
}

function button(label, iconName, options = {}) {
  const {className = 'secondary', action, href, disabled = false, attributes = ''} = options;
  const inside = (iconName ? icon(iconName) : '') + esc(label);
  if (href) return '<a class="button ' + className + '" href="' + esc(href) + '" ' + attributes + '>' + inside + '</a>';
  return '<button type="button" class="button ' + className + '" ' + (action ? 'data-action="' + action + '"' : '') + ' ' +
    attributes + (disabled ? ' disabled' : '') + '>' + inside + '</button>';
}

function request(action, fields = {}, title = '') {
  const id = ++requestId;
  if (title) {
    state.activity = {id, title};
    render();
  }
  worker.postMessage({action, id, ...fields});
  return id;
}

function announce(message, error = false) {
  const status = document.querySelector('#status');
  clearTimeout(toastTimer);
  status.className = 'status-toast visible' + (error ? ' error' : '');
  status.innerHTML = icon(error ? 'alert' : 'check') + '<span>' + esc(message) + '</span>';
  toastTimer = setTimeout(() => { status.className = 'status-toast'; }, error ? 8500 : 3900);
}

function sendHub(type, fields = {}) {
  window.postMessage({channel: hubChannel, direction: 'site', type, ...fields}, location.origin);
}

function hubConnectionLabel() {
  if (!hub.connected) return 'Cần bộ kết nối Chrome / Edge';
  return hubReady() ? 'Bộ kết nối sẵn sàng' : 'Cần cập nhật bộ kết nối Hub';
}

function finishHub() {
  const job = hub.job;
  if (job) clearTimeout(job.timer);
  if (state.activity?.id === job?.id) state.activity = null;
  hub.job = null;
  return job;
}

function failHub(message) {
  const job = finishHub();
  if (job) sendHub('cancel', {id: job.id});
  if (!hub.connected) hub.setupOpen = true;
  render();
  announce(message, true);
}

function setHubTimeout(job) {
  clearTimeout(job.timer);
  job.timer = setTimeout(() => {
    if (hub.job !== job) return;
    failHub(job.started ? 'Hub phản hồi quá chậm. Kiểm tra phiên đăng nhập rồi nạp lại.' :
      'Cài bộ kết nối trong Nguồn dữ liệu rồi tải lại ZHN.');
  }, job.started ? 42000 : 2200);
}

function pullHub() {
  if (state.activity) return;
  const {period, bu} = state.data.settings;
  let scope;
  try { scope = hubScope(period, bu); } catch (error) { announce(error.message, true); return; }
  const job = {id: crypto.randomUUID(), scope, batches: new Map(), started: false};
  hub.job = job;
  state.activity = {id: job.id, title: 'Đang mở kết nối Hub…'};
  render();
  setHubTimeout(job);
  sendHub('pull', {id: job.id, period, bu});
}

function acceptHubPage(job, data) {
  const {report, region, page, pages, total, rows} = data;
  const key = report + '|' + region;
  const batch = job.batches.get(key) ?? {report, region, total, pages, page: 0, rows: []};
  const expected = Math.min(hubPageSize, total - (page - 1) * hubPageSize);
  if (!Object.hasOwn(hubReports, report) || !job.scope.regions.includes(region) ||
      !Number.isSafeInteger(total) || total < 0 || pages !== Math.max(1, Math.ceil(total / hubPageSize)) ||
      page !== batch.page + 1 || page > pages || total !== batch.total || pages !== batch.pages ||
      !Array.isArray(rows) || rows.length !== expected || rows.some(row => !isHubReportRow(report, row))) {
    throw Error('Kết nối Hub trả sai thứ tự trang hoặc phạm vi báo cáo. Hãy nạp lại.');
  }
  batch.rows.push(...rows);
  batch.page = page;
  job.batches.set(key, batch);
}

window.addEventListener('message', event => {
  if (event.source !== window || event.origin !== location.origin) return;
  const data = event.data;
  if (data?.channel !== hubChannel || data.direction !== 'bridge') return;
  if (data.type === 'ready') {
    hub.connected = true;
    hub.reconciliation = data.reconciliationDetailVersion === reconciliationDetailVersion && data.reconciliationPageProbe === true;
    hub.ctbVnDesc1 = data.ctbVnDesc1 === true;
    hub.crL06 = data.crL06 === true;
    const status = document.querySelector('#hub-connection');
    if (status) {
      status.textContent = hubConnectionLabel();
      status.classList.toggle('ready', hubReady());
    }
    return;
  }
  const job = hub.job;
  if (!job || job.id !== data.id) return;
  if (data.type === 'error') { failHub(String(data.message || 'Không đọc được báo cáo Hub.')); return; }
  if (data.type === 'opening') {
    job.opening = data.opening;
    job.openingError = data.message;
    return;
  }
  if (data.type === 'done') {
    const reports = [...job.batches.values()];
    if (reports.length !== job.scope.regions.length * Object.keys(hubReports).length ||
        reports.some(batch => batch.page !== batch.pages || batch.rows.length !== batch.total)) {
      failHub('Phiên nạp Hub thiếu báo cáo hoặc còn trang chưa nhận. Hãy nạp lại.');
      return;
    }
    finishHub();
    const notices = [job.openingError,
      !hub.reconciliation && 'Cập nhật bộ kết nối để tự nhận tổng số dòng Reconciliation Report.',
      !hub.ctbVnDesc1 && 'Cập nhật bộ kết nối rồi nạp lại để lấy VN_DESC1 từ CTB.',
      !hub.crL06 && 'Cập nhật bộ kết nối rồi nạp lại để lấy L06 từ CR01.'].filter(Boolean);
    request('sync-hub', {period: job.scope.period, bu: job.scope.bu, reports, opening: job.opening,
      openingError: notices.join(' ')},
    'Đang cập nhật dữ liệu và tính đối soát…');
    return;
  }
  if (!['started', 'progress', 'page'].includes(data.type)) return;
  job.started = true;
  try { if (data.type === 'page') acceptHubPage(job, data); } catch (error) { failHub(error.message); return; }
  const title = data.type === 'started' ? 'Đang kết nối với phiên Hub…' :
    'Đang đọc ' + data.report + ' ' + data.region + (data.type === 'page' ? ' · Trang ' + data.page + '/' + data.pages : '') + '…';
  state.activity.title = title;
  const progress = document.querySelector('#import-progress');
  if (progress) progress.textContent = title;
  setHubTimeout(job);
});

worker.onmessage = ({data}) => {
  if (data.type === 'progress') {
    if (state.activity?.id === data.id) {
      const progress = document.querySelector('#import-progress');
      if (progress) progress.textContent = 'Đang đọc sheet ' + data.sheet + '…';
    }
    return;
  }
  if (data.type === 'detail') {
    if (data.id === state.drawerId && drawer.open && data.row) renderDetail(data.row);
    return;
  }
  if (data.type === 'source-page') {
    const page = sourcePages.get(data.key);
    if (page?.id === data.id && page.page === data.page) {
      page.rows = data.rows;
      updateSourceTable(data.key);
    }
    return;
  }
  if (state.activity?.id === data.id) state.activity = null;
  if (data.type === 'export-xlsx') {
    render();
    downloadWorkbook(data.name, data.blob);
    return;
  }
  if (data.type === 'error') {
    announce(data.message, true);
    if (!state.data) content.innerHTML = '<div class="panel empty"><strong>Không mở được trang đối soát</strong><p>' +
      esc(data.message) + '</p>' + button('Thử lại', null, {action: 'reload'}) + '</div>';
    else render();
    return;
  }
  state.data = data;
  sourcePages.clear();
  render();
  if (data.feedback) announce(data.feedback);
};

worker.onerror = () => {
  if (!state.data) content.innerHTML = '<div class="panel empty"><strong>Không khởi động được bộ tính</strong><p>Tải lại trang để thử lại.</p>' +
    button('Tải lại', null, {action: 'reload'}) + '</div>';
  else announce('Bộ tính gặp lỗi. Tải lại trang để mở dữ liệu đã lưu.', true);
};

function summary() {
  return state.centers.size ? totalRows(scopedSummaries()) : state.data.result.total;
}

const inCenterScope = row => !state.centers.size || state.centers.has(row.center);
const scopedRows = () => state.data.result.rows.filter(inCenterScope);
const scopedSummaries = () => state.data.result.summaries.filter(inCenterScope);
const scopedFinalRows = () => state.data.result.final.rows.filter(inCenterScope);
const centerChoices = () => view() === 'final' ? state.data.result.final.rows : state.data.result.summaries;
const openingSnapshot = () => state.data.sources.hubOpening?.find(item => item.meta.period === state.data.settings.period);

function sectionTitle(title, sub, actions = '', className = '') {
  return '<section class="page-heading' + (className ? ' ' + className : '') + '"><div><h1>' + title + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') +
    '</div>' + (actions ? '<div class="button-row">' + actions + '</div>' : '') + '</section>';
}

function controls(includeCenter = true) {
  const {settings, sources, periods} = state.data;
  const disabled = state.activity ? ' disabled' : '';
  const periodOptions = periods.map(period => '<option value="' + esc(period) + '"></option>').join('');
  return '<div class="filters" aria-label="Phạm vi đối soát">' +
    '<label class="filter">' + glyph('calendar') + 'Kỳ kế toán <input id="period" type="month" value="' +
    esc(settings.period) + '" min="2000-01" max="2199-12" list="known-periods"' + disabled + '></label><datalist id="known-periods">' + periodOptions + '</datalist>' +
    '<label class="filter">' + glyph('layers') + 'BU <select id="bu"' + disabled + '>' +
    Object.entries({ALL: 'Tất cả BU', AHN: 'AHN', ATH: 'ATH'}).map(([key, text]) => '<option value="' + key + '"' +
      (settings.bu === key ? ' selected' : '') + '>' + text + '</option>').join('') + '</select></label>' +
    (includeCenter ? centerFilter() : '') +
    (sources.roster && view() !== 'final' ? '<label class="roster-filter"><input type="checkbox" id="roster"' +
      (settings.useRoster ? ' checked' : '') + disabled + '>Theo danh sách Final của sổ nguồn</label>' : '') + '</div>';
}

function ctbDateControls(settings, busy) {
  const range = ctbRangeFor(settings);
  const {fromDate, toDate} = range ?? monthRange(settings.period);
  const disabled = busy ? ' disabled' : '';
  const field = (label, name, value) => '<label class="filter">' + label +
    ' <input type="date" name="' + name + '" value="' + esc(value) + '" min="1900-01-01" max="2199-12-31" required' + disabled + '></label>';
  return '<form id="ctb-range" class="ctb-range" aria-label="Lọc ngày Cash to Bank">' +
    field('CTB từ ngày', 'fromDate', fromDate) + field('CTB đến ngày', 'toDate', toDate) +
    '<div class="button-row"><button type="submit" class="button secondary"' + disabled + '>Lọc CTB</button>' +
    (range ? button('Cả kỳ CTB', null, {action: 'clear-ctb-range', className: 'ghost', disabled: busy}) : '') + '</div></form>';
}

function centerFilter() {
  const label = state.centers.size > 1 ? fmt(state.centers.size) + ' trung tâm' :
    [...state.centers][0] ?? 'Tất cả trung tâm';
  const choices = centerChoices().map(({center}) =>
    '<label><input type="checkbox" name="centers" value="' + esc(center) + '"' +
    (state.centers.has(center) ? ' checked' : '') + '>' + esc(center) + '</label>').join('');
  return '<div class="filter center-filter">' + glyph('pin') + '<span id="center-label">L07</span>' +
    '<details class="center-picker"><summary id="center" aria-labelledby="center-label center-selection"><span id="center-selection">' +
    esc(label) + '</span></summary><form id="center-form" class="center-options">' +
    '<fieldset aria-labelledby="center-label">' + (choices || '<p>Chưa có trung tâm</p>') + '</fieldset>' +
    '<div class="button-row">' + button('Bỏ lọc', null, {action: 'clear-centers', className: 'ghost'}) +
    '<button type="submit" class="button primary">Áp dụng</button></div></form></details></div>';
}

function filterCenters(centers) {
  state.centers = new Set(centers);
  state.page = 1;
  state.transitPage = 1;
  render();
  document.querySelector('#center')?.focus();
}

function coverageNote() {
  const {result, storageOkay} = state.data;
  const final = view() === 'final';
  const coverage = final ? result.final.coverage : result.coverage;
  const hasSupportingSources = coverage.cr || openingSnapshot();
  const messages = [];
  if (coverage.pml && !coverage.glCtb) messages.push('RUN112 chưa có Nợ 112 CTB trong phạm vi kỳ. Chênh lệch CTB đang chờ dữ liệu GL.');
  if (final && coverage.crIncomplete) messages.push('Một số hóa đơn CR01 chưa xác định được vế Có 338702. Kiểm tra mã tài khoản và L06, hoặc nạp lại với bộ kết nối mới.');
  if (final && coverage.cr && scopedFinalRows().some(row => row.hub338 !== null && row.period113 === null)) {
    messages.push('Cột CRM + RETAIL − 113 cần Nợ 113 cuối kỳ từ hồ sơ tiền đang chuyển hoặc JN cuối kỳ đã cấu hình.');
  }
  if (!coverage.pml && !coverage.gl && !hasSupportingSources) messages.push('Chưa có dòng nguồn cho kỳ và phạm vi đã chọn.');
  if (!storageOkay) messages.push('Trình duyệt chưa lưu được dữ liệu. Phiên đang mở vẫn tính được.');
  if (!messages.length) return '';
  return '<div class="control-note" role="status">' + icon('alert') + '<span>' + esc(messages.join(' ')) + '</span></div>';
}

function activityNote() {
  return state.activity ? '<div class="control-note" role="status"><span class="spinner"></span><span id="import-progress">' +
    esc(state.activity.title) + '</span></div>' : '';
}

function metric(label, value, note, iconName, tint, monetary = true) {
  const display = value == null ? '—' : monetary ? money(value) : fmt(value);
  return '<article class="kpi"><div class="kpi-head">' + glyph(iconName, 'kpi-icon ' + tint) + esc(label) +
    '</div><div class="kpi-value' + (value < 0 ? ' negative' : '') + '">' + display +
    (monetary && value != null ? '<small>₫</small>' : '') + '</div><p class="kpi-note">' + esc(note) + '</p></article>';
}

function badge(status, label = '') {
  const item = statuses[status] || statuses.pending;
  return '<span class="pill ' + item.tone + '">' + esc(label || item.text) + '</span>';
}

function currencyCell(value) {
  return '<td class="money' + (value == null ? ' null' : value < 0 ? ' negative' : '') + '">' + money(value) + '</td>';
}

const refButton = (row, text = refOf(row)) => '<button type="button" class="ref-button mono" data-row="' + esc(row.id) + '">' + esc(text) + '</button>';
const segments = (options, selected, action) => Object.entries(options).map(([key, text]) =>
  '<button type="button" class="segment" data-action="' + action + '" data-value="' + key +
  '" aria-pressed="' + String(key === selected) + '">' + esc(text) + '</button>').join('');

function miniSources() {
  const sources = {...state.data.sources, hubOpening: openingSnapshot()};
  const rows = Object.entries(sourceTypes).map(([key, source]) => {
    const item = sources[key];
    const rowsCount = key === 'hubOpening' ? item?.meta.count : item?.count;
    const detail = item ? fmt(rowsCount) + ' dòng đã nạp' : key === 'gl' ? 'Chờ nạp tệp' : 'Chờ nạp từ Hub';
    return '<div class="source-mini">' + glyph(source.icon, 'source-icon ' + source.shade) + '<span><strong>' + source.name +
      '</strong><small>' + detail + '</small></span>' +
      '<span class="source-state' + (item ? '' : ' wait') + '" aria-label="' + (item ? 'Đã nạp' : 'Chưa nạp') + '">' + icon(item ? 'check' : 'circle') + '</span></div>';
  }).join('');
  const count = Object.keys(sourceTypes).filter(key => sources[key]).length;
  return '<section class="panel"><header class="panel-heading"><h2>Nguồn dữ liệu</h2><span class="count-chip">' +
    count + ' / ' + Object.keys(sourceTypes).length + ' nguồn</span></header><div class="source-list">' + rows +
    button('Quản lý nguồn', 'arrow', {href: '#sources'}) + '</div></section>';
}

function miniAccounts(totals) {
  const rows = [['131 phát sinh ròng', totals.net131], ['Có 338702 trên GL', totals.gl338], ['113 phát sinh ròng', totals.net113]];
  return '<section class="panel"><header class="panel-heading"><h2>Sổ GL theo tài khoản</h2></header><div class="account-list">' +
    rows.map(([label, value]) => '<div class="account-line"><span>' + label + '</span><strong>' + money(value) +
      (value == null ? '' : ' ₫') + '</strong></div>').join('') + '</div></section>';
}

function queuePanel(rows) {
  const issues = rows.filter(attention);
  const selected = state.overviewFilter === 'review' ? issues : issues.filter(row => row.status === state.overviewFilter);
  const list = selected.slice(0, 6);
  const body = list.length ? '<div class="table-scroll" tabindex="0" aria-label="Bảng chứng từ cần kiểm"><table class="overview-table"><thead><tr><th scope="col">Mã chứng từ</th><th scope="col">Trung tâm</th><th scope="col" class="money">PML (₫)</th><th scope="col" class="money">Chênh 112 (₫)</th><th scope="col">Trạng thái</th></tr></thead><tbody>' +
    list.map(row => '<tr><td>' + refButton(row) + '<small>' + (row.date ? date(row.date) : row.invoiceDate ? date(row.invoiceDate) : '—') +
      '</small></td><td class="mono">' + esc(row.center) + '</td>' + currencyCell(row.pmlAmount) + currencyCell(row.delta112) +
      '<td>' + badge(row.status) + '</td></tr>').join('') + '</tbody></table></div>' :
    '<div class="empty"><strong>' + (rows.length ? 'Không có chứng từ ở trạng thái này' : 'Chưa có chứng từ trong kỳ') + '</strong><p>' +
    (rows.length ? 'Đổi bộ lọc để xem chứng từ khác.' : 'Nạp nguồn hoặc chọn kỳ có dữ liệu.') + '</p></div>';
  return '<section class="panel"><header class="panel-heading"><div><h2>Chứng từ cần kiểm</h2><p>Tra cứu theo mã BR và hóa đơn</p></div>' +
    '<span class="count-chip">' + fmt(issues.length) + ' chứng từ</span></header><div class="overview-tabs" aria-label="Lọc chứng từ">' +
    segments(overviewTabs, state.overviewFilter, 'overview-filter') + '</div>' + body + '<footer class="panel-footer"><span>Hiển thị ' +
    fmt(list.length) + ' / ' + fmt(selected.length) + ' chứng từ</span>' +
    button('Mở CHECK', 'arrow', {className: 'ghost', action: 'open-check'}) + '</footer></section>';
}

function renderOverview() {
  const total = summary();
  const rows = scopedRows();
  const missing = rows.filter(row => row.status === 'missing-invoice').length;
  const scopeLabel = state.centers.size === 1 ? state.centers.values().next().value : fmt(scopedSummaries().length) + ' trung tâm';
  const {coverage} = state.data.result;
  return controls() + activityNote() + coverageNote() +
    '<section class="summary-band" aria-labelledby="summary-title"><div class="section-heading"><h1 id="summary-title">Tổng quan kỳ</h1><span class="caption">' +
    esc(scopeLabel) + '</span></div>' +
    '<div class="kpis">' +
    metric('CTB học phí trên Hub', total.hubCtb, 'PML · BASE_AMOUNT', 'wallet', '') +
    metric('Nợ 112 CTB trên GL', total.glCtb, coverage.glCtb ? 'RUN112 · CTB học phí' : 'Chờ CTB trên RUN112', 'bank', 'blue') +
    metric('Chênh lệch CTB', total.ctbDelta, 'RUN112 − PML', 'diff', total.ctbDelta ? 'red' : 'blue') +
    metric('BR thiếu mã hóa đơn', coverage.pml || coverage.glReceipt ? missing : null, 'Tra VN_DESC2 và CR01', 'alert', 'amber', false) +
    '</div></section><div class="overview-grid">' + queuePanel(rows) + '<div class="overview-side">' + miniSources() + miniAccounts(total) + '</div></div>';
}

function matchesCheck(row) {
  if (state.filter === 'review' && !attention(row)) return false;
  if (!['review', 'all'].includes(state.filter) && row.status !== state.filter) return false;
  if (!state.query) return true;
  return [row.center, row.pmlRef, row.glRef, row.pmlInvoice, row.glInvoice, row.crInvoice, row.invoiceNo, row.creditAccount,
    row.debitAccount, row.sourceHint, row.notes].some(value => String(value ?? '').toLowerCase().includes(state.query)) ||
    matchesPosting(row, state.query);
}

const checkRows = () => scopedRows().filter(matchesCheck);
const pageSize = 20;

function matchesPosting(row, query) {
  const matches = value => String(value ?? '').toLowerCase().includes(query);
  return matches(row.ctbDescription?.mainDesc) || matches(row.ctbDescription?.vnDesc1) ||
    row.glPostings?.some(({account, jn, mainDesc, vnDesc1}) => [account, jn, mainDesc, vnDesc1].some(matches));
}

const postingColumns = [
  {label: 'Vế', value: (_, line) => line && (line.side === 'D' ? 'Nợ' : 'Có'), posting: true},
  {label: 'Account Code (GL)', value: (_, line) => line?.account, posting: true},
  {label: 'Description (MAIN_DESC)', value: (row, line) => (line ?? row.ctbDescription)?.mainDesc, kind: 'text', width: 34, posting: true},
  {label: 'VN_DESC1 (CTB)', value: (row, line) => (line ?? row.ctbDescription)?.vnDesc1, kind: 'text', width: 30, posting: true},
  {label: 'Transaction Date (GL)', value: (_, line) => line?.date, kind: 'date', posting: true},
  {label: 'Base Amount (GL)', value: (_, line) => line?.value, kind: 'money', posting: true}
];

function postingSource(line, column) {
  if (column.posting && line?.jn && column.kind !== 'text') {
    return ['RUN112', 'JN ' + line.jn, line.line && 'JLN ' + line.line].filter(Boolean).join(' · ');
  }
}

function postingTableRows(records, columns, renderCell) {
  return records.flatMap(record => {
    const postings = record.glPostings?.length ? record.glPostings : [null];
    return postings.map((line, index) => columns.map(column => {
      if (!column.posting && index) return null;
      const span = column.posting ? 1 : postings.length;
      return renderCell(column, record, column.value(record, line), span, postingSource(line, column));
    }));
  });
}

function tableValue(value, kind) {
  if (kind === 'money') return money(value);
  if (kind === 'date') return date(value);
  return value === '' || value == null ? '—' : value;
}

function tableCell(column, row, value, span = 1, source = '') {
  const kind = column.kind ?? '';
  const cell = column.html ? column.html(row, value) : esc(tableValue(value, kind));
  const hint = source ? ' tabindex="0" data-cell-source="' + esc(source) + '"' : '';
  return '<td' + (kind ? ' class="' + kind + '"' : '') + hint + (span > 1 ? ' rowspan="' + span + '"' : '') + '>' + cell + '</td>';
}

const column = (label, key, kind, html) => ({label, value: row => row[key], kind, html});
const columnHeadings = columns => columns.map(({label}) => '<th scope="col">' + esc(label) + '</th>').join('');
const tableRowsHtml = rows => rows.map(cells => '<tr>' + cells.join('') + '</tr>').join('');

const checkDetailColumns = [
  column('L07', 'center', 'mono'), {label: 'Trạng thái', value: row => checkLabel(row.status)},
  column('BR PML', 'pmlRef', 'mono'),
  column('VN_DESC2', 'pmlInvoice', 'mono'),
  column('BR RUN112', 'glRef', 'mono'),
  column('Hóa đơn RUN112', 'glInvoice', 'mono'),
  column('Chênh 112 (₫)', 'delta112', 'money'), column('131 còn lại (₫)', 'delta131', 'money'),
  column('Có 338801 khi thu (₫)', 'gl801', 'money'), column('Nợ 338801 điều chỉnh (₫)', 'debit801', 'money'),
  column('Có 338801 hóa đơn (₫)', 'invoice801', 'money'), ...postingColumns,
  {label: 'Ghi chú', width: 56, value: row => row.notes},
  {label: 'Dòng nguồn / JN', width: 42, value: row => row.sourceHint}
];

const checkLabels = {
  mismatch: 'Lệch số liệu', 'missing-invoice': 'Thiếu mã hóa đơn', 'gl-invoice-missing': 'Thiếu hóa đơn trên GL',
  mapping: 'Cần kiểm liên kết', transfer: 'Hóa đơn kỳ trước', 'prior-cash': 'Đã điều chỉnh tiền thu kỳ trước',
  'prior-cash-review': 'Cần kiểm thu kỳ trước', 'cash-on-hold': 'Thu chờ hóa đơn', 'invoice-only': 'Hóa đơn chưa ghép BR'
};
const checkLabel = status => checkLabels[status] ?? statuses[status].text;

const checkTypes = {
  br: {label: 'Thu tiền', date: 'date', hub: ['pmlAmount', 'Tiền thu PML'], gl: ['gl112', 'Nợ 112 RUN112']},
  invoice: {label: 'Hóa đơn', date: 'invoiceDate', hub: ['hubInvoiceGross', 'Tổng hóa đơn CR01'], gl: ['invoiceDebit', 'Nợ 131 RUN112']},
  'prior-cash': {label: 'Điều chỉnh', date: 'date', hub: ['hubInvoiceGross', 'Tổng hóa đơn CR01'], gl: ['debit801', 'Nợ 338801 RUN112']}
};

function checkDisplay(row) {
  const type = checkTypes[row.id.split('|', 1)[0]];
  const reference = type === checkTypes.invoice && row.invoiceNo ? 'HĐ ' + row.invoiceNo : refOf(row).split(' / ')[0];
  const day = row[type.date] ? date(row[type.date]) : '';
  const invoice = type !== checkTypes.invoice && row.invoiceNo ? 'HĐ ' + row.invoiceNo : '';
  const hub = row[type.hub[0]] ?? null;
  const gl = row[type.gl[0]] ?? null;
  const delta = hub === null || gl === null ? null : gl - hub;
  let issue = '';
  if (row.status === 'mismatch' && !delta) {
    if (row.deltaInvoice || row.invoiceAccountIssue) issue = 'Kiểm bút toán hóa đơn';
    else if (row.hubInvoiceGross != null && row.invoiceDebit != null && row.hubInvoiceGross !== row.invoiceDebit) issue = 'Kiểm tổng tiền hóa đơn';
    else issue = 'Kiểm bút toán thu tiền';
  }
  return {id: row.id, center: row.center, status: row.status, reference, type,
    metadata: [type.label, day, invoice].filter(Boolean).join(' · '), hub, gl, delta, issue};
}

const checkMoney = (label, key, highlight = false) => ({
  label, kind: 'money', value: row => row[key],
  html: (_, value) => '<span class="check-mobile-label" aria-hidden="true">' + label + '</span><span class="' +
    (value == null || (highlight && value === 0) ? 'null' : highlight ? 'check-difference' : '') + '">' + money(value) + '</span>'
});

const checkColumns = [
  {label: 'Chứng từ', kind: 'check-document', width: 33, value: row => row.reference + '\n' + row.metadata,
    html: row => '<button type="button" class="ref-button mono" data-row="' + esc(row.id) + '" aria-haspopup="dialog">' +
      '<span>' + esc(row.reference) + '</span>' + icon('right') + '</button><small>' + esc(row.metadata) + '</small>'},
  column('Trung tâm', 'center', 'check-center'),
  {label: 'Kết quả', kind: 'check-result', width: 32,
    value: row => [checkLabel(row.status), row.issue].filter(Boolean).join('\n'),
    html: row => badge(row.status, checkLabel(row.status)) + (row.issue ? '<small>' + esc(row.issue) + '</small>' : '')},
  checkMoney('Hub (₫)', 'hub'), checkMoney('GL (₫)', 'gl'), checkMoney('Chênh GL − Hub (₫)', 'delta', true)
];

function checkList() {
  const list = checkRows();
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  state.page = Math.max(1, Math.min(pages, state.page));
  const offset = (state.page - 1) * pageSize;
  const rows = list.slice(offset, offset + pageSize);
  const data = rows.length ? '<div class="table-scroll" tabindex="0" aria-label="Bảng kết quả đối soát"><table class="check-summary" role="table">' +
    '<thead role="rowgroup"><tr role="row">' + columnHeadings(checkColumns) + '</tr></thead><tbody role="rowgroup">' +
    rows.map(row => {
      const item = checkDisplay(row);
      return '<tr role="row">' + checkColumns.map(col => tableCell(col, item, col.value(item))).join('') + '</tr>';
    }).join('') + '</tbody></table></div>' :
    '<div class="empty"><strong>Không tìm thấy chứng từ</strong><p>Đổi từ khóa, trạng thái hoặc phạm vi đối soát.</p></div>';
  return data + '<footer class="panel-footer"><span>' + (rows.length ? fmt(offset + 1) + '–' + fmt(offset + rows.length) + ' / ' : '') +
    fmt(list.length) + ' chứng từ</span><div class="pagination"><button type="button" class="icon-button" data-action="prev" aria-label="Trang trước"' +
    (state.page <= 1 ? ' disabled' : '') + '>' + icon('left') + '</button><span>Trang ' + state.page + ' / ' + pages +
    '</span><button type="button" class="icon-button" data-action="next" aria-label="Trang sau"' +
    (state.page >= pages ? ' disabled' : '') + '>' + icon('right') + '</button></div></footer>';
}

function renderCheck() {
  const options = {review: 'Cần kiểm', all: 'Tất cả trạng thái', ...Object.fromEntries(Object.keys(statuses).map(key => [key, checkLabel(key)]))};
  return sectionTitle('CHECK', 'Bấm mã chứng từ để xem bút toán và dòng nguồn.',
    button('Xuất Excel CHECK', 'download', {action: 'export-check', disabled: Boolean(state.activity) || !checkRows().length}), 'check-heading') +
    controls() + activityNote() + coverageNote() + '<section class="panel"><div class="check-tools">' +
    '<input id="check-search" type="search" aria-label="Tìm chứng từ" placeholder="Tìm BR, hóa đơn, L07 hoặc JN" value="' + esc(state.query) + '">' +
    '<label>Trạng thái <select id="check-filter">' + Object.entries(options).map(([key, label]) => '<option value="' + key +
      '"' + (key === state.filter ? ' selected' : '') + '>' + esc(label) + '</option>').join('') + '</select></label></div>' +
    '<div id="check-list">' + checkList() + '</div></section>';
}

function numberedFinalGroups() {
  const groups = state.data.result.final.transit.hubRecords ?
    finalGroups.map(group => group.columns[0][0] === 'transitOpening' ? hubTransitGroup : group) : finalGroups;
  const range = ctbRangeFor(state.data.settings);
  let number = 2;
  return groups.map((group, index) => ({...group,
    label: index === 0 && range ? group.label + ' · ' + date(range.fromDate) + ' – ' + date(range.toDate) : group.label,
    columns: group.columns.map(column => [...column, number++])
  }));
}

function openingReportLink() {
  return button('Mở báo cáo kỳ trước', 'external', {className: 'ghost', href: reconciliationUrl(state.data.settings.period),
    attributes: 'target="_blank" rel="noopener noreferrer"'});
}

const transitStatuses = {
  all: 'Tất cả trạng thái', mismatch: 'Lệch PML và GL', matched: 'Khớp',
  'hub-only': 'Chưa thấy Nợ 112', mapping: 'Kiểm kỳ hóa đơn', pending: 'Chờ dữ liệu'
};

const hubTransitStatuses = {
  all: 'Tất cả trạng thái', unreceived: 'Chưa về · ngày trống',
  received: 'Đã về kỳ này', later: 'Về kỳ sau', 'date-issue': 'Kiểm ngày giao dịch'
};
const ctbLookupStatuses = {
  matched: 'Khớp hóa đơn và Center', amount: 'Lệch số tiền',
  multiple: 'Cần kiểm BR', missing: 'Chưa thấy CTB', waiting: 'Chờ dữ liệu CTB'
};

function twoLineColumn(label, field, subfield) {
  return {label, value: row => [row[field] || '—', row[subfield]].filter(Boolean).join('\n'),
    html: row => esc(row[field] || '—') + (row[subfield] ? '<small>' + esc(row[subfield]) + '</small>' : '')};
}

const hubTransitColumns = [
  column('Center Hub', 'hubCenter', 'mono'), column('L07 trên CTB', 'ctbCenter', 'mono'),
  twoLineColumn('VAT Invoice No.', 'invoiceNo', 'paymentCode'), column('Invoice date', 'invoiceDate', 'date'),
  column('Transaction date (Hub)', 'transactionDate', 'date'), column('Số tiền', 'value', 'money'),
  {label: 'Trạng thái tiền', value: row => hubTransitStatuses[row.status], html: (row, value) => {
    const tone = row.status === 'received' ? 'green' : row.status === 'unreceived' ? 'amber' : 'blue';
    return '<span class="pill ' + tone + '">' + esc(value) + '</span>';
  }},
  twoLineColumn('BR và VN_DESC2 CTB', 'ctbRef', 'ctbInvoice'),
  {label: 'Tra hóa đơn CTB', kind: 'text', value: row => ctbLookupStatuses[row.ctbStatus] +
    (row.ctbStatus === 'amount' && row.ctbValue != null ? '\nCTB ' + money(row.ctbValue) + ' ₫' : '')},
  ...postingColumns
];
const archiveTransitColumns = [
  column('Trung tâm L07', 'center', 'mono'), column('BR PML', 'pmlRef', 'mono'),
  column('VN_DESC2 PML', 'pmlInvoice', 'mono'), column('BR RUN112', 'glRef', 'mono'),
  column('Ngày thu', 'date', 'date'), column('Ngày HĐ', 'invoiceDate', 'date'),
  column('Tiền PML', 'pmlAmount', 'money'), column('Nợ 112 RUN112', 'gl112', 'money'),
  column('GL − PML', 'difference', 'money'),
  {label: 'Trạng thái', value: row => transitStatuses[row.status], html: (row, value) =>
    '<span class="pill ' + statuses[row.status].tone + '">' + esc(value) + '</span>'},
  ...postingColumns
];

function filteredTransit() {
  const {receipts: legacy, hubRecords} = state.data.result.final.transit;
  const receipts = (hubRecords ?? legacy).filter(inCenterScope).filter(row =>
    (state.transitFilter === 'all' || state.transitFilter === row.status) &&
    (!state.transitQuery || [row.center, row.hubCenter, row.invoiceNo, row.paymentCode, row.ctbCenter, row.ctbRef, row.ctbInvoice,
      row.pmlRef, row.pmlInvoice, row.jn].some(value => value?.toLowerCase().includes(state.transitQuery)) ||
      matchesPosting(row, state.transitQuery)));
  return {receipts, hubRecords, columns: hubRecords ? hubTransitColumns : archiveTransitColumns};
}

function finalTransitList() {
  const {receipts, hubRecords, columns} = filteredTransit();
  const pages = Math.max(1, Math.ceil(receipts.length / pageSize));
  state.transitPage = Math.max(1, Math.min(pages, state.transitPage));
  const offset = (state.transitPage - 1) * pageSize;
  const rows = receipts.slice(offset, offset + pageSize);
  const body = rows.length ? '<div class="table-scroll" tabindex="0" aria-label="Bảng chuyển kỳ cuộn ngang"><table class="check-table final-transit-table"><thead><tr>' +
    columnHeadings(columns) + '</tr></thead><tbody>' + tableRowsHtml(postingTableRows(rows, columns, tableCell)) +
    '</tbody></table></div>' :
    '<div class="empty"><strong>' + (hubRecords ? 'Chưa thấy khoản chuyển kỳ trong phạm vi đã chọn' : 'Chưa thấy BR trong phạm vi đã chọn') + '</strong></div>';
  return body + '<footer class="panel-footer"><span>' + (rows.length ? fmt(offset + 1) + '–' + fmt(offset + rows.length) + ' / ' : '') +
    fmt(receipts.length) + (hubRecords ? ' khoản' : ' BR') + '</span><div class="pagination">' +
    '<button type="button" class="icon-button" data-action="transit-prev" aria-label="Trang BR trước"' +
    (state.transitPage <= 1 ? ' disabled' : '') + '>' + icon('left') + '</button><span>Trang ' + state.transitPage + ' / ' + pages +
    '</span><button type="button" class="icon-button" data-action="transit-next" aria-label="Trang BR sau"' +
    (state.transitPage >= pages ? ' disabled' : '') + '>' + icon('right') + '</button></div></footer>';
}

function finalTransitPanel() {
  const {previous, hubRecords} = state.data.result.final.transit;
  const period = state.data.settings.period;
  const options = hubRecords ? hubTransitStatuses : transitStatuses;
  if (!Object.hasOwn(options, state.transitFilter)) state.transitFilter = 'all';
  return '<section class="panel final-transit"><header class="panel-heading"><div><h2>' +
    (hubRecords ? 'Hóa đơn chuyển kỳ theo Center' : 'BR kỳ này của hóa đơn kỳ trước') + '</h2>' +
    '<p>Hóa đơn kỳ ' + esc(periodLabel(previous)) + ' · Đối chiếu kỳ ' + esc(periodLabel(period)) + '</p></div>' +
    (hubRecords ? openingReportLink() : '') + '</header>' +
    '<div class="check-tools"><input id="transit-search" type="search" aria-label="Tìm khoản chuyển kỳ" placeholder="Tìm Center, L07, hóa đơn hoặc BR" value="' +
    esc(state.transitQuery) + '"><label>Trạng thái <select id="transit-filter">' + Object.entries(options)
      .map(([key, label]) => '<option value="' + key + '"' + (key === state.transitFilter ? ' selected' : '') + '>' + esc(label) + '</option>')
      .join('') + '</select></label></div><div id="transit-list">' + finalTransitList() + '</div></section>';
}

function renderFinal() {
  const rows = scopedFinalRows();
  const totals = totalRows(rows);
  const groupsWithNumbers = numberedFinalGroups();
  const finalColumns = groupsWithNumbers.flatMap(group => group.columns);
  const {source, needsRefresh} = state.data.result.final.transit;
  const sourceNote = source ? '<span>Hồ sơ kỳ trước từ ' + esc(source) + '</span>' :
    '<span>' + (needsRefresh ? 'Nạp lại chi tiết Reconciliation Report bằng bộ kết nối mới' : 'Chờ hồ sơ tiền chuyển kỳ trước') + '</span>';
  const line = (text, className, body) => '<tr><th scope="col" class="center ' + className + '">' + text +
    '</th>' + groupsWithNumbers.map(group => group.columns.map(col => '<th scope="col" class="' + group.shade + ' ' + className +
      '">' + body(col) + '</th>').join('')).join('') + '</tr>';
  const body = rows.length ? '<div class="table-scroll" tabindex="0" aria-label="Bảng Final cuộn ngang"><table class="final-table"><thead>' +
    '<tr><th scope="col" class="center group">L07</th>' + groupsWithNumbers.map(group => '<th scope="colgroup" class="group ' + group.shade +
      '" colspan="' + group.columns.length + '">' + esc(group.label) + '</th>').join('') + '</tr>' +
    line('Mã trung tâm', 'label', col => esc(col[1])) +
    line('(1)', 'index', col => '(' + col[3] + ')') +
    line('Cách tính', 'formula', col => esc(col[2])) + '</thead><tbody>' +
    [totals, ...rows].map((row, index) => '<tr' + (index === 0 ? ' class="total"' : '') + '><td class="center">' +
      (index ? '<button type="button" class="ref-button center-button mono" data-action="center-check" data-value="' +
        esc(row.center) + '">' + esc(row.center) + '</button>' : row.center) + '</td>' +
      finalColumns.map(([key]) => currencyCell(row[key])).join('') + '</tr>').join('') + '</tbody></table></div>' :
    '<div class="empty"><strong>Chưa có số liệu đối soát</strong><p>Chọn kỳ có dữ liệu hoặc nạp nguồn đối soát.</p></div>';
  return sectionTitle('Final', 'Đối chiếu CTB và Có 338702 với RUN112 theo L07.',
    button('Xuất Excel Final', 'download', {action: 'export-final', disabled: Boolean(state.activity) || !rows.length})) +
    controls() + activityNote() + coverageNote() + '<section class="panel">' + body + '<footer class="panel-footer"><span>' + fmt(rows.length) +
    ' trung tâm · Đơn vị tiền đồng</span>' + sourceNote + '</footer></section>' + finalTransitPanel();
}

function sourceCard(key, showFiles) {
  const {sources, mode, settings} = state.data;
  const source = sourceTypes[key];
  const isOpening = key === 'hubOpening';
  const item = isOpening ? openingSnapshot() : sources[key];
  const hasDetails = item?.meta?.detailVersion === reconciliationDetailVersion;
  const openingTotal = isOpening && hasDetails ? totalRows(state.data.result.final.rows).transitOpening : null;
  const busy = Boolean(state.activity);
  const snapshots = (item?.meta?.hubScopes ?? []).filter(entry => entry.period === settings.period &&
    (settings.bu === 'ALL' || entry.region === settings.bu));
  const issues = (item?.meta?.skipped ?? 0) + (item?.meta?.missingPeriod ?? 0);
  const sourceInfo = isOpening && item && !hasDetails ? '<p>Nạp lại chi tiết Reconciliation Report bằng bộ kết nối mới.</p>' :
    isOpening && item ? '<strong>' + fmt(item.meta.count) + ' dòng chuyển kỳ</strong><p>' +
    esc(periodLabel(item.meta.reportPeriod)) + ' · ' + fmt(item.meta.sourceCount) + ' dòng báo cáo</p>' +
    (openingTotal == null ? '' : '<p>Tiền chuyển kỳ trước · <strong>' + money(openingTotal) + ' ₫</strong></p>') :
    snapshots.length ? '<strong>' + esc(snapshots.map(entry => entry.region + ' · ' + fmt(entry.count) + ' dòng').join(' / ')) +
    '</strong><p>Đã nạp từ Hub lúc ' + esc(new Intl.DateTimeFormat('vi-VN', {dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Bangkok'}).format(
      new Date(snapshots.map(entry => entry.at).sort().at(-1)))) + '</p>' : item ? '<strong>' + esc(item.fileName) + '</strong><p>' + fmt(item.count) +
    ' dòng đã lưu · ' + esc(item.sheet) + '</p>' : '<p>Chưa có dữ liệu</p>';
  return '<article class="source-card"><div class="source-card-head">' + glyph(source.icon, 'source-icon ' + source.shade) +
    '<strong>' + source.name + '</strong></div><p>' + source.desc + '</p><div class="source-meta">' + sourceInfo +
    (issues ? '<p>' + fmt(issues) + ' dòng cần kiểm tra số tiền hoặc kỳ.</p>' : '') + '</div>' +
    (key === 'pml' && !showFiles ? ctbDateControls(settings, busy) : '') +
    (isOpening ? '<div class="button-row">' + openingReportLink() + '</div>' : '') +
    (showFiles ? '<div class="button-row">' +
      button(item && mode === 'local' ? 'Thay tệp' : 'Chọn tệp', 'upload', {action: 'file', disabled: busy, attributes: 'data-slot="' + key + '"'}) +
      (item && mode === 'local' ? button('Gỡ nguồn', null, {className: 'ghost', action: 'remove', disabled: busy, attributes: 'data-slot="' + key + '"'}) : '') +
      '</div>' : '') + '</article>';
}

const sourcePageSize = 40;

function updateSourceTable(key) {
  const details = document.querySelector('[data-source-table="' + key + '"]');
  const table = state.data.hubTables.find(item => item.key === key);
  const page = sourcePages.get(key);
  if (!details?.open || !table || !page) return;
  const current = details.querySelector('.hub-table-body') ?? details.appendChild(document.createElement('div'));
  current.className = 'hub-table-body';
  if (!page.rows) {
    current.innerHTML = '<p class="loading">Đang đọc bảng…</p>';
    return;
  }
  if (!table.count) {
    current.innerHTML = '<p class="empty">Không có dòng trong phạm vi đang chọn.</p>';
    return;
  }
  const pages = Math.ceil(table.count / sourcePageSize);
  current.innerHTML = '<div class="table-scroll" tabindex="0" aria-label="' + esc(table.name) + '"><table class="check-table hub-data-table"><thead><tr>' +
    columnHeadings(table.columns) + '</tr></thead><tbody>' + tableRowsHtml(page.rows.map(values =>
      values.map((value, index) => tableCell(table.columns[index], null, value)))) +
    '</tbody></table></div><footer class="panel-footer"><span>' + fmt((page.page - 1) * sourcePageSize + 1) + '–' +
    fmt(Math.min(page.page * sourcePageSize, table.count)) + ' / ' + fmt(table.count) + ' dòng</span><div class="button-row">' +
    button('Trang trước', 'left', {action: 'hub-prev', attributes: 'data-slot="' + key + '"', disabled: page.page === 1}) +
    button('Trang sau', 'right', {action: 'hub-next', attributes: 'data-slot="' + key + '"', disabled: page.page === pages}) + '</div></footer>';
}

function loadSourcePage(key, page = 1) {
  const id = request('source-page', {key, page, pageSize: sourcePageSize});
  sourcePages.set(key, {id, page});
  updateSourceTable(key);
}

function renderSources() {
  const {sources, mode, settings} = state.data;
  const busy = Boolean(state.activity);
  const supporting = ['opening', 'closing', 'balance', 'jv', 'roster'].flatMap(key => sources[key] ? [sources[key]].flat() : []);
  const resume = state.canResume && mode === 'demo' ? button('Mở lại dữ liệu đã nạp', null, {action: 'resume', disabled: busy}) : '';
  const secondary = mode === 'local' ? button('Xem dữ liệu mẫu', null, {action: 'demo', disabled: busy}) : resume;
  const hubRegions = settings.bu === 'ALL' ? ['AHN', 'ATH'] : [settings.bu];
  const hubPreviews = state.data.hubTables.map(({key, name}) => '<details class="hub-data" data-source-table="' + key +
    '"><summary>Xem bảng ' + esc(name) + '</summary></details>').join('');
  return sectionTitle('Nguồn dữ liệu', 'Nạp báo cáo Hub và sổ GL theo kỳ đối soát.', secondary) + controls(false) +
    activityNote() + '<div class="source-layout"><section class="panel hub-panel"><header class="panel-heading"><div><h2>Nạp trực tiếp từ Hub</h2>' +
    '<p>Kỳ đối soát ' + esc(periodLabel(settings.period)) + ' · ' + esc(hubRegions.join(' + ')) + '</p></div>' +
    '<span id="hub-connection" class="hub-connection' + (hubReady() ? ' ready' : '') + '" role="status">' +
    hubConnectionLabel() + '</span></header>' +
    '<div class="hub-actions button-row">' + button('Nạp từ Hub', 'download', {className: 'primary', action: 'pull-hub', disabled: busy}) +
    button('Mở Hub', 'external', {href: hubViewUrl(settings.period, hubRegions[0], 'CashToBank', ctbRangeFor(settings)), attributes: 'target="_blank" rel="noopener noreferrer"'}) +
    button('Xuất Excel nguồn Hub', 'download', {action: 'export-hub', disabled: busy || !state.data.hubTables.length}) +
    (hub.job ? button('Hủy nạp', 'x', {action: 'cancel-hub', className: 'ghost'}) : '') + '</div>' +
    '<div class="source-cards hub-cards hub-reports">' + sourceCard('pml', false) + sourceCard('cr', false) + sourceCard('hubOpening', false) + '</div>' +
    (hubPreviews ? '<div class="hub-previews">' + hubPreviews + '</div>' : '') +
    '<details class="auxiliary hub-setup"' + (hub.setupOpen ? ' open' : '') + '><summary>Cài đặt và cập nhật bộ kết nối Hub</summary><ol>' +
    '<li>Tải và giải nén bộ kết nối.</li><li>Mở <code>chrome://extensions</code> hoặc <code>edge://extensions</code>. Bật Chế độ dành cho nhà phát triển và chọn <strong>Tải tiện ích đã giải nén</strong>. Chọn thư mục có tệp <code>manifest.json</code>.</li>' +
    '<li>Nếu đã cài, giải nén bản mới vào thư mục cũ rồi bấm <strong>Tải lại</strong> ở tiện ích ZHN trong trang quản lý tiện ích.</li>' +
    '<li>Mở Hub trong cùng trình duyệt và đăng nhập. Tải lại ZHN, chọn kỳ và BU rồi bấm <strong>Nạp từ Hub</strong>.</li></ol>' +
    button('Tải bộ kết nối Hub', 'download', {href: './ZHN_Hub_Connect.zip', attributes: 'download'}) + '</details></section>' +
    '<section class="panel gl-source" aria-label="Sổ GL">' + sourceCard('gl', true) + '</section>' +
    '<details class="panel legacy-panel"><summary>Nạp sổ ZHN hoặc tệp lưu trữ</summary><p class="legacy-format">Hỗ trợ .xlsx, .xlsm, .ods, .csv và .tsv</p>' +
    '<div class="dropzone" id="dropzone">' + glyph('upload', 'source-icon blue') +
    '<div><strong>Sổ ZHN có PML, RUN112 và CR01</strong><p>Kéo tệp vào đây hoặc chọn tệp. Sổ mới thay bộ nguồn đang mở.</p></div>' +
    button('Chọn sổ ZHN', 'upload', {className: 'primary', action: 'file', disabled: busy, attributes: 'data-slot="all"'}) +
    '</div><div class="source-cards hub-cards">' + sourceCard('pml', true) + sourceCard('cr', true) + '</div>' +
    (supporting.length ? '<details class="auxiliary"><summary>Nguồn bổ sung từ sổ ZHN</summary><ul>' +
      supporting.map(item => '<li>' + esc(item.sheet) + ' · ' + fmt(item.count) + (item.sheet === 'Final' ? ' trung tâm' : ' dòng') + '</li>').join('') +
      '</ul></details>' : '') +
    '</details>' +
    (mode === 'local' && Object.keys(sources).length ?
      '<div class="button-row">' + button('Xóa dữ liệu đã nạp', null, {className: 'ghost', action: 'reset', disabled: busy}) + '</div>' : '') + '</div>';
}

function renderGuide() {
  return sectionTitle('Hướng dẫn', 'Quy trình đối soát theo kỳ.', button('Đến nguồn dữ liệu', 'arrow', {href: '#sources'})) +
    '<div class="guide"><section class="panel guide-panel"><h2>Nạp nguồn và kiểm tra</h2><ol>' +
    '<li>Chọn kỳ và BU rồi bấm <strong>Nạp từ Hub</strong> để lấy PML, CR01 và tiền chuyển kỳ trước. Nạp RUN112 từ sổ GL đã xuất.</li>' +
    '<li>Chọn kỳ kế toán và BU. Mở bộ lọc L07, tích các trung tâm rồi bấm <strong>Áp dụng</strong>.</li>' +
    '<li>Trong <strong>Nguồn dữ liệu</strong>, chọn <strong>CTB từ ngày</strong> và <strong>CTB đến ngày</strong> ở mục <strong>Hub PML</strong>. Bấm <strong>Lọc CTB</strong> để xem Cash to Bank theo ngày giao dịch trong bộ nguồn của kỳ hoặc <strong>Cả kỳ CTB</strong> để bỏ lọc ngày.</li>' +
    '<li>Mở <strong>Final</strong> để đối chiếu CTB từ PML và Có 338702 từ CR01 với RUN112 theo L07. Mở <strong>CHECK</strong> để tra chứng từ và bút toán.</li>' +
    '</ol></section><section class="panel guide-panel"><h2>Cách ghép chứng từ</h2><ul>' +
    '<li>Ghép <code>REFERENCE</code> với <code>Transaction Reference</code> theo L07. Số tiền PML chỉ lấy một vế CTB để tránh cộng cả Nợ và Có.</li>' +
    '<li>Tách ngày và số hóa đơn ở cuối <code>VN_DESC2</code>. Ví dụ <code>TPU2910202600000368</code> là hóa đơn 368 ngày 29/10/2026. Tra CR01 và bút toán RUN112 theo L07 và mã hóa đơn.</li>' +
    '<li>BR kỳ này có hóa đơn kỳ trước được đánh dấu <strong>Tiền đang chuyển</strong>. Bảng chi tiết ghi thêm chênh tiền hoặc lỗi mapping nếu phát sinh.</li>' +
    '<li>Hai nguồn cùng <code>Material / OTHE01</code> được loại khỏi học phí. Bút toán đối chiếu là Nợ 112 / Có 338801.</li>' +
    '<li>CTB ghi Nợ 112 / Có 131 theo L07. CR01 ghi Nợ 131 / Có 338702. Khi mã tài khoản CR01 trống, lấy vế Có của bút toán cân và loại VAT nhận diện từ L06.</li>' +
    '<li>Thu kỳ trước, hóa đơn kỳ này ghi Nợ 131 / Có 338801. Bút toán điều chỉnh lập tay ghi Nợ 338801 / Có 131 cùng L07.</li>' +
    '<li>Thu kỳ này chưa xuất hóa đơn thì sửa tay bút toán thu thành Nợ 112 / Có 338801.</li>' +
    '<li>Tiền thực tế kỳ này bằng Nợ 112 học phí trừ tiền chuyển kỳ trước vừa về và khoản thu đã treo Có 338801. Số Hub bằng Có 338702 CR01 của CRM + RETAIL trừ Nợ 113 cuối kỳ.</li>' +
    '</ul></section><section class="panel guide-panel"><h2>Tiền đang chuyển và nguồn bổ sung</h2>' +
    '<p>Reconciliation Report lấy hóa đơn kỳ trước có VAT Invoice No. Tiền treo đầu kỳ gồm các khoản có Transaction date trống hoặc từ đầu kỳ này trở đi. Ngày giao dịch thuộc kỳ này được tính là tiền đã về.</p>' +
    '<p>Final tra CTB của hai kỳ theo Center, ngày và số hóa đơn để lấy L07 và BR. Rê chuột hoặc dùng Tab vào ô dữ liệu GL để xem JN.</p>' +
    '</section><section class="panel guide-panel"><h2>Lưu và xuất kết quả</h2>' +
    '<p>Tệp được tính và lưu trên trình duyệt này. Xuất Excel trong CHECK để lấy bảng kết quả và từng vế bút toán. File Final có bảng tổng hợp và bảng chi tiết chuyển kỳ.</p>' +
    '</section></div>';
}

function render() {
  hideCellSource();
  const active = view();
  for (const link of document.querySelectorAll('[data-view]')) {
    if (link.dataset.view === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!state.data) return;
  if (state.centers.size) {
    const available = new Set(centerChoices().map(row => row.center));
    for (const center of state.centers) if (!available.has(center)) state.centers.delete(center);
  }
  const mode = document.querySelector('#mode');
  mode.className = 'mode' + (state.data.mode === 'local' ? ' local' : '');
  mode.innerHTML = '<i aria-hidden="true"></i> ' + (state.data.mode === 'local' ? 'Dữ liệu đã nạp' : 'Dữ liệu mẫu');
  document.title = names[active] + ' · ZHN Đối soát Hub – GL';
  content.setAttribute('aria-busy', String(Boolean(state.activity)));
  const pages = {overview: renderOverview, check: renderCheck, final: renderFinal, sources: renderSources, guide: renderGuide};
  const expandedSources = [...content.querySelectorAll('.hub-data[open]')].map(details => details.dataset.sourceTable);
  content.innerHTML = pages[active]();
  for (const key of expandedSources) {
    const details = content.querySelector('[data-source-table="' + key + '"]');
    if (details) details.open = true;
  }
  const dropzone = document.querySelector('#dropzone');
  if (dropzone) {
    dropzone.addEventListener('dragover', event => { event.preventDefault(); dropzone.classList.add('drag-over'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
    dropzone.addEventListener('drop', event => {
      event.preventDefault();
      dropzone.classList.remove('drag-over');
      const file = event.dataTransfer.files[0];
      if (file && !state.activity) importFiles([file], 'all');
    });
  }
}

const entryColumns = [
  {label: 'Vế', value: line => line.side === 'D' ? 'Nợ' : 'Có'},
  column('Tài khoản', 'account', 'mono'),
  column('Ngày giao dịch', 'date', 'date'),
  column('Số tiền (₫)', 'value', 'money')
];

function renderCheckEntries(entries) {
  if (!entries.length) return '';
  return '<section class="detail-card detail-postings"><h3>Bút toán Nợ / Có</h3>' + entries.map(({title, origin, lines}) => {
    const tone = origin.startsWith('Cần') || origin.startsWith('Sửa') ? 'amber' : origin.includes('RUN112') ? 'green' : 'blue';
    return '<div class="entry"><header><h4>' + esc(title) + '</h4><span class="pill ' + tone + '">' + esc(origin) + '</span></header>' +
      '<div class="table-scroll" tabindex="0" aria-label="' + esc(title + ' · ' + origin) + '"><table class="entry-table">' +
      '<thead><tr>' + columnHeadings(entryColumns) + '</tr></thead><tbody>' +
      tableRowsHtml(lines.map(line => entryColumns.map(col => tableCell(col, line, col.value(line), 1,
        col.kind === 'mono' ? line.source : '')))) + '</tbody></table></div></div>';
  }).join('') + '</section>';
}

function renderDetail(row) {
  const item = checkDisplay(row);
  const details = [
    ['Ngày thu / điều chỉnh', row.date && date(row.date)], ['REFERENCE PML', row.pmlRef], ['Transaction Reference RUN112', row.glRef],
    ['VN_DESC2 PML', row.pmlInvoice], ['Hóa đơn CR01', row.crInvoice], ['Hóa đơn RUN112', row.glInvoice], ['Số hóa đơn', row.invoiceNo],
    ['Ngày hóa đơn', row.invoiceDate && date(row.invoiceDate)]
  ];
  const amounts = {
    gl131: 'Có 131', gl801: 'Có 338801 khi thu', debit801: 'Nợ 338801 điều chỉnh', invoiceDebit: 'Nợ 131 hóa đơn',
    gl338: 'Có 338702 hóa đơn', invoice801: 'Có 338801 hóa đơn', vat: 'VAT Có 333101', deltaInvoice: 'Chênh hóa đơn sau VAT',
    delta131: '131 còn lại (Nợ − Có)', hubInvoiceGross: 'Tổng tiền hóa đơn CR01',
    ctb131: 'Nợ 131 cùng BR', ctb338: 'Có 338702 cùng BR'
  };
  const list = (items, layout = '') => '<dl class="detail-grid' + layout + '">' + items
    .filter(([, value]) => value != null && value !== '')
    .map(([label, value]) => '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>';
  const disclosure = (label, body) => body ? '<details class="detail-card detail-disclosure"><summary>' +
    esc(label) + '</summary>' + body + '</details>' : '';
  const detailTable = (label, headings, body) => '<div class="table-scroll" tabindex="0" aria-label="' + esc(label) +
    '"><table class="detail-evidence"><thead><tr>' + headings + '</tr></thead><tbody>' + body + '</tbody></table></div>';
  const additionalAmounts = Object.entries(amounts)
    .filter(([key]) => row[key] != null && key !== item.type.hub[0] && key !== item.type.gl[0])
    .map(([key, label]) => [label, money(row[key])]);
  const accounts = [['TK Có 131', row.creditAccount], ['TK Nợ 131 hóa đơn', row.debitAccount], ...additionalAmounts];
  const postingDetails = row.glPostings?.length || Object.values(row.ctbDescription ?? {}).some(Boolean) ?
    detailTable('Diễn giải và bút toán', columnHeadings(postingColumns), tableRowsHtml(
      postingTableRows([row], postingColumns, (col, record, value) => tableCell(col, record, value))
    )) : '';
  const evidence = row.evidence.map(line => '<tr><td>' + esc(line.sheet) + ' #' + line.row + (line.sourceFile ? '<small>' + esc(line.sourceFile) + '</small>' : '') + '</td><td>' + esc(line.jn || '—') +
    '</td><td>' + esc(line.line || '—') + '</td><td class="mono">' + esc(line.ref || '—') + '</td><td>' + esc(line.account || '—') +
    '</td><td>' + esc(line.side || '—') + '</td>' + currencyCell(line.value) + '</tr>').join('');
  const sourceHeadings = columnHeadings(['Sheet / dòng', 'JN', 'JLN', 'Tham chiếu', 'TK', 'Nợ/Có', 'Số tiền'].map(label => ({label})));
  detailContent.innerHTML = '<div class="detail-title"><h2>' + esc(refOf(row)) + '</h2>' + badge(row.status, checkLabel(row.status)) +
    '<p>' + esc(row.center + ' · ' + item.metadata) + '</p></div>' +
    '<section class="detail-card"><h3>Đối chiếu số tiền (₫)</h3>' + list([
      [item.type.hub[1], money(item.hub)], [item.type.gl[1], money(item.gl)], ['Chênh GL − Hub', money(item.delta)]
    ], ' detail-comparison') + '</section>' +
    renderCheckEntries(row.entries) +
    (row.notes ? '<section class="detail-card"><h3>Ghi chú đối soát</h3><p>' + esc(row.notes) + '</p></section>' : '') +
    disclosure('Tham chiếu chứng từ', details.some(([, value]) => value) ? list(details) : '') +
    disclosure('Tài khoản và bút toán', (accounts.some(([, value]) => value) ? list(accounts) : '') + postingDetails) +
    disclosure('Dòng nguồn và JN (' + fmt(row.evidence.length) + ')', evidence ? detailTable('Dòng nguồn và JN', sourceHeadings, evidence) : '');
}

function openDetail(rowId) {
  detailContent.innerHTML = '<div class="loading"><span class="spinner"></span>Đang đọc dòng nguồn…</div>';
  if (!drawer.open) drawer.showModal();
  state.drawerId = request('detail', {rowId});
}

function downloadWorkbook(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  announce('Đã xuất Excel');
}

function exportWorkbook(label, sheets, checkRowIds) {
  if (state.activity) return;
  const {settings, mode} = state.data;
  const name = 'ZHN_' + label + '_' + settings.period + (mode === 'demo' ? '_mau' : '') + '.xlsx';
  request('export-xlsx', {name, sheets, checkRowIds}, 'Đang tạo tệp Excel…');
}

function postingSheet(name, records, columns) {
  return {name, columns: columns.map(({label, kind, width}) => ({label, kind, width})),
    rows: postingTableRows(records, columns, (_, record, value, span, source) => ({value, span, source})), mergedRows: true, filter: true};
}

function exportCheck() {
  const rows = checkRows();
  exportWorkbook('CHECK', [
    postingSheet('CHECK', rows.map(checkDisplay), checkColumns),
    postingSheet('Chi tiết CHECK', rows, checkDetailColumns)
  ], rows.map(row => row.id));
}

function exportFinal() {
  const rows = scopedFinalRows();
  const groupsWithNumbers = numberedFinalGroups();
  const finalColumns = groupsWithNumbers.flatMap(group => group.columns);
  const {receipts, columns} = filteredTransit();
  exportWorkbook('Final', [{
    name: 'Final', freezeColumns: 1, total: true, groups: groupsWithNumbers.map(({label, shade, columns}) =>
      ({label, shade, count: columns.length})),
    columns: [{label: 'Mã trung tâm', width: 18}, ...finalColumns.map(([, label]) => ({label, kind: 'money', width: 21}))],
    headers: [['(1)', ...finalColumns.map(col => '(' + col[3] + ')')], ['Cách tính', ...finalColumns.map(col => col[2])]],
    rows: rows.length ? [totalRows(rows), ...rows].map(row => [row.center, ...finalColumns.map(([key]) => row[key])]) : []
  }, postingSheet('Chi tiết chuyển kỳ', receipts, columns)]);
}

function importFiles(files, slot) {
  request('import', {files, slot, followPeriod: slot === 'pml' && !state.data?.sources.pml},
    'Đang đọc ' + (files.length === 1 ? files[0].name : files.length + ' tệp nguồn') + '…');
}

function updateCheckList() {
  hideCellSource();
  const element = document.querySelector('#check-list');
  if (element) element.innerHTML = checkList();
  const exportButton = document.querySelector('[data-action="export-check"]');
  if (exportButton) exportButton.disabled = Boolean(state.activity) || checkRows().length === 0;
}

function updateTransitList() {
  hideCellSource();
  const element = document.querySelector('#transit-list');
  if (element) element.innerHTML = finalTransitList();
}

function filterSource(settings) {
  request('filter', {settings}, 'Đang cập nhật kết quả…');
}

function closeMenu() {
  document.querySelector('#site-navigation').classList.remove('open');
  document.querySelector('#menu').setAttribute('aria-expanded', 'false');
}

function hideCellSource() {
  sourceCell?.removeAttribute('aria-describedby');
  sourceCell = null;
  cellSource.hidden = true;
}

function showCellSource(cell) {
  if (sourceCell === cell) return;
  hideCellSource();
  sourceCell = cell;
  cellSource.textContent = cell.dataset.cellSource;
  cell.setAttribute('aria-describedby', cellSource.id);
  cellSource.hidden = false;
  const rect = cell.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - cellSource.offsetWidth - 8));
  const top = rect.bottom + cellSource.offsetHeight + 12 <= window.innerHeight
    ? rect.bottom : Math.max(8, rect.top - cellSource.offsetHeight);
  cellSource.style.left = left + 'px';
  cellSource.style.top = top + 'px';
}

content.addEventListener('pointerover', event => {
  const cell = event.target.closest('[data-cell-source]');
  if (cell) showCellSource(cell);
});
content.addEventListener('pointerout', event => {
  if (sourceCell && sourceCell.contains(event.target) &&
      !sourceCell.contains(event.relatedTarget) && !cellSource.contains(event.relatedTarget) && sourceCell !== document.activeElement) {
    hideCellSource();
  }
});
cellSource.addEventListener('pointerleave', event => {
  if (sourceCell && !sourceCell.contains(event.relatedTarget) && sourceCell !== document.activeElement) hideCellSource();
});
content.addEventListener('focusin', event => {
  if (event.target.matches('[data-cell-source]')) showCellSource(event.target);
});
content.addEventListener('focusout', event => {
  if (event.target === sourceCell) hideCellSource();
});
document.addEventListener('scroll', () => { if (sourceCell) hideCellSource(); }, true);
window.addEventListener('resize', hideCellSource);

document.addEventListener('click', event => {
  if (!event.target.closest('.center-picker')) document.querySelector('.center-picker[open]')?.removeAttribute('open');
  const target = event.target.closest('button, a');
  if (target?.id === 'menu') {
    const open = document.querySelector('#site-navigation').classList.toggle('open');
    target.setAttribute('aria-expanded', String(open));
    return;
  }
  closeMenu();
  if (!target) return;
  if (target.hasAttribute('data-close')) drawer.close();
  if (target.dataset.row) openDetail(target.dataset.row);
  const {action, value, slot} = target.dataset;
  switch (action) {
    case 'reload': location.reload(); break;
    case 'file': state.fileSlot = slot; fileInput.multiple = slot !== 'all'; fileInput.click(); break;
    case 'remove': request('remove', {slot}, 'Đang cập nhật nguồn…'); break;
    case 'pull-hub': pullHub(); break;
    case 'cancel-hub': {
      const job = finishHub();
      if (job) sendHub('cancel', {id: job.id});
      render();
      announce('Đã hủy nạp từ Hub.');
      break;
    }
    case 'demo':
      state.canResume = state.data.mode === 'local';
      request('demo', {}, 'Đang mở dữ liệu mẫu…');
      break;
    case 'resume': request('resume', {}, 'Đang mở dữ liệu đã nạp…'); break;
    case 'reset': confirmation.showModal(); break;
    case 'overview-filter': state.overviewFilter = value; render(); document.querySelector('[data-action="overview-filter"][aria-pressed="true"]')?.focus(); break;
    case 'open-check': state.filter = state.overviewFilter; state.query = ''; state.page = 1; location.hash = 'check'; break;
    case 'center-check': state.centers = new Set([value]); state.filter = 'all'; state.query = ''; state.page = 1; location.hash = 'check'; break;
    case 'clear-centers': filterCenters([]); break;
    case 'clear-ctb-range': filterSource({ctbRange: null}); break;
    case 'prev': state.page--; updateCheckList(); document.querySelector('[data-action="prev"]:not(:disabled), [data-action="next"]:not(:disabled)')?.focus(); break;
    case 'next': state.page++; updateCheckList(); document.querySelector('[data-action="next"]:not(:disabled), [data-action="prev"]:not(:disabled)')?.focus(); break;
    case 'transit-prev':
    case 'transit-next':
      state.transitPage += action === 'transit-prev' ? -1 : 1;
      updateTransitList();
      document.querySelector('[data-action="'+action+'"]:not(:disabled), #transit-list .icon-button:not(:disabled)')?.focus();
      break;
    case 'export-check': exportCheck(); break;
    case 'export-final': exportFinal(); break;
    case 'export-hub': exportWorkbook('Nguon_Hub'); break;
    case 'hub-prev':
    case 'hub-next': {
      const current = sourcePages.get(slot);
      if (current) loadSourcePage(slot, current.page + (action === 'hub-prev' ? -1 : 1));
      break;
    }
  }
});

document.addEventListener('toggle', event => {
  const key = event.target.dataset?.sourceTable;
  if (!key || !event.target.open) return;
  if (sourcePages.has(key)) updateSourceTable(key);
  else loadSourcePage(key);
}, true);

document.addEventListener('change', event => {
  const target = event.target;
  if (target.id === 'file') {
    const files = [...fileInput.files];
    fileInput.value = '';
    if (files.length) importFiles(files, state.fileSlot);
  }
  if (target.id === 'period' && /^\d{4}-\d{2}$/.test(target.value) && target.validity.valid) filterSource({period: target.value});
  if (target.id === 'bu') filterSource({bu: target.value});
  if (target.id === 'roster') filterSource({useRoster: target.checked});
  if (target.id === 'check-filter') { state.filter = target.value; state.page = 1; updateCheckList(); }
  if (target.id === 'transit-filter') { state.transitFilter = target.value; state.transitPage = 1; updateTransitList(); }
});

document.addEventListener('submit', event => {
  const form = event.target;
  if (form.id === 'center-form') {
    event.preventDefault();
    filterCenters(new FormData(form).getAll('centers'));
  }
  if (form.id === 'ctb-range') {
    event.preventDefault();
    const {fromDate, toDate} = form.elements;
    if (fromDate.value > toDate.value) {
      toDate.setCustomValidity('Ngày kết thúc CTB phải từ ngày bắt đầu trở đi.');
      toDate.reportValidity();
      return;
    }
    state.page = 1;
    filterSource({ctbRange: {fromDate: fromDate.value, toDate: toDate.value}});
  }
});

document.addEventListener('input', event => {
  if (event.target.form?.id === 'ctb-range') event.target.form.elements.toDate.setCustomValidity('');
  if (event.target.id === 'transit-search') {
    state.transitQuery = event.target.value.trim().toLowerCase();
    state.transitPage = 1;
    updateTransitList();
    return;
  }
  if (event.target.id !== 'check-search') return;
  state.query = event.target.value.trim().toLowerCase();
  state.page = 1;
  updateCheckList();
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || drawer.open) return;
  if (sourceCell) { hideCellSource(); return; }
  closeMenu();
  const picker = document.querySelector('.center-picker[open]');
  if (picker) {
    picker.open = false;
    picker.querySelector('summary').focus();
  }
});
drawer.addEventListener('click', event => { if (event.target === drawer) drawer.close(); });
confirmation.addEventListener('close', () => {
  if (confirmation.returnValue === 'confirm') request('reset', {}, 'Đang xóa dữ liệu…');
  confirmation.returnValue = '';
});
window.addEventListener('hashchange', () => {
  closeMenu();
  render();
  window.scrollTo(0, 0);
  content.focus({preventScroll: true});
});

request('boot');
sendHub('probe');

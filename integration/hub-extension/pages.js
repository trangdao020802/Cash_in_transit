// Chrome serializes each function below and runs it inside a report tab, so
// every function must stand alone: no imports and no shared helpers.

// Works the report's own filter form as a user would: Region, Center, page size, Search.
// The Hub does not fill Region from the address, so the address alone is not enough.
// spec: {path, region, codes, trust, press}
export function setScope(spec) {
  const visible = element => element.getClientRects().length > 0;
  if (/\/(?:login|signin|sign-in)(?:\/|$)/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type="password"]')].some(visible)) return {login: true};
  if (location.pathname.toLowerCase().replace(/\/$/, '') !== spec.path.toLowerCase()) return {waiting: 'path'};
  if (document.readyState === 'loading') return {waiting: 'loading'};
  const plain = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const names = {nationwide: ['nationwide', 'nation wide', 'toan quoc'], north: ['north', 'mien bac'], south: ['south', 'mien nam']};
  const is = (option, region) => names[region].includes(plain(option.textContent));
  const lists = [...document.querySelectorAll('select')];
  const boxes = lists.filter(list => ['north', 'south'].every(region => [...list.options].some(option => is(option, region))));
  const box = boxes.find(list => plain(list.parentElement?.textContent).startsWith('region')) ?? boxes[0];
  if (!box) return {waiting: 'region'};
  const chosen = () => Object.keys(names).find(region => [...box.selectedOptions].some(option => is(option, region))) ?? '';
  const ids = {};
  for (const option of box.options) {
    const region = Object.keys(names).find(name => is(option, name)), id = option.value.replace(/^(?:number|string):/, '').trim();
    if (region && /^\d+$/.test(id)) ids[region] = id;
  }

  const choose = (list, wanted) => {
    for (const option of list.options) option.selected = wanted.has(option);
    list.dispatchEvent(new Event('input', {bubbles: true}));
    list.dispatchEvent(new Event('change', {bubbles: true}));
    // Redraw the dropdown plugins that keep their own copy of the choice.
    for (const plugin of ['multiselect', 'selectpicker']) {
      try { if (window.jQuery?.(list).data(plugin)) window.jQuery(list)[plugin]('refresh'); } catch {}
    }
  };
  // The box can look right while the page's own value is still empty, so it is set once per page load.
  const target = [...box.options].find(option => is(option, spec.region));
  if (!target) return {waiting: 'region', ids};
  if (chosen() !== spec.region || (!spec.trust && window.zhnRegion !== spec.region)) {
    window.zhnRegion = spec.region;
    choose(box, new Set([target]));
    return {acted: 'region', ids};
  }

  let absent = [];
  if (spec.codes?.length) {
    const wanted = new Set(spec.codes.map(code => code.toUpperCase()));
    const codeOf = option => option.textContent.toUpperCase().split(/[\s,;|()\[\]:–]+/).find(part => wanted.has(part));
    const [list] = lists.filter(item => item !== box && item.multiple).map(item => ({item, options: [...item.options].filter(codeOf)}))
      .filter(({options}) => options.length).sort((a, b) => b.options.length - a.options.length);
    if (!list) return {waiting: 'centers', ids};
    const current = [...list.item.selectedOptions];
    if (current.length !== list.options.length || current.some(option => !list.options.includes(option))) {
      choose(list.item, new Set(list.options));
      return {acted: 'centers', ids};
    }
    const found = new Set(list.options.map(codeOf));
    absent = spec.codes.filter(code => !found.has(code.toUpperCase()));
  }
  const sizes = lists.map(item => ({item, options: [...item.options].filter(option => /^\d+$/.test(option.textContent.trim()))}))
    .find(({item, options}) => options.length > 1 && options.length >= item.options.length - 1);
  const largest = sizes?.options.reduce((best, option) => Number(option.textContent) > Number(best.textContent) ? option : best);
  if (largest && !largest.selected) {
    choose(sizes.item, new Set([largest]));
    return {acted: 'size', ids};
  }
  const buttons = [...document.querySelectorAll('button, a, input[type="submit"], input[type="button"]')].filter(element => visible(element) &&
    ['search', 'search search', 'tim kiem', 'tim', 'xem', 'xem bao cao'].includes(plain(element.textContent || element.value)));
  const search = buttons.find(element => box.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (!search || search.disabled) return {waiting: 'search', ids};
  if (spec.press) {
    window.zhnPressed = true;
    setTimeout(() => search.click(), 0);
    return {pressed: true};
  }
  return {ready: true, absent, ids};
}

export const stillPressed = () => window.zhnPressed === true;

// spec: {path, query, loose, anyPage, anchor, keys, columns, single, rows, next}. Column names
// are lower-case letters and digits only; `keys` are the columns every data row fills.
export function readTable(spec) {
  const visible = element => element.getAttribute('aria-hidden') !== 'true' && element.getClientRects().length > 0;
  if (/\/(?:login|signin|sign-in)(?:\/|$)/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type="password"]')].some(visible)) return {login: true};
  if (/upstream connect error|ERR_CONNECTION|502 Bad Gateway|503 Service|504 Gateway/i.test((document.body?.innerText ?? '').slice(0, 400))) return {down: true};
  if (location.pathname.toLowerCase().replace(/\/$/, '') !== spec.path.toLowerCase()) return {waiting: 'path'};
  const query = new URLSearchParams(location.search);
  if (Object.entries(spec.query).some(([key, value]) => query.has(key) ? query.get(key) !== String(value) : !spec.loose && key !== 'p')) return {waiting: 'query'};
  if (!spec.anyPage && !Object.hasOwn(spec.query, 'p') && Number(query.get('p') || 1) !== 1) return {waiting: 'query'};
  if (document.readyState === 'loading' || [...document.querySelectorAll(
    '[aria-busy="true"], .dataTables_processing, .ant-spin-spinning, .loading-overlay, .k-loading-mask')].some(visible)) return {waiting: 'loading'};

  let busy = false;
  try {
    const service = window.angular?.element(document.querySelector('[ng-app]') ?? document.documentElement).injector()?.get('$http');
    busy = service?.pendingRequests.length > 0 || window.jQuery?.active > 0;
  } catch {}

  const plain = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
  const text = cell => {
    let source = cell;
    if (cell.querySelector('script, style, select, button, svg')) {
      source = cell.cloneNode(true);
      for (const child of source.querySelectorAll('script, style, select, button, svg')) child.remove();
    }
    return source.textContent.replace(/[\s\u00a0]+/g, ' ').trim();
  };
  const ownRows = table => [...table.rows].filter(row => row.closest('table') === table);
  const summary = value => /^(?:grand |sub ?)?total\b|^(?:tổng|cộng)/i.test(value);
  // A heading can take several rows: each column is named by its lowest label.
  const flatten = head => {
    const grid = head.map(() => []);
    head.forEach((row, top) => {
      let column = 0;
      for (const cell of row.cells) {
        while (grid[top][column] !== undefined) column++;
        for (let y = top; y < Math.min(head.length, top + cell.rowSpan); y++) {
          for (let x = column; x < column + cell.colSpan; x++) grid[y][x] = text(cell);
        }
        column += cell.colSpan;
      }
    });
    const named = grid.filter(row => !summary(row.find(Boolean) ?? ''));
    return Array.from({length: Math.max(0, ...grid.map(row => row.length))}, (_, column) => named.map(row => row[column]).filter(label => /\p{L}/u.test(label ?? '')).at(-1) ?? '');
  };
  const heading = rows => {
    const matches = labels => { const keys = labels.map(plain); return spec.anchor.every(name => keys.includes(name)); };
    const last = rows.findLastIndex(row => row.parentElement.tagName === 'THEAD');
    if (last >= 0) {
      const labels = flatten(rows.slice(0, last + 1).slice(-8));
      if (matches(labels)) return {labels, end: last};
    }
    for (let index = 0; index < rows.length; index++) {
      if (!matches([...rows[index].cells].map(text))) continue;
      const end = Math.min(rows.length, index + Math.max(...[...rows[index].cells].map(cell => cell.rowSpan))) - 1;
      return {labels: flatten(rows.slice(index, end + 1)), end: Math.max(end, last)};
    }
    return null;
  };
  const tables = [...document.querySelectorAll('table')].filter(visible);
  const found = [];
  tables.forEach((table, position) => {
    const rows = ownRows(table);
    const head = heading(rows);
    if (!head) return;
    let body = rows.slice(head.end + 1), holder = table;
    // Tables with a fixed heading keep their rows in the next table.
    if (!body.length) {
      const next = tables[position + 1];
      const nextRows = next ? ownRows(next) : [];
      if (nextRows.length && !heading(nextRows) && nextRows.some(row => row.cells.length === head.labels.length || row.cells.length === 1)) [body, holder] = [nextRows, next];
    }
    found.push({headers: head.labels, body: body.filter(row => row.getAttribute('aria-hidden') !== 'true'), holder});
  });
  if (!found.length) return {waiting: 'table', tables: tables.length};
  // The table with the most of the expected columns wins, then the last one on the page.
  const score = item => (spec.columns ?? []).filter(name => item.headers.some(label => plain(label) === name)).length;
  const filled = found.some(item => item.body.length) ? found.filter(item => item.body.length) : found;
  const {headers, body, holder} = filled.reduce((best, item) => score(item) >= score(best) ? item : best);

  const rows = [];
  const spans = [];
  const single = new Set(spec.single ?? []);
  const keys = spec.keys.map(name => headers.findIndex(label => plain(label) === name));
  let empty = false;
  for (const [index, row] of body.entries()) {
    const cells = [...row.cells];
    const first = text(cells.find(cell => text(cell)) ?? row);
    if (cells.length === 1 && /no (?:matching )?(?:data|records?|results?)|khong (?:co|tim thay)|not found|^trong$/i.test(first.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) {
      empty = true;
      continue;
    }
    const values = [], merged = new Set();
    let next = 0;
    for (let column = 0; column < headers.length; column++) {
      const span = spans[column];
      if (span?.left) {
        span.left--;
        values.push(single.has(plain(headers[column])) ? '' : span.value);
        continue;
      }
      const cell = cells[next++];
      if (!cell) break;
      const value = text(cell);
      for (let extra = 0; extra < cell.colSpan; extra++) {
        if (cell.rowSpan > 1) spans[column + extra] = {left: cell.rowSpan - 1, value};
        if (cell.colSpan > 1) merged.add(column + extra);
        values.push(extra ? '' : value);
      }
      column += cell.colSpan - 1;
    }
    // Group titles, totals and notices leave the key columns blank or merged.
    const known = keys.filter(column => values[column] && !merged.has(column)).length;
    if (!known || summary(first)) continue;
    if (headers.slice(values.length).every(label => !label)) while (values.length < headers.length) values.push('');
    if (values.length !== headers.length || cells.slice(next).some(text)) {
      return {error: 'Bảng trên Hub có dòng ' + (index + 1) + ' lệch cột: tiêu đề ' + headers.length + ' cột, dòng có ' + cells.length + ' ô. Chụp bảng này gửi lại để chỉnh, hoặc nạp file xuất từ Hub.'};
    }
    rows.push(values);
  }

  const number = value => Number(value.replace(/[.,\s]/g, ''));
  const counts = [];
  for (const element of document.querySelectorAll('[data-total-records], [data-record-count], div, span, p, li, label, strong, b, small')) {
    if (holder.contains(element) || element.contains(holder)) continue;
    if (element.children.length > 6 || element.textContent.length > 180 || !visible(element)) continue;
    const label = element.textContent.replace(/\s+/g, ' ').trim();
    const range = /(?:showing|hiển thị)\s+([\d.,]+)\s+(?:to|đến|-)\s+([\d.,]+)\s+(?:of|trên|trong)\s+(?:tổng số\s+)?([\d.,]+)/i.exec(label) ??
      /^([\d.,]+)\s*[-–]\s*([\d.,]+)\s+(?:of|trên|trong)\s+([\d.,]+)/i.exec(label);
    const whole = /(?:total|tổng(?: số)?)\s*(?:number of\s*)?(?:records?|rows?|entries|items?|bản ghi|dòng)\s*:?\s*([\d.,]+)/i.exec(label);
    const attribute = element.getAttribute('data-total-records') ?? element.getAttribute('data-record-count');
    if (range) counts.push({element, start: number(range[1]), end: number(range[2]), total: number(range[3])});
    else if (whole) counts.push({element, total: number(whole[1])});
    else if (/^\d+$/.test(attribute ?? '')) counts.push({element, total: Number(attribute)});
  }
  const after = element => Boolean(holder.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
  const near = counts.filter(item => after(item.element));
  const usable = near.length ? near : tables.length === 1 || found.length === 1 ? counts : [];
  const count = usable.find(item => item.end !== undefined) ?? usable[0];

  const controls = [...document.querySelectorAll('a, button, li, [role="button"]')].filter(element => {
    if (!element.closest('[class*="pagina" i], [class*="pager" i], nav') || !visible(element)) return false;
    const label = [element.getAttribute('aria-label'), element.title, element.textContent.length < 20 ? element.textContent : ''].join(' ').trim();
    return (/\bnext\b|trang sau|trang tiếp|^sau$|›|»/i.test(label) || /(?:^|[\s_-])next(?:$|[\s_-])/i.test(element.className)) && !/last|cuối/i.test(label + ' ' + element.className);
  });
  const enabled = element => {
    for (let node = element, level = 0; node && level < 3; node = node.parentElement, level++) {
      if (node.disabled || node.getAttribute('aria-disabled') === 'true' || /(?:^|[\s_-])disabled(?:$|[\s_-])/i.test(node.className)) return false;
    }
    return true;
  };
  const nearby = controls.filter(after);
  const pager = nearby.length ? nearby : controls;
  const next = pager.filter(enabled).find(element => !element.querySelector('a, button')) ?? pager.find(enabled);
  if (spec.next && next) {
    next.click();
    return {clicked: true};
  }
  return {
    headers, count: rows.length, busy, empty: empty || count?.total === 0, start: count?.start, end: count?.end, total: count?.total ?? null, more: Boolean(next), pager: controls.length > 0,
    mark: JSON.stringify([rows.length, rows[0], rows.at(-1), count?.start, count?.total]), rows: spec.rows ? rows : undefined
  };
}

// The Daily Interface page has a read-only service that uses the open Hub session.
export async function readSunPage(origin, path, columns, params) {
  const visible = element => element.getClientRects().length > 0;
  if (/\/(?:login|signin|sign-in)(?:\/|$)/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type="password"]')].some(visible)) return {login: true};
  if (location.origin !== origin || location.pathname.toLowerCase() !== path.toLowerCase()) return {ready: false};
  let service;
  try { service = window.angular?.element(document.documentElement).injector()?.get('sunIntergrationService'); } catch {}
  if (typeof service?.getSunDailyInterface !== 'function') return {ready: false};
  if (!params) {
    const lists = [...document.querySelectorAll('select')].map(select => [...select.options].map(option => option.value.replace(/^(?:number|string):/, '').trim()));
    return {ready: true, regions: (lists.find(values => values.includes('AHN')) ?? []).filter(value => /^[A-Z]{2,6}$/.test(value) && value !== 'ALL')};
  }
  let timer;
  try {
    const records = await Promise.race([
      service.getSunDailyInterface(params),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('timeout')), 60000); })
    ]);
    if (!Array.isArray(records)) return {error: 'Daily Interface trả dữ liệu sai định dạng.'};
    const total = records.length ? Number(records[0].TotalCount) : 0;
    if (!Number.isSafeInteger(total) || total < records.length ||
        records.some(row => !row || typeof row !== 'object' || !Object.hasOwn(row, 'REFERENCE') || !Object.hasOwn(row, 'VN_DESC2'))) {
      return {error: 'Daily Interface trả thiếu số dòng hoặc thiếu cột REFERENCE, VN_DESC2.'};
    }
    return {total, rows: records.map(row => columns.map(key => ['string', 'number'].includes(typeof row[key]) ? row[key] : ''))};
  } catch {
    return {error: 'Hub từ chối hoặc trả CTB quá chậm. Kiểm tra phiên đăng nhập Hub rồi lấy lại.'};
  } finally {
    clearTimeout(timer);
  }
}

// The signed-in session never leaves the portal tab: only the account's tax code
// and a marker to notice a different sign-in are returned.
export function readTaxSession() {
  const token = /(?:^|;\s*)jwt=([^;]+)/.exec(document.cookie)?.[1];
  if (!token) return {login: true};
  try {
    const part = decodeURIComponent(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const {sub, exp} = JSON.parse(atob(part));
    if (Number.isFinite(exp) && exp * 1000 < Date.now()) return {login: true};
    return {account: String(sub ?? ''), mark: String(sub ?? '') + '/' + String(exp ?? '')};
  } catch {
    return {account: '', mark: String(token.length)};
  }
}

// The next functions work the "Tải HĐ hàng loạt" tool on the tax portal. The tool
// keeps its panel in #qtt-hd-host and its results on window.__qttHD.
export function closeInvoiceTool() {
  const tool = window.__qttHD;
  if (!tool) return;
  tool.state.stop = true;
  window.__qttConfirmClose = 1;
  document.getElementById('qtt-hd-host')?.shadowRoot.getElementById('bx').click();
  delete window.__qttConfirmClose;
}

export function prepareInvoiceTool(from, to) {
  if (document.readyState !== 'complete') return null;
  if (window.__qttHD?.state.busy) return {busy: true};
  // The tool fills its form from these entries when it starts.
  for (const [key, value] of Object.entries({dir: 'ban', tu: from, den: to})) localStorage.setItem('qtt-hd-' + key, value);
  return {ready: true};
}

export function startInvoiceTool() {
  const button = document.getElementById('qtt-hd-host')?.shadowRoot.getElementById('bfind');
  button?.click();
  return Boolean(button);
}

export function readInvoiceTool(key) {
  const tool = window.__qttHD, panel = document.getElementById('qtt-hd-host')?.shadowRoot;
  if (!tool || !panel) return document.readyState === 'complete' ? {gone: true} : null;
  const open = id => { const element = panel.getElementById(id); return Boolean(element) && !element.hidden; };
  const text = id => open(id) ? panel.getElementById(id).textContent.trim() : '';
  const {state} = tool;
  if (state.busy) return {busy: true, captcha: open('cap'), relogin: open('relog'), percent: open('scan') ? text('scanpct') : ''};
  if (!state.dkKey) return {error: text('msg') || 'công cụ dừng mà không có kết quả.'};
  if (state.dkKey !== key) return {changed: true};
  if (text('rescanhint')) return {partial: true};
  const fields = ['khmshdon', 'khhdon', 'shdon', 'tthai', 'tdlap', 'nky', 'ttxly', 'mhdon', 'nbten', 'nbmst', 'nmten', 'nmtnmua', 'nmmst', 'tgtcthue', 'tgtthue', 'tgtttbso'];
  return {rows: state.rows.map(row => Object.fromEntries(fields.map(name => [name, row[name] ?? null])))};
}

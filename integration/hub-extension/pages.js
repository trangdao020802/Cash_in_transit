// Chrome serializes each function below and runs it inside a report tab, so
// every function must stand alone: no imports and no shared helpers.

export function readFilters(codes) {
  const visible = element => element.getClientRects().length > 0;
  if (/\/(?:login|signin|sign-in)(?:\/|$)/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type="password"]')].some(visible)) return {login: true};
  const names = {nationwide: 'nationwide', 'nation wide': 'nationwide', 'toan quoc': 'nationwide', north: 'north', 'mien bac': 'north', south: 'south', 'mien nam': 'south'};
  const wanted = new Map(codes.map(code => [code.toUpperCase(), code]));
  const regions = {}, centers = {};
  const plain = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const identity = value => String(value ?? '').replace(/^(?:number|string):/, '').trim();
  const note = (text, value) => {
    const id = identity(value);
    if (!/^[\w-]{1,40}$/.test(id)) return;
    const region = names[plain(text).replace(/^(?:region|vung) /, '')];
    if (region && !Object.hasOwn(regions, region)) regions[region] = id;
    for (const part of String(text ?? '').toUpperCase().split(/[\s,;|()\[\]:–]+|\s-\s/)) {
      const code = wanted.get(part);
      if (code && !Object.hasOwn(centers, code)) centers[code] = id;
    }
  };
  for (const option of document.querySelectorAll('option')) note(option.textContent, option.value);
  for (const input of document.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
    if (input.value && input.value !== 'on') note((input.labels?.[0] ?? input.closest('label, li, tr') ?? input.parentElement)?.textContent, input.value);
  }
  for (const item of document.querySelectorAll('[data-value], [data-id], [data-original-index] a')) {
    note(item.textContent, item.getAttribute('data-value') ?? item.getAttribute('data-id'));
  }
  // The page model still lists its choices when the dropdown is not rendered.
  const angular = window.angular;
  if (angular?.element && (Object.keys(centers).length < codes.length || !Object.keys(regions).length)) {
    const seen = new Set();
    const scan = (value, depth) => {
      if (!value || typeof value !== 'object' || seen.has(value) || seen.size > 4000) return;
      seen.add(value);
      if (Array.isArray(value)) {
        if (value.length > 600) return;
        for (const item of value) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          const keys = Object.keys(item).slice(0, 40);
          const key = ['id', 'centerid', 'regionid', 'value', 'key'].map(name => keys.find(entry => entry.toLowerCase() === name)).find(Boolean);
          if (key) for (const entry of keys) if (entry !== key && typeof item[entry] === 'string') note(item[entry], item[key]);
        }
        return;
      }
      if (depth > 2) return;
      for (const key of Object.keys(value).slice(0, 200)) if (!key.startsWith('$')) scan(value[key], depth + 1);
    };
    for (const element of [...document.querySelectorAll('[ng-controller], [ng-app], .ng-scope')].slice(0, 200)) {
      try { scan(angular.element(element).scope(), 0); } catch {}
    }
  }
  return {ready: document.readyState === 'complete', regions, centers};
}

// spec: {path, query, loose, anchor, single, rows, next}. Column names in anchor
// and single are lower-case letters and digits only.
export function readTable(spec) {
  const visible = element => element.getAttribute('aria-hidden') !== 'true' && element.getClientRects().length > 0;
  if (/\/(?:login|signin|sign-in)(?:\/|$)/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type="password"]')].some(visible)) return {login: true};
  if (/upstream connect error|ERR_CONNECTION|502 Bad Gateway|503 Service|504 Gateway/i.test((document.body?.innerText ?? '').slice(0, 400))) return {down: true};
  if (location.pathname.toLowerCase().replace(/\/$/, '') !== spec.path.toLowerCase()) return {waiting: 'path'};
  const query = new URLSearchParams(location.search);
  if (Object.entries(spec.query).some(([key, value]) => query.has(key) ? query.get(key) !== String(value) : !spec.loose && key !== 'p')) return {waiting: 'query'};
  if (!Object.hasOwn(spec.query, 'p') && Number(query.get('p') || 1) !== 1) return {waiting: 'query'};
  if (document.readyState === 'loading' || [...document.querySelectorAll(
    '[aria-busy="true"], .dataTables_processing, .ant-spin-spinning, .loading-overlay, .k-loading-mask')].some(visible)) return {waiting: 'loading'};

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
  const heading = rows => {
    for (let index = 0; index < rows.length; index++) {
      const labels = [...rows[index].cells].map(text);
      const keys = labels.map(plain);
      if (spec.anchor.every(name => keys.includes(name))) return {labels, end: index};
    }
    // Grouped headings: read each column's lowest label.
    const head = rows.filter(row => row.parentElement.tagName === 'THEAD').slice(0, 6);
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
    const labels = Array.from({length: Math.max(0, ...grid.map(row => row.length))}, (_, column) => grid.map(row => row[column]).filter(Boolean).at(-1) ?? '');
    const keys = labels.map(plain);
    return head.length > 1 && spec.anchor.every(name => keys.includes(name)) ? {labels, end: head.length - 1} : null;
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
  const {headers, body, holder} = found.filter(item => item.body.length).at(-1) ?? found.at(-1);

  const rows = [];
  const spans = [];
  const single = new Set(spec.single ?? []);
  for (const [index, row] of body.entries()) {
    const cells = [...row.cells];
    const first = text(cells.find(cell => text(cell)) ?? row);
    if (cells.length === 1 && cells[0].colSpan > 1 && !spans.some(span => span?.left)) {
      if (/no (?:matching )?(?:data|records?|results?)|khong (?:co|tim thay)|trong/i.test(first.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) continue;
    }
    const values = [];
    for (let column = 0, next = 0; column < headers.length; column++) {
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
        values.push(extra ? '' : value);
      }
      column += cell.colSpan - 1;
    }
    if (values.every(value => !value) || /^(?:grand |sub ?)?total\b|^tổng/i.test(first)) continue;
    if (values.length !== headers.length || cells.some(cell => cell.colSpan > 1)) return {error: 'Bảng trên Hub có dòng ' + (index + 1) + ' lệch số cột.'};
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
    headers, count: rows.length, start: count?.start, end: count?.end, total: count?.total ?? null, more: Boolean(next), pager: controls.length > 0,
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

export async function readTaxPage(service, search, size, state) {
  const token = /(?:^|;\s*)jwt=([^;]+)/.exec(document.cookie)?.[1];
  if (!token) return {login: true};
  const url = '/api/' + service + '/invoices/sold?sort=tdlap:desc&size=' + size + (state ? '&state=' + encodeURIComponent(state) : '') + '&search=' + search;
  try {
    const response = await fetch(url, {headers: {Authorization: 'Bearer ' + decodeURIComponent(token), 'Accept-Language': 'vi'}, signal: AbortSignal.timeout(60000)});
    if (response.status === 401) return {login: true};
    if (response.status === 429) return {limited: true};
    if (!response.ok) return {error: 'Cổng thuế báo lỗi ' + response.status + '. Thử lại sau ít phút.'};
    const data = await response.json();
    if (!Array.isArray(data?.datas) || !Number.isSafeInteger(data.total)) return {error: 'Cổng thuế trả danh sách hóa đơn sai định dạng.'};
    const fields = ['khmshdon', 'khhdon', 'shdon', 'tthai', 'tdlap', 'nky', 'ttxly', 'mhdon', 'nbten', 'nbmst', 'nmten', 'nmtnmua', 'nmmst', 'tgtcthue', 'tgtthue', 'tgtttbso'];
    return {total: data.total, state: data.state ?? null, rows: data.datas.map(row => Object.fromEntries(fields.map(key => [key, row[key] ?? null])))};
  } catch {
    return {error: 'Cổng thuế trả chậm hoặc mất kết nối. Thử lại sau ít phút.'};
  }
}

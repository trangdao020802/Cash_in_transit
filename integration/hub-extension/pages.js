// Chrome serializes each function below and runs it inside a report tab, so
// every function must stand alone: no imports and no shared helpers.

// Reports load in a hidden frame of a Hub tab the user already has open, so no tab is created
// and the tab's own page stays as it is. `active` names the frames other runs still use.
export function mountFrame(name, url, active) {
  for (const old of document.querySelectorAll('iframe[name^="zhn-report:"]')) if (old.name === name || !active.includes(old.name)) old.remove();
  const frame = document.createElement('iframe');
  frame.name = name;
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('inert', '');
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;height:900px;opacity:0;pointer-events:none;border:0';
  frame.addEventListener('load', () => { frame.dataset.loaded = 'yes'; });
  frame.src = url;
  document.documentElement.append(frame);
  return true;
}

export const removeFrame = name => { for (const frame of document.querySelectorAll('iframe')) if (frame.name === name) frame.remove(); };

export function frameState(name) {
  const frame = [...document.querySelectorAll('iframe')].find(item => item.name === name);
  return {present: Boolean(frame), loaded: frame?.dataset.loaded === 'yes'};
}

export const frameName = () => window.name;

// Reads the IDs the Hub gives to regions and centers, picking the region when the Center
// list has not been filled yet. spec: {path, region, codes}
export function readScope(spec) {
  const visible = element => element.getClientRects().length > 0;
  if (/\/(?:login|signin|sign-in)(?:\/|$)/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type="password"]')].some(visible)) return {login: true};
  if (location.pathname.toLowerCase().replace(/\/$/, '') !== spec.path.toLowerCase()) return {waiting: 'path'};
  if (document.readyState === 'loading') return {waiting: 'loading'};
  const plain = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const names = {nationwide: 'nationwide', 'nation wide': 'nationwide', 'toan quoc': 'nationwide', north: 'north', 'mien bac': 'north', south: 'south', 'mien nam': 'south'};
  const regionOf = text => names[plain(text).replace(/^(?:region|vung) /, '')];
  const identity = value => /^(?:number:|string:)?(\d{1,9})$/.exec(String(value ?? '').trim())?.[1];
  const wanted = new Map(spec.codes.map(code => [code.toUpperCase(), code]));
  const regions = {}, centers = {};
  const note = (text, value) => {
    const id = identity(value);
    if (id === undefined) return;
    const region = regionOf(text);
    if (region) regions[region] ??= id;
    for (const part of String(text ?? '').toUpperCase().split(/[\s,;|()\[\]:–]+/)) if (wanted.has(part)) centers[wanted.get(part)] ??= id;
  };
  const lists = [...document.querySelectorAll('select')];
  for (const list of lists) {
    const options = [...list.options].filter(option => identity(option.value) !== undefined);
    // Some lists number their options by position; those numbers are not the Hub's IDs.
    const counted = options.length > 4 && new Set(options.map(option => Number(identity(option.value)) - option.index)).size === 1 && Number(identity(options[0].value)) < 2;
    if (!counted) for (const option of options) note(option.textContent, option.value);
  }
  for (const input of document.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
    note((input.labels?.[0] ?? input.closest('label, li, tr') ?? input.parentElement)?.textContent, input.value);
  }
  for (const item of document.querySelectorAll('[data-value], [data-id]')) note(item.textContent, item.getAttribute('data-value') ?? item.getAttribute('data-id'));

  const box = lists.find(list => ['north', 'south'].every(name => [...list.options].some(option => regionOf(option.textContent) === name)));
  const target = box && [...box.options].find(option => regionOf(option.textContent) === spec.region);
  if (target && window.zhnRegion !== spec.region) {
    window.zhnRegion = spec.region;
    box.value = target.value;
    box.dispatchEvent(new Event('input', {bubbles: true}));
    box.dispatchEvent(new Event('change', {bubbles: true}));
  }
  // The page model still lists its choices when the dropdown shows no usable value.
  if (Object.keys(centers).length < spec.codes.length && window.angular) {
    const seen = new Set();
    const scan = (value, depth) => {
      if (!value || typeof value !== 'object' || seen.has(value) || seen.size > 20000 || value === window || value.nodeType) return;
      seen.add(value);
      if (Array.isArray(value)) {
        if (value.length > 1000) return;
        for (const item of value) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          const keys = Object.keys(item).slice(0, 60);
          const key = ['centerid', 'regionid', 'id', 'value', 'key'].map(name => keys.find(entry => entry.toLowerCase() === name)).find(Boolean);
          if (key) for (const entry of keys) if (entry !== key && typeof item[entry] === 'string') note(item[entry], item[key]);
        }
        return;
      }
      if (depth > 2) return;
      for (const key of Object.keys(value).slice(0, 200)) if (!key.startsWith('$')) scan(value[key], depth + 1);
    };
    try {
      const pending = [window.angular.element(document.querySelector('[ng-app]') ?? document.documentElement).injector().get('$rootScope')];
      for (let visited = 0; pending.length && visited < 2000; visited++) {
        const scope = pending.pop();
        scan(scope, 0);
        for (let child = scope.$$childHead; child; child = child.$$nextSibling) pending.push(child);
      }
    } catch {}
  }
  return {regions, centers, complete: document.readyState === 'complete'};
}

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
    .find(({item, options}) => options.length > 1 && options.length >= item.options.length - 1 && !options.every(option => /^20\d\d$/.test(option.textContent.trim())));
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
    search.click();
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

  // `watched` tells whether the page lets us see its unfinished requests at all.
  let busy = false, watched = false;
  try {
    const service = window.angular?.element(document.querySelector('[ng-app]') ?? document.documentElement).injector()?.get('$http');
    busy = service?.pendingRequests.length > 0 || window.jQuery?.active > 0;
    watched = Boolean(service) || Number.isInteger(window.jQuery?.active);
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

  // Page buttons differ from report to report: numbers, words, arrows or icons only.
  const label = element => element.textContent.length < 40 ? element.textContent.replace(/\s+/g, ' ').trim() : '';
  const isNumber = element => /^\d{1,5}$/.test(label(element));
  const buttons = bar => [...bar.querySelectorAll('a, button, li, [role="button"], [ng-click], [onclick]')].filter(element => visible(element) && !element.querySelector('a, button, [role="button"]'));
  const bars = [...document.querySelectorAll('ul, ol, nav, div, td, p')].filter(element => {
    if (element.contains(holder) || holder.contains(element) || element.textContent.length > 400 || !visible(element)) return false;
    if (/pagina|pager|paging/i.test(element.className)) return true;
    const numbers = buttons(element).filter(isNumber).map(item => Number(label(item)));
    return numbers.length > 1 && numbers.includes(1) && numbers.every((value, index) => !index || value > numbers[index - 1]);
  });
  const following = bars.filter(after);
  const items = [...new Set((following.length ? following : bars).flatMap(buttons))];
  const trail = element => [element, element.parentElement, element.parentElement?.parentElement].filter(node => node && !bars.includes(node) && !node.contains(holder));
  const enabled = element => trail(element).every(node => !node.disabled && node.getAttribute('aria-disabled') !== 'true' && !/(?:^|[\s_-])disabled(?:$|[\s_-])/i.test(node.className));
  const current = items.find(element => isNumber(element) && trail(element).some(node => /(?:^|[\s_-])(?:active|current|selected)(?:$|[\s_-])/i.test(node.className) || /^(?:page|true)$/.test(node.getAttribute('aria-current') ?? '')));
  const page = current ? Number(label(current)) : count?.end ? (count.start - 1) / (count.end - count.start + 1) + 1 : 0;
  const words = element => [label(element), element.getAttribute('aria-label'), element.title].filter(Boolean).join(' ');
  const shape = element => trail(element).concat(...element.querySelectorAll('*')).map(node => [node.getAttribute('class'), node.getAttribute('data-icon'), node.getAttribute('href')].join(' ')).join(' ');
  const last = element => /\blast\b|cuối|>>|»»|⏭/i.test(words(element)) || /double|fast-forward|step-forward|last/i.test(shape(element));
  const kinds = [
    element => page > 0 && isNumber(element) && Number(label(element)) === page + 1,
    element => /\bnext\b|(?:trang )?(?:sau|tiếp)$/i.test(words(element)),
    element => /^[>›→❯▶]$/.test(label(element)),
    element => !isNumber(element) && /(?:^|[\s_-])next(?:$|[\s_-])|(?:angle|chevron|arrow|caret)[\w-]*right|right-?(?:arrow|outlined)|navigate_next/i.test(shape(element) + ' ' + label(element)),
    element => label(element) === '»'
  ];
  const next = count?.end && count.end >= count.total ? undefined
    : kinds.map(kind => items.filter(element => kind(element) && (isNumber(element) || !last(element)))).find(list => list.length)?.find(enabled);
  if (spec.next && next) {
    next.click();
    return {clicked: true};
  }
  return {
    headers, count: rows.length, busy, watched, empty: empty || count?.total === 0, start: count?.start, end: count?.end, total: count?.total ?? null, more: Boolean(next), address: location.href,
    mark: JSON.stringify([rows.length, rows[0], rows.at(-1), count?.start, count?.total]), rows: spec.rows ? rows : undefined
  };
}

// Works the report's own "rows per page" list, native or drawn by the page.
export function growPage() {
  const visible = element => element.getClientRects().length > 0;
  const value = element => Number(/^\d{1,5}/.exec(element.textContent.trim())?.[0]);
  const best = options => options.reduce((most, option) => value(option) > value(most) ? option : most);
  for (const list of document.querySelectorAll('select')) {
    const options = [...list.options].filter(option => /^\d{1,5}$/.test(option.textContent.trim()));
    if (options.length < 2 || options.length < list.options.length - 1 || options.every(option => /^20\d\d$/.test(option.textContent.trim()))) continue;
    const option = best(options);
    if (option.selected) return {size: 0};
    list.value = option.value;
    list.dispatchEvent(new Event('input', {bubbles: true}));
    list.dispatchEvent(new Event('change', {bubbles: true}));
    return {size: value(option)};
  }
  const choices = [...document.querySelectorAll('.ant-select-item-option, [role="listbox"] [role="option"]')].filter(option => visible(option) && /^\d{1,5}\b/.test(option.textContent.trim()));
  if (choices.length > 1) {
    const option = best(choices);
    option.click();
    return {size: value(option)};
  }
  const box = document.querySelector('[class*="pagination"] .ant-select-selector, [class*="pagination"] [role="combobox"]');
  if (!box) return null;
  box.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
  return {opening: true};
}

// Describes how a report page is built, never what it says, so that a report this
// extension cannot read can be fixed from one screenshot.
export function describePage() {
  const visible = element => element.getClientRects().length > 0;
  const names = address => { try { const url = new URL(address, location.href); return url.pathname.replace(/\d{3,}/g, '#') + '?' + [...new Set(url.searchParams.keys())].join(','); } catch { return '?'; } };
  const list = (title, values) => values.length ? title + ' ' + values.join(' ') : '';
  const buttons = [...document.querySelectorAll('a, button, li, [role="button"]')].filter(element => visible(element) && !element.closest('table, nav[class*="side"], aside') && !element.querySelector('a, button'))
    .filter(element => /^\d{1,5}$|^[<>«»‹›…. ]+$|^(?:next|prev|previous|first|last|trước|sau|đầu|cuối)$/i.test(element.textContent.trim()) || /pagina|pager|paging/i.test(element.parentElement?.className + ' ' + element.className));
  const calls = performance.getEntriesByType('resource').filter(entry => ['xmlhttprequest', 'fetch'].includes(entry.initiatorType)).map(entry => names(entry.name));
  return [location.host.replace(/^.*:/, 'cổng ') + ' ' + names(location.href),
    list('bảng', [...document.querySelectorAll('table')].slice(0, 6).map(table => table.rows.length + 'x' + (table.rows[0]?.cells.length ?? 0))),
    list('ô chọn', [...document.querySelectorAll('select')].slice(0, 10).map(box => box.options.length + (box.multiple ? '*' : ''))),
    list('nút trang', buttons.slice(0, 14).map(element => '[' + (/^[\d<>«»‹›…. ]{1,8}$/.test(element.textContent.trim()) ? element.textContent.trim() : element.tagName.toLowerCase()) +
      ' ' + String(element.querySelector('i, svg, span')?.getAttribute('class') ?? element.className).slice(0, 40).trim() + ']')),
    list('gọi', [...new Set(calls)].slice(-5)), window.angular ? 'angular' : '', document.querySelector('[class*="ant-"]') ? 'antd' : ''].filter(Boolean).join(' · ').slice(0, 1200);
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
  if (window.__zhnInvoices) window.fetch = window.__zhnInvoices.fetch;
  delete window.__zhnInvoices;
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

// The tool searches the month at least twice, 50 invoices at a time and 5 seconds apart, and
// shows its list only at the end. This keeps a copy of the answers it gets, so that the pull
// can end after the first search when that one is already complete.
export function watchInvoiceTool() {
  const real = window.fetch, parts = new Map();
  window.__zhnInvoices = {fetch: real, parts};
  window.fetch = async (...request) => {
    const response = await real.apply(window, request);
    try {
      const {pathname, searchParams} = new URL(request[0], location.href);
      if (pathname === '/api/query/invoices/sold' && searchParams.get('sort') === 'tdlap:desc' && response.status === 200) {
        const {datas = [], total, state} = await response.clone().json(), search = searchParams.get('search');
        if (!searchParams.has('state')) parts.set(search, {rows: new Map(), until: /tdlap=le=([\d/]+)/.exec(search)?.[1] ?? ''});
        const part = parts.get(search);
        for (const row of datas) part.rows.set([row.nbmst, row.khmshdon, row.khhdon, row.shdon].join('|'), row);
        Object.assign(part, {total: part.total ?? total, done: !state || !datas.length});
      }
    } catch {}
    return response;
  };
}

export function startInvoiceTool(register) {
  const panel = document.getElementById('qtt-hd-host')?.shadowRoot, button = panel?.getElementById('bfind');
  if (!button) return false;
  panel.getElementById('kmtt').checked = register;
  button.click();
  return true;
}

export function readInvoiceTool(key, to, first, last) {
  const tool = window.__qttHD, panel = document.getElementById('qtt-hd-host')?.shadowRoot;
  if (!tool || !panel) return document.readyState === 'complete' ? {gone: true} : null;
  const open = id => { const element = panel.getElementById(id); return Boolean(element) && !element.hidden; };
  const text = id => open(id) ? panel.getElementById(id).textContent.trim() : '';
  const {state} = tool;
  const fields = ['khmshdon', 'khhdon', 'shdon', 'tthai', 'tdlap', 'nky', 'ttxly', 'mhdon', 'nbten', 'nbmst', 'nmten', 'nmtnmua', 'nmmst', 'tgtcthue', 'tgtthue', 'tgtttbso'];
  const keep = rows => ({rows: rows.map(row => Object.fromEntries(fields.map(name => [name, row[name] ?? null])))});
  const parts = [...window.__zhnInvoices?.parts.values() ?? []], part = parts.at(-1);
  // Complete means that every part holds as many different invoices as the portal counts and
  // that no number is missing between the first and the last one of any series.
  const all = parts.flatMap(({rows}) => [...rows.values()]), series = new Map();
  for (const row of all) {
    const name = [row.nbmst, row.khmshdon, row.khhdon].join('|');
    if (!series.has(name)) series.set(name, new Set());
    series.get(name).add(Number(row.shdon));
  }
  const whole = [...series.values()].every(numbers => {
    let low = Infinity, high = -Infinity;
    for (const number of numbers) { low = Math.min(low, number); high = Math.max(high, number); }
    return high - low + 1 === numbers.size;
  });
  const searched = part?.until === to && parts.every(({done}) => done);
  if (searched && all.length && whole && parts.every(({rows, total}) => rows.size === total)) {
    // The tool searches from one day earlier because the portal keeps UTC time.
    const local = row => new Date(Date.parse(row.tdlap) + 7 * 3600000).toJSON()?.slice(0, 10);
    return keep(all.filter(row => { const date = local(row); return !date || date >= first && date <= last; }).sort((a, b) => String(b.tdlap).localeCompare(String(a.tdlap))));
  }
  if (state.busy) {
    return {busy: true, captcha: open('cap'), relogin: open('relog'), percent: open('scan') ? text('scanpct') : '', slowed: text('scant').includes('giới hạn nhịp'),
      part: part && {got: part.rows.size, total: part.total, until: part.until}, again: searched};
  }
  if (!state.dkKey) return {error: text('msg') || 'công cụ dừng mà không có kết quả.'};
  if (state.dkKey !== key) return {changed: true};
  if (text('rescanhint')) return {partial: true};
  return keep(state.rows);
}

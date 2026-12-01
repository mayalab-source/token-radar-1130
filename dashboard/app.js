// Token Radar's page: the ranked board, a filter, a detail panel for one protocol, and the model's
// calibration table. It reads the build's local data (data.js, written from board.json) and draws every
// byte it shows: it fetches nothing from a network, imports nothing and loads no outside asset.
(function () {
  'use strict';

  // The model's constants, mirroring lib/model.ts, for a page opened without a build's data alongside.
  var DEFAULTS = {
    base_multiple: 0.25,
    growth_weight: 0.5,
    growth_floor: -60,
    growth_cap: 120,
    maturity_floor: 0.6,
    maturity_range: 0.4,
    maturity_days: 1095,
    unknown_age_days: 365,
    multiple_floor: 0.05,
    multiple_cap: 1.5
  };

  var SORT_KEYS = ['implied', 'name', 'tvl', 'growth', 'age', 'multiple', 'mcap'];
  var view = { q: '', category: 'all', tab: 'pre', sort: 'implied', dir: -1, open: null };
  var DATA = null;
  var M = valuesOf(null);
  var mount = document.getElementById('board');
  var dialog = null;

  // ---------------------------------------------------------------- small helpers

  function valuesOf(model) {
    var out = {}, key;
    for (key in DEFAULTS) out[key] = DEFAULTS[key];
    if (model) for (key in DEFAULTS) if (typeof model[key] === 'number' && isFinite(model[key])) out[key] = model[key];
    return out;
  }

  function usd(n) {
    if (typeof n !== 'number' || !isFinite(n)) return 'n/a';
    var a = Math.abs(n), sign = n < 0 ? '-' : '';
    if (a >= 1e9) return sign + '$' + (a / 1e9).toFixed(a >= 1e11 ? 1 : 2) + 'B';
    if (a >= 1e6) return sign + '$' + (a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return sign + '$' + Math.round(a / 1e3) + 'K';
    return sign + '$' + Math.round(a);
  }

  function exactUsd(n) {
    if (typeof n !== 'number' || !isFinite(n)) return 'n/a';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function pct(n) {
    if (typeof n !== 'number' || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(1) + '%';
  }

  function arrow(n) {
    return n > 0 ? '▲' : n < 0 ? '▼' : '•';
  }

  function ageText(days) {
    if (typeof days !== 'number' || !isFinite(days)) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    if (days >= 60) return Math.round(days / 30) + 'mo';
    return Math.round(days) + 'd';
  }

  function fixed(n, places) {
    if (typeof n !== 'number' || !isFinite(n)) return 'n/a';
    return n.toFixed(places);
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function put(parent) {
    for (var i = 1; i < arguments.length; i++) {
      var kid = arguments[i];
      if (kid === null || kid === undefined || kid === false) continue;
      if (Array.isArray(kid)) { put.apply(null, [parent].concat(kid)); continue; }
      parent.appendChild(kid);
    }
    return parent;
  }

  function label(category) {
    return category || 'Other';
  }

  // ---------------------------------------------------------------- a row's own figures

  function multipleOf(row) {
    if (row.model && typeof row.model.base_multiple === 'number') return row.model.base_multiple;
    if (typeof row.base_multiple === 'number') return row.base_multiple;
    return M.base_multiple;
  }

  function growthOf(row) {
    var raw = typeof row.change_7d === 'number' && isFinite(row.change_7d) ? row.change_7d : 0;
    return Math.min(M.growth_cap, Math.max(M.growth_floor, raw));
  }

  // The arithmetic that wrote board.json, run again here so the page can show its own work.
  function recompute(row) {
    var growth = growthOf(row);
    var growthMult = 1 + (growth / 100) * M.growth_weight;
    var age = typeof row.age_days === 'number' && isFinite(row.age_days) ? row.age_days : M.unknown_age_days;
    var maturityMult = M.maturity_floor + (Math.min(Math.max(age, 0), M.maturity_days) / M.maturity_days) * M.maturity_range;
    var value = Math.max(1, Math.round(row.tvl_usd * multipleOf(row) * growthMult * maturityMult));
    return { growth: growth, growthMult: growthMult, maturityMult: maturityMult, value: value };
  }

  function planOf(row) {
    return Array.isArray(row.farm_steps) ? row.farm_steps : [];
  }

  // ---------------------------------------------------------------- filtering and sorting

  function haystack(row) {
    return [row.name, row.slug, row.category, (row.chains || []).join(' ')].join(' ').toLowerCase();
  }

  function filtered(list) {
    var q = view.q.trim().toLowerCase();
    return list.filter(function (row) {
      if (view.category !== 'all' && label(row.category) !== view.category) return false;
      return q === '' || haystack(row).indexOf(q) >= 0;
    });
  }

  function rowsNow() {
    return view.tab === 'live' ? DATA.live : DATA.rows;
  }

  function keyOf(row, key) {
    if (key === 'name') return String(row.name).toLowerCase();
    if (key === 'tvl') return row.tvl_usd;
    if (key === 'growth') return typeof row.change_7d === 'number' ? row.change_7d : -Infinity;
    if (key === 'age') return typeof row.age_days === 'number' ? row.age_days : Infinity;
    if (key === 'multiple') return multipleOf(row);
    if (key === 'mcap') return typeof row.mcap_usd === 'number' ? row.mcap_usd : -Infinity;
    return row.implied_value_usd;
  }

  function sorted(list) {
    return list.slice().sort(function (a, b) {
      var av = keyOf(a, view.sort), bv = keyOf(b, view.sort);
      if (av < bv) return -view.dir;
      if (av > bv) return view.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function categories() {
    var seen = {}, out = [], i, key;
    for (i = 0; i < DATA.rows.length; i++) {
      key = label(DATA.rows[i].category);
      if (!seen[key]) { seen[key] = 1; out.push(key); }
    }
    return out.sort();
  }

  // ---------------------------------------------------------------- data

  function fromBoard(payload) {
    var rows = Array.isArray(payload) ? payload : (payload && payload.rows) || [];
    return {
      as_of: '', source: 'board.json', floor_usd: 0, model: null, model_version: 'board.json',
      watchlist_size: null, board_size: rows.length, early_size: null, live_size: 0,
      rows: rows, live: [], calibration: null
    };
  }

  function readJson(paths, ok, fail) {
    if (typeof fetch !== 'function') return fail();
    var i = 0;
    function attempt() {
      if (i >= paths.length) return fail();
      var path = paths[i++], request;
      try { request = fetch(path); } catch (error) { return attempt(); }
      request.then(function (response) {
        if (!response.ok) throw new Error('no data at ' + path);
        return response.json();
      }).then(ok).catch(attempt);
    }
    attempt();
  }

  function boot(data) {
    DATA = data;
    DATA.rows = Array.isArray(DATA.rows) ? DATA.rows : [];
    DATA.live = Array.isArray(DATA.live) ? DATA.live : [];
    DATA.board_size = typeof DATA.board_size === 'number' ? DATA.board_size : DATA.rows.length;
    DATA.live_size = typeof DATA.live_size === 'number' ? DATA.live_size : DATA.live.length;
    M = valuesOf(DATA.model);
    dialog = buildDialog();
    readHash();
    var wanted = view.open;
    view.open = null;
    render();
    if (wanted) openRow(wanted);
    mount.setAttribute('aria-busy', 'false');
  }

  function missing() {
    mount.textContent = '';
    mount.setAttribute('aria-busy', 'false');
    var brand = el('div', 'brand');
    put(brand, el('span', 'mark'), el('span', null, 'Token Radar'));
    var head = el('header', 'top');
    head.appendChild(brand);
    var shell = el('div', 'shell');
    put(shell, head, el('div', 'notice',
      'No board data yet. Run main.ts (MAKEFUN_OUTPUT_DIR=out node main.ts --input snapshot.json) so it writes board.json and data.js beside this page, then open the page again. Nothing here comes from a network.'));
    mount.appendChild(shell);
  }

  // ---------------------------------------------------------------- header, lede, controls

  function header() {
    var meta = el('div', 'top-meta');
    put(meta,
      el('span', null, 'Snapshot ' + (DATA.as_of || 'local board')),
      el('span', null, /defillama/i.test(String(DATA.source)) ? 'DefiLlama protocol index' : 'board.json'),
      el('span', null, 'Model ' + (DATA.model_version || 'board.json')));

    var brand = el('div', 'brand');
    put(brand, el('span', 'mark'), el('span', null, 'Token Radar'));
    return put(el('header', 'top'), brand, meta);
  }

  function lede() {
    var text = 'The watchlist is the floor: every protocol DefiLlama records no token for, at or above ' +
      usd(DATA.floor_usd || 50000000) + ' of TVL. The early radar adds the pre-token protocols below that floor, and the protocols whose token already trades are set aside with their market caps. ' +
      'An implied value is this entry\'s own arithmetic on the snapshot\'s figures: not a price, and not a promise.';

    var facts = el('div', 'facts');
    function fact(name, value) {
      var box = el('div', 'fact');
      put(box, el('span', null, name), el('b', null, value));
      return box;
    }
    var items = [];
    if (typeof DATA.watchlist_size === 'number') items.push(fact('Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size));
    items.push(fact('Rows ranked', String(DATA.board_size)));
    if (typeof DATA.early_size === 'number') items.push(fact('Early, below the floor', String(DATA.early_size)));
    if (DATA.live.length > 0) items.push(fact('Live tokens set aside', String(DATA.live_size)));
    if (!DATA.as_of) items.push(fact('Data', 'board.json'));
    put.apply(null, [facts].concat(items));

    var intro = el('div');
    put(intro, el('h1', null, DATA.board_size + ' protocols without a token, ranked by what a launch could be worth'), el('p', null, text));
    return put(el('section', 'lede'), intro, facts);
  }

  function controls() {
    var searchLabel = el('label', null, 'Search');
    searchLabel.setAttribute('for', 'q');
    var search = el('input');
    search.type = 'search';
    search.id = 'q';
    search.value = view.q;
    search.placeholder = 'Name, category or chain';
    search.setAttribute('aria-label', 'Search the board');
    search.addEventListener('input', function () { view.q = search.value; writeHash(); render(); });

    var catLabel = el('label', null, 'Category');
    catLabel.setAttribute('for', 'category');
    var select = el('select');
    select.id = 'category';
    select.setAttribute('aria-label', 'Filter by category');
    var all = el('option', null, 'All categories');
    all.value = 'all';
    select.appendChild(all);
    var cats = categories();
    for (var i = 0; i < cats.length; i++) {
      var option = el('option', null, cats[i]);
      option.value = cats[i];
      if (cats[i] === view.category) option.selected = true;
      select.appendChild(option);
    }
    select.addEventListener('change', function () { view.category = select.value; writeHash(); render(); });

    function tab(name, text) {
      var button = el('button', null, text);
      button.type = 'button';
      button.setAttribute('aria-pressed', view.tab === name ? 'true' : 'false');
      button.addEventListener('click', function () {
        if (view.tab === name) return;
        view.tab = name;
        view.sort = name === 'live' ? 'mcap' : 'implied';
        view.dir = -1;
        writeHash();
        render();
      });
      return button;
    }

    var shown = filtered(rowsNow()).length;
    var count = el('span', 'count', view.tab === 'pre'
      ? shown + ' of ' + DATA.rows.length + ' rows shown'
      : shown + ' of ' + DATA.live.length + ' live protocols');

    return put(el('div', 'controls'),
      put(el('div', 'field'), searchLabel, search),
      put(el('div', 'field'), catLabel, select),
      put(el('div', 'field'), el('span', 'sub', 'Token status'), put(el('div', 'tabs'), tab('pre', 'Pre-token'), tab('live', 'Live token'))),
      count);
  }

  // ---------------------------------------------------------------- the board

  function sortButton(key, name) {
    var button = el('button', null, name);
    button.type = 'button';
    if (view.sort === key) button.appendChild(el('span', 'sorted', view.dir < 0 ? ' ↓' : ' ↑'));
    button.addEventListener('click', function () {
      if (view.sort === key) view.dir = -view.dir;
      else { view.sort = key; view.dir = key === 'name' ? 1 : -1; }
      render();
    });
    var th = el('th');
    th.setAttribute('data-key', key);
    th.appendChild(button);
    return th;
  }

  function boardRow(row, max) {
    var growth = row.change_7d;
    var tone = typeof growth !== 'number' ? 'flat' : growth > 0 ? 'up' : growth < 0 ? 'down' : 'flat';

    var nameCell = el('td', 'name');
    put(nameCell,
      el('b', null, row.name),
      el('span', 'sub', label(row.category) + ' · ' + ((row.chains && row.chains.length) ? row.chains.slice(0, 2).join(', ') : 'chain unlisted')));

    var growthCell = el('td', 'num ' + tone, (typeof growth === 'number' ? arrow(growth) + ' ' : '') + pct(growth));
    growthCell.title = typeof growth === 'number' ? growth.toFixed(2) + '% over seven days against TVL' : 'no seven-day figure reported';

    var tvlCell = el('td', 'num', usd(row.tvl_usd));
    tvlCell.title = exactUsd(row.tvl_usd);

    var multipleCell = el('td', 'num', fixed(multipleOf(row), 3));
    multipleCell.title = 'market cap ÷ TVL: the multiple this row was scored with';

    var implied = el('td');
    var bar = el('div', 'bar');
    var fill = el('i');
    fill.style.width = Math.max(2, Math.round((row.implied_value_usd / max) * 100)) + '%';
    bar.appendChild(fill);
    var figure = el('b', null, usd(row.implied_value_usd));
    figure.title = exactUsd(row.implied_value_usd);
    put(implied, put(el('div', 'implied'), bar, figure));

    var tr = el('tr');
    tr.setAttribute('data-open', view.open === row.slug ? 'true' : 'false');
    tr.setAttribute('data-slug', row.slug);
    tr.tabIndex = 0;
    tr.setAttribute('aria-label', 'Open the detail for ' + row.name);
    tr.addEventListener('click', function () { openRow(row.slug); });
    tr.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openRow(row.slug); }
    });

    put(tr,
      el('td', 'num rank', String(row.rank)),
      nameCell,
      tvlCell,
      growthCell,
      el('td', 'num col-age', ageText(row.age_days)),
      multipleCell,
      implied);
    return tr;
  }

  function liveRow(row) {
    var growth = row.change_7d;
    var tone = typeof growth !== 'number' ? 'flat' : growth > 0 ? 'up' : growth < 0 ? 'down' : 'flat';
    var nameCell = el('td', 'name');
    put(nameCell,
      el('b', null, row.name),
      el('span', 'sub', label(row.category) + ' · ' + ((row.chains && row.chains.length) ? row.chains.slice(0, 2).join(', ') : 'chain unlisted')));
    var tvl = el('td', 'num', usd(row.tvl_usd));
    tvl.title = exactUsd(row.tvl_usd);
    var mcap = el('td', 'num', usd(row.mcap_usd));
    mcap.title = exactUsd(row.mcap_usd);
    var chipCell = el('td', 'col-chip');
    chipCell.appendChild(el('span', 'chip green', 'trades'));
    return put(el('tr'), el('td', 'num rank', '—'), nameCell, tvl,
      el('td', 'num ' + tone, (typeof growth === 'number' ? arrow(growth) + ' ' : '') + pct(growth)), mcap, chipCell);
  }

  function boardPanel() {
    var list = sorted(filtered(rowsNow()));

    if (list.length === 0) {
      var empty = el('div', 'empty');
      put(empty, el('h2', null, 'Nothing matches that filter'), el('p', null, 'Clear the search or pick another category to see the board again.'));
      var reset = el('button', 'button primary', 'Clear filters');
      reset.type = 'button';
      reset.addEventListener('click', function () { view.q = ''; view.category = 'all'; writeHash(); render(); });
      empty.appendChild(reset);
      return put(el('div', 'panel'), empty);
    }

    var head = el('tr');
    if (view.tab === 'live') {
      put(head, el('th', null, 'Status'), sortButton('name', 'Protocol'), sortButton('tvl', 'TVL'),
        sortButton('growth', '7d change'), sortButton('mcap', 'Market cap'), el('th', 'col-chip', 'Token'));
    } else {
      put(head, sortButton('implied', 'Rank'), sortButton('name', 'Protocol'), sortButton('tvl', 'TVL'),
        sortButton('growth', '7d change'), sortButton('age', 'Age'), sortButton('multiple', 'Multiple'),
        sortButton('implied', 'Implied value'));
    }
    var heads = head.querySelectorAll('th');
    for (var h = 0; h < heads.length; h++) {
      var key = heads[h].getAttribute('data-key');
      heads[h].setAttribute('aria-sort', key === null ? 'none' : key === view.sort ? (view.dir > 0 ? 'ascending' : 'descending') : 'none');
    }

    var max = list[0].implied_value_usd > 0 ? list[0].implied_value_usd : 1;
    var body = el('tbody');
    for (var i = 0; i < list.length; i++) body.appendChild(view.tab === 'live' ? liveRow(list[i]) : boardRow(list[i], max));

    var caption = el('caption', null, view.tab === 'live'
      ? 'Token live: these protocols already trade, so the market cap beside them is a fact, and they sit outside the pre-token ranking.'
      : 'Pre-token protocols, strongest implied value first. Every row here records no token on DefiLlama. Select a row for its numbers and its farm plan.');

    var table = el('table');
    put(table, caption, put(el('thead'), head), body);
    return put(el('div', 'panel'), put(el('div', 'scroll'), table));
  }

  // ---------------------------------------------------------------- the model and its calibration

  function mid(values) {
    if (values.length === 0) return 0;
    var sortedValues = values.slice().sort(function (a, b) { return a - b; });
    var half = sortedValues.length >> 1;
    return sortedValues.length % 2 === 0 ? (sortedValues[half - 1] + sortedValues[half]) / 2 : sortedValues[half];
  }

  // The build's own calibration table; without one, the multiples the rows actually carry.
  function calibration() {
    var cal = DATA.calibration;
    if (cal && Array.isArray(cal.cells) && cal.cells.length > 0) {
      return { cells: cal.cells, overall: typeof cal.overall === 'number' ? cal.overall : M.base_multiple, traded: true };
    }
    var groups = {}, key, i, cells = [];
    for (i = 0; i < DATA.rows.length; i++) {
      key = label(DATA.rows[i].category);
      if (!groups[key]) groups[key] = [];
      groups[key].push(multipleOf(DATA.rows[i]));
    }
    for (key in groups) {
      var med = mid(groups[key]);
      cells.push({ category: key, samples: groups[key].length, median: med, multiple: med });
    }
    cells.sort(function (a, b) { return b.multiple - a.multiple || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0); });
    return { cells: cells, overall: M.base_multiple, traded: false };
  }

  function modelPanel() {
    var cal = calibration();
    var box = el('section', 'panel model');
    put(box, el('h2', null, 'How implied value is computed'));
    put(box, el('p', null,
      'One function scores every row: no protocol name is handled differently and no row is hand-picked. Its inputs are the figures the snapshot carries and the sector the protocol sits in.'));

    var formula = el('div', 'formula');
    formula.textContent =
      'implied = round( tvl_usd × multiple(category) × turnover(volume)\n' +
      '                 × (1 + clamp(change_7d, ' + M.growth_floor + ', ' + M.growth_cap + ') / 100 × ' + M.growth_weight + ')\n' +
      '                 × (' + M.maturity_floor + ' + min(age_days, ' + M.maturity_days + ') / ' + M.maturity_days + ' × ' + M.maturity_range + ') )';
    put(box, formula);

    put(box, el('p', null,
      'multiple(category) is the median market cap ÷ TVL of the protocols in the same category whose token already trades. ' +
      'A category with fewer than three such protocols borrows the whole market\'s median of ' + fixed(cal.overall, 3) + ' instead, and every answer is clipped to ' +
      fixed(M.multiple_floor, 2) + '–' + fixed(M.multiple_cap, 2) + ', so one lucky name cannot set a sector\'s price.'));

    put(box, el('p', null,
      'Turnover is volume ÷ TVL, worth at most ±6% and exactly neutral on a record that carries no volume, which is every record in this snapshot. ' +
      'Growth is the protocol\'s seven-day TVL change, clamped and taken at half strength, so a spike or a collapse cannot decide a row alone. ' +
      'Age is the days DefiLlama has tracked the protocol, curving from ' + fixed(M.maturity_floor, 2) + ' at launch to ' + fixed(M.maturity_floor + M.maturity_range, 2) +
      ' after three years; a record with no listing date counts as ' + M.unknown_age_days + ' days.'));

    var chip = el('p', 'median-chip');
    put(chip, el('span', null, cal.traded ? 'Whole market median mcap ÷ TVL' : 'Base multiple in use'), el('b', null, fixed(cal.overall, 3)));
    put(box, chip);

    var shown = cal.cells.slice(0, 10);
    var table = el('table');
    var caption = el('caption', null, cal.traded
      ? 'Sector multiples, strongest first, from ' + cal.cells.length + ' categories that already trade' + (cal.cells.length > shown.length ? '; the first ' + shown.length + ' are shown' : '')
      : 'Multiple applied to each row, strongest first, grouped by category');
    var head = el('tr');
    put(head, el('th', null, 'Category'), el('th', 'num', cal.traded ? 'Traded' : 'Rows'), el('th', 'num', 'Median mcap ÷ TVL'), el('th', 'num', 'Multiple used'));
    var body = el('tbody');
    for (var i = 0; i < shown.length; i++) {
      put(body, put(el('tr'),
        el('td', null, shown[i].category),
        el('td', 'num', String(shown[i].samples)),
        el('td', 'num', fixed(shown[i].median, 3)),
        el('td', 'num', fixed(shown[i].multiple, 3))));
    }
    if (shown.length === 0) put(body, put(el('tr'), el('td', null, 'No category trades in this snapshot.')));
    put(table, caption, put(el('thead'), head), body);
    put(box, put(el('div', 'cal'), table));

    put(box, el('p', 'note',
      'The watchlist is the floor, never a ceiling: the early rows are pre-token protocols below it, taken by TVL. The multiple a row carries is its sector\'s, and the value it produces is a claim about a token that does not exist yet.'));
    return box;
  }

  function foot() {
    return el('p', 'foot',
      'Source: the sealed DefiLlama protocol snapshot' + (DATA.as_of ? ' of ' + DATA.as_of : '') + ', scored by the model above and written to board.json; this page reads that data from its local files. ' +
      'No network, no framework, no outside asset. A row says a protocol records no token, never that it cannot have one.');
  }

  // ---------------------------------------------------------------- the detail panel

  function buildDialog() {
    var node = el('dialog', 'detail');
    node.id = 'detail';
    node.setAttribute('aria-labelledby', 'detail-title');
    node.addEventListener('close', function () {
      view.open = null;
      writeHash();
      markRows(null);
    });
    return node;
  }

  function markRows(slug) {
    var rows = mount.querySelectorAll('tbody tr[data-slug]');
    for (var i = 0; i < rows.length; i++) {
      rows[i].setAttribute('data-open', rows[i].getAttribute('data-slug') === slug ? 'true' : 'false');
    }
  }

  function figure(name, value, tone, key) {
    var box = el('div', key ? 'key' : null);
    put(box, el('span', null, name));
    var b = el('b', tone || null, value);
    box.appendChild(b);
    return box;
  }

  function detail(row) {
    var worked = recompute(row);
    var tone = typeof row.change_7d !== 'number' ? 'flat' : row.change_7d > 0 ? 'up' : row.change_7d < 0 ? 'down' : 'flat';

    var title = el('div');
    var heading = el('h2', null, row.name);
    heading.id = 'detail-title';
    put(title,
      el('div', 'rankline', 'Rank ' + row.rank + ' of ' + DATA.board_size + ' · records no token'),
      heading,
      el('p', 'sub', label(row.category) + ' · ' + ((row.chains && row.chains.length) ? row.chains.join(', ') : 'chain unlisted')));

    var close = el('button', 'close', 'Close');
    close.type = 'button';
    close.addEventListener('click', function () { dialog.close(); });

    var head = el('div', 'detail-head');
    put(head, title, close);

    var body = el('div', 'detail-body');

    var valueSection = el('section', 'detail-section');
    put(valueSection, el('h3', null, 'Implied value'));
    put(valueSection, put(el('div', 'equation'),
      figure('TVL now', usd(row.tvl_usd)),
      figure('Seven-day growth', (typeof row.change_7d === 'number' ? arrow(row.change_7d) + ' ' : '') + pct(row.change_7d), tone),
      figure('Age without a token', ageText(row.age_days)),
      figure('Multiple applied', fixed(multipleOf(row), 3)),
      figure('Growth multiplier', '× ' + fixed(worked.growthMult, 3)),
      figure('Maturity multiplier', '× ' + fixed(worked.maturityMult, 3)),
      figure('Implied value', usd(row.implied_value_usd), null, true)));

    var agree = worked.value === row.implied_value_usd;
    put(valueSection, el('p', 'note',
      'This page recomputes the row as ' + exactUsd(worked.value) + ' from the same figures, ' +
      (agree ? 'the number board.json carries.' : 'which differs from the ' + exactUsd(row.implied_value_usd) + ' in board.json.') +
      ' It is ' + exactUsd(row.tvl_usd) + ' of TVL × ' + fixed(multipleOf(row), 4) + ' × ' + fixed(worked.growthMult, 4) + ' × ' + fixed(worked.maturityMult, 4) + '.'));
    body.appendChild(valueSection);

    var planSection = el('section', 'detail-section');
    put(planSection, el('h3', null, 'How to farm it'));
    var list = el('ol', 'steps');
    var plan = planOf(row);
    for (var i = 0; i < plan.length; i++) {
      var text = String(plan[i]);
      var at = text.indexOf(' Cost: ');
      var action = at >= 0 ? text.slice(0, at) : text;
      var tail = at >= 0 ? text.slice(at + 1) : '';
      put(list, put(el('li'), el('b', null, action), tail ? el('span', 'cost', tail) : null));
    }
    if (plan.length === 0) put(list, el('li', null, 'This row carries no farm plan; the data file is older than the plan builder.'));
    put(planSection, list);
    body.appendChild(planSection);

    var record = el('section', 'detail-section');
    put(record, el('h3', null, 'What the record says'));
    var facts = [
      'Listed on ' + (row.listed_at || 'no date recorded') + (typeof row.age_days === 'number' ? ' (' + ageText(row.age_days) + ' ago)' : '') + '.',
      'Token on record: ' + (row.symbol ? row.symbol : 'none') + (row.gecko_id ? ' (CoinGecko ' + row.gecko_id + ')' : '') + '.',
      'Chains: ' + ((row.chains && row.chains.length) ? row.chains.join(', ') : 'none recorded') + '.',
      'Market cap on record: ' + (typeof row.mcap_usd === 'number' ? exactUsd(row.mcap_usd) : 'none') + '.'
    ];
    put(record, el('p', 'note', facts.join(' ')));
    body.appendChild(record);

    dialog.textContent = '';
    put(dialog, head, body);
    if (!dialog.isConnected) mount.appendChild(dialog);
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    close.focus();
  }

  function openRow(slug) {
    var row = null, i;
    for (i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) row = DATA.rows[i];
    if (!row) return;
    view.open = slug;
    writeHash();
    markRows(slug);
    detail(row);
  }

  // ---------------------------------------------------------------- location hash

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) view.q = params.get('q');
    if (params.get('category')) view.category = params.get('category');
    if (params.get('p')) { view.open = params.get('p'); view.tab = 'pre'; }
    if (params.get('tab') === 'live') view.tab = 'live';
    var sort = params.get('sort');
    if (sort && SORT_KEYS.indexOf(sort) >= 0) view.sort = sort;
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.tab === 'live') params.set('tab', 'live');
    if (view.open) params.set('p', view.open);
    var next = params.toString();
    try {
      window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
    } catch (error) {
      // a page opened from disk may refuse history state; the board still draws
    }
  }

  // ---------------------------------------------------------------- render

  function render() {
    if (dialog && dialog.open) dialog.close();
    view.open = null;
    mount.textContent = '';

    var shell = el('div', 'shell');
    put(shell, header(), lede(), controls(), boardPanel(), modelPanel(), foot());
    mount.appendChild(shell);
    if (dialog && !dialog.isConnected) mount.appendChild(dialog);
    document.title = DATA.board_size + ' pre-token protocols · Token Radar';
  }

  window.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && dialog && dialog.open) dialog.close();
  });

  // A link into the page (a filtered view, one protocol, the live tab) is read again when the hash moves.
  window.addEventListener('hashchange', function () {
    if (!DATA) return;
    readHash();
    var wanted = view.open;
    view.open = null;
    render();
    if (wanted) openRow(wanted);
  });

  mount.setAttribute('aria-busy', 'false');
  if (window.RADAR) boot(window.RADAR);
  else readJson(['../board.json', 'board.json'], function (payload) { boot(fromBoard(payload)); }, missing);
})();

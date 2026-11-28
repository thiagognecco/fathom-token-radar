(function () {
  const data = window.FATHOM;
  const status = document.getElementById('status');
  if (!data || !Array.isArray(data.rows)) {
    status.textContent = 'This page needs data.js beside the dashboard folder. Run main.ts, then open out/dashboard/index.html.';
    return;
  }

  const els = {
    q: document.getElementById('q'),
    cat: document.getElementById('cat'),
    sort: document.getElementById('sort'),
    watch: document.getElementById('watch'),
    watchLabel: document.getElementById('watch-label'),
    board: document.getElementById('mode-board'),
    trading: document.getElementById('mode-trading'),
    clear: document.getElementById('clear'),
    tbody: document.getElementById('tbody'),
    sheet: document.getElementById('sheet'),
    asof: document.getElementById('asof'),
    valueHead: document.getElementById('value-head'),
  };

  const state = readState();
  els.asof.textContent = `Snapshot ${data.as_of} · floor ${money(data.floor_usd)} · peer median ${factor(data.global_peer_multiple)} from ${data.global_peer_count} tokenized protocols`;

  els.q.addEventListener('input', () => { state.q = els.q.value; render(); });
  els.cat.addEventListener('change', () => { state.cat = els.cat.value; render(); });
  els.sort.addEventListener('change', () => { state.sort = els.sort.value; render(); });
  els.watch.addEventListener('change', () => { state.only = els.watch.checked; render(); });
  els.board.addEventListener('click', () => setMode('board'));
  els.trading.addEventListener('click', () => setMode('trading'));
  els.clear.addEventListener('click', () => {
    state.q = '';
    state.cat = '';
    state.only = false;
    state.sort = state.mode === 'trading' ? 'mcap' : 'rank';
    state.slug = '';
    render();
  });
  els.tbody.addEventListener('click', (event) => {
    const row = event.target.closest('tr[data-slug]');
    if (!row) return;
    state.slug = row.dataset.slug;
    state.view = 'board';
    render();
  });

  render();

  function setMode(mode) {
    state.mode = mode;
    state.view = 'board';
    state.slug = '';
    state.cat = '';
    state.only = false;
    state.sort = mode === 'trading' ? 'mcap' : 'rank';
    render();
  }

  function readState() {
    const params = new URLSearchParams(location.search);
    const view = params.get('view') === 'detail' ? 'detail' : 'board';
    const mode = params.get('mode') === 'trading' ? 'trading' : 'board';
    return {
      view,
      mode,
      q: params.get('q') || '',
      cat: params.get('cat') || '',
      only: params.get('only') === 'watch',
      sort: params.get('sort') || (mode === 'trading' ? 'mcap' : 'rank'),
      slug: params.get('p') || '',
    };
  }

  function sourceRows() {
    return state.mode === 'trading' ? data.trading : data.rows;
  }

  function render() {
    document.body.classList.toggle('is-detail', state.view === 'detail' && state.mode !== 'trading');
    document.body.classList.toggle('is-trading', state.mode === 'trading');
    els.board.setAttribute('aria-pressed', state.mode === 'board' ? 'true' : 'false');
    els.trading.setAttribute('aria-pressed', state.mode === 'trading' ? 'true' : 'false');
    els.watchLabel.hidden = state.mode === 'trading';
    els.valueHead.textContent = state.mode === 'trading' ? 'Market cap' : 'Implied';
    fillSort();
    fillCategories();
    els.q.value = state.q;
    els.watch.checked = state.only;
    const rows = filtered();
    const selected = rows.find((row) => row.slug === state.slug) || rows[0] || null;
    state.slug = selected ? selected.slug : '';
    paintTable(rows, selected);
    paintSheet(selected, rows.length);
    const bits = [];
    if (state.view === 'detail' && selected && state.mode !== 'trading') bits.push(`Detail · ${selected.name} · rank ${selected.rank} of ${data.rows.length}`);
    else bits.push(`${rows.length} of ${sourceRows().length}`);
    if (state.mode === 'trading') bits.push('already trading, not ranked');
    else if (state.view !== 'detail') bits.push(`${data.rows.filter((row) => row.on_watchlist).length}/${data.watchlist_count} watchlist covered`);
    if (state.cat) bits.push(state.cat);
    if (state.only) bits.push('watchlist only');
    if (state.q.trim()) bits.push(`search “${state.q.trim()}”`);
    status.textContent = bits.join(' · ');
  }

  function fillSort() {
    const options = state.mode === 'trading'
      ? [['mcap', 'Market cap'], ['tvl', 'TVL'], ['change', '7-day change'], ['name', 'Name']]
      : [['rank', 'Rank'], ['implied', 'Implied value'], ['tvl', 'TVL'], ['change', '7-day change'], ['age', 'Days listed'], ['name', 'Name']];
    if (!options.some(([value]) => value === state.sort)) state.sort = options[0][0];
    els.sort.replaceChildren(...options.map(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }));
    els.sort.value = state.sort;
  }

  function fillCategories() {
    const names = [...new Set(sourceRows().map((row) => row.category || 'Uncategorized'))].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    const current = state.cat;
    els.cat.replaceChildren();
    const all = document.createElement('option');
    all.value = '';
    all.textContent = 'All categories';
    els.cat.append(all);
    for (const name of names) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      els.cat.append(option);
    }
    if (names.includes(current)) els.cat.value = current;
    else state.cat = '';
  }

  function filtered() {
    const query = state.q.trim().toLowerCase().replace(/\s+/g, ' ');
    const rows = sourceRows().filter((row) => {
      if (state.cat && (row.category || 'Uncategorized') !== state.cat) return false;
      if (state.only && !row.on_watchlist) return false;
      if (!query) return true;
      const hay = `${row.name || ''} ${row.slug || ''} ${row.category || ''} ${(row.chains || []).join(' ')} ${row.symbol || ''}`.toLowerCase().replace(/\s+/g, ' ');
      return hay.includes(query);
    });
    rows.sort(compare);
    return rows;
  }

  function compare(a, b) {
    const sort = state.sort;
    const missing = (value, fallback) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    let diff = 0;
    if (sort === 'name') {
      const left = (a.name || '').toLowerCase();
      const right = (b.name || '').toLowerCase();
      diff = left < right ? -1 : left > right ? 1 : 0;
    } else if (sort === 'rank') diff = missing(a.rank, 1e9) - missing(b.rank, 1e9);
    else if (sort === 'age') diff = missing(a.age_days, 1e9) - missing(b.age_days, 1e9);
    else if (sort === 'change') diff = missing(a.change_7d, -1e9) - missing(b.change_7d, -1e9);
    else if (sort === 'tvl') diff = missing(a.tvl_usd, -1) - missing(b.tvl_usd, -1);
    else if (sort === 'mcap') diff = missing(a.mcap_usd, -1) - missing(b.mcap_usd, -1);
    else diff = missing(a.implied_value_usd, -1) - missing(b.implied_value_usd, -1);
    if (diff === 0) return 0;
    if (sort === 'name' || sort === 'rank' || sort === 'age') return diff < 0 ? -1 : 1;
    return diff < 0 ? 1 : -1;
  }

  function paintTable(rows, selected) {
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
      const tr = document.createElement('tr');
      tr.className = 'row';
      tr.dataset.slug = row.slug;
      if (selected && row.slug === selected.slug) tr.setAttribute('aria-selected', 'true');
      tr.append(cell(state.mode === 'trading' ? '·' : String(row.rank), 'num'));
      const name = document.createElement('td');
      const strong = document.createElement('span');
      strong.className = 'name';
      strong.textContent = row.name;
      name.append(strong);
      if (row.on_watchlist) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'WATCH';
        name.append(tag);
      }
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = row.symbol ? `${row.slug} · ${row.symbol}` : row.slug;
      name.append(sub);
      tr.append(name);
      tr.append(cell(row.category || '—', ''));
      tr.append(cell(money(row.tvl_usd), 'num'));
      tr.append(changeCell(row.change_7d));
      tr.append(cell(state.mode === 'trading' ? (row.mcap_usd == null ? '—' : money(row.mcap_usd)) : money(row.implied_value_usd), 'num'));
      fragment.append(tr);
    }
    els.tbody.replaceChildren(fragment);
  }

  function paintSheet(row, count) {
    els.sheet.replaceChildren();
    if (!row) {
      const empty = document.createElement('p');
      empty.textContent = count === 0 ? 'Nothing matches this filter.' : 'Select a protocol.';
      els.sheet.append(empty);
      return;
    }
    if (state.mode === 'trading') {
      paintTrading(row);
      return;
    }
    if (state.view === 'detail') {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'back';
      back.textContent = 'Back to board';
      back.addEventListener('click', () => {
        state.view = 'board';
        render();
      });
      els.sheet.append(back);
    }
    const grid = document.createElement('div');
    grid.className = 'sheet-grid';
    const left = document.createElement('div');
    left.append(kicker(`Rank ${row.rank} · ${row.category || 'No category'}${row.on_watchlist ? ' · watchlist' : ''}`));
    const title = document.createElement('h2');
    title.textContent = row.name;
    left.append(title);
    const meta = document.createElement('p');
    meta.className = 'meta';
    meta.textContent = `${row.slug} · ${chainsOf(row)} · ${row.age_days == null ? 'list date not reported' : `${row.age_days} days listed`}`;
    left.append(meta);
    const implied = document.createElement('p');
    implied.className = 'implied';
    implied.textContent = money(row.implied_value_usd);
    left.append(implied);
    const equation = document.createElement('p');
    equation.className = 'equation';
    equation.textContent = `${money(row.tvl_usd)} × ${factor(row.peer_multiple)} × ${factor(row.growth_factor)} × ${factor(row.tenure_factor)}, rounded`;
    left.append(equation);
    if (state.view === 'detail') {
      const explain = document.createElement('p');
      explain.className = 'note';
      explain.textContent = calculationText(row);
      left.append(explain);
    }
    left.append(factors(row));
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = 'Records no token. Market cap, CoinGecko id and ticker are blank in the sealed snapshot. The implied value ranks the launch case. It is not a promise that a token will launch.';
    left.append(note);
    grid.append(left);
    grid.append(steps(row.farm_steps));
    els.sheet.append(grid);
  }

  function paintTrading(row) {
    els.sheet.append(kicker('Already trading · kept off the ranking'));
    const title = document.createElement('h2');
    title.textContent = row.name;
    els.sheet.append(title);
    const meta = document.createElement('p');
    meta.className = 'meta';
    meta.textContent = `${row.slug} · ${row.symbol || 'ticker recorded'} · ${row.category || 'No category'} · ${chainsOf(row)}`;
    els.sheet.append(meta);
    const implied = document.createElement('p');
    implied.className = 'implied';
    implied.textContent = row.mcap_usd == null ? 'Market cap not recorded' : money(row.mcap_usd);
    els.sheet.append(implied);
    const note = document.createElement('p');
    note.className = 'note';
    const ratio = row.mcap_usd > 0 && row.tvl_usd > 0 ? ` Market cap / TVL is ${factor(row.mcap_usd / row.tvl_usd)}.` : '';
    note.textContent = `The snapshot records a token for this protocol, so Fathom does not give it an implied launch value or a pre-token farm plan. The figure is the snapshot's own market cap.${ratio}`;
    els.sheet.append(note);
  }

  function factors(row) {
    const wrap = document.createElement('div');
    wrap.className = 'factors';
    wrap.append(fact(factor(row.peer_multiple), row.peer_label));
    wrap.append(fact(factor(row.growth_factor), growthLabel(row)));
    const age = row.age_days == null ? 'No list date, tenure 0.85' : `${row.age_days} days without a recorded token`;
    wrap.append(fact(factor(row.tenure_factor), age));
    wrap.append(fact(money(row.tvl_usd), 'TVL, whole dollars'));
    return wrap;
  }

  function fact(value, label) {
    const node = document.createElement('div');
    node.className = 'factor';
    const strong = document.createElement('b');
    strong.textContent = value;
    const span = document.createElement('span');
    span.textContent = label;
    node.append(strong, span);
    return node;
  }

  function steps(list) {
    const ol = document.createElement('ol');
    ol.className = 'steps';
    list.forEach((step, index) => {
      const li = document.createElement('li');
      const n = document.createElement('span');
      n.textContent = String(index + 1);
      const body = document.createElement('div');
      const parsed = splitStep(step);
      const text = document.createElement('p');
      text.textContent = parsed.text;
      body.append(text);
      if (parsed.cost) {
        const cost = document.createElement('p');
        cost.className = 'cost';
        cost.textContent = `Cost: ${parsed.cost}. Time: ${parsed.time}.`;
        body.append(cost);
      }
      li.append(n, body);
      ol.append(li);
    });
    return ol;
  }

  function splitStep(step) {
    const match = /^(.*) Cost: (.*)\. Time: (.*)\.$/.exec(step);
    if (!match) return { text: step, cost: '', time: '' };
    return { text: match[1], cost: match[2], time: match[3] };
  }

  function kicker(text) {
    const node = document.createElement('p');
    node.className = 'kicker';
    node.textContent = text;
    return node;
  }

  function cell(text, className) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = text;
    return td;
  }

  function changeCell(value) {
    const td = document.createElement('td');
    td.className = 'num';
    if (value == null) {
      td.textContent = '—';
      return td;
    }
    td.textContent = signed(value);
    td.classList.add(value < 0 ? 'down' : 'up');
    return td;
  }

  function chainsOf(row) {
    if (!row.chains || row.chains.length === 0) return 'no chain listed';
    if (row.chains.length <= 3) return row.chains.join(', ');
    return `${row.chains.slice(0, 3).join(', ')} +${row.chains.length - 3}`;
  }

  function money(n) {
    const sign = n < 0 ? '-' : '';
    const body = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${sign}$${body}`;
  }

  function factor(n) {
    return String(Math.round(n * 10000) / 10000);
  }

  function signed(n) {
    const rounded = Math.round(n * 10000) / 10000;
    return `${rounded > 0 ? '+' : ''}${rounded}%`;
  }

  function calculationText(row) {
    const peerLabel = row.peer_label.endsWith('.') ? row.peer_label : `${row.peer_label}.`;
    const peer = `Peer multiple ${factor(row.peer_multiple)}: ${peerLabel} The multiple is clamped to 0.08-1.25, and no protocol name has its own multiple.`;
    const growth = row.change_7d == null
      ? 'The 7-day TVL change is missing, so it counts as 0% and the growth factor is 1.'
      : `The 7-day TVL change is ${signed(row.change_7d)}. That move is clamped to ${signed(row.growth_input)}, inside -50% to +80%, and the growth factor is 1 plus 40% of the clamped move, which is ${factor(row.growth_factor)}.`;
    const tenure = row.age_days == null
      ? `No list date is recorded, so tenure stays at ${factor(row.tenure_factor)} rather than following the age curve.`
      : `It has been listed ${row.age_days} days with no token. Tenure is 0.70 under 90 days, 1.10 at day 540 and 1.22 from day 1,200, so this row uses ${factor(row.tenure_factor)}.`;
    return `${peer} ${growth} ${tenure} Implied value is TVL times those three factors, rounded to the nearest dollar: ${money(row.tvl_usd)} × ${factor(row.peer_multiple)} × ${factor(row.growth_factor)} × ${factor(row.tenure_factor)} = ${money(row.implied_value_usd)}.`;
  }

  function growthLabel(row) {
    if (row.change_7d == null) return '7-day change not reported, counted as 0%';
    const raw = signed(row.change_7d);
    if (row.change_7d < -50 || row.change_7d > 80) return `7-day ${raw}, clamped to ${signed(row.growth_input)} before the 40% weight`;
    return `7-day ${raw}, then 40% of that move`;
  }
})();

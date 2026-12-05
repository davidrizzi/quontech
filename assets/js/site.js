/* QuonTech Asset Management - shared site script.
   Every financial figure that changes over time is read from the repository data files:
     data/portfolio_performance.json  (written daily by the GitHub Action, validated EOD NAV)
     data/portfolio_config.json       (official Bloomberg holdings of each round)
   Nothing is invented: if a file cannot be loaded, the page says so instead of showing numbers. */
(() => {
  'use strict';
  document.documentElement.classList.add('js');

  /* ------------------------------------------------------------------ logo intro */
  // Same timing as the original site: logo fades in, the curtain lifts at 0.95 s, gone at 2.1 s.
  const intro = document.getElementById('intro');
  if (intro) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) intro.remove();
    else {
      document.body.style.overflow = 'hidden';
      setTimeout(() => intro.classList.add('is-open'), 950);
      setTimeout(() => { intro.classList.add('is-gone'); document.body.style.overflow = ''; }, 2100);
    }
  }

  const RAW = 'https://raw.githubusercontent.com/davidrizzi/quontech/main/';
  const $ = id => document.getElementById(id);
  const n = x => typeof x === 'number' && Number.isFinite(x);
  const MINUS = '−';
  const pct = (x, d = 2) => n(x) ? `${x < 0 ? MINUS : x > 0 ? '+' : ''}${Math.abs(x).toFixed(d)}%` : 'n/a';
  const plain = (x, d = 2) => n(x) ? `${x.toFixed(d)}%` : 'n/a';
  const ratio = x => n(x) ? `${x < 0 ? MINUS : ''}${Math.abs(x).toFixed(2)}` : 'n/a';
  const pp = x => n(x) ? `${x < 0 ? MINUS : '+'}${Math.abs(x).toFixed(2)} pp` : 'n/a';
  const millions = x => n(x) ? `$${(x / 1e6).toFixed(2)}M` : 'n/a';
  const usd = (x, d = 0) => n(x) ? x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d }) : 'n/a';
  const fmtDate = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const shortDate = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const esc = x => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const sign = (el, x) => { if (!el) return; el.classList.toggle('negative', n(x) && x < 0); el.classList.toggle('positive', n(x) && x > 0); };

  async function getJSON(path) {
    const urls = location.protocol.startsWith('http') ? [path, RAW + path] : [RAW + path];
    for (const url of urls) {
      try {
        const r = await fetch(url, { cache: 'no-store' });
        if (r.ok) return await r.json();
      } catch (e) { /* try next source */ }
    }
    throw new Error('Unavailable: ' + path);
  }

  /* ------------------------------------------------------------------ navigation */
  const menu = $('menu'), nav = $('nav');
  if (menu && nav) {
    menu.addEventListener('click', () => menu.setAttribute('aria-expanded', String(nav.classList.toggle('open'))));
    nav.querySelectorAll('a').forEach(a => a.addEventListener('click', () => { nav.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); }));
  }
  const anchorLinks = nav ? [...nav.querySelectorAll('a[href^="#"]')] : [];

  /* ------------------------------------------------------------------ views (index.html)
     The home page shows one view at a time: Home on arrival, then the section chosen in the menu.
     Each view has its own address (index.html#performance), so links, bookmarks and Back work.
     Without JavaScript every section stays visible as one long page. */
  const views = [...document.querySelectorAll('[data-view]')];
  const viewIds = [...new Set(views.map(v => v.dataset.view))];
  const TITLES = { home: 'QuonTech Asset Management | USI Asset Management Challenge 2026', performance: 'Performance', strategy: 'Strategy', portfolio: 'Portfolio', research: 'Research', documents: 'Documents', team: 'Team' };
  function route() {
    let id = decodeURIComponent(location.hash.slice(1)) || 'home';
    if (!viewIds.includes(id)) id = 'home';
    views.forEach(v => { v.hidden = v.dataset.view !== id; });
    anchorLinks.forEach(a => {
      const on = a.getAttribute('href') === '#' + id;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.title = id === 'home' ? TITLES.home : `${TITLES[id] || id} | QuonTech Asset Management`;
    window.scrollTo(0, 0);
  }
  if (viewIds.includes('home')) {
    window.addEventListener('hashchange', route);
    route();
    // The browser jumps to a #section anchor after load; undo it so every view opens at the top.
    window.addEventListener('load', () => requestAnimationFrame(() => window.scrollTo(0, 0)));
  } else if (anchorLinks.length && 'IntersectionObserver' in window) {
    const obs = new IntersectionObserver(entries => entries.forEach(e => {
      if (e.isIntersecting) anchorLinks.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + e.target.id));
    }), { rootMargin: '-20% 0px -65% 0px' });
    document.querySelectorAll('main section[id]').forEach(s => obs.observe(s));
  }

  /* ------------------------------------------------------------------ performance */
  let perf = null, range = 'all';

  function fullSeries() {
    const ref = perf.reference_date;
    return [{ date: ref, index_100: 100, nav_usd: perf.initial_capital_usd, return_pct: 0 },
      ...perf.series.filter(r => r.date !== ref)];
  }

  // Same convention as scripts/update_portfolio.py (summarize): arithmetic means, sample st. dev., x252.
  function windowStats(start, end) {
    const s = fullSeries();
    const before = s.filter(p => p.date <= start);
    if (!before.length) return null;
    const base = before.at(-1);
    const inside = perf.series.filter(p => p.date > base.date && p.date <= end);
    if (!inside.length) return null;
    const out = { n: inside.length, as_of: inside.at(-1).date, return_pct: (inside.at(-1).nav_usd / base.nav_usd - 1) * 100, volatility_pct: null, sharpe: null };
    if (inside.length >= 5) {
      const r = inside.map(p => p.daily_return_pct / 100), rf = inside.map(p => (p.risk_free_pct || 0) / 100);
      const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
      const m = mean(r), sd = Math.sqrt(r.reduce((x, y) => x + (y - m) ** 2, 0) / (r.length - 1));
      out.volatility_pct = sd * Math.sqrt(252) * 100;
      if (sd > 0) out.sharpe = (m - mean(rf)) / sd * Math.sqrt(252);
    }
    return out;
  }

  function drawSpark() {
    const el = $('spark'); if (!el) return;
    const a = fullSeries(), v = a.map(r => r.index_100);
    const lo = Math.min(100, ...v) - .4, hi = Math.max(100, ...v) + .4, W = 420, H = 100;
    const x = i => 5 + i / (a.length - 1) * (W - 10), y = z => 8 + (hi - z) / (hi - lo) * (H - 16);
    const line = a.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)},${y(r.index_100).toFixed(2)}`).join(' ');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Portfolio value indexed to 100 since ${esc(fmtDate(perf.reference_date))}"><line x1="5" x2="${W - 5}" y1="${y(100)}" y2="${y(100)}" stroke="#ffffff45" stroke-dasharray="3 4"/><path d="${line}" fill="none" stroke="#b6cfe9" stroke-width="2"/><circle cx="${x(a.length - 1)}" cy="${y(v.at(-1))}" r="3" fill="#fff"/></svg>`;
  }

  function bounds() {
    const ms = Object.fromEntries((perf.metrics.milestones || []).map(m => [m.key, m]));
    const last = perf.series.at(-1).date;
    const b = { all: [perf.reference_date, last] };
    if (ms.first_round) b.r1 = [ms.first_round.start, ms.first_round.as_of];
    if (ms.second_round) b.r2 = [ms.second_round.start, ms.second_round.as_of];
    if (ms.third_round) b.r3 = [ms.third_round.start, ms.third_round.as_of];
    return b[range] || b.all;
  }

  function drawChart() {
    const el = $('chart'); if (!el) return;
    const [b0, b1] = bounds();
    const a = fullSeries().filter(r => r.date >= b0 && r.date <= b1);
    const tip = $('tip'); if (tip) tip.hidden = true;
    if (a.length < 2) {
      el.innerHTML = `<div class="chart-empty">No validated closes in this window yet.<br>Latest valuation date: ${esc(fmtDate(perf.as_of))}</div>`;
      return;
    }
    const W = 720, H = 290, m = { l: 49, r: 20, t: 24, b: 36 };
    const vals = a.map(r => r.index_100), lo0 = Math.min(100, ...vals), hi0 = Math.max(100, ...vals);
    const pad = Math.max(.35, (hi0 - lo0) * .1), lo = lo0 - pad, hi = hi0 + pad;
    const t0 = Date.parse(a[0].date), t1 = Date.parse(a.at(-1).date);
    const x = d => m.l + (Date.parse(d) - t0) / (t1 - t0) * (W - m.l - m.r), y = v => m.t + (hi - v) / (hi - lo) * (H - m.t - m.b);
    const line = a.map((r, i) => `${i ? 'L' : 'M'}${x(r.date).toFixed(2)},${y(r.index_100).toFixed(2)}`).join(' ');
    let s = '';
    for (let i = 0; i < 5; i++) {
      const val = lo + (hi - lo) * i / 4, py = y(val);
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${py}" y2="${py}" stroke="#DDE3EA"/><text x="${m.l - 9}" y="${py + 4}" text-anchor="end" font-size="11" fill="#5B6878">${val.toFixed(1)}</text>`;
    }
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(100)}" y2="${y(100)}" stroke="#8CA9C8" stroke-dasharray="4 5"/>`;
    if (range === 'all') {
      (perf.metrics.milestones || []).filter(ms => ms.key === 'second_round' || ms.key === 'third_round').forEach(ms => {
        const t = Date.parse(ms.start);
        if (t > t0 && t < t1) {
          const px = x(ms.start);
          s += `<line x1="${px}" x2="${px}" y1="${m.t}" y2="${H - m.b}" stroke="#8CA9C8" stroke-dasharray="3 4"/><text x="${px + 5}" y="${m.t + 10}" fill="#5B6878" font-size="10">${ms.key === 'second_round' ? 'R2' : 'R3'}</text>`;
        }
      });
    }
    s += `<path d="${line} L${x(a.at(-1).date)},${H - m.b} L${x(a[0].date)},${H - m.b} Z" fill="#3A6EA5" fill-opacity=".07"/><path d="${line}" stroke="#3A6EA5" stroke-width="2.4" fill="none"/><circle cx="${x(a.at(-1).date)}" cy="${y(vals.at(-1))}" r="4" fill="#3A6EA5"/>`;
    [...new Set([0, Math.floor((a.length - 1) / 2), a.length - 1])].forEach((i, j, arr) => {
      s += `<text x="${x(a[i].date)}" y="${H - 9}" text-anchor="${j === 0 ? 'start' : j === arr.length - 1 ? 'end' : 'middle'}" fill="#5B6878" font-size="11">${esc(shortDate(a[i].date))}</text>`;
    });
    s += `<g id="cross" visibility="hidden"><line x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" stroke="#5B6878" stroke-dasharray="3 3"/><circle r="4" fill="#0C1C2F"/></g><rect id="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Portfolio value indexed to 100, ${esc(fmtDate(a[0].date))} to ${esc(fmtDate(a.at(-1).date))}">${s}</svg>`;
    const svg = el.querySelector('svg'), cross = $('cross');
    const show = e => {
      const rect = svg.getBoundingClientRect(), px = (e.clientX - rect.left) / rect.width * W;
      const p = a.reduce((best, r) => Math.abs(x(r.date) - px) < Math.abs(x(best.date) - px) ? r : best, a[0]);
      const cx = x(p.date), cy = y(p.index_100);
      cross.setAttribute('visibility', 'visible');
      cross.querySelector('line').setAttribute('x1', cx); cross.querySelector('line').setAttribute('x2', cx);
      cross.querySelector('circle').setAttribute('cx', cx); cross.querySelector('circle').setAttribute('cy', cy);
      tip.textContent = `${fmtDate(p.date)} · ${usd(p.nav_usd)} · ${pct(p.return_pct)}`;
      tip.hidden = false;
      tip.style.left = Math.max(tip.offsetWidth / 2, Math.min(rect.width - tip.offsetWidth / 2, cx / W * rect.width)) + 'px';
      tip.style.top = Math.max(tip.offsetHeight + 4, cy / H * rect.height - 9) + 'px';
    };
    $('hit').addEventListener('pointermove', show);
    $('hit').addEventListener('pointerdown', show);
    $('hit').addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; });
  }

  function renderMilestones() {
    const body = $('milestones'); if (!body) return;
    const names = { first_round: 'Round 1', second_round: 'Round 2', third_round: 'Round 3', whole_challenge: 'Full challenge' };
    body.innerHTML = (perf.metrics.milestones || []).map(ms => {
      let st = null, tag = '';
      if (ms.status === 'final') st = { return_pct: ms.return_pct, volatility_pct: ms.volatility_pct, sharpe: ms.sharpe };
      else if (ms.key === 'whole_challenge' && perf.metrics.to_date) { const t = perf.metrics.to_date; st = { return_pct: t.return_pct, volatility_pct: t.volatility_pct, sharpe: t.sharpe }; tag = 'to date'; }
      else if (perf.as_of > ms.start) { st = windowStats(ms.start, ms.as_of); tag = st ? 'to date' : ''; }
      const label = `${names[ms.key] || esc(ms.label)}${tag ? `<span class="tag">${tag}</span>` : ''}<br><span class="small muted" style="font-weight:400">${esc(shortDate(ms.start))} to ${esc(shortDate(ms.as_of))}</span>`;
      if (!st) return `<tr><td>${label}</td><td>pending</td><td>pending</td><td>pending</td></tr>`;
      return `<tr><td>${label}</td><td class="${st.return_pct < 0 ? 'negative' : st.return_pct > 0 ? 'positive' : ''}">${pct(st.return_pct)}</td><td>${plain(st.volatility_pct)}</td><td class="${st.sharpe < 0 ? 'negative' : ''}">${ratio(st.sharpe)}</td></tr>`;
    }).join('');
  }

  function renderPerformance() {
    const t = perf.metrics.to_date, last = perf.series.at(-1);
    const asOf = fmtDate(perf.as_of);
    document.querySelectorAll('[data-asof]').forEach(el => { el.textContent = asOf; });
    setText('heroDate', asOf.toUpperCase());
    setText('heroNav', millions(last.nav_usd));
    setText('heroRet', `${pct(t.return_pct)} since ${shortDate(perf.reference_date)}`); sign($('heroRet'), t.return_pct);
    setText('navVal', millions(last.nav_usd));
    setText('returnVal', pct(t.return_pct)); sign($('returnVal'), t.return_pct);
    setText('volVal', plain(t.volatility_pct));
    setText('sharpeVal', ratio(t.sharpe)); sign($('sharpeVal'), t.sharpe);
    const active = perf.holdings_status === 'active';
    const status = active
      ? `Holdings: ${last.period || 'current period'} (valid to ${fmtDate(perf.holdings_valid_until)}).`
      : 'Holding period ended; awaiting the next set of holdings.';
    setText('heroStatus', `Latest valuation date: ${asOf}. ${status}`);
    const upd = perf.last_updated_utc ? ` Last refresh ${perf.last_updated_utc.replace('T', ' ').slice(0, 16)} UTC.` : '';
    setText('dataStatus', `Validated end-of-day estimate, latest close ${asOf}. ${status}${upd}`);
    renderMilestones();
    drawSpark();
    drawChart();
  }

  const tabs = $('periodTabs');
  if (tabs) tabs.addEventListener('click', e => {
    const b = e.target.closest('button[data-range]'); if (!b || !perf) return;
    range = b.dataset.range;
    tabs.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    drawChart();
  });

  if ($('navVal') || $('heroNav') || $('chart')) {
    getJSON('data/portfolio_performance.json').then(d => {
      if (d.status !== 'validated_eod' || !Array.isArray(d.series) || !d.series.length || !d.metrics || !d.metrics.to_date) throw new Error('invalid');
      perf = d; renderPerformance();
    }).catch(() => {
      ['heroNav', 'navVal', 'returnVal', 'volVal', 'sharpeVal'].forEach(id => setText(id, 'n/a'));
      setText('heroRet', 'Performance data unavailable');
      setText('dataStatus', 'The performance file could not be loaded. No figures are shown rather than outdated ones.');
      setText('heroStatus', 'Performance data unavailable.');
      const c = $('chart'); if (c) c.innerHTML = '<div class="chart-empty">Performance data could not be loaded.</div>';
    });
  }

  /* ------------------------------------------------------------------ holdings */
  let rows = [], period = null, total = 0, filter = 'All', sortKey = 'weight', dir = -1, expanded = false;
  const SAA_WEIGHT = 100 / 9;

  function drawHoldings() {
    const body = $('holdingsBody'); if (!body) return;
    const q = ($('search')?.value || '').trim().toLowerCase();
    const list = rows.filter(r => (filter === 'All' || r.sleeve === filter) && (!q || r.ticker.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)));
    list.sort((a, b) => dir * (sortKey === 'ticker' ? a.ticker.localeCompare(b.ticker) : a.weight - b.weight));
    const shown = expanded || filter !== 'All' || q ? list : list.slice(0, 10);
    const maxW = Math.max(...rows.map(r => r.weight));
    body.innerHTML = shown.length ? shown.map(r => `<tr><td>${esc(r.ticker)}</td><td>${esc(r.name)}</td><td>${esc(r.sleeve)}</td><td>${r.close.toFixed(2)}</td><td>${r.shares.toLocaleString('en-US', { maximumFractionDigits: 3 })}</td><td class="weightcell"><span class="bar"><i style="width:${(r.weight / maxW * 100).toFixed(1)}%"></i></span>${r.weight.toFixed(4)}%</td></tr>`).join('')
      : '<tr><td colspan="6" style="text-align:center">No matching securities.</td></tr>';
    setText('holdingCount', `Showing ${shown.length} of ${list.length} securities · combined weight ${list.reduce((s, r) => s + r.weight, 0).toFixed(4)}% · cash excluded`);
    const ex = $('expandHold');
    if (ex) { ex.hidden = filter !== 'All' || !!q || list.length <= 10; ex.textContent = expanded ? 'Show top 10 ↑' : `Show all ${rows.length} positions ↓`; }
  }

  function renderAllocation() {
    const sleeves = [['ETF', 'Strategic ETFs incl. macro tilt', 'var(--navy)', '#0C1C2F'], ['Discretionary', 'Discretionary equities (Round 2)', 'var(--steel)', '#3A6EA5'], ['Quantitative', 'Quality + Low Beta equities', '#8ca9c8', '#8ca9c8']];
    const w = s => rows.filter(r => r.sleeve === s).reduce((a, r) => a + r.weight, 0);
    const cash = period.cash_usd / total * 100;
    let acc = 0; const stops = [];
    sleeves.forEach(([k, , , hex]) => { const v = w(k); stops.push(`${hex} ${acc.toFixed(4)}% ${(acc + v).toFixed(4)}%`); acc += v; });
    stops.push(`#DDE3EA ${acc.toFixed(4)}% 100%`);
    const donut = $('donut');
    if (donut) {
      donut.style.background = `conic-gradient(${stops.join(',')})`;
      donut.setAttribute('aria-label', sleeves.map(([k, label]) => `${label} ${w(k).toFixed(2)} percent`).join(', ') + `, residual cash ${cash.toFixed(4)} percent`);
    }
    setText('donutCount', String(rows.length));
    const legend = $('legend');
    if (legend) legend.innerHTML = sleeves.map(([k, label, css]) => `<div class="legendrow"><i class="swatch" style="background:${css}"></i><span>${label} (${rows.filter(r => r.sleeve === k).length})</span><b>${w(k).toFixed(2)}%</b></div>`).join('')
      + `<div class="legendrow"><i class="swatch" style="background:var(--line)"></i><span>Residual cash</span><b>${cash.toFixed(4)}%</b></div>`;
    setText('navOfficial', usd(total, 2));
    setText('cashOfficial', usd(period.cash_usd, 2));
    document.querySelectorAll('[data-positions]').forEach(el => { el.textContent = String(rows.length); });
    document.querySelectorAll('[data-holdings-date]').forEach(el => { el.textContent = fmtDate(period.reference_date); });
    document.querySelectorAll('[data-holdings-label]').forEach(el => { el.textContent = period.label; });
    document.querySelectorAll('[data-count]').forEach(el => { el.textContent = String(el.dataset.count === 'All' ? rows.length : rows.filter(r => r.sleeve === el.dataset.count).length); });
    // Macro tilt: final weights of the tilted ETFs against the 1/9 SAA weight.
    document.querySelectorAll('[data-tilt]').forEach(el => {
      const r = rows.find(x => x.ticker === el.dataset.tilt); if (!r) return;
      el.querySelector('[data-final]').textContent = `${SAA_WEIGHT.toFixed(2)}% → ${r.weight.toFixed(2)}%`;
      el.querySelector('[data-delta]').textContent = pp(r.weight - SAA_WEIGHT);
    });
    document.querySelectorAll('[data-weight]').forEach(el => { const r = rows.find(x => x.ticker === el.dataset.weight); if (r) el.textContent = r.weight.toFixed(2) + '%'; });
  }

  function downloadCsv() {
    const lines = [['Ticker', 'Security', 'Sleeve', 'Currency', 'Close price', 'Shares', 'Market value', 'Weight percent', 'Price date'],
      ...rows.map(r => [r.ticker, r.name, r.sleeve, 'USD', r.close.toFixed(2), r.shares, r.basis.toFixed(2), r.weight.toFixed(6), period.reference_date]),
      ['CASH', 'Residual cash', 'Cash', 'USD', '', '', period.cash_usd.toFixed(2), (period.cash_usd / total * 100).toFixed(6), period.reference_date]];
    const csv = lines.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `quontech-${period.label.toLowerCase().replace(/\s+/g, '')}-holdings-${period.reference_date}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  if ($('holdingsBody') || $('donut') || document.querySelector('[data-tilt]')) {
    getJSON('data/portfolio_config.json').then(c => {
      period = c.periods.at(-1);
      total = period.positions.reduce((s, p) => s + p.official_basis_usd, 0) + period.cash_usd;
      rows = period.positions.map(p => ({ ticker: p.ticker, name: p.name || p.ticker, sleeve: p.sleeve || (/single/.test(p.asset_class) ? 'Discretionary' : 'ETF'), close: p.official_reference_close, shares: p.shares, basis: p.official_basis_usd, weight: p.official_basis_usd / total * 100 }));
      renderAllocation(); drawHoldings();
    }).catch(() => {
      const body = $('holdingsBody'); if (body) body.innerHTML = '<tr><td colspan="6" style="text-align:center">Holdings file could not be loaded.</td></tr>';
    });
    $('holdingTabs')?.addEventListener('click', e => {
      const b = e.target.closest('button[data-filter]'); if (!b) return;
      filter = b.dataset.filter; expanded = false;
      $('holdingTabs').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      drawHoldings();
    });
    $('search')?.addEventListener('input', drawHoldings);
    $('expandHold')?.addEventListener('click', () => { expanded = !expanded; drawHoldings(); });
    $('csvBtn')?.addEventListener('click', () => { if (period) downloadCsv(); });
    document.querySelectorAll('[data-sort]').forEach(b => b.addEventListener('click', () => {
      if (sortKey === b.dataset.sort) dir *= -1; else { sortKey = b.dataset.sort; dir = sortKey === 'ticker' ? 1 : -1; }
      document.querySelectorAll('[data-sort]').forEach(x => {
        x.textContent = (x.dataset.sort === 'ticker' ? 'Ticker' : 'Weight') + ' ' + (x.dataset.sort === sortKey ? (dir === 1 ? '↑' : '↓') : '↕');
      });
      drawHoldings();
    }));
  }

  /* ------------------------------------------------------------------ documents */
  const DOCS = [
    ['01', 'Strategic asset allocation', '16 Oct to 6 Nov 2026', [
      ['Technical report', ['Quontech_Report.pdf', 'round1_report.pdf']],
      ['Presentation', ['round1_presentation.pdf']],
      ['Portfolio description', ['Quontech_Portfolio_Description.pdf', 'round1_portfolio.pdf']]]],
    ['02', 'Discretionary equity investing', '6 Nov to 27 Nov 2026', [
      ['Technical report', ['round2_report.pdf']],
      ['Presentation', ['round2_presentation.pdf']],
      ['Portfolio description', ['round2_portfolio.pdf']]]],
    ['03', 'Quantitative and macro investing', '27 Nov to 27 Dec 2026', [
      ['Technical report', ['round3_report.pdf', 'Quontech_Report_Round3.pdf']],
      ['Presentation', ['round3_presentation.pdf']],
      ['Portfolio description', ['round3_portfolio.pdf', 'Quontech_Portfolio_Description_Round3.pdf']]]]];

  const archive = $('archive');
  if (archive) {
    const checks = [];
    archive.innerHTML = DOCS.map(([no, title, dates, files], i) => `<article class="doccard"><span class="round-no">${no}</span><h3>${esc(title)}</h3><p class="dates">${esc(dates)}</p>${files.map(([label, paths], j) => {
      const id = `doc-${i}-${j}`; checks.push([id, paths]);
      return `<div class="doc-row"><span>${esc(label)}</span><a id="${id}" href="reports/${esc(paths[0])}" target="_blank" rel="noopener">PDF ↗</a></div>`;
    }).join('')}</article>`).join('');
    if (location.protocol.startsWith('http')) {
      Promise.all(checks.map(async ([id, paths]) => {
        for (const p of paths) {
          try { const r = await fetch('reports/' + p, { method: 'HEAD', cache: 'no-store' }); if (r.ok) { $(id).href = 'reports/' + p; return 1; } } catch (e) { /* next */ }
        }
        const a = $(id); const span = document.createElement('span'); span.className = 'pending'; span.textContent = 'Not yet published'; a.replaceWith(span);
        return 0;
      })).then(r => setText('docStatus', `${r.reduce((a, b) => a + b, 0)} of ${checks.length} documents available. Files open in a new tab.`));
    }
  }

  /* ------------------------------------------------------------------ team */
  // Photographs are the originals from the previous team page (assets/img/team/<surname>.jpg);
  // object-position keeps the crop used there. Add a LinkedIn URL to show the profile link.
  const TEAM = [
    ['Luca Aulari', 'aulari', 'MSc Financial Technology & Computing', '50% 36%', ''],
    ['Sara Mantovani', 'mantovani', 'MSc Quantitative Finance', '50% 32%', ''],
    ['Vittoria Pescio', 'pescio', 'MSc Quantitative Finance', '50% 32%', ''],
    ['David Rizzi', 'rizzi', 'MSc Financial Technology & Computing', '50% 30%', ''],
    ['Duccio Sacchi', 'sacchi', 'MSc Financial Technology & Computing', '50% 34%', ''],
    ['Gabriele Zotti', 'zotti', 'MSc Financial Technology & Computing', '50% 38%', '']];
  const teamGrid = $('teamGrid');
  if (teamGrid) {
    teamGrid.innerHTML = TEAM.map(([name, file, prog, pos, li]) => `<article class="member"><div class="portrait"><img src="assets/img/team/${file}.jpg" alt="${esc(name)}" loading="lazy" style="object-position:${pos}"></div><h3>${esc(name)}</h3><p>${esc(prog)}</p><p>USI Lugano · Group 8</p>${li ? `<a href="${esc(li)}" target="_blank" rel="noopener">LinkedIn ↗</a>` : ''}</article>`).join('');
  }

  /* ------------------------------------------------------------------ contact */
  const CONTACT_EMAIL = '';
  const form = document.querySelector('form.form');
  if (form) form.addEventListener('submit', ev => {
    ev.preventDefault();
    const note = form.querySelector('.form-note');
    if (!CONTACT_EMAIL) { note.textContent = 'Our contact email will be available soon. Thank you for your interest.'; return; }
    const d = new FormData(form);
    const subject = encodeURIComponent(`Website enquiry from ${d.get('name')} ${d.get('surname')}`);
    const body = encodeURIComponent(`${d.get('message')}\n\n${d.get('name')} ${d.get('surname')}\n${d.get('email')}`);
    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${subject}&body=${body}`;
    note.textContent = 'Thank you, your email app is opening.';
  });
})();

const $ = (id) => document.getElementById(id);
let chart = null;
let currentSymbol = null;
let wl = { items: [], max: 10 };
let sort = { key: 'score', dir: -1 };
let loading = false; // a watchlist load is running

const fmt = (n, d = 2) => (n == null ? 'n/a' : Number(n).toFixed(d));
const signed = (n) => (n == null ? 'n/a' : (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(Number(n)).toFixed(2)); // true minus sign
const when = (ms) => (ms ? new Date(ms).toLocaleString() : 'n/a');
const nice = (label) => label.charAt(0) + label.slice(1).toLowerCase(); // BUY -> Buy
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
let lastChart = null; // kept so the chart can be redrawn when the system light/dark setting changes

function el(tag, props = {}, text) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  if (text != null) e.textContent = text;
  return e;
}

let usageScope = 'server'; // 'browser' on the hosted site, where the quota is shared by all visitors

function showUsage(usage, limits) {
  if (!usage) return;
  const l = limits || { marketaux: 100, twelvedata: 800 };
  $('usage').textContent =
    usageScope === 'browser'
      ? `API calls from this browser today (UTC): Marketaux ${usage.marketaux}, Twelve Data ${usage.twelvedata}. ` +
        `The daily limits (${l.marketaux} and ${l.twelvedata}) are shared by everyone using this site.`
      : `API calls today (UTC): Marketaux ${usage.marketaux}/${l.marketaux}, Twelve Data ${usage.twelvedata}/${l.twelvedata}`;
}

function setStatus(msg, isError = false) {
  const s = $('status');
  s.textContent = msg;
  s.className = isError ? 'error' : '';
}

function renderWarnings(list) {
  const box = $('warnings');
  box.replaceChildren(...list.map((w) => el('div', { className: 'warning' }, w)));
}

/** One plain sentence on what the price trend is doing. */
function trendPhrase(m) {
  if (!m) return 'No price data.';
  const parts = [`price ${m.price > m.ma50 ? 'above' : m.price < m.ma50 ? 'below' : 'at'} its 50-day average`];
  if (m.ma200 != null) parts.push(`the 50-day ${m.ma50 > m.ma200 ? 'above' : m.ma50 < m.ma200 ? 'below' : 'level with'} the 200-day`);
  return parts.join(', ');
}

function renderWhy(d) {
  const s = d.signal;
  const rows = [
    [
      'News sentiment',
      s.sentimentScore == null
        ? 'No usable articles.'
        : `${signed(s.sentimentScore)} from ${s.articleCount} relevant ${s.articleCount === 1 ? 'article' : 'articles'}. Counts for half the score.`,
    ],
    ['Price trend', s.momentumScore == null ? 'No price data.' : `${signed(s.momentumScore)}: ${trendPhrase(d.momentum)}. Counts for half the score.`],
  ];
  if (d.momentum) {
    rows.push(['Price', fmt(d.momentum.price)]);
    rows.push(['50-day average', fmt(d.momentum.ma50)]);
    rows.push(['200-day average', fmt(d.momentum.ma200)]);
  }
  rows.push(['Rule', 'Buy at +0.25 or above, Sell at −0.25 or below, otherwise Hold.']);
  $('why').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
}

/** Places a marker on the −1..+1 ruler; animates in from the middle. */
function setMarker(id, value, text) {
  const m = $(id);
  m.hidden = value == null;
  if (value == null) return;
  const p = (Math.max(-1, Math.min(1, value)) + 1) / 2;
  m.querySelector('b') && (m.querySelector('b').textContent = text);
  m.dataset.edge = p < 0.14 ? 'start' : p > 0.86 ? 'end' : '';
  m.style.setProperty('--pos', '0.5');
  void m.offsetWidth; // commit the starting position so the move below animates
  requestAnimationFrame(() => m.style.setProperty('--pos', String(p)));
}

function renderRuler(s) {
  setMarker('mk-news', s.sentimentScore, `News ${signed(s.sentimentScore)}`);
  setMarker('mk-trend', s.momentumScore, `Trend ${signed(s.momentumScore)}`);
  setMarker('mk-blend', s.score, '');
  $('ruler').setAttribute(
    'aria-label',
    `Signal ${signed(s.score)} on a scale from −1 to +1: ${nice(s.label)}. News ${signed(s.sentimentScore)}, price trend ${signed(s.momentumScore)}.`
  );
}

function renderHeadlines(list) {
  const ul = $('headlines');
  if (!list.length) {
    ul.replaceChildren(el('li', {}, 'No recent headlines found.'));
    return;
  }
  ul.replaceChildren(
    ...list.map((h) => {
      const li = el('li');
      li.append(el('span', { className: `tag ${h.tag}` }, `${h.tag} ${h.score == null ? '' : signed(h.score)}`.trim()));
      const body = el('div');
      let link;
      try {
        const u = new URL(h.url);
        link = u.protocol === 'http:' || u.protocol === 'https:' ? h.url : null;
      } catch {
        link = null;
      }
      body.append(link ? el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, h.title) : el('span', {}, h.title));
      const byline = [h.source, h.publishedAt && new Date(h.publishedAt).toLocaleDateString()].filter(Boolean).join(', ');
      body.append(el('div', { className: 'meta' }, h.counted ? byline : `${byline}${byline ? '. ' : ''}Not counted: low relevance or duplicate.`));
      if (!h.counted) li.style.opacity = '0.6';
      li.append(body);
      return li;
    })
  );
}

function renderChart(c) {
  lastChart = c;
  if (chart) chart.destroy();
  if (!c || typeof Chart === 'undefined') return;
  // Colors come from the stylesheet so the chart follows the light/dark theme.
  const ink = cssVar('--ink');
  const muted = cssVar('--ink-2');
  const rule = cssVar('--rule');
  const line = (label, data, color, width = 1.75) => ({
    label, data, borderColor: color, borderWidth: width, pointRadius: 0, tension: 0.1, spanGaps: false,
  });
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  chart = new Chart($('chart'), {
    type: 'line',
    data: {
      labels: c.dates,
      datasets: [
        line('Close', c.close, ink, 2.25),
        line('50-day average', c.ma50, cssVar('--c50')),
        line('200-day average', c.ma200, cssVar('--c200')),
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { ticks: { color: muted, maxTicksLimit: window.innerWidth < 640 ? 4 : 8, maxRotation: 0 }, grid: { color: rule } },
        y: { ticks: { color: muted }, grid: { color: rule } },
      },
      plugins: { legend: { align: 'start', labels: { color: ink, usePointStyle: true, pointStyle: 'line', boxWidth: 28 } } },
    },
  });
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => lastChart && renderChart(lastChart));

function render(d) {
  $('result').hidden = false;
  $('sym').textContent = d.symbol;
  currentSymbol = d.symbol;
  const s = d.signal;
  if (s) {
    const b = $('badge');
    b.textContent = nice(s.label);
    b.className = `badge ${s.label}`;
    $('score').textContent = `Score ${signed(s.score)} on a scale from −1 to +1`;
    $('lowconf').hidden = !s.lowConfidence;
    renderWhy(d);
    renderRuler(s);
  }
  renderChart(d.chart);
  renderHeadlines(d.headlines);
  renderWarnings(d.warnings);
  $('disclaimer').textContent = d.disclaimer;
  $('updated').textContent = `News updated ${when(d.updated.news)}. Prices updated ${when(d.updated.prices)}.`;
  showUsage(d.usage);
  updateWatchBtn();
}

/** Analyze a ticker and show it. cacheOnly never spends API calls. */
async function showTicker(t, cacheOnly = false) {
  const btn = $('search').querySelector('button');
  btn.disabled = true;
  setStatus(`${cacheOnly ? 'Opening' : 'Analyzing'} ${t.toUpperCase()}…`);
  renderWarnings([]);
  try {
    const res = await fetch(`/api/analyze/${encodeURIComponent(t)}${cacheOnly ? '?cacheOnly=1' : ''}`);
    const data = await res.json();
    if (!res.ok) {
      $('result').hidden = true;
      currentSymbol = null;
      setStatus(data.error || 'Something went wrong.', true);
      showUsage(data.usage);
      return;
    }
    setStatus('');
    render(data);
    if (!cacheOnly) refreshWatchlist(); // newly fetched data may change a row
  } catch {
    $('result').hidden = true;
    setStatus('Could not reach the server. Is it running?', true);
  } finally {
    btn.disabled = false;
  }
}

$('search').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const t = $('ticker').value.trim();
  if (t) showTicker(t);
});

// ---------- Watchlist ----------

const wlMsg = (m) => ($('wl-msg').textContent = m);
const inWatchlist = (sym) => wl.items.some((i) => i.symbol === sym);

function updateWatchBtn() {
  const b = $('watch-btn');
  b.hidden = !currentSymbol;
  if (!currentSymbol) return;
  const watching = inWatchlist(currentSymbol);
  b.textContent = watching ? 'Watching ✓' : '+ Watch';
  b.disabled = watching;
}

const SIGNAL_RANK = { BUY: 2, HOLD: 1, SELL: 0 };

function sortValue(item, key) {
  const s = item.summary;
  switch (key) {
    case 'symbol': return item.symbol;
    case 'signal': return s?.signal ? SIGNAL_RANK[s.signal.label] * 10 + s.signal.score : null; // group by label, then score
    case 'score': return s?.signal ? s.signal.score : null;
    case 'sentiment': return s?.signal?.sentimentScore ?? null;
    case 'momentum': return s?.signal?.momentumScore ?? null;
    case 'price': return s?.price ?? null;
    case 'updated': return s?.updated?.prices ?? null;
    default: return null;
  }
}

function sortedItems() {
  const { key, dir } = sort;
  return [...wl.items].sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    if (x == null && y == null) return a.symbol.localeCompare(b.symbol);
    if (x == null) return 1; // unloaded rows always last
    if (y == null) return -1;
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
  });
}

function renderWatchlist() {
  $('wl-empty').hidden = wl.items.length > 0;
  $('wl-wrap').hidden = wl.items.length === 0;
  document.querySelectorAll('#wl-table th button').forEach((b) => {
    const on = b.dataset.sort === sort.key;
    b.classList.toggle('sorted', on);
    b.textContent = b.textContent.replace(/ [▲▼]$/, '') + (on ? (sort.dir > 0 ? ' ▲' : ' ▼') : '');
  });
  $('wl-body').replaceChildren(
    ...sortedItems().map((item) => {
      const s = item.summary;
      const sig = s?.signal;
      const tr = el('tr', { className: s ? '' : 'unloaded' });
      tr.dataset.symbol = item.symbol;
      tr.append(el('td', {}, item.symbol));
      const sigTd = el('td');
      if (sig) sigTd.append(el('span', { className: `sig ${sig.label}` }, nice(sig.label) + (sig.lowConfidence ? ' (low confidence)' : '')));
      else sigTd.textContent = 'not loaded';
      tr.append(sigTd);
      tr.append(el('td', { className: 'num' }, sig ? signed(sig.score) : '–'));
      tr.append(el('td', { className: 'num' }, sig ? signed(sig.sentimentScore) : '–'));
      tr.append(el('td', { className: 'num' }, sig ? signed(sig.momentumScore) : '–'));
      tr.append(el('td', { className: 'num' }, s && s.price != null ? fmt(s.price) : '–'));
      const stale = item.needs.news || item.needs.prices;
      tr.append(el('td', {}, s ? `${when(s.updated.prices || s.updated.news)}${stale ? ' (stale)' : ''}` : '–'));
      const rmTd = el('td');
      const rm = el('button', { type: 'button', className: 'rm', title: `Remove ${item.symbol}`, ariaLabel: `Remove ${item.symbol} from watchlist` }, '×');
      rm.dataset.remove = item.symbol;
      rmTd.append(rm);
      tr.append(rmTd);
      return tr;
    })
  );
  updateLoadBtn();
  updateWatchBtn();
}

function loadCost() {
  const todo = wl.items.filter((i) => i.needs.news || i.needs.prices);
  return {
    todo,
    news: todo.filter((i) => i.needs.news).length * 3, // upper bound: 3 pages per ticker
    prices: todo.filter((i) => i.needs.prices).length,
  };
}

function updateLoadBtn() {
  const b = $('wl-load');
  const c = loadCost();
  b.disabled = loading || c.todo.length === 0;
  const calls = [c.news && `${c.news} news`, c.prices && `${c.prices} price`].filter(Boolean).join(' + ');
  b.textContent = c.todo.length
    ? `Load ${c.todo.length} ticker${c.todo.length > 1 ? 's' : ''} (up to ${calls} calls)`
    : 'Watchlist up to date';
}

function applyWatchlist(d) {
  wl = d;
  renderWatchlist();
  showUsage(d.usage, d.limits);
}

async function refreshWatchlist() {
  try {
    applyWatchlist(await (await fetch('/api/watchlist')).json());
  } catch {
    wlMsg('Could not load the watchlist.');
  }
}

async function watchlistRequest(method, sym) {
  try {
    const res = await fetch(`/api/watchlist/${encodeURIComponent(sym)}`, { method });
    const d = await res.json();
    if (!res.ok) return wlMsg(d.error || 'Watchlist request failed.');
    wlMsg('');
    applyWatchlist(d);
  } catch {
    wlMsg('Could not reach the server.');
  }
}

const STOP_CODES = ['rate_limited', 'bad_key', 'missing_key'];

/** Loads stale/missing tickers one at a time; stops on the first limit or key error. */
async function loadWatchlist() {
  if (loading) return;
  loading = true;
  updateLoadBtn();
  const { todo } = loadCost();
  const skipped = [];
  const failed = [];
  let stopReason = null;
  let loaded = 0;
  try {
    for (let i = 0; i < todo.length; i++) {
      const sym = todo[i].symbol;
      if (stopReason) {
        skipped.push(sym);
        continue;
      }
      wlMsg(`Loading ${sym} (${i + 1}/${todo.length})…`);
      try {
        const res = await fetch(`/api/analyze/${encodeURIComponent(sym)}`);
        const d = await res.json();
        showUsage(d.usage);
        // A limit/key error can arrive as a 200 with a stale-cache warning, so check failedCodes too.
        const codes = res.ok ? d.failedCodes || [] : [d.code];
        if (codes.some((c) => STOP_CODES.includes(c))) {
          stopReason = res.ok ? (d.warnings || []).join(' ') : d.error;
          skipped.push(sym); // not refreshed, even if it fell back to cached data
        } else if (res.ok) loaded++;
        else failed.push(`${sym} (${d.error})`);
      } catch {
        stopReason = 'Could not reach the server.';
        skipped.push(sym);
      }
      await refreshWatchlist();
    }
  } finally {
    loading = false;
    const parts = [`Loaded ${loaded} of ${todo.length}.`];
    if (stopReason) parts.push(`Stopped early: ${stopReason.replace(/\.\s*$/, '')}.`);
    if (skipped.length) parts.push(`Not loaded: ${skipped.join(', ')}.`);
    if (failed.length) parts.push(`Failed: ${failed.join('; ')}.`);
    wlMsg(parts.join(' '));
    updateLoadBtn();
  }
}

$('wl-load').addEventListener('click', loadWatchlist);
$('watch-btn').addEventListener('click', () => currentSymbol && watchlistRequest('POST', currentSymbol));
$('wl-body').addEventListener('click', (ev) => {
  const rm = ev.target.closest('[data-remove]');
  if (rm) return watchlistRequest('DELETE', rm.dataset.remove);
  const tr = ev.target.closest('tr');
  if (tr) {
    $('ticker').value = tr.dataset.symbol;
    showTicker(tr.dataset.symbol, true);
  }
});
document.querySelector('#wl-table thead').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-sort]');
  if (!b) return;
  const key = b.dataset.sort;
  sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: key === 'symbol' ? 1 : -1 };
  renderWatchlist();
});

fetch('/api/usage')
  .then((r) => r.json())
  .then((d) => {
    usageScope = d.scope || 'server';
    showUsage(d.usage, d.limits);
    const missing = Object.entries(d.keys).filter(([, ok]) => !ok).map(([k]) => k);
    if (missing.length) setStatus(`Missing API key(s): ${missing.join(', ')}. Add them to .env (local) or the API keys panel (hosted).`, true);
  })
  .catch(() => {});

refreshWatchlist(); // cache-only: spends no API calls

// ---------- Recent positive news (trending snapshot) ----------

let tr = null; // last /api/trending response

const trMsg = (m) => ($('tr-msg').textContent = m);

function ageText(ms) {
  const h = Math.floor(ms / 3600000);
  return h < 1 ? 'less than an hour ago' : h < 48 ? `${h} hour${h > 1 ? 's' : ''} ago` : `${Math.floor(h / 24)} days ago`;
}

function renderTrending() {
  if (!tr) return;
  const sel = $('tr-industry');
  if (!sel.options.length) {
    sel.append(el('option', { value: '' }, 'All industries'));
    tr.industries.forEach((i) => sel.append(el('option', { value: i }, i)));
  }
  const snap = tr.snapshot;
  const rows = snap ? (sel.value ? snap.industries[sel.value] || [] : snap.all) : [];
  $('tr-wrap').hidden = rows.length === 0;
  $('tr-empty').hidden = rows.length > 0;
  $('tr-empty').textContent = !snap
    ? tr.canEverRefresh
      ? `No snapshot yet. Use "Load trending" (${tr.refreshCost} calls).`
      : 'No snapshot yet. It is built automatically every 6 hours.'
    : 'No stocks in this industry in the latest snapshot.';
  $('tr-body').replaceChildren(
    ...rows.map((r, i) => {
      const tr_ = el('tr');
      tr_.dataset.symbol = r.symbol;
      if (r.headline) tr_.title = `${r.headline.title} (${r.headline.source || 'unknown source'})`;
      tr_.append(
        el('td', { className: 'rank' }, String(i + 1)),
        el('td', {}, r.symbol),
        el('td', { className: 'name' }, r.name),
        el('td', {}, r.industry),
        el('td', { className: 'num' }, signed(r.sentiment)),
        el('td', { className: 'num' }, r.limited ? `${r.stories} (limited data)` : String(r.stories))
      );
      return tr_;
    })
  );
  trMsg(
    snap
      ? `Snapshot built ${when(snap.generatedAt)} (${ageText(tr.ageMs)}).${tr.stale ? ' This snapshot is more than 24 hours old.' : ''}`
      : ''
  );
  updateTrendingButton();
}

function updateTrendingButton() {
  const btn = $('tr-load');
  btn.hidden = !tr.canEverRefresh;
  btn.disabled = !tr.canRefresh;
  btn.textContent = `Load trending (${tr.refreshCost} calls)`;
  btn.title = tr.canRefresh ? '' : 'The snapshot is under 6 hours old.';
}

async function refreshTrending() {
  try {
    tr = await (await fetch('/api/trending')).json();
    renderTrending();
  } catch {
    trMsg('Could not load the trending snapshot.');
  }
}

$('tr-industry').addEventListener('change', renderTrending);
$('tr-body').addEventListener('click', (ev) => {
  const row = ev.target.closest('tr');
  if (!row) return;
  $('ticker').value = row.dataset.symbol;
  showTicker(row.dataset.symbol); // full analysis: 3 news + 1 price call if not cached
  $('search').scrollIntoView({ behavior: 'smooth' });
});
$('tr-load').addEventListener('click', async () => {
  const btn = $('tr-load');
  btn.disabled = true;
  trMsg(`Loading trending news (${tr.refreshCost} calls)…`);
  try {
    const res = await fetch('/api/trending/refresh', { method: 'POST' });
    const d = await res.json();
    if (!res.ok) {
      trMsg(d.error || 'Could not build the snapshot.');
      showUsage(d.usage);
    } else {
      tr = d;
      renderTrending();
      fetch('/api/usage').then((r) => r.json()).then((u) => showUsage(u.usage, u.limits)).catch(() => {});
    }
  } catch {
    trMsg('Could not reach the server.');
  } finally {
    updateTrendingButton(); // leave any error message on screen
  }
});

refreshTrending(); // reads the cached snapshot: spends no API calls

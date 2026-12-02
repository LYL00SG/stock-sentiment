// Runs the app's API inside the browser (GitHub Pages has no server).
// Intercepts the page's own /api/* requests and answers them from localStorage + direct provider calls.
const { createCacheCore } = require('../lib/cache-core');
const { createWatchlistCore } = require('../lib/watchlist-core');
const { createApi } = require('../lib/api');

const CACHE_KEY = 'ss_cache';
const WATCHLIST_KEY = 'ss_watchlist';
const KEYS_KEY = 'ss_keys';

const read = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k));
  } catch {
    return null;
  }
};

const cacheStore = {
  load: () => read(CACHE_KEY),
  // On a full localStorage, drop the oldest cached tickers until it fits.
  save(data) {
    for (;;) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(data));
        return;
      } catch (err) {
        const oldest = Object.keys(data.entries).sort((a, b) => data.entries[a].fetchedAt - data.entries[b].fetchedAt)[0];
        if (!oldest) throw err;
        delete data.entries[oldest];
      }
    }
  },
};

const watchlistStore = {
  load: () => read(WATCHLIST_KEY),
  save: (tickers) => localStorage.setItem(WATCHLIST_KEY, JSON.stringify(tickers)),
};

// Keys embedded at build time (docs/config.js) win; otherwise the visitor's own keys from the panel.
const embedded = window.__EMBEDDED_KEYS__;
const getKeys = () => {
  const k = embedded || read(KEYS_KEY) || {};
  return { marketaux: k.marketaux || '', twelvedata: k.twelvedata || '' };
};

const api = createApi({ cache: createCacheCore(cacheStore), watchlist: createWatchlistCore(watchlistStore), getKeys });

const realFetch = window.fetch.bind(window);
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Same routes as server.js. `parts` is the path after /api/, e.g. ['analyze', 'AAPL']. */
async function route(parts, searchParams, method) {
  const [resource, ticker] = parts;
  const sym = ticker && decodeURIComponent(ticker);
  if (resource === 'usage') return api.usage();
  if (resource === 'analyze' && sym) return api.analyze(sym, { cacheOnly: searchParams.get('cacheOnly') === '1' });
  if (resource === 'watchlist' && !sym && method === 'GET') return api.watchlistState();
  if (resource === 'watchlist' && sym && method === 'POST') return api.addToWatchlist(sym);
  if (resource === 'watchlist' && sym && method === 'DELETE') return api.removeFromWatchlist(sym);
  return null;
}

// Page requests to /api/* are answered locally; everything else (the providers) goes to the network.
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  if (url.origin !== location.origin || !url.pathname.includes('/api/')) return realFetch(input, init);
  const method = ((init && init.method) || 'GET').toUpperCase();
  const parts = url.pathname.slice(url.pathname.indexOf('/api/') + 5).split('/').filter(Boolean);
  try {
    const body = await route(parts, url.searchParams, method);
    return body ? json(body) : json({ error: 'Not found' }, 404);
  } catch (err) {
    const { status, body } = api.errorResponse(err);
    return json(body, status);
  }
};

// ---- API keys panel: keys live only in this browser's localStorage ----
function el(tag, props = {}, text) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  if (text != null) e.textContent = text;
  return e;
}

function keysPanel() {
  const keys = getKeys();
  const panel = el('details', { id: 'keys-panel', className: 'card' });
  panel.open = !keys.marketaux || !keys.twelvedata;
  panel.append(el('summary', {}, 'API keys'));
  panel.append(
    el(
      'p',
      { className: 'usage' },
      'Free keys from marketaux.com and twelvedata.com. They are saved only in this browser (localStorage) and sent only to those two providers, never to this site or GitHub.'
    )
  );
  const form = el('form', { className: 'keys-form', autocomplete: 'off' });
  const field = (label, name) => {
    const input = el('input', { type: 'password', name, value: keys[name], autocomplete: 'off', spellcheck: false });
    const l = el('label', {}, label);
    l.append(input);
    return { l, input };
  };
  const m = field('Marketaux API key', 'marketaux');
  const t = field('Twelve Data API key', 'twelvedata');
  const save = el('button', { type: 'submit', className: 'secondary' }, 'Save keys');
  const clear = el('button', { type: 'button', className: 'secondary' }, 'Clear keys and data');
  form.append(m.l, t.l, save, clear);
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    localStorage.setItem(KEYS_KEY, JSON.stringify({ marketaux: m.input.value.trim(), twelvedata: t.input.value.trim() }));
    location.reload();
  });
  clear.addEventListener('click', () => {
    if (!confirm('Remove your keys, cached data and watchlist from this browser?')) return;
    [KEYS_KEY, CACHE_KEY, WATCHLIST_KEY].forEach((k) => localStorage.removeItem(k));
    location.reload();
  });
  panel.append(form);
  document.getElementById('watchlist').before(panel);
}

if (!embedded) keysPanel();

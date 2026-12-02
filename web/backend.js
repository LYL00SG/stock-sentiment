// The hosted (GitHub Pages) backend: the app's API answered from a localStorage-like store.
// No window/document use, so it can be tested in Node with a fake storage.
const { createCacheCore } = require('../lib/cache-core');
const { createWatchlistCore } = require('../lib/watchlist-core');
const { createApi } = require('../lib/api');

const KEYS = { cache: 'ss_cache', watchlist: 'ss_watchlist', keys: 'ss_keys' };

/**
 * storage: { getItem, setItem, removeItem } (localStorage).
 * embedded: { marketaux, twelvedata } keys baked in at build time, or null to use the visitor's own.
 * loadTrending: async () => snapshot|null, reads the static trending.json published with the site.
 */
function createBackend({ storage, embedded, loadTrending = async () => null }) {
  const read = (k) => {
    try {
      return JSON.parse(storage.getItem(k));
    } catch {
      return null;
    }
  };

  // sync: true because other tabs write the same storage; the cores re-read it before every operation.
  const cacheStore = {
    sync: true,
    load: () => read(KEYS.cache),
    // On a full storage, drop the oldest cached tickers until it fits.
    save(data) {
      for (;;) {
        try {
          storage.setItem(KEYS.cache, JSON.stringify(data));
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
    sync: true,
    load: () => read(KEYS.watchlist),
    save: (tickers) => storage.setItem(KEYS.watchlist, JSON.stringify(tickers)),
  };

  // Embedded keys win; otherwise the visitor's own keys from the panel.
  const getKeys = () => {
    const k = embedded || read(KEYS.keys) || {};
    return { marketaux: k.marketaux || '', twelvedata: k.twelvedata || '' };
  };

  const api = createApi({
    cache: createCacheCore(cacheStore),
    watchlist: createWatchlistCore(watchlistStore),
    getKeys,
    scope: 'browser',
    // The hosted snapshot is built by the scheduled workflow; visitors can only read it.
    trending: { canRefresh: false, get: loadTrending },
  });

  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const safeDecode = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s; // malformed escape: let ticker validation reject it with a 400
    }
  };

  /** Same routes as server.js. `parts` is the path after /api/, e.g. ['analyze', 'AAPL']. */
  async function route(parts, searchParams, method) {
    const [resource, ticker] = parts;
    const sym = resource === 'trending' ? null : ticker && safeDecode(ticker);
    if (resource === 'usage') return api.usage();
    if (resource === 'trending' && !ticker && method === 'GET') return api.trending();
    if (resource === 'trending' && ticker === 'refresh' && method === 'POST') return api.refreshTrending();
    if (resource === 'analyze' && sym) return api.analyze(sym, { cacheOnly: searchParams.get('cacheOnly') === '1' });
    if (resource === 'watchlist' && !sym && method === 'GET') return api.watchlistState();
    if (resource === 'watchlist' && sym && method === 'POST') return api.addToWatchlist(sym);
    if (resource === 'watchlist' && sym && method === 'DELETE') return api.removeFromWatchlist(sym);
    return null;
  }

  /** A Response for the page's own /api/* requests, or null for anything else (the caller sends it to the network). */
  async function handle(url, method, pageOrigin) {
    if (url.origin !== pageOrigin || !url.pathname.includes('/api/')) return null;
    const parts = url.pathname.slice(url.pathname.indexOf('/api/') + 5).split('/').filter(Boolean);
    try {
      const body = await route(parts, url.searchParams, method);
      return body ? json(body) : json({ error: 'Not found' }, 404);
    } catch (err) {
      const { status, body } = api.errorResponse(err);
      return json(body, status);
    }
  }

  return { api, handle, getKeys };
}

module.exports = { createBackend, KEYS };

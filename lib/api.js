// The app's API, independent of transport: used by the Express server and the in-browser (GitHub Pages) backend.
const { analyze, normalizeTicker, newsKey, priceKey, NEWS_TTL, PRICE_TTL } = require('./analyze');
const { fetchNews, fetchPrices, ApiError } = require('./providers');
const { MAX_TICKERS } = require('./watchlist-core');
const { describeSnapshot } = require('./trending');

const LIMITS = { marketaux: 100, twelvedata: 800 };

/**
 * getKeys() is called per request so keys saved later (browser) take effect immediately.
 * scope says whose calls the usage counter covers: 'server' (this app's own quota) or
 * 'browser' (one visitor's calls, while the keys' quota is shared by everyone).
 * trending: { canRefresh, get(): snapshot|null (may be async), refresh?(): snapshot } for the industry news panel.
 */
function createApi({ cache, watchlist, getKeys, scope = 'server', trending = { canRefresh: false, get: () => null } }) {
  async function trendingState() {
    return describeSnapshot(await trending.get(), { canRefresh: trending.canRefresh });
  }

  async function watchlistState() {
    const keys = getKeys();
    const items = await Promise.all(
      watchlist.list().map(async (symbol) => {
        const needs = {
          news: !cache.get(newsKey(symbol), NEWS_TTL)?.fresh,
          prices: !cache.get(priceKey(symbol), PRICE_TTL)?.fresh,
        };
        let summary = null;
        try {
          const a = await analyze(symbol, { cache, keys, cacheOnly: true });
          summary = { signal: a.signal, price: a.momentum ? a.momentum.price : null, updated: a.updated };
        } catch {
          // not loaded yet
        }
        return { symbol, summary, needs };
      })
    );
    return { items, max: MAX_TICKERS, usage: cache.usage(), limits: LIMITS };
  }

  return {
    usage() {
      const k = getKeys();
      return { usage: cache.usage(), limits: LIMITS, scope, keys: { marketaux: !!k.marketaux, twelvedata: !!k.twelvedata } };
    },
    /** cacheOnly never calls the upstream APIs (used when opening a watchlist row). */
    analyze: (ticker, { cacheOnly = false } = {}) =>
      analyze(ticker, { cache, fetchNews, fetchPrices, keys: getKeys(), cacheOnly }),
    watchlistState,
    /** Only tickers that were already analyzed successfully (prices cached) can be added. */
    async addToWatchlist(ticker) {
      const symbol = normalizeTicker(ticker);
      if (!cache.get(priceKey(symbol), Infinity)) {
        throw new ApiError(`Analyze ${symbol} successfully before adding it to the watchlist.`, 409, 'not_analyzed');
      }
      watchlist.add(symbol);
      return watchlistState();
    },
    async removeFromWatchlist(ticker) {
      watchlist.remove(normalizeTicker(ticker));
      return watchlistState();
    },
    trending: trendingState,
    async refreshTrending() {
      if (!trending.canRefresh) throw new ApiError('Refreshing is not available here.', 405, 'not_supported');
      await trending.refresh();
      return trendingState();
    },
    errorResponse(err) {
      return { status: err.status || 500, body: { error: err.message, code: err.code || 'error', usage: cache.usage() } };
    },
  };
}

module.exports = { createApi, LIMITS };

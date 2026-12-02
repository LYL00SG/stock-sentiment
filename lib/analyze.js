// Orchestrates cache + providers + scoring for one ticker.
const signal = require('./signal');
const { ApiError } = require('./providers');

const NEWS_TTL = 6 * 60 * 60 * 1000;
const PRICE_TTL = 15 * 60 * 1000;
const CHART_BARS = 126; // ~6 months of trading days

const newsKey = (symbol) => `news:${symbol}`;
const priceKey = (symbol) => `prices:v2:${symbol}`;

/** Upper-cases and validates a ticker; throws bad_ticker. */
function normalizeTicker(raw) {
  const symbol = String(raw || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z.\-]{0,5}$/.test(symbol)) {
    throw new ApiError('Enter a valid US ticker symbol (e.g. AAPL).', 400, 'bad_ticker');
  }
  return symbol;
}

// Upstream fetches currently in flight, per cache, so overlapping requests share one call.
const inflight = new WeakMap();

function fetchOnce(cache, key, fetcher) {
  let pending = inflight.get(cache);
  if (!pending) inflight.set(cache, (pending = new Map()));
  if (pending.has(key)) return pending.get(key);
  const p = (async () => {
    const value = await fetcher();
    cache.set(key, value);
    return value;
  })().finally(() => pending.delete(key));
  pending.set(key, p);
  return p;
}

/**
 * Cache-first fetch. On failure falls back to stale cache with a warning; rethrows if none.
 * A fallback also records the error code in ctx.codes so callers still see limit/key errors.
 * With cacheOnly it never calls the fetcher: returns whatever is cached (stale flagged) or throws not_loaded.
 */
async function cached(cache, key, ttl, fetcher, label, ctx, cacheOnly = false) {
  const hit = cache.get(key, ttl);
  if (hit && hit.fresh) return { value: hit.value, fetchedAt: hit.fetchedAt, stale: false };
  if (cacheOnly) {
    if (hit) return { value: hit.value, fetchedAt: hit.fetchedAt, stale: true };
    throw new ApiError(`${label} not loaded yet`, 404, 'not_loaded');
  }
  try {
    const value = await fetchOnce(cache, key, fetcher);
    return { value, fetchedAt: Date.now(), stale: false };
  } catch (err) {
    if (hit) {
      ctx.warnings.push(`${label}: ${err.message}. Showing cached data.`);
      if (err.code) ctx.codes.push(err.code);
      return { value: hit.value, fetchedAt: hit.fetchedAt, stale: true };
    }
    throw err;
  }
}

async function analyze(rawSymbol, { cache, fetchNews, fetchPrices, keys, cacheOnly = false }) {
  const symbol = normalizeTicker(rawSymbol);
  const ctx = { warnings: [], codes: [] };
  const warnings = ctx.warnings;
  const errors = {};
  const countCall = (p) => cache.countCall(p);

  const [newsRes, priceRes] = await Promise.allSettled([
    cached(cache, newsKey(symbol), NEWS_TTL, () => fetchNews(symbol, { apiKey: keys.marketaux, countCall }), 'News', ctx, cacheOnly),
    cached(cache, priceKey(symbol), PRICE_TTL, () => fetchPrices(symbol, { apiKey: keys.twelvedata, countCall }), 'Prices', ctx, cacheOnly),
  ]);

  const news = newsRes.status === 'fulfilled' ? newsRes.value : null;
  const prices = priceRes.status === 'fulfilled' ? priceRes.value : null;
  if (!news) errors.news = newsRes.reason.message;
  if (!prices) errors.prices = priceRes.reason.message;

  // A ticker the price API doesn't know is a clear "not found", whatever news says.
  if (!prices && priceRes.reason.code === 'not_found') throw priceRes.reason;
  if (!news && !prices) {
    if (cacheOnly) throw new ApiError('Not loaded yet. Use "Load watchlist" to fetch it.', 404, 'not_loaded');
    const reason = priceRes.reason;
    throw new ApiError(`${errors.news}; ${errors.prices}`, reason.status || 502, reason.code);
  }
  for (const [k, msg] of Object.entries(errors)) warnings.push(`${k === 'news' ? 'News' : 'Prices'} unavailable: ${msg}`);

  const articles = news ? news.value : [];
  const sentiment = news ? signal.sentimentScore(articles, symbol) : null;
  const closes = prices ? prices.value.map((p) => p.close) : [];
  const momentum = prices ? signal.momentumScore(closes) : null;
  const result = signal.combineSignal(sentiment, momentum);

  let chart = null;
  if (prices) {
    const ma50 = signal.smaSeries(closes, signal.CONFIG.SHORT_MA);
    const ma200 = signal.smaSeries(closes, signal.CONFIG.LONG_MA);
    const from = Math.max(0, closes.length - CHART_BARS);
    chart = {
      dates: prices.value.slice(from).map((p) => p.date),
      close: closes.slice(from),
      ma50: ma50.slice(from),
      ma200: ma200.slice(from),
    };
  }

  const unique = new Set(signal.dedupeArticles(articles, symbol));
  const headlines = articles
    .map((a) => {
      const e = signal.entityFor(a, symbol);
      const s = e && typeof e.sentiment_score === 'number' ? e.sentiment_score : null;
      return {
        title: a.title,
        url: a.url,
        source: a.source,
        publishedAt: a.published_at,
        score: s,
        relevance: e ? e.match_score ?? null : null,
        counted: signal.isCounted(e) && unique.has(a),
        tag: signal.tagSentiment(s),
      };
    })
    .sort((x, y) => new Date(y.publishedAt) - new Date(x.publishedAt));

  return {
    symbol,
    signal: result && {
      ...result,
      sentimentScore: sentiment ? sentiment.score : null,
      articleCount: sentiment ? sentiment.count : 0,
      momentumScore: momentum ? momentum.score : null,
    },
    momentum: momentum && { price: momentum.price, ma50: momentum.ma50, ma200: momentum.ma200 },
    chart,
    headlines,
    warnings,
    updated: { news: news ? news.fetchedAt : null, prices: prices ? prices.fetchedAt : null },
    stale: { news: !!(news && news.stale), prices: !!(prices && prices.stale) },
    failedCodes: [...ctx.codes, newsRes.reason?.code, priceRes.reason?.code].filter(Boolean),
    usage: cache.usage(),
    disclaimer: 'Experimental signal for education only. Not financial advice.',
  };
}

module.exports = { analyze, normalizeTicker, newsKey, priceKey, NEWS_TTL, PRICE_TTL };

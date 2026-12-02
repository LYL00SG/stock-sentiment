require('dotenv').config();
const path = require('node:path');
const express = require('express');
const { createCache } = require('./lib/cache');
const { fetchNews, fetchPrices } = require('./lib/providers');
const { analyze, normalizeTicker, newsKey, priceKey, NEWS_TTL, PRICE_TTL } = require('./lib/analyze');
const { createWatchlist, MAX_TICKERS } = require('./lib/watchlist');

const app = express();
const cache = createCache();
const watchlist = createWatchlist();
const LIMITS = { marketaux: 100, twelvedata: 800 };
const keys = {
  marketaux: process.env.MARKETAUX_API_KEY,
  twelvedata: process.env.TWELVEDATA_API_KEY,
};

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/usage', (req, res) => {
  res.json({
    usage: cache.usage(),
    limits: LIMITS,
    keys: { marketaux: !!keys.marketaux, twelvedata: !!keys.twelvedata },
  });
});

function sendError(res, err) {
  res.status(err.status || 500).json({ error: err.message, code: err.code || 'error', usage: cache.usage() });
}

// ?cacheOnly=1 never calls the upstream APIs (used when opening a watchlist row).
app.get('/api/analyze/:ticker', async (req, res) => {
  try {
    res.json(await analyze(req.params.ticker, { cache, fetchNews, fetchPrices, keys, cacheOnly: req.query.cacheOnly === '1' }));
  } catch (err) {
    sendError(res, err);
  }
});

// Cache-only summary of every watchlist ticker plus which parts need an API call to refresh.
async function watchlistState() {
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

app.get('/api/watchlist', async (req, res) => res.json(await watchlistState()));

// Only tickers that were already analyzed successfully (prices cached) can be added.
app.post('/api/watchlist/:ticker', async (req, res) => {
  try {
    const symbol = normalizeTicker(req.params.ticker);
    if (!cache.get(priceKey(symbol), Infinity)) {
      return res.status(409).json({ error: `Analyze ${symbol} successfully before adding it to the watchlist.`, code: 'not_analyzed' });
    }
    watchlist.add(symbol);
    res.json(await watchlistState());
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/watchlist/:ticker', async (req, res) => {
  try {
    watchlist.remove(normalizeTicker(req.params.ticker));
    res.json(await watchlistState());
  } catch (err) {
    sendError(res, err);
  }
});

const port = Number(process.env.PORT) || 3000;
// Loopback only: the API has no auth and every lookup spends your free-tier quota.
app.listen(port, '127.0.0.1', () => {
  console.log(`Stock sentiment app: http://localhost:${port}`);
  if (!keys.marketaux) console.warn('Warning: MARKETAUX_API_KEY is not set (see .env.example)');
  if (!keys.twelvedata) console.warn('Warning: TWELVEDATA_API_KEY is not set (see .env.example)');
});

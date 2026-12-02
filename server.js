require('dotenv').config();
const path = require('node:path');
const express = require('express');
const { createCache } = require('./lib/cache');
const { createWatchlist } = require('./lib/watchlist');
const { createApi } = require('./lib/api');
const { createTrendingStore } = require('./lib/trending-store');

const app = express();
const keys = {
  marketaux: process.env.MARKETAUX_API_KEY,
  twelvedata: process.env.TWELVEDATA_API_KEY,
};
const cache = createCache();
const trending = createTrendingStore({ getKeys: () => keys, countCall: (p) => cache.countCall(p) });
const api = createApi({ cache, watchlist: createWatchlist(), getKeys: () => keys, trending });

app.use(express.static(path.join(__dirname, 'public')));

function sendError(res, err) {
  const { status, body } = api.errorResponse(err);
  res.status(status).json(body);
}

app.get('/api/usage', (req, res) => res.json(api.usage()));

app.get('/api/analyze/:ticker', async (req, res) => {
  try {
    res.json(await api.analyze(req.params.ticker, { cacheOnly: req.query.cacheOnly === '1' }));
  } catch (err) {
    sendError(res, err);
  }
});

// Reads the cached snapshot only; spends no API calls.
app.get('/api/trending', async (req, res) => {
  try {
    res.json(await api.trending());
  } catch (err) {
    sendError(res, err);
  }
});

// Rebuilds the snapshot (11 Marketaux calls); refused while the current one is under 6 hours old.
app.post('/api/trending/refresh', async (req, res) => {
  try {
    res.json(await api.refreshTrending());
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/watchlist', async (req, res) => {
  try {
    res.json(await api.watchlistState());
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/watchlist/:ticker', async (req, res) => {
  try {
    res.json(await api.addToWatchlist(req.params.ticker));
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/watchlist/:ticker', async (req, res) => {
  try {
    res.json(await api.removeFromWatchlist(req.params.ticker));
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

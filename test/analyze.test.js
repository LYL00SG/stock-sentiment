const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createCache } = require('../lib/cache');
const { analyze } = require('../lib/analyze');
const { ApiError } = require('../lib/providers');

const tmpCache = (now) => createCache(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-')), 'c.json'), now);
const keys = { marketaux: 'k', twelvedata: 'k' };
const bars = Array.from({ length: 250 }, (_, i) => ({ date: `d${i}`, close: 100 + i }));
const news = [1, 2, 3].map((n) => ({
  title: `t${n}`, url: 'https://x.test', source: 's', published_at: `2026-01-0${n}T00:00:00Z`,
  entities: [{ symbol: 'AAPL', match_score: 10, sentiment_score: 0.5 }],
}));

test('analyze returns a BUY for positive news and uptrend, and caches', async () => {
  const cache = tmpCache();
  let newsCalls = 0;
  const deps = {
    cache, keys,
    fetchNews: async () => { newsCalls++; return news; },
    fetchPrices: async () => bars,
  };
  const a = await analyze('aapl', deps);
  assert.equal(a.signal.label, 'BUY');
  assert.equal(a.signal.lowConfidence, false);
  await analyze('AAPL', deps);
  assert.equal(newsCalls, 1, 'second lookup served from cache');
});

test('stale cache is served with a warning when the API fails', async () => {
  let t = 0;
  const cache = tmpCache(() => t);
  const ok = { cache, keys, fetchNews: async () => news, fetchPrices: async () => bars };
  await analyze('AAPL', ok);
  t = 7 * 60 * 60 * 1000; // past both TTLs
  const failing = {
    cache, keys,
    fetchNews: async () => { throw new ApiError('limit', 429, 'rate_limited'); },
    fetchPrices: async () => bars,
  };
  const r = await analyze('AAPL', failing);
  assert.equal(r.headlines.length, 3);
  assert.ok(r.warnings.some((w) => /cached/i.test(w)));
});

test('cacheOnly never calls providers: serves cache (flags stale) or throws not_loaded', async () => {
  let t = 0;
  const cache = tmpCache(() => t);
  const boom = async () => { throw new Error('provider must not be called'); };
  await assert.rejects(() => analyze('AAPL', { cache, keys, cacheOnly: true, fetchNews: boom, fetchPrices: boom }), (e) => e.code === 'not_loaded');

  await analyze('AAPL', { cache, keys, fetchNews: async () => news, fetchPrices: async () => bars });
  const fresh = await analyze('AAPL', { cache, keys, cacheOnly: true, fetchNews: boom, fetchPrices: boom });
  assert.deepEqual(fresh.stale, { news: false, prices: false });

  t = 7 * 60 * 60 * 1000;
  const old = await analyze('AAPL', { cache, keys, cacheOnly: true, fetchNews: boom, fetchPrices: boom });
  assert.deepEqual(old.stale, { news: true, prices: true });
  assert.equal(old.signal.label, 'BUY');
});

test('failedCodes reports a rate limit that was downgraded to a warning', async () => {
  const deps = {
    cache: tmpCache(), keys,
    fetchNews: async () => { throw new ApiError('limit', 429, 'rate_limited'); },
    fetchPrices: async () => bars,
  };
  const r = await analyze('AAPL', deps);
  assert.deepEqual(r.failedCodes, ['rate_limited']);
});

test('unknown ticker surfaces a not_found error', async () => {
  const deps = {
    cache: tmpCache(), keys,
    fetchNews: async () => [],
    fetchPrices: async () => { throw new ApiError('nope', 404, 'not_found'); },
  };
  await assert.rejects(() => analyze('ZZZZ', deps), (e) => e.code === 'not_found');
});

test('invalid ticker is rejected without calling providers', async () => {
  const deps = {
    cache: tmpCache(), keys,
    fetchNews: async () => { throw new Error('should not be called'); },
    fetchPrices: async () => { throw new Error('should not be called'); },
  };
  await assert.rejects(() => analyze('../etc', deps), (e) => e.code === 'bad_ticker');
});

test('both sources failing with no cache is an error, never fake data', async () => {
  const fail = async () => { throw new ApiError('missing key', 503, 'missing_key'); };
  await assert.rejects(() => analyze('AAPL', { cache: tmpCache(), keys, fetchNews: fail, fetchPrices: fail }), (e) => e.code === 'missing_key');
});

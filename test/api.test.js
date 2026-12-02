const test = require('node:test');
const assert = require('node:assert/strict');
const { createApi } = require('../lib/api');
const { createCacheCore } = require('../lib/cache-core');
const { createWatchlistCore, MAX_TICKERS } = require('../lib/watchlist-core');

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const memStore = () => {
  let v = null;
  return { load: () => v, save: (x) => { v = JSON.parse(JSON.stringify(x)); } };
};
const makeApi = (keys = { marketaux: 'm', twelvedata: 't' }) => {
  const stores = { cache: memStore(), wl: memStore() };
  return {
    stores,
    api: createApi({
      cache: createCacheCore(stores.cache),
      watchlist: createWatchlistCore(stores.wl),
      getKeys: () => keys,
    }),
  };
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const article = (n) => ({
  uuid: `u${n}`, title: `t${n}`, url: 'https://x.test', source: 's', published_at: '2026-01-01T00:00:00Z',
  entities: [{ symbol: 'AAPL', match_score: 10 + n, sentiment_score: 0.3 + n / 10 }],
});
const stubProviders = (calls = []) => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('marketaux')) return json({ data: [1, 2, 3].map(article) });
    return json({
      status: 'ok',
      values: Array.from({ length: 330 }, (_, i) => ({ datetime: `d${330 - i}`, close: String(430 - i) })),
    });
  };
  return calls;
};

test('usage reports which keys are configured', () => {
  assert.deepEqual(makeApi({ marketaux: 'x', twelvedata: '' }).api.usage().keys, { marketaux: true, twelvedata: false });
});

test('watchlist add needs a prior successful analysis, then works from cache only', async () => {
  const { api } = makeApi();
  await assert.rejects(() => api.addToWatchlist('AAPL'), (e) => e.code === 'not_analyzed' && e.status === 409);

  const calls = stubProviders();
  await api.analyze('AAPL');
  const spent = calls.length;

  const state = await api.addToWatchlist('aapl');
  assert.deepEqual(state.items.map((i) => i.symbol), ['AAPL']);
  assert.equal(state.items[0].summary.signal.label, 'BUY');
  assert.deepEqual(state.items[0].needs, { news: false, prices: false });
  assert.equal(calls.length, spent, 'listing the watchlist must not call the providers');

  const after = await api.removeFromWatchlist('AAPL');
  assert.deepEqual(after.items, []);
});

test('watchlist is capped at the maximum', async () => {
  const { api } = makeApi();
  stubProviders();
  const syms = Array.from({ length: MAX_TICKERS + 1 }, (_, i) => `T${String.fromCharCode(65 + i)}`);
  for (const s of syms) await api.analyze(s);
  for (const s of syms.slice(0, MAX_TICKERS)) await api.addToWatchlist(s);
  await assert.rejects(() => api.addToWatchlist(syms[MAX_TICKERS]), (e) => e.code === 'watchlist_full');
});

test('errorResponse shapes status, code and usage', () => {
  const { api } = makeApi();
  const r = api.errorResponse(Object.assign(new Error('nope'), { status: 429, code: 'rate_limited' }));
  assert.equal(r.status, 429);
  assert.equal(r.body.code, 'rate_limited');
  assert.equal(r.body.error, 'nope');
  assert.ok(r.body.usage);
  assert.equal(api.errorResponse(new Error('x')).status, 500);
});

test('keys are read per request, so saving keys later takes effect', async () => {
  let keys = { marketaux: '', twelvedata: '' };
  const api = createApi({ cache: createCacheCore(memStore()), watchlist: createWatchlistCore(memStore()), getKeys: () => keys });
  await assert.rejects(() => api.analyze('AAPL'), (e) => e.code === 'missing_key');
  stubProviders();
  keys = { marketaux: 'm', twelvedata: 't' };
  assert.equal((await api.analyze('AAPL')).symbol, 'AAPL');
});

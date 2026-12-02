const test = require('node:test');
const assert = require('node:assert/strict');
const { createBackend, KEYS } = require('../web/backend');

const ORIGIN = 'https://example.github.io';
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

/** localStorage stand-in. maxChars simulates the browser quota. */
const fakeStorage = (maxChars = Infinity) => {
  const m = new Map();
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) {
      if (v.length > maxChars) throw new Error('QuotaExceededError');
      m.set(k, String(v));
    },
    removeItem: (k) => m.delete(k),
  };
};

const KEYS_OK = { marketaux: 'm', twelvedata: 't' };
const call = async (backend, path, method = 'GET') => {
  const res = await backend.handle(new URL(path, ORIGIN), method, ORIGIN);
  return res && { status: res.status, body: await res.json() };
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const article = (n) => ({
  uuid: `u${n}`, title: `t${n}`, url: 'https://x.test', source: 's', published_at: '2026-01-01T00:00:00Z',
  entities: [{ symbol: 'ANY', match_score: 10 + n, sentiment_score: 0.3 + n / 10 }],
});
const stubProviders = () => {
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.host === 'api.marketaux.com') {
      const sym = u.searchParams.get('symbols');
      return json({ data: [1, 2, 3].map((n) => ({ ...article(n), title: `${sym} ${n}`, entities: [{ ...article(n).entities[0], symbol: sym }] })) });
    }
    return json({ status: 'ok', values: Array.from({ length: 330 }, (_, i) => ({ datetime: `d${330 - i}`, close: String(430 - i) })) });
  };
};
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test('handle ignores non-API and cross-origin requests', async () => {
  const b = createBackend({ storage: fakeStorage(), embedded: KEYS_OK });
  assert.equal(await b.handle(new URL('/style.css', ORIGIN), 'GET', ORIGIN), null);
  assert.equal(await b.handle(new URL('https://api.marketaux.com/v1/news/all'), 'GET', ORIGIN), null);
  assert.equal(await b.handle(new URL('https://other.example/api/usage'), 'GET', ORIGIN), null);
});

test('routes work under a Pages sub-path and report the browser scope', async () => {
  const b = createBackend({ storage: fakeStorage(), embedded: KEYS_OK });
  const r = await call(b, '/stock-sentiment/api/usage');
  assert.equal(r.status, 200);
  assert.equal(r.body.scope, 'browser');
  assert.deepEqual(r.body.keys, { marketaux: true, twelvedata: true });
  assert.equal((await call(b, '/api/nope')).status, 404);
  assert.equal((await call(b, '/api/watchlist')).status, 200);
});

test('a malformed escape in the ticker is a 400, not a crash', async () => {
  const b = createBackend({ storage: fakeStorage(), embedded: KEYS_OK });
  for (const bad of ['/api/analyze/AAPL%', '/api/analyze/%E0%A4%A', '/api/analyze/..%2F..']) {
    const r = await call(b, bad);
    assert.equal(r.status, 400, bad);
    assert.equal(r.body.code, 'bad_ticker');
  }
});

test('embedded keys win over panel keys, which win over nothing', () => {
  const panel = fakeStorage();
  panel.setItem(KEYS.keys, JSON.stringify({ marketaux: 'panel-m', twelvedata: 'panel-t' }));
  assert.deepEqual(createBackend({ storage: panel, embedded: { marketaux: 'e-m', twelvedata: 'e-t' } }).getKeys(), { marketaux: 'e-m', twelvedata: 'e-t' });
  assert.deepEqual(createBackend({ storage: panel, embedded: null }).getKeys(), { marketaux: 'panel-m', twelvedata: 'panel-t' });
  assert.deepEqual(createBackend({ storage: fakeStorage(), embedded: null }).getKeys(), { marketaux: '', twelvedata: '' });
});

test('analyze and the watchlist routes round-trip through storage', async () => {
  stubProviders();
  const storage = fakeStorage();
  const b = createBackend({ storage, embedded: KEYS_OK });
  assert.equal((await call(b, '/api/watchlist/AAPL', 'POST')).status, 409);
  assert.equal((await call(b, '/api/analyze/AAPL')).status, 200);
  const added = await call(b, '/api/watchlist/AAPL', 'POST');
  assert.deepEqual(added.body.items.map((i) => i.symbol), ['AAPL']);
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.watchlist)), ['AAPL']);
  assert.deepEqual((await call(b, '/api/watchlist/AAPL', 'DELETE')).body.items, []);
});

test('two tabs sharing one storage do not overwrite each other', async () => {
  stubProviders();
  const storage = fakeStorage();
  const tabA = createBackend({ storage, embedded: KEYS_OK });
  const tabB = createBackend({ storage, embedded: KEYS_OK }); // loaded while storage was still empty

  await call(tabA, '/api/analyze/AAPL');
  await call(tabA, '/api/watchlist/AAPL', 'POST');
  await call(tabB, '/api/analyze/MSFT'); // must not wipe tab A's cached AAPL
  await call(tabB, '/api/watchlist/MSFT', 'POST'); // must not wipe tab A's AAPL

  const seenByA = (await call(tabA, '/api/watchlist')).body;
  assert.deepEqual(seenByA.items.map((i) => i.symbol).sort(), ['AAPL', 'MSFT']);
  assert.ok(seenByA.items.every((i) => i.summary), 'both tickers keep their cached data');
  assert.deepEqual(seenByA.usage && { m: seenByA.usage.marketaux, t: seenByA.usage.twelvedata }, { m: 6, t: 2 }, 'both tabs\' calls are counted');
});

test('a full storage evicts the oldest cached ticker instead of failing', async () => {
  stubProviders();
  const storage = fakeStorage(30000); // roughly two tickers' worth
  const b = createBackend({ storage, embedded: KEYS_OK });
  for (const sym of ['AAA', 'BBB', 'CCC']) {
    const r = await call(b, `/api/analyze/${sym}`);
    assert.equal(r.status, 200, sym);
    await tick();
  }
  const keys = Object.keys(JSON.parse(storage.getItem(KEYS.cache)).entries);
  assert.ok(keys.includes('prices:v2:CCC'), 'newest ticker is kept');
  assert.ok(!keys.includes('prices:v2:AAA'), 'oldest ticker was evicted');
});

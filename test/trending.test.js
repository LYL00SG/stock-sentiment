const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { INDUSTRIES, TRENDING, rankTrending, buildSnapshot, describeSnapshot } = require('../lib/trending');
const { createTrendingStore } = require('../lib/trending-store');
const { createApi } = require('../lib/api');
const { createCacheCore } = require('../lib/cache-core');
const { createWatchlistCore } = require('../lib/watchlist-core');
const { createBackend } = require('../web/backend');

const ent = (symbol, o = {}) => ({ symbol, name: `${symbol} Inc`, industry: 'Technology', type: 'equity', match_score: 20, sentiment_score: 0.6, ...o });
const art = (title, entities, published = '2026-12-01T10:00:00Z') => ({ title, url: `https://x.test/${title}`, source: 's', published_at: published, entities });
const H = 3600 * 1000;

test('rankTrending credits only qualifying entities and orders by sentiment, then stories', () => {
  const r = rankTrending({
    Technology: [
      art('Apple soars', [ent('AAPL', { sentiment_score: 0.7, match_score: 25 })]),
      art('Apple record quarter', [ent('AAPL', { sentiment_score: 0.5, match_score: 25 })]),
      art('Microsoft cloud win', [ent('MSFT', { sentiment_score: 0.65, match_score: 25 })]),
      art('Mixed bag', [
        ent('NVDA', { industry: 'Healthcare' }), // other industry: not credited here
        ent('WEAK', { sentiment_score: 0.1 }), // below the sentiment bar
        ent('FUND', { type: 'etf' }), // not an equity
        ent('FAINT', { match_score: 3 }), // barely mentioned
      ]),
    ],
  });
  const tech = r.industries.Technology;
  assert.deepEqual(tech.map((x) => x.symbol), ['MSFT', 'AAPL'], 'MSFT 0.65 beats AAPL avg 0.6');
  assert.equal(tech.find((x) => x.symbol === 'AAPL').stories, 2);
  assert.equal(tech.find((x) => x.symbol === 'AAPL').limited, false);
  assert.equal(tech.find((x) => x.symbol === 'MSFT').limited, true, 'a single story is flagged limited data');
  assert.deepEqual(r.industries.Healthcare, [], 'NVDA is not credited by the Technology call');
  assert.deepEqual(r.all.map((x) => x.symbol), ['MSFT', 'AAPL']);
});

test('syndicated copies of one story count once', () => {
  const r = rankTrending({
    Technology: [art('Same story', [ent('AAPL')]), art('Same story!', [ent('AAPL')]), art('Other', [ent('AAPL', { sentiment_score: 0.61 })])],
  });
  assert.equal(r.industries.Technology[0].stories, 2);
});

test('each list is capped at the top 10, overall and per industry', () => {
  const many = Array.from({ length: 14 }, (_, i) => art(`t${i}`, [ent(`T${String.fromCharCode(65 + i)}`, { sentiment_score: 0.3 + i / 100 })]));
  const r = rankTrending({ Technology: many });
  assert.equal(r.industries.Technology.length, TRENDING.TOP_N);
  assert.equal(r.all.length, TRENDING.TOP_N);
  assert.equal(r.all[0].symbol, 'TN', 'highest sentiment first');
});

test('buildSnapshot makes one call per industry, in order', async () => {
  const seen = [];
  const snap = await buildSnapshot({
    apiKey: 'k',
    countCall: () => {},
    now: () => 1234,
    fetchIndustryNews: async (industry, opts) => {
      seen.push(industry);
      assert.equal(opts.hours, TRENDING.WINDOW_HOURS);
      assert.equal(opts.minSentiment, TRENDING.MIN_SENTIMENT);
      return industry === 'Energy' ? [art('Oil up', [ent('XOM', { industry: 'Energy' })])] : [];
    },
  });
  assert.deepEqual(seen, INDUSTRIES);
  assert.equal(snap.calls, INDUSTRIES.length);
  assert.equal(snap.generatedAt, 1234);
  assert.deepEqual(snap.industries.Energy.map((x) => x.symbol), ['XOM']);
});

test('diagnostics expose an industry-name mismatch instead of hiding it', async () => {
  const snap = await buildSnapshot({
    apiKey: 'k',
    countCall: () => {},
    fetchIndustryNews: async (industry) =>
      // Marketaux answering with a different industry string than we asked for
      industry === 'Healthcare' ? [art('Drug approved', [ent('PFE', { industry: 'Health Care' })])] : [],
  });
  const d = snap.diagnostics.Healthcare;
  assert.equal(d.articles, 1);
  assert.equal(d.entities, 1);
  assert.equal(d.qualified, 0, 'nothing matched');
  assert.equal(d.rows, 0);
  assert.deepEqual(d.entityIndustries, ['Health Care']);
  assert.deepEqual(snap.diagnostics.Energy, { articles: 0, entities: 0, qualified: 0, rows: 0, entityIndustries: [] });
});

test('two simultaneous refreshes share one build instead of spending the calls twice', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-')), 't.json');
  let calls = 0;
  const store = createTrendingStore({
    file,
    getKeys: () => ({ marketaux: 'k' }),
    countCall: () => {},
    fetchIndustry: async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return [];
    },
  });
  const [a, b] = await Promise.all([store.refresh(), store.refresh()]);
  assert.equal(calls, INDUSTRIES.length, 'one build, not two');
  assert.equal(a.generatedAt, b.generatedAt);
});

test('buildSnapshot is all or nothing: the first failure stops the run', async () => {
  const seen = [];
  await assert.rejects(
    () =>
      buildSnapshot({
        apiKey: 'k',
        countCall: () => {},
        fetchIndustryNews: async (industry) => {
          seen.push(industry);
          if (seen.length === 3) throw Object.assign(new Error('limit'), { code: 'rate_limited' });
          return [];
        },
      }),
    (e) => e.code === 'rate_limited'
  );
  assert.equal(seen.length, 3, 'no further calls after the failure');
});

test('describeSnapshot: refresh allowed only when missing or 6h old; stale after 24h', () => {
  const now = 100 * H;
  const at = (hoursAgo) => ({ generatedAt: now - hoursAgo * H });
  assert.equal(describeSnapshot(null, { canRefresh: true, now }).canRefresh, true);
  assert.equal(describeSnapshot(at(1), { canRefresh: true, now }).canRefresh, false);
  assert.equal(describeSnapshot(at(7), { canRefresh: true, now }).canRefresh, true);
  assert.equal(describeSnapshot(at(25), { canRefresh: true, now }).stale, true);
  assert.equal(describeSnapshot(at(5), { canRefresh: true, now }).stale, false);
  const hosted = describeSnapshot(at(7), { canRefresh: false, now });
  assert.deepEqual([hosted.canRefresh, hosted.canEverRefresh], [false, false]);
});

test('the local store refuses to rebuild a fresh snapshot and counts every call', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-')), 't.json');
  let t = 1000 * H;
  let calls = 0;
  const store = createTrendingStore({
    file,
    getKeys: () => ({ marketaux: 'k' }),
    countCall: () => calls++,
    now: () => t,
    fetchIndustry: async (industry, o) => {
      o.countCall('marketaux');
      return [];
    },
  });
  assert.equal(store.get(), null);
  await store.refresh();
  assert.equal(calls, INDUSTRIES.length);
  assert.equal(store.get().calls, INDUSTRIES.length);

  t += 2 * H;
  await assert.rejects(() => store.refresh(), (e) => e.code === 'too_fresh' && e.status === 409);
  assert.equal(calls, INDUSTRIES.length, 'a refused refresh spends nothing');

  t += 5 * H;
  await store.refresh();
  assert.equal(calls, INDUSTRIES.length * 2);
});

const memStore = () => {
  let v = null;
  return { load: () => v, save: (x) => { v = JSON.parse(JSON.stringify(x)); } };
};
const baseApi = (extra = {}) =>
  createApi({ cache: createCacheCore(memStore()), watchlist: createWatchlistCore(memStore()), getKeys: () => ({ marketaux: 'k' }), ...extra });

test('api: trending state, refresh, and not_supported when there is no refreshable store', async () => {
  let snap = null;
  const api = baseApi({
    trending: {
      canRefresh: true,
      get: () => snap,
      refresh: async () => { snap = { generatedAt: Date.now() - 7 * H, calls: 11, industries: {}, all: [] }; },
    },
  });
  const empty = await api.trending();
  assert.equal(empty.snapshot, null);
  assert.deepEqual(empty.industries, INDUSTRIES);
  assert.equal(empty.canRefresh, true);
  assert.equal((await api.refreshTrending()).snapshot.calls, 11);

  await assert.rejects(() => baseApi().refreshTrending(), (e) => e.code === 'not_supported' && e.status === 405);
});

test('hosted backend serves the static snapshot read-only', async () => {
  const snapshot = { generatedAt: Date.now() - H, calls: 11, industries: { Technology: [] }, all: [] };
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const backend = createBackend({ storage, embedded: null, loadTrending: async () => snapshot });
  const origin = 'https://example.github.io';
  const get = async (p, method = 'GET') => {
    const res = await backend.handle(new URL(p, origin), method, origin);
    return { status: res.status, body: await res.json() };
  };
  const ok = await get('/stock-sentiment/api/trending');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.snapshot.calls, 11);
  assert.equal(ok.body.canEverRefresh, false);
  assert.equal((await get('/api/trending/refresh', 'POST')).status, 405);

  const none = createBackend({ storage, embedded: null }); // no loader: no snapshot yet
  const res = await none.handle(new URL('/api/trending', origin), 'GET', origin);
  assert.equal((await res.json()).snapshot, null);
});

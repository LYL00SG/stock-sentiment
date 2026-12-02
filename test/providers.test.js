const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchNews, fetchPrices, fetchIndustryNews } = require('../lib/providers');

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const stub = (...responses) => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    const r = responses.shift();
    if (!r) throw new Error('unexpected extra fetch');
    return r instanceof Error ? Promise.reject(r) : r;
  };
  return urls;
};
const opts = () => {
  const calls = [];
  return { apiKey: 'k', countCall: (p) => calls.push(p), calls };
};
const article = (n) => ({
  uuid: `u${n}`, title: `t${n}`, url: 'https://x.test', source: 's', published_at: '2026-01-01T00:00:00Z',
  entities: [{ symbol: 'AAPL', name: 'Apple', match_score: 12.5, sentiment_score: 0.4, extra: 'dropped' }],
});

test('fetchNews maps fields, requests 3 pages, and counts each call', async () => {
  const urls = stub(
    json({ data: [1, 2, 3].map(article) }),
    json({ data: [4, 5, 6].map(article) }),
    json({ data: [7, 8, 9].map(article) })
  );
  const o = opts();
  const out = await fetchNews('AAPL', o);
  assert.equal(out.length, 9);
  assert.deepEqual(out[0].entities[0], { symbol: 'AAPL', match_score: 12.5, sentiment_score: 0.4 });
  assert.equal(urls.length, 3);
  assert.match(urls[0], /symbols=AAPL/);
  assert.match(urls[2], /page=3/);
  assert.deepEqual(o.calls, ['marketaux', 'marketaux', 'marketaux']);
});

test('fetchNews stops early when a page is short', async () => {
  const urls = stub(json({ data: [article(1)] }));
  assert.equal((await fetchNews('AAPL', opts())).length, 1);
  assert.equal(urls.length, 1);
});

test('fetchNews maps 401 / 402 / 429 / missing key / network errors', async () => {
  stub(json({ error: { message: 'bad' } }, 401));
  await assert.rejects(() => fetchNews('AAPL', opts()), (e) => e.code === 'bad_key');
  stub(json({ error: { message: 'usage' } }, 402));
  await assert.rejects(() => fetchNews('AAPL', opts()), (e) => e.code === 'rate_limited');
  stub(json({}, 429));
  await assert.rejects(() => fetchNews('AAPL', opts()), (e) => e.code === 'rate_limited');
  await assert.rejects(() => fetchNews('AAPL', { apiKey: '', countCall() {} }), (e) => e.code === 'missing_key');
  stub(new Error('boom'));
  await assert.rejects(() => fetchNews('AAPL', opts()), (e) => e.code === 'network');
});

test('fetchIndustryNews makes one filtered request and keeps industry and type', async () => {
  const urls = stub(json({
    data: [{
      uuid: 'u1', title: 'Chips rally', url: 'https://x.test', source: 's', published_at: '2026-01-01T00:00:00Z',
      entities: [{ symbol: 'NVDA', name: 'Nvidia', industry: 'Technology', type: 'equity', match_score: 20, sentiment_score: 0.7, highlights: ['dropped'] }],
    }],
  }));
  const o = { ...opts(), hours: 48, minSentiment: 0.25 };
  const out = await fetchIndustryNews('Financial Services', o);
  assert.deepEqual(out[0].entities[0], { symbol: 'NVDA', name: 'Nvidia', industry: 'Technology', type: 'equity', match_score: 20, sentiment_score: 0.7 });
  assert.equal(urls.length, 1);
  const q = new URL(urls[0]).searchParams;
  assert.equal(q.get('industries'), 'Financial Services');
  assert.equal(q.get('entity_types'), 'equity');
  assert.equal(q.get('countries'), 'us');
  assert.equal(q.get('sentiment_gte'), '0.25');
  assert.equal(q.get('limit'), '3');
  assert.ok(q.get('published_after'));
  assert.deepEqual(o.calls, ['marketaux']);
});

test('fetchIndustryNews maps errors like the ticker fetch does', async () => {
  const o = () => ({ ...opts(), hours: 48, minSentiment: 0.25 });
  stub(json({ error: { message: 'bad' } }, 401));
  await assert.rejects(() => fetchIndustryNews('Energy', o()), (e) => e.code === 'bad_key');
  stub(json({}, 429));
  await assert.rejects(() => fetchIndustryNews('Energy', o()), (e) => e.code === 'rate_limited');
  await assert.rejects(() => fetchIndustryNews('Energy', { apiKey: '', countCall() {}, hours: 48, minSentiment: 0.25 }), (e) => e.code === 'missing_key');
});

test('fetchPrices returns ascending numeric closes', async () => {
  const urls = stub(json({
    status: 'ok',
    values: [
      { datetime: '2026-01-03', close: '12.5' },
      { datetime: '2026-01-02', close: '11.0' },
      { datetime: '2026-01-01', close: 'bad' },
    ],
  }));
  const o = opts();
  const out = await fetchPrices('AAPL', o);
  assert.deepEqual(out, [{ date: '2026-01-02', close: 11 }, { date: '2026-01-03', close: 12.5 }]);
  assert.match(urls[0], /outputsize=330/);
  assert.deepEqual(o.calls, ['twelvedata']);
});

test('fetchPrices maps Twelve Data error bodies (sent with HTTP 200)', async () => {
  stub(json({ status: 'error', code: 400, message: 'symbol missing or invalid' }));
  await assert.rejects(() => fetchPrices('ZZZ', opts()), (e) => e.code === 'not_found' && e.status === 404);
  stub(json({ status: 'error', code: 429, message: 'credits' }));
  await assert.rejects(() => fetchPrices('AAPL', opts()), (e) => e.code === 'rate_limited');
  stub(json({ status: 'error', code: 401, message: 'key' }));
  await assert.rejects(() => fetchPrices('AAPL', opts()), (e) => e.code === 'bad_key');
  stub(json({ status: 'ok', values: [] }));
  await assert.rejects(() => fetchPrices('AAPL', opts()), (e) => e.code === 'not_found');
  await assert.rejects(() => fetchPrices('AAPL', { apiKey: undefined, countCall() {} }), (e) => e.code === 'missing_key');
});

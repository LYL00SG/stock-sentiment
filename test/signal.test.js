const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../lib/signal');

const art = (symbol, sentiment, match) => ({ entities: [{ symbol, sentiment_score: sentiment, match_score: match }] });

test('sma averages the last n values, null when too short', () => {
  assert.equal(s.sma([1, 2, 3, 4, 5], 3), 4);
  assert.equal(s.sma([1, 2], 3), null);
});

test('smaSeries aligns with input and starts at n-1', () => {
  assert.deepEqual(s.smaSeries([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
});

test('sentimentScore weights by relevance and ignores other tickers', () => {
  const r = s.sentimentScore([art('AAPL', 1, 30), art('AAPL', -1, 10), art('MSFT', -1, 99)], 'aapl');
  assert.equal(r.count, 2);
  assert.equal(r.score, 0.5); // (1*30 + -1*10) / 40
});

test('sentimentScore drops articles below the relevance cutoff', () => {
  const r = s.sentimentScore([art('AAPL', 1, 20), art('AAPL', -1, 4.9)], 'AAPL');
  assert.equal(r.count, 1);
  assert.equal(r.score, 1);
  assert.equal(s.isCounted({ sentiment_score: 0.5, match_score: 5 }), true, 'cutoff is inclusive');
  assert.equal(s.isCounted({ sentiment_score: 0.5 }), true, 'missing relevance counts');
});

test('dedupeArticles collapses same title or identical sentiment+relevance', () => {
  const a = (title, sent, match) => ({ title, entities: [{ symbol: 'AAPL', sentiment_score: sent, match_score: match }] });
  const out = s.dedupeArticles(
    [a('Big news today', 0.5, 20), a('BIG NEWS, today', 0.1, 9), a('Reworded copy', 0.5, 20), a('Different', -0.2, 30)],
    'AAPL'
  );
  assert.deepEqual(out.map((x) => x.title), ['Big news today', 'Different']);
  assert.equal(s.sentimentScore([a('x', 1, 20), a('x', 1, 20)], 'AAPL').count, 1);
});

test('sentimentScore with no usable articles is null', () => {
  assert.deepEqual(s.sentimentScore([], 'AAPL'), { score: null, count: 0 });
  assert.equal(s.sentimentScore([art('MSFT', 1, 5)], 'AAPL').score, null);
});

test('tagSentiment thresholds', () => {
  assert.equal(s.tagSentiment(0.5), 'positive');
  assert.equal(s.tagSentiment(-0.5), 'negative');
  assert.equal(s.tagSentiment(0.1), 'neutral');
  assert.equal(s.tagSentiment(null), 'neutral');
});

test('momentumScore: uptrend = +1, downtrend = -1, mixed = 0', () => {
  const up = Array.from({ length: 250 }, (_, i) => 100 + i);
  const down = Array.from({ length: 250 }, (_, i) => 400 - i);
  assert.equal(s.momentumScore(up).score, 1);
  assert.equal(s.momentumScore(down).score, -1);
  // long decline then sharp bounce: price > 50d avg, but 50d avg < 200d avg
  const mixed = [...Array.from({ length: 240 }, (_, i) => 300 - i), ...Array(10).fill(200)];
  const m = s.momentumScore(mixed);
  assert.equal(m.score, 0);
});

test('momentumScore uses only available checks on short history', () => {
  const closes = Array.from({ length: 60 }, (_, i) => 10 + i);
  const m = s.momentumScore(closes);
  assert.equal(m.checks, 1);
  assert.equal(m.score, 1);
  assert.equal(s.momentumScore([1, 2, 3]).score, null);
});

test('labelForScore thresholds are inclusive at +/-0.25', () => {
  assert.equal(s.labelForScore(0.25), 'BUY');
  assert.equal(s.labelForScore(0.2499), 'HOLD');
  assert.equal(s.labelForScore(-0.25), 'SELL');
  assert.equal(s.labelForScore(0), 'HOLD');
});

test('combineSignal blends 50/50 and flags low confidence', () => {
  const r = s.combineSignal({ score: 0.6, count: 5 }, { score: 1 });
  assert.equal(r.score, 0.8);
  assert.equal(r.label, 'BUY');
  assert.equal(r.lowConfidence, false);
  assert.equal(s.combineSignal({ score: 0.6, count: 2 }, { score: 1 }).lowConfidence, true);
});

test('combineSignal with one part missing uses the other, low confidence', () => {
  const r = s.combineSignal(null, { score: -1 });
  assert.equal(r.score, -1);
  assert.equal(r.label, 'SELL');
  assert.equal(r.lowConfidence, true);
  assert.equal(s.combineSignal(null, null), null);
});

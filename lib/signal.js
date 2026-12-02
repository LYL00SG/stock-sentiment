// Pure scoring functions. All tunable constants live here.
const CONFIG = {
  SENTIMENT_WEIGHT: 0.5,
  MOMENTUM_WEIGHT: 0.5,
  BUY_THRESHOLD: 0.25,
  SELL_THRESHOLD: -0.25,
  HEADLINE_TAG_THRESHOLD: 0.15, // |score| above this is tagged positive/negative
  MIN_RELEVANCE: 5, // Marketaux match_score below this is listed but not counted
  MIN_ARTICLES: 3, // fewer than this => low confidence
  SHORT_MA: 50,
  LONG_MA: 200,
};

/** Average of the last n values, or null if there are fewer than n. */
function sma(values, n) {
  if (values.length < n) return null;
  let sum = 0;
  for (let i = values.length - n; i < values.length; i++) sum += values[i];
  return sum / n;
}

/** Moving-average series aligned to `values`; null until n points exist. */
function smaSeries(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Sentiment tag for one score. */
function tagSentiment(score, threshold = CONFIG.HEADLINE_TAG_THRESHOLD) {
  if (score == null) return 'neutral';
  if (score > threshold) return 'positive';
  if (score < -threshold) return 'negative';
  return 'neutral';
}

/** The article's entity for this ticker, or null. */
function entityFor(article, symbol) {
  const sym = symbol.toUpperCase();
  return (article.entities || []).find((e) => (e.symbol || '').toUpperCase() === sym) || null;
}

/** Whether an entity is relevant enough to count (missing relevance can't be judged, so it counts). */
function isCounted(entity) {
  if (!entity || typeof entity.sentiment_score !== 'number') return false;
  return typeof entity.match_score !== 'number' || entity.match_score >= CONFIG.MIN_RELEVANCE;
}

const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Drops syndicated copies of one story. Marketaux returns one article per outlet, so
 * two articles are treated as the same story when they share a normalized title or an
 * identical sentiment+relevance pair for this ticker. Keeps the first occurrence.
 */
function dedupeArticles(articles, symbol) {
  const seen = new Set();
  const out = [];
  for (const a of articles) {
    const e = entityFor(a, symbol);
    const keys = [];
    if (e && typeof e.sentiment_score === 'number') keys.push(`s:${e.sentiment_score}|${e.match_score}`);
    const t = normTitle(a.title);
    if (t) keys.push(`t:${t}`);
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    out.push(a);
  }
  return out;
}

/**
 * Relevance-weighted average of per-ticker sentiment (-1..1).
 * Articles with no entity for the ticker, no numeric score, or relevance
 * below MIN_RELEVANCE are ignored, and duplicate stories count once.
 * Returns { score: number|null, count }.
 */
function sentimentScore(articles, symbol) {
  let weighted = 0;
  let totalWeight = 0;
  let count = 0;
  for (const a of dedupeArticles(articles, symbol)) {
    const e = entityFor(a, symbol);
    if (!isCounted(e)) continue;
    const w = typeof e.match_score === 'number' && e.match_score > 0 ? e.match_score : 1;
    weighted += e.sentiment_score * w;
    totalWeight += w;
    count++;
  }
  return { score: totalWeight > 0 ? weighted / totalWeight : null, count };
}

/**
 * Momentum from ascending closes: average of
 *   price vs 50-day avg (+1/-1) and 50-day vs 200-day avg (+1/-1).
 * Checks that lack enough data are skipped; null if none can be made.
 */
function momentumScore(closes) {
  const price = closes[closes.length - 1];
  const ma50 = sma(closes, CONFIG.SHORT_MA);
  const ma200 = sma(closes, CONFIG.LONG_MA);
  const checks = [];
  if (ma50 != null) checks.push(price > ma50 ? 1 : price < ma50 ? -1 : 0);
  if (ma50 != null && ma200 != null) checks.push(ma50 > ma200 ? 1 : ma50 < ma200 ? -1 : 0);
  const score = checks.length ? checks.reduce((a, b) => a + b, 0) / checks.length : null;
  return { score, price, ma50, ma200, checks: checks.length };
}

function labelForScore(score) {
  if (score >= CONFIG.BUY_THRESHOLD) return 'BUY';
  if (score <= CONFIG.SELL_THRESHOLD) return 'SELL';
  return 'HOLD';
}

/**
 * Combine sentiment (50%) and momentum (50%). If one part is missing the other
 * is used alone and the result is flagged low confidence. Returns null if both missing.
 */
function combineSignal(sentiment, momentum) {
  const parts = [];
  if (sentiment && sentiment.score != null) parts.push({ s: sentiment.score, w: CONFIG.SENTIMENT_WEIGHT });
  if (momentum && momentum.score != null) parts.push({ s: momentum.score, w: CONFIG.MOMENTUM_WEIGHT });
  if (!parts.length) return null;
  const totalW = parts.reduce((a, p) => a + p.w, 0);
  const score = parts.reduce((a, p) => a + p.s * p.w, 0) / totalW;
  const lowConfidence =
    parts.length < 2 || !sentiment || sentiment.count < CONFIG.MIN_ARTICLES;
  return { score, label: labelForScore(score), lowConfidence };
}

module.exports = {
  CONFIG,
  sma,
  smaSeries,
  tagSentiment,
  entityFor,
  isCounted,
  dedupeArticles,
  sentimentScore,
  momentumScore,
  labelForScore,
  combineSignal,
};

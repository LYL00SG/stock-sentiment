// "Recent positive news": strongly positive recent US equity news, grouped by industry.
// Built from a small sample (3 articles per industry call on the free tier), so it is not a market-wide ranking.
const signal = require('./signal');

const INDUSTRIES = [
  'Technology',
  'Healthcare',
  'Financial Services',
  'Energy',
  'Consumer Cyclical',
  'Consumer Defensive',
  'Industrials',
  'Communication Services',
  'Basic Materials',
  'Real Estate',
  'Utilities',
];

const TRENDING = {
  WINDOW_HOURS: 48,
  MIN_SENTIMENT: 0.25, // entity sentiment an article needs to count
  MIN_STORIES: 2, // fewer distinct stories is flagged "limited data"
  TOP_N: 10,
  REFRESH_MS: 6 * 60 * 60 * 1000, // a snapshot younger than this is not rebuilt
  STALE_MS: 24 * 60 * 60 * 1000, // older than this is shown as stale
};

/** Does this entity belong in this industry's list? */
function qualifies(entity, industry) {
  return (
    !!entity.symbol &&
    entity.industry === industry &&
    (!entity.type || String(entity.type).toLowerCase() === 'equity') &&
    typeof entity.sentiment_score === 'number' &&
    entity.sentiment_score >= TRENDING.MIN_SENTIMENT
  );
}

const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * articlesByIndustry: { [industry]: article[] } (articles as returned by fetchIndustryNews).
 * Each article is credited only to tickers whose own industry matches the call's industry, duplicate
 * stories count once, and low-relevance mentions are ignored (same rules as the main signal).
 * Returns { industries: { [industry]: row[] }, all: row[] } with rows sorted and capped at TOP_N.
 */
function rankTrending(articlesByIndustry) {
  const byIndustry = {};
  for (const industry of INDUSTRIES) {
    const tickers = new Map();
    for (const article of articlesByIndustry[industry] || []) {
      for (const e of article.entities || []) {
        if (!qualifies(e, industry)) continue;
        if (!tickers.has(e.symbol)) tickers.set(e.symbol, { symbol: e.symbol, name: e.name || e.symbol, articles: [] });
        tickers.get(e.symbol).articles.push(article);
      }
    }
    const rows = [];
    for (const t of tickers.values()) {
      const unique = signal.dedupeArticles(t.articles, t.symbol);
      const s = signal.sentimentScore(unique, t.symbol);
      if (s.score == null) continue;
      const latest = unique
        .filter((a) => signal.isCounted(signal.entityFor(a, t.symbol)))
        .sort((a, b) => new Date(b.published_at) - new Date(a.published_at))[0];
      rows.push({
        symbol: t.symbol,
        name: t.name,
        industry,
        sentiment: round(s.score),
        stories: s.count,
        limited: s.count < TRENDING.MIN_STORIES,
        headline: latest && { title: latest.title, url: latest.url, source: latest.source, publishedAt: latest.published_at },
      });
    }
    byIndustry[industry] = rows;
  }
  const order = (a, b) => b.sentiment - a.sentiment || b.stories - a.stories || a.symbol.localeCompare(b.symbol);
  const industries = {};
  for (const [industry, rows] of Object.entries(byIndustry)) industries[industry] = rows.sort(order).slice(0, TRENDING.TOP_N);
  const merged = new Map(); // a ticker could appear under two industries only if its data is inconsistent; keep the best
  for (const row of Object.values(byIndustry).flat()) {
    if (!merged.has(row.symbol) || order(row, merged.get(row.symbol)) < 0) merged.set(row.symbol, row);
  }
  return { industries, all: [...merged.values()].sort(order).slice(0, TRENDING.TOP_N) };
}

/**
 * One call per industry, in order. All or nothing: the first failure throws and no snapshot is produced.
 * fetchIndustryNews(industry, { apiKey, countCall, hours, minSentiment }) -> article[]
 */
async function buildSnapshot({ apiKey, fetchIndustryNews, countCall, now = () => Date.now() }) {
  const articlesByIndustry = {};
  for (const industry of INDUSTRIES) {
    articlesByIndustry[industry] = await fetchIndustryNews(industry, {
      apiKey,
      countCall,
      hours: TRENDING.WINDOW_HOURS,
      minSentiment: TRENDING.MIN_SENTIMENT,
    });
  }
  const ranked = rankTrending(articlesByIndustry);
  return {
    generatedAt: now(),
    windowHours: TRENDING.WINDOW_HOURS,
    minSentiment: TRENDING.MIN_SENTIMENT,
    calls: INDUSTRIES.length,
    industries: ranked.industries,
    all: ranked.all,
    diagnostics: diagnose(articlesByIndustry, ranked.industries),
  };
}

/**
 * Per industry: what came back and how much of it was usable. Articles returned but zero rows means the
 * industry names or filters don't line up with what Marketaux returns (see entityIndustries).
 */
function diagnose(articlesByIndustry, rankedIndustries) {
  const out = {};
  for (const industry of INDUSTRIES) {
    const articles = articlesByIndustry[industry] || [];
    const entities = articles.flatMap((a) => a.entities || []);
    out[industry] = {
      articles: articles.length,
      entities: entities.length,
      qualified: entities.filter((e) => qualifies(e, industry)).length,
      rows: rankedIndustries[industry].length,
      entityIndustries: [...new Set(entities.map((e) => e.industry || '(none)'))].sort(),
    };
  }
  return out;
}

/** What the API tells the page about a snapshot (or its absence). */
function describeSnapshot(snapshot, { canRefresh, now = Date.now() }) {
  const ageMs = snapshot ? now - snapshot.generatedAt : null;
  return {
    snapshot,
    industries: INDUSTRIES,
    refreshCost: INDUSTRIES.length,
    ageMs,
    stale: ageMs != null && ageMs > TRENDING.STALE_MS,
    // Only the local app can refresh, and only once the snapshot is old enough (or missing).
    canRefresh: !!canRefresh && (ageMs == null || ageMs >= TRENDING.REFRESH_MS),
    canEverRefresh: !!canRefresh,
  };
}

module.exports = { INDUSTRIES, TRENDING, qualifies, rankTrending, buildSnapshot, describeSnapshot };

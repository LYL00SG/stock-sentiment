// Thin clients for Marketaux (news + sentiment) and Twelve Data (prices).
class ApiError extends Error {
  constructor(message, status = 502, code = 'upstream_error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const PAGES = 3; // Marketaux free tier returns 3 articles per request
const PAGE_SIZE = 3;
const NEWS_DAYS = 7;
const PRICE_BARS = 330; // 126 chart bars + 199 so the 200-day average spans the whole chart

async function getJson(url, provider) {
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new ApiError(`${provider} is unreachable: ${err.message}`, 502, 'network');
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON body; handled below
  }
  return { res, body };
}

/** Fetch up to PAGES pages of recent news for a ticker. Returns an array of articles. */
async function fetchNews(symbol, { apiKey, countCall }) {
  if (!apiKey) throw new ApiError('MARKETAUX_API_KEY is not set in .env', 503, 'missing_key');
  const since = new Date(Date.now() - NEWS_DAYS * 86400000).toISOString().slice(0, 16);
  const articles = [];
  for (let page = 1; page <= PAGES; page++) {
    const url =
      'https://api.marketaux.com/v1/news/all?' +
      new URLSearchParams({
        symbols: symbol,
        filter_entities: 'true',
        language: 'en',
        published_after: since,
        limit: String(PAGE_SIZE),
        page: String(page),
        api_token: apiKey,
      });
    const { res, body } = await getJson(url, 'Marketaux');
    countCall('marketaux');
    if (!res.ok) {
      const msg = body?.error?.message || `HTTP ${res.status}`;
      if (res.status === 401) throw new ApiError(`Marketaux rejected the API key (${msg})`, 401, 'bad_key');
      if (res.status === 402 || res.status === 429)
        throw new ApiError(`Marketaux limit reached (${msg})`, 429, 'rate_limited');
      throw new ApiError(`Marketaux error: ${msg}`, 502);
    }
    const data = Array.isArray(body?.data) ? body.data : [];
    articles.push(...data);
    if (data.length < PAGE_SIZE) break; // no more pages
  }
  return articles.map((a) => ({
    uuid: a.uuid,
    title: a.title,
    url: a.url,
    source: a.source,
    published_at: a.published_at,
    entities: (a.entities || []).map((e) => ({
      symbol: e.symbol,
      match_score: e.match_score,
      sentiment_score: e.sentiment_score,
    })),
  }));
}

/** Fetch ~250 daily bars. Returns [{ date, close }] in ascending date order. */
async function fetchPrices(symbol, { apiKey, countCall }) {
  if (!apiKey) throw new ApiError('TWELVEDATA_API_KEY is not set in .env', 503, 'missing_key');
  const url =
    'https://api.twelvedata.com/time_series?' +
    new URLSearchParams({ symbol, interval: '1day', outputsize: String(PRICE_BARS), apikey: apiKey });
  const { res, body } = await getJson(url, 'Twelve Data');
  countCall('twelvedata');
  if (!res.ok || body?.status === 'error') {
    const msg = body?.message || `HTTP ${res.status}`;
    const code = body?.code ?? res.status;
    if (code === 401) throw new ApiError(`Twelve Data rejected the API key (${msg})`, 401, 'bad_key');
    if (code === 429) throw new ApiError(`Twelve Data limit reached (${msg})`, 429, 'rate_limited');
    if (code === 400 || code === 404)
      throw new ApiError(`Ticker "${symbol}" not found (${msg})`, 404, 'not_found');
    throw new ApiError(`Twelve Data error: ${msg}`, 502);
  }
  const values = Array.isArray(body?.values) ? body.values : [];
  if (!values.length) throw new ApiError(`No price data for "${symbol}"`, 404, 'not_found');
  return values
    .map((v) => ({ date: v.datetime, close: Number(v.close) }))
    .filter((v) => Number.isFinite(v.close))
    .reverse(); // API returns newest first
}

module.exports = { ApiError, fetchNews, fetchPrices };

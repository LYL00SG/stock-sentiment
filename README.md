# Stock Sentiment

Search a US ticker and get a **Buy / Hold / Sell** signal from news sentiment plus price momentum.
Experimental and educational only. **Not financial advice.**

## Setup

1. Get free API keys (email signup, no card):
   - Marketaux (news + per-ticker sentiment): https://www.marketaux.com/
   - Twelve Data (daily prices): https://twelvedata.com/ (free plan is non-commercial)
2. Copy `.env.example` to `.env` and paste in both keys.
3. `npm install`
4. `npm start`, then open http://localhost:3000

`npm test` runs the unit tests (Node's built-in test runner).

## How the signal works

Score from -1 to +1 = 50% sentiment + 50% momentum.

- **Sentiment**: Marketaux's per-ticker score for ~9 articles from the last 7 days, averaged and weighted by article relevance. Articles with a Marketaux relevance score under 5 are still listed (dimmed) but not counted, and so are repeat copies of the same story from other outlets.
- **Momentum**: average of two checks (+1 / -1 each): price vs 50-day average, and 50-day vs 200-day average.
- **Buy** at +0.25 or above, **Sell** at -0.25 or below, otherwise **Hold**. Fewer than 3 articles (or one data source missing) is flagged "low confidence".

Weights and thresholds are constants in `lib/signal.js`.

## Watchlist

- Analyze a ticker, then press **+ Watch** (max 10; only successfully analyzed tickers can be added). Remove with the × on a row.
- The table (sortable by any column) is built from cache only, so opening the page spends no API calls. Clicking a row opens its detail view, also from cache.
- **Load watchlist** refreshes missing or stale tickers one at a time and shows the worst-case call cost first. It stops at the first rate-limit or key error, keeps what it loaded, and lists the tickers it skipped.
- The list is stored in `.cache/watchlist.json`.

## Recent positive news

A panel above the watchlist lists US stocks in strongly positive recent news, filterable by industry (Marketaux's 11 industries).
It is built from a small sample (3 articles per industry call, last 48 hours, entity sentiment of +0.25 or more), not the whole market. Rows are ranked by relevance-weighted sentiment, then by distinct stories; fewer than 2 stories is flagged "limited data". Clicking a row runs the full analysis for that ticker.

- **Local app:** opening the page reads the cached snapshot (`.cache/trending.json`) and spends no calls. **Load trending** rebuilds it (11 Marketaux calls) and is disabled while the snapshot is under 6 hours old. `npm run trending` does the same from the command line.
- **Hosted site:** the scheduled workflow (every 6 hours, plus a manual "Run workflow") builds `trending.json` with the secret key and publishes it. Ordinary pushes reuse the snapshot that is already live and spend no calls. A failed run publishes nothing, so the last good snapshot stays up and GitHub emails you. Snapshots older than 24 hours are marked stale.
- Budget: 44 calls a day for snapshots, leaving about 56 for lookups. To snapshot every 12 hours instead, change the cron line in `.github/workflows/pages.yml`.
- GitHub pauses scheduled workflows in a public repo after 60 days without repository activity, and scheduled runs can start late.

## GitHub Pages (static version)

The hosted site is a static build of the same UI. Pages has no server, so the API runs inside the browser:
the page calls Marketaux and Twelve Data directly, and the cache, call counter and watchlist live in `localStorage`.

- **Deploys automatically** on every push to `main` (`.github/workflows/pages.yml`): it runs the tests, builds the site into `docs/` and publishes it. `docs/` is a build output and is not committed. Run `npm run build:pages` locally to preview it.
- **Keys:** the workflow embeds the keys from the repository secrets `MARKETAUX_API_KEY` and `TWELVEDATA_API_KEY` into the built site, so visitors aren't asked for any. They never enter git, but **they are readable by anyone who opens the site**, and all visitors share your free-tier quota. Rotate them at the providers if they leak or get abused, then update the secrets.
- With no secrets set, the site shows an "API keys" panel instead and each visitor uses their own, stored only in their browser.
- The usage line on the hosted site counts this browser's calls only. The daily limits are shared by everyone.
- Data is per browser, so the watchlist and cache don't sync across devices. Several tabs in the same browser share it safely.

## Free-tier budget

A new ticker costs 3 Marketaux calls (limit 100/day) and 1 Twelve Data call (limit 800/day).
Results are cached in `.cache/` (sentiment 6 h, prices 15 min), so repeat lookups are free.
If an API fails or a limit is hit, the app shows the error and any cached data. It never shows made-up data.

## Layout

- `server.js`: Express server
- `lib/`: `providers.js` (API clients), `cache.js`, `analyze.js`, `signal.js` (pure scoring)
- `public/`: frontend (vanilla JS + Chart.js)
- `test/`: unit tests

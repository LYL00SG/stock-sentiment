// Builds a trending snapshot from the command line (11 Marketaux calls).
//   npm run trending                      -> .cache/trending.json (local app)
//   node scripts/trending.js --out FILE   -> any path (used by the Pages workflow)
// Exits non-zero on any failure, so a scheduled run fails instead of publishing a partial list.
require('dotenv').config({ quiet: true });
const { createCache } = require('../lib/cache');
const { fetchIndustryNews } = require('../lib/providers');
const { buildSnapshot } = require('../lib/trending');
const { writeSnapshot, DEFAULT_FILE } = require('../lib/trending-store');

const i = process.argv.indexOf('--out');
const out = i > -1 ? process.argv[i + 1] : DEFAULT_FILE;
if (!out) {
  console.error('--out needs a file path');
  process.exit(2);
}

const cache = createCache(); // keeps the local call counter honest
buildSnapshot({
  apiKey: process.env.MARKETAUX_API_KEY,
  fetchIndustryNews,
  countCall: (p) => cache.countCall(p),
})
  .then((snapshot) => {
    writeSnapshot(out, snapshot);
    const n = Object.values(snapshot.industries).reduce((a, rows) => a + rows.length, 0);
    console.log(`Wrote ${out}: ${snapshot.all.length} top rows, ${n} across industries, ${snapshot.calls} calls.`);
  })
  .catch((err) => {
    console.error(`Trending snapshot failed: ${err.message}`);
    process.exit(1);
  });

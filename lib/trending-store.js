// Node snapshot store: reads/writes the trending snapshot file and can rebuild it (local app and CLI).
const fs = require('node:fs');
const path = require('node:path');
const { ApiError, fetchIndustryNews } = require('./providers');
const { buildSnapshot, TRENDING } = require('./trending');

const DEFAULT_FILE = path.join(__dirname, '..', '.cache', 'trending.json');

function readSnapshot(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    return s && typeof s.generatedAt === 'number' ? s : null;
  } catch {
    return null;
  }
}

function writeSnapshot(file, snapshot) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(snapshot));
}

/** getKeys() -> { marketaux }. countCall('marketaux') is called once per upstream request. */
function createTrendingStore({ file = DEFAULT_FILE, getKeys, countCall, now = () => Date.now(), fetchIndustry = fetchIndustryNews }) {
  let pending = null; // a refresh in flight, shared so two requests can't both spend the calls
  return {
    canRefresh: true,
    get: () => readSnapshot(file),
    /** Rebuilds the snapshot (one call per industry). Refuses while the current one is under 6 hours old. */
    refresh() {
      if (pending) return pending;
      const current = readSnapshot(file);
      if (current && now() - current.generatedAt < TRENDING.REFRESH_MS) {
        return Promise.reject(new ApiError('The snapshot is under 6 hours old. Try again later.', 409, 'too_fresh'));
      }
      pending = buildSnapshot({ apiKey: getKeys().marketaux, fetchIndustryNews: fetchIndustry, countCall, now })
        .then((snapshot) => {
          writeSnapshot(file, snapshot);
          return snapshot;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

module.exports = { createTrendingStore, readSnapshot, writeSnapshot, DEFAULT_FILE };

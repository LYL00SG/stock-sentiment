// Node watchlist: the shared core persisted to a JSON file.
const fs = require('node:fs');
const path = require('node:path');
const { createWatchlistCore, MAX_TICKERS } = require('./watchlist-core');

function createWatchlist(file = path.join(__dirname, '..', '.cache', 'watchlist.json')) {
  return createWatchlistCore({
    load: () => JSON.parse(fs.readFileSync(file, 'utf8')).tickers,
    save(tickers) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ tickers }));
    },
  });
}

module.exports = { createWatchlist, MAX_TICKERS };

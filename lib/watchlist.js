// File-backed watchlist of ticker symbols (single-user, local).
const fs = require('node:fs');
const path = require('node:path');
const { ApiError } = require('./providers');

const MAX_TICKERS = 10;

function createWatchlist(file = path.join(__dirname, '..', '.cache', 'watchlist.json')) {
  let tickers = [];
  try {
    const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(loaded.tickers)) tickers = loaded.tickers.filter((t) => typeof t === 'string');
  } catch {
    // no watchlist yet
  }

  function persist() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ tickers }));
    } catch (err) {
      console.warn('Could not write watchlist file:', err.message);
    }
  }

  return {
    list: () => [...tickers],
    has: (sym) => tickers.includes(sym),
    /** Idempotent. Throws watchlist_full at the cap. */
    add(sym) {
      if (tickers.includes(sym)) return;
      if (tickers.length >= MAX_TICKERS) {
        throw new ApiError(`Watchlist is full (max ${MAX_TICKERS}). Remove a ticker first.`, 409, 'watchlist_full');
      }
      tickers.push(sym);
      persist();
    },
    remove(sym) {
      tickers = tickers.filter((t) => t !== sym);
      persist();
    },
  };
}

module.exports = { createWatchlist, MAX_TICKERS };

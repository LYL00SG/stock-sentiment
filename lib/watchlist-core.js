// Watchlist of ticker symbols on top of a pluggable store.
// store = { load(): string[]|null, save(string[]): void, sync?: boolean }. Browser-safe.
// sync: true means other writers (e.g. other browser tabs) share the store, so every operation re-reads it first.
const { ApiError } = require('./providers');

const MAX_TICKERS = 10;

function createWatchlistCore(store) {
  let tickers = [];
  function refresh() {
    try {
      const loaded = store.load();
      if (Array.isArray(loaded)) tickers = loaded.filter((t) => typeof t === 'string');
    } catch {
      // nothing stored yet
    }
  }
  refresh();
  const sync = () => {
    if (store.sync) refresh();
  };

  function persist() {
    try {
      store.save(tickers);
    } catch (err) {
      console.warn('Could not persist watchlist:', err.message);
    }
  }

  return {
    list() {
      sync();
      return [...tickers];
    },
    has(sym) {
      sync();
      return tickers.includes(sym);
    },
    /** Idempotent. Throws watchlist_full at the cap. */
    add(sym) {
      sync();
      if (tickers.includes(sym)) return;
      if (tickers.length >= MAX_TICKERS) {
        throw new ApiError(`Watchlist is full (max ${MAX_TICKERS}). Remove a ticker first.`, 409, 'watchlist_full');
      }
      tickers.push(sym);
      persist();
    },
    remove(sym) {
      sync();
      tickers = tickers.filter((t) => t !== sym);
      persist();
    },
  };
}

module.exports = { createWatchlistCore, MAX_TICKERS };

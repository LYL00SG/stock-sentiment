const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createWatchlist, MAX_TICKERS } = require('../lib/watchlist');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wl-')), 'w.json');

test('add is idempotent, remove works, and the list persists to disk', () => {
  const file = tmpFile();
  const w = createWatchlist(file);
  w.add('AAPL');
  w.add('AAPL');
  w.add('MSFT');
  assert.deepEqual(w.list(), ['AAPL', 'MSFT']);
  w.remove('AAPL');
  assert.deepEqual(createWatchlist(file).list(), ['MSFT']);
});

test('adding past the cap throws watchlist_full', () => {
  const w = createWatchlist(tmpFile());
  for (let i = 0; i < MAX_TICKERS; i++) w.add(`T${String.fromCharCode(65 + i)}`);
  assert.throws(() => w.add('EXTRA'), (e) => e.code === 'watchlist_full' && e.status === 409);
  w.add('TA'); // already present: still fine at the cap
});

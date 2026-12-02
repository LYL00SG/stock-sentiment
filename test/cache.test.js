const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCache } = require('../lib/cache');

test('two Node cache instances on one file see each other (server + CLI)', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-')), 'c.json');
  const server = createCache(file);
  const cli = createCache(file); // a second process, loaded while the file was still empty

  for (let i = 0; i < 11; i++) cli.countCall('marketaux');
  server.set('news:AAPL', { x: 1 }); // must not wipe the CLI's 11 calls
  server.countCall('marketaux');

  assert.equal(server.usage().marketaux, 12);
  assert.equal(cli.usage().marketaux, 12);
  assert.deepEqual(cli.get('news:AAPL', 1e9).value, { x: 1 }, 'each side sees the other\'s entries');
});

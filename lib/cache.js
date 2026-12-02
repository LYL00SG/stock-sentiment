// Node cache: the shared core persisted to a JSON file.
const fs = require('node:fs');
const path = require('node:path');
const { createCacheCore } = require('./cache-core');

function createCache(file = path.join(__dirname, '..', '.cache', 'cache.json'), now = () => Date.now()) {
  return createCacheCore(
    {
      // sync: the server and `npm run trending` are separate processes writing this file, so re-read it before each use.
      sync: true,
      load: () => JSON.parse(fs.readFileSync(file, 'utf8')),
      save(data) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(data));
      },
    },
    now
  );
}

module.exports = { createCache };

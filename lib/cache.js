// In-memory cache mirrored to a JSON file, plus a per-UTC-day API call counter.
const fs = require('node:fs');
const path = require('node:path');

function createCache(file = path.join(__dirname, '..', '.cache', 'cache.json'), now = () => Date.now()) {
  let data = { entries: {}, usage: { date: null, marketaux: 0, twelvedata: 0 } };
  try {
    const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (loaded && loaded.entries && loaded.usage) data = loaded;
  } catch {
    // no cache yet or unreadable: start fresh
  }

  function persist() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data));
    } catch (err) {
      console.warn('Could not write cache file:', err.message);
    }
  }

  const today = () => new Date(now()).toISOString().slice(0, 10);

  function rollUsage() {
    if (data.usage.date !== today()) data.usage = { date: today(), marketaux: 0, twelvedata: 0 };
  }

  return {
    /** Returns { value, fetchedAt, fresh } or null. */
    get(key, ttlMs) {
      const e = data.entries[key];
      if (!e) return null;
      return { value: e.value, fetchedAt: e.fetchedAt, fresh: now() - e.fetchedAt < ttlMs };
    },
    set(key, value) {
      data.entries[key] = { value, fetchedAt: now() };
      persist();
    },
    countCall(provider) {
      rollUsage();
      data.usage[provider] = (data.usage[provider] || 0) + 1;
      persist();
    },
    usage() {
      rollUsage();
      return { ...data.usage };
    },
  };
}

module.exports = { createCache };

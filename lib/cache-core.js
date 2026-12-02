// Cache + per-UTC-day API call counter on top of a pluggable store.
// store = { load(): object|null, save(object): void, sync?: boolean }. No Node-only imports, so it runs in the browser too.
// sync: true means other writers (e.g. other browser tabs) share the store, so every operation re-reads it first.
function createCacheCore(store, now = () => Date.now()) {
  let data = { entries: {}, usage: { date: null, marketaux: 0, twelvedata: 0 } };
  try {
    const loaded = store.load();
    if (loaded && loaded.entries && loaded.usage) data = loaded;
  } catch {
    // nothing stored or unreadable: start fresh
  }

  function persist() {
    try {
      store.save(data);
    } catch (err) {
      console.warn('Could not persist cache:', err.message);
    }
  }

  function refresh() {
    if (!store.sync) return;
    try {
      const loaded = store.load();
      if (loaded && loaded.entries && loaded.usage) data = loaded;
    } catch {
      // keep what we have
    }
  }

  const today = () => new Date(now()).toISOString().slice(0, 10);

  function rollUsage() {
    if (data.usage.date !== today()) data.usage = { date: today(), marketaux: 0, twelvedata: 0 };
  }

  return {
    /** Returns { value, fetchedAt, fresh } or null. */
    get(key, ttlMs) {
      refresh();
      const e = data.entries[key];
      if (!e) return null;
      return { value: e.value, fetchedAt: e.fetchedAt, fresh: now() - e.fetchedAt < ttlMs };
    },
    set(key, value) {
      refresh();
      data.entries[key] = { value, fetchedAt: now() };
      persist();
    },
    countCall(provider) {
      refresh();
      rollUsage();
      data.usage[provider] = (data.usage[provider] || 0) + 1;
      persist();
    },
    usage() {
      refresh();
      rollUsage();
      return { ...data.usage };
    },
  };
}

module.exports = { createCacheCore };

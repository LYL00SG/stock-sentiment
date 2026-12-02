// Browser entry for the hosted site: wires the backend (web/backend.js) to the page.
// GitHub Pages has no server, so the page's own /api/* requests are answered here instead of over the network.
const { createBackend, KEYS } = require('./backend');

const embedded = window.__EMBEDDED_KEYS__; // set by docs/config.js when keys were embedded at build time
const realFetch = window.fetch.bind(window);

// trending.json is published next to the page by the workflow; missing or unreadable means "no snapshot yet".
async function loadTrending() {
  try {
    const res = await realFetch(new URL('trending.json', location.href), { cache: 'no-cache' });
    if (!res.ok) return null;
    const snapshot = await res.json();
    return snapshot && typeof snapshot.generatedAt === 'number' ? snapshot : null;
  } catch {
    return null;
  }
}

const backend = createBackend({ storage: localStorage, embedded, loadTrending });

window.fetch = async (input, init) => {
  const isRequest = typeof Request !== 'undefined' && input instanceof Request;
  const url = new URL(isRequest ? input.url : String(input), location.href);
  const method = ((init && init.method) || (isRequest && input.method) || 'GET').toUpperCase();
  return (await backend.handle(url, method, location.origin)) || realFetch(input, init);
};

// ---- API keys panel (only when no keys were embedded): keys live only in this browser's localStorage ----
function el(tag, props = {}, text) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  if (text != null) e.textContent = text;
  return e;
}

function keysPanel() {
  const keys = backend.getKeys();
  const panel = el('details', { id: 'keys-panel', className: 'card' });
  panel.open = !keys.marketaux || !keys.twelvedata;
  panel.append(el('summary', {}, 'API keys'));
  panel.append(
    el(
      'p',
      { className: 'usage' },
      'Free keys from marketaux.com and twelvedata.com. They are saved only in this browser (localStorage) and sent only to those two providers, never to this site or GitHub.'
    )
  );
  const form = el('form', { className: 'keys-form', autocomplete: 'off' });
  const field = (label, name) => {
    const input = el('input', { type: 'password', name, value: keys[name], autocomplete: 'off', spellcheck: false });
    const l = el('label', {}, label);
    l.append(input);
    return { l, input };
  };
  const m = field('Marketaux API key', 'marketaux');
  const t = field('Twelve Data API key', 'twelvedata');
  const save = el('button', { type: 'submit', className: 'secondary' }, 'Save keys');
  const clear = el('button', { type: 'button', className: 'secondary' }, 'Clear keys and data');
  form.append(m.l, t.l, save, clear);
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    localStorage.setItem(KEYS.keys, JSON.stringify({ marketaux: m.input.value.trim(), twelvedata: t.input.value.trim() }));
    location.reload();
  });
  clear.addEventListener('click', () => {
    if (!confirm('Remove your keys, cached data and watchlist from this browser?')) return;
    Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
    location.reload();
  });
  panel.append(form);
  document.getElementById('trending').before(panel);
}

if (!embedded) keysPanel();

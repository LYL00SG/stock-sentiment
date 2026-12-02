// Builds the static GitHub Pages site into docs/: the same UI as public/, plus the in-browser backend bundle.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const docs = process.env.PAGES_OUT_DIR || path.join(root, 'docs'); // docs/ is a build output (git-ignored); the override is for tests
fs.mkdirSync(docs, { recursive: true });

esbuild.buildSync({
  entryPoints: [path.join(root, 'web', 'browser-backend.js')],
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2020',
  outfile: path.join(docs, 'bundle.js'),
});

for (const f of ['style.css', 'app.js']) fs.copyFileSync(path.join(root, 'public', f), path.join(docs, f));

// Keys (from the environment, or .env locally) are embedded in config.js so visitors aren't asked for their own.
// Anything shipped to a browser is public: anyone who opens the site can read these keys.
// config.js is a build output and is never committed; CI supplies the keys from repository secrets.
require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
const embedded = {
  marketaux: process.env.MARKETAUX_API_KEY || '',
  twelvedata: process.env.TWELVEDATA_API_KEY || '',
};
const haveKeys = !!(embedded.marketaux && embedded.twelvedata);
fs.writeFileSync(path.join(docs, 'config.js'), `window.__EMBEDDED_KEYS__ = ${haveKeys ? JSON.stringify(embedded) : 'null'};\n`);
if (!haveKeys) console.warn('Warning: .env has no keys, so the site will ask visitors for their own.');

// config.js and the backend bundle must run before app.js so its first /api requests are already intercepted.
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const tag = '<script src="app.js"></script>';
if (!html.includes(tag)) throw new Error(`public/index.html no longer contains ${tag}`);
fs.writeFileSync(
  path.join(docs, 'index.html'),
  html.replace(tag, `<script src="config.js"></script>\n<script src="bundle.js"></script>\n${tag}`)
);
fs.writeFileSync(path.join(docs, '.nojekyll'), '');

console.log('Built docs/ (index.html, app.js, style.css, bundle.js)');

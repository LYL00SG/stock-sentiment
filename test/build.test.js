const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
// Empty strings (not unset) so dotenv can't fill them in from a real .env on the developer's machine.
const build = (env) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-'));
  execFileSync(process.execPath, [path.join(root, 'web', 'build.js')], {
    env: { ...process.env, PAGES_OUT_DIR: out, MARKETAUX_API_KEY: '', TWELVEDATA_API_KEY: '', ...env },
    stdio: 'pipe',
  });
  return out;
};
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');

test('build produces a self-contained site from the current source', () => {
  const out = build({});
  for (const f of ['index.html', 'app.js', 'style.css', 'bundle.js', 'config.js', '.nojekyll']) {
    assert.ok(fs.existsSync(path.join(out, f)), `${f} exists`);
  }
  assert.equal(read(out, 'app.js'), read(root + '/public', 'app.js'), 'app.js is the current public/app.js');
  assert.equal(read(out, 'style.css'), read(root + '/public', 'style.css'));
  assert.ok(!/node:/.test(read(out, 'bundle.js')), 'bundle has no Node-only imports');
  const html = read(out, 'index.html');
  assert.ok(html.indexOf('config.js') < html.indexOf('bundle.js') && html.indexOf('bundle.js') < html.indexOf('src="app.js"'), 'scripts load in order');
  assert.match(html, /chart\.umd\.min\.js"[^>]*integrity="sha384-[^"]+"[^>]*crossorigin="anonymous"/, 'Chart.js has an SRI hash');
});

test('keys from the environment are embedded; without them config.js is null', () => {
  const withKeys = build({ MARKETAUX_API_KEY: 'test-m-key', TWELVEDATA_API_KEY: 'test-t-key' });
  assert.match(read(withKeys, 'config.js'), /"marketaux":"test-m-key".*"twelvedata":"test-t-key"/);
  assert.equal(read(build({ MARKETAUX_API_KEY: 'only-one' }), 'config.js').trim(), 'window.__EMBEDDED_KEYS__ = null;');
  assert.equal(read(build({}), 'config.js').trim(), 'window.__EMBEDDED_KEYS__ = null;');
});

// Switchdesk in a browser: on a server, Switchdesk runs with no windows of its own (--serve) and
// this serves its real screen to any browser that signs in, the phone's included. The page runs the
// app's own renderer with a stand-in for Electron (web-shim.js): what the renderer asks main for goes
// over POST /web/ipc, and what main sends it comes back as server-sent events on /web/events.
//
// A screen is a window (webwin.js) that lives on the server: closing the tab, or the phone putting
// it to sleep, leaves the window and its chats running, and the next tab picks it up again.
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const importer = require('./importer');

const same = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const cookieOf = (req) => (/(?:^|;\s*)sd=([^;]+)/.exec(req.headers.cookie || '') || [])[1];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};
// What the page may load from the app's own folder: its screen and the libraries the screen uses.
const SERVED = ['/renderer/', '/node_modules/', '/build/'];

// Values cross as JSON; bytes (Buffer, Uint8Array, ArrayBuffer) go as base64 and come back as the
// same kind on the other side. web-shim.js has the page's half of this.
function encode(v) {
  if (v === undefined) return null;
  if (v === null || typeof v !== 'object') return typeof v === 'bigint' ? Number(v) : v;
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { $bytes: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') };
  if (v instanceof ArrayBuffer) return { $ab: Buffer.from(v).toString('base64') };
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Error) return { message: v.message };
  if (v instanceof Map) return encode(Object.fromEntries(v));
  if (v instanceof Set) return [...v].map(encode);
  if (Array.isArray(v)) return v.map(encode);
  const out = {};
  for (const [k, x] of Object.entries(v)) if (x !== undefined && typeof x !== 'function') out[k] = encode(x);
  return out;
}
function decode(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(decode);
  if (typeof v.$bytes === 'string' && Object.keys(v).length === 1) return new Uint8Array(Buffer.from(v.$bytes, 'base64'));
  if (typeof v.$ab === 'string' && Object.keys(v).length === 1) {
    const b = Buffer.from(v.$ab, 'base64');
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  }
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = decode(x);
  return out;
}

const readBody = (req, limit) =>
  new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('That is too big to send.'), { code: 413 }));
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });

// The renderer's own index.html, with the stand-in for Electron loaded first.
function pageHtml(appRoot) {
  let html = fs.readFileSync(path.join(appRoot, 'renderer', 'index.html'), 'utf8');
  const head = [
    '<base href="/renderer/" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />',
    '<meta name="theme-color" content="#1e1f22" />',
    '<link rel="manifest" href="/manifest.webmanifest" />',
    '<link rel="apple-touch-icon" href="/build/icon.png" />',
    '<script src="/web/shim.js"></script>',
    '<script src="/web/preload.js"></script>',
  ].join('\n    ');
  html = html.replace(/<meta charset="utf-8" \/>/, (m) => `${m}\n    ${head}`);
  return html;
}

// preload.js as a page script: its require('electron') gets the shim's stand-in.
function preloadScript(appRoot) {
  const src = fs.readFileSync(path.join(appRoot, 'src', 'preload.js'), 'utf8');
  return `(function (require, process) {\n${src}\n})(window.__sdWeb.require, window.__sdWeb.process);\n`;
}

const MANIFEST = JSON.stringify({
  name: 'Switchdesk',
  short_name: 'Switchdesk',
  start_url: '/',
  display: 'standalone',
  background_color: '#1e1f22',
  theme_color: '#1e1f22',
  icons: [{ src: '/build/icon.png', sizes: '512x512', type: 'image/png' }],
});

const signInPage = (msg) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Switchdesk</title>
<style>body{font:16px system-ui;padding:24px;max-width:420px;margin:auto;background:#16161a;color:#ececef}input,button{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid #444;background:#222;color:inherit}button{background:#d97757;border:0;color:#fff}p{color:#aaa}</style>
<h2>Switchdesk</h2><p>${msg || 'Open the sign-in link for this server, or type the six-digit code from its log.'}</p>
<form method="post" action="/pair"><input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="123456" maxlength="6"> <button>Sign in</button></form>`;

// hooks from main.js:
//   handlers  Map(channel -> (event, ...args)), the same handlers Electron's ipcMain runs
//   attach(id, start) -> ctx    the window with this id, made (and opening start) if there is none
//   windows() -> [{ id, folder, title, screens, chats }]
//   uploadsDir                  where files sent from the page are kept
//   modelsDir()                 the search model's folder (codebase.js)
function createWebServer({ appRoot, token, hooks, port = 7421, host = '127.0.0.1', secureCookie = false, log = () => {} }) {
  let pair = null;
  const newPairCode = () => {
    pair = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), until: Date.now() + 10 * 60e3, tries: 0 };
    return { code: pair.code, until: pair.until };
  };
  const signInCookie = `sd=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${secureCookie ? '; Secure' : ''}`;
  const shim = () => fs.readFileSync(path.join(__dirname, 'web-shim.js'));

  async function serveFile(res, file, root) {
    const full = path.normalize(file);
    if (!full.startsWith(root + path.sep)) return res.writeHead(403).end();
    try {
      const st = await fsp.stat(full);
      if (!st.isFile()) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-cache' });
      fs.createReadStream(full).pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://web');
    const json = (code, body) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    try {
      if (url.pathname === '/healthz') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      if (url.pathname === '/manifest.webmanifest') return res.writeHead(200, { 'content-type': 'application/manifest+json' }).end(MANIFEST);
      if (url.pathname === '/build/icon.png') return serveFile(res, path.join(appRoot, 'build', 'icon.png'), appRoot);
      if (url.pathname === '/pair' && req.method === 'POST') {
        const typed = String(new URLSearchParams((await readBody(req, 1000)).toString()).get('code') || '').replace(/\D/g, '');
        const live = pair && pair.until > Date.now() && pair.tries < 5;
        if (live && same(typed, pair.code)) {
          pair = null;
          return res.writeHead(302, { location: '/', 'set-cookie': signInCookie }).end();
        }
        if (pair) pair.tries++;
        return res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' }).end(signInPage("That code isn't right, or it ran out."));
      }
      if (url.searchParams.has('t') && (url.pathname === '/' || url.pathname === '/index.html')) {
        if (!same(url.searchParams.get('t'), token)) return res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' }).end(signInPage('That sign-in link is out of date.'));
        return res.writeHead(302, { location: '/', 'set-cookie': signInCookie }).end();
      }
      const bearer = (/^Bearer\s+(.+)$/i.exec(req.headers.authorization || '') || [])[1];
      const signedIn = same(cookieOf(req), token) || (bearer !== undefined && same(bearer, token));
      if (!signedIn) {
        if (url.pathname === '/' || url.pathname === '/index.html') return res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' }).end(signInPage(''));
        log(`web: ${req.method} ${url.pathname}: not signed in (no or old cookie)`);
        return json(403, { error: 'Sign in again.' });
      }
      // Changes only from the page itself (a header another site's form can't send).
      if (req.method === 'POST' && req.headers['x-switchdesk'] !== '1') return json(403, { error: 'Not allowed.' });

      if (url.pathname === '/' || url.pathname === '/index.html') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(pageHtml(appRoot));
      if (url.pathname === '/web/shim.js') return res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' }).end(shim());
      if (url.pathname === '/web/preload.js') return res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' }).end(preloadScript(appRoot));
      if (url.pathname.startsWith('/models/') && hooks.modelsDir) {
        const dir = hooks.modelsDir();
        return serveFile(res, path.join(dir, decodeURIComponent(url.pathname.slice(8))), dir);
      }
      if (req.method === 'GET' && SERVED.some((p) => url.pathname.startsWith(p))) return serveFile(res, path.join(appRoot, decodeURIComponent(url.pathname)), appRoot);

      // The window's events, for as long as the tab stays open.
      if (url.pathname === '/web/events') {
        const id = String(url.searchParams.get('w') || '');
        const ctx = await hooks.attach(id, url.searchParams.get('folder') || null);
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive' });
        res.write(`event: hello\ndata: ${JSON.stringify({ window: ctx.id })}\n\n`);
        const detach = ctx.win.attach((channel, payload) => {
          res.write(`data: ${JSON.stringify({ c: channel, p: encode(payload) })}\n\n`);
        });
        const beat = setInterval(() => res.write(': hi\n\n'), 20000);
        const done = () => (clearInterval(beat), detach());
        req.on('close', done);
        ctx.win.once('closed', () => (done(), res.end()));
        return;
      }
      if (url.pathname === '/web/ipc' && req.method === 'POST') {
        const { w, channel, args } = JSON.parse((await readBody(req, 64 * 1024 * 1024)).toString('utf8'));
        const fn = hooks.handlers.get(String(channel));
        if (!fn) return json(404, { error: `Switchdesk on the server doesn't know "${channel}".` });
        const ctx = await hooks.attach(String(w || ''), null);
        try {
          const value = await fn({ sender: { id: ctx.id }, web: true }, ...decode(args || []));
          return json(200, { value: encode(value) });
        } catch (e) {
          return json(200, { error: String((e && e.message) || e) });
        }
      }
      // A file from the browser: kept on the server, and its path given back to use like a local file.
      if (url.pathname === '/web/upload' && req.method === 'POST') {
        const name = path.basename(String(req.headers['x-name'] || 'file')).replace(/[^\w.\- ()]/g, '_').slice(0, 120) || 'file';
        const dir = path.join(hooks.uploadsDir, crypto.randomBytes(6).toString('hex'));
        await fsp.mkdir(dir, { recursive: true });
        const file = path.join(dir, name);
        await fsp.writeFile(file, await readBody(req, 200 * 1024 * 1024));
        return json(200, { path: file });
      }
      // Moving projects here from another computer (importer.js): a folder as a .tar.gz, then its
      // Claude Code chats one by one. Bearer-token callers (a script on that computer) can use these.
      if (url.pathname === '/web/import/project' && req.method === 'POST') {
        const tmp = path.join(os.tmpdir(), `sd-import-${crypto.randomBytes(6).toString('hex')}.tar.gz`);
        try {
          await new Promise((resolve, reject) => {
            const out = fs.createWriteStream(tmp);
            req.pipe(out);
            out.on('finish', resolve);
            out.on('error', reject);
            req.on('error', reject);
          });
          const dir = await importer.importProject({ projectsDir: hooks.projectsDir, name: url.searchParams.get('name'), archive: tmp, replace: url.searchParams.get('replace') === '1', ...(url.searchParams.has('unwrap') ? { unwrap: url.searchParams.get('unwrap') === '1' } : {}) });
          if (hooks.imported) hooks.imported(dir, url.searchParams.get('from') || '');
          log(`web: imported ${url.searchParams.get('from') || url.searchParams.get('name')} into ${dir}`);
          return json(200, { path: dir });
        } finally {
          fsp.rm(tmp, { force: true }).catch(() => {});
        }
      }
      if (url.pathname === '/web/import/session' && req.method === 'POST') {
        const cwd = path.resolve(String(url.searchParams.get('cwd') || ''));
        if (!url.searchParams.get('cwd') || !fs.existsSync(cwd)) return json(400, { error: 'Import the project first, then its chats with cwd set to where it went.' });
        const file = await importer.importSession({ claudeHome: hooks.claudeHome, cwd, from: url.searchParams.get('from') || '', id: url.searchParams.get('id'), data: await readBody(req, 512 * 1024 * 1024) });
        return json(200, { path: file });
      }
      if (url.pathname === '/web/import/claude' && req.method === 'POST') {
        const cwd = path.resolve(String(url.searchParams.get('cwd') || ''));
        if (!url.searchParams.get('cwd') || !fs.existsSync(cwd)) return json(400, { error: 'Import the project first, then its Claude data with cwd set to where it went.' });
        const tmp = path.join(os.tmpdir(), `sd-import-${crypto.randomBytes(6).toString('hex')}.tar.gz`);
        try {
          await new Promise((resolve, reject) => {
            const out = fs.createWriteStream(tmp);
            req.pipe(out);
            out.on('finish', resolve);
            out.on('error', reject);
            req.on('error', reject);
          });
          const res = await importer.importClaudeData({ claudeHome: hooks.claudeHome, cwd, from: url.searchParams.get('from') || '', archive: tmp });
          log(`web: imported ${res.files.length} Claude files for ${cwd}`);
          return json(200, { path: res.dir, files: res.files.length });
        } finally {
          fsp.rm(tmp, { force: true }).catch(() => {});
        }
      }
      if (url.pathname === '/web/log' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 16384)).toString('utf8') || '{}');
        log(`page ${String(b.w || '').slice(0, 40)} (${Number(b.width) || '?'}px, ${String(b.ua || '').slice(0, 120)}): ${String(b.text || '').slice(0, 2000)}`);
        return json(200, {});
      }
      if (url.pathname === '/web/windows') return json(200, { windows: hooks.windows() });
      if (url.pathname === '/web/dirs') {
        // The folder picker: the folders in one folder on the server.
        const dir = path.resolve(String(url.searchParams.get('path') || hooks.home || '/'));
        const ents = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
        const dirs = ents.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort((a, b) => a.localeCompare(b));
        return json(200, { path: dir, parent: path.dirname(dir) === dir ? null : path.dirname(dir), dirs });
      }
      if (url.pathname === '/web/pair-code' && req.method === 'POST') return json(200, newPairCode());
      res.writeHead(404).end();
    } catch (e) {
      if (!res.headersSent) json(e.code === 413 ? 413 : 500, { error: String(e.message || e) });
      else res.end();
      log(`web: ${req.method} ${url.pathname}: ${e.message}`);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () =>
      resolve({
        port: server.address().port,
        pairCode: newPairCode,
        close: () => new Promise((r) => (server.closeAllConnections && server.closeAllConnections(), server.close(() => r()))),
      })
    );
  });
}

module.exports = { createWebServer, encode, decode, pageHtml };

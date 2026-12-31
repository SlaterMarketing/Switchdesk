// Checking in from your phone: a small web page Switchdesk serves on your network, so a phone on
// the same Wi-Fi (or Tailscale) can see each chat, answer what an agent is waiting on, and send it a
// message. It's off until you turn it on in Settings → Phone. The phone signs in once, with the
// QR code's link or by typing a short code from Settings (10 minutes, 5 tries), and then keeps a
// cookie.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { createUploads } = require('./phone-uploads');

// The addresses a phone can reach this computer at: private networks, and Tailscale's 100.64/10.
function addresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) {
      if (a.internal || a.family !== 'IPv4' && a.family !== 4) continue;
      const [x, y] = a.address.split('.').map(Number);
      const lan = x === 10 || (x === 172 && y >= 16 && y < 32) || (x === 192 && y === 168);
      const tailscale = x === 100 && y >= 64 && y < 128;
      if (lan || tailscale) out.push({ address: a.address, tailscale });
    }
  return out.sort((a, b) => a.tailscale - b.tailscale);
}

const same = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// The desktop ledger uses bare agent IDs for non-Claude main accounts.
function planLimits(workspaces, limits) {
  const targets = new Map();
  for (const workspace of workspaces) for (const target of workspace.targets || []) targets.set(target.key, target);
  const window = (w) => w && typeof w.pct === 'number' && Number.isFinite(w.pct)
    ? { pct: Math.max(0, Math.min(100, w.pct)), resetsAt: typeof w.resetsAt === 'number' || typeof w.resetsAt === 'string' ? w.resetsAt : null }
    : null;
  return [...targets.values()].map(({ key, label }) => {
    const [agent, account] = key.split(':');
    const ledgerKey = agent !== 'claude' && account === 'default' ? agent : key;
    const lim = Object.hasOwn(limits, ledgerKey) ? limits[ledgerKey] : null;
    return { key, label, short: window(lim?.short), long: window(lim?.long), at: typeof lim?.at === 'number' && Number.isFinite(lim.at) ? lim.at : null };
  });
}

function phoneConfigArgs(args) {
  const out = {};
  for (const [key, max] of [['model', 256], ['effort', 32], ['configTarget', 128], ['mode', 16]]) {
    if (!Object.hasOwn(args, key)) continue;
    if (typeof args[key] !== 'string' || args[key].length > max) throw new Error('Invalid ' + key + '.');
    out[key] = args[key];
  }
  return out;
}

const cookieOf = (req) => (/(?:^|;\s*)sd=([^;]+)/.exec(req.headers.cookie || '') || [])[1];

// ask(what, args) answers from the windows: 'state', 'send' { chat, text }, 'answer' { chat, card, choice }, 'new' { text }.
// Lax, not Strict: a sign-in link tapped in another app is a cross-site visit, and with Strict the
// phone's browser drops the cookie on the redirect. Changes still need the page's own header.
// Switchdesk Host (host/host.js) serves the same page and API from a server, where Switchdesk on
// your computer signs in with the token as a bearer token instead of the cookie, and the page is
// reached over HTTPS (secureCookie). Its chats don't take attachments (attachments: false): there's no
// upload store, and a message that names one is refused.
function createPhoneServer({ ask, token, port = 0, host = '0.0.0.0', secureCookie = false, attachments = true }) {
  const uploads = attachments ? createUploads() : null;
  const noAttachments = () => Object.assign(new Error("Attachments can't be sent to chats on a server yet."), { status: 400 });
  const withAttachments = (ids, send) => {
    if (uploads) return uploads.withAttachments(ids, send);
    if (ids === undefined || (Array.isArray(ids) && !ids.length)) return send({});
    throw noAttachments();
  };
  let pair = null; // { code, until, tries }
  const signInCookie = `sd=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${secureCookie ? '; Secure' : ''}`;
  const newPairCode = () => {
    pair = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), until: Date.now() + 10 * 60e3, tries: 0 };
    return { code: pair.code, until: pair.until };
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://phone');
    // What a phone needs to put Switchdesk on its home screen, with its own icon and name.
    if (url.pathname === '/healthz') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    const icon = /^\/icon-(180|192|512)\.png$/.exec(url.pathname);
    if (icon) return res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=86400' }).end(fs.readFileSync(path.join(__dirname, 'phone-icons', `icon-${icon[1]}.png`)));
    if (url.pathname === '/manifest.webmanifest') return res.writeHead(200, { 'content-type': 'application/manifest+json' }).end(MANIFEST);
    // Typing the short code instead of scanning.
    if (url.pathname === '/pair' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body.length < 1000 ? (body += c) : req.destroy()));
      req.on('end', () => {
        const typed = String(new URLSearchParams(body).get('code') || '').replace(/\D/g, '');
        const live = pair && pair.until > Date.now() && pair.tries < 5;
        if (live && same(typed, pair.code)) {
          pair = null; // one phone per code
          return res.writeHead(302, { location: '/', 'set-cookie': signInCookie }).end();
        }
        if (pair) pair.tries++;
        res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' }).end(pairPage(live && pair.tries < 5 ? "That code isn't right. Check it in Switchdesk and try again." : 'That code has run out. Make a new one in Switchdesk → Settings → Phone.'));
      });
      return;
    }
    const json = (code, body) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    // Signing in: the QR code's link carries the code once, then it's a cookie.
    if (url.pathname === '/' && url.searchParams.has('t')) {
      if (!same(url.searchParams.get('t'), token)) return res.writeHead(403, { 'content-type': 'text/plain' }).end('That code is out of date. Scan the QR code in Switchdesk → Settings → Phone again.');
      return res.writeHead(302, { location: '/', 'set-cookie': signInCookie }).end();
    }
    const bearer = (/^Bearer\s+(.+)$/i.exec(req.headers.authorization || '') || [])[1];
    const signedIn = same(cookieOf(req), token) || (bearer !== undefined && same(bearer, token));
    if (url.pathname === '/') {
      if (!signedIn) return res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' }).end(pairPage(''));
      return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'" }).end(PAGE);
    }
    if (!url.pathname.startsWith('/api/')) return res.writeHead(404).end();
    if (!signedIn) return json(403, { error: 'Scan the QR code in Switchdesk again.' });
    // Only the page itself may make changes (a header another site's form can't send).
    if (req.method === 'POST' && req.headers['x-switchdesk'] !== '1') return json(403, { error: 'Not allowed.' });
    if (req.method === 'POST' && url.pathname === '/api/upload') {
      if (!uploads) {
        req.resume();
        return json(400, { error: noAttachments().message });
      }
      uploads.upload(req, req.headers['x-file-name']).then((result) => json(200, result), (e) => {
        if (!res.destroyed) json(e.status || 400, { error: String(e.message || e) });
        req.resume();
      });
      return;
    }
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 65536) req.destroy();
    });
    req.on('end', async () => {
      try {
        const args = body ? JSON.parse(body) : {};
        if (req.method === 'GET' && url.pathname === '/api/state') return json(200, await ask('state'));
        if (req.method === 'POST' && url.pathname === '/api/send') return json(200, await withAttachments(args.attachmentIds, (extra) => ask('send', { chat: String(args.chat || ''), text: String(args.text || '').slice(0, 20000), target: String(args.target || '').slice(0, 128), ...phoneConfigArgs(args), ...extra })));
        if (req.method === 'POST' && url.pathname === '/api/new') return json(200, await withAttachments(args.attachmentIds, (extra) => ask('new', { text: String(args.text || '').slice(0, 20000), workspace: String(args.workspace || ''), target: String(args.target || '').slice(0, 128), ...phoneConfigArgs(args), ...extra })));
        if (req.method === 'POST' && url.pathname === '/api/read') return json(200, await ask('read', { chat: String(args.chat || ''), limit: Number(args.limit) || undefined }));
        if (req.method === 'POST' && url.pathname === '/api/stop') return json(200, await ask('stop', { chat: String(args.chat || '') }));
        if (req.method === 'POST' && url.pathname === '/api/close') return json(200, await ask('close', { chat: String(args.chat || '') }));
        if (req.method === 'POST' && url.pathname === '/api/project') return json(200, await ask('project', { name: String(args.name || '').slice(0, 100) }));
        if (req.method === 'POST' && url.pathname === '/api/pair-code') return json(200, newPairCode());
        if (req.method === 'POST' && url.pathname === '/api/answer') return json(200, await ask('answer', { chat: String(args.chat || ''), card: String(args.card || ''), choice: String(args.choice || ''), text: String(args.text || '').slice(0, 4000) }));
        if (req.method === 'POST' && url.pathname === '/api/discard-uploads') { if (uploads) uploads.discard(args.attachmentIds); return json(200, { ok: true }); }
        json(404, { error: 'Not found.' });
      } catch (e) {
        json(e.status || 500, { error: String(e.message || e) });
      }
    });
  });
  if (uploads) server.once('close', uploads.close);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () =>
      resolve({
        port: server.address().port,
        // A new six-digit code to type on the phone, good for 10 minutes.
        pairCode: newPairCode,
        close: () => new Promise((r) => (server.closeAllConnections && server.closeAllConnections(), server.close(() => r()))),
      })
    );
  });
}

const pairPage = (error) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${HEAD}<title>Switchdesk</title>
<style>body{font:16px system-ui;padding:24px;max-width:420px;margin:auto;background:#f6f6f4;color:#1d1d1f}@media (prefers-color-scheme:dark){body{background:#16161a;color:#ececef}}
input{font:28px ui-monospace,monospace;letter-spacing:6px;width:100%;padding:12px;border-radius:10px;border:1px solid #bbb;box-sizing:border-box;text-align:center}button{font:inherit;width:100%;margin-top:12px;padding:14px;border-radius:10px;border:none;background:#d97757;color:#fff}.err{color:#c0392b}</style>
<h2><img src="/icon-192.png" alt="" width="32" height="32" style="vertical-align:-7px;border-radius:8px;margin-right:8px">Switchdesk</h2><p>Type the code from Switchdesk → Settings → Phone on your computer (for a server: its log, or Settings → Servers), or scan its QR code.</p>${error ? `<p class="err">${error}</p>` : ''}
<form method="post" action="/pair"><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" autofocus><button>Sign in</button></form>`;

const HEAD = `<meta name="theme-color" content="#17181c"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-180.png"><link rel="icon" href="/icon-192.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Switchdesk"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`;

const MANIFEST = JSON.stringify({
  name: 'Switchdesk',
  short_name: 'Switchdesk',
  description: 'Check in on your coding agents.',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#17181c',
  theme_color: '#17181c',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
  ],
});

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${HEAD}<title>Switchdesk</title>
<style>
:root{--bg:#f6f6f4;--card:#fff;--text:#1d1d1f;--dim:#6b6b70;--line:#e3e3df;--accent:#d97757;--good:#2f8f5b;--warn:#b7791f;--bad:#c0392b}
@media (prefers-color-scheme:dark){:root{--bg:#16161a;--card:#202026;--text:#ececef;--dim:#9a9aa3;--line:#2e2e36;--good:#4cc28a;--warn:#e0a84a;--bad:#e5675a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.45 -apple-system,system-ui,sans-serif;padding:16px 16px calc(16px + env(safe-area-inset-bottom))}
h1{font-size:20px;margin:4px 0 12px;display:flex;align-items:center;gap:8px}h1 small{font-weight:400;color:var(--dim);font-size:13px;margin-left:auto}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:0 0 10px}
.row{display:flex;align-items:center;gap:8px}.title{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pill{font-size:12px;border-radius:99px;padding:2px 8px;border:1px solid var(--line);color:var(--dim);white-space:nowrap}
.pill.working{color:var(--warn);border-color:var(--warn)}.pill.waiting{color:#fff;background:var(--accent);border-color:var(--accent)}.pill.done{color:var(--good);border-color:var(--good)}
.meta{color:var(--dim);font-size:13px;margin-top:2px}.last{margin-top:6px;font-size:14px;color:var(--dim);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
button{font:inherit;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);padding:10px 14px;min-height:44px}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}button.danger{color:var(--bad)}
.ask{border-color:var(--accent)}.ask h3{margin:0 0 6px;font-size:15px}pre{white-space:pre-wrap;word-break:break-word;background:var(--bg);border-radius:8px;padding:8px;font-size:13px;margin:6px 0;max-height:200px;overflow:auto}
.btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.btns button{flex:1}
.msg{margin:8px 0;white-space:pre-wrap;word-break:break-word}.msg.user{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 10px;margin-left:15%}
.msg .who{font-size:12px;color:var(--dim)}.msg.tool,.msg.notice{font-size:13px;color:var(--dim);margin:4px 0}.msg.notice{font-style:italic}
.ask textarea{display:block;width:100%;margin-top:8px;font:inherit;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);padding:10px;min-height:44px;resize:none}
form{position:sticky;bottom:0;background:var(--bg);padding:6px 0 max(6px,env(safe-area-inset-bottom))}
.composer{border:1px solid var(--line);background:var(--card);border-radius:16px;padding:8px 10px 6px;min-width:0}
.composer:focus-within{border-color:color-mix(in srgb,var(--dim) 55%,var(--line))}
#app:has(form[data-chat]){display:flex;flex-direction:column;min-height:calc(100vh - 32px);min-height:calc(100dvh - 32px - env(safe-area-inset-bottom))}#app:has(form[data-chat]) form{margin-top:auto}
.composer textarea{display:block;field-sizing:content;width:100%;font:inherit;border:0;background:transparent;color:var(--text);padding:8px 4px;min-height:54px;max-height:160px;resize:none;outline:none}
.composer textarea::placeholder{color:var(--dim)}
.composer-tools{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(0,1fr) 40px;grid-template-areas:'left mode send' 'config config send';gap:2px 8px;align-items:center;margin-top:3px}
.composer-left{grid-area:left;display:flex;align-items:center;gap:8px;min-width:0}.composer .mode-wrap{grid-area:mode}
.composer-target{grid-area:target;min-width:0}.turn-config{grid-area:config}.composer .send{grid-area:send;justify-self:end;width:40px;height:40px;min-height:40px;padding:0;border-radius:11px;display:grid;place-items:center;flex:none}.composer .send svg{width:20px;height:20px}.composer .send:disabled{opacity:.5}
.composer select{width:100%;min-width:0;max-width:100%;font:inherit;font-size:13px;font-weight:500;line-height:1.3;color:var(--dim);background:transparent;border:0;border-radius:7px;padding:6px 2px;min-height:36px;text-overflow:ellipsis;cursor:pointer}
.composer select option{background:var(--card);color:var(--text)}.composer select:focus-visible,.composer summary:focus-visible,.composer button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}.composer select:hover{color:var(--text)}.composer select:disabled{opacity:.65;cursor:default}
.composer .route .meta,.composer .config-note{font-size:11px;line-height:1.35;margin:2px 0;overflow-wrap:anywhere}.composer-workspace{margin-bottom:4px}
.composer .mode-pill{display:inline-flex;align-items:center;gap:4px;flex:none;width:auto;padding:6px 8px;min-height:32px;border:0;border-radius:8px;background:color-mix(in srgb,var(--accent) 15%,transparent);color:var(--accent);font-size:12px;font-weight:600}
.mode-wrap{position:relative;flex:none}.mode-pill .caret{font-size:10px;line-height:1;opacity:.85}.mode-menu{position:fixed;z-index:40;background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:0 14px 40px rgba(0,0,0,.3);padding:4px;display:flex;flex-direction:column;gap:2px}.mode-menu[hidden]{display:none}.mode-menu button{display:block;width:100%;text-align:left;background:none;border:0;border-radius:8px;padding:8px 10px;min-height:0;color:var(--text);font:inherit;font-size:14px;font-weight:600;line-height:1.3}.mode-menu button:hover,.mode-menu button.active{background:color-mix(in srgb,var(--accent) 12%,transparent)}.mode-menu b{display:block;font-size:14px}.mode-menu span{display:block;font-size:11.5px;font-weight:400;color:var(--dim);margin-top:1px;line-height:1.35}
.composer .mode-pill[data-mode='ask']{background:rgba(78,161,255,.16);color:#4ea1ff}
.composer .mode-pill[data-mode='plan']{background:rgba(199,146,234,.16);color:#c792ea}
.composer .mode-pill[data-mode='debug']{background:rgba(210,153,34,.16);color:var(--warn)}
.composer .composer-target .route select{width:auto;max-width:100%}
.composer[data-server] .mode-wrap,.composer[data-server] .quota-preview,.composer[data-server] .phone-attach{display:none}
@media(max-width:480px){.composer-tools{gap:0 6px}.composer .send{align-self:end;margin-bottom:2px}.composer textarea{min-height:48px}.composer select{min-height:36px}}
@media(max-width:599px){.composer .turn-config:not(:empty){display:grid;grid-template-columns:subgrid}}

.tabs{display:flex;gap:6px;overflow-x:auto;margin:0 -16px 12px;padding:0 16px;scrollbar-width:none}.tabs::-webkit-scrollbar{display:none}
.tab{white-space:nowrap;min-height:36px;padding:6px 12px;border-radius:99px;font-size:14px}.tab.on{background:var(--text);color:var(--bg);border-color:var(--text)}.tab .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent);margin-left:6px;vertical-align:middle}
.quota-panel{margin-bottom:10px}.quota-panel summary{font-weight:600;cursor:pointer}.quota-account{padding:10px 0;border-top:1px solid var(--line);margin-top:8px}.quota-name{font-weight:600;font-size:14px}.quota-line{display:grid;grid-template-columns:34px minmax(40px,1fr) 70px;gap:8px;align-items:center;font-size:13px;margin-top:5px}.quota-track{height:7px;border-radius:8px;background:var(--line);overflow:hidden}.quota-fill{height:100%;background:var(--good);border-radius:8px}.quota-fill.mid{background:var(--warn)}.quota-fill.high{background:var(--bad)}.quota-value{text-align:right;font-variant-numeric:tabular-nums}.quota-reset{font-size:12px;color:var(--dim);text-align:right}.quota-preview{width:100%}.quota-preview:empty{display:none}.quota-preview details{border-top:1px solid var(--line);margin-top:5px;padding:4px 2px 0}.quota-preview summary{font-size:12px;color:var(--dim);cursor:pointer;min-height:28px;line-height:28px;overflow-wrap:anywhere}.quota-preview .quota-account{border:0;margin:0;padding:2px 0 4px}.quota-preview .quota-account .quota-name{font-size:13px}.new-route{width:100%}.new-route:empty{display:none}.route{width:100%;display:block}.route .meta{display:block;margin:0 0 4px}select{font:inherit;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);padding:10px;width:100%}
.turn-config{width:100%;min-width:0;display:grid;grid-template-columns:minmax(0,1.7fr) minmax(0,1fr);gap:0 6px}.turn-config:empty{display:none}.turn-config label{min-width:0}.turn-config:has(label:only-child){grid-template-columns:minmax(0,1fr)}.turn-config select{min-width:0;box-sizing:border-box}.turn-config .config-note{grid-column:1/-1;margin:0}.logo{width:28px;height:28px;border-radius:7px}.tip{font-size:14px;display:flex;gap:10px;align-items:flex-start}.tip b{display:block}.tip button{min-height:0;padding:4px 10px;margin-left:auto}
.back{border:none;background:none;padding:0 4px;color:var(--accent);min-height:0}.empty{color:var(--dim);text-align:center;padding:24px}.err{color:var(--bad);font-size:14px}

.quota-preview details{border:0;margin-top:3px;padding:0 2px}.quota-preview summary{list-style:none;display:flex;justify-content:flex-end;align-items:center;gap:10px;min-height:28px;line-height:1.3;position:relative;padding-right:30px}.quota-preview summary::-webkit-details-marker{display:none}.usage-summary-head{display:none}.usage-mini{display:grid;grid-template-columns:auto clamp(34px,12vw,68px) auto auto;gap:4px;align-items:center;font-size:11px;color:var(--dim)}.usage-mini-left{font-size:10px;white-space:nowrap;color:var(--dim)}@media(max-width:359px){.usage-mini + .usage-mini .usage-mini-left{display:none}}.usage-mini strong{font-weight:500;color:var(--text);font-variant-numeric:tabular-nums}.usage-mini-track{height:4px;border-radius:999px;background:var(--line);overflow:hidden}.usage-mini-fill{height:100%;background:var(--good);border-radius:999px}.usage-mini-fill.mid{background:var(--warn)}.usage-mini-fill.high{background:var(--bad)}.quota-detail summary:after{content:'⌄';position:absolute;right:0;top:0;width:28px;height:28px;display:grid;place-items:center}.quota-detail[open]{position:relative}.quota-detail[open] summary{position:absolute;top:0;right:0;width:28px;min-height:28px;padding:0;display:grid;place-items:center}.quota-detail[open] summary .usage-mini{display:none}.quota-detail[open] summary:after{content:'⌃';position:static;width:auto;height:auto}.quota-detail[open] .quota-account{padding-top:2px}.quota-detail[open] .quota-account .quota-name{padding-right:30px}
@media(min-width:600px){#app{max-width:760px;margin:0 auto}.composer{border-radius:20px;padding:14px 14px 10px 16px;box-shadow:0 8px 28px rgba(0,0,0,.07)}.composer textarea{font-size:15px;line-height:1.55;min-height:48px;padding:8px 4px 4px}.composer-tools{grid-template-columns:minmax(0,auto) auto minmax(0,1fr) auto 40px;grid-template-areas:'left mode . config send';gap:8px;margin-top:8px}.composer-left{gap:8px}.composer .mode-pill{padding:4px 10px;font-weight:500}.composer .turn-config{width:auto;display:flex;flex-wrap:wrap;align-items:center;gap:0 2px}.composer .turn-config select{width:auto;max-width:190px;field-sizing:content}.composer .turn-config .config-note{flex-basis:100%}.composer .send{width:36px;height:36px;min-height:36px}}
.phone-attach{min-height:36px;width:36px;padding:0;display:grid;place-items:center;color:var(--dim);border:0;background:transparent;flex:none}.phone-attach svg{width:18px;height:18px}.phone-files{display:flex;flex-wrap:wrap;gap:6px;width:100%;min-width:0}.phone-files:empty{display:none}.phone-file{display:flex;align-items:center;gap:5px;border:1px solid var(--line);border-radius:8px;padding:4px 6px;font-size:12px;max-width:100%;min-width:0;color:var(--dim)}.phone-file span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.phone-file button{border:0;background:none;color:inherit;min-height:28px;padding:0 6px}.phone-upload-status{font-size:12px;color:var(--dim)}.phone-upload-status:empty{display:none}.phone-file-input{display:none}
</style></head><body>
<div id="app"><div class="empty">Loading…</div></div>
<script>
let open = null, data = null, typing = false, ws = '', submitting = false, newWorkspace = '';
const selectedTargets = new Map(), newTargets = new Map(), configDrafts = new Map();
let quotaExpanded = false, previewExpanded = false;
const MODE_OPTIONS = [['ask', 'Ask'], ['plan', 'Plan'], ['agent', 'Agent'], ['debug', 'Debug']];
const MODE_HELP = {
  ask: 'Answers questions, never edits',
  plan: 'Researches, then proposes a plan to approve',
  agent: 'Edits files and runs commands. Settings → Permissions decides what asks first',
  debug: "Finds a bug's cause from logs while you reproduce it, then fixes it",
};
let modeOpen = false;
let modeChoice = '';
try { modeChoice = localStorage.getItem('mode') || ''; } catch (e) {}
try { ws = localStorage.getItem('ws') || ''; } catch (e) {}
const $app = document.getElementById('app');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const api = (path, body) => fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-switchdesk': '1' }, body: JSON.stringify(body) } : {}).then((r) => r.json());

const fileDrafts = new Map();
let uploading = false, picking = false;
const workspaceFor = (f) => f.dataset.workspace || f.querySelector('[name="ws"]')?.value || ws || data?.workspaces?.[0]?.id || '';
const fileKey = (f) => f.dataset.chat ? 'chat:' + f.dataset.chat : 'new:' + workspaceFor(f);
const draftFiles = (f) => fileDrafts.get(fileKey(f)) || [];
function attachFields() {
  return '<input type="file" class="phone-file-input" multiple><div class="phone-files"></div><div class="phone-upload-status" role="status" aria-live="polite"></div>';
}
function attachButton() {
  return '<button type="button" class="phone-attach" data-phone-attach aria-label="Attach files" title="Attach files"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg></button>';
}
function showFiles(f) {
  const host = f?.querySelector('.phone-files');
  if (!host) return;
  host.innerHTML = draftFiles(f).map((file, i) => '<div class="phone-file"><span>' + esc(file.name) + '</span><button type="button" data-phone-remove="' + i + '" aria-label="Remove ' + esc(file.name) + '">×</button></div>').join('');
}
function addFiles(f, files) {
  if (uploading || !files.length || onServer(f.dataset.chat || workspaceFor(f))) return;
  fileDrafts.set(fileKey(f), draftFiles(f).concat(files));
  showFiles(f);
}
function clipboardFiles(data) {
  const files = Array.from(data?.files || []);
  return files.length ? files : Array.from(data?.items || []).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter(Boolean);
}
document.addEventListener('paste', (e) => {
  const f = e.target.closest('form');
  if (!f || !f.querySelector('.phone-file-input') || uploading || onServer(f.dataset.chat || workspaceFor(f))) return;
  const files = clipboardFiles(e.clipboardData);
  if (!files.length) return;
  e.preventDefault();
  addFiles(f, files);
});
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-phone-attach],[data-phone-remove]');
  if (!t || uploading) return;
  const f = t.closest('form');
  if (t.hasAttribute('data-phone-attach')) {
    picking = true;
    f.querySelector('.phone-file-input').click();
  } else {
    const files = draftFiles(f).slice();
    files.splice(Number(t.dataset.phoneRemove), 1);
    if (files.length) fileDrafts.set(fileKey(f), files); else fileDrafts.delete(fileKey(f));
    showFiles(f);
  }
});
document.addEventListener('change', (e) => {
  if (e.target.matches('.phone-file-input')) {
    picking = false;
    addFiles(e.target.closest('form'), Array.from(e.target.files));
    e.target.value = '';
  } else if (e.target.name === 'ws') { newWorkspace = e.target.value; showFiles(e.target.closest('form')); }
});
document.addEventListener('cancel', (e) => { if (e.target.matches('.phone-file-input')) picking = false; }, true);
window.addEventListener('focus', () => { if (picking) setTimeout(() => { picking = false; }, 500); });
function uploadFile(file, progress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('x-switchdesk', '1');
    xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name || 'attachment'));
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) progress(Math.round(e.loaded / e.total * 100)); };
    xhr.onload = () => {
      let result;
      try { result = JSON.parse(xhr.responseText); } catch { return reject(new Error('Invalid upload response.')); }
      if (xhr.status !== 200 || !result.id) return reject(new Error(result.error || 'Upload failed.'));
      resolve(result.id);
    };
    xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new Error('Upload interrupted.'));
    xhr.send(file);
  });
}
async function sendWithFiles(f, url, payload) {
  const files = draftFiles(f), key = fileKey(f), ids = [];
  const status = f.querySelector('.phone-upload-status');
  uploading = true;
  const controls = Array.from(f.querySelectorAll('select,button,textarea')).filter((el) => !el.disabled);
  controls.forEach((el) => el.disabled = true);
  try {
    for (const file of files) {
      status.textContent = 'Uploading ' + file.name + ' (' + (ids.length + 1) + '/' + files.length + ')';
      ids.push(await uploadFile(file, (pct) => { status.textContent = 'Uploading ' + file.name + ' · ' + pct + '%'; }));
    }
    if (ids.length) status.textContent = 'Sending attachments…';
    const result = await api(url, ids.length ? { ...payload, attachmentIds: ids } : payload);
    if (!result.error) { fileDrafts.delete(key); showFiles(f); }
    return result;
  } finally {
    if (ids.length) api('/api/discard-uploads', { attachmentIds: ids }).catch(() => {});
    uploading = false;
    status.textContent = '';
    controls.forEach((el) => el.disabled = false);
  }
}
// Switchdesk Host (data.server), and a server's chats and projects seen through this computer (s: ids),
// run on the server's one account and ignore account, model, effort and mode: don't offer them there.
const onServer = (id) => !!data?.server || String(id || '').startsWith('s:');
const pill = (c) => c.waiting ? '<span class="pill waiting">Needs you</span>' : c.busy ? '<span class="pill working">Working</span>' : '<span class="pill done">Done</span>';
function askCard(c, a) {
  const btns = a.choices.map((x, i) => '<button data-chat="' + esc(c.id) + '" data-card="' + esc(a.id) + '" data-choice="' + esc(x.id) + '" class="' + (i === 0 ? 'primary' : x.id === 'deny' ? 'danger' : '') + '">' + esc(x.label) + '</button>').join('');
  const say = a.text ? '<textarea rows="1" data-say="' + esc(a.id) + '" placeholder="' + (a.choices.length ? 'Or say something else…' : 'Your answer…') + '"></textarea>' + (a.choices.length ? '' : '<div class="btns"><button class="primary" data-chat="' + esc(c.id) + '" data-card="' + esc(a.id) + '" data-choice="text">Send</button></div>') : '';
  return '<div class="card ask"><h3>' + esc(a.title) + '</h3>' + (a.detail ? '<pre>' + esc(a.detail) + '</pre>' : '') + (a.choices.length ? '<div class="btns">' + btns + '</div>' : '') + say + (!a.choices.length && !a.text ? '<div class="meta">Answer this one on your computer.</div>' : '') + '</div>';
}
function quotaTime(value) {
  if (!value) return null;
  const t = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : Date.parse(value);
  return Number.isFinite(t) && t > 0 ? t : null;
}
function quotaLeft(value) {
  const t = quotaTime(value);
  if (!t) return '';
  const mins = Math.round((t - Date.now()) / 60000);
  if (mins <= 0) return '';
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d) return d + 'd ' + h + 'h';
  if (h) return h + 'h' + (m ? ' ' + m + 'm' : '');
  return m + 'm';
}
function quotaWindow(label, w) {
  if (!w) return '<div class="meta">' + label + ' · Not reported</div>';
  const pct = Math.round(Math.max(0, Math.min(100, w.pct)));
  const reset = quotaTime(w.resetsAt);
  const expired = reset && reset <= Date.now();
  const left = quotaLeft(w.resetsAt);
  return '<div class="quota-line"><span>' + label + '</span><div class="quota-track" role="progressbar" aria-label="' + label + ' used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><div class="quota-fill' + (pct >= 90 ? ' high' : pct >= 70 ? ' mid' : '') + '" style="width:' + pct + '%"></div></div><span class="quota-value">' + pct + '% used</span></div>' + (reset ? '<div class="quota-reset">' + (expired ? 'Reset passed · awaiting update' : 'Resets in ' + left + ' · ' + esc(new Date(reset).toLocaleString([], { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }))) + '</div>' : '');
}
function quotaAccount(q) {
  return '<div class="quota-account"><div class="quota-name">' + esc(q.label) + '</div>' + (q.short || q.long ? quotaWindow('5h', q.short) + quotaWindow('7d', q.long) + '<div class="meta">' + (q.at ? 'Last reported ' + esc(new Date(q.at).toLocaleString()) : 'Last reported time unavailable') + '</div>' : '<div class="meta">No plan limits reported yet.</div>') + '</div>';
}
function quotaMini(label, w) {
  if (!w) return '<div class="usage-mini"><span>' + label + '</span><div class="usage-mini-track"></div><span>—</span><span></span></div>';
  const pct = Math.round(Math.max(0, Math.min(100, w.pct)));
  const left = quotaLeft(w.resetsAt);
  return '<div class="usage-mini"><span>' + label + '</span><div class="usage-mini-track" role="progressbar" aria-label="' + label + ' used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><div class="usage-mini-fill' + (pct >= 90 ? ' high' : pct >= 70 ? ' mid' : '') + '" style="width:' + pct + '%"></div></div><strong>' + pct + '%</strong>' + (left ? '<span class="usage-mini-left">↻' + left + '</span>' : '<span></span>') + '</div>';
}
function quotaPreview(key) {
  const q = (data?.limits || []).find((x) => x.key === key);
  if (!q) return '';
  const values = [q.short ? '5h ' + Math.round(Math.max(0, Math.min(100, q.short.pct))) + '%' : '', q.long ? '7d ' + Math.round(Math.max(0, Math.min(100, q.long.pct))) + '%' : ''].filter(Boolean).join(' · ');
  return '<details class="quota-detail"' + (previewExpanded ? ' open' : '') + '><summary><div class="usage-summary-head"><span>Usage</span><span class="usage-summary-values">' + esc(values || 'Not reported') + '</span></div>' + quotaMini('5h', q.short) + quotaMini('7d', q.long) + '</summary>' + quotaAccount(q) + '</details>';
}
function quotaPanel() {
  const limits = data?.limits || [];
  if (!limits.length || data.server) return '';
  return '<details class="card quota-panel"' + (quotaExpanded ? ' open' : '') + '><summary>Account usage</summary><div class="meta">Last reported by each agent · resets in your phone’s time zone</div>' + limits.map(quotaAccount).join('') + '</details>';
}
function updateQuotaPreview() {
  const form = $app.querySelector('form');
  const preview = form?.querySelector('.quota-preview');
  if (!preview) return;
  const c = open && data?.chats.find((x) => x.id === open);
  const key = form.querySelector('[name="target"]')?.value || c?.target || data?.workspaces.find((x) => x.id === form.dataset.workspace)?.defaultTarget;
  const previous = preview.querySelector('details');
  if (previous) previewExpanded = previous.open;
  const html = onServer(form.dataset.chat || form.dataset.workspace) ? '' : quotaPreview(key);
  if (preview.innerHTML !== html) preview.innerHTML = html;
}
function targetPicker(c) {
  if (onServer(c.id) || !c.targets || !c.targets.length) return '';
  const choices = c.targets.filter((x) => c.auto || x.key !== c.target);
  if (!choices.length) return '';
  const chosen = selectedTargets.get(c.id) || '';
  const available = choices.some((x) => x.key === chosen);
  return '<label class="route"><select name="target" aria-label="Agent / account" title="Agent / account · applies to the next message"' + (c.canSwitch ? '' : ' disabled') + '><option value="">' + esc(c.auto ? 'Auto' : c.agent + (c.account ? ' · ' + c.account : '')) + '</option>' + choices.map((x) => '<option value="' + esc(x.key) + '"' + (chosen === x.key ? ' selected' : '') + '>' + esc(x.label) + '</option>').join('') + '</select>' + (c.canSwitch ? '' : '<span class="meta">Wait until the chat is idle to switch.</span>') + (chosen && !available ? '<span class="meta">The previously selected account is no longer available. Pick another.</span>' : '') + '</label>';
}
function newTargetPicker(space) {
  if (!space || onServer(space.id) || !space.targets || !space.targets.length) return '';
  const chosen = newTargets.get(space.id) || '';
  const fallback = space.targets.find((x) => x.key === space.defaultTarget);
  const choices = space.targets.filter((x) => x.key !== space.defaultTarget);
  if (!choices.length) return '';
  return '<label class="route"><select name="target" aria-label="Agent / account" title="Agent / account for the new chat"><option value="">' + esc(fallback?.label || 'Desktop default') + '</option>' + choices.map((x) => '<option value="' + esc(x.key) + '"' + (chosen === x.key ? ' selected' : '') + '>' + esc(x.label) + '</option>').join('') + '</select></label>';
}
function configContext(form) {
  const c = form.dataset.chat && data?.chats.find((x) => x.id === form.dataset.chat);
  const space = form.dataset.new && data?.workspaces.find((x) => x.id === form.dataset.workspace);
  const key = form.querySelector('[name="target"]')?.value || (c ? (c.auto ? '' : c.target) : space?.defaultTarget);
  const choice = (c?.targets || space?.targets || []).find((x) => x.key === key);
  return { choice, key, draftKey: (c ? 'chat:' + c.id : 'new:' + form.dataset.workspace) + ':' + key, disabled: !!c && !c.canSwitch };
}
const effortLabel = (v) => ({none:'None', minimal:'Minimal', low:'Low', medium:'Medium', high:'High', xhigh:'X-High', max:'Max'}[v] || v);
function availableEfforts(config, model) {
  const entry = model ? config.models.find((m) => m.id === model) : config.models.find((m) => m.isDefault);
  return entry && Array.isArray(entry.efforts) ? entry.efforts : config.efforts;
}
function configOptions(label, name, list, selected, disabled) {
  return '<label><select name="' + name + '" aria-label="' + label + '" title="' + label + ' · first option follows desktop; changes apply to the next message"' + (disabled ? ' disabled' : '') + '>' + list.map(([value, title]) => '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + esc(title) + '</option>').join('') + '</select></label>';
}
function updateTurnConfig(form = $app.querySelector('form')) {
  const host = form?.querySelector('.turn-config');
  if (!host) return;
  const { choice, draftKey, disabled } = configContext(form);
  form.dataset.configDraftKey = draftKey;
  if (!choice?.config || onServer(form.dataset.chat || form.dataset.workspace)) { host.innerHTML = ''; return; }
  const config = choice.config;
  const draft = configDrafts.get(draftKey) || {};
  const modelOptions = [['', config.model ? (config.models.find((m) => m.id === config.model)?.label || config.model) : 'Model · default'], ['v:', 'Provider default'], ...config.models.map((m) => ['v:' + m.id, m.label + (m.id === config.model ? ' (override)' : '')])];
  const model = draft.model ? draft.model.slice(2) : config.model;
  const efforts = availableEfforts(config, model);
  const effortOptions = [['', config.effort && efforts?.includes(config.effort) ? effortLabel(config.effort) : 'Effort · default'], ['v:', 'Provider default'], ...(efforts || []).map((v) => ['v:' + v, effortLabel(v) + (v === config.effort ? ' (override)' : '')])];
  const modelValid = !draft.model || modelOptions.some(([v]) => v === draft.model);
  const effortValid = !draft.effort || (efforts && effortOptions.some(([v]) => v === draft.effort));
  const note = disabled ? 'Available when idle.' : !modelValid || !effortValid ? 'A selected option is no longer available. Choose again.' : config.loading ? 'Loading account models…' : '';
  host.innerHTML = configOptions('Model', 'model', modelOptions, draft.model || '', disabled) + (efforts ? configOptions('Effort', 'effort', effortOptions, draft.effort || '', disabled) : '') + (note ? '<div class="meta config-note" role="status">' + note + '</div>' : '');
}
function modePicker() {
  const current = MODE_OPTIONS.some(([id]) => id === modeChoice) ? modeChoice : (data?.mode || 'agent');
  const label = MODE_OPTIONS.find(([id]) => id === current)?.[1] || 'Agent';
  const options = MODE_OPTIONS.map(([id, name]) => '<button type="button" role="menuitem" data-mode-option="' + id + '"' + (id === current ? ' class="active"' : '') + '><b>' + name + '</b><span>' + MODE_HELP[id] + '</span></button>').join('');
  return '<div class="mode-wrap"><button type="button" class="mode-pill" data-mode="' + current + '" aria-haspopup="menu" aria-expanded="false" title="Applies to the next message">' + label + ' <span class="caret" aria-hidden="true">▾</span></button><div class="mode-menu" role="menu" hidden>' + options + '</div><input type="hidden" name="mode" value="' + current + '"></div>';
}
function closeModeMenu() {
  const menu = document.querySelector('.mode-menu:not([hidden])');
  if (menu) {
    menu.hidden = true;
    menu.closest('.mode-wrap')?.querySelector('.mode-pill')?.setAttribute('aria-expanded', 'false');
  }
  modeOpen = false;
}
function openModeMenu(wrap) {
  closeModeMenu();
  const btn = wrap?.querySelector('.mode-pill'), menu = wrap?.querySelector('.mode-menu');
  if (!btn || !menu) return;
  menu.hidden = false;
  const r = btn.getBoundingClientRect();
  const width = Math.min(290, innerWidth - 24);
  menu.style.width = width + 'px';
  menu.style.left = Math.max(12, Math.min(r.left, innerWidth - 12 - width)) + 'px';
  menu.style.bottom = Math.max(12, innerHeight - r.top + 6) + 'px';
  btn.setAttribute('aria-expanded', 'true');
  modeOpen = true;
}
function chooseMode(wrap, id) {
  if (!MODE_OPTIONS.some(([x]) => x === id)) return;
  modeChoice = id;
  try { localStorage.setItem('mode', id); } catch (e) {}
  const label = MODE_OPTIONS.find(([x]) => x === id)?.[1] || 'Agent';
  const btn = wrap.querySelector('.mode-pill'), hidden = wrap.querySelector('[name="mode"]');
  if (hidden) hidden.value = id;
  if (btn) {
    btn.dataset.mode = id;
    btn.innerHTML = label + ' <span class="caret" aria-hidden="true">▾</span>';
  }
  for (const b of wrap.querySelectorAll('[data-mode-option]')) b.classList.toggle('active', b.dataset.modeOption === id);
  closeModeMenu();
}
function composer(target, key, placeholder, workspace = '', server = false) {
  return '<div class="composer"' + (server ? ' data-server="1"' : '') + '>' + (workspace ? '<div class="composer-workspace">' + workspace + '</div>' : '') + attachFields() + '<textarea rows="1" aria-label="Message" placeholder="' + esc(placeholder) + '"></textarea><div class="composer-tools"><div class="composer-left">' + attachButton() + '<div class="composer-target">' + target + '</div></div>' + modePicker() + '<div class="turn-config"></div><button type="submit" class="primary send" aria-label="Send" title="Send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg></button></div><div class="quota-preview">' + (server ? '' : quotaPreview(key)) + '</div></div>';
}
function render() {
  if (typing || submitting || uploading || picking || modeOpen || ['target', 'ws', 'model', 'effort', 'mode'].includes(document.activeElement?.name)) { if (!submitting && !uploading && !picking) updateQuotaPreview(); return; }
  if (!data) return;
  if (data.error) return ($app.innerHTML = '<div class="card err">' + esc(data.error) + '</div>');
  const oldPanel = $app.querySelector('.quota-panel');
  if (oldPanel) quotaExpanded = oldPanel.open;
  const oldPreview = $app.querySelector('.quota-detail');
  if (oldPreview) previewExpanded = oldPreview.open;
  const c = open && data.chats.find((x) => x.id === open);
  if (!c) {
    open = null;
    const spaces = data.workspaces || [];
    if (ws && !spaces.some((x) => x.id === ws)) ws = '';
    const tabs = spaces.length > 1 ? '<div class="tabs"><button class="tab' + (ws ? '' : ' on') + '" data-ws="">All</button>' + spaces.map((x) => '<button class="tab' + (ws === x.id ? ' on' : '') + '" data-ws="' + esc(x.id) + '">' + esc(x.name) + (x.waiting ? '<span class="dot"></span>' : '') + '</button>').join('') + '</div>' : '';
    if (!spaces.some((x) => x.id === newWorkspace)) newWorkspace = spaces[0]?.id || '';
    const space = spaces.find((x) => x.id === (ws || newWorkspace));
    const pick = !ws && spaces.length > 1 ? '<select name="ws" aria-label="Workspace">' + spaces.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === newWorkspace ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>' : '';
    const list = data.chats.filter((c) => !ws || c.workspace === ws).map((c) => '<div class="card" data-open="' + esc(c.id) + '"><div class="row"><span class="title">' + esc(c.title) + '</span>' + pill(c) + '</div><div class="meta">' + esc(c.agent) + (c.account ? ' · ' + esc(c.account) : '') + (c.auto ? ' · Auto' : '') + (c.folder ? ' · ' + esc(c.folder) : '') + '</div>' + (c.last ? '<div class="last">' + esc(c.last) + '</div>' : '') + '</div>' + c.asks.map((a) => askCard(c, a)).join('')).join('');
    $app.innerHTML = '<h1><img class="logo" src="/icon-192.png" alt="">Switchdesk<small>' + esc(data.computer) + '</small></h1>' + homeTip() + quotaPanel() + tabs + (list || '<div class="empty">No chats here yet.</div>') + '<form data-new="1" data-workspace="' + esc(space?.id || '') + '">' + composer('<div class="new-route">' + newTargetPicker(space) + '</div>', newTargets.get(space?.id) || space?.defaultTarget, 'Start a new chat' + (ws ? ' in ' + (spaces.find((x) => x.id === ws) || {}).name : '') + '…', pick, onServer(space?.id)) + '</form>';
    updateTurnConfig();
    showFiles($app.querySelector('form'));
    return;
  }
  const msgs = c.messages.map((m) => '<div class="msg ' + esc(m.role) + '">' + (m.role === 'agent' ? '<div class="who">' + esc(c.agent) + '</div>' : '') + esc(m.text) + '</div>').join('');
  $app.innerHTML = '<h1><button class="back" data-back="1">‹ Chats</button><span class="title">' + esc(c.title) + '</span>' + pill(c) + '</h1><div class="meta">' + esc(c.agent) + (c.account ? ' · ' + esc(c.account) : '') + (c.auto ? ' · Auto' : '') + (c.folder ? ' · ' + esc(c.folder) : '') + '</div>' + msgs + c.asks.map((a) => askCard(c, a)).join('') + '<form data-chat="' + esc(c.id) + '">' + composer(targetPicker(c), selectedTargets.get(c.id) || c.target, c.busy ? 'Queue a message…' : 'Message ' + c.agent + '…', '', onServer(c.id)) + '</form>';
  updateTurnConfig();
  showFiles($app.querySelector('form'));
  if (c.messages.length && !render.scrolled) (render.scrolled = true), window.scrollTo(0, document.body.scrollHeight);
}
// Until it's on the home screen: how to put it there.
function homeTip() {
  const installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let hidden = false;
  try { hidden = localStorage.getItem('tip') === 'no'; } catch (e) {}
  if (installed || hidden) return '';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const how = ios ? 'Tap the Share button, then <b style="display:inline">Add to Home Screen</b>.' : 'Tap the <span aria-hidden="true">⋮</span> menu, then <b style="display:inline">Add to Home screen</b>.';
  return '<div class="card tip"><img class="logo" src="/icon-192.png" alt=""><div><b>Put Switchdesk on your home screen</b>' + how + (ios ? ' If it asks you to sign in when you open it, type a new code from Settings → Phone.' : '') + '</div><button data-tip="1" aria-label="Hide">✕</button></div>';
}
async function refresh() {
  try { data = await api('/api/state'); } catch (e) { data = { error: data && data.server ? "Can't reach the server. Check your connection and try again." : "Can't reach Switchdesk. Is your computer awake and on the same network?", server: data && data.server }; }
  render();
}
document.addEventListener('focusin', (e) => { if (e.target.tagName === 'TEXTAREA') typing = true; });
document.addEventListener('focusout', (e) => { if (e.target.tagName === 'TEXTAREA' && !e.target.value) typing = false; });
document.addEventListener('change', (e) => {
  const form = e.target.closest('form');
  if (!form) return;
  if (e.target.name === 'ws') {
    newWorkspace = e.target.value;
    form.dataset.workspace = newWorkspace;
    form.querySelector('.new-route').innerHTML = newTargetPicker(data.workspaces.find((x) => x.id === newWorkspace));
    form.querySelector('.composer')?.toggleAttribute('data-server', onServer(newWorkspace));
  }
  if (e.target.name === 'target') {
    if (form.dataset.new) newTargets.set(form.dataset.workspace, e.target.value);
    else selectedTargets.set(form.dataset.chat, e.target.value);
  }
  if (e.target.name === 'model' || e.target.name === 'effort') {
    const { draftKey } = configContext(form);
    const draft = configDrafts.get(draftKey) || {};
    draft[e.target.name] = e.target.value;
    if (e.target.name === 'model') draft.effort = '';
    configDrafts.set(draftKey, draft);
  }
  if (['target', 'ws', 'model'].includes(e.target.name)) updateTurnConfig(form);
  updateQuotaPreview();
});
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-open],[data-back],[data-choice],[data-ws],[data-tip]');
  if (!t || uploading) return;
  if (t.dataset.tip) { try { localStorage.setItem('tip', 'no'); } catch (e) {} return render(); }
  if ('ws' in t.dataset) { ws = t.dataset.ws; try { localStorage.setItem('ws', ws); } catch (e) {} return render(); }
  if (t.dataset.open) { open = t.dataset.open; render.scrolled = false; return render(); }
  if (t.dataset.back) { open = null; typing = false; return render(); }
  if (t.dataset.choice) { const box = document.querySelector('textarea[data-say="' + t.dataset.card + '"]'); t.disabled = true; typing = false; const r = await api('/api/answer', { chat: t.dataset.chat, card: t.dataset.card, choice: t.dataset.choice, text: box ? box.value : '' }); if (r.error) alert(r.error); refresh(); }
});
document.addEventListener('click', (e) => {
  const option = e.target.closest('[data-mode-option]');
  if (option) return chooseMode(option.closest('.mode-wrap'), option.dataset.modeOption);
  const pill = e.target.closest('.mode-pill');
  if (pill) {
    const wrap = pill.closest('.mode-wrap');
    if (wrap.querySelector('.mode-menu')?.hidden) openModeMenu(wrap);
    else closeModeMenu();
    return;
  }
  closeModeMenu();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModeMenu(); });
window.addEventListener('resize', closeModeMenu);
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, box = f.querySelector('textarea'), text = box.value.trim();
  if (submitting || uploading) return;
  if (!text && !draftFiles(f).length) return;
  const btn = f.querySelector('.send');
  btn.disabled = true;
  submitting = true;
  const target = f.querySelector('[name="target"]');
  const chosen = (f.dataset.new ? newTargets.get(f.dataset.workspace) : selectedTargets.get(f.dataset.chat)) || '';
  if (chosen && (!target || target.disabled || target.value !== chosen)) {
    alert('The selected account is not available right now. Choose an available account or use the desktop default.');
    submitting = false;
    btn.disabled = false;
    return;
  }
  const context = configContext(f);
  const draft = configDrafts.get(f.dataset.configDraftKey) || {};
  if ((draft.model || draft.effort) && f.dataset.configDraftKey !== context.draftKey) {
    alert('The selected account changed. Choose model and effort again.');
    submitting = false;
    btn.disabled = false;
    typing = false;
    render();
    return;
  }
  const configArgs = {};
  for (const name of ['model', 'effort']) {
    if (!draft[name]) continue;
    const select = f.querySelector('[name="' + name + '"]');
    if (!select || select.disabled || select.value !== draft[name] || context.disabled) {
      alert('The selected ' + name + ' is not available. Choose again when the chat is idle.');
      submitting = false;
      btn.disabled = false;
      return;
    }
    configArgs[name] = draft[name].slice(2);
    configArgs.configTarget = context.key;
  }
  try {
    const mode = onServer(f.dataset.chat || workspaceFor(f)) ? '' : f.querySelector('[name="mode"]')?.value;
    const payload = { text, target: chosen, ...(mode ? { mode } : {}), ...configArgs };
    const r = f.dataset.new ? await sendWithFiles(f, '/api/new', { ...payload, workspace: workspaceFor(f) }) : await sendWithFiles(f, '/api/send', { ...payload, chat: f.dataset.chat });
    if (r.error) { alert(r.error); typing = true; return; }
    configDrafts.delete(context.draftKey);
    if (f.dataset.chat) selectedTargets.delete(f.dataset.chat);
    if (f.dataset.new) newTargets.delete(f.dataset.workspace);
    if (r.chat) open = r.chat;
    box.value = '';
    box.blur();
    if (target) target.blur();
    document.activeElement?.blur();
    typing = false;
    render.scrolled = false;
  } catch (e) {
    typing = true;
    alert(String(e.message || e));
  } finally {
    submitting = false;
    btn.disabled = false;
    refresh();
  }
});
// A notification's link opens its chat.
const fromHash = () => { const m = /chat=([^&]+)/.exec(location.hash); if (m) { open = decodeURIComponent(m[1]); render.scrolled = false; history.replaceState(null, '', '/'); } };
fromHash();
window.addEventListener('hashchange', () => { fromHash(); render(); });
refresh();
// Only while it's on screen: a tab left open in the background doesn't keep asking.
setInterval(() => !document.hidden && refresh(), 3000);
document.addEventListener('visibilitychange', () => !document.hidden && refresh());
</script></body></html>`;

module.exports = { createPhoneServer, addresses, planLimits };

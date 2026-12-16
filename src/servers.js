// Servers: Switchdesk Hosts (host/host.js) on other machines, whose chats show in Switchdesk beside
// this computer's. Each is an address and its token; behind Cloudflare Access it also needs a
// service token (accessId and accessSecret), sent as Cloudflare's headers.
'use strict';

const crypto = require('crypto');

const clean = (url) => String(url || '').trim().replace(/\/+$/, '');

function headersFor(s) {
  return {
    authorization: `Bearer ${s.token}`,
    'x-switchdesk': '1',
    'content-type': 'application/json',
    ...(s.accessId && s.accessSecret ? { 'CF-Access-Client-Id': s.accessId, 'CF-Access-Client-Secret': s.accessSecret } : {}),
  };
}

// One call to a server's API. Errors come back as { error } in words, never thrown.
async function call(s, path, body, { fetchImpl = globalThis.fetch, timeout = 15000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetchImpl(clean(s.url) + path, { method: body ? 'POST' : 'GET', headers: headersFor(s), body: body ? JSON.stringify(body) : undefined, signal: ctl.signal, redirect: 'manual' });
    // Cloudflare Access sends you to its sign-in page when the service token is missing or wrong.
    if (r.status === 302 || r.status === 303 || /cloudflareaccess\.com/.test(r.headers.get('location') || '')) return { error: `${s.name || s.url} is behind Cloudflare Access: add a service token for it (Settings → Servers).` };
    const text = await r.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { error: `${s.name || s.url} didn't answer like a Switchdesk Host (HTTP ${r.status}). Check the address.` };
    }
    if (r.status === 403 && data.error) return { error: `${s.name || s.url} didn't accept the token. Copy it again with \`switchdesk-host token\` on the server.` };
    return data;
  } catch (e) {
    return { error: e.name === 'AbortError' ? `${s.name || s.url} took too long to answer.` : `Couldn't reach ${s.name || s.url}: ${e.cause ? e.cause.code || e.cause.message : e.message}` };
  } finally {
    clearTimeout(timer);
  }
}

// A new server from what was typed in Settings, checked by asking it for its chats.
async function add(list, { url, token, accessId, accessSecret }, opts) {
  url = clean(url);
  if (!/^https?:\/\/[^/]+/.test(url)) return { error: 'Type the server\'s address, starting with https://' };
  if (!String(token || '').trim()) return { error: 'Paste the server\'s token (`switchdesk-host token` on the server prints it).' };
  const s = { id: crypto.randomBytes(4).toString('hex'), url, token: String(token).trim(), accessId: String(accessId || '').trim() || undefined, accessSecret: String(accessSecret || '').trim() || undefined };
  const st = await call(s, '/api/state', null, opts);
  if (st.error) return { error: st.error };
  if (!st.server) return { error: "That's Switchdesk's phone page on a computer, not a Switchdesk Host." };
  s.name = st.computer || new URL(url).hostname;
  return { server: s, list: [...(list || []).filter((x) => x.url !== url), s] };
}

// Every server's chats, for the sidebar and the phone page. A server that can't be reached says why.
async function stateOf(list, opts) {
  return Promise.all(
    (list || []).map(async (s) => {
      const st = await call(s, '/api/state', null, { timeout: 8000, ...opts });
      return { id: s.id, name: s.name || s.url, url: s.url, ...(st.error ? { error: st.error, chats: [], workspaces: [] } : { chats: st.chats || [], workspaces: st.workspaces || [] }) };
    })
  );
}

// Only what the window needs to know: never the tokens.
const publicList = (list) => (list || []).map(({ id, name, url, accessId }) => ({ id, name, url, access: !!accessId }));

module.exports = { call, add, stateOf, publicList, headersFor };

// Telling your phone when a chat on the host needs you, or has finished: through ntfy (the app,
// or a self-hosted server), and/or any webhook that takes JSON. Both are optional.
'use strict';

const short = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
// Header values must be plain ASCII (ntfy reads UTF-8 titles from the RFC 2047 form).
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

function createNotifier({ ntfy, ntfyToken, webhook, publicUrl, onDone = true, fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  const recent = new Map(); // chat + kind -> when, so a burst of asks is one buzz
  return async function notify({ kind, chat, text }) {
    if (kind === 'done' && !onDone) return;
    const key = `${chat.id}:${kind}`;
    if (Date.now() - (recent.get(key) || 0) < 20000) return;
    recent.set(key, Date.now());
    const title = kind === 'waiting' ? `Needs you: ${chat.title}` : `Done: ${chat.title}`;
    const click = publicUrl ? `${publicUrl.replace(/\/$/, '')}/#chat=${encodeURIComponent(chat.id)}` : undefined;
    const sends = [];
    if (ntfy)
      sends.push(
        fetchImpl(ntfy, {
          method: 'POST',
          body: short(text || title, 1000),
          headers: {
            Title: header(short(title, 120)),
            Priority: kind === 'waiting' ? 'high' : 'default',
            Tags: kind === 'waiting' ? 'raising_hand' : 'white_check_mark',
            ...(click ? { Click: click } : {}),
            ...(ntfyToken ? { Authorization: `Bearer ${ntfyToken}` } : {}),
          },
        })
      );
    if (webhook) sends.push(fetchImpl(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, title, text, chat, url: click }) }));
    for (const r of await Promise.allSettled(sends)) if (r.status === 'rejected' || (r.value && !r.value.ok)) log(`Couldn't send a notification: ${r.reason || (r.value && r.value.status)}`);
  };
}

module.exports = { createNotifier };

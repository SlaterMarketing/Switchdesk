// The page's stand-in for Electron when Switchdesk is opened in a browser (web.js). preload.js runs
// on top of it unchanged: ipcRenderer.invoke becomes a POST to the server, and ipcRenderer.on hears
// the server's events. It also does the few things a server can't do for a browser: open links on
// this device, pick files from it, and pick a folder on the server in the page itself.
(function () {
  'use strict';
  const params = new URLSearchParams(location.search);
  // The server window this tab shows. A reload keeps it; ?new=1 asks for a window of its own,
  // ?w=<id> picks up a given one.
  let win = params.get('w') || (params.has('new') ? '' : sessionStorage.getItem('sd-window')) || '';
  if (!win) win = 'w' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  sessionStorage.setItem('sd-window', win);
  const startFolder = params.get('folder') || '';
  if (params.has('w') || params.has('new') || params.has('folder')) history.replaceState(null, '', '/');

  const b64 = (u8) => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  function encode(v) {
    if (v === undefined) return null;
    if (v === null || typeof v !== 'object') return v;
    if (v instanceof Uint8Array) return { $bytes: b64(v) };
    if (ArrayBuffer.isView(v)) return { $bytes: b64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
    if (v instanceof ArrayBuffer) return { $ab: b64(new Uint8Array(v)) };
    if (Array.isArray(v)) return v.map(encode);
    const out = {};
    for (const k of Object.keys(v)) if (v[k] !== undefined && typeof v[k] !== 'function') out[k] = encode(v[k]);
    return out;
  }
  function decode(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(decode);
    const keys = Object.keys(v);
    if (keys.length === 1 && typeof v.$bytes === 'string') return unb64(v.$bytes);
    if (keys.length === 1 && typeof v.$ab === 'string') return unb64(v.$ab).buffer;
    const out = {};
    for (const k of keys) out[k] = decode(v[k]);
    return out;
  }

  async function invoke(channel, ...args) {
    const r = await fetch('/web/ipc', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-switchdesk': '1' },
      body: JSON.stringify({ w: win, channel, args: encode(args) }),
    });
    if (r.status === 403) {
      location.reload();
      throw new Error('Signed out.');
    }
    const body = await r.json().catch(() => ({ error: `The server answered ${r.status}${r.redirected ? ' (redirected: is the sign-in in front of it asking again?)' : ''}.` }));
    if (!r.ok) report(`ipc ${channel}: HTTP ${r.status} ${r.url}`);
    if (body.error) throw new Error(body.error);
    return decode(body.value);
  }

  const listeners = new Map(); // channel -> Set(fn(event, payload))
  const ipcRenderer = {
    invoke,
    on(channel, fn) {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(fn);
    },
    removeListener(channel, fn) {
      const set = listeners.get(channel);
      if (set) set.delete(fn);
    },
  };
  function emit(channel, payload) {
    if (OWN[channel]) return OWN[channel](payload);
    for (const fn of listeners.get(channel) || []) {
      try {
        fn({}, payload);
      } catch (e) {
        console.error(e);
      }
    }
  }

  // ---- the server's events
  let banner = null;
  function showBanner(text) {
    if (!document.body) return;
    if (!banner) {
      banner = document.createElement('div');
      banner.style.cssText = 'position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:99999;padding:6px 12px;border-radius:8px;background:#3a2f1e;color:#f3d9a4;font:13px system-ui;box-shadow:0 2px 8px #0006';
      document.body.appendChild(banner);
    }
    banner.textContent = text;
    banner.hidden = !text;
  }
  function connect() {
    const q = new URLSearchParams({ w: win });
    if (startFolder) q.set('folder', startFolder);
    const es = new EventSource('/web/events?' + q);
    es.addEventListener('hello', () => showBanner(''));
    es.onmessage = (m) => {
      let msg;
      try {
        msg = JSON.parse(m.data);
      } catch {
        return;
      }
      emit(msg.c, decode(msg.p));
    };
    es.onerror = () => {
      showBanner('Reconnecting to the server…');
      if (es.readyState === EventSource.CLOSED) setTimeout(connect, 3000);
    };
  }
  connect();

  // Errors on the page go to the server's log (and show here), so a screen that breaks can be fixed.
  const report = (text) => {
    try {
      fetch('/web/log', { method: 'POST', headers: { 'content-type': 'application/json', 'x-switchdesk': '1' }, body: JSON.stringify({ w: win, text: String(text).slice(0, 2000), ua: navigator.userAgent, width: innerWidth }) });
    } catch {}
  };
  window.addEventListener('error', (e) => {
    if (e.message === 'Canceled' || e.message === 'ResizeObserver loop completed with undelivered notifications.') return;
    report(`${e.message} at ${e.filename}:${e.lineno}:${e.colno}`);
    showBanner(`Something broke on this page: ${e.message}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    if (r && (r.message === 'Canceled' || r.name === 'Canceled')) return;
    report(`Unhandled: ${(r && (r.stack || r.message)) || r}`);
  });
  window.__sdReport = report;

  // ---- what only the browser can do
  const answer = (id, value) => invoke('web:answer', id, value).catch(() => {});
  const OWN = {
    'web-open': ({ url }) => window.open(url, '_blank', 'noopener'),
    'web-new-window': ({ dir }) => window.open('/?new=1' + (dir ? '&folder=' + encodeURIComponent(dir) : ''), '_blank'),
    'web-attach': ({ window: id }) => {
      sessionStorage.setItem('sd-window', id);
      location.replace('/');
    },
    'web-ask': async ({ id, kind, title, multiple }) => {
      try {
        if (kind === 'dir') return answer(id, await pickServerFolder(title));
        if (kind === 'files') return answer(id, await pickFiles(multiple));
        answer(id, null);
      } catch (e) {
        answer(id, null);
      }
    },
  };

  // Files from this device, sent to the server: the server's paths for them.
  function pickFiles(multiple) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = multiple !== false;
      input.style.display = 'none';
      document.body.appendChild(input);
      let done = false;
      input.onchange = async () => {
        done = true;
        const out = [];
        for (const f of input.files) out.push(await upload(f));
        input.remove();
        resolve(out.filter(Boolean));
      };
      // No change event when the picker is cancelled; the page gets focus back instead.
      window.addEventListener('focus', () => setTimeout(() => !done && (input.remove(), resolve([])), 1500), { once: true });
      input.click();
    });
  }
  async function upload(file) {
    showBanner(`Sending ${file.name}…`);
    try {
      const r = await fetch('/web/upload', { method: 'POST', headers: { 'x-switchdesk': '1', 'x-name': encodeURIComponent(file.name) }, body: file });
      const body = await r.json();
      return body.path || null;
    } finally {
      showBanner('');
    }
  }

  // A folder on the server, chosen in the page.
  function pickServerFolder(title) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:99998;background:#0008;display:flex;align-items:center;justify-content:center;font:14px system-ui';
      const box = document.createElement('div');
      box.style.cssText = 'background:var(--bg, #1e1f22);color:var(--fg, #ddd);border:1px solid #444;border-radius:12px;width:min(520px,94vw);max-height:80vh;display:flex;flex-direction:column;overflow:hidden';
      wrap.appendChild(box);
      const head = document.createElement('div');
      head.style.cssText = 'padding:12px 14px;border-bottom:1px solid #333';
      const list = document.createElement('div');
      list.style.cssText = 'overflow:auto;flex:1;padding:6px 0';
      const foot = document.createElement('div');
      foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;padding:10px 14px;border-top:1px solid #333';
      const btn = (text, primary) => {
        const b = document.createElement('button');
        b.textContent = text;
        b.style.cssText = `padding:8px 14px;border-radius:8px;border:1px solid #555;font:inherit;cursor:pointer;${primary ? 'background:#d97757;color:#fff;border-color:#d97757' : 'background:transparent;color:inherit'}`;
        return b;
      };
      const newBtn = btn('New folder');
      const cancel = btn('Cancel');
      const ok = btn('Open this folder', true);
      foot.append(newBtn, cancel, ok);
      box.append(head, list, foot);
      let here = null;
      const finish = (v) => (wrap.remove(), resolve(v));
      cancel.onclick = () => finish(null);
      ok.onclick = () => finish(here);
      wrap.onclick = (e) => e.target === wrap && finish(null);
      newBtn.onclick = async () => {
        const name = prompt('Name of the new folder');
        if (!name || !here) return;
        await invoke('web:mkdir', here + '/' + name).catch((e) => alert(e.message));
        show(here + '/' + name);
      };
      const row = (text, onclick) => {
        const r = document.createElement('div');
        r.textContent = text;
        r.style.cssText = 'padding:9px 14px;cursor:pointer';
        r.onmouseenter = () => (r.style.background = '#ffffff12');
        r.onmouseleave = () => (r.style.background = '');
        r.onclick = onclick;
        return r;
      };
      async function show(p) {
        const r = await fetch('/web/dirs?path=' + encodeURIComponent(p || '')).then((x) => x.json());
        here = r.path;
        head.innerHTML = '';
        const t = document.createElement('div');
        t.textContent = title || 'Open a folder on the server';
        t.style.cssText = 'font-weight:600;margin-bottom:4px';
        const where = document.createElement('div');
        where.textContent = r.path;
        where.style.cssText = 'opacity:.7;font:12px ui-monospace,monospace;word-break:break-all';
        head.append(t, where);
        list.innerHTML = '';
        if (r.parent) list.appendChild(row('↑ ..', () => show(r.parent)));
        for (const d of r.dirs) list.appendChild(row('📁 ' + d, () => show(r.path.replace(/\/$/, '') + '/' + d)));
        if (!r.dirs.length) list.appendChild(Object.assign(document.createElement('div'), { textContent: 'No folders in here.', style: 'padding:9px 14px;opacity:.6' }));
      }
      document.body.appendChild(wrap);
      show('');
    });
  }

  const electron = {
    ipcRenderer,
    contextBridge: { exposeInMainWorld: (name, api) => (window[name] = api) },
    // Files dropped on the page have no path here; the renderer falls back to reading them.
    webUtils: { getPathForFile: () => '' },
  };
  window.__sdWeb = {
    require: (name) => {
      if (name === 'electron') return electron;
      throw new Error(`${name} isn't available in the browser.`);
    },
    process: { platform: 'linux', env: {} },
    window: () => win,
    upload,
  };
  document.documentElement.classList.add('web');
})();

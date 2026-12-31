/* global $, h, desk, state, toast, renderMarkdown */
'use strict';

// ------------------------------------------------------------------ Servers
//
// Chats that run on a Switchdesk Host (bin/switchdesk-host.js) on a server, so they keep going when
// this computer is off. They're listed in the sidebar above this computer's chats, and open in the
// chat panel: the conversation, what it's waiting on you for (Allow, Deny, an answer), and a box to
// message it, which steers it while it works. The phone page shows them too.

const srv = { list: [], state: [], open: null, timer: null, viewTimer: null, sending: false };

const sErr = (err) => String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const pillOf = (c) => (c.waiting ? h('span', { class: 'srv-pill waiting' }, 'Needs you') : c.busy ? h('span', { class: 'srv-pill working' }, 'Working') : null);

async function refreshServers() {
  try {
    srv.list = await desk.servers.list();
    srv.state = srv.list.length ? await desk.servers.state() : [];
  } catch (err) {
    srv.state = [];
  }
  renderServerChats();
}

// The sidebar: each server, its chats (waiting first), and + to start one there.
function renderServerChats() {
  let box = $('#server-chats');
  if (!box) {
    const list = $('#history-list');
    if (!list) return;
    box = h('div', { id: 'server-chats' });
    list.parentNode.insertBefore(box, list);
  }
  if (!srv.state.length) return box.replaceChildren();
  const filter = (($('#history-filter') || {}).value || '').trim().toLowerCase();
  box.replaceChildren(
    ...srv.state.map((sv) =>
      h(
        'div',
        { class: 'srv-group' },
        h(
          'div',
          { class: 'srv-head', title: sv.url },
          h('span', { class: 'srv-name' }, '☁ ', sv.name),
          sv.chats.some((c) => c.waiting) ? h('span', { class: 'srv-dot', title: 'A chat here needs you' }) : null,
          h('span', { class: 'spacer' }),
          h('button', { class: 'icon-btn', title: `New chat on ${sv.name}`, onclick: () => openServerChat(sv.id, null) }, '＋')
        ),
        sv.error ? h('div', { class: 'srv-error small' }, sv.error) : null,
        ...sv.chats
          .filter((c) => !filter || c.title.toLowerCase().includes(filter))
          .slice(0, 12)
          .map((c) =>
            h(
              'div',
              { class: `history-row srv-row${srv.open && srv.open.server === sv.id && srv.open.chat === c.id ? ' active' : ''}`, onclick: () => openServerChat(sv.id, c.id) },
              h('div', { class: 't' }, c.title, ' ', pillOf(c)),
              h('div', { class: 'd' }, [c.folder, c.last].filter(Boolean).join(' · ').slice(0, 120))
            )
          )
      )
    )
  );
}

function serverView() {
  let el = $('#server-view');
  if (!el) {
    el = h('div', { id: 'server-view', class: 'hidden' });
    $('#chat').append(el);
  }
  return el;
}

function closeServerChat() {
  srv.open = null;
  clearInterval(srv.viewTimer);
  serverView().classList.add('hidden');
  renderServerChats();
}

// A server chat in the chat panel, or (chat null) a new one to start there.
async function openServerChat(server, chat) {
  srv.open = { server, chat, data: null, draft: '' };
  // Under the chat panel's header, so its tabs and New chat stay in reach.
  const header = $('#chat .chat-header');
  serverView().style.top = `${header && header.offsetParent ? header.offsetHeight : 0}px`;
  serverView().classList.remove('hidden');
  renderServerChats();
  await loadServerChat();
  clearInterval(srv.viewTimer);
  srv.viewTimer = setInterval(() => !document.hidden && srv.open && srv.open.chat && loadServerChat(), 2000);
}

async function loadServerChat() {
  const o = srv.open;
  if (!o) return;
  if (o.chat) {
    const r = await desk.servers.call(o.server, '/api/read', { chat: o.chat, limit: 200 }).catch((e) => ({ error: sErr(e) }));
    if (srv.open !== o) return;
    o.data = r;
  }
  renderServerChat();
}

const answer = async (o, card, choice, text) => {
  const r = await desk.servers.call(o.server, '/api/answer', { chat: o.chat, card, choice, text });
  if (r && r.error) toast(r.error);
  loadServerChat();
};

function askCardEl(o, a) {
  const say = a.text ? h('textarea', { rows: 2, class: 'srv-say', placeholder: a.choices.length ? 'Or tell it something else…' : 'Your answer…' }) : null;
  const pick = (choice) => () => answer(o, a.id, choice, say ? say.value : '');
  return h(
    'div',
    { class: 'card approval' },
    h('h4', {}, a.title),
    a.detail ? h('pre', { class: 'srv-detail' }, a.detail) : null,
    say,
    h('div', { class: 'row' }, ...a.choices.map((c, i) => h('button', { class: `btn small${i === 0 ? ' primary' : c.id === 'deny' ? ' danger' : ''}`, onclick: pick(c.id) }, c.label)), !a.choices.length ? h('button', { class: 'btn small primary', onclick: pick('text') }, 'Send') : null)
  );
}

function renderServerChat() {
  const o = srv.open;
  if (!o) return;
  const el = serverView();
  const sv = srv.state.find((x) => x.id === o.server) || srv.list.find((x) => x.id === o.server) || { name: 'Server', workspaces: [] };
  // Don't redraw under someone typing an answer.
  if (el.contains(document.activeElement) && document.activeElement.classList.contains('srv-say')) return;
  const box = $('.srv-input', el);
  if (box) o.draft = box.value;
  const d = o.data || {};
  const head = h(
    'div',
    { class: 'srv-header' },
    h('button', { class: 'icon-btn', title: 'Back to this computer\'s chats', onclick: closeServerChat }, '←'),
    h('div', { class: 'srv-title' }, h('b', {}, o.chat ? d.title || '…' : 'New chat'), h('span', { class: 'muted small' }, ` on ${sv.name}${d.folder ? ` · ${d.folder}` : ''}`)),
    h('span', { class: 'spacer' }),
    o.chat && d.busy ? h('button', { class: 'btn small', onclick: () => desk.servers.call(o.server, '/api/stop', { chat: o.chat }).then(loadServerChat) }, 'Stop') : null,
    o.chat
      ? h(
          'button',
          {
            class: 'icon-btn',
            title: 'Close this chat on the server',
            onclick: async () => {
              await desk.servers.call(o.server, '/api/close', { chat: o.chat });
              closeServerChat();
              refreshServers();
            },
          },
          '✕'
        )
      : null
  );
  const msgs = h('div', { class: 'srv-messages' });
  if (d.error) msgs.append(h('div', { class: 'turn-error' }, d.error));
  for (const m of d.messages || []) {
    if (m.role === 'user') msgs.append(h('div', { class: 'msg-user' }, m.text));
    else if (m.role === 'agent') {
      const t = h('div', { class: 'msg-text' });
      renderMarkdown(t, m.text);
      msgs.append(t);
    } else msgs.append(h('div', { class: `srv-line ${m.role}` }, m.text));
  }
  for (const a of d.asks || []) msgs.append(askCardEl(o, a));
  if (d.busy && !(d.asks || []).length) msgs.append(h('div', { class: 'srv-line working' }, 'Working…'));
  if (!o.chat) msgs.append(h('div', { class: 'muted srv-empty' }, `This chat runs on ${sv.name}, so it keeps going when this computer is off. You can check in on it from your phone too.`));
  const where = !o.chat && sv.workspaces && sv.workspaces.length > 1 ? h('select', { class: 'srv-where' }, ...sv.workspaces.map((w) => h('option', { value: w.id }, w.name))) : null;
  const input = h('textarea', { class: 'srv-input', rows: 3, placeholder: o.chat ? (d.busy ? 'Steer it: it takes this in at its next step…' : 'Reply…') : `Ask ${sv.name} to do something…` });
  input.value = o.draft || '';
  const send = async () => {
    const text = input.value.trim();
    if (!text || srv.sending) return;
    srv.sending = true;
    try {
      const r = o.chat ? await desk.servers.call(o.server, '/api/send', { chat: o.chat, text }) : await desk.servers.call(o.server, '/api/new', { text, workspace: where ? where.value : 'home' });
      if (r.error) return toast(r.error);
      o.draft = '';
      input.value = '';
      if (r.chat) await openServerChat(o.server, r.chat);
      else loadServerChat();
      refreshServers();
    } finally {
      srv.sending = false;
    }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  const atBottom = !$('.srv-messages', el) || $('.srv-messages', el).scrollHeight - $('.srv-messages', el).scrollTop - $('.srv-messages', el).clientHeight < 40;
  el.replaceChildren(head, msgs, h('div', { class: 'srv-composer' }, where, input, h('button', { class: 'send-btn', title: 'Send (Enter)', onclick: send }, '↑')));
  if (atBottom) msgs.scrollTop = msgs.scrollHeight;
  if (document.activeElement === document.body) input.focus();
}

// Settings → Servers: add one with its address and token, and Cloudflare Access's service token
// when it's behind Access.
async function settingsServers(body) {
  const list = await desk.servers.list();
  const url = h('input', { type: 'text', placeholder: 'https://desk-host.example.com', spellcheck: 'false' });
  const token = h('input', { type: 'password', placeholder: 'Token (switchdesk-host token prints it)', spellcheck: 'false' });
  const accessId = h('input', { type: 'text', placeholder: 'Access client ID (only behind Cloudflare Access)', spellcheck: 'false' });
  const accessSecret = h('input', { type: 'password', placeholder: 'Access client secret', spellcheck: 'false' });
  const status = h('div', { class: 'muted small' });
  const add = h('button', { class: 'btn primary' }, 'Add server');
  add.addEventListener('click', async () => {
    add.disabled = true;
    status.textContent = 'Checking…';
    const r = await desk.servers.add({ url: url.value, token: token.value, accessId: accessId.value, accessSecret: accessSecret.value }).catch((e) => ({ error: sErr(e) }));
    add.disabled = false;
    if (r.error) return (status.textContent = r.error);
    toast(`Added ${r.server.name}. Its chats are in the sidebar.`);
    refreshServers();
    settingsServers(body);
  });
  const pairFor = async (s, out) => {
    const r = await desk.servers.call(s.id, '/api/pair-code', {});
    out.replaceChildren(r.error ? r.error : h('span', {}, 'Open ', h('code', {}, s.url), ' on your phone and type ', h('b', { class: 'phone-code' }, `${r.code.slice(0, 3)} ${r.code.slice(3)}`), ' (once, 10 minutes).'));
  };
  body.replaceChildren(
    h('h3', {}, 'Servers'),
    h('p', { class: 'muted small' }, 'Run chats on a server of yours with Switchdesk Host, so they keep going when this computer is off. They show in the sidebar beside this computer\'s chats, and on your phone. Setup: see host/README.md in Switchdesk\'s source.'),
    ...list.map((s) => {
      const out = h('div', { class: 'small' });
      return h(
        'div',
        { class: 'agent-card' },
        h('div', { class: 'row' }, h('b', {}, s.name), h('span', { class: 'muted small' }, ` ${s.url}${s.access ? ' · Cloudflare Access' : ''}`), h('span', { class: 'spacer' }), h('button', { class: 'btn small', onclick: () => pairFor(s, out) }, 'Sign in a phone'), h('button', { class: 'btn small danger', onclick: async () => (await desk.servers.remove(s.id), refreshServers(), settingsServers(body)) }, 'Remove')),
        out
      );
    }),
    h('h4', {}, 'Add a server'),
    h('div', { class: 'srv-form' }, url, token, accessId, accessSecret, h('div', { class: 'row' }, add), status)
  );
}

function wireServers() {
  refreshServers();
  srv.timer = setInterval(() => !document.hidden && srv.list.length && refreshServers(), 4000);
  document.addEventListener('visibilitychange', () => !document.hidden && refreshServers());
  // Picking one of this computer's chats, or starting one, leaves the server's chat.
  document.addEventListener(
    'click',
    (e) => {
      if (srv.open && e.target.closest('#history-list .history-row, #btn-new-chat, #btn-new-chat-side, #chat-tabs')) closeServerChat();
    },
    true
  );
  const filter = $('#history-filter');
  if (filter) filter.addEventListener('input', renderServerChats);
}

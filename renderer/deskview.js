/* global $, h, desk, state, toast, setFolder, loadHistory, showSidePanel, activeChat, openFile, renderMarkdown, newChat, renderProjectSwitcher, fillProjectHome, cliState, acct, accountName, openSettings, modal, openSession, chats, switchChat, scrollChat, closeTab */
'use strict';

// Two views of the same window. Code is the editor. Desk hides the editor, files and terminal and
// puts the chat in the middle with your chats down the left, for working with an agent the way
// Claude's desktop app does. Both show the same chats, so you can switch mid-conversation.
// Anything opened in an editor tab (a file, a plan, the board) shows beside the chat until it's closed.

// A phone-sized screen (Switchdesk in a browser) always gets Desk, whatever the computer uses.
const narrowScreen = window.matchMedia('(max-width: 760px)');

function applyView() {
  const deskView = state.settings.view === 'desk' || narrowScreen.matches;
  document.body.classList.toggle('desk', deskView);
  for (const b of document.querySelectorAll('#view-switch button')) b.classList.toggle('active', b.dataset.view === (deskView ? 'desk' : 'code'));
  if (deskView) {
    $('#workbench').classList.toggle('no-sidebar', narrowScreen.matches);
    renderDeskFolder();
    loadHistory();
  } else if (state.sidePanel && state.sidePanel !== 'history') showSidePanel(state.sidePanel);
  // The box's resting hint (setRunning swaps it while an agent works and puts this back after).
  const input = $('#input');
  const resting = input.dataset.placeholder || input.placeholder;
  if (!input.dataset.codePlaceholder) input.dataset.codePlaceholder = resting;
  const want = deskView ? 'Ask anything or start a task…' : input.dataset.codePlaceholder;
  if (input.placeholder === resting) input.placeholder = want;
  input.dataset.placeholder = want;
  placeStatusItems(deskView);
  renderDeskAccount();
  markPristine();
}

// ------------------------------------------------------------------ Desk's sidebar footer

// Desk has no status bar. What matters from it outside code (an update to install, prompts being
// skipped, plan limits) moves to the foot of the sidebar, under who you're signed in as, and goes
// back to the status bar in Code. The elements move rather than being copied, so their clicks and
// updates keep working.
const STATUS_ITEMS = ['status-update', 'status-perms', 'status-limit'];
function placeStatusItems(deskView) {
  const foot = $('#desk-account');
  const bar = $('#statusbar');
  if (!foot || !bar) return;
  let extras = $('.account-extras', foot);
  if (!extras) foot.append((extras = h('div', { class: 'account-extras' })));
  for (const id of STATUS_ITEMS) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (deskView) extras.append(el);
    else if (el.parentElement !== bar) bar.insertBefore(el, $('#status-index') || null);
  }
}

// Your Claude sign-in at the foot of Desk's sidebar, with Settings beside it.
function renderDeskAccount() {
  const foot = $('#desk-account');
  if (!foot) return;
  let row = $('.account-row', foot);
  if (!row) foot.prepend((row = h('div', { class: 'account-row' })));
  const s = typeof cliState !== 'undefined' ? cliState : null;
  const signedIn = !!(s && s.found && (s.auth ? s.auth.loggedIn : true));
  const email = s && s.auth && s.auth.email;
  const many = typeof acct !== 'undefined' && acct.accounts && acct.accounts.length > 1;
  const name = many ? accountName(acct.folderAccount) : email ? email.split('@')[0] : signedIn ? 'Claude Code' : 'Not signed in';
  const plan = !s ? 'Checking…' : !s.found ? 'Claude Code not installed' : !signedIn ? 'Click to sign in' : s.auth && s.auth.authMethod === 'claude.ai' ? 'Subscription' : s.auth && /api.?key/i.test(s.auth.authMethod || '') ? 'API key' : 'Signed in';
  row.replaceChildren(
    h(
      'button',
      { class: 'account-who', title: [email, s && s.version ? `Claude Code ${s.version.replace(/\s*\(Claude Code\)/, '')}` : ''].filter(Boolean).join('\n') || 'Accounts', onclick: () => (signedIn ? openSettings('accounts') : $('#status-cli').click()) },
      h('span', { class: `account-avatar${signedIn ? '' : ' off'}` }, (name || '?').trim().charAt(0).toUpperCase()),
      h('span', { class: 'account-text' }, h('span', { class: 'account-name' }, name), h('span', { class: 'account-plan' }, plan))
    ),
    h('button', { class: 'icon-btn account-settings', title: 'Settings', onclick: () => openSettings() }, '⚙')
  );
}

// A new chat in Desk opens with the box in the middle of the window, as Claude's app does; the
// first message moves it to the bottom.
function markPristine() {
  const chat = activeChat();
  $('#chat').classList.toggle('pristine', !!chat && !!$('.empty-chat', chat.el));
}

function deskGreeting(now = new Date()) {
  const hr = now.getHours();
  return hr < 5 ? 'Working late?' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
}

async function setView(view) {
  if ((state.settings.view || 'code') === view) return;
  state.settings = await desk.setSettings({ view });
  applyView();
  $('#input').focus();
}

function toggleView() {
  return setView(state.settings.view === 'desk' ? 'code' : 'desk');
}

// The top of Desk's chat list is the project you're in, with the others a click away (projects.js).
function renderDeskFolder() {
  renderProjectSwitcher();
  fillProjectHome();
}

// Ctrl/⌘+K in Desk (the menu's shortcut for editing a selection, which Desk has no editor for).
function searchChats() {
  $('#workbench').classList.remove('no-sidebar');
  const filter = $('#history-filter');
  filter.focus();
  filter.select();
}

function wireDeskView() {
  // On a phone the chats are a drawer: shut to start with, and shut again once you've picked one.
  const shut = () => narrowScreen.matches && $('#workbench').classList.add('no-sidebar');
  shut();
  // On a phone what you open covers the chat: this closes it and goes back.
  const back = h('button', { id: 'btn-phone-back', class: 'icon-btn', title: 'Back to the chat', onclick: () => state.activeTab && closeTab(state.activeTab) }, '‹ Chat');
  $('#btn-sidebar').after(back);
  narrowScreen.addEventListener('change', () => (shut(), applyView()));
  $('#sidebar').addEventListener('click', (e) => {
    if (e.target.closest('.history-row, #btn-new-chat-side, .project-row, .project-item')) setTimeout(shut, 0);
  });
  $('#workbench').addEventListener('click', (e) => {
    if (narrowScreen.matches && !$('#workbench').classList.contains('no-sidebar') && !e.target.closest('#sidebar')) shut();
  });
  for (const b of document.querySelectorAll('#view-switch button')) b.addEventListener('click', () => setView(b.dataset.view));
  // Searching your chats, as in Claude's app: type to filter, Escape clears.
  const filter = $('#history-filter');
  filter.addEventListener('input', () => loadHistory());
  filter.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      filter.value = '';
      loadHistory();
      $('#input').focus();
    } else if (e.key === 'Enter') {
      const first = document.querySelector('#history-list .history-row');
      if (first) first.click();
    }
  });
  $('#btn-desk-outputs').addEventListener('click', toggleDeskOutputs);
  $('#nav-files').addEventListener('click', openMadeLibrary);
  for (const b of document.querySelectorAll('#desk-nav [data-go]')) b.addEventListener('click', () => document.getElementById(b.dataset.go).click());
  $('.history-search .search-icon').addEventListener('click', () => filter.focus());
  // In Desk, where there's no editor to edit a selection in: Ctrl/⌘+K searches your chats, and
  // Escape closes the panel beside the chat (Claude's app does both).
  window.addEventListener(
    'keydown',
    (e) => {
      if (!document.body.classList.contains('desk') || $('#workbench').classList.contains('peek')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        searchChats();
      } else if (e.key === 'Escape' && !document.querySelector('.modal-backdrop, .popup:not(.hidden)') && document.activeElement !== filter) {
        const chat = activeChat();
        if (chat && chat.outputs && chat.outputs.size && !chat.outputsHidden) {
          chat.outputsHidden = true;
          renderDeskOutputs();
        }
      }
    },
    true
  );
  applyView();
}

// ------------------------------------------------------------------ what the chat made

// Desk's right-hand panel: every file the active chat has made or changed, newest first, with a
// preview of the one you pick. Documents show as their text, images as themselves.
const deskOut = { chat: null, rel: null, seq: 0 };
const TEXT_EXT = /\.(md|markdown|txt|csv|tsv|json|ya?ml|xml|log|js|ts|jsx|tsx|py|rb|go|rs|java|c|h|cpp|cs|php|sh|css|scss|sql|toml|ini)$/i;
const fileIcon = (rel) =>
  /\.(png|jpe?g|gif|webp|svg)$/i.test(rel) ? '🖼' : /\.(docx?|odt|rtf|pdf|md|txt)$/i.test(rel) ? '📄' : /\.(xlsx?|ods|csv|tsv)$/i.test(rel) ? '📊' : /\.(pptx?|odp)$/i.test(rel) ? '📽' : /\.html?$/i.test(rel) ? '🌐' : '📎';

function toggleDeskOutputs() {
  const chat = activeChat();
  if (!chat) return;
  chat.outputsHidden = !chat.outputsHidden;
  renderDeskOutputs();
}

// HTML, SVG and PDF show as themselves (a live page, the drawing, the document), like an artifact in
// Claude's app, in a sandboxed webview with no Node and no access to Switchdesk. Everything else
// shows as text. Each can flip to its text with "Code".
const LIVE_EXT = /\.(html?|svg|pdf)$/i;

function renderDeskOutputs() {
  const panel = $('#desk-outputs');
  if (!panel) return;
  const chat = activeChat();
  if (chat !== deskOut.chat) Object.assign(deskOut, { chat, rel: null, code: false });
  const list = chat && chat.outputs ? [...chat.outputs.values()].reverse() : [];
  const btn = $('#btn-desk-outputs');
  if (btn) {
    btn.classList.toggle('hidden', !list.length);
    btn.classList.toggle('active', list.length > 0 && !chat.outputsHidden);
    btn.textContent = `▤ ${list.length}`;
    btn.title = chat && chat.outputsHidden ? `Show the ${list.length} file${list.length === 1 ? '' : 's'} this chat made` : 'Hide the files this chat made (Esc)';
  }
  const show = list.length > 0 && !chat.outputsHidden;
  $('#workbench').classList.toggle('has-outputs', show);
  // The card of the file showing beside the chat is marked, as in Claude's app.
  if (chat) {
    if (!deskOut.rel || !chat.outputs.has(deskOut.rel)) deskOut.rel = list.length ? list[0].rel : null;
    for (const el of chat.el.querySelectorAll('.made-card')) el.classList.toggle('active', show && el.dataset.key === deskOut.rel);
  }
  if (!show) return panel.replaceChildren();
  const row = (c) => {
    const name = outName(c);
    const dir = outDir(c);
    const what = c.undone ? 'undone' : c.deleted ? 'deleted' : c.created ? 'new' : c.external ? 'saved' : 'changed';
    return h(
      'button',
      { class: `out-row${c.rel === deskOut.rel ? ' active' : ''}${c.undone || c.deleted ? ' gone' : ''}`, title: c.abs || c.rel, onclick: () => (Object.assign(deskOut, { rel: c.rel, code: false }), renderDeskOutputs()) },
      h('span', { class: 'out-icon' }, fileIcon(c.rel)),
      h('span', { class: 'out-name' }, name, dir ? h('span', { class: 'out-dir' }, dir) : null),
      h('span', { class: `out-what ${what}` }, what)
    );
  };
  const preview = h('div', { class: 'out-preview' }, h('div', { class: 'muted small' }, 'Loading…'));
  panel.replaceChildren(
    h('div', { class: 'out-head' }, h('b', {}, 'Made in this chat'), h('span', { class: 'muted small' }, String(list.length)), h('span', { class: 'spacer' }), h('button', { class: 'icon-btn out-close', title: 'Close (Esc)', onclick: toggleDeskOutputs }, '✕')),
    h('div', { class: 'out-list' }, ...list.map(row)),
    preview
  );
  showDeskPreview(preview, chat.outputs.get(deskOut.rel));
}

// A webview showing a file the agent made, kept apart from the Preview tab's (its own, in-memory session).
function liveView(url) {
  const v = document.createElement('webview');
  v.className = 'out-live';
  v.setAttribute('partition', 'desk-outputs');
  v.setAttribute('plugins', ''); // Chromium's PDF viewer
  v.setAttribute('src', url);
  return v;
}

async function showDeskPreview(el, c) {
  const seq = ++deskOut.seq;
  const gone = c.undone || c.deleted;
  const act = (label, fn, cls = 'btn small', title) => h('button', { class: cls, title: title || '', onclick: () => Promise.resolve(fn()).catch((e) => toast(String(e.message || e))) }, label);
  const ops = outOps(c);
  const live = !gone && LIVE_EXT.test(c.rel) ? await ops.url().catch(() => null) : null;
  if (seq !== deskOut.seq) return;
  let text = null;
  const actions = gone
    ? []
    : [
        live
          ? h(
              'div',
              { class: 'out-seg', role: 'group' },
              act('Preview', () => ((deskOut.code = false), renderDeskOutputs()), `seg-btn${deskOut.code ? '' : ' active'}`, 'Show it as it looks'),
              act(/\.pdf$/i.test(c.rel) ? 'Text' : 'Code', () => ((deskOut.code = true), renderDeskOutputs()), `seg-btn${deskOut.code ? ' active' : ''}`, 'Show its text')
            )
          : null,
        h('span', { class: 'spacer' }),
        act('Copy', () => (text != null ? navigator.clipboard.writeText(text).then(() => toast('Copied.')) : toast("There's no text to copy in this file.")), 'btn small', 'Copy its text'),
        !c.external && (TEXT_EXT.test(c.rel) || /\.(html?|svg)$/i.test(c.rel)) ? act('Edit', () => openFile(c.rel), 'btn small', 'Edit it beside the chat') : null,
        act('Show in folder', ops.reveal),
        act('Open', ops.open, 'btn small primary', 'Open it in its own app'),
      ].filter(Boolean);
  let body;
  if (gone) body = h('div', { class: 'muted small' }, c.undone ? 'You undid this change.' : c.missing ? "It's no longer where it was saved: it's been moved or deleted." : 'The agent deleted this file.');
  else if (live && !deskOut.code) {
    body = liveView(live);
    // Its text is still there to copy.
    ops.preview().then((r) => r && typeof r.text === 'string' && seq === deskOut.seq && (text = r.text), () => {});
  } else {
    const r = /\.(html?|svg)$/i.test(c.rel) && !c.external ? await desk.readFile(c.rel).then((x) => ({ kind: 'text', text: typeof x === 'string' ? x : (x && x.content) || '' })).catch(() => ops.preview()) : await ops.preview().catch((e) => ({ kind: 'error', error: String(e.message || e) }));
    if (seq !== deskOut.seq) return;
    if (r && typeof r.text === 'string') text = r.text;
    if (!r || r.kind === 'file') body = h('div', { class: 'muted small' }, "Switchdesk can't show this kind of file. Open it in its own app instead.");
    else if (r.kind === 'error') body = h('div', { class: 'muted small' }, r.error);
    else if (r.kind === 'image') body = h('img', { class: 'out-image', src: `data:${r.mediaType};base64,${r.data}`, alt: c.rel });
    else if (!/\.(html?|svg)$/i.test(c.rel) && /\.(md|markdown|docx?|odt|rtf|pdf|pptx?|odp)$/i.test(c.rel)) {
      body = h('div', { class: 'msg-text out-doc' });
      renderMarkdown(body, r.text + (r.truncated ? '\n\n…' : ''));
    } else body = h('pre', { class: 'out-text' }, r.text);
  }
  if (seq !== deskOut.seq) return;
  el.replaceChildren(
    h('div', { class: 'out-actions' }, h('span', { class: 'out-title', title: c.abs || c.rel }, outName(c))),
    actions.length ? h('div', { class: 'out-actions out-tools' }, ...actions) : '',
    h('div', { class: `out-body${body.tagName === 'WEBVIEW' ? ' live' : ''}` }, body)
  );
}

// ------------------------------------------------------------------ files as cards in the chat

// A file the agent made shows as a card under its reply, like an artifact in Claude's app: what it
// is, where it went, a click to see it beside the chat, Open and Show in folder. That covers files
// saved anywhere (a PDF exported to Documents, found by main.js from the paths in the agent's
// commands and reply) and documents it made in the folder. Code it edits stays in the changes card.
const CODE_EXT = /\.(js|mjs|cjs|ts|mts|jsx|tsx|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|ps1|bat|cmd|css|scss|less|sass|sql|toml|ini|cfg|conf|lock|vue|svelte|astro|json|jsonc|ya?ml|xml|env|gradle|mk|cmake|dart|lua|pl|r|scala|ex|exs|erl|hs|clj|tf|proto|graphql|gitignore|dockerignore|editorconfig|map)$/i;
const sep = (p) => (/^[A-Za-z]:\\/.test(p) || (p.includes('\\') && !p.includes('/')) ? '\\' : '/');
const outName = (c) => c.name || String(c.abs || c.rel).split(/[\\/]/).pop();
function outDir(c) {
  if (!c.external) return c.rel.includes('/') ? c.rel.slice(0, c.rel.lastIndexOf('/')) : '';
  return c.where || shortDir(c.abs);
}
// Where a file outside the folder is (main.js shortens it with your home as ~; this is the fallback).
function shortDir(abs) {
  const parts = String(abs).split(/[\\/]/).slice(0, -1);
  return parts.length > 4 ? ['…', ...parts.slice(-3)].join(sep(abs)) : parts.join(sep(abs));
}
// The panel's file operations, for a file in the folder or one saved anywhere else.
function outOps(c) {
  if (c.external)
    return { url: () => desk.made.url(c.abs), preview: () => desk.made.preview(c.abs), reveal: () => desk.made.reveal(c.abs), open: () => desk.made.open(c.abs) };
  return { url: () => desk.fileUrl(c.rel), preview: () => desk.previewFile(c.rel), reveal: () => desk.revealFile(c.rel), open: () => desk.openFileDefault(c.rel) };
}

// What a card calls the file: its kind, from its name.
const KINDS = [
  [/\.pdf$/i, 'PDF', 'pdf'],
  [/\.(docx?|odt|rtf|pages)$/i, 'Document', 'doc'],
  [/\.(xlsx?|ods|numbers)$/i, 'Spreadsheet', 'sheet'],
  [/\.(csv|tsv)$/i, 'Table', 'sheet'],
  [/\.(pptx?|odp|key)$/i, 'Presentation', 'deck'],
  [/\.(png|jpe?g|gif|webp|bmp|heic|ico)$/i, 'Image', 'image'],
  [/\.svg$/i, 'Drawing', 'image'],
  [/\.html?$/i, 'Web page', 'web'],
  [/\.(md|markdown)$/i, 'Markdown', 'text'],
  [/\.txt$/i, 'Text', 'text'],
  [/\.(mp4|mov|webm|mkv|avi)$/i, 'Video', 'media'],
  [/\.(mp3|wav|m4a|ogg|flac)$/i, 'Audio', 'media'],
  [/\.(zip|7z|rar|tar|gz)$/i, 'Archive', 'other'],
];
function kindOf(name) {
  const k = KINDS.find(([re]) => re.test(name));
  if (k) return { label: k[1], cls: k[2] };
  const ext = (/\.([A-Za-z0-9]+)$/.exec(name) || [])[1];
  return { label: CODE_EXT.test(name) ? 'Code' : ext ? ext.toUpperCase() + ' file' : 'File', cls: CODE_EXT.test(name) ? 'code' : 'other' };
}
const extTag = (name) => ((/\.([A-Za-z0-9]{1,5})$/.exec(name) || [])[1] || '').toUpperCase();

// A file is worth a card when it's made for reading or sending, not code being worked on.
const cardWorthy = (c) => !c.deleted && !c.undone && !c.worktree && (c.external || !CODE_EXT.test(c.rel));

// Puts a file the agent made into the chat's list (the panel), keyed by its path in the folder or,
// outside it, its full path.
function addMade(chat, f) {
  const key = f.rel || f.abs;
  const c = { rel: key, abs: f.abs, name: f.name || String(f.abs).split(/[\\/]/).pop(), where: f.where, external: !f.rel, made: true, created: !!f.created, mentioned: !!f.mentioned, deleted: f.exists === false, missing: f.exists === false, at: f.at || Date.now() };
  chat.outputs.delete(key);
  chat.outputs.set(key, c);
  return c;
}

// The end of a turn (chat.js): its files as cards under the reply, the paths in the reply made
// clickable, and the list kept for later.
function noteMade(chat, changes, found) {
  const cards = [];
  for (const f of found || []) {
    const c = addMade(chat, f);
    if (cardWorthy(c)) cards.push(c);
  }
  for (const c of changes || []) if (cardWorthy(c)) cards.push(Object.assign(c, { abs: c.abs || c.path }));
  if (!cards.length) return;
  // The ones the reply names first (the PDF it says it saved), then the rest as they came.
  cards.sort((a, b) => !!b.mentioned - !!a.mentioned);
  if (found && found.length) {
    // Something new to show: the panel comes back if you'd closed it, with the newest file.
    chat.outputsHidden = false;
    if (deskOut.chat === chat) deskOut.rel = null;
    renderDeskOutputs();
  }
  placeCards(chat, madeCards(chat, cards));
  linkMadePaths(chat);
  rememberMade(chat, cards);
}

function rememberMade(chat, cards) {
  const files = cards.filter((c) => c.abs).map((c) => ({ abs: c.abs }));
  if (!files.length) return;
  // A brand-new chat gets its id with its first reply; the list waits for it.
  const save = () => chat.sessionId && desk.made.remember(chat.sessionId, { chat: chat.title, agent: chat.agent }, files).catch(() => {});
  if (chat.sessionId) save();
  else setTimeout(save, 1500);
}

// Cards go above the turn's foot (its time, Copy and Retry), as part of the reply.
function placeCards(chat, el) {
  let foot = null;
  for (let n = chat.el.lastElementChild; n && !n.classList.contains('msg-user'); n = n.previousElementSibling)
    if (n.classList.contains('turn-foot')) {
      foot = n;
      break;
    }
  if (foot) chat.el.insertBefore(el, foot);
  else chat.el.append(el);
  scrollChat(chat);
}

function madeCards(chat, list, { title } = {}) {
  const SHOW = 4;
  const wrap = h('div', { class: 'made-cards' });
  if (title) wrap.append(h('div', { class: 'made-title' }, title));
  const grid = h('div', { class: 'made-grid' });
  const card = (c) => {
    const name = outName(c);
    const k = kindOf(name);
    const where = outDir(c);
    const stop = (fn) => (e) => (e.stopPropagation(), Promise.resolve(fn()).catch((err) => toast(String(err.message || err))));
    const ops = outOps(c);
    return h(
      'div',
      { class: `made-card kind-${k.cls}${c.deleted ? ' gone' : ''}`, 'data-key': c.rel, role: 'button', tabindex: '0', title: `${c.abs || c.rel}\nClick to see it beside the chat`, onclick: () => showMade(chat, c), onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), showMade(chat, c)) },
      h('span', { class: 'made-icon' }, fileGlyph(), h('span', { class: 'made-ext' }, extTag(name))),
      h('span', { class: 'made-text' }, h('span', { class: 'made-name' }, name), h('span', { class: 'made-sub' }, [k.label, where].filter(Boolean).join(' · '))),
      h(
        'span',
        { class: 'made-acts' },
        h('button', { class: 'made-act', title: 'Show in folder', onclick: stop(ops.reveal) }, folderGlyph()),
        h('button', { class: 'made-act open', title: 'Open it in its own app', onclick: stop(ops.open) }, 'Open')
      )
    );
  };
  const live = list.filter((c) => !c.deleted);
  grid.append(...live.slice(0, SHOW).map(card));
  wrap.append(grid);
  if (live.length > SHOW) wrap.append(h('button', { class: 'made-more', onclick: () => ((chat.outputsHidden = false), (deskOut.rel = null), renderDeskOutputs()) }, `Show all ${live.length} files`));
  return wrap;
}

const svg = (d, size = 18) => h('span', { class: 'glyph', html: `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>` });
const fileGlyph = () => svg('M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5', 26);
const folderGlyph = () => svg('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 16);

// A card or a path in a reply: in Desk, the file beside the chat; in Code, in an editor tab when it's
// in the folder and readable there, or in its own app.
function showMade(chat, c) {
  if (document.body.classList.contains('desk')) {
    if (!chat.outputs.has(c.rel)) chat.outputs.set(c.rel, c);
    chat.outputsHidden = false;
    deskOut.chat = chat;
    deskOut.rel = c.rel;
    deskOut.code = false;
    return renderDeskOutputs();
  }
  if (!c.external && (TEXT_EXT.test(c.rel) || /\.(html?|svg)$/i.test(c.rel))) return openFile(c.rel);
  outOps(c).open().catch((e) => toast(String(e.message || e)));
}

// A path the agent wrote in its reply ("It's saved at C:\…\deck.pdf") opens the file it names.
const samePath = (a, b) => a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
function linkMadePaths(chat) {
  const files = [...chat.outputs.values()].filter((c) => !c.deleted && !c.undone);
  if (!files.length) return;
  for (const code of chat.el.querySelectorAll('.msg-text code:not(.made-link)')) {
    if (code.closest('pre')) continue;
    const t = code.textContent.trim();
    if (t.length < 3) continue;
    const c = files.find((f) => (f.abs && samePath(t, f.abs)) || samePath(t, f.rel));
    if (!c) continue;
    code.classList.add('made-link');
    code.title = 'Show this file';
    code.addEventListener('click', () => showMade(chat, c));
  }
}

// A past chat, opened again: what it made goes back in the panel and shows as cards at the end.
async function restoreMade(chat, sessionId) {
  const list = await desk.made.forSession(sessionId).catch(() => []);
  if (!list.length || chat.sessionId !== sessionId) return;
  const cards = [...list].reverse().map((f) => addMade(chat, { ...f, rel: toRelIn(f.abs) }));
  renderDeskOutputs();
  const live = cards.filter((c) => !c.deleted);
  if (live.length) placeCards(chat, madeCards(chat, [...live].reverse(), { title: 'Made in this chat' }));
  linkMadePaths(chat);
}

// A file's path in the open folder, or null when it's outside it.
function toRelIn(abs) {
  if (!state.folder || !abs) return null;
  const p = abs.replace(/\\/g, '/');
  const root = state.folder.root.replace(/\\/g, '/');
  return p.startsWith(root + '/') ? p.slice(root.length + 1) : null;
}

// ------------------------------------------------------------------ everything made, to find later

// Desk's Files: everything agents made in this project's chats, newest first, to search, open and
// go back to the chat that made it.
async function openMadeLibrary() {
  const input = h('input', { class: 'big', placeholder: 'Search files made in this project…', spellcheck: 'false' });
  const results = h('div', { class: 'results made-lib' }, h('div', { class: 'muted small', style: 'padding:12px' }, 'Loading…'));
  let close = () => {};
  const items = await desk.made.forFolder().catch(() => []);
  const day = (t) => {
    const d = new Date(t);
    const today = new Date();
    const diff = Math.floor((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
    return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : diff < 7 ? 'Previous 7 days' : diff < 30 ? 'Previous 30 days' : 'Older';
  };
  const row = (x) => {
    const c = { rel: x.abs, abs: x.abs, name: x.name, external: true, deleted: !x.exists };
    const k = kindOf(x.name);
    const act = (label, title, fn, cls = 'made-act') => h('button', { class: cls, title, onclick: (e) => (e.stopPropagation(), Promise.resolve(fn()).catch((err) => toast(String(err.message || err)))) }, label);
    return h(
      'div',
      { class: `made-lib-row kind-${k.cls}${x.exists ? '' : ' gone'}`, title: x.exists ? `${x.abs}\nClick to open it` : `${x.abs}\nIt's been moved or deleted`, onclick: () => x.exists && desk.made.open(x.abs).catch((e) => toast(String(e.message || e))) },
      h('span', { class: 'made-icon small' }, fileGlyph(), h('span', { class: 'made-ext' }, extTag(x.name))),
      h('span', { class: 'made-text' }, h('span', { class: 'made-name' }, x.name), h('span', { class: 'made-sub' }, [x.exists ? x.where || shortDir(x.abs) : 'Moved or deleted', x.chat ? `from “${x.chat}”` : ''].filter(Boolean).join(' · '))),
      h('span', { class: 'made-when' }, new Date(x.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })),
      h(
        'span',
        { class: 'made-acts' },
        x.session ? act('Chat', 'Go to the chat that made it', () => (close(), goToChat(x))) : null,
        x.exists ? act(folderGlyph(), 'Show in folder', () => desk.made.reveal(x.abs)) : null,
        x.exists ? act('Open', 'Open it in its own app', () => desk.made.open(x.abs), 'made-act open') : null
      )
    );
  };
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const shown = items.filter((x) => !q || x.name.toLowerCase().includes(q) || (x.chat || '').toLowerCase().includes(q) || x.abs.toLowerCase().includes(q));
    const out = [];
    let group = null;
    for (const x of shown.slice(0, 400)) {
      const g = day(x.at);
      if (g !== group) out.push(h('div', { class: 'history-group' }, (group = g)));
      out.push(row(x));
    }
    if (!shown.length) out.push(h('div', { class: 'muted small', style: 'padding:14px' }, items.length ? `Nothing made matches "${input.value.trim()}".` : 'Nothing made yet. Files agents make for you in this project show here, and as cards in the chat that made them.'));
    results.replaceChildren(...out);
  };
  input.addEventListener('input', render);
  render();
  close = modal([h('div', { class: 'made-lib-head' }, h('b', {}, 'Files'), h('span', { class: 'muted small' }, `${items.length} made in this project`)), input, results]);
  input.focus();
}

// The chat a file came from: open it if it's in a tab, otherwise from its history.
function goToChat(x) {
  const open = chats.find((c) => c.sessionId === x.session);
  if (open) return switchChat(open.id);
  return openSession({ id: x.session, title: x.chat, agent: x.agent && x.agent !== 'claude' ? x.agent : undefined });
}

// Files an agent made during a turn, wherever it saved them: the files its edit tools wrote, and the
// paths it names in its commands and its reply (a PDF it exported to Documents, say). Switchdesk's
// snapshots only see the open folder; this finds the rest, so Desk can show each one as a card in
// the chat, like an artifact in Claude's app, and keep a list of everything made to find it later.
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');

const MAX_PATH = 400;
const SLACK_MS = 2000; // file systems round modified times; a file saved as the turn started still counts
const FORBIDDEN = /[\r\n"`<>|*?]/; // can't be in a path (or ends one: a closing quote or backtick)

// Every way a path could end inside `text` from `start`: each place a file extension ends. The
// longest one that exists wins, so "C:\Users\Will.Smith\deck v2.pdf" isn't cut at "Will.Smith".
function endings(text, start) {
  const out = [];
  const re = /\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])/g;
  let stop = text.length;
  for (let i = start; i < text.length && i - start < MAX_PATH; i++)
    if (FORBIDDEN.test(text[i])) {
      stop = i;
      break;
    }
  const span = text.slice(start, Math.min(stop, start + MAX_PATH));
  let m;
  while ((m = re.exec(span))) out.push(text.slice(start, start + m.index + m[0].length));
  return out.reverse(); // longest first
}

// Candidate paths in some text: absolute ones (C:\…, C:/…, /…, ~/…, file:///…), each with its possible
// endings. Relative names are left alone (the edit tools' own targets cover files made in the folder).
function findPaths(text, { win = process.platform === 'win32' } = {}) {
  if (!text || typeof text !== 'string') return [];
  const found = [];
  const starts = /(?:file:\/\/\/?)|(?:[A-Za-z]:[\\/])|(?:~[\\/])|(?:\/(?=[^\s/]))/g;
  let m;
  while ((m = starts.exec(text))) {
    const at = m.index;
    const before = at ? text[at - 1] : ' ';
    // A slash only starts a path at the start of a word ("and/or" isn't one), and a drive letter
    // isn't the end of a word ("ABC:/").
    if (/[A-Za-z0-9_.\-:]/.test(before) && !m[0].startsWith('file:')) continue;
    if (m[0].startsWith('/') && /[A-Za-z]:$/.test(text.slice(Math.max(0, at - 2), at))) continue;
    const options = [];
    for (let p of endings(text, at)) {
      if (p.startsWith('file:')) {
        try {
          p = fileURLToPath(p.startsWith('file:///') ? p : p.replace('file://', 'file:///'));
        } catch {
          continue;
        }
      }
      // Git Bash on Windows writes C:\Users as /c/Users.
      if (win && /^\/[A-Za-z]\//.test(p)) p = `${p[1].toUpperCase()}:\\${p.slice(3).replace(/\//g, '\\')}`;
      options.push(p);
    }
    if (options.length) found.push(options);
    if (m[0].startsWith('file:')) starts.lastIndex = at + m[0].length; // the path in the URL isn't a second find
  }
  return found;
}

// What the agent did in a turn, gathered from the events it sends: its edit tools' files, its
// commands and the text of its replies.
function collector() {
  const acc = { tools: new Set(), commands: [], texts: [], streamed: '' };
  acc.add = (ev) => {
    // Other agents' replies only arrive streamed (agent-events.js); Claude's come both ways.
    if (ev && ev.type === 'stream_event' && !ev.parent_tool_use_id) {
      const e = ev.event || {};
      if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'text_delta' && typeof e.delta.text === 'string') acc.streamed += e.delta.text;
      else if (e.type === 'content_block_stop' && acc.streamed) (acc.texts.push(acc.streamed), (acc.streamed = ''));
      return;
    }
    if (!ev || ev.type !== 'assistant' || !ev.message || !Array.isArray(ev.message.content)) return;
    for (const b of ev.message.content) {
      if (b.type === 'text' && typeof b.text === 'string' && !ev.parent_tool_use_id) acc.texts.push(b.text);
      else if (b.type === 'tool_use' && b.input && typeof b.input === 'object') {
        // The edit tools' files (Read's are only read). Other agents name theirs path.
        const target = /^(write|edit|multiedit|notebookedit|create|str_replace)/i.test(b.name || '') ? b.input.file_path || b.input.notebook_path || b.input.path : null;
        if (typeof target === 'string') acc.tools.add(target);
        if (typeof b.input.command === 'string') acc.commands.push(b.input.command);
      }
    }
  };
  return acc;
}

const under = (dir, p) => {
  if (!dir) return false;
  const rel = path.relative(dir, p);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};
// Where a file is, short enough to read on a card: ~ for your home, and only the last few folders.
function shortDir(abs, home = os.homedir()) {
  let dir = path.dirname(abs);
  if (home && (dir === home || under(home, dir))) dir = '~' + dir.slice(home.length);
  const parts = dir.split(/[\\/]/).filter(Boolean);
  const s = dir.includes('\\') ? '\\' : '/';
  if (parts.length > 4) return ['…', ...parts.slice(-3)].join(s);
  return dir;
}
const expand = (p, home) => (/^~[\\/]/.test(p) ? path.join(home, p.slice(2)) : p);

// Places a file isn't "made for you" even when it changed: tools' own state and dependencies.
function ignored(abs, home) {
  const parts = abs.split(/[\\/]+/);
  if (parts.some((x) => x === 'node_modules' || x === '.git' || x === '__pycache__')) return true;
  return under(path.join(home, '.claude'), abs) || under(path.join(home, '.switchdesk'), abs) || under(path.join(home, '.codex'), abs);
}

// The files from a turn that exist and changed since it started. Scratch files in the temp folder
// only count when the reply names them (an agent's working files for a deck aren't the deck).
async function resolveMade(acc, { since, cwd, home = os.homedir(), tmp = os.tmpdir(), win = process.platform === 'win32', max = 30 } = {}) {
  // The temp folder (unless your home is in it, as when testing).
  const scratch = (abs) => under(tmp, abs) && !(under(tmp, home) && under(home, abs));
  const out = new Map(); // abs -> the file
  const checked = new Set();
  const check = async (abs, mentioned) => {
    if (out.has(abs)) {
      if (mentioned) out.get(abs).mentioned = true;
      return true;
    }
    if (checked.has(abs)) return false;
    checked.add(abs);
    if (ignored(abs, home) || (!mentioned && scratch(abs))) return (checked.delete(abs), false); // named later in the reply, it counts
    let st;
    try {
      st = await fsp.stat(abs);
    } catch {
      return false;
    }
    if (!st.isFile() || st.mtimeMs < since - SLACK_MS) return false;
    const born = st.birthtimeMs && st.birthtimeMs > 0 ? st.birthtimeMs : st.ctimeMs;
    out.set(abs, { abs, name: path.basename(abs), where: shortDir(abs, home), size: st.size, mtime: Math.round(st.mtimeMs), created: born >= since - SLACK_MS, mentioned });
    return true;
  };
  const absOf = (p) => {
    if (typeof p !== 'string' || !p.trim()) return null;
    let abs = expand(p.trim(), home);
    if (!path.isAbsolute(abs)) {
      if (!cwd) return null;
      abs = path.resolve(cwd, abs);
    }
    return path.normalize(abs);
  };
  for (const t of acc.tools) {
    const abs = absOf(t);
    if (abs) await check(abs, false);
  }
  // Each path in the text: its longest ending that's a file made this turn.
  const groups = [];
  for (const t of [...acc.texts, acc.streamed]) for (const g of findPaths(t, { win })) groups.push({ g, mentioned: true });
  for (const c of acc.commands) for (const g of findPaths(c, { win })) groups.push({ g, mentioned: false });
  for (const { g, mentioned } of groups) {
    if (out.size >= max) break;
    for (const p of g) {
      const abs = absOf(p);
      if (abs && path.isAbsolute(p.replace(/^~[\\/]/, '/')) && (await check(abs, mentioned))) break;
    }
  }
  return [...out.values()].slice(0, max);
}

// ---------- the list of everything made, kept between runs

const KEEP = 3000;

class MadeStore {
  constructor(file) {
    this.file = file;
    this.items = null; // [{ abs, name, session, chat, folder, at }] oldest first
    this.known = new Set(); // paths Switchdesk will show (made by an agent, so not any file at all)
    this.timer = null;
  }

  load() {
    if (this.items) return this.items;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.items = Array.isArray(data.items) ? data.items.filter((x) => x && typeof x.abs === 'string') : [];
    } catch {
      this.items = [];
    }
    for (const x of this.items) this.known.add(x.abs);
    return this.items;
  }

  allow(abs) {
    this.load();
    this.known.add(path.normalize(abs));
  }

  isKnown(abs) {
    this.load();
    return typeof abs === 'string' && this.known.has(path.normalize(abs));
  }

  // A chat's files, once it has an id to find them by. The latest save of a file replaces the earlier.
  // Only files an agent was seen making (allow) are kept.
  remember({ session, chat, agent, folder, files }) {
    this.load();
    if (!session || !Array.isArray(files)) return;
    const now = Date.now();
    for (const f of files) {
      if (!f || !this.isKnown(f.abs)) continue;
      const abs = path.normalize(f.abs);
      this.items = this.items.filter((x) => !(x.abs === abs && x.session === session));
      this.items.push({ abs, name: path.basename(abs), session, chat: String(chat || '').slice(0, 120), agent: typeof agent === 'string' ? agent : 'claude', folder: folder || '', at: f.at || now });
    }
    if (this.items.length > KEEP) this.items = this.items.slice(-KEEP);
    this.save();
  }

  retitle(session, chat) {
    this.load();
    let changed = false;
    for (const x of this.items) if (x.session === session && x.chat !== chat) (x.chat = chat), (changed = true);
    if (changed) this.save();
  }

  async list(filter) {
    this.load();
    const rows = this.items.filter(filter).reverse();
    return Promise.all(rows.map(async (x) => ({ ...x, where: shortDir(x.abs), exists: await fsp.stat(x.abs).then((s) => s.isFile(), () => false) })));
  }

  forSession(session) {
    return this.list((x) => x.session === session);
  }

  forFolder(folder) {
    return this.list((x) => (x.folder || '') === (folder || ''));
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveNow(), 300);
  }

  saveNow() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ items: this.items || [] }));
    } catch (e) {
      console.error('saving the made-files list failed', e);
    }
  }
}

module.exports = { findPaths, collector, resolveMade, shortDir, MadeStore };

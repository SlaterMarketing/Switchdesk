// Switchdesk Host: Switchdesk's chats, run headless on a server, so they keep going when your
// computer is off. Each chat is a long-lived Claude Code process owned by the host (session.js, the
// same one the app uses), with Switchdesk's permission rules (permissions.js) answering prompts in
// code. What the rules don't answer waits in the chat's list of asks until you answer it, from the
// phone page (phone.js, served by the host) or from Switchdesk on your computer, whichever is first.
//
// Everything a chat says is kept in <dataDir>/chats/<id>.jsonl, so a phone or a computer that
// connects later sees the whole conversation, and a restarted host picks chats up where they were
// (Claude resumes them by session id on their next message).
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');
const { ChatSession } = require('../session');
const permissions = require('../permissions');
const attribution = require('../attribution');

const MAX_MESSAGES = 400; // kept in memory per chat; the file has all of them
const IDLE_MS = 30 * 60e3; // a chat with nothing to do lets its process go after this

// What the host runs with unless its settings say otherwise. Commands, edits and web are fine on a
// box made for this; the always-ask list still asks, and the deny list is never run.
const SERVER_PERMISSIONS = {
  commands: true,
  edits: true,
  web: true,
  // Tools Switchdesk's rules don't know (browser and other MCP tools): yes, on the server.
  otherTools: true,
  ask: permissions.ASK_DEFAULTS,
  deny: ['ssh', 'scp', 'docker', 'kubectl'],
};

const textOf = (content) => (typeof content === 'string' ? content : (content || []).map((b) => (b.type === 'text' ? b.text : '')).join(''));
const short = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

// A tool call in a line, for the chat's activity.
function toolLine(name, input = {}) {
  if (permissions.SHELL_TOOLS.has(name)) return `Ran \`${short(input.command || '', 160)}\``;
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(name)) return `Edited ${input.file_path || input.notebook_path || 'a file'}`;
  if (/^(Read|NotebookRead)$/.test(name)) return `Read ${input.file_path || input.notebook_path || 'a file'}`;
  if (/^(Grep|Glob|LS)$/.test(name)) return `Searched for ${short(input.pattern || input.path || '', 80)}`;
  if (name === 'WebFetch') return `Opened ${input.url || 'a page'}`;
  if (name === 'WebSearch') return `Searched the web for ${short(input.query || '', 80)}`;
  if (name === 'TodoWrite' || name === 'ToolSearch' || name === 'AskUserQuestion' || name === 'ExitPlanMode') return '';
  if (name === 'Agent' || name === 'Task') return `Started a helper: ${short(input.description || '', 80)}`;
  return `Used ${name.replace(/^mcp__/, '').replace(/__/g, ' → ')}`;
}

// What a permission request looks like on a card: a title, the detail, and the buttons.
function askCard(req) {
  const { toolName, input = {} } = req;
  if (toolName === 'AskUserQuestion') {
    const qs = Array.isArray(input.questions) ? input.questions : [];
    const first = qs[0] || {};
    return {
      title: qs.length > 1 ? `${qs.length} questions for you` : first.question || 'A question for you',
      detail: qs.length > 1 ? qs.map((q) => `• ${q.question}`).join('\n') : (first.options || []).map((o) => `${o.label}${o.description ? `: ${o.description}` : ''}`).join('\n'),
      choices: qs.length === 1 ? (first.options || []).slice(0, 6).map((o, i) => ({ id: `opt:${i}`, label: o.label })) : [],
      text: true,
    };
  }
  if (toolName === 'ExitPlanMode') return { title: 'Build this plan?', detail: short(input.plan || '', 6000), choices: [{ id: 'allow', label: 'Build it' }, { id: 'deny', label: 'Keep planning' }], text: true };
  const detail = permissions.SHELL_TOOLS.has(toolName) ? input.command || '' : input.file_path || input.notebook_path || input.url || JSON.stringify(input, null, 2).slice(0, 1500);
  const title = req.askRule ? `Allow this? It matches your always-ask rule "${req.askRule}"` : permissions.SHELL_TOOLS.has(toolName) ? 'Run this command?' : `Allow ${toolName.replace(/^mcp__/, '').replace(/__/g, ' → ')}?`;
  return { title, detail, choices: [{ id: 'allow', label: 'Allow' }, { id: 'deny', label: 'Deny' }], text: true };
}

class Host extends EventEmitter {
  // dataDir: where chats are kept. projectsDir: where projects live (each folder in it is one).
  // home: the folder a chat with no project works in. claudeBin: the CLI. name: shown as the computer.
  constructor({ dataDir, projectsDir, home, claudeBin, name, settings = {}, sessionClass = ChatSession, notify = () => {} }) {
    super();
    Object.assign(this, { dataDir, projectsDir, home: home || projectsDir, claudeBin, name: name || 'Server', sessionClass, notify });
    this.settings = { mode: 'agent', ...settings, permissions: { ...SERVER_PERMISSIONS, ...(settings.permissions || {}) } };
    this.chats = new Map();
    fs.mkdirSync(path.join(dataDir, 'chats'), { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });
    this.load();
  }

  // ---------------------------------------------------------------- keeping chats
  metaFile() {
    return path.join(this.dataDir, 'chats.json');
  }

  load() {
    let list = [];
    try {
      list = JSON.parse(fs.readFileSync(this.metaFile(), 'utf8'));
    } catch {
      /* first run */
    }
    for (const meta of list) {
      const chat = this.blank(meta);
      try {
        const lines = fs.readFileSync(this.logFile(chat.id), 'utf8').split('\n').filter(Boolean);
        chat.messages = lines.slice(-MAX_MESSAGES).map((l) => JSON.parse(l));
      } catch {
        /* no messages yet */
      }
      this.chats.set(chat.id, chat);
    }
  }

  save() {
    const list = [...this.chats.values()].map((c) => ({ id: c.id, title: c.title, workspace: c.workspace, cwd: c.cwd, sessionId: c.sessionId, created: c.created, updated: c.updated, mode: c.mode, model: c.model }));
    const tmp = `${this.metaFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
    fs.renameSync(tmp, this.metaFile());
  }

  logFile(id) {
    return path.join(this.dataDir, 'chats', `${id}.jsonl`);
  }

  blank(meta) {
    return { mode: this.settings.mode, ...meta, session: null, busy: false, asks: new Map(), messages: [], idle: null, starting: null };
  }

  record(chat, msg) {
    const m = { at: Date.now(), ...msg };
    chat.messages.push(m);
    if (chat.messages.length > MAX_MESSAGES) chat.messages.splice(0, chat.messages.length - MAX_MESSAGES);
    chat.updated = m.at;
    fs.appendFileSync(this.logFile(chat.id), JSON.stringify(m) + '\n');
    this.emit('change', chat.id);
  }

  // ---------------------------------------------------------------- projects
  workspaces() {
    let dirs = [];
    try {
      dirs = fs
        .readdirSync(this.projectsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b));
    } catch {
      /* none */
    }
    return [{ id: 'home', name: 'Home', dir: this.home }, ...dirs.map((d) => ({ id: `p:${d}`, name: d, dir: path.join(this.projectsDir, d) }))];
  }

  workspaceOf(id) {
    return this.workspaces().find((w) => w.id === id) || this.workspaces()[0];
  }

  // ---------------------------------------------------------------- running a chat
  async ensureSession(chat) {
    if (chat.session && chat.session.alive) return chat.session;
    if (chat.starting) return chat.starting;
    chat.starting = (async () => {
      const ws = this.workspaceOf(chat.workspace);
      fs.mkdirSync(chat.cwd || ws.dir, { recursive: true });
      const session = new this.sessionClass({
        bin: this.claudeBin,
        cwd: chat.cwd || ws.dir,
        sessionId: chat.sessionId,
        model: chat.model,
        mode: chat.mode,
        askRules: permissions.claudeAskRules(this.settings),
        // Agents don't credit themselves in commits and PRs unless settings.json says agentCredit: true.
        cliSettings: { ...attribution.claudeSettings(this.settings), ...(this.settings.cliSettings || {}) },
        onEvent: (ev) => this.onEvent(chat, ev),
        onPermission: (req) => this.onPermission(chat, req),
        onExit: ({ code, stderr }) => this.onExit(chat, session, code, stderr),
      });
      await session.start();
      chat.session = session;
      return session;
    })();
    try {
      return await chat.starting;
    } finally {
      chat.starting = null;
    }
  }

  onEvent(chat, ev) {
    if (ev.session_id && ev.session_id !== chat.sessionId) {
      chat.sessionId = ev.session_id;
      this.save();
    }
    // Only the chat's own messages; a helper's (parent_tool_use_id) show as the helper's line.
    if (ev.type === 'assistant' && !ev.parent_tool_use_id) {
      for (const b of (ev.message && ev.message.content) || []) {
        if (b.type === 'text' && b.text.trim()) this.record(chat, { role: 'agent', text: b.text.trim() });
        else if (b.type === 'tool_use') {
          const line = toolLine(b.name, b.input);
          if (line) this.record(chat, { role: 'tool', text: line });
        }
      }
    } else if (ev.type === 'result') {
      chat.busy = false;
      if (ev.is_error) this.record(chat, { role: 'notice', text: `Stopped with an error: ${short(ev.result || ev.subtype || 'unknown', 500)}` });
      this.emit('change', chat.id);
      if (!chat.asks.size) this.notify({ kind: 'done', chat: this.summary(chat), text: this.lastAgentText(chat) });
      this.armIdle(chat);
    } else if (ev.type === 'system' && ev.subtype === 'init') {
      chat.busy = true;
      this.emit('change', chat.id);
    }
  }

  onPermission(chat, req) {
    const ws = this.workspaceOf(chat.workspace);
    const inWorkspace = (f) => {
      const abs = path.resolve(chat.cwd || ws.dir, f);
      return [this.projectsDir, this.home, chat.cwd || ws.dir].some((root) => abs === root || abs.startsWith(root + path.sep));
    };
    const auto = permissions.decide(this.settings, req, { mode: chat.mode, inWorkspace, autoApprove: false });
    if (auto && auto.behavior === 'allow') return { behavior: 'allow', updatedInput: req.input };
    if (auto && auto.behavior === 'deny') {
      if (auto.rule) this.record(chat, { role: 'notice', text: `Blocked: it matches the rule "${auto.rule}".` });
      return { behavior: 'deny', message: auto.message };
    }
    const askRule = auto && auto.behavior === 'ask' ? auto.rule : undefined;
    const question = req.toolName === 'AskUserQuestion' || req.toolName === 'ExitPlanMode';
    // Anything else the rules don't know about is fine on the server, unless they say ask.
    if (!askRule && !question && this.settings.permissions.otherTools) return { behavior: 'allow', updatedInput: req.input };
    return new Promise((resolve) => {
      const id = crypto.randomBytes(6).toString('hex');
      const card = askCard({ ...req, askRule });
      chat.asks.set(id, { id, req, card, resolve, at: Date.now() });
      clearTimeout(chat.idle);
      this.emit('change', chat.id);
      this.notify({ kind: 'waiting', chat: this.summary(chat), text: `${card.title}${card.detail ? `\n${short(card.detail, 300)}` : ''}` });
    });
  }

  onExit(chat, session, code, stderr) {
    if (chat.session !== session) return;
    chat.session = null;
    const wasBusy = chat.busy;
    chat.busy = false;
    for (const a of chat.asks.values()) a.resolve({ behavior: 'deny', message: 'Claude Code stopped.' });
    chat.asks.clear();
    if (wasBusy && !chat.disposing) this.record(chat, { role: 'notice', text: `Claude Code stopped${code ? ` (${code})` : ''}. ${short(String(stderr || '').trim().split('\n').pop() || '', 300)}`.trim() });
    chat.disposing = false;
    this.emit('change', chat.id);
  }

  armIdle(chat) {
    clearTimeout(chat.idle);
    chat.idle = setTimeout(() => {
      if (chat.busy || chat.asks.size || !chat.session) return;
      chat.disposing = true;
      chat.session.dispose();
    }, IDLE_MS);
    if (chat.idle.unref) chat.idle.unref();
  }

  lastAgentText(chat) {
    const m = [...chat.messages].reverse().find((x) => x.role === 'agent');
    return m ? short(m.text, 300) : '';
  }

  // ---------------------------------------------------------------- what clients ask for
  create({ text, workspace, title }) {
    const ws = this.workspaceOf(workspace);
    const id = crypto.randomBytes(6).toString('hex');
    const chat = this.blank({ id, title: short(title || String(text).split('\n')[0] || 'New chat', 60), workspace: ws.id, cwd: ws.dir, created: Date.now(), updated: Date.now() });
    this.chats.set(id, chat);
    this.save();
    return chat;
  }

  async send(chat, text) {
    text = String(text || '').trim();
    if (!text) return { error: 'Type a message first.' };
    this.record(chat, { role: 'user', text });
    const session = await this.ensureSession(chat);
    clearTimeout(chat.idle);
    const content = [{ type: 'text', text }];
    // While it works, a message steers it: Claude takes it in at its next step.
    if (chat.busy) await session.steer(content, chat.mode);
    else {
      chat.busy = true;
      this.emit('change', chat.id);
      await session.send(content, chat.mode);
    }
    this.save();
    return { ok: true };
  }

  answer(chat, { card, choice, text }) {
    const a = chat.asks.get(card);
    if (!a) return { error: 'That was already answered.' };
    chat.asks.delete(card);
    const { req } = a;
    const said = String(text || '').trim();
    let decision;
    if (req.toolName === 'AskUserQuestion') {
      const q = ((req.input && req.input.questions) || [])[0] || {};
      const opt = /^opt:(\d+)$/.exec(choice || '');
      const picked = opt ? ((q.options || [])[Number(opt[1])] || {}).label : '';
      const reply = [picked, said].filter(Boolean).join('. ');
      if (!reply) return chat.asks.set(card, a), { error: 'Pick an answer or type one.' };
      decision = { behavior: 'deny', message: `The user answered your question: "${q.question || ''}" → ${reply}` };
      this.record(chat, { role: 'user', text: reply });
    } else if (choice === 'allow') {
      decision = { behavior: 'allow', updatedInput: req.input };
      this.record(chat, { role: 'notice', text: req.toolName === 'ExitPlanMode' ? 'Plan approved.' : 'Allowed.' });
    } else {
      decision = { behavior: 'deny', message: said ? `The user said no, and: ${said}` : req.toolName === 'ExitPlanMode' ? 'The user wants to keep planning.' : 'The user denied this action.' };
      this.record(chat, { role: 'notice', text: said ? `Denied: ${said}` : 'Denied.' });
    }
    a.resolve(decision);
    // Building an approved plan: out of plan mode, into the server's working mode.
    if (req.toolName === 'ExitPlanMode' && choice === 'allow' && chat.mode === 'plan') {
      chat.mode = this.settings.mode === 'plan' ? 'agent' : this.settings.mode;
      if (chat.session) chat.session.setMode(chat.mode).catch(() => {});
    }
    this.emit('change', chat.id);
    return { ok: true };
  }

  async stop(chat) {
    for (const a of chat.asks.values()) a.resolve({ behavior: 'deny', message: 'The user stopped this.', interrupt: true });
    chat.asks.clear();
    if (chat.session && chat.busy) await chat.session.interrupt();
    this.emit('change', chat.id);
    return { ok: true, stopped: true };
  }

  remove(chat) {
    if (chat.session) (chat.disposing = true), chat.session.dispose();
    clearTimeout(chat.idle);
    for (const a of chat.asks.values()) a.resolve({ behavior: 'deny', message: 'The chat was closed.' });
    this.chats.delete(chat.id);
    this.save();
    try {
      fs.renameSync(this.logFile(chat.id), `${this.logFile(chat.id)}.closed`);
    } catch {
      /* no messages */
    }
    return { ok: true };
  }

  summary(chat) {
    const ws = this.workspaceOf(chat.workspace);
    return { id: chat.id, title: chat.title, folder: ws.id === 'home' ? '' : ws.name, workspace: ws.id };
  }

  view(chat, n = 30) {
    const last = [...chat.messages].reverse().find((m) => m.role === 'agent' || m.role === 'user');
    return {
      ...this.summary(chat),
      agent: 'Claude',
      busy: chat.busy,
      waiting: chat.asks.size > 0,
      updated: chat.updated,
      last: last ? short(last.text, 200) : '',
      messages: chat.messages.slice(-n).map((m) => ({ role: m.role, text: short(m.text, 4000), at: m.at })),
      asks: [...chat.asks.values()].map((a) => ({ id: a.id, ...a.card })),
    };
  }

  state() {
    const rank = (c) => (c.asks.size ? 0 : c.busy ? 1 : 2);
    const chats = [...this.chats.values()].sort((a, b) => rank(a) - rank(b) || (b.updated || 0) - (a.updated || 0));
    const views = chats.map((c) => this.view(c));
    return {
      computer: this.name,
      server: true,
      workspaces: this.workspaces().map((w) => ({ id: w.id, name: w.name, waiting: views.some((v) => v.workspace === w.id && v.waiting) })),
      chats: views,
    };
  }

  // The phone page's and Switchdesk's questions (phone.js's ask), answered from this host's chats.
  async ask(what, args = {}) {
    if (what === 'state') return this.state();
    if (what === 'workspaces') return { workspaces: this.workspaces().map(({ id, name }) => ({ id, name })) };
    if (what === 'new') {
      if (!String(args.text || '').trim()) return { error: 'Type a message first.' };
      const chat = this.create(args);
      const r = await this.send(chat, args.text);
      return r.error ? r : { chat: chat.id };
    }
    if (what === 'project') {
      const name = String(args.name || '')
        .trim()
        .replace(/[\\/:*?"<>|]+/g, '-')
        .replace(/^\.+/, '');
      if (!name) return { error: 'Give the project a name.' };
      fs.mkdirSync(path.join(this.projectsDir, name), { recursive: true });
      return { workspace: `p:${name}` };
    }
    const chat = this.chats.get(String(args.chat || ''));
    if (!chat) return { error: 'That chat was closed.' };
    if (what === 'read') return this.view(chat, Math.min(Number(args.limit) || 200, MAX_MESSAGES));
    if (what === 'send') return this.send(chat, args.text);
    if (what === 'answer') return this.answer(chat, args);
    if (what === 'stop') return this.stop(chat);
    if (what === 'close') return this.remove(chat);
    return { error: 'Not something Switchdesk Host knows.' };
  }

  shutdown() {
    for (const chat of this.chats.values()) {
      clearTimeout(chat.idle);
      if (chat.session) (chat.disposing = true), chat.session.dispose();
    }
    this.save();
  }
}

module.exports = { Host, SERVER_PERMISSIONS, askCard, toolLine };

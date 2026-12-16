'use strict';
// Switchdesk Host (src/host/host.js) with the fake Claude Code CLI, through the same HTTP API the
// phone page and Switchdesk on a computer use.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Host } = require('../src/host/host');
const { createPhoneServer } = require('../src/phone');
const { createNotifier } = require('../src/host/notify');

const FAKE = path.join(__dirname, 'fake-claude', 'claude');
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `switchdesk-host-${name}-`));
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
};

async function start(t, { demo, settings } = {}) {
  const dir = tmp('data');
  const agentDir = tmp('agent');
  process.env.FAKE_AGENT_DIR = agentDir;
  if (demo) {
    const file = path.join(agentDir, 'demo.json');
    fs.writeFileSync(file, JSON.stringify(demo));
    process.env.FAKE_AGENT_DEMO = file;
  } else delete process.env.FAKE_AGENT_DEMO;
  const notes = [];
  const projects = path.join(dir, 'projects');
  fs.mkdirSync(path.join(projects, 'shop'), { recursive: true });
  fs.writeFileSync(path.join(projects, 'shop', 'cart.js'), 'module.exports = 1;\n');
  const host = new Host({ dataDir: path.join(dir, 'host'), projectsDir: projects, home: projects, claudeBin: FAKE, name: 'test-server', settings, notify: (n) => notes.push(n) });
  const server = await createPhoneServer({ ask: (w, a) => host.ask(w, a), token: 'secret-token', port: 0, host: '127.0.0.1' });
  t.after(async () => {
    host.shutdown();
    await server.close();
  });
  const base = `http://127.0.0.1:${server.port}`;
  const api = (p, body, token = 'secret-token') =>
    fetch(base + p, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'x-switchdesk': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
  return { host, server, api, base, notes, dir };
}

test('a chat runs on the host, asks for the plan, and takes the answer from the API', async (t) => {
  const { api, notes, base } = await start(t);
  assert.strictEqual((await fetch(`${base}/api/state`)).status, 403, 'no token, no chats');
  assert.deepStrictEqual(await api('/api/state', null, 'wrong'), { error: 'Scan the QR code in Switchdesk again.' });
  const st = await api('/api/state');
  assert.strictEqual(st.server, true);
  assert.deepStrictEqual(st.workspaces.map((w) => w.name), ['Home', 'shop']);

  const { chat } = await api('/api/new', { text: 'Guard the empty cart', workspace: 'p:shop' });
  assert.ok(chat);
  const asked = await until(async () => {
    const s = await api('/api/state');
    const c = s.chats.find((x) => x.id === chat);
    return c && c.waiting && c;
  });
  assert.strictEqual(asked.folder, 'shop');
  assert.strictEqual(asked.asks[0].title, 'Build this plan?');
  assert.match(asked.asks[0].detail, /Guard the empty cart/);
  assert.ok(notes.some((n) => n.kind === 'waiting' && n.chat.id === chat), 'notified that it needs you');

  assert.deepStrictEqual(await api('/api/answer', { chat, card: asked.asks[0].id, choice: 'allow' }), { ok: true });
  assert.deepStrictEqual(await api('/api/answer', { chat, card: asked.asks[0].id, choice: 'allow' }), { error: 'That was already answered.' });
  const read = await until(async () => {
    const r = await api('/api/read', { chat });
    return r.messages.some((m) => m.text === 'Plan approved.' && m.role === 'agent') && !r.busy && r;
  });
  assert.deepStrictEqual(read.messages[0], { role: 'user', text: 'Guard the empty cart', at: read.messages[0].at });
  assert.ok(read.messages.some((m) => m.role === 'tool' && /Started a helper/.test(m.text)));
});

test("the server's rules: commands run, always-ask asks, blocked is blocked", async (t) => {
  const demo = [{ match: 'tidy up', steps: [{ run: { command: 'npm test', output: 'ok' } }, { run: { command: 'ssh prod uptime' } }, { run: { command: 'rm -rf build' } }, { say: 'Tidied.' }] }];
  const { api, host } = await start(t, { demo });
  const { chat } = await api('/api/new', { text: 'tidy up' });
  const c = await until(async () => {
    const s = await api('/api/read', { chat });
    return s.waiting && s;
  });
  assert.match(c.asks[0].title, /always-ask rule "rm -rf"/);
  assert.strictEqual(c.asks[0].detail, 'rm -rf build');
  assert.ok(c.messages.some((m) => m.role === 'notice' && /Blocked: it matches the rule "ssh"/.test(m.text)));
  await api('/api/answer', { chat, card: c.asks[0].id, choice: 'deny', text: 'keep the build' });
  const done = await until(async () => {
    const s = await api('/api/read', { chat });
    return s.messages.some((m) => m.text === 'Tidied.') && s;
  });
  assert.ok(done.messages.some((m) => m.text === 'Denied: keep the build'));
  // The CLI was told what happened to each command.
  const said = fs.readFileSync(path.join(process.env.FAKE_AGENT_DIR, 'claude-runs.jsonl'), 'utf8');
  assert.ok(said.length > 0);
  assert.strictEqual(host.chats.get(chat).asks.size, 0);
});

test('chats outlive the host: a new one loads them, and Claude resumes them', async (t) => {
  const { api, host, dir } = await start(t, { demo: [{ match: 'hello', steps: [{ say: 'Hi there.' }] }] });
  const { chat } = await api('/api/new', { text: 'hello' });
  await until(async () => (await api('/api/read', { chat })).messages.some((m) => m.text === 'Hi there.'));
  const sessionId = host.chats.get(chat).sessionId;
  assert.match(sessionId, /^fake-claude-/);
  host.shutdown();
  const again = new Host({ dataDir: path.join(dir, 'host'), projectsDir: path.join(dir, 'projects'), claudeBin: FAKE });
  t.after(() => again.shutdown());
  const loaded = again.chats.get(chat);
  assert.strictEqual(loaded.sessionId, sessionId);
  assert.deepStrictEqual(
    loaded.messages.map((m) => m.text),
    ['hello', 'Hi there.']
  );
  await again.ask('send', { chat, text: 'hello again' });
  await until(() => again.chats.get(chat).messages.filter((m) => m.text === 'Hi there.').length === 2);
  const runs = fs.readFileSync(path.join(process.env.FAKE_AGENT_DIR, 'claude-runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.args);
  const last = runs[runs.length - 1].args;
  assert.strictEqual(last[last.indexOf('--resume') + 1], sessionId);
});

test('a question from Claude is answered with a pick or in words', async () => {
  const dir = tmp('q');
  const host = new Host({ dataDir: dir, projectsDir: path.join(dir, 'p'), claudeBin: FAKE });
  const chat = host.create({ text: 'q' });
  const input = { questions: [{ question: 'Which colour?', options: [{ label: 'Red' }, { label: 'Blue', description: 'calmer' }] }] };
  const pending = host.onPermission(chat, { toolName: 'AskUserQuestion', input });
  const card = [...chat.asks.values()][0];
  assert.strictEqual(card.card.title, 'Which colour?');
  assert.deepStrictEqual(card.card.choices, [{ id: 'opt:0', label: 'Red' }, { id: 'opt:1', label: 'Blue' }]);
  host.answer(chat, { card: card.id, choice: 'opt:1', text: 'navy if you can' });
  assert.deepStrictEqual(await pending, { behavior: 'deny', message: 'The user answered your question: "Which colour?" → Blue. navy if you can' });
  // Tools the rules don't know (a browser's, say) are fine on the server.
  assert.strictEqual((await host.onPermission(chat, { toolName: 'mcp__browser__click', input: {} })).behavior, 'allow');
  host.shutdown();
});

test('notifications go to ntfy, once per burst', async () => {
  const calls = [];
  const notify = createNotifier({ ntfy: 'https://ntfy.example/desk', publicUrl: 'https://desk.example', fetchImpl: async (url, o) => (calls.push({ url, ...o }), { ok: true }) });
  const chat = { id: 'abc', title: 'Fix the cart — now' };
  await notify({ kind: 'waiting', chat, text: 'Run this command?' });
  await notify({ kind: 'waiting', chat, text: 'Again' });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].headers.Click, 'https://desk.example/#chat=abc');
  assert.strictEqual(calls[0].headers.Priority, 'high');
  assert.match(calls[0].headers.Title, /^=\?UTF-8\?B\?/);
});

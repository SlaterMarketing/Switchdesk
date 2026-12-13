'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createPhoneServer, planLimits } = require('../src/phone');

const targets = [
  { key: 'codex:default', label: 'Codex · Personal' },
  { key: 'codex:acct-work', label: 'Codex · Work' },
  { key: 'claude:default', label: 'Claude · Personal' },
  { key: 'gemini:default', label: 'Gemini · Main' },
];

test('mobile plan limits map default and extra accounts independently, deduplicate windows, and omit private fields', () => {
  const at = Date.now();
  const limits = {
    codex: { short: { pct: 13, resetsAt: 12345, token: 'secret' }, at },
    'codex:acct-work': { long: { pct: 86, resetsAt: '2027-01-01' }, at },
    'claude:default': { short: { pct: 42 }, at },
    'codex:removed': { short: { pct: 99 }, at },
  };
  const result = planLimits([{ targets }, { targets: targets.slice(0, 2) }], limits);
  assert.equal(result.length, 4);
  assert.deepEqual(result[0], { ...targets[0], short: { pct: 13, resetsAt: 12345 }, long: null, at });
  assert.equal(result[1].long.pct, 86);
  assert.equal(result[2].short.pct, 42);
  assert.equal(result[3].short, null);
  assert.equal(result[3].at, null);
  assert.doesNotMatch(JSON.stringify(result), /secret|removed/);
});

test('phone endpoints require pairing and reject cross-site writes; pass target with the message', async () => {
  const calls = [];
  const server = await createPhoneServer({ host: '127.0.0.1', token: 'test-token', ask: async (what, args) => { calls.push([what, args]); return what === 'state' ? { limits: planLimits([{ targets }], {}) } : { ok: true }; } });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    assert.equal((await fetch(base + '/api/state')).status, 403);
    const login = await fetch(base + '/?t=test-token', { redirect: 'manual' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const response = await fetch(base + '/api/state', { headers: { cookie } });
    assert.equal((await response.json()).limits.length, 4);
    const body = JSON.stringify({ chat: '1:2', text: 'continue', target: 'codex:acct-work', model: 'gpt-test', effort: 'high', configTarget: 'codex:acct-work', mode: 'plan' });
    const post = (headers) => fetch(base + '/api/send', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body });
    assert.equal((await post({})).status, 403);
    assert.equal((await post({ 'x-switchdesk': '1' })).status, 200);
    assert.deepEqual(calls.at(-1), ['send', { chat: '1:2', text: 'continue', target: 'codex:acct-work', model: 'gpt-test', effort: 'high', configTarget: 'codex:acct-work', mode: 'plan' }]);
    const page = await (await fetch(base + '/', { headers: { cookie } })).text();
    assert.match(page, /Account usage/);
    assert.match(page, /name="mode"/);
    assert.match(page, /data-mode-option/);
    assert.doesNotThrow(() => new vm.Script(page.match(/<script>([\s\S]+)<\/script>/)[1]));
  } finally { await server.close(); }
});

function rendererHarness() {
  const chat = { id: 'existing', agent: 'codex', agentAccount: 'default', sessionId: 'old-thread', queue: [], busy: false, el: { querySelectorAll: () => [] } };
  const calls = [];
  const s = {
    chats: [chat], state: { folder: { name: 'project' }, settings: { lastAgent: 'codex', agentModels: { codex: 'gpt-test' } }, mode: 'agent' }, acct: { accounts: [], status: new Map() },
    MODES: ['ask', 'plan', 'agent', 'debug'],
    agentState: { list: [{ id: 'codex', label: 'Codex' }], status: new Map([['codex', { installed: true, loggedIn: true }], ['codex:acct-work', { installed: true, loggedIn: true }]]) },
    $: () => ({ value: 'medium' }), desk: { agents: { models: async (id, account) => [{ id: 'gpt-test', label: 'Test model', isDefault: true, efforts: ['medium', 'high'] }, ...(account === 'acct-work' ? [{ id: 'work-model', label: 'Work model', efforts: ['xhigh'] }] : [])] } },
    agentAccounts: () => [{ id: 'default', name: 'Personal' }, { id: 'acct-work', name: 'Work' }],
    agentStatus: async () => ({ installed: true, loggedIn: true }), statusKey: (id, account) => account === 'default' ? id : `${id}:${account}`,
    agentOf: c => c.agent, agentAccountOf: c => c.agentAccount || 'default', agentAccountName: (id, a) => a, agentLabel: c => c.agent,
    activeChat: () => chat, switchChat: () => {}, isPristine: c => !c.sessionId,
    handOverInPlace: c => { calls.push('handover'); c.sessionId = null; c.handoff = 'previous context'; return true; },
    renderChatTabs: () => {}, renderAgentPicker: () => {}, queueSaveWorkspace: () => {}, setAuto: (c, a) => { c.auto = a; },
    send: (text, mode, display, c, opts) => calls.push({ text, agent: c.agent, account: c.agentAccount, handoff: c.handoff, id: c.id, ...(mode ? { mode } : {}), ...(opts?.turnConfig ? { config: opts.turnConfig } : {}) }),
    createChat: () => { const c = { id: 'new', agent: 'codex', agentAccount: 'default', queue: [], busy: false }; s.chats.push(c); return c; },
  };
  const context = vm.createContext(s);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/phone-link.js'), 'utf8'), context);
  const request = (what, args) => { context.args = { what, args }; return vm.runInContext('phoneRequest(args)', context); };
  return { chat, calls, request, s };
}

test('mode applies to the next message and unknown modes are refused', async () => {
  const { chat, calls, request } = rendererHarness();
  assert.match((await request('send', { chat: chat.id, text: 'hello', mode: 'turbo' })).error, /mode/);
  assert.deepEqual(calls, []);
  assert.equal((await request('send', { chat: chat.id, text: 'hello', mode: 'plan' })).ok, true);
  assert.deepEqual(calls.at(-1), { text: 'hello', agent: 'codex', account: 'default', handoff: undefined, id: 'existing', mode: 'plan' });
});

test('mobile changes Codex account on the same visible chat and hands over context before sending', async () => {
  const { chat, calls, request } = rendererHarness();
  const result = await request('send', { chat: chat.id, text: 'continue', target: 'codex:acct-work' });
  assert.equal(result.ok, true);
  assert.equal(chat.agentAccount, 'acct-work');
  assert.equal(chat.sessionId, null);
  assert.equal(chat.auto, false);
  assert.deepEqual(calls, ['handover', { text: 'continue', agent: 'codex', account: 'acct-work', handoff: 'previous context', id: 'existing' }]);
});

test('mobile refuses a busy chat, unknown account, and a login that has expired', async () => {
  const { chat, calls, request, s } = rendererHarness();
  chat.busy = true;
  const args = { chat: chat.id, text: 'continue', target: 'codex:acct-work' };
  assert.match((await request('send', args)).error, /finish/);
  chat.busy = false;
  assert.match((await request('send', { ...args, target: 'codex:unknown' })).error, /not signed in/);
  s.agentStatus = async () => ({ installed: true, loggedIn: false });
  assert.match((await request('send', args)).error, /no longer signed in/);
  assert.deepEqual(calls, []);
  assert.equal(chat.agentAccount, 'default');
});


test('account-specific models and efforts are validated before handing over, and passed to the next turn', async () => {
  const { chat, calls, request, s } = rendererHarness();
  const args = { chat: chat.id, text: 'continue', target: 'codex:acct-work', configTarget: 'codex:acct-work', model: 'work-model', effort: 'xhigh' };
  // Prime the async account-specific catalogs.
  await request('state', {});
  await new Promise(setImmediate);
  assert.match((await request('send', { ...args, effort: 'high' })).error, /effort/);
  assert.match((await request('send', { ...args, configTarget: 'codex:default' })).error, /account changed/);
  assert.match((await request('send', { ...args, model: 'invented' })).error, /not listed/);
  assert.deepEqual(calls, []);
  assert.equal((await request('send', args)).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).config)), { model: 'work-model', effort: 'xhigh' });
  assert.equal(s.state.settings.agentModels.codex, 'gpt-test');
});

test('changing only effort on existing Codex chat does not hand over its native thread', async () => {
  const { chat, calls, request } = rendererHarness();
  await request('state', {});
  await new Promise(setImmediate);
  const args = { chat: chat.id, text: 'same thread', configTarget: 'codex:default', effort: 'high' };
  assert.equal((await request('send', args)).ok, true);
  assert.equal(chat.sessionId, 'old-thread');
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].config)), { model: 'gpt-test', effort: 'high' });
});

test('new chat validates configuration against the chosen account and preserves explicit provider defaults', async () => {
  const { calls, request } = rendererHarness();
  await request('state', {});
  await new Promise(setImmediate);
  const args = { text: 'new', target: 'codex:acct-work', configTarget: 'codex:acct-work', model: '', effort: '' };
  assert.match((await request('new', { ...args, model: 'wrong' })).error, /not listed/);
  assert.deepEqual(calls, []);
  assert.equal((await request('new', args)).chat, 'new');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].config)), { model: '', effort: '' });
});


test('Codex catalog uses the supplied account environment, paginates and preserves effort metadata', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/codex-session.js'), 'utf8');
  const calls = [];
  const context = vm.createContext({ ask: async (bin, env, fn) => {
    calls.push({ bin, env });
    return fn({ request: async (method, params) => {
      calls.push({ method, params });
      return params.cursor ? { data: [{ id: 'hidden', hidden: true }, { id: 'second', supportedReasoningEfforts: [] }] } : { nextCursor: 'page-2', data: [{ model: 'first', displayName: 'First', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }] };
    } });
  } });
  vm.runInContext(src.slice(src.indexOf('function codexModels('), src.indexOf('// Sign-in state')), context);
  const result = await vm.runInContext('codexModels("codex", { CODEX_HOME: "/work" })', context);
  assert.equal(calls[0].env.CODEX_HOME, '/work');
  assert.equal(calls[2].params.cursor, 'page-2');
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [{ id: 'first', label: 'First', isDefault: true, efforts: ['high'] }, { id: 'second', label: 'second', isDefault: false, efforts: [] }]);
});

test('main process updates effort on the live Codex session and turn/start gets the new values', async () => {
  const { CodexSession } = require('../src/codex-session');
  const sent = [];
  const session = new CodexSession({ cwd: '/project', sessionId: 'native-thread', model: 'old', effort: 'low', mode: 'agent', onEvent: () => {} });
  session.alive = true;
  session.rpc = { request: async (method, params) => { sent.push({ method, params }); return { turn: { id: 'turn' } }; } };
  const chat = { agent: 'codex', agentAccount: 'default', effort: 'low', session, dirs: [], cwd: '/project' };
  const context = vm.createContext({ accounts: { exists: () => true }, agents: { AGENTS: { codex: { kind: 'codex' } }, findAccount: () => true, MAIN: 'default' }, settings: {}, chatKey: () => 'chat', chats: new Map([['chat', chat]]), asleep: new Map(), crypto: { randomUUID: () => 'test' }, beginSnapshot: async () => ({}), made: { collector: () => ({}) }, permissions: { policyOf: () => ({ skipAll: false, ask: [] }) }, withRealPaths: (ctx, content) => content });
  const src = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  vm.runInContext(src.slice(src.indexOf('async function chatSend('), src.indexOf('// Steering (Desk)')), context);
  await vm.runInContext('chatSend({ extra: [] }, "chat", { content: [{type:"text", text:"hello"}], mode:"agent", model:"new", effort:"high", sessionId:"native-thread", account:"default", agent:"codex", agentAccount:"default" })', context);
  assert.equal(sent[0].method, 'turn/start');
  assert.equal(sent[0].params.threadId, 'native-thread');
  assert.equal(sent[0].params.model, 'new');
  assert.equal(sent[0].params.effort, 'high');
  assert.equal(chat.effort, 'high');
});

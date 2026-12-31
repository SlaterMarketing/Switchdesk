'use strict';
// Servers in the app: a Switchdesk Host (run here, with the fake Claude Code CLI) added in
// Settings → Servers, its chats in the sidebar and the chat panel, and on the phone page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, profile, project } = require('./helpers');
const { Host } = require('../src/host/host');
const { createPhoneServer } = require('../src/phone');

const until = async (w, fn, ms = 20000) => w.waitForFunction(fn, null, { timeout: ms });

test('a server\'s chats show beside this computer\'s, and are answered from Switchdesk and the phone', { timeout: 150000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'switchdesk-srv-'));
  process.env.FAKE_AGENT_DIR = path.join(data, 'agent');
  delete process.env.FAKE_AGENT_DEMO;
  fs.mkdirSync(path.join(data, 'projects', 'site'), { recursive: true });
  fs.writeFileSync(path.join(data, 'projects', 'site', 'cart.js'), 'module.exports = 1;\n');
  const host = new Host({ dataDir: path.join(data, 'host'), projectsDir: path.join(data, 'projects'), claudeBin: path.join(__dirname, 'fake-claude', 'claude'), name: 'client-desk' });
  const hostServer = await createPhoneServer({ ask: (w, a) => host.ask(w, a), token: 'tok-123', port: 0, host: '127.0.0.1' });
  const url = `http://127.0.0.1:${hostServer.port}`;
  const p = profile();
  const { app, w, errors } = await launch(p, project(), { SWITCHDESK_PHONE_HOST: '127.0.0.1' });
  try {
    // Adding it: a wrong token says so, the right one adds it under the name it gives.
    assert.match((await w.evaluate((u) => desk.servers.add({ url: u, token: 'nope' }), url)).error, /didn't accept the token/);
    await w.evaluate(() => openSettings('servers'));
    await w.fill('.srv-form input[type=text] >> nth=0', url);
    await w.fill('.srv-form input[type=password] >> nth=0', 'tok-123');
    await w.click('.srv-form button:has-text("Add server")');
    await w.waitForSelector('.agent-card:has-text("client-desk")', { timeout: 10000 });
    assert.equal(JSON.stringify(await w.evaluate(() => desk.servers.list())).includes('tok-123'), false, 'the window never sees the token');
    await w.click('.settings-top button[title="Close"]');

    // A new chat on the server, from the sidebar's +, in one of its projects.
    await w.evaluate(() => setView('desk'));
    await w.waitForSelector('#server-chats .srv-head:has-text("client-desk")', { timeout: 10000 });
    await w.click('#server-chats .srv-head button');
    await w.waitForSelector('#server-view:not(.hidden) .srv-where');
    await w.selectOption('#server-view .srv-where', 'p:site');
    await w.fill('#server-view .srv-input', 'Guard the empty cart');
    await w.press('#server-view .srv-input', 'Enter');
    // It runs on the host, and its plan waits for you there and here.
    await w.waitForSelector('#server-view .card.approval:has-text("Build this plan?")', { timeout: 20000 });
    await w.waitForSelector('#server-chats .srv-row:has-text("Needs you")', { timeout: 10000 });
    assert.equal([...host.chats.values()][0].workspace, 'p:site');

    // The phone page on this computer has it too, and can answer it.
    await w.evaluate(() => desk.phone.set(true));
    const { urls } = await w.evaluate(() => desk.phone.status());
    const base = new URL(urls[0].url).origin;
    const cookie = (await fetch(urls[0].url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
    const st = await (await fetch(base + '/api/state', { headers: { cookie } })).json();
    const onPhone = st.chats.find((c) => c.id.startsWith('s:'));
    assert.ok(onPhone, 'the server chat is on the phone');
    assert.equal(onPhone.waiting, true);
    assert.match(onPhone.folder, /^client-desk · site$/);
    assert.ok(st.workspaces.some((x) => x.name === 'client-desk · site'));
    const r = await (await fetch(base + '/api/answer', { method: 'POST', headers: { cookie, 'x-switchdesk': '1', 'content-type': 'application/json' }, body: JSON.stringify({ chat: onPhone.id, card: onPhone.asks[0].id, choice: 'allow' }) })).json();
    assert.deepEqual(r, { ok: true });
    await w.waitForSelector('#server-view .msg-text:has-text("Plan approved.")', { timeout: 20000 });

    // A reply from Switchdesk reaches the chat on the server.
    await w.fill('#server-view .srv-input', 'thanks');
    await w.press('#server-view .srv-input', 'Enter');
    await until(w, () => [...document.querySelectorAll('#server-view .msg-user')].some((e) => e.textContent === 'thanks'));
    assert.ok([...host.chats.values()][0].messages.some((m) => m.role === 'user' && m.text === 'thanks'));

    // Picking one of this computer's chats leaves it.
    await w.click('#btn-new-chat');
    await until(w, () => document.querySelector('#server-view').classList.contains('hidden'));
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
    host.shutdown();
    await hostServer.close();
  }
});

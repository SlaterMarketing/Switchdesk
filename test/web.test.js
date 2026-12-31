// Switchdesk on a server (--serve): the app with no windows, its screen served to browsers (web.js).
// These drive it the way the page does, over HTTP: sign in, open a folder, chat, and pick a window
// up again from another screen with its running chat and the approval it's waiting on.
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const FAKES = path.join(__dirname, 'fake-claude');
const TOKEN = 'test-web-token-1234567890';

function request(port, method, url, { body, cookie, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { ...(cookie ? { cookie } : {}), ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...headers } }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString('utf8') }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// The window's events, as the page's EventSource gets them.
function events(port, cookie, win) {
  const got = [];
  const waiters = [];
  const req = http.get({ host: '127.0.0.1', port, path: `/web/events?w=${win}`, headers: { cookie } }, (res) => {
    let buf = '';
    res.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = block.split('\n').find((l) => l.startsWith('data: '));
        if (!data || block.startsWith('event: hello')) continue;
        got.push(JSON.parse(data.slice(6)));
        for (const w of [...waiters]) w();
      }
    });
  });
  const until = (pred, ms = 30000) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const hit = got.find(pred);
        if (hit) {
          waiters.splice(waiters.indexOf(check), 1);
          clearTimeout(timer);
          resolve(hit);
        }
      };
      const timer = setTimeout(() => (waiters.splice(waiters.indexOf(check), 1), reject(new Error('No such event came. Got: ' + got.map((e) => e.c + (e.p && e.p.ev ? ':' + e.p.ev.type + '/' + (e.p.ev.subtype || '') : '')).join(', ')))), ms);
      waiters.push(check);
      check();
    });
  return { got, until, close: () => req.destroy() };
}

test('Switchdesk serves its own screen to a browser, and a second screen picks up the running chat', { timeout: 120000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-web-'));
  const home = path.join(tmp, 'home');
  const folder = path.join(tmp, 'proj');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'README.md'), '# demo\n');
  fs.writeFileSync(path.join(folder, 'cart.js'), 'function total(items) { return items.reduce((a, b) => a + b, 0); }\n');
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
  execFileSync('git', ['init', '-q'], { cwd: folder, env: gitEnv });

  // Only the fake Claude: node gets a folder of its own on PATH, in case the real Claude Code sits beside it.
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  fs.mkdirSync(path.join(tmp, 'data'));
  fs.writeFileSync(path.join(tmp, 'data', 'settings.json'), JSON.stringify({ claudePath: path.join(FAKES, 'claude') }));
  const env = {
    ...gitEnv,
    HOME: home,
    PATH: [FAKES, bin, ...process.env.PATH.split(path.delimiter).filter((d) => !fs.existsSync(path.join(d, 'claude')))].join(path.delimiter),
    SWITCHDESK_USER_DATA: path.join(tmp, 'data'),
    FAKE_AGENT_DIR: path.join(tmp, 'agent'),
    SWITCHDESK_WEB_TOKEN: TOKEN,
    SWITCHDESK_WEB_PORT: '0',
    SWITCHDESK_WEB_BIND: '127.0.0.1',
    SWITCHDESK_PROJECTS: path.join(tmp, 'projects'),
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
  };
  delete env.NODE_OPTIONS;
  const app = spawn(require('electron'), [ROOT, '--serve', '--no-sandbox'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => app.kill());
  let out = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`It didn't start serving:\n${out}`)), 60000);
    const read = (c) => {
      out += c;
      const m = /serving on port (\d+)/.exec(out);
      if (m) clearTimeout(timer), resolve(Number(m[1]));
    };
    app.stdout.on('data', read);
    app.stderr.on('data', read);
  });

  // Signing in: without the token, the sign-in page; the link sets the cookie.
  const anon = await request(port, 'GET', '/');
  assert.equal(anon.status, 403);
  assert.match(anon.text, /six-digit code/);
  const signIn = await request(port, 'GET', `/?t=${TOKEN}`);
  assert.equal(signIn.status, 302);
  const cookie = signIn.headers['set-cookie'][0].split(';')[0];
  assert.equal((await request(port, 'GET', '/?t=wrong')).status, 403);
  assert.equal((await request(port, 'POST', '/web/ipc', { body: { w: 'x', channel: 'settings:get', args: [] } })).status, 403, 'no cookie, no calls');

  // The page is the app's own screen, with the stand-in for Electron loaded first.
  const page = await request(port, 'GET', '/', { cookie });
  assert.equal(page.status, 200);
  assert.match(page.text, /<script src="\/web\/shim\.js"><\/script>\s*<script src="\/web\/preload\.js"><\/script>/);
  assert.match(page.text, /id="workbench"/);
  assert.equal((await request(port, 'GET', '/renderer/chat.js', { cookie })).status, 200);
  assert.match((await request(port, 'GET', '/web/preload.js', { cookie })).text, /exposeInMainWorld\('desk'/);
  assert.equal((await request(port, 'GET', '/renderer/../src/main.js', { cookie })).status, 404, 'only the screen and its libraries are served');
  assert.equal((await request(port, 'GET', '/src/main.js', { cookie })).status, 404);

  const ipc = async (win, channel, ...args) => {
    const r = await request(port, 'POST', '/web/ipc', { cookie, headers: { 'x-switchdesk': '1' }, body: { w: win, channel, args } });
    assert.equal(r.status, 200, r.text);
    const body = JSON.parse(r.text);
    if (body.error) throw new Error(body.error);
    return body.value;
  };
  // Another site's form can't make calls: they need the page's own header.
  assert.equal((await request(port, 'POST', '/web/ipc', { cookie, body: { w: 'a', channel: 'settings:get', args: [] } })).status, 403);

  // One screen opens the folder and starts a chat.
  const one = events(port, cookie, 'screen-one');
  t.after(() => one.close());
  const info = await ipc('screen-one', 'folder:open', folder);
  assert.equal(info.root, folder);
  const files = await ipc('screen-one', 'files:list');
  assert.ok(files.some((f) => (f.rel || f) === 'README.md'), JSON.stringify(files).slice(0, 300));
  await ipc('screen-one', 'chat:send', 'chat-1', { content: [{ type: 'text', text: 'hello there' }], mode: 'agent' });
  await one.until((e) => e.c === 'chat-event' && e.p.chatId === 'chat-1' && e.p.ev.type === 'result');
  // The fake Claude carries on by itself and asks to go ahead with a plan.
  const ask = await one.until((e) => e.c === 'approval-request' && e.p.chatId === 'chat-1');
  assert.equal(ask.p.toolName, 'ExitPlanMode');

  // A second screen (the phone) opening the same folder is handed the window that has it.
  const two = events(port, cookie, 'screen-two');
  t.after(() => two.close());
  const elsewhere = await ipc('screen-two', 'folder:open', folder);
  assert.equal(elsewhere.elsewhere, true);
  const handover = await two.until((e) => e.c === 'web-attach');
  assert.equal(handover.p.window, 'screen-one');

  // On that window, the chat is still there with the approval it's waiting on.
  const three = events(port, cookie, 'screen-one'); // the phone, now on screen-one's window
  t.after(() => three.close());
  const live = await ipc('screen-one', 'chats:live');
  assert.equal(live.length, 1);
  assert.equal(live[0].chatId, 'chat-1');
  assert.ok(live[0].sessionId);
  assert.equal(live[0].asks.length, 1);
  assert.equal(live[0].asks[0].reqId, ask.p.reqId);
  assert.deepEqual(await ipc('screen-one', 'folder:start'), info, 'a reload gets the same folder back');

  // Answering it from the second screen goes through, and both screens see what happens next.
  await ipc('screen-one', 'approval:answer', 'chat-1', ask.p.reqId, { behavior: 'allow', updatedInput: ask.p.input });
  assert.equal((await ipc('screen-one', 'chats:live'))[0].asks.length, 0);
  const seen = one.got.length;
  await three.until((e) => e.c === 'chat-event' && e.p.chatId === 'chat-1' && e.p.ev.type === 'result' && three.got.indexOf(e) >= 0);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(one.got.length > seen, 'the first screen hears it too');

  // What the server doesn't have, and the folder picker's listing.
  const unknown = await request(port, 'POST', '/web/ipc', { cookie, headers: { 'x-switchdesk': '1' }, body: { w: 'screen-one', channel: 'nope:nothing', args: [] } });
  assert.equal(unknown.status, 404);
  const dirs = JSON.parse((await request(port, 'GET', `/web/dirs?path=${encodeURIComponent(tmp)}`, { cookie })).text);
  assert.deepEqual(dirs.dirs.sort(), ['agent', 'bin', 'data', 'home', 'proj'].filter((d) => fs.existsSync(path.join(tmp, d))).sort());

  // A file sent from the browser lands on the server, at the path given back.
  const up = await request(port, 'POST', '/web/upload', { cookie, headers: { 'x-switchdesk': '1', 'x-name': 'notes.txt', 'content-type': 'application/octet-stream' }, body: 'some notes' });
  const saved = JSON.parse(up.text).path;
  assert.equal(fs.readFileSync(saved, 'utf8'), 'some notes');
  assert.equal(path.basename(saved), 'notes.txt');

  // A project from another computer, sent by a script with the token: it lands in the projects
  // folder and its chats where Claude Code looks for them.
  const archive = path.join(tmp, 'site.tar.gz');
  fs.mkdirSync(path.join(tmp, 'pack', 'site'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'pack', 'site', 'index.html'), '<h1>hi</h1>');
  execFileSync('tar', ['-czf', archive, '-C', path.join(tmp, 'pack'), 'site']);
  const bearer = { authorization: `Bearer ${TOKEN}`, 'x-switchdesk': '1', 'content-type': 'application/gzip' };
  const imp = await request(port, 'POST', `/web/import/project?name=site&from=${encodeURIComponent('C:\\Users\\me\\site')}`, { headers: bearer, body: fs.readFileSync(archive) });
  assert.equal(imp.status, 200, imp.text);
  const moved = JSON.parse(imp.text).path;
  assert.equal(moved, path.join(tmp, 'projects', 'site'));
  assert.equal(fs.readFileSync(path.join(moved, 'index.html'), 'utf8'), '<h1>hi</h1>');
  const sess = await request(port, 'POST', `/web/import/session?cwd=${encodeURIComponent(moved)}&from=${encodeURIComponent('C:\\Users\\me\\site')}&id=s-1`, { headers: bearer, body: JSON.stringify({ cwd: 'C:\\Users\\me\\site' }) + '\n' });
  assert.equal(sess.status, 200, sess.text);
  assert.equal(JSON.parse(fs.readFileSync(JSON.parse(sess.text).path, 'utf8')).cwd, moved);
  assert.ok(JSON.parse(sess.text).path.startsWith(path.join(home, '.claude', 'projects')));
  assert.ok((await ipc('screen-one', 'settings:get')).projects.includes(moved), 'it shows in the project list');
  const extra = path.join(tmp, 'extra');
  fs.mkdirSync(path.join(extra, 's-1', 'subagents'), { recursive: true });
  fs.mkdirSync(path.join(extra, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(extra, 's-1', 'subagents', 'agent-1.jsonl'), JSON.stringify({ cwd: 'C:\\Users\\me\\site' }) + '\n');
  fs.writeFileSync(path.join(extra, 'memory', 'MEMORY.md'), 'notes');
  fs.symlinkSync('MEMORY.md', path.join(extra, 'memory', 'link'));
  const extraTar = path.join(tmp, 'extra.tar.gz');
  execFileSync('tar', ['-czf', extraTar, '-C', extra, '.']);
  const cl = await request(port, 'POST', `/web/import/claude?cwd=${encodeURIComponent(moved)}&from=${encodeURIComponent('C:\\Users\\me\\site')}`, { headers: bearer, body: fs.readFileSync(extraTar) });
  assert.equal(cl.status, 200, cl.text);
  const claudeDir = JSON.parse(cl.text).path;
  assert.equal(JSON.parse(cl.text).files, 2, 'plain files only, not links');
  assert.equal(JSON.parse(fs.readFileSync(path.join(claudeDir, 's-1', 'subagents', 'agent-1.jsonl'), 'utf8')).cwd, moved);
  assert.equal(fs.readFileSync(path.join(claudeDir, 'memory', 'MEMORY.md'), 'utf8'), 'notes');
  assert.ok(fs.existsSync(path.join(claudeDir, 's-1.jsonl')), 'the chat sent before is still there');
});

test('a project and its Claude Code chats move onto the server, with their paths changed', async () => {
  const { importProject, importSession, rewritePaths, claudeProjectDir } = require('../src/importer');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-import-'));
  const src = path.join(tmp, 'src', 'Boxli');
  fs.mkdirSync(path.join(src, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(src, 'lib', 'a.js'), 'x');
  const archive = path.join(tmp, 'boxli.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', path.join(tmp, 'src'), 'Boxli']);
  const projects = path.join(tmp, 'projects');
  const dir = await importProject({ projectsDir: projects, name: 'Boxli', archive });
  assert.equal(dir, path.join(projects, 'Boxli'));
  assert.equal(fs.readFileSync(path.join(dir, 'lib', 'a.js'), 'utf8'), 'x', 'the folder itself is unwrapped');
  assert.equal(await importProject({ projectsDir: projects, name: 'Boxli', archive }), path.join(projects, 'Boxli 2'), 'a second copy gets its own folder');
  // Sent in parts with replace: a part holding only a same-named subfolder stays a subfolder.
  const inner = path.join(tmp, 'inner');
  fs.mkdirSync(path.join(inner, 'Boxli', '.git'), { recursive: true });
  fs.writeFileSync(path.join(inner, 'Boxli', '.git', 'HEAD'), 'ref');
  const part = path.join(tmp, 'part.tar.gz');
  execFileSync('tar', ['-czf', part, '-C', inner, 'Boxli']);
  const parts = await importProject({ projectsDir: path.join(tmp, 'p2'), name: 'Boxli', archive: part, replace: true });
  assert.ok(fs.existsSync(path.join(parts, 'Boxli', '.git', 'HEAD')));

  const from = 'C:\\Users\\Willi\\Documents\\Boxli';
  const line = JSON.stringify({ cwd: from, input: { file_path: `${from}\\lib\\a.js` }, other: 'C:/Users/Willi/Documents/Boxli/x.js', sibling: `${from}Old\\b.js` });
  const out = JSON.parse(rewritePaths(line, from, dir));
  assert.equal(out.cwd, dir);
  assert.equal(out.input.file_path, `${dir}/lib/a.js`);
  assert.equal(out.other, `${dir}/x.js`);
  assert.equal(out.sibling, `${from}Old\\b.js`, 'a folder whose name only starts the same is left alone');

  const file = await importSession({ claudeHome: path.join(tmp, '.claude'), cwd: dir, from, id: 'abc-123', data: Buffer.from(line + '\n') });
  assert.equal(file, path.join(claudeProjectDir(path.join(tmp, '.claude'), dir), 'abc-123.jsonl'));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).cwd, dir);
  await assert.rejects(importSession({ claudeHome: tmp, cwd: dir, from, id: '../evil', data: Buffer.from('') }));
});

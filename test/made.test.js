// Finding the files an agent made in a turn from what it wrote and ran (src/made.js).
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPaths, collector, resolveMade, MadeStore } = require('../src/made');

test('finds Windows, Git Bash, home and file:// paths in a reply, spaces and all', () => {
  const text = "It's saved at `C:\\Users\\Willi\\Documents\\Clients\\Dinabite board update - 1 Dec 2026.pdf`. Also ~/out.v2/deck.pptx, and/or file:///tmp/a%20b.html";
  const found = findPaths(text, { win: true }).map((g) => g);
  assert.deepEqual(found[0], ['C:\\Users\\Willi\\Documents\\Clients\\Dinabite board update - 1 Dec 2026.pdf']);
  assert.ok(found[1].includes('~/out.v2/deck.pptx'), 'a dotted folder is not the end of the path');
  assert.ok(found.some((g) => g.includes('/tmp/a b.html')));
  assert.deepEqual(findPaths('cd /c/Users/Willi/deck && node build.js > /c/Users/Willi/deck.pdf', { win: true }).pop(), ['C:\\Users\\Willi\\deck.pdf']);
  assert.deepEqual(findPaths('read and/or write'), []);
});

test('a turn made the files it wrote, exported and named, not the ones it only read or the scratch it left', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'made-'));
  const home = path.join(base, 'home');
  const tmp = path.join(base, 'tmp');
  const cwd = path.join(home, 'project');
  for (const d of [cwd, path.join(home, 'Documents', 'Clients'), tmp]) fs.mkdirSync(d, { recursive: true });
  const old = path.join(cwd, 'old.md');
  fs.writeFileSync(old, 'old');
  const then = new Date(Date.now() - 60000);
  fs.utimesSync(old, then, then);
  const since = Date.now();
  const pdf = path.join(home, 'Documents', 'Clients', 'Board update - 1 Dec.pdf');
  const notes = path.join(cwd, 'notes.md');
  const scratch = path.join(tmp, 'slide1.png');
  const named = path.join(tmp, 'preview.png');
  for (const f of [pdf, notes, scratch, named]) fs.writeFileSync(f, 'x');
  const acc = collector();
  acc.add({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: old } }, { type: 'tool_use', name: 'Write', input: { file_path: 'notes.md' } }, { type: 'tool_use', name: 'Bash', input: { command: `node shot.js > ${scratch}` } }] } });
  acc.add({ type: 'assistant', message: { content: [{ type: 'text', text: `Exported it to ${pdf}. A preview is at \`${named}\`, and I read ${old}.` }] } });
  const made = await resolveMade(acc, { since, cwd, home, tmp, win: false });
  assert.deepEqual(made.map((f) => f.abs).sort(), [named, notes, pdf].sort());
  assert.equal(made.find((f) => f.abs === pdf).mentioned, true);
  assert.equal(made.find((f) => f.abs === pdf).where, path.join('~', 'Documents', 'Clients'));
});

test('the list keeps only files an agent made, by chat and by project', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'made-store-'));
  const file = path.join(base, 'made.json');
  const a = path.join(base, 'a.pdf');
  fs.writeFileSync(a, 'x');
  const store = new MadeStore(file);
  store.allow(a);
  store.remember({ session: 's1', chat: 'Board deck', folder: '/proj', files: [{ abs: a }, { abs: '/etc/passwd' }] });
  store.saveNow();
  const again = new MadeStore(file);
  assert.equal(again.isKnown(a), true);
  assert.equal(again.isKnown('/etc/passwd'), false);
  const list = await again.forSession('s1');
  assert.deepEqual(list.map((x) => [x.name, x.chat, x.exists]), [['a.pdf', 'Board deck', true]]);
  assert.equal((await again.forFolder('/proj')).length, 1);
  assert.equal((await again.forFolder('/other')).length, 0);
});

// A Codex conversation's pictures come back from thread/read: one the user attached, and one
// Codex viewed itself. Both are shown by the chat panel from the messages this produces.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CodexSession, codexHistory } = require('../src/codex-session');

test('codexHistory keeps your pictures and the ones Codex viewed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchdesk-codex-history-'));
  const img = path.join(dir, 'shot.png');
  fs.writeFileSync(img, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==', 'base64'));
  const bin = path.join(dir, 'codex');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id === undefined) continue;
    const items = [
      { type: 'userMessage', content: [{ type: 'localImage', path: process.env.TEST_IMAGE }, { type: 'text', text: 'look at this' }] },
      { type: 'imageView', id: 'view-1', path: 'file://' + process.env.TEST_IMAGE },
    ];
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { thread: { turns: [{ items }] } } }) + '\\n');
  }
});
`
  );
  fs.chmodSync(bin, 0o755);

  const msgs = await codexHistory(bin, { TEST_IMAGE: img }, 'thread-1');

  assert.equal(msgs[0].role, 'user');
  assert.equal(msgs[0].text, 'look at this');
  assert.equal(msgs[0].images.length, 1);
  assert.equal(msgs[0].images[0].mediaType, 'image/png');
  assert.deepEqual(msgs[0].images[0].data, fs.readFileSync(img).toString('base64'));
  assert.deepEqual(msgs[1], { role: 'tool', id: 'view-1', name: 'Read', input: { file_path: img } });
  assert.equal(msgs[2].role, 'tool-result');
  assert.equal(msgs[2].content[0].type, 'image');
  assert.equal(msgs[2].content[0].source.media_type, 'image/png');
});

test('a live Codex turn shows a viewed picture and a tool result picture', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchdesk-codex-live-'));
  const img = path.join(dir, 'shot.png');
  fs.writeFileSync(img, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==', 'base64'));
  const bin = path.join(dir, 'codex');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require('fs');
let buf = '';
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\\n');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: {} });
    else if (msg.method === 'thread/start') send({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'thread-1' } } });
    else if (msg.method === 'turn/start') {
      send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'turn-1' } } });
      send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { type: 'imageView', id: 'view-1', path: 'file://' + process.env.TEST_IMAGE } } });
      const tool = { type: 'mcpToolCall', id: 'mcp-1', server: 'shots', tool: 'take', status: 'completed', arguments: {} };
      send({ jsonrpc: '2.0', method: 'item/started', params: { item: tool } });
      send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { ...tool, result: { content: [{ type: 'image', mimeType: 'image/png', data: fs.readFileSync(process.env.TEST_IMAGE).toString('base64') }, { type: 'text', text: 'there' }] } } } });
      send({ jsonrpc: '2.0', method: 'turn/completed', params: { turn: { status: 'completed' } } });
    }
  }
});
`
  );
  fs.chmodSync(bin, 0o755);

  const events = [];
  const session = new CodexSession({ bin, cwd: dir, env: { TEST_IMAGE: img }, mode: 'agent', onEvent: (ev) => events.push(ev), onPermission: async () => ({ behavior: 'deny' }), onExit: () => {} });
  await session.start();
  await session.send([{ type: 'text', text: 'look' }], 'agent');
  for (let i = 0; i < 100 && !events.some((e) => e.type === 'result'); i++) await new Promise((r) => setTimeout(r, 20));

  const tools = events.filter((e) => e.type === 'assistant' && (e.message.content || []).some((b) => b.type === 'tool_use')).map((e) => e.message.content[0]);
  assert.ok(tools.some((t) => t.id === 'view-1' && t.name === 'Read' && t.input.file_path === img), 'the viewed picture has a row');
  const results = events.filter((e) => e.type === 'user').map((e) => e.message.content[0]);
  const viewed = results.find((b) => b.tool_use_id === 'view-1');
  assert.equal(viewed.content[0].type, 'image');
  assert.equal(viewed.content[0].source.media_type, 'image/png');
  const mcp = results.find((b) => b.tool_use_id === 'mcp-1');
  assert.equal(mcp.content[0].type, 'image');
  assert.deepEqual(mcp.content[1], { type: 'text', text: 'there' });
  session.dispose();
});


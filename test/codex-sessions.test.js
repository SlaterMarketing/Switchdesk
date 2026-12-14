// thread/list only returns threads from the current model provider unless it is asked for all of
// them, which would hide chats started in another provider. The app asks for all.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { codexSessions } = require('../src/codex-session');

test('codexSessions lists chats from every model provider', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchdesk-codex-sessions-'));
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
    const all = [
      { id: 'current', name: 'Current provider chat', modelProvider: 'caveman', updatedAt: 2 },
      { id: 'other', name: 'Other provider chat', modelProvider: 'openai', updatedAt: 1 },
    ];
    const data = Array.isArray(msg.params && msg.params.modelProviders) ? all : all.filter((t) => t.modelProvider === 'caveman');
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { data } }) + '\\n');
  }
});
`
  );
  fs.chmodSync(bin, 0o755);

  const rows = await codexSessions(bin, {}, dir);

  assert.deepEqual(rows.map((r) => r.id), ['current', 'other']);
});

'use strict';
// Codex's MCP overrides surviving cmd.exe on Windows (issue #18), straight against src/winspawn.js
// and the overrides src/codex-session.js builds. cmd.exe isn't here, so the test plays its part:
// drop the ^ escapes, then split the line the way a Windows program (MSVC rules, as Node uses) does.
const test = require('node:test');
const assert = require('node:assert');
const { quoteArg, commandLine } = require('../src/winspawn');
const { mcpArgs } = require('../src/codex-session');

function cmdThenArgv(line) {
  const text = line.replace(/\^(.)/g, '$1');
  const out = [];
  let i = 0;
  while (i < text.length) {
    while (text[i] === ' ') i++;
    if (i >= text.length) break;
    let arg = '';
    let quoted = false;
    for (; i < text.length && (quoted || text[i] !== ' '); i++) {
      let n = 0;
      while (text[i] === '\\') n++, i++;
      if (text[i] === '"') {
        arg += '\\'.repeat(Math.floor(n / 2));
        if (n % 2) arg += '"';
        else quoted = !quoted;
      } else {
        arg += '\\'.repeat(n);
        if (i < text.length && (quoted || text[i] !== ' ')) arg += text[i];
        else i--;
      }
    }
    out.push(arg);
  }
  return out;
}

const script = 'C:\\Users\\Jo Smith\\AppData\\Local\\Programs\\switchdesk\\resources\\app.asar.unpacked\\src\\preview-mcp.js';
const spec = { name: 'switchdesk-preview', command: 'C:\\Users\\Jo Smith\\AppData\\Local\\Programs\\switchdesk\\Switchdesk.exe', args: [script], env: { ELECTRON_RUN_AS_NODE: '1', SWITCHDESK_PREVIEW_URL: 'http://127.0.0.1:5123/x?a=1&b=2' } };

test('MCP overrides use TOML literal strings, so no double quotes need to reach Codex', () => {
  const args = mcpArgs(spec);
  assert.deepStrictEqual(args.slice(0, 4), ['-c', `mcp_servers.switchdesk_preview.command='${spec.command}'`, '-c', `mcp_servers.switchdesk_preview.args=['${script}']`]);
  assert.ok(args.includes(`mcp_servers.switchdesk_preview.env.SWITCHDESK_PREVIEW_URL='${spec.env.SWITCHDESK_PREVIEW_URL}'`));
  assert.ok(!args.join(' ').includes('"'));
});

test("a value with a ' falls back to a JSON string", () => {
  const args = mcpArgs({ name: 'p', command: "C:\\Users\\O'Neil\\x.exe", args: [] });
  assert.strictEqual(args[1], `mcp_servers.p.command=${JSON.stringify("C:\\Users\\O'Neil\\x.exe")}`);
  assert.strictEqual(args[3], 'mcp_servers.p.args=[]');
});

test('every argument reaches the program whole, through cmd.exe', () => {
  const args = ['app-server', ...mcpArgs(spec), 'a "quoted" word', 'ends in \\', 'x & echo pwned', '50%', '(paren)'];
  const line = commandLine('C:\\Users\\Jo Smith\\AppData\\Roaming\\npm\\codex.cmd', args);
  const [bin, ...got] = cmdThenArgv(line);
  assert.strictEqual(bin, 'C:\\Users\\Jo Smith\\AppData\\Roaming\\npm\\codex.cmd');
  assert.deepStrictEqual(got, args);
});

test('cmd.exe metacharacters are all escaped outside quotes', () => {
  const q = quoteArg('a&b|c<d>e');
  assert.strictEqual(q, '^"a^&b^|c^<d^>e^"');
});

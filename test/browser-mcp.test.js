'use strict';
const test = require('node:test');
const assert = require('node:assert');
const browserMcp = require('../src/browser-mcp');

test('the browser server listens on this computer only, with one profile for every chat', () => {
  const args = browserMcp.argsFor({ port: 4321, profileDir: '/data/browser-profile', env: { DISPLAY: ':1' } });
  assert.match(args[0], /@playwright[\\/]mcp[\\/]cli\.js$/);
  assert.deepStrictEqual(args.slice(1, 5), ['--port', '4321', '--host', '127.0.0.1']);
  assert.ok(args.includes('--shared-browser-context'));
  assert.strictEqual(args[args.indexOf('--user-data-dir') + 1], '/data/browser-profile');
  assert.strictEqual(args[args.indexOf('--browser') + 1], 'chrome');
  assert.ok(!args.includes('--headless'));
});

test("the browser's own environment variables win over Switchdesk's flags", () => {
  const args = browserMcp.argsFor({ port: 1, profileDir: '/p', env: { DISPLAY: ':1', PLAYWRIGHT_MCP_BROWSER: 'msedge' } });
  assert.ok(!args.includes('--browser'));
});

test('a Linux server with no screen runs the browser headless', { skip: process.platform !== 'linux' }, () => {
  assert.ok(browserMcp.argsFor({ port: 1, profileDir: '/p', env: {} }).includes('--headless'));
  assert.ok(!browserMcp.argsFor({ port: 1, profileDir: '/p', env: { PLAYWRIGHT_MCP_HEADLESS: 'false' } }).includes('--headless'));
});

test('a chat reaches it over HTTP', () => {
  assert.deepStrictEqual(browserMcp.configFor('http://127.0.0.1:9/mcp'), { type: 'http', url: 'http://127.0.0.1:9/mcp' });
});

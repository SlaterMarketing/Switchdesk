'use strict';

// The browser for Claude chats: one Playwright MCP server (Microsoft's @playwright/mcp) that
// Switchdesk runs for all its chats, over HTTP on this computer only. It opens, reads, clicks and
// fills pages in Chrome. Every chat shares one browser profile (kept in Switchdesk's data folder),
// so a site you sign in to there stays signed in for the next chat. It's started the first time a
// chat needs it and stopped when Switchdesk quits.
//
// It takes the place of Claude in Chrome (--chrome). A chat with Claude in Chrome also gets
// Chrome's safety rules for the whole chat, one of them never to enter keys or tokens anywhere,
// which stopped chats from setting a Worker's secrets even when asked.

const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');

let server = null; // { child, url, ready }

function cliPath() {
  return path.join(path.dirname(require.resolve('@playwright/mcp/package.json')), 'cli.js').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function waitForPort(port, child, ms) {
  const until = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      if (child.exitCode !== null) return reject(new Error(`The browser tools stopped as they started (exit ${child.exitCode}).`));
      const sock = net.connect(port, '127.0.0.1');
      sock.once('connect', () => (sock.destroy(), resolve()));
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > until) return reject(new Error('The browser tools took too long to start.'));
        setTimeout(tryOnce, 150);
      });
    };
    tryOnce();
  });
}

// The flags for the server. A PLAYWRIGHT_MCP_* variable in Switchdesk's environment (the browser,
// --no-sandbox in a container, headless, a proxy) is read by the server itself, so a flag is only
// given here where there's no such variable.
function argsFor({ port, profileDir, env }) {
  const args = [cliPath(), '--port', String(port), '--host', '127.0.0.1', '--shared-browser-context', '--user-data-dir', profileDir];
  if (!env.PLAYWRIGHT_MCP_BROWSER && !env.PLAYWRIGHT_MCP_EXECUTABLE_PATH) args.push('--browser', 'chrome');
  // A server with no screen: no window to open, so the browser runs headless.
  if (process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY && !env.PLAYWRIGHT_MCP_HEADLESS) args.push('--headless');
  return args;
}

// The URL of the running server, starting it first if need be.
async function ensure({ dataDir, execPath = process.execPath, env = process.env, log = () => {} }) {
  if (server && server.child.exitCode === null) return server.ready;
  const port = await freePort();
  const profileDir = path.join(dataDir, 'browser-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  const child = spawn(execPath, argsFor({ port, profileDir, env }), {
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const url = `http://127.0.0.1:${port}/mcp`;
  child.stdout.on('data', (d) => log(String(d)));
  child.stderr.on('data', (d) => log(String(d)));
  const me = { child, url, ready: null };
  me.ready = waitForPort(port, child, 20e3).then(
    () => url,
    (e) => {
      child.kill();
      if (server === me) server = null;
      throw e;
    }
  );
  child.on('exit', () => server === me && (server = null));
  server = me;
  return me.ready;
}

// For Claude Code's --mcp-config.
const configFor = (url) => ({ type: 'http', url });

function stop() {
  if (server) server.child.kill();
  server = null;
}

module.exports = { ensure, configFor, stop, argsFor, NAME: 'browser' };

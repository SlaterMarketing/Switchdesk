#!/usr/bin/env node
// Switchdesk Host: runs Switchdesk's chats on a server (see src/host/host.js), and serves the phone
// page and the API Switchdesk on your computer connects to. Needs Node 18+ and Claude Code, signed in,
// on the same machine.
//
//   switchdesk-host              start it
//   switchdesk-host token        print the token Switchdesk on your computer signs in with
//
// Settings come from the environment, and from <data>/settings.json for the permission rules:
//   SWITCHDESK_HOST_DIR      where chats and the token are kept      (~/.switchdesk-host)
//   SWITCHDESK_PROJECTS      the projects folder, one folder each    (~/projects)
//   SWITCHDESK_HOST_PORT     port                                    (7420)
//   SWITCHDESK_HOST_BIND     address to listen on                    (0.0.0.0)
//   SWITCHDESK_HOST_NAME     the name Switchdesk shows for it        (the hostname)
//   SWITCHDESK_HOST_TOKEN    the sign-in token, instead of a generated one
//   SWITCHDESK_PUBLIC_URL    its https address, for notification links and secure cookies
//   SWITCHDESK_NTFY          an ntfy topic URL to notify, with SWITCHDESK_NTFY_TOKEN if it needs one
//   SWITCHDESK_WEBHOOK       a URL to POST JSON to when a chat needs you or is done
//   SWITCHDESK_NOTIFY_DONE   "0" to only notify when a chat needs you
//   CLAUDE_BIN               the claude CLI, if it isn't on PATH
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Host } = require('../src/host/host');
const { createNotifier } = require('../src/host/notify');
const { createPhoneServer } = require('../src/phone');
const cli = require('../src/claude-cli');

const env = process.env;
const dataDir = path.resolve(env.SWITCHDESK_HOST_DIR || path.join(os.homedir(), '.switchdesk-host'));
const log = (...a) => console.log(new Date().toISOString(), ...a);

function token() {
  if (env.SWITCHDESK_HOST_TOKEN) return env.SWITCHDESK_HOST_TOKEN;
  const file = path.join(dataDir, 'token');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    fs.mkdirSync(dataDir, { recursive: true });
    const t = crypto.randomBytes(24).toString('base64url');
    fs.writeFileSync(file, t, { mode: 0o600 });
    return t;
  }
}

function settings() {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') log(`Couldn't read settings.json, so the defaults are used: ${e.message}`);
    return {};
  }
}

async function main() {
  if (process.argv[2] === '--version') return console.log(require('../package.json').version);
  if (process.argv[2] === 'token') return console.log(token());
  const claudeBin = await cli.findClaude(env.CLAUDE_BIN);
  if (!claudeBin) throw new Error('Claude Code isn\'t installed here. Install it (curl -fsSL https://claude.ai/install.sh | bash) and sign in with `claude`, then start this again.');
  const publicUrl = env.SWITCHDESK_PUBLIC_URL || '';
  const notify = createNotifier({ ntfy: env.SWITCHDESK_NTFY, ntfyToken: env.SWITCHDESK_NTFY_TOKEN, webhook: env.SWITCHDESK_WEBHOOK, publicUrl, onDone: env.SWITCHDESK_NOTIFY_DONE !== '0', log });
  const host = new Host({
    dataDir,
    projectsDir: path.resolve(env.SWITCHDESK_PROJECTS || path.join(os.homedir(), 'projects')),
    home: os.homedir(),
    claudeBin,
    name: env.SWITCHDESK_HOST_NAME || os.hostname(),
    settings: settings(),
    notify: (n) => notify(n).catch((e) => log(`Notification failed: ${e.message}`)),
  });
  const server = await createPhoneServer({ ask: (what, args) => host.ask(what, args), token: token(), port: Number(env.SWITCHDESK_HOST_PORT) || 7420, host: env.SWITCHDESK_HOST_BIND || '0.0.0.0', secureCookie: publicUrl.startsWith('https:'), attachments: false });
  log(`Switchdesk Host is running on port ${server.port}, with Claude Code at ${claudeBin}.`);
  log(`Chats are kept in ${dataDir}. ${host.chats.size} chat(s) loaded.`);
  log(`To sign in on your phone, open ${publicUrl || `http://<this server>:${server.port}`} and type ${server.pairCode().code} (good for 10 minutes).`);
  log(`To add it to Switchdesk on your computer: Settings → Servers, with this address and the token from \`switchdesk-host token\`.`);
  const stop = async () => {
    log('Stopping.');
    host.shutdown();
    await server.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});

// Scheduled tasks on Switchdesk on a server (--serve): they run in the main process with no screen
// open, each as a chat in its folder, and what the run did is kept in the settings.
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FAKES = path.join(__dirname, 'fake-claude');

test('a due scheduled task runs on the server with no screen open', { timeout: 120000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-sched-'));
  const home = path.join(tmp, 'home');
  const folder = path.join(tmp, 'tasks');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'AGENTS.md'), '# Tasks\n');
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  const data = path.join(tmp, 'data');
  fs.mkdirSync(data);
  // Its own Claude Code settings, held to tighter rules than the server's other chats.
  const ownSettings = path.join(tmp, 'inbox-settings.json');
  fs.writeFileSync(ownSettings, JSON.stringify({ permissions: { deny: ['Bash'] } }));
  const schedule = { settingsFile: ownSettings, id: 'inbox', title: 'Client inbox check', prompt: 'Check the inboxes.', folder, every: 'hours', hours: 1, mode: 'agent', agent: 'claude', enabled: true, created: Date.now() - 2 * 3600e3, lastRun: Date.now() - 2 * 3600e3 };
  const paused = { ...schedule, id: 'paused', title: 'Paused one', enabled: false };
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ claudePath: path.join(FAKES, 'claude'), permissions: { skipAll: true }, schedules: [schedule, paused] }));
  const agentDir = path.join(tmp, 'agent');
  const env = {
    ...process.env,
    HOME: home,
    PATH: [FAKES, bin, ...process.env.PATH.split(path.delimiter).filter((d) => !fs.existsSync(path.join(d, 'claude')))].join(path.delimiter),
    SWITCHDESK_USER_DATA: data,
    FAKE_AGENT_DIR: agentDir,
    SWITCHDESK_WEB_TOKEN: 'test-web-token-1234567890',
    SWITCHDESK_WEB_PORT: '0',
    SWITCHDESK_WEB_BIND: '127.0.0.1',
    SWITCHDESK_PROJECTS: path.join(tmp, 'projects'),
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
  };
  delete env.NODE_OPTIONS;
  const app = spawn(require('electron'), [ROOT, '--serve', '--no-sandbox'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => app.kill());
  let out = '';
  const saw = (re, ms = 60000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Didn't see ${re}:\n${out}`)), ms);
      const read = () => re.test(out) && (clearTimeout(timer), resolve());
      app.stdout.on('data', (c) => ((out += c), read()));
      app.stderr.on('data', (c) => ((out += c), read()));
      read();
    });
  await saw(/serving on port \d+/);
  await saw(/Scheduled task "Client inbox check" finished/);
  assert.doesNotMatch(out, /Paused one/);

  // Claude ran in the task's folder, given the prompt.
  const runs = fs.readFileSync(path.join(agentDir, 'claude-runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const run = runs.find((r) => r.args && r.args.includes('-p'));
  assert.ok(run, JSON.stringify(runs));
  const extra = JSON.parse(run.args[run.args.indexOf('--settings') + 1]);
  assert.deepEqual(extra.permissions.deny, ['Bash'], 'the task brought its own settings');

  // The run is recorded, and the page is told the server runs schedules.
  await new Promise((r) => setTimeout(r, 2500)); // settings are saved a moment after they change
  const settings = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'));
  const saved = settings.schedules.find((s) => s.id === 'inbox');
  assert.equal(settings.schedulesOnServer, true);
  assert.equal(saved.lastResult, 'done');
  assert.equal(saved.running, false);
  assert.match(saved.lastChat, /^fake-claude-/);
  assert.ok(saved.lastRun > schedule.lastRun);
  assert.equal(settings.schedules.find((s) => s.id === 'paused').lastRun, paused.lastRun);
});

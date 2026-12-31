'use strict';
// Agents crediting themselves in commits and PRs, straight against src/attribution.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'switchdesk-attribution-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
delete process.env.COPILOT_HOME;
const attribution = require('../src/attribution');

const copilot = path.join(home, '.copilot', 'settings.json');
const cursor = path.join(home, '.cursor', 'cli-config.json');
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

test('off by default: Claude Code gets empty attribution and other agents an instruction', () => {
  assert.deepStrictEqual(attribution.claudeSettings({}), { attribution: { commit: '', pr: '', sessionUrl: false } });
  assert.match(attribution.instruction({}), /Co-authored-by/);
  assert.deepStrictEqual(attribution.claudeSettings({ agentCredit: true }), {});
  assert.strictEqual(attribution.instruction({ agentCredit: true }), '');
});

test("agents that aren't set up are left alone", () => {
  assert.deepStrictEqual(attribution.syncAll(false, {}), {});
  assert.ok(!fs.existsSync(path.join(home, '.copilot')));
});

test('turns Copilot and Cursor attribution off, and puts back what was there', () => {
  fs.mkdirSync(path.dirname(copilot), { recursive: true });
  fs.mkdirSync(path.dirname(cursor), { recursive: true });
  fs.writeFileSync(copilot, JSON.stringify({ model: 'gpt-5' }));
  fs.writeFileSync(cursor, JSON.stringify({ version: 1, attribution: { attributeCommitsToAgent: true }, permissions: { allow: ['Shell(ls)'] } }));

  const saved = attribution.syncAll(false, {});
  assert.deepStrictEqual(read(copilot), { model: 'gpt-5', includeCoAuthoredBy: false });
  assert.deepStrictEqual(read(cursor), { version: 1, attribution: { attributeCommitsToAgent: false, attributePRsToAgent: false }, permissions: { allow: ['Shell(ls)'] } });
  // Running again changes nothing.
  assert.strictEqual(attribution.syncAll(false, saved), saved);

  const after = attribution.syncAll(true, saved);
  assert.deepStrictEqual(after, {});
  assert.deepStrictEqual(read(copilot), { model: 'gpt-5' });
  assert.deepStrictEqual(read(cursor), { version: 1, attribution: { attributeCommitsToAgent: true }, permissions: { allow: ['Shell(ls)'] } });
});

test("a value the user set themselves isn't overwritten when credit goes back on", () => {
  fs.writeFileSync(copilot, JSON.stringify({ includeCoAuthoredBy: false }));
  const saved = attribution.syncFile('copilot', false, {});
  assert.deepStrictEqual(saved, {}); // already off: nothing to put back
  assert.deepStrictEqual(attribution.syncFile('copilot', true, saved), {});
  assert.deepStrictEqual(read(copilot), { includeCoAuthoredBy: false });
});

test("a config file that isn't JSON is left alone", () => {
  fs.writeFileSync(cursor, '{ not json');
  assert.deepStrictEqual(attribution.syncFile('cursor', false, {}), {});
  assert.strictEqual(fs.readFileSync(cursor, 'utf8'), '{ not json');
});

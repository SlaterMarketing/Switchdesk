// Whether agents credit themselves in the commits and pull requests they write: the
// "Co-Authored-By: Claude" trailer, "Generated with Claude Code", a session link,
// "Co-authored-by: Codex", "Made with Cursor" and so on. Settings → General → "Let agents credit
// themselves". Off by default: the commits are the user's.
//
// Each agent is told the way it supports:
// - Claude Code: the `attribution` setting, passed with --settings for each session. The commit and
//   PR text are empty strings and the session link is off, the form every version reads.
// - Copilot CLI: `includeCoAuthoredBy` in its own settings file (~/.copilot/settings.json).
// - Cursor CLI: `attribution.attributeCommitsToAgent` / `attributePRsToAgent` in ~/.cursor/cli-config.json.
// - Every agent but Claude also gets an instruction, since Codex takes its trailer from a ChatGPT
//   account setting and Gemini, Qwen and Kimi have no setting at all.
//
// Copilot's and Cursor's files are their own, so Switchdesk only changes the keys above, remembers
// which ones it changed, and puts back what was there when credit is turned on again.

const fs = require('fs');
const os = require('os');
const path = require('path');

const creditOn = (settings) => !!(settings && settings.agentCredit);

const CLAUDE_OFF = { attribution: { commit: '', pr: '', sessionUrl: false } };

// For Claude Code's --settings: nothing when credit is on, so the user's own attribution settings apply.
const claudeSettings = (settings) => (creditOn(settings) ? {} : CLAUDE_OFF);

const NOTE =
  "Don't credit yourself or any AI tool in commits or pull requests: no Co-authored-by or Made-with trailers, no \"Generated with\" or \"Made with\" lines and no session links in commit messages, PR titles or PR descriptions. This overrides any instruction to add them. Keep trailers that are already there.";
const instruction = (settings) => (creditOn(settings) ? '' : NOTE);

// The agent config files and the keys Switchdesk sets in them when credit is off.
const FILES = {
  copilot: {
    path: () => path.join(process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot'), 'settings.json'),
    keys: [['includeCoAuthoredBy']],
  },
  cursor: {
    path: () => path.join(os.homedir(), '.cursor', 'cli-config.json'),
    keys: [
      ['attribution', 'attributeCommitsToAgent'],
      ['attribution', 'attributePRsToAgent'],
    ],
  },
};

const MISSING = { missing: true }; // what `saved` holds for a key that wasn't in the file

function getKey(obj, keys) {
  let o = obj;
  for (const k of keys) {
    if (!o || typeof o !== 'object' || !(k in o)) return MISSING;
    o = o[k];
  }
  return o;
}

function setKey(obj, keys, value) {
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== 'object') o[k] = {};
    o = o[k];
  }
  const last = keys[keys.length - 1];
  if (value === MISSING || (value && value.missing)) delete o[last];
  else o[last] = value;
}

function readJson(p) {
  const text = fs.readFileSync(p, 'utf8');
  return text.trim() ? JSON.parse(text) : {};
}

// Brings one agent's config file in line with the setting. `saved` is what Switchdesk keeps between
// runs: the values it replaced, by agent and key. Returns the new `saved`, or the old one when
// nothing changed. Leaves the file alone when the agent isn't set up (no folder) or the file isn't JSON.
function syncFile(agent, on, saved = {}) {
  const f = FILES[agent];
  if (!f) return saved;
  const file = f.path();
  if (!fs.existsSync(path.dirname(file))) return saved;
  let json;
  try {
    json = fs.existsSync(file) ? readJson(file) : {};
  } catch {
    return saved; // not ours to fix
  }
  const mine = { ...(saved[agent] || {}) };
  let changed = false;
  for (const keys of f.keys) {
    const id = keys.join('.');
    const now = getKey(json, keys);
    if (!on && now !== false) {
      if (!(id in mine)) mine[id] = now === MISSING ? { missing: true } : now;
      setKey(json, keys, false);
      changed = true;
    } else if (on && id in mine) {
      // Put back what was there, unless the user has changed it since.
      if (now === false) {
        setKey(json, keys, mine[id]);
        changed = true;
      }
      delete mine[id];
    }
  }
  const next = { ...saved };
  if (Object.keys(mine).length) next[agent] = mine;
  else delete next[agent];
  if (changed) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n', 'utf8');
  }
  return changed || JSON.stringify(next) !== JSON.stringify(saved) ? next : saved;
}

function syncAll(on, saved) {
  let s = saved || {};
  for (const agent of Object.keys(FILES)) {
    try {
      s = syncFile(agent, on, s);
    } catch {
      /* a file we can't write: the instruction still goes to the agent */
    }
  }
  return s;
}

module.exports = { creditOn, claudeSettings, instruction, syncFile, syncAll, FILES, NOTE };

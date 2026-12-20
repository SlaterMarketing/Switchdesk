// The coding agents Switchdesk can run. Each is the vendor's own CLI on this computer, signed in
// by the user with that CLI's own login (or, for API-key models, the user's own key passed in
// the environment). Switchdesk never handles subscription logins or tokens.

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { safeStorage } = require('electron');
const cli = require('./claude-cli');

const isWin = process.platform === 'win32';
const npmInstall = (pkg) => `npm install -g ${pkg}`;

// kind: how the app talks to it. key: which saved API key it needs, if any.
const AGENTS = {
  claude: { label: 'Claude', vendor: 'Anthropic', kind: 'claude', bins: ['claude'] },
  codex: {
    label: 'Codex',
    vendor: 'OpenAI',
    kind: 'codex',
    bins: ['codex'],
    install: () => npmInstall('@openai/codex'),
    login: ['login'],
    help: 'Signs in with your ChatGPT plan (Plus, Pro, Business) or an OpenAI API key.',
  },
  kimi: {
    label: 'Kimi',
    vendor: 'Moonshot',
    kind: 'acp',
    bins: ['kimi'],
    args: ['acp'],
    install: () => (isWin ? 'irm https://code.kimi.com/kimi-code/install.ps1 | iex' : 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash'),
    login: ['login'],
    help: 'Signs in with your Kimi Code membership.',
  },
  cursor: {
    label: 'Cursor',
    vendor: 'Anysphere',
    kind: 'acp',
    // The CLI is called `agent`, with `cursor-agent` kept as an alias. Look for the specific name
    // first, and only trust a bare `agent` in Cursor's own install folder.
    bins: ['cursor-agent'],
    extraPaths: () => (isWin ? [path.join(os.homedir(), '.local', 'bin', 'agent.exe'), path.join(process.env.LOCALAPPDATA || '', 'cursor-agent', 'agent.cmd'), path.join(process.env.LOCALAPPDATA || '', 'cursor-agent', 'cursor-agent.cmd')] : [path.join(os.homedir(), '.local', 'bin', 'agent')]),
    args: ['acp'],
    authMethod: 'cursor_login',
    statusArgs: ['status'], // checking over ACP could start a browser sign-in, so ask the CLI
    install: () => (isWin ? "irm 'https://cursor.com/install?win32=true' | iex" : 'curl https://cursor.com/install -fsS | bash'),
    login: ['login'],
    help: 'Runs Cursor\'s own command-line agent with your Cursor plan, through the connection Cursor provides for other editors.',
  },
  copilot: {
    label: 'Copilot',
    vendor: 'GitHub',
    kind: 'acp',
    bins: ['copilot'],
    args: ['--acp'],
    install: () => npmInstall('@github/copilot'),
    login: ['login'],
    help: 'Runs GitHub Copilot CLI with your Copilot plan (including Copilot Free), through the connection Copilot provides for other editors.',
  },
  gemini: {
    ownRulesFile: true, // reads GEMINI.md or QWEN.md, not AGENTS.md: the app passes AGENTS.md on
    label: 'Gemini',
    vendor: 'Google',
    kind: 'acp',
    bins: ['gemini'],
    args: ['--acp'],
    dirsArg: '--include-directories', // the workspace's other folders
    install: () => npmInstall('@google/gemini-cli'),
    key: { name: 'Gemini API key', url: 'https://aistudio.google.com/apikey' },
    env: (k, o) => ({ GEMINI_API_KEY: k, ...(o.model ? { GEMINI_MODEL: o.model } : {}) }),
    help: 'Runs Gemini CLI with your own Gemini API key (pay as you go). Google doesn\'t allow apps like this to use a Google-account sign-in.',
  },
  qwen: {
    ownRulesFile: true, // reads GEMINI.md or QWEN.md, not AGENTS.md: the app passes AGENTS.md on
    label: 'Qwen',
    vendor: 'Alibaba',
    kind: 'acp',
    bins: ['qwen'],
    args: ['--acp', '--auth-type', 'openai'],
    dirsArg: '--include-directories', // the workspace's other folders
    install: () => npmInstall('@qwen-code/qwen-code'),
    key: { name: 'Alibaba Cloud Model Studio API key', url: 'https://modelstudio.console.alibabacloud.com/' },
    defaults: { baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', model: 'qwen3-coder-plus' },
    env: (k, o) => ({ OPENAI_API_KEY: k, OPENAI_BASE_URL: o.baseUrl, OPENAI_MODEL: o.model }),
    help: 'Runs Qwen Code with your own Alibaba Cloud API key.',
  },
  deepseek: {
    ownRulesFile: true, // reads GEMINI.md or QWEN.md, not AGENTS.md: the app passes AGENTS.md on
    label: 'DeepSeek',
    vendor: 'DeepSeek',
    kind: 'acp',
    bins: ['qwen'],
    args: ['--acp', '--auth-type', 'openai'],
    dirsArg: '--include-directories', // the workspace's other folders
    install: () => npmInstall('@qwen-code/qwen-code'),
    key: { name: 'DeepSeek API key', url: 'https://platform.deepseek.com/api_keys' },
    defaults: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    env: (k, o) => ({ OPENAI_API_KEY: k, OPENAI_BASE_URL: o.baseUrl, OPENAI_MODEL: o.model }),
    help: 'Runs DeepSeek models in Qwen Code (open source) with your own DeepSeek API key.',
  },
  openwebui: {
    ownRulesFile: true, // reads GEMINI.md or QWEN.md, not AGENTS.md: the app passes AGENTS.md on
    label: 'Open WebUI',
    vendor: 'Open WebUI',
    kind: 'acp',
    bins: ['qwen'],
    args: ['--acp', '--auth-type', 'openai'],
    dirsArg: '--include-directories', // the workspace's other folders
    install: () => npmInstall('@qwen-code/qwen-code'),
    // Your own Open WebUI (on your computer, a server or a Hugging Face Space): its OpenAI-compatible
    // API is at <address>/api, with an API key from Settings → Account in Open WebUI.
    key: { name: 'Open WebUI API key', where: 'Settings → Account → API keys in your Open WebUI' },
    needsBaseUrl: true,
    listsModels: true,
    defaults: { baseUrl: '', model: '' },
    env: (k, o) => ({ OPENAI_API_KEY: k, OPENAI_BASE_URL: openWebuiBase(o.baseUrl), OPENAI_MODEL: o.model }),
    help: 'Runs the models on your own Open WebUI (on your computer, a server or a Hugging Face Space) in Qwen Code, with an Open WebUI API key.',
  },
  venice: {
    ownRulesFile: true, // reads GEMINI.md or QWEN.md, not AGENTS.md: the app passes AGENTS.md on
    label: 'Venice',
    vendor: 'Venice AI',
    kind: 'acp',
    bins: ['qwen'],
    args: ['--acp', '--auth-type', 'openai'],
    dirsArg: '--include-directories', // the workspace's other folders
    install: () => npmInstall('@qwen-code/qwen-code'),
    // Venice's API is OpenAI-compatible. Its models change often, so the Model menu lists them from
    // /models, keeping the ones that can call tools (an agent needs that).
    key: { name: 'Venice API key', url: 'https://venice.ai/settings/api' },
    listsModels: true,
    modelsPath: '/models?type=text',
    defaults: { baseUrl: 'https://api.venice.ai/api/v1', model: 'z-ai-glm-5-3' },
    env: (k, o) => ({ OPENAI_API_KEY: k, OPENAI_BASE_URL: o.baseUrl, OPENAI_MODEL: o.model }),
    help: 'Runs Venice AI\'s models in Qwen Code (open source) with your own Venice API key.',
  },
};

// Open WebUI's OpenAI-compatible API is under /api. Takes the address as you'd open it in a browser
// (https://you-open-webui.hf.space) or the API address itself.
function openWebuiBase(url) {
  const u = String(url || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (!u) return '';
  return /\/(api|v1)$/i.test(u) ? u : `${u}/api`;
}

// The OpenAI-compatible API address an agent's runs use.
function apiBase(settings, id, account) {
  const o = options(settings, id, account);
  return id === 'openwebui' ? openWebuiBase(o.baseUrl) : String(o.baseUrl || '').trim().replace(/\/+$/, '');
}

// ---------- finding the CLIs

function candidates(name) {
  const home = os.homedir();
  if (isWin) {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [
      path.join(home, '.local', 'bin', `${name}.exe`),
      path.join(appData, 'npm', `${name}.cmd`),
      path.join(local, 'Programs', name, `${name}.exe`),
      path.join(home, `.${name}`, 'bin', `${name}.exe`),
      path.join(home, '.kimi-code', 'bin', `${name}.exe`),
    ];
  }
  return [path.join(home, '.local', 'bin', name), path.join(home, '.npm-global', 'bin', name), path.join(home, `.${name}`, 'bin', name), path.join(home, '.kimi-code', 'bin', name), '/opt/homebrew/bin/' + name, '/usr/local/bin/' + name, '/usr/bin/' + name];
}

async function findBin(id, settings) {
  const a = AGENTS[id];
  if (!a) return null;
  if (id === 'claude') return cli.findClaude(settings.claudePath);
  const override = (settings.agentPaths || {})[id];
  if (override && fs.existsSync(override)) return override;
  for (const p of a.extraPaths ? a.extraPaths() : []) if (p && fs.existsSync(p)) return p;
  return findCommand(a.bins);
}

// The first of these commands found in the usual install folders or on PATH.
async function findCommand(names) {
  for (const name of names) {
    for (const p of candidates(name)) if (fs.existsSync(p)) return p;
    const env = await cli.childEnv();
    const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    for (const dir of (env[pathKey] || '').split(path.delimiter)) {
      for (const n of isWin ? [`${name}.exe`, `${name}.cmd`] : [name]) {
        const p = path.join(dir, n);
        if (dir && fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

// ---------- API keys, kept encrypted with the operating system's keychain

function readKey(settings, id, account) {
  const saved = isMainAccount(account) ? (settings.apiKeys || {})[id] : findAccount(settings, id, account);
  if (!saved || !saved.key) return '';
  try {
    return saved.enc && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(saved.key, 'base64')) : saved.enc ? '' : saved.key;
  } catch {
    return '';
  }
}

function sealKey(key) {
  if (!key) return null;
  if (safeStorage.isEncryptionAvailable()) return { key: safeStorage.encryptString(key).toString('base64'), enc: true };
  return { key, enc: false };
}

function options(settings, id, account) {
  const a = AGENTS[id];
  const saved = (isMainAccount(account) ? (settings.apiKeys || {})[id] : findAccount(settings, id, account)) || {};
  return { ...(a.defaults || {}), ...(saved.baseUrl ? { baseUrl: saved.baseUrl } : {}), ...(saved.model ? { model: saved.model } : {}) };
}

// Environment for one run of an agent. model overrides the saved default where the CLI reads it.
function envFor(settings, id, model, account) {
  const a = AGENTS[id];
  if (!a) return {};
  account = findAccount(settings, id, account) ? account : MAIN;
  const home = HOME_VAR[id] && !isMainAccount(account) ? { [HOME_VAR[id]]: accountDir(id, account) } : {};
  if (!a.env) return home;
  const o = options(settings, id, account);
  if (model) o.model = model;
  return { ...a.env(readKey(settings, id, account), o), ...home };
}

// ---------- extra accounts for every agent (Claude's are in accounts.js)
//
// An agent that signs in keeps its login in a config folder, and each CLI has a variable that moves
// it, so each extra account gets its own folder: its own login and history, never mixed with the
// main one. API-key agents (Gemini, Qwen, DeepSeek) keep a key per account instead.

const MAIN = 'default';
const HOME_VAR = { codex: 'CODEX_HOME', kimi: 'KIMI_SHARE_DIR', copilot: 'COPILOT_HOME', cursor: 'CURSOR_CONFIG_DIR' };
// What a new account copies from the main one, so it behaves the same (never the login itself).
const COPY = {
  codex: { from: () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), items: ['config.toml', 'AGENTS.md', 'prompts', 'skills', 'rules'] },
  kimi: { from: () => process.env.KIMI_SHARE_DIR || path.join(os.homedir(), '.kimi'), items: ['mcp.json'] },
  copilot: { from: () => process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot'), items: ['mcp-config.json', 'agents', 'copilot-instructions.md'] },
};
let accountsBase = path.join(os.homedir(), '.switchdesk-agent-accounts');
const setAccountsBase = (dir) => (accountsBase = dir);
const isMainAccount = (account) => !account || account === MAIN;
const canAddAccounts = (id) => !!(AGENTS[id] && id !== 'claude' && (HOME_VAR[id] || AGENTS[id].key));
const accountDir = (id, account) => path.join(accountsBase, id, String(account).replace(/[^\w-]/g, ''));

function findAccount(settings, id, account) {
  if (isMainAccount(account)) return { id: MAIN };
  return ((settings.agentAccounts || {})[id] || []).find((x) => x && x.id === account) || null;
}

// [{ id, name }] for an agent, main account first.
function accountsOf(settings, id) {
  const extra = ((settings.agentAccounts || {})[id] || []).filter((x) => x && x.id);
  return [{ id: MAIN, name: ((settings.agentMainNames || {})[id]) || 'Main account' }, ...extra.map((x) => ({ id: x.id, name: x.name }))];
}

async function createAccount(id, name) {
  const account = { id: `acct-${require('crypto').randomBytes(4).toString('hex')}`, name: String(name || 'Account').trim().slice(0, 40) || 'Account' };
  if (HOME_VAR[id]) {
    const dir = accountDir(id, account.id);
    await fs.promises.mkdir(dir, { recursive: true });
    const copy = COPY[id];
    for (const item of copy ? copy.items : []) {
      await fs.promises.cp(path.join(copy.from(), item), path.join(dir, item), { recursive: true, errorOnExist: false }).catch(() => {});
    }
  }
  return account;
}

async function removeAccount(id, account) {
  if (isMainAccount(account)) throw new Error("The main account can't be removed.");
  const dir = accountDir(id, account);
  const rel = path.relative(accountsBase, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Not a Switchdesk account folder.');
  await fs.promises.rm(dir, { recursive: true, force: true });
}

// A command for the app's terminal that runs as an account: PowerShell on Windows, sh elsewhere.
function withEnv(cmd, env) {
  const vars = Object.entries(env || {});
  if (!vars.length) return cmd;
  if (isWin) return `${vars.map(([k, v]) => `$env:${k}='${String(v).replace(/'/g, "''")}'`).join('; ')}; ${cmd}`;
  return `${vars.map(([k, v]) => `${k}='${String(v).replace(/'/g, "'\\''")}'`).join(' ')} ${cmd}`;
}

function commandLine(bin, args) {
  const q = (s) => (/[\s"']/.test(s) ? (isWin ? `& "${s}"` : `'${s}'`) : s);
  return [q(bin), ...args].join(' ');
}

// `<cli> status`: signed in unless it says otherwise.
async function cliStatus(bin, args, extraEnv) {
  const env = await cli.childEnv(extraEnv || {});
  return new Promise((resolve) => {
    execFile(bin, args, { env, timeout: 20000, windowsHide: true, shell: isWin && /\.(cmd|bat)$/i.test(bin) }, (err, out, errOut) => {
      const text = (String(out || '') + String(errOut || '')).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim();
      const loggedIn = !err && !/not (logged|signed) in|log ?in required|unauthenticated/i.test(text);
      resolve({ loggedIn, detail: text.split('\n').find((l) => /@|logged|signed/i.test(l)) || '' });
    });
  });
}

function version(bin) {
  return new Promise((resolve) => {
    execFile(bin, ['--version'], { timeout: 15000, windowsHide: true, shell: isWin && /\.(cmd|bat)$/i.test(bin) }, (err, out) => resolve(err ? '' : String(out).trim().split('\n')[0]));
  });
}

module.exports = { AGENTS, MAIN, openWebuiBase, apiBase, findBin, findCommand, readKey, sealKey, options, envFor, commandLine, version, cliStatus, setAccountsBase, accountsOf, findAccount, createAccount, removeAccount, canAddAccounts, isMainAccount, withEnv, homeVar: (id) => HOME_VAR[id] || null };

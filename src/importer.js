// Moving work onto Switchdesk on a server (web.js): a project folder sent as a .tar.gz lands in the
// server's projects folder, and its Claude Code chats come with it, moved to where Claude Code looks
// for the new folder's chats, with the old folder's path in them changed to the new one so they
// resume there.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');

// Claude Code keeps a folder's chats in ~/.claude/projects/<the path with every other character as ->.
const claudeProjectDir = (claudeHome, cwd) => path.join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));

const safeName = (name) =>
  String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 100) || 'project';

// A new folder for it: the name, or "name 2" and so on when that's taken (unless replace is set).
async function projectFolder(projectsDir, name, { replace = false } = {}) {
  const base = safeName(name);
  let dir = path.join(projectsDir, base);
  if (!replace) for (let i = 2; fs.existsSync(dir); i++) dir = path.join(projectsDir, `${base} ${i}`);
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

function untar(archive, dir) {
  return new Promise((resolve, reject) =>
    execFile('tar', ['-xzf', archive, '-C', dir, '--no-same-owner'], { maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => (err ? reject(new Error(`Couldn't unpack it: ${(stderr || err.message).trim().slice(0, 500)}`)) : resolve()))
  );
}

async function importProject({ projectsDir, name, archive, replace, unwrap = !replace }) {
  const dir = await projectFolder(projectsDir, name, { replace });
  const before = new Set(await fsp.readdir(dir));
  await untar(archive, dir);
  // An archive of the folder itself (one top-level folder with the same name) is unwrapped, but
  // only into a folder that was empty, and not when adding to a folder in parts (replace), where a
  // part holding only a subfolder that shares the project's name must stay where it is.
  const top = await fsp.readdir(dir);
  if (unwrap && before.size === 0 && top.length === 1 && safeName(top[0]) === safeName(name) && (await fsp.stat(path.join(dir, top[0]))).isDirectory()) {
    const inner = path.join(dir, top[0]);
    for (const f of await fsp.readdir(inner)) await fsp.rename(path.join(inner, f), path.join(dir, f));
    await fsp.rmdir(inner);
  }
  return dir;
}

// The old folder's path, as it appears inside the JSON lines (escaped, Windows or not), becomes the
// new one; the rest of a Windows path after it gets forward slashes.
function rewritePaths(text, from, to) {
  if (!from) return text;
  const variants = new Set([from, from.replace(/\\/g, '/'), from.replace(/\//g, '\\')]);
  const toJson = JSON.stringify(to).slice(1, -1);
  for (const v of variants) {
    const json = JSON.stringify(v).slice(1, -1);
    const esc = json.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // The path, then anything after it up to the end of the JSON string.
    text = text.replace(new RegExp(`${esc}(?=\\\\\\\\|/|")((?:(?:\\\\\\\\|/)[^"\\\\/]*)*)`, 'g'), (_m, rest) => toJson + rest.replace(/\\\\/g, '/'));
  }
  return text;
}

async function importSession({ claudeHome, cwd, from, id, data }) {
  if (!/^[\w-]{1,100}$/.test(String(id || ''))) throw new Error('That chat id is not valid.');
  const dir = claudeProjectDir(claudeHome, cwd);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  await fsp.writeFile(file, rewritePaths(Buffer.from(data).toString('utf8'), from, cwd));
  return file;
}

// The rest of a folder's Claude Code data (subagent chats under <session id>/subagents, the memory
// folder and so on), as a .tar.gz of the contents of its ~/.claude/projects/<folder>: unpacked to a
// scratch folder, then only plain files are moved into the new folder's place, with the old path in
// text files changed to the new one. Nothing outside that place can be written.
async function importClaudeData({ claudeHome, cwd, from, archive }) {
  const dest = claudeProjectDir(claudeHome, cwd);
  const scratch = await fsp.mkdtemp(path.join(require('os').tmpdir(), 'sd-claude-'));
  const written = [];
  try {
    await untar(archive, scratch);
    const walk = async (dir, rel) => {
      for (const ent of await fsp.readdir(dir, { withFileTypes: true })) {
        const src = path.join(dir, ent.name);
        const r = path.join(rel, ent.name);
        const st = await fsp.lstat(src); // not the Dirent: links must never be followed
        if (st.isDirectory()) await walk(src, r);
        else if (st.isFile()) {
          const out = path.join(dest, r);
          if (!out.startsWith(dest + path.sep)) continue;
          await fsp.mkdir(path.dirname(out), { recursive: true });
          if (/\.(jsonl|json|md|txt)$/i.test(ent.name)) await fsp.writeFile(out, rewritePaths(await fsp.readFile(src, 'utf8'), from, cwd));
          else await fsp.copyFile(src, out);
          written.push(r.split(path.sep).join('/'));
        }
      }
    };
    await walk(scratch, '');
  } finally {
    fsp.rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
  return { dir: dest, files: written };
}

module.exports = { importProject, importSession, importClaudeData, rewritePaths, claudeProjectDir, safeName };

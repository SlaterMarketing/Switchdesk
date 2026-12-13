'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { extract } = require('./extract');

const MiB = 1024 * 1024;
const MAX_FILE = 256 * MiB;
const MAX_STORE = 1024 * MiB;
const MAX_PREPARED = 32 * MiB;
const TTL = 30 * 60 * 1000;

function uploadError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function safeName(value) {
  const name = decodeURIComponent(String(value || '')).split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_').trim().replace(/[. ]+$/, '');
  if (!name || name === '.' || name === '..' || Buffer.byteLength(name) > 200) throw uploadError('Invalid attachment name.');
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? '_' + name : name;
}

function createUploads({ maxFile = MAX_FILE, maxStore = MAX_STORE, maxPrepared = MAX_PREPARED } = {}) {
  let root, used = 0, closed = false, preparing = false;
  const entries = new Map();
  const remove = (entry) => {
    fs.rmSync(entry.dir, { recursive: true, force: true });
    entries.delete(entry.id);
    used -= entry.size;
  };
  const sweep = () => {
    for (const entry of entries.values()) if ((entry.state === 'pending' && Date.now() - entry.at > TTL) || (entry.state === 'sent' && !fs.existsSync(entry.file))) remove(entry);
  };
  const timer = setInterval(sweep, 60_000);
  timer.unref();

  async function upload(req, encodedName) {
    if (closed) throw uploadError('Phone access is closed.', 503);
    sweep();
    const name = safeName(encodedName);
    const size = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(size) || size < 0) throw uploadError('A known file size is required.', 411);
    if (size > maxFile) throw uploadError('Attachment exceeds the upload size limit.', 413);
    if (used + Math.max(size, 4096) > maxStore) throw uploadError('Phone attachment storage is full.', 413);
    if (!root) root = fs.mkdtempSync(path.join(os.tmpdir(), 'switchdesk-phone-'));
    const id = crypto.randomUUID();
    const dir = path.join(root, id);
    fs.mkdirSync(dir, { mode: 0o700 });
    const file = path.join(dir, name);
    const entry = { id, dir, file, name, size: Math.max(size, 4096), at: Date.now(), state: 'uploading' };
    entries.set(id, entry);
    used += entry.size;
    let received = 0;
    const check = new Transform({ transform(chunk, _encoding, done) {
      received += chunk.length;
      done(received > size ? uploadError('Attachment size changed.', 413) : null, chunk);
    } });
    try {
      await pipeline(req, check, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }));
      if (received !== size || closed) throw uploadError('Upload was interrupted.');
      entry.state = 'pending';
      entry.at = Date.now();
      return { id, name };
    } catch (e) {
      remove(entry);
      throw e;
    }
  }

  async function withAttachments(ids, send) {
    if (ids === undefined || Array.isArray(ids) && !ids.length) return send({});
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) throw uploadError('Invalid attachment IDs.');
    sweep();
    const selected = ids.map((id) => entries.get(id));
    if (selected.some((e) => !e || e.state !== 'pending')) throw uploadError('An attachment has expired or was already sent. Upload it again.');
    if (preparing) throw uploadError('Another attachment message is being prepared. Try again.', 409);
    preparing = true;
    for (const e of selected) e.state = 'sending';
    let forwarded = false;
    try {
      const attachments = [];
      let bytes = 0;
      for (const e of selected) {
        const result = await extract(e.file, { maxExpandedBytes: 64 * MiB });
        bytes += Buffer.byteLength(result.data || result.text || '') + 1024;
        if (bytes > maxPrepared) throw uploadError('The extracted attachments are too large for one message. Send fewer at a time.', 413);
        attachments.push(result);
      }
      if (closed) throw uploadError('Phone access is closed.', 503);
      forwarded = true;
      const result = await send({ attachments });
      if (result?.error) forwarded = false;
      return result;
    } finally {
      preparing = false;
      for (const e of selected) {
        if (forwarded) e.state = 'sent'; // An agent may still need the path, including a queued turn.
        else if (closed) remove(e);
        else { e.state = 'pending'; e.at = Date.now(); }
      }
    }
  }

  function discard(ids) {
    if (!Array.isArray(ids)) throw uploadError('Invalid attachment IDs.');
    for (const id of ids) {
      const e = entries.get(id);
      if (e?.state === 'pending') remove(e);
    }
  }
  function close() {
    closed = true;
    clearInterval(timer);
    for (const e of entries.values()) if (e.state === 'pending') remove(e);
    if (root && !entries.size) fs.rmSync(root, { recursive: true, force: true });
    // Keep sent files in the OS temporary directory, not in the project or a public folder.
  }
  return { upload, withAttachments, discard, close };
}

module.exports = { createUploads };

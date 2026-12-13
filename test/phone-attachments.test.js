'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const { createPhoneServer } = require('../src/phone');
const { createUploads } = require('../src/phone-uploads');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ksAAAAASUVORK5CYII=', 'base64');

async function serverFixture(t, ask) {
  const server = await createPhoneServer({ host: '127.0.0.1', token: 'test-token', ask });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.port}`;
  const cookie = (await fetch(base + '/?t=test-token', { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  const headers = { cookie, 'x-switchdesk': '1' };
  const upload = (name, body, h = headers) => fetch(base + '/api/upload', { method: 'POST', headers: { ...h, 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body });
  const post = (url, body, h = headers) => fetch(base + url, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { base, cookie, upload, post };
}

test('binary uploads require pairing and the write header, including discard', async (t) => {
  const { upload, post, cookie } = await serverFixture(t, async () => ({ ok: true }));
  assert.equal((await upload('a.txt', 'secret', {})).status, 403);
  assert.equal((await upload('a.txt', 'secret', { cookie })).status, 403);
  assert.equal((await post('/api/discard-uploads', { attachmentIds: [] }, { cookie })).status, 403);
});

test('streams documents and images into new and existing messages, with paths contained and legacy requests unchanged', async (t) => {
  const calls = [];
  const { upload, post } = await serverFixture(t, async (what, args) => { calls.push([what, args]); return { ok: true }; });
  const first = await (await upload('../../résumé.txt', Buffer.from('document text'))).json();
  const second = await (await upload('photo.png', png)).json();
  assert.ok(first.id && second.id);
  assert.equal(first.name, 'résumé.txt');
  assert.equal((await post('/api/send', { chat: '1:2', text: '', attachmentIds: [first.id, second.id] })).status, 200);
  const [type, args] = calls.at(-1);
  assert.equal(type, 'send');
  assert.equal(args.text, '');
  assert.equal(args.attachments[0].text, 'document text');
  assert.equal(path.basename(args.attachments[0].file), 'résumé.txt');
  assert.match(args.attachments[0].file, /switchdesk-phone-/);
  assert.equal(args.attachments[1].data, png.toString('base64'));
  assert.equal((await post('/api/send', { chat: '1:2', attachmentIds: [first.id] })).status, 400);
  assert.equal((await post('/api/discard-uploads', { attachmentIds: [first.id] })).status, 200);
  assert.ok(fs.existsSync(args.attachments[0].file));
  const archive = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  const third = await (await upload('archive.zip', archive)).json();
  assert.equal((await post('/api/new', { workspace: '1', attachmentIds: [third.id] })).status, 200);
  assert.equal(calls.at(-1)[0], 'new');
  assert.deepEqual(fs.readFileSync(calls.at(-1)[1].attachments[0].file), archive);
  await post('/api/send', { chat: '1:2', text: 'plain' });
  assert.equal(Object.hasOwn(calls.at(-1)[1], 'attachments'), false);
  const dirs = [args.attachments[0].file, calls[1][1].attachments[0].file].map((p) => path.dirname(path.dirname(p)));
  t.after(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
});

test('rejects unknown, duplicate, discarded and host-path IDs without forwarding', async (t) => {
  let calls = 0;
  const { upload, post } = await serverFixture(t, async () => { calls++; return { ok: true }; });
  const file = await (await upload('a.txt', 'abc')).json();
  for (const ids of [['/etc/passwd'], [file.id, file.id], 'bad']) assert.equal((await post('/api/send', { chat: '1:2', attachmentIds: ids })).status, 400);
  assert.equal((await post('/api/discard-uploads', { attachmentIds: [file.id] })).status, 200);
  assert.equal((await post('/api/new', { attachmentIds: [file.id] })).status, 400);
  assert.equal(calls, 0);
});

test('upload quotas are enforced before writing; aborted or rejected messages can release storage', async () => {
  const store = createUploads({ maxFile: 8192, maxStore: 8192, maxPrepared: 65536 });
  const req = (buf, length = buf.length) => Object.assign(Readable.from([buf]), { headers: { 'content-length': String(length) } });
  try {
    await assert.rejects(store.upload(req(Buffer.alloc(9000)), 'large.zip'), /size limit/);
    await assert.rejects(store.upload(req(Buffer.from('x'), 5), 'short.txt'), /interrupted/);
    const a = await store.upload(req(Buffer.from('test')), 'a.txt');
    const b = await store.upload(req(Buffer.from('test')), 'b.txt');
    await assert.rejects(store.upload(req(Buffer.from('test')), 'c.txt'), /storage is full/);
    await store.withAttachments([a.id], async () => ({ error: 'account unavailable' }));
    store.discard([a.id, b.id]);
    const c = await store.upload(req(Buffer.from('new')), 'c.txt');
    assert.ok(c.id);
  } finally { store.close(); }
});

test('renderer attaches extracted text and images without modifying desktop chips; SSH is rejected', () => {
  const src = fs.readFileSync(path.join(__dirname, '../renderer/phone-link.js'), 'utf8');
  const ctx = vm.createContext({ state: { folder: {} } });
  vm.runInContext(src.slice(src.indexOf('function phoneMessage('), src.indexOf('async function phoneRequest(')), ctx);
  ctx.args = { text: '', attachments: [{ kind: 'doc', name: 'a.txt', file: '/tmp/a.txt', text: 'contents' }, { kind: 'image', name: 'photo.png', mediaType: 'image/png', data: png.toString('base64') }] };
  const result = vm.runInContext('phoneMessage(args)', ctx);
  assert.match(result.text, /contents/);
  assert.match(result.display, /photo.png/);
  assert.equal(result.images[0].data, png.toString('base64'));
  ctx.state.folder.remote = true;
  assert.match(vm.runInContext('phoneMessage(args)', ctx).error, /SSH/);
});

test('phone page parses and uses clipboard File objects, retaining ordinary text paste', async (t) => {
  const { base, cookie } = await serverFixture(t, async () => ({}));
  const page = await (await fetch(base + '/', { headers: { cookie } })).text();
  const script = page.match(/<script>([\s\S]+)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
  assert.match(page, /data-phone-attach/);
  const src = script.slice(script.indexOf('function clipboardFiles('), script.indexOf("document.addEventListener('paste'"));
  const ctx = vm.createContext({});
  vm.runInContext(src, ctx);
  assert.equal(vm.runInContext('clipboardFiles({files: [], items: [{kind:"file", getAsFile:()=>({name:"screen.png"})}]} )[0].name', ctx), 'screen.png');
  assert.equal(vm.runInContext('clipboardFiles({files:[{name:"file.zip"}], items:[]})[0].name', ctx), 'file.zip');
  assert.equal(vm.runInContext('clipboardFiles({files:[], items:[{kind:"string"}]}).length', ctx), 0);
});

test('an upload larger than the previous JSON ceiling is streamed intact, without Base64 in the HTTP request', async (t) => {
  let received;
  const { upload, post } = await serverFixture(t, async (what, args) => { received = args.attachments[0]; return { ok: true }; });
  const raw = Buffer.alloc(17 * 1024 * 1024, 0x00);
  raw.write('PK');
  raw[raw.length - 1] = 123;
  const response = await upload('large.zip', raw);
  assert.equal(response.status, 200);
  const id = (await response.json()).id;
  assert.equal((await post('/api/new', { workspace: '1', attachmentIds: [id] })).status, 200);
  assert.equal(received.kind, 'file');
  assert.deepEqual(fs.readFileSync(received.file), raw);
  t.after(() => fs.rmSync(path.dirname(path.dirname(received.file)), { recursive: true, force: true }));
});

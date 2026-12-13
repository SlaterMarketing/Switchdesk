'use strict';
// Attaching files: documents become text, and anything else goes to the agent as its path.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { extract } = require('../src/extract');

test('files Switchdesk cannot read still attach, as their path', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-extract-'));
  const cer = path.join(dir, 'developerID_application.cer');
  fs.writeFileSync(cer, Buffer.from([0x30, 0x82, 0x05, 0x00, 0x00, 0x01, 0x02, 0xff]));
  assert.deepStrictEqual(await extract(cer), { kind: 'file', name: 'developerID_application.cer', file: cer, size: 8 });
  const old = path.join(dir, 'notes.doc');
  fs.writeFileSync(old, 'hello');
  assert.strictEqual((await extract(old)).kind, 'file');
  const txt = path.join(dir, 'a.txt');
  fs.writeFileSync(txt, 'hello');
  assert.strictEqual((await extract(txt)).text, 'hello');
});

test('the optional document expansion budget rejects compressed XML above the limit', () => {
  const { readZip } = require('../src/extract');
  const compressed = require('node:zlib').deflateRawSync(Buffer.alloc(1024, 65));
  const name = Buffer.from('document.xml');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(local.length + name.length + compressed.length, 16);
  const zip = Buffer.concat([local, name, compressed, central, name, end]);
  assert.throws(() => readZip(zip, 100).read('document.xml'));
  assert.strictEqual(readZip(zip).read('document.xml').length, 1024);
});

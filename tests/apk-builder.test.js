const test = require('node:test');
const assert = require('node:assert/strict');
const { crc32, createZip } = require('../apk-builder');

test('CRC-32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('creates a ZIP with UTF-8 filenames and a central directory', () => {
  const zip = createZip([
    { name: 'index.html', data: '<h1>Merhaba</h1>' },
    { name: 'assets/uygulama-ikonu.png', data: Uint8Array.from([0, 1, 255]) }
  ]);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
  assert.equal(view.getUint16(zip.length - 14, true), 2);
  assert.ok(Buffer.from(zip).includes(Buffer.from('<h1>Merhaba</h1>')));
  assert.ok(Buffer.from(zip).includes(Buffer.from('uygulama-ikonu.png')));
});

test('rejects absolute and parent-traversal ZIP paths', () => {
  assert.throws(() => createZip([{ name: '../outside', data: '' }]), /geçersiz dosya yolu/);
  assert.throws(() => createZip([{ name: '/absolute', data: '' }]), /geçersiz dosya yolu/);
  assert.throws(() => createZip([{ name: 'same.txt', data: '' }, { name: 'same.txt', data: '' }]), /geçersiz dosya yolu/);
});

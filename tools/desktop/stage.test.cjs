const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { stage } = require('./stage.cjs');
const file = 'MEXA-Dashboard-' + require('../../package.json').version + '-x64-Setup.exe';

function fixture(t, text) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mexa-stage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const built = path.join(root, 'dist/FrontendIOT/browser');
  fs.mkdirSync(path.join(built, 'downloads'), { recursive: true });
  fs.writeFileSync(path.join(built, 'index.html'), '<html></html>');
  fs.writeFileSync(path.join(built, 'downloads/windows.json'), '{}');
  fs.mkdirSync(path.join(root, 'electron-dist'));
  fs.writeFileSync(path.join(root, 'electron-dist', file), text);
  return { root, built };
}
test('test channel stages separately with the correct size and SHA-256', async t => {
  const { root, built } = fixture(t, 'MZfixture');
  const { dir } = await stage(root, true);
  const item = JSON.parse(fs.readFileSync(path.join(dir, 'windows.json')));
  assert.equal(item.channel, 'test');
  assert.equal(item.file, file);
  assert.equal(item.bytes, 9);
  assert.equal(item.sha256, createHash('sha256').update('MZfixture').digest('hex'));
  assert.equal(fs.readFileSync(path.join(dir, file), 'utf8'), 'MZfixture');
  assert.deepEqual(fs.readdirSync(path.join(built, 'downloads')), ['windows.json']);
  assert.equal(fs.readFileSync(path.join(built, 'downloads/windows.json'), 'utf8'), '{}');
});
test('release rejects an unsigned binary without changing the download metadata', async t => {
  const { root, built } = fixture(t, 'MZfixture');
  await assert.rejects(stage(root, false));
  assert.deepEqual(fs.readdirSync(path.join(built, 'downloads')), ['windows.json']);
  assert.equal(fs.readFileSync(path.join(built, 'downloads/windows.json'), 'utf8'), '{}');
});
test('invalid files are never offered', async t => {
  const { root } = fixture(t, '<html>Not found</html>');
  await assert.rejects(stage(root, true), /Invalid Windows installer/);
});

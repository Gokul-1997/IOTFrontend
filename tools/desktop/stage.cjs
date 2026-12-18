// Run after the Angular build. No executable ever goes in public/ or Git.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { version } = require('../../package.json');

function verifyPublisher(file) {
  const fingerprint = process.env.MEXA_SIGNER_THUMBPRINT;
  if (process.platform !== 'win32' || !/^[a-f0-9]{40}$/i.test(fingerprint || '')) {
    throw Error('For release, run on Windows with MEXA_SIGNER_THUMBPRINT set to the approved publisher certificate thumbprint.');
  }
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference = 'Stop'; $sig = Get-AuthenticodeSignature -LiteralPath $env:MEXA_SETUP_FILE; " +
    "if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne $env:MEXA_SIGNER_THUMBPRINT) { throw 'Untrusted publisher or invalid signature' }"
  ], { env: { ...process.env, MEXA_SETUP_FILE: file } });
}

async function stage(root, test) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a numeric x.y.z package version.');
  const file = 'MEXA-Dashboard-' + version + '-x64-Setup.exe';
  const source = path.join(root, 'electron-dist', file);
  const built = path.join(root, 'dist/FrontendIOT/browser');
  const out = test ? path.join(root, 'electron-dist/web-test') : built;
  if (!fs.existsSync(path.join(built, 'index.html'))) throw Error('Run npm run build first.');
  if (test) fs.cpSync(built, out, { recursive: true });
  const dir = path.join(out, 'downloads');
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, randomUUID() + '.exe');
  const json = path.join(dir, randomUUID() + '.tmp');
  try {
    fs.copyFileSync(source, temp, fs.constants.COPYFILE_EXCL);
    if (!test) verifyPublisher(temp);
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of fs.createReadStream(temp)) {
      if (!bytes && chunk.toString('ascii', 0, 2) !== 'MZ') throw Error('Invalid Windows installer.');
      bytes += chunk.length;
      hash.update(chunk);
    }
    if (!bytes) throw Error('Empty Windows installer.');
    const item = { file, version, bytes, sha256: hash.digest('hex'), channel: test ? 'test' : 'release' };
    fs.writeFileSync(json, JSON.stringify(item, null, 2) + '\n');
    fs.renameSync(temp, path.join(dir, file));
    fs.renameSync(json, path.join(dir, 'windows.json'));
    return { dir, item };
  } finally {
    fs.rmSync(temp, { force: true });
    fs.rmSync(json, { force: true });
  }
}
module.exports = { stage };
if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--test')) throw Error('Usage: npm run stage:windows [-- --test]');
  stage(path.resolve(__dirname, '../..'), args.includes('--test'))
    .then(result => console.log(result))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

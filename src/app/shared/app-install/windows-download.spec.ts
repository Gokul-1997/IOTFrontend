import { describe, expect, it } from 'vitest';
import { validInstaller } from './windows-download';

const entry = {
  channel: 'release', version: '1.0.0', bytes: 117722313, sha256: 'c'.repeat(64),
  file: 'MEXA-Dashboard-1.0.0-x64-Setup.exe',
};

describe('Windows download metadata', () => {
  it('limits test builds to loopback and allows staged releases', () => {
    expect(validInstaller(entry, false)).toBe(true);
    expect(validInstaller({ ...entry, channel: 'test' }, false)).toBe(false);
    expect(validInstaller({ ...entry, channel: 'test' }, true)).toBe(true);
  });
  it('does not accept URLs, paths, mismatched versions, or incomplete metadata', () => {
    for (const bad of [
      {}, null, 'ok', { ...entry, file: 'https://example.test/file.exe' },
      { ...entry, file: '../' + entry.file }, { ...entry, version: '2.0.0' },
      { ...entry, channel: 'beta' }, { ...entry, bytes: 0 }, { ...entry, sha256: 'unknown' },
    ]) expect(validInstaller(bad, true)).toBe(false);
  });
});

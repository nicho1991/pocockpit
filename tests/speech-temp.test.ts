import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { prepareVoiceTempDirectory } from '../src/main/speech-temp';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function createBase(): string {
  const base = mkdtempSync(path.join(tmpdir(), 'pocockpit-voice-temp-'));
  cleanups.push(() => {
    rmSync(base, { recursive: true, force: true });
  });
  return base;
}

describe('Voice Input temp directory', () => {
  it('creates a private directory for recordings and returns it', () => {
    const base = createBase();
    const directory = prepareVoiceTempDirectory(base);
    expect(directory).toBe(path.join(base, 'pocockpit-voice'));
    expect(statSync(directory).isDirectory()).toBe(true);
    expect(statSync(directory).mode & 0o777).toBe(0o700);
  });

  it('removes recordings left behind by a previous run', () => {
    const base = createBase();
    const directory = prepareVoiceTempDirectory(base);
    writeFileSync(path.join(directory, 'pocockpit-voice-abc.wav'), 'stale');
    writeFileSync(path.join(directory, 'pocockpit-voice-abc.txt'), 'stale');
    expect(prepareVoiceTempDirectory(base)).toBe(directory);
    expect(existsSync(path.join(directory, 'pocockpit-voice-abc.wav'))).toBe(false);
    expect(existsSync(path.join(directory, 'pocockpit-voice-abc.txt'))).toBe(false);
  });

  it('tightens the permissions of a directory left loose by an earlier run', () => {
    const base = createBase();
    const directory = path.join(base, 'pocockpit-voice');
    mkdirSync(directory, { recursive: true, mode: 0o755 });
    chmodSync(directory, 0o755);
    expect(statSync(prepareVoiceTempDirectory(base)).mode & 0o777).toBe(0o700);
  });
});

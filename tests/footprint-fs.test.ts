import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { directorySizeExcluding, displayPath, shellQuote } from '../src/main/footprint-fs';
import type { FootprintFsFileReader } from '../src/main/footprint-fs';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDir(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function writeBytes(filePath: string, bytes: number): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, Buffer.alloc(bytes, 1));
}

describe('Footprint filesystem helpers', () => {
  it('shell-quotes paths and branch names containing spaces and single quotes', () => {
    expect(shellQuote("my 'repo' dir")).toBe("'my '\\''repo'\\'' dir'");
    expect(shellQuote("feat/o'hara")).toBe("'feat/o'\\''hara'");
    expect(shellQuote('/home/tester/workspace/app')).toBe("'/home/tester/workspace/app'");
  });

  it('displays paths relative to the home directory', () => {
    expect(displayPath('/home/tester', '/home/tester/')).toBe('~');
    expect(displayPath('/home/tester/workspace/app', '/home/tester')).toBe('~/workspace/app');
    expect(displayPath('/tmp/other', '/home/tester')).toBe('/tmp/other');
    expect(displayPath('/tmp/other', '')).toBe('/tmp/other');
  });

  it('measures a directory while excluding the state file', () => {
    const home = tempDir('pocockpit-footprint-fs-');
    const configDir = path.join(home, '.config', 'pocockpit');
    const stateFile = path.join(configDir, 'state.json');
    writeBytes(stateFile, 400);
    writeBytes(path.join(configDir, 'other.bin'), 28);
    writeBytes(path.join(configDir, 'nested', 'more.bin'), 12);
    const reader: FootprintFsFileReader = {
      listDirectory: (directory) => readdirSync(directory),
      isDirectory: (target) => lstatSync(target).isDirectory(),
      isFile: (target) => lstatSync(target).isFile(),
      sizeOf: (target) => {
        const stats = lstatSync(target);
        if (!stats.isDirectory()) {
          return stats.size;
        }
        return readdirSync(target).reduce(
          (total, entry) => total + reader.sizeOf(path.join(target, entry)),
          0,
        );
      },
    };
    expect(directorySizeExcluding(reader, configDir, [stateFile])).toBe(40);
    expect(directorySizeExcluding(reader, configDir, [])).toBe(440);
  });

  it('excludes several paths at once, including a nested directory', () => {
    const home = tempDir('pocockpit-footprint-fs-multi-');
    const configDir = path.join(home, '.config', 'pocockpit');
    const stateFile = path.join(configDir, 'state.json');
    const whisperDir = path.join(configDir, 'whisper');
    writeBytes(stateFile, 400);
    writeBytes(path.join(whisperDir, 'ggml-base.en.bin'), 1000);
    writeBytes(path.join(configDir, 'other.bin'), 28);
    const reader: FootprintFsFileReader = {
      listDirectory: (directory) => readdirSync(directory),
      isDirectory: (target) => lstatSync(target).isDirectory(),
      isFile: (target) => lstatSync(target).isFile(),
      sizeOf: (target) => {
        const stats = lstatSync(target);
        if (!stats.isDirectory()) {
          return stats.size;
        }
        return readdirSync(target).reduce(
          (total, entry) => total + reader.sizeOf(path.join(target, entry)),
          0,
        );
      },
    };
    expect(directorySizeExcluding(reader, configDir, [stateFile, whisperDir])).toBe(28);
    expect(
      directorySizeExcluding(reader, whisperDir, [path.join(whisperDir, 'ggml-base.en.bin')]),
    ).toBe(0);
  });
});

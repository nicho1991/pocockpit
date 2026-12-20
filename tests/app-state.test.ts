import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  APP_STATE_FILENAME,
  createStateStore,
  mergeAppState,
  parseAppState,
  readAppState,
  writeAppState,
} from '../src/main/app-state';
import type { AppState, StateErrorLogger } from '../src/main/app-state';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-app-state-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function statePathIn(directory: string): string {
  return path.join(directory, 'userData', APP_STATE_FILENAME);
}

function collectLogs(): { messages: string[]; log: StateErrorLogger } {
  const messages: string[] = [];
  return {
    messages,
    log: (message) => {
      messages.push(message);
    },
  };
}

describe('parseAppState', () => {
  it('keeps a valid window geometry and last project', () => {
    expect(
      parseAppState({
        window: { width: 900, height: 600, x: 10, y: 20 },
        lastProject: '/home/user/project',
      }),
    ).toEqual({
      window: { width: 900, height: 600, x: 10, y: 20 },
      lastProject: '/home/user/project',
    });
  });

  it('drops invalid fields independently', () => {
    expect(parseAppState({ window: { width: -1, height: 600 }, lastProject: 'repo' })).toEqual({
      lastProject: 'repo',
    });
    expect(parseAppState({ window: { width: 800, height: 600 }, lastProject: '' })).toEqual({
      window: { width: 800, height: 600 },
    });
    expect(parseAppState({ lastProject: 42 })).toEqual({});
  });

  it('returns an empty state for an object without known fields', () => {
    expect(parseAppState({})).toEqual({});
    expect(parseAppState({ unknown: true })).toEqual({});
  });

  it('rejects values that are not plain objects', () => {
    for (const value of [null, undefined, [], 'state', 7, true]) {
      expect(parseAppState(value)).toBeNull();
    }
  });
});

describe('mergeAppState', () => {
  it('merges a window patch into an existing state without losing the last project', () => {
    const current: AppState = { window: { width: 800, height: 600 }, lastProject: '/old' };
    const next = mergeAppState(current, { window: { width: 1000, height: 700, x: 1, y: 2 } });

    expect(next).toEqual({
      window: { width: 1000, height: 700, x: 1, y: 2 },
      lastProject: '/old',
    });
    expect(current.window).toEqual({ width: 800, height: 600 });
  });

  it('merges a last-project patch into an existing state without losing the window', () => {
    const current: AppState = { window: { width: 800, height: 600 }, lastProject: '/old' };

    expect(mergeAppState(current, { lastProject: '/new' })).toEqual({
      window: { width: 800, height: 600 },
      lastProject: '/new',
    });
  });

  it('starts from an empty state when the current state is missing', () => {
    expect(mergeAppState(null, { lastProject: '/first' })).toEqual({ lastProject: '/first' });
    expect(mergeAppState(null, {})).toEqual({});
  });

  it('updates both fields when both are patched', () => {
    expect(
      mergeAppState(
        { lastProject: '/old' },
        { window: { width: 640, height: 480 }, lastProject: '/new' },
      ),
    ).toEqual({ window: { width: 640, height: 480 }, lastProject: '/new' });
  });
});

describe('readAppState and writeAppState', () => {
  it('writes pretty JSON with a trailing newline and reads it back', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const state: AppState = { window: { width: 1024, height: 768 }, lastProject: '/repo' };

    expect(writeAppState(statePath, state)).toBe(true);
    expect(readFileSync(statePath, 'utf8')).toBe(`${JSON.stringify(state, null, 2)}\n`);
    expect(readAppState(statePath)).toEqual(state);
  });

  it('creates missing parent directories', () => {
    const directory = tempDirectory();
    const statePath = path.join(directory, 'nested', 'deeper', APP_STATE_FILENAME);

    expect(writeAppState(statePath, { lastProject: '/repo' })).toBe(true);
    expect(existsSync(statePath)).toBe(true);
  });

  it('returns null without logging when the state file does not exist', () => {
    const directory = tempDirectory();
    const { messages, log } = collectLogs();

    expect(readAppState(path.join(directory, 'missing.json'), log)).toBeNull();
    expect(messages).toEqual([]);
  });

  it('logs and returns null for unparseable JSON', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, '{not json', 'utf8');
    const { messages, log } = collectLogs();

    expect(readAppState(statePath, log)).toBeNull();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('failed to parse');
  });

  it('logs and returns null for an unexpected state shape', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, '["not", "an", "object"]', 'utf8');
    const { messages, log } = collectLogs();

    expect(readAppState(statePath, log)).toBeNull();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('unexpected state shape');
  });

  it('logs and returns false when the state path cannot be written', () => {
    const directory = tempDirectory();
    const blocker = path.join(directory, 'blocker');
    writeFileSync(blocker, 'not a directory', 'utf8');
    const { messages, log } = collectLogs();

    expect(
      writeAppState(path.join(blocker, APP_STATE_FILENAME), { lastProject: '/repo' }, log),
    ).toBe(false);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('failed to write');
  });
});

describe('createStateStore', () => {
  it('persists the window geometry and last project together', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.getWindowGeometry()).toBeNull();
    expect(store.getLastProject()).toBeNull();

    expect(store.saveWindowGeometry({ width: 1200, height: 800, x: 5, y: 6 })).toBe(true);
    expect(store.saveLastProject('/home/user/project')).toBe(true);

    expect(store.getWindowGeometry()).toEqual({ width: 1200, height: 800, x: 5, y: 6 });
    expect(store.getLastProject()).toBe('/home/user/project');
    expect(readAppState(statePath)).toEqual({
      window: { width: 1200, height: 800, x: 5, y: 6 },
      lastProject: '/home/user/project',
    });
  });

  it('keeps the last project when the window geometry changes afterwards', () => {
    const directory = tempDirectory();
    const store = createStateStore(statePathIn(directory));

    expect(store.saveLastProject('/repo')).toBe(true);
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(true);

    expect(store.getLastProject()).toBe('/repo');
    expect(store.getWindowGeometry()).toEqual({ width: 800, height: 600 });
  });

  it('keeps the window geometry when the last project changes afterwards', () => {
    const directory = tempDirectory();
    const store = createStateStore(statePathIn(directory));

    expect(store.saveWindowGeometry({ width: 700, height: 500 })).toBe(true);
    expect(store.saveLastProject('/repo')).toBe(true);

    expect(store.readState()).toEqual({
      window: { width: 700, height: 500 },
      lastProject: '/repo',
    });
  });

  it('replaces an unreadable state file with a valid one on the next save', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, 'not json', 'utf8');
    const { messages, log } = collectLogs();
    const store = createStateStore(statePath, log);

    expect(store.getLastProject()).toBeNull();
    expect(store.saveLastProject('/repo')).toBe(true);
    expect(readFileSync(statePath, 'utf8')).toBe(
      `${JSON.stringify({ lastProject: '/repo' }, null, 2)}\n`,
    );
    expect(messages.some((message) => message.includes('failed to parse'))).toBe(true);
  });

  it('returns false and logs when saving fails', () => {
    const directory = tempDirectory();
    const blocker = path.join(directory, 'blocker');
    writeFileSync(blocker, 'not a directory', 'utf8');
    const { messages, log } = collectLogs();
    const store = createStateStore(path.join(blocker, APP_STATE_FILENAME), log);

    expect(store.saveLastProject('/repo')).toBe(false);
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(false);
    expect(messages.filter((message) => message.includes('failed to read'))).toHaveLength(2);
    expect(messages.filter((message) => message.includes('failed to write'))).toHaveLength(2);
  });
});

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
import type {
  AppState,
  CatalogState,
  RememberedSession,
  StateErrorLogger,
} from '../src/main/app-state';
import type { AttachmentsState } from '../src/shared/attachment-store';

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

const rememberedSession: RememberedSession = {
  id: 'sess-1',
  path: '/home/user/.pi/agent/sessions/--work--/sess-1.jsonl',
  project: '/work',
  archived: false,
};

const catalog: CatalogState = {
  sessions: [rememberedSession],
  focusedSessionId: 'sess-1',
  selectedProject: '/work',
};

const attachments: AttachmentsState = {
  sessions: {
    'sess-1': {
      artifacts: [
        {
          kind: 'link',
          title: 'Checkout prototype',
          ref: 'http://localhost:5173/checkout',
        },
      ],
      sandboxName: 'work-ab12cd',
    },
  },
};

describe('parseAppState', () => {
  it('keeps a valid window geometry and catalog', () => {
    expect(
      parseAppState({
        window: { width: 900, height: 600, x: 10, y: 20 },
        catalog,
      }),
    ).toEqual({
      window: { width: 900, height: 600, x: 10, y: 20 },
      catalog,
    });
  });

  it('drops the legacy lastProject field while preserving window geometry', () => {
    expect(
      parseAppState({
        window: { width: 900, height: 600 },
        lastProject: '/home/user/stale-project',
      }),
    ).toEqual({ window: { width: 900, height: 600 } });
    expect(parseAppState({ lastProject: '/home/user/stale-project' })).toEqual({});
  });

  it('drops invalid fields independently', () => {
    expect(parseAppState({ window: { width: -1, height: 600 }, catalog })).toEqual({ catalog });
    expect(parseAppState({ window: { width: 800, height: 600 }, catalog: 'nope' })).toEqual({
      window: { width: 800, height: 600 },
    });
  });

  it('sanitises catalog entries and drops malformed ones', () => {
    expect(
      parseAppState({
        catalog: {
          sessions: [
            rememberedSession,
            { id: 'missing-project', path: '/x.jsonl' },
            { id: '', path: '/y.jsonl', project: '/work', archived: false },
            { id: 'archived-ok', path: '/z.jsonl', project: '/work', archived: true },
            { id: 'bad-flag', path: '/w.jsonl', project: '/work', archived: 'yes' },
            'not-an-entry',
          ],
          focusedSessionId: '',
          selectedProject: 42,
        },
      }),
    ).toEqual({
      catalog: {
        sessions: [
          rememberedSession,
          { id: 'archived-ok', path: '/z.jsonl', project: '/work', archived: true },
        ],
      },
    });
  });

  it('parses the attachments section and drops a corrupt one on its own', () => {
    expect(parseAppState({ catalog, attachments })).toEqual({ catalog, attachments });
    expect(parseAppState({ window: { width: 900, height: 600 }, attachments: 'corrupt' })).toEqual({
      window: { width: 900, height: 600 },
    });
    expect(parseAppState({ attachments: { sessions: { sess1: { artifacts: 'nope' } } } })).toEqual({
      attachments: { sessions: {} },
    });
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
  it('merges a window patch without losing the catalog', () => {
    const current: AppState = { window: { width: 800, height: 600 }, catalog };
    const next = mergeAppState(current, { window: { width: 1000, height: 700, x: 1, y: 2 } });

    expect(next).toEqual({
      window: { width: 1000, height: 700, x: 1, y: 2 },
      catalog,
    });
    expect(current.window).toEqual({ width: 800, height: 600 });
  });

  it('merges a catalog patch without losing the window', () => {
    const current: AppState = { window: { width: 800, height: 600 }, catalog };
    const nextCatalog: CatalogState = { sessions: [] };

    expect(mergeAppState(current, { catalog: nextCatalog })).toEqual({
      window: { width: 800, height: 600 },
      catalog: nextCatalog,
    });
  });

  it('preserves the attachments section when window or catalog state is merged', () => {
    const current: AppState = {
      window: { width: 800, height: 600 },
      catalog,
      attachments,
    };

    expect(mergeAppState(current, { window: { width: 1000, height: 700 } })).toEqual({
      window: { width: 1000, height: 700 },
      catalog,
      attachments,
    });
    expect(mergeAppState(current, { catalog: { sessions: [] } })).toEqual({
      window: { width: 800, height: 600 },
      catalog: { sessions: [] },
      attachments,
    });
    expect(mergeAppState(current, { attachments: { sessions: {} } })).toEqual({
      window: { width: 800, height: 600 },
      catalog,
      attachments: { sessions: {} },
    });
  });

  it('starts from an empty state when the current state is missing', () => {
    expect(mergeAppState(null, { catalog })).toEqual({ catalog });
    expect(mergeAppState(null, {})).toEqual({});
  });
});

describe('readAppState and writeAppState', () => {
  it('writes pretty JSON with a trailing newline and reads it back', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const state: AppState = { window: { width: 1024, height: 768 }, catalog };

    expect(writeAppState(statePath, state)).toBe(true);
    expect(readFileSync(statePath, 'utf8')).toBe(`${JSON.stringify(state, null, 2)}\n`);
    expect(readAppState(statePath)).toEqual(state);
  });

  it('creates missing parent directories', () => {
    const directory = tempDirectory();
    const statePath = path.join(directory, 'nested', 'deeper', APP_STATE_FILENAME);

    expect(writeAppState(statePath, { catalog })).toBe(true);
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

    expect(writeAppState(path.join(blocker, APP_STATE_FILENAME), { catalog }, log)).toBe(false);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('failed to write');
  });
});

describe('createStateStore', () => {
  it('persists the window geometry and catalog together', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.getWindowGeometry()).toBeNull();
    expect(store.getCatalog()).toBeNull();

    expect(store.saveWindowGeometry({ width: 1200, height: 800, x: 5, y: 6 })).toBe(true);
    expect(store.saveCatalog(catalog)).toBe(true);

    expect(store.getWindowGeometry()).toEqual({ width: 1200, height: 800, x: 5, y: 6 });
    expect(store.getCatalog()).toEqual(catalog);
    expect(readAppState(statePath)).toEqual({
      window: { width: 1200, height: 800, x: 5, y: 6 },
      catalog,
    });
  });

  it('keeps the catalog when the window geometry changes afterwards', () => {
    const directory = tempDirectory();
    const store = createStateStore(statePathIn(directory));

    expect(store.saveCatalog(catalog)).toBe(true);
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(true);

    expect(store.getCatalog()).toEqual(catalog);
    expect(store.getWindowGeometry()).toEqual({ width: 800, height: 600 });
  });

  it('keeps the window geometry when the catalog changes afterwards', () => {
    const directory = tempDirectory();
    const store = createStateStore(statePathIn(directory));

    expect(store.saveWindowGeometry({ width: 700, height: 500 })).toBe(true);
    expect(store.saveCatalog({ sessions: [] })).toBe(true);

    expect(store.readState()).toEqual({
      window: { width: 700, height: 500 },
      catalog: { sessions: [] },
    });
  });

  it('migrates a legacy state file without losing window geometry or keeping lastProject', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({
        window: { width: 900, height: 600, x: 40, y: 50 },
        lastProject: '/home/user/stale-project',
      }),
      'utf8',
    );
    const store = createStateStore(statePath);

    expect(store.getWindowGeometry()).toEqual({ width: 900, height: 600, x: 40, y: 50 });
    expect(store.getCatalog()).toBeNull();
    expect(store.saveCatalog(catalog)).toBe(true);

    const saved = JSON.parse(readFileSync(statePath, 'utf8')) as Record<string, unknown>;
    expect(saved).toEqual({
      window: { width: 900, height: 600, x: 40, y: 50 },
      catalog,
    });
    expect(saved).not.toHaveProperty('lastProject');
  });

  it('replaces an unreadable state file with a valid one on the next save', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, 'not json', 'utf8');
    const { messages, log } = collectLogs();
    const store = createStateStore(statePath, log);

    expect(store.getCatalog()).toBeNull();
    expect(store.saveCatalog(catalog)).toBe(true);
    expect(readFileSync(statePath, 'utf8')).toBe(`${JSON.stringify({ catalog }, null, 2)}\n`);
    expect(messages.some((message) => message.includes('failed to parse'))).toBe(true);
  });

  it('persists attachments without dropping window geometry or catalog', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.saveAttachments(attachments)).toBe(true);
    expect(store.saveWindowGeometry({ width: 640, height: 480 })).toBe(true);
    expect(store.saveCatalog({ sessions: [] })).toBe(true);

    expect(store.getAttachments()).toEqual(attachments);
    expect(store.getCatalog()).toEqual({ sessions: [] });
    expect(readAppState(statePath)).toEqual({
      window: { width: 640, height: 480 },
      catalog: { sessions: [] },
      attachments,
    });
  });

  it('keeps the previous state intact when an atomic write fails', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const { messages, log } = collectLogs();
    expect(writeAppState(statePath, { catalog })).toBe(true);

    const stateDirectory = path.dirname(statePath);
    chmodSync(stateDirectory, 0o500);
    try {
      expect(writeAppState(statePath, { catalog: { sessions: [] } }, log)).toBe(false);
    } finally {
      chmodSync(stateDirectory, 0o700);
    }

    expect(readAppState(statePath)).toEqual({ catalog });
    expect(readdirSync(stateDirectory)).toEqual([APP_STATE_FILENAME]);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('failed to write');
  });

  it('returns false and logs when saving fails', () => {
    const directory = tempDirectory();
    const blocker = path.join(directory, 'blocker');
    writeFileSync(blocker, 'not a directory', 'utf8');
    const { messages, log } = collectLogs();
    const store = createStateStore(path.join(blocker, APP_STATE_FILENAME), log);

    expect(store.saveCatalog(catalog)).toBe(false);
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(false);
    expect(messages.filter((message) => message.includes('failed to read'))).toHaveLength(2);
    expect(messages.filter((message) => message.includes('failed to write'))).toHaveLength(2);
  });
});

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore, readAppState } from '../src/main/app-state';
import type { AppStateStore } from '../src/main/app-state';
import { createSessionStore, mergeDiscoveredSessions } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-session-store-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function discovered(
  overrides: Partial<DiscoveredSession> & Pick<DiscoveredSession, 'id'>,
): DiscoveredSession {
  const base: DiscoveredSession = {
    id: overrides.id,
    path: overrides.path ?? `/pi/sessions/${overrides.id}.jsonl`,
    project: overrides.project ?? '/work/alpha',
    firstMessage: overrides.firstMessage ?? `First message ${overrides.id}`,
    modifiedAt: overrides.modifiedAt ?? '2025-01-02T03:04:05.000Z',
  };
  return overrides.name !== undefined ? { ...base, name: overrides.name } : base;
}

function createStore(
  directory: string,
  sessions: readonly DiscoveredSession[],
  appState?: AppStateStore,
) {
  const statePath = path.join(directory, APP_STATE_FILENAME);
  const stateStore = appState ?? createStateStore(statePath, () => undefined);
  const store = createSessionStore({
    appState: stateStore,
    discover: () => Promise.resolve(sessions),
    logError: () => undefined,
  });
  return { statePath, stateStore, store };
}

describe('mergeDiscoveredSessions', () => {
  it('derives titles from pi names and truncated first messages', () => {
    const catalog = mergeDiscoveredSessions(
      [
        discovered({ id: 'named', name: 'Named session', firstMessage: 'ignored' }),
        discovered({ id: 'message', firstMessage: 'A'.repeat(100) }),
        discovered({ id: 'empty', firstMessage: '   ' }),
      ],
      [],
    );

    expect(catalog.sessions.map((session) => [session.id, session.title])).toEqual([
      ['named', 'Named session'],
      ['message', `${'A'.repeat(59)}…`],
      ['empty', 'Untitled session'],
    ]);
  });

  it('applies remembered archived flags and drops sessions without a Project', () => {
    const catalog = mergeDiscoveredSessions(
      [
        discovered({ id: 'keep' }),
        discovered({ id: 'archived' }),
        discovered({ id: 'no-cwd', project: '' }),
      ],
      [
        {
          id: 'archived',
          path: '/pi/sessions/archived.jsonl',
          project: '/work/alpha',
          archived: true,
        },
      ],
    );

    expect(catalog.sessions).toEqual([
      {
        id: 'keep',
        path: '/pi/sessions/keep.jsonl',
        project: '/work/alpha',
        title: 'First message keep',
        modifiedAt: '2025-01-02T03:04:05.000Z',
        archived: false,
      },
      {
        id: 'archived',
        path: '/pi/sessions/archived.jsonl',
        project: '/work/alpha',
        title: 'First message archived',
        modifiedAt: '2025-01-02T03:04:05.000Z',
        archived: true,
      },
    ]);
  });

  it('keeps remembered focus only when the Session is visible and selected Project only when it still has a Session', () => {
    const catalog = mergeDiscoveredSessions(
      [
        discovered({ id: 'a1', project: '/work/alpha' }),
        discovered({ id: 'b1', project: '/work/beta' }),
      ],
      [],
      { focusedSessionId: 'b1', selectedProject: '/work/beta' },
    );

    expect(catalog.focusedSessionId).toBe('b1');
    expect(catalog.selectedProject).toBe('/work/beta');

    const stale = mergeDiscoveredSessions([discovered({ id: 'a1', project: '/work/alpha' })], [], {
      focusedSessionId: 'gone',
      selectedProject: '/work/gone',
    });
    expect(stale.focusedSessionId).toBeNull();
    expect(stale.selectedProject).toBeNull();
  });
});

describe('createSessionStore', () => {
  it('discovers Sessions and persists the merged catalog without touching transcripts', async () => {
    const directory = tempDirectory();
    const transcript = path.join(directory, 'transcript.jsonl');
    writeFileSync(transcript, '{"type":"session"}\n', 'utf8');
    const sessions = [discovered({ id: 'a1', path: transcript, firstMessage: 'Hello there' })];
    const { statePath, store } = createStore(directory, sessions);

    const snapshot = await store.refresh();

    expect(snapshot.sessions).toEqual([
      {
        id: 'a1',
        path: transcript,
        project: '/work/alpha',
        title: 'Hello there',
        modifiedAt: '2025-01-02T03:04:05.000Z',
        archived: false,
      },
    ]);
    expect(readFileSync(transcript, 'utf8')).toBe('{"type":"session"}\n');
    expect(readAppState(statePath)).toEqual({
      catalog: {
        sessions: [{ id: 'a1', path: transcript, project: '/work/alpha', archived: false }],
      },
    });
  });

  it('recovers from malformed app state without deleting transcripts', async () => {
    const directory = tempDirectory();
    const statePath = path.join(directory, APP_STATE_FILENAME);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, '{definitely not json', 'utf8');
    const transcript = path.join(directory, 'transcript.jsonl');
    writeFileSync(transcript, 'transcript bytes', 'utf8');
    const sessions = [discovered({ id: 'a1', path: transcript })];
    const { store } = createStore(directory, sessions);

    const snapshot = await store.refresh();

    expect(snapshot.sessions.map((session) => session.id)).toEqual(['a1']);
    expect(existsSync(transcript)).toBe(true);
    expect(readFileSync(transcript, 'utf8')).toBe('transcript bytes');
    expect(readAppState(statePath, () => undefined)).toEqual({
      catalog: {
        sessions: [{ id: 'a1', path: transcript, project: '/work/alpha', archived: false }],
      },
    });
  });

  it('round-trips focus and selected Project metadata across a restart', async () => {
    const directory = tempDirectory();
    const sessions = [
      discovered({ id: 'a1', project: '/work/alpha' }),
      discovered({ id: 'b1', project: '/work/beta' }),
    ];
    const first = createStore(directory, sessions);

    await first.store.refresh();
    first.store.selectProject('/work/beta');
    first.store.focusSession('b1');

    const second = createStore(directory, sessions);
    const snapshot = await second.store.refresh();

    expect(snapshot.selectedProject).toBe('/work/beta');
    expect(snapshot.focusedSessionId).toBe('b1');
  });

  it('archives and unarchives Sessions without removing their remembered metadata', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'b1' })];
    const { store } = createStore(directory, sessions);
    await store.refresh();
    store.focusSession('a1');

    const archived = store.setArchived('a1', true);
    expect(archived.sessions.find((session) => session.id === 'a1')?.archived).toBe(true);
    expect(archived.focusedSessionId).toBeNull();

    const restarted = createStore(directory, sessions);
    const snapshot = await restarted.store.refresh();
    expect(snapshot.sessions.find((session) => session.id === 'a1')?.archived).toBe(true);
    expect(snapshot.focusedSessionId).toBeNull();

    restarted.store.setArchived('a1', false);
    const restored = await createStore(directory, sessions).store.refresh();
    expect(restored.sessions.find((session) => session.id === 'a1')?.archived).toBe(false);
  });

  it('archives without deleting the pi transcript and unarchives back under its Project', async () => {
    const directory = tempDirectory();
    const transcript = path.join(directory, 'a1.jsonl');
    writeFileSync(transcript, '{"type":"session"}\n', 'utf8');
    const sessions = [
      discovered({ id: 'a1', path: transcript, project: '/work/alpha' }),
      discovered({ id: 'b1', project: '/work/beta' }),
    ];
    const { store } = createStore(directory, sessions);
    await store.refresh();
    store.selectProject('/work/beta');

    store.setArchived('a1', true);
    expect(existsSync(transcript)).toBe(true);
    expect(readFileSync(transcript, 'utf8')).toBe('{"type":"session"}\n');
    expect(store.snapshot().selectedProject).toBe('/work/beta');

    store.setArchived('a1', false);
    expect(store.snapshot().sessions.find((session) => session.id === 'a1')?.archived).toBe(false);
    expect(store.snapshot().selectedProject).toBe('/work/alpha');
    expect(existsSync(transcript)).toBe(true);
  });

  it('ignores focus for unknown or archived Sessions and selection of empty Projects', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'archived' })];
    const { store, statePath } = createStore(directory, sessions);
    await store.refresh();
    store.setArchived('archived', true);
    const before = readAppState(statePath);

    store.focusSession('archived');
    store.focusSession('missing');
    store.selectProject('/work/empty');

    expect(readAppState(statePath)).toEqual(before);
    expect(store.snapshot().focusedSessionId).toBeNull();
  });

  it('adds a new Session, focuses it and surfaces its brand-new Project', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1', project: '/work/alpha' })];
    const { store, statePath } = createStore(directory, sessions);
    await store.refresh();

    const added = store.addSession({
      id: 'new1',
      path: '/pi/sessions/new1.jsonl',
      project: '/work/new/',
      title: 'Fix the new project',
      modifiedAt: '2025-02-01T00:00:00.000Z',
    });

    expect(added.sessions.find((session) => session.id === 'new1')).toEqual({
      id: 'new1',
      path: '/pi/sessions/new1.jsonl',
      project: '/work/new',
      title: 'Fix the new project',
      modifiedAt: '2025-02-01T00:00:00.000Z',
      archived: false,
    });
    expect(added.focusedSessionId).toBe('new1');
    expect(added.selectedProject).toBe('/work/new');
    expect(readAppState(statePath, () => undefined)?.catalog).toEqual({
      sessions: [
        {
          id: 'a1',
          path: '/pi/sessions/a1.jsonl',
          project: '/work/alpha',
          archived: false,
        },
        {
          id: 'new1',
          path: '/pi/sessions/new1.jsonl',
          project: '/work/new',
          archived: false,
        },
      ],
      focusedSessionId: 'new1',
      selectedProject: '/work/new',
    });

    const restarted = createStore(directory, [
      ...sessions,
      discovered({
        id: 'new1',
        path: '/pi/sessions/new1.jsonl',
        project: '/work/new',
        firstMessage: 'Fix the new project',
      }),
    ]);
    const snapshot = await restarted.store.refresh();
    expect(snapshot.focusedSessionId).toBe('new1');
    expect(snapshot.selectedProject).toBe('/work/new');
    expect(snapshot.sessions.map((session) => session.id)).toEqual(['a1', 'new1']);
  });

  it('preserves the remembered archive flag when a transcript temporarily disappears', async () => {
    const directory = tempDirectory();
    const first = createStore(directory, [discovered({ id: 'a1' })]);
    await first.store.refresh();
    first.store.setArchived('a1', true);

    const empty = createStore(directory, []);
    await empty.store.refresh();

    expect(readAppState(empty.statePath, () => undefined)?.catalog?.sessions).toEqual([
      {
        id: 'a1',
        path: '/pi/sessions/a1.jsonl',
        project: '/work/alpha',
        archived: true,
      },
    ]);
  });
});

describe('createSessionStore setTitle', () => {
  it('updates only the title of the targeted Session in the snapshot', async () => {
    const directory = tempDirectory();
    const sessions = [
      discovered({ id: 'a1', firstMessage: 'Old title' }),
      discovered({ id: 'b1', firstMessage: 'Other title' }),
    ];
    const { store } = createStore(directory, sessions);
    await store.refresh();

    const renamed = store.setTitle('a1', 'New title');

    expect(renamed.sessions.find((session) => session.id === 'a1')?.title).toBe('New title');
    expect(store.snapshot().sessions.find((session) => session.id === 'b1')?.title).toBe(
      'Other title',
    );
  });

  it('returns the same catalog for an unknown Session or an unchanged title', async () => {
    const directory = tempDirectory();
    const { store } = createStore(directory, [discovered({ id: 'a1', firstMessage: 'Old title' })]);
    await store.refresh();
    const before = store.snapshot();

    expect(store.setTitle('missing', 'Whatever')).toBe(before);
    expect(store.setTitle('a1', 'Old title')).toBe(before);
    expect(store.snapshot()).toBe(before);
  });

  it('leaves order, focus, selected Project, and archive state untouched', async () => {
    const directory = tempDirectory();
    const sessions = [
      discovered({ id: 'a1', project: '/work/alpha', modifiedAt: '2025-01-03T00:00:00.000Z' }),
      discovered({ id: 'a2', project: '/work/alpha', modifiedAt: '2025-01-01T00:00:00.000Z' }),
      discovered({ id: 'b1', project: '/work/beta', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    ];
    const { store } = createStore(directory, sessions);
    await store.refresh();
    store.setArchived('a2', true);
    store.focusSession('b1');
    const before = store.snapshot();

    const renamed = store.setTitle('a1', 'Renamed');

    expect(renamed.sessions.map((session) => session.id)).toEqual(
      before.sessions.map((session) => session.id),
    );
    expect(renamed.focusedSessionId).toBe('b1');
    expect(renamed.selectedProject).toBe('/work/beta');
    expect(renamed.sessions.find((session) => session.id === 'a2')?.archived).toBe(true);
    expect(renamed.sessions.find((session) => session.id === 'a1')).toEqual({
      ...before.sessions.find((session) => session.id === 'a1'),
      title: 'Renamed',
    });
    expect(renamed.sessions.find((session) => session.id === 'b1')).toEqual(
      before.sessions.find((session) => session.id === 'b1'),
    );
  });

  it('does not write a title into persisted app state', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1', firstMessage: 'Old title' })];
    const { store, statePath } = createStore(directory, sessions);
    await store.refresh();
    const before = readAppState(statePath);

    store.setTitle('a1', 'Renamed');

    const after = readAppState(statePath);
    expect(after).toEqual(before);
    expect(after).toEqual({
      catalog: {
        sessions: [
          {
            id: 'a1',
            path: '/pi/sessions/a1.jsonl',
            project: '/work/alpha',
            archived: false,
          },
        ],
      },
    });

    const restarted = createStore(directory, sessions);
    const snapshot = await restarted.store.refresh();
    expect(snapshot.sessions.find((session) => session.id === 'a1')?.title).toBe('Old title');
  });
});

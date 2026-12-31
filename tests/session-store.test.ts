import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore, readAppState } from '../src/main/app-state';
import type { AppStateStore } from '../src/main/app-state';
import { createSessionStore, mergeDiscoveredSessions } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import type { ProjectRecord } from '../src/shared/project';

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
    workingDirectory: overrides.workingDirectory ?? '/work/alpha',
    firstMessage: overrides.firstMessage ?? `First message ${overrides.id}`,
    modifiedAt: overrides.modifiedAt ?? '2025-01-02T03:04:05.000Z',
  };
  return overrides.name !== undefined ? { ...base, name: overrides.name } : base;
}

const FIXTURE_BRANCH = 'feat/teal-kyoto-otter';

function createProjectFixture(
  store: ReturnType<typeof createSessionStore>,
  name: string,
  directory = '/work/alpha',
) {
  return store.createProjectWithDetails({
    name,
    directory,
    branch: FIXTURE_BRANCH,
    note: '',
    initialRepoPaths: [],
  });
}

function createStore(
  directory: string,
  sessions: readonly DiscoveredSession[],
  options: {
    readonly appState?: AppStateStore;
    readonly projectIds?: readonly string[];
  } = {},
) {
  const statePath = path.join(directory, APP_STATE_FILENAME);
  const stateStore = options.appState ?? createStateStore(statePath, () => undefined);
  const ids = [...(options.projectIds ?? [])];
  const store = createSessionStore({
    appState: stateStore,
    discover: () => Promise.resolve(sessions),
    logError: () => undefined,
    createProjectId: () => {
      const next = ids.shift();
      if (next === undefined) {
        throw new Error('unexpected Project id request');
      }
      return next;
    },
  });
  return { statePath, stateStore, store };
}

const projects: readonly ProjectRecord[] = [
  {
    id: 'p_alpha',
    name: 'Alpha',
    notes: 'Alpha note',
    archived: false,
    directory: null,
    branch: null,
    initialRepoPaths: [],
  },
  {
    id: 'p_beta',
    name: 'Beta',
    notes: '',
    archived: false,
    directory: null,
    branch: null,
    initialRepoPaths: [],
  },
];

describe('mergeDiscoveredSessions', () => {
  it('derives titles from pi names and truncated first messages', () => {
    const catalog = mergeDiscoveredSessions(
      [
        discovered({ id: 'named', name: 'Named session', firstMessage: 'ignored' }),
        discovered({ id: 'message', firstMessage: 'A'.repeat(100) }),
        discovered({ id: 'empty', firstMessage: '   ' }),
      ],
      [],
      [],
    );

    expect(catalog.sessions.map((session) => [session.id, session.title])).toEqual([
      ['named', 'Named session'],
      ['message', `${'A'.repeat(59)}…`],
      ['empty', 'Untitled session'],
    ]);
  });

  it('normalizes Working Directories and drops Sessions without one', () => {
    const catalog = mergeDiscoveredSessions(
      [
        discovered({ id: 'keep', workingDirectory: ' /work/alpha// ' }),
        discovered({ id: 'no-dir', workingDirectory: '   ' }),
      ],
      [],
      [],
    );

    expect(catalog.sessions).toEqual([
      {
        id: 'keep',
        path: '/pi/sessions/keep.jsonl',
        workingDirectory: '/work/alpha',
        projectId: null,
        title: 'First message keep',
        modifiedAt: '2025-01-02T03:04:05.000Z',
        archived: false,
      },
    ]);
  });

  it('applies remembered archived flags and membership, normalizing dangling projectIds to absent', () => {
    const catalog = mergeDiscoveredSessions(
      [discovered({ id: 'keep' }), discovered({ id: 'archived' }), discovered({ id: 'dangling' })],
      [
        {
          id: 'keep',
          path: '/pi/sessions/keep.jsonl',
          projectId: 'p_beta',
          archived: false,
        },
        {
          id: 'archived',
          path: '/pi/sessions/archived.jsonl',
          projectId: 'p_alpha',
          archived: true,
        },
        {
          id: 'dangling',
          path: '/pi/sessions/dangling.jsonl',
          projectId: 'p_gone',
          archived: false,
        },
      ],
      projects,
    );

    expect(catalog.sessions).toEqual([
      {
        id: 'keep',
        path: '/pi/sessions/keep.jsonl',
        workingDirectory: '/work/alpha',
        projectId: 'p_beta',
        title: 'First message keep',
        modifiedAt: '2025-01-02T03:04:05.000Z',
        archived: false,
      },
      {
        id: 'archived',
        path: '/pi/sessions/archived.jsonl',
        workingDirectory: '/work/alpha',
        projectId: 'p_alpha',
        title: 'First message archived',
        modifiedAt: '2025-01-02T03:04:05.000Z',
        archived: true,
      },
      {
        id: 'dangling',
        path: '/pi/sessions/dangling.jsonl',
        workingDirectory: '/work/alpha',
        projectId: null,
        title: 'First message dangling',
        modifiedAt: '2025-01-02T03:04:05.000Z',
        archived: false,
      },
    ]);
  });

  it('drops remembered metadata for missing transcripts while active transcripts stay listed', () => {
    const catalog = mergeDiscoveredSessions(
      [discovered({ id: 'present' })],
      [
        {
          id: 'dormant',
          path: '/pi/sessions/dormant.jsonl',
          projectId: 'p_alpha',
          archived: true,
        },
      ],
      projects,
    );

    expect(catalog.sessions.map((session) => session.id)).toEqual(['present']);
  });

  it('restores focus only for a discovered non-archived Session', () => {
    const active = mergeDiscoveredSessions([discovered({ id: 'a1' })], [], projects, {
      focusedSessionId: 'a1',
    });
    expect(active.focusedSessionId).toBe('a1');

    const archived = mergeDiscoveredSessions(
      [discovered({ id: 'a1' })],
      [{ id: 'a1', path: '/pi/sessions/a1.jsonl', archived: true }],
      projects,
      { focusedSessionId: 'a1' },
    );
    expect(archived.focusedSessionId).toBeNull();

    const missing = mergeDiscoveredSessions([], [], projects, { focusedSessionId: 'gone' });
    expect(missing.focusedSessionId).toBeNull();
  });

  it('lets a valid saved selection including explicit Ungrouped win over focus', () => {
    const focused = mergeDiscoveredSessions(
      [discovered({ id: 'a1' })],
      [{ id: 'a1', path: '/pi/sessions/a1.jsonl', projectId: 'p_beta', archived: false }],
      projects,
      { focusedSessionId: 'a1', selectedProjectId: 'p_alpha' },
    );
    expect(focused.selectedProjectId).toBe('p_alpha');

    const explicitUngrouped = mergeDiscoveredSessions(
      [discovered({ id: 'a1' })],
      [{ id: 'a1', path: '/pi/sessions/a1.jsonl', projectId: 'p_beta', archived: false }],
      projects,
      { focusedSessionId: 'a1', selectedProjectId: null },
    );
    expect(explicitUngrouped.selectedProjectId).toBeNull();
  });

  it('falls back to the focused Session Project or Ungrouped when selection is absent or invalid', () => {
    const remembered = [
      { id: 'a1', path: '/pi/sessions/a1.jsonl', projectId: 'p_beta', archived: false },
    ];
    const absent = mergeDiscoveredSessions([discovered({ id: 'a1' })], remembered, projects, {
      focusedSessionId: 'a1',
    });
    expect(absent.selectedProjectId).toBe('p_beta');

    const invalid = mergeDiscoveredSessions([discovered({ id: 'a1' })], remembered, projects, {
      focusedSessionId: 'a1',
      selectedProjectId: 'p_gone',
    });
    expect(invalid.selectedProjectId).toBe('p_beta');

    const noFocus = mergeDiscoveredSessions([discovered({ id: 'a1' })], remembered, projects, {
      selectedProjectId: 'p_gone',
    });
    expect(noFocus.selectedProjectId).toBeNull();
  });

  it('normalizes lastWorkingDirectory and defaults it to null', () => {
    expect(mergeDiscoveredSessions([], [], [], {}).lastWorkingDirectory).toBeNull();
    expect(
      mergeDiscoveredSessions([], [], [], { lastWorkingDirectory: ' /work/last/ ' })
        .lastWorkingDirectory,
    ).toBe('/work/last');
  });
});

describe('createSessionStore discovery and persistence', () => {
  it('discovers Sessions and persists the v2 catalog without touching transcripts', async () => {
    const directory = tempDirectory();
    const transcript = path.join(directory, 'transcript.jsonl');
    writeFileSync(transcript, '{"type":"session"}\n', 'utf8');
    const sessions = [discovered({ id: 'a1', path: transcript, firstMessage: 'Hello there' })];
    const { statePath, store } = createStore(directory, sessions);

    const snapshot = await store.refresh();

    expect(snapshot).toEqual({
      projects: [],
      sessions: [
        {
          id: 'a1',
          path: transcript,
          workingDirectory: '/work/alpha',
          projectId: null,
          title: 'Hello there',
          modifiedAt: '2025-01-02T03:04:05.000Z',
          archived: false,
        },
      ],
      focusedSessionId: null,
      selectedProjectId: null,
      lastWorkingDirectory: null,
    });
    expect(readFileSync(transcript, 'utf8')).toBe('{"type":"session"}\n');
    expect(readAppState(statePath)).toEqual({
      catalog: {
        version: 4,
        projects: [],
        sessions: [{ id: 'a1', path: transcript, archived: false }],
        selectedProjectId: null,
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
    const { store } = createStore(directory, [discovered({ id: 'a1', path: transcript })]);

    const snapshot = await store.refresh();

    expect(snapshot.sessions.map((session) => session.id)).toEqual(['a1']);
    expect(existsSync(transcript)).toBe(true);
    expect(readFileSync(transcript, 'utf8')).toBe('transcript bytes');
    expect(readAppState(statePath, () => undefined)).toEqual({
      catalog: {
        version: 4,
        projects: [],
        sessions: [{ id: 'a1', path: transcript, archived: false }],
        selectedProjectId: null,
      },
    });
  });

  it('migrates a v1 catalog on refresh without creating Projects and persists v2', async () => {
    const directory = tempDirectory();
    const statePath = path.join(directory, APP_STATE_FILENAME);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          sessions: [
            { id: 'a1', path: '/pi/sessions/a1.jsonl', project: '/work/alpha', archived: true },
          ],
          selectedProject: '/work/alpha',
        },
      }),
      'utf8',
    );
    const { store } = createStore(directory, [
      discovered({ id: 'a1', workingDirectory: '/work/alpha' }),
    ]);

    const snapshot = await store.refresh();

    expect(snapshot.projects).toEqual([]);
    expect(snapshot.sessions[0]).toMatchObject({
      id: 'a1',
      workingDirectory: '/work/alpha',
      projectId: null,
      archived: true,
    });
    expect(snapshot.selectedProjectId).toBeNull();
    expect(readAppState(statePath)).toEqual({
      catalog: {
        version: 4,
        projects: [],
        sessions: [{ id: 'a1', path: '/pi/sessions/a1.jsonl', archived: true }],
        selectedProjectId: null,
      },
    });
  });

  it('round-trips Projects, selection, last Working Directory and focus across a restart', async () => {
    const directory = tempDirectory();
    const sessions = [
      discovered({ id: 'a1', workingDirectory: '/work/alpha' }),
      discovered({ id: 'b1', workingDirectory: '/work/beta' }),
    ];
    const first = createStore(directory, sessions, { projectIds: ['p_one', 'p_two'] });
    await first.store.refresh();
    const alpha = createProjectFixture(first.store, 'Alpha').projects.at(-1);
    createProjectFixture(first.store, 'Beta', '/work/beta');
    const beta = first.store.snapshot().projects.at(-1);
    expect(alpha).toEqual({
      id: 'p_one',
      name: 'Alpha',
      notes: '',
      archived: false,
      directory: '/work/alpha',
      branch: FIXTURE_BRANCH,
      initialRepoPaths: [],
    });
    expect(beta).toEqual({
      id: 'p_two',
      name: 'Beta',
      notes: '',
      archived: false,
      directory: '/work/beta',
      branch: FIXTURE_BRANCH,
      initialRepoPaths: [],
    });

    first.store.moveSession('b1', 'p_two');
    first.store.selectProject('p_two');
    first.store.focusSession('b1');
    first.store.setLastWorkingDirectory(' /work/last/ ');

    const second = createStore(directory, sessions, { projectIds: [] });
    const snapshot = await second.store.refresh();

    expect(snapshot.projects).toEqual([
      {
        id: 'p_one',
        name: 'Alpha',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_two',
        name: 'Beta',
        notes: '',
        archived: false,
        directory: '/work/beta',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(snapshot.sessions.find((session) => session.id === 'b1')?.projectId).toBe('p_two');
    expect(snapshot.selectedProjectId).toBe('p_two');
    expect(snapshot.focusedSessionId).toBe('b1');
    expect(snapshot.lastWorkingDirectory).toBe('/work/last');
  });
});

describe('Project lifecycle and membership', () => {
  it('creates Projects in order with generated ids, selects them and normalizes names', async () => {
    const directory = tempDirectory();
    const { store, statePath } = createStore(directory, [], {
      projectIds: ['p_one', 'p_two', 'p_three', 'p_four'],
    });
    await store.refresh();

    const first = createProjectFixture(store, '  Acme   Labs ');
    expect(first.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme Labs',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(first.selectedProjectId).toBe('p_one');

    const second = createProjectFixture(store, 'Ungrouped');
    expect(second.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme Labs',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_two',
        name: 'Ungrouped',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);

    const duplicate = createProjectFixture(store, 'Acme Labs');
    expect(duplicate.projects.at(-1)).toEqual({
      id: 'p_three',
      name: 'Acme Labs',
      notes: '',
      archived: false,
      directory: '/work/alpha',
      branch: FIXTURE_BRANCH,
      initialRepoPaths: [],
    });

    const before = store.snapshot();
    expect(createProjectFixture(store, '   ')).toBe(before);
    expect(createProjectFixture(store, 'a'.repeat(61))).toBe(before);

    expect(readAppState(statePath)?.catalog?.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme Labs',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_two',
        name: 'Ungrouped',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_three',
        name: 'Acme Labs',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
  });

  it('renames a Project in place while preserving id, order, members, focus and selection', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'b1' })];
    const { store } = createStore(directory, sessions, {
      projectIds: ['p_one', 'p_two', 'p_three'],
    });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    createProjectFixture(store, 'Beta');
    store.moveSession('a1', 'p_one');
    store.selectProject('p_two');
    store.focusSession('a1');
    store.selectProject('p_two');

    const renamed = store.renameProject('p_one', '  Gamma  ');
    expect(renamed.projects).toEqual([
      {
        id: 'p_one',
        name: 'Gamma',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_two',
        name: 'Beta',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(renamed.sessions.find((session) => session.id === 'a1')?.projectId).toBe('p_one');
    expect(renamed.focusedSessionId).toBe('a1');
    expect(renamed.selectedProjectId).toBe('p_two');

    const before = store.snapshot();
    expect(store.renameProject('p_one', '   ')).toBe(before);
    expect(store.renameProject('p_gone', 'Nope')).toBe(before);
    expect(store.renameProject('p_one', 'Gamma')).toBe(before);
  });

  it('deletes a Project, clears active, archived and dormant membership, and falls back selection only when selected', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'a2' }), discovered({ id: 'u1' })];
    const { store } = createStore(directory, sessions, { projectIds: ['p_one'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    store.moveSession('a1', 'p_one');
    store.moveSession('a2', 'p_one');
    store.setArchived('a2', true);
    store.selectProject('p_one');
    store.focusSession('a1');

    const before = store.snapshot();
    expect(before.sessions.filter((session) => session.projectId === 'p_one')).toHaveLength(2);

    const deleted = store.deleteProject('p_one');
    expect(deleted.projects).toEqual([]);
    expect(deleted.sessions.find((session) => session.id === 'a1')?.projectId).toBeNull();
    expect(deleted.sessions.find((session) => session.id === 'a2')).toMatchObject({
      projectId: null,
      archived: true,
    });
    expect(deleted.selectedProjectId).toBeNull();
    expect(deleted.focusedSessionId).toBe('a1');
    expect(deleted.sessions).toContainEqual(
      expect.objectContaining({ id: 'a1', workingDirectory: '/work/alpha' }),
    );

    expect(store.deleteProject('p_gone')).toBe(deleted);
  });

  it('preserves selection and focus when deleting a non-selected Project', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'b1' })];
    const { store } = createStore(directory, sessions, { projectIds: ['p_one', 'p_two'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    createProjectFixture(store, 'Beta');
    store.moveSession('a1', 'p_one');
    store.moveSession('b1', 'p_two');
    store.focusSession('b1');

    const deleted = store.deleteProject('p_one');
    expect(deleted.selectedProjectId).toBe('p_two');
    expect(deleted.focusedSessionId).toBe('b1');
    expect(deleted.sessions.find((session) => session.id === 'b1')?.projectId).toBe('p_two');
    expect(deleted.sessions.find((session) => session.id === 'a1')?.projectId).toBeNull();
  });

  it('clears dormant remembered membership on Project delete and drops dangling projectIds on save', async () => {
    const directory = tempDirectory();
    const first = createStore(directory, [discovered({ id: 'a1' })], { projectIds: ['p_one'] });
    await first.store.refresh();
    createProjectFixture(first.store, 'Alpha');
    first.store.moveSession('a1', 'p_one');

    const noTranscripts = createStore(directory, [], { projectIds: [] });
    await noTranscripts.store.refresh();
    expect(readAppState(noTranscripts.statePath)?.catalog?.sessions).toEqual([
      { id: 'a1', path: '/pi/sessions/a1.jsonl', archived: false, projectId: 'p_one' },
    ]);
    noTranscripts.store.deleteProject('p_one');
    expect(readAppState(noTranscripts.statePath)?.catalog).toEqual({
      version: 4,
      projects: [],
      sessions: [{ id: 'a1', path: '/pi/sessions/a1.jsonl', archived: false }],
      selectedProjectId: null,
    });
  });

  it('moves a Session changing only projectId for active and archived Sessions', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'a2' })];
    const { store, statePath } = createStore(directory, sessions, {
      projectIds: ['p_one', 'p_two'],
    });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    createProjectFixture(store, 'Beta');
    store.setArchived('a2', true);
    store.focusSession('a1');
    store.selectProject('p_two');

    const moved = store.moveSession('a1', 'p_one');
    expect(moved.sessions.find((session) => session.id === 'a1')).toMatchObject({
      projectId: 'p_one',
      workingDirectory: '/work/alpha',
      archived: false,
    });
    expect(moved.focusedSessionId).toBe('a1');
    expect(moved.selectedProjectId).toBe('p_two');

    const movedArchived = store.moveSession('a2', 'p_one');
    expect(movedArchived.sessions.find((session) => session.id === 'a2')).toMatchObject({
      projectId: 'p_one',
      archived: true,
    });
    expect(movedArchived.focusedSessionId).toBe('a1');

    const before = store.snapshot();
    expect(store.moveSession('a1', 'p_gone')).toBe(before);
    expect(store.moveSession('missing', 'p_one')).toBe(before);
    expect(store.moveSession('a1', 'p_one')).toBe(before);
    expect(
      readAppState(statePath)?.catalog?.sessions.find((session) => session.id === 'a2'),
    ).toEqual({
      id: 'a2',
      path: '/pi/sessions/a2.jsonl',
      archived: true,
      projectId: 'p_one',
    });
  });

  it('changes only selection when selecting a Project or Ungrouped, including empty Projects', async () => {
    const directory = tempDirectory();
    const { store, statePath } = createStore(directory, [discovered({ id: 'a1' })], {
      projectIds: ['p_one', 'p_two'],
    });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    createProjectFixture(store, 'Empty');
    store.focusSession('a1');

    const selected = store.selectProject('p_one');
    expect(selected.selectedProjectId).toBe('p_one');
    expect(selected.focusedSessionId).toBe('a1');
    expect(selected.sessions[0]?.projectId).toBeNull();

    const ungrouped = store.selectProject(null);
    expect(ungrouped.selectedProjectId).toBeNull();
    expect(ungrouped.focusedSessionId).toBe('a1');
    expect(readAppState(statePath)?.catalog?.selectedProjectId).toBeNull();

    const before = store.snapshot();
    expect(store.selectProject('p_gone')).toBe(before);
  });

  it('focusing a Session selects its Project or Ungrouped and ignores archived or unknown Sessions', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'b1' })];
    const { store, statePath } = createStore(directory, sessions, { projectIds: ['p_one'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    store.moveSession('a1', 'p_one');
    store.selectProject(null);

    const focused = store.focusSession('a1');
    expect(focused.focusedSessionId).toBe('a1');
    expect(focused.selectedProjectId).toBe('p_one');

    const focusUngrouped = store.focusSession('b1');
    expect(focusUngrouped.focusedSessionId).toBe('b1');
    expect(focusUngrouped.selectedProjectId).toBeNull();

    store.setArchived('b1', true);
    const before = readAppState(statePath);
    expect(store.focusSession('b1')).toBe(store.snapshot());
    expect(store.focusSession('missing')).toBe(store.snapshot());
    expect(readAppState(statePath)).toEqual(before);
  });

  it('archives and unarchives without changing membership or selection', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'b1' })];
    const { store } = createStore(directory, sessions, { projectIds: ['p_one'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    store.moveSession('a1', 'p_one');
    store.selectProject('p_one');

    const archived = store.setArchived('a1', true);
    expect(archived.sessions.find((session) => session.id === 'a1')).toMatchObject({
      archived: true,
      projectId: 'p_one',
    });
    expect(archived.selectedProjectId).toBe('p_one');

    const unarchived = store.setArchived('a1', false);
    expect(unarchived.sessions.find((session) => session.id === 'a1')).toMatchObject({
      archived: false,
      projectId: 'p_one',
    });
    expect(unarchived.selectedProjectId).toBe('p_one');
  });

  it('keeps a Project selected when its last active Session is archived or moved', async () => {
    const directory = tempDirectory();
    const { store } = createStore(directory, [discovered({ id: 'a1' })], {
      projectIds: ['p_one'],
    });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    store.moveSession('a1', 'p_one');
    store.selectProject('p_one');

    expect(store.setArchived('a1', true).selectedProjectId).toBe('p_one');
    expect(store.moveSession('a1', null).selectedProjectId).toBe('p_one');
  });

  it('clears focus when archiving the focused Session but leaves selection unchanged', async () => {
    const directory = tempDirectory();
    const { store } = createStore(directory, [discovered({ id: 'a1' })], {
      projectIds: ['p_one'],
    });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    store.moveSession('a1', 'p_one');
    store.focusSession('a1');
    expect(store.snapshot().selectedProjectId).toBe('p_one');

    const archived = store.setArchived('a1', true);
    expect(archived.focusedSessionId).toBeNull();
    expect(archived.selectedProjectId).toBe('p_one');
  });

  it('keeps dormant membership and archived flag and reapplies them when the transcript returns', async () => {
    const directory = tempDirectory();
    const first = createStore(directory, [discovered({ id: 'a1' })], { projectIds: ['p_one'] });
    await first.store.refresh();
    createProjectFixture(first.store, 'Alpha');
    first.store.moveSession('a1', 'p_one');
    first.store.setArchived('a1', true);

    const empty = createStore(directory, [], { projectIds: [] });
    const dormantSnapshot = await empty.store.refresh();
    expect(dormantSnapshot.sessions).toEqual([]);
    expect(readAppState(empty.statePath)?.catalog?.sessions).toEqual([
      {
        id: 'a1',
        path: '/pi/sessions/a1.jsonl',
        archived: true,
        projectId: 'p_one',
      },
    ]);

    const returning = createStore(directory, [discovered({ id: 'a1' })], { projectIds: [] });
    const snapshot = await returning.store.refresh();
    expect(snapshot.projects).toEqual([
      {
        id: 'p_one',
        name: 'Alpha',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(snapshot.sessions[0]).toMatchObject({
      id: 'a1',
      projectId: 'p_one',
      archived: true,
    });
  });
});

describe('Project Note persistence', () => {
  it('creates Projects with an empty note', async () => {
    const directory = tempDirectory();
    const { store, statePath } = createStore(directory, [], { projectIds: ['p_one'] });
    await store.refresh();
    const created = createProjectFixture(store, 'Acme');
    expect(created.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(readAppState(statePath)?.catalog?.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
  });

  it('round-trips a Project Note through state.json across a restart', async () => {
    const directory = tempDirectory();
    const first = createStore(directory, [], { projectIds: ['p_one'] });
    await first.store.refresh();
    createProjectFixture(first.store, 'Acme');
    const notes = 'Line one\nLine two with unicode \u2026 and trailing spaces   ';
    const updated = first.store.setProjectNotes('p_one', notes);
    expect(updated.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme',
        notes,
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(readAppState(first.statePath)?.catalog?.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme',
        notes,
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);

    const second = createStore(directory, [], { projectIds: [] });
    const snapshot = await second.store.refresh();
    expect(snapshot.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme',
        notes,
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);

    const cleared = second.store.setProjectNotes('p_one', '');
    expect(cleared.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
  });

  it('ignores Project Note updates for missing Projects and unchanged notes', async () => {
    const directory = tempDirectory();
    const { store } = createStore(directory, [], { projectIds: ['p_one'] });
    await store.refresh();
    createProjectFixture(store, 'Acme');
    const before = store.snapshot();
    expect(store.setProjectNotes('p_missing', 'Nope')).toBe(before);
    expect(store.setProjectNotes('p_one', '')).toBe(before);
    expect(store.snapshot().projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
  });

  it('preserves Project notes across rename, delete and catalog save', async () => {
    const directory = tempDirectory();
    const { store, statePath } = createStore(directory, [], { projectIds: ['p_one', 'p_two'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    createProjectFixture(store, 'Beta');
    store.setProjectNotes('p_one', 'Alpha note');
    store.setProjectNotes('p_two', 'Beta note');

    const renamed = store.renameProject('p_one', 'Gamma');
    expect(renamed.projects).toEqual([
      {
        id: 'p_one',
        name: 'Gamma',
        notes: 'Alpha note',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_two',
        name: 'Beta',
        notes: 'Beta note',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(readAppState(statePath)?.catalog?.projects).toEqual([
      {
        id: 'p_one',
        name: 'Gamma',
        notes: 'Alpha note',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_two',
        name: 'Beta',
        notes: 'Beta note',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);

    store.selectProject('p_two');
    const deleted = store.deleteProject('p_one');
    expect(deleted.projects).toEqual([
      {
        id: 'p_two',
        name: 'Beta',
        notes: 'Beta note',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(readAppState(statePath)?.catalog?.projects).toEqual([
      {
        id: 'p_two',
        name: 'Beta',
        notes: 'Beta note',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(
      readAppState(statePath)?.catalog?.projects.some((project) => project.id === 'p_one'),
    ).toBe(false);
  });

  it('preserves Project notes through discovered-session merge', () => {
    const catalog = mergeDiscoveredSessions(
      [discovered({ id: 'a1' })],
      [{ id: 'a1', path: '/pi/sessions/a1.jsonl', archived: false, projectId: 'p_alpha' }],
      projects,
      { focusedSessionId: 'a1', selectedProjectId: 'p_alpha' },
    );
    expect(catalog.projects).toEqual([
      {
        id: 'p_alpha',
        name: 'Alpha',
        notes: 'Alpha note',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
      },
      {
        id: 'p_beta',
        name: 'Beta',
        notes: '',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
      },
    ]);
    expect(catalog.sessions[0]?.projectId).toBe('p_alpha');
  });
});

describe('createSessionStore addSession and title', () => {
  it('adds a Session, validates its target Project, focuses it and persists last Working Directory', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' })];
    const { store, statePath } = createStore(directory, sessions, { projectIds: ['p_one'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha', '/work/new');

    store.setLastWorkingDirectory(' /work/new// ');
    const added = store.addSession({
      id: 'new1',
      path: '/pi/sessions/new1.jsonl',
      workingDirectory: '/work/new/',
      projectId: 'p_one',
      title: 'Fix the new project',
      modifiedAt: '2025-02-01T00:00:00.000Z',
    });

    expect(added.sessions.find((session) => session.id === 'new1')).toEqual({
      id: 'new1',
      path: '/pi/sessions/new1.jsonl',
      workingDirectory: '/work/new',
      projectId: 'p_one',
      title: 'Fix the new project',
      modifiedAt: '2025-02-01T00:00:00.000Z',
      archived: false,
    });
    expect(added.focusedSessionId).toBe('new1');
    expect(added.selectedProjectId).toBe('p_one');
    expect(added.lastWorkingDirectory).toBe('/work/new');
    expect(readAppState(statePath)?.catalog).toMatchObject({
      projects: [
        {
          id: 'p_one',
          name: 'Alpha',
          notes: '',
          archived: false,
          directory: '/work/new',
          branch: FIXTURE_BRANCH,
          initialRepoPaths: [],
        },
      ],
      selectedProjectId: 'p_one',
      focusedSessionId: 'new1',
      lastWorkingDirectory: '/work/new',
    });

    const fallback = store.addSession({
      id: 'new2',
      path: '/pi/sessions/new2.jsonl',
      workingDirectory: '/work/new',
      projectId: 'p_gone',
      title: 'Deleted target',
      modifiedAt: '2025-02-02T00:00:00.000Z',
    });
    expect(fallback.sessions.find((session) => session.id === 'new2')?.projectId).toBeNull();
    expect(fallback.selectedProjectId).toBeNull();
    expect(fallback.focusedSessionId).toBe('new2');
  });

  it('ignores addSession records without an id or Working Directory', async () => {
    const directory = tempDirectory();
    const { store } = createStore(directory, []);
    await store.refresh();
    const before = store.snapshot();

    expect(
      store.addSession({
        id: ' ',
        path: '/pi/x.jsonl',
        workingDirectory: '/work/x',
        title: 'X',
        modifiedAt: '2025-02-01T00:00:00.000Z',
      }),
    ).toBe(before);
    expect(
      store.addSession({
        id: 'x',
        path: '/pi/x.jsonl',
        workingDirectory: '   ',
        title: 'X',
        modifiedAt: '2025-02-01T00:00:00.000Z',
      }),
    ).toBe(before);
  });

  it('uses the Session title fallback when addSession receives a blank title', async () => {
    const directory = tempDirectory();
    const { store } = createStore(directory, []);
    await store.refresh();

    const added = store.addSession({
      id: 'fallback',
      path: '/pi/sessions/fallback.jsonl',
      workingDirectory: '/work/x',
      title: '   ',
      modifiedAt: '2025-02-01T00:00:00.000Z',
    });
    expect(added.sessions.find((session) => session.id === 'fallback')?.title).toBe(
      'Untitled session',
    );
  });

  it('updates only the title of a Session without persisting or changing other state', async () => {
    const directory = tempDirectory();
    const sessions = [
      discovered({ id: 'a1', firstMessage: 'Old title', modifiedAt: '2025-01-03T00:00:00.000Z' }),
      discovered({ id: 'b1', firstMessage: 'Other title', modifiedAt: '2025-01-02T00:00:00.000Z' }),
    ];
    const { store, statePath } = createStore(directory, sessions, { projectIds: ['p_one'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    store.moveSession('b1', 'p_one');
    store.focusSession('b1');
    const beforeState = readAppState(statePath);

    const renamed = store.setTitle('a1', 'New title');

    expect(renamed.sessions.find((session) => session.id === 'a1')?.title).toBe('New title');
    expect(renamed.sessions.find((session) => session.id === 'b1')?.title).toBe('Other title');
    expect(renamed.focusedSessionId).toBe('b1');
    expect(renamed.selectedProjectId).toBe('p_one');
    expect(readAppState(statePath)).toEqual(beforeState);

    const before = store.snapshot();
    expect(store.setTitle('missing', 'Whatever')).toBe(before);
    expect(store.setTitle('a1', 'New title')).toBe(before);
  });
});

describe('Project archiving', () => {
  it('persists a Project archived flag and masks nothing on per-Session flags', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'a2' })];
    const { store, statePath } = createStore(directory, sessions, {
      projectIds: ['p_one', 'p_two'],
    });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    createProjectFixture(store, 'Beta');
    store.moveSession('a1', 'p_one');
    store.moveSession('a2', 'p_one');
    store.setArchived('a2', true);
    store.selectProject('p_one');
    store.focusSession('a1');

    const archived = store.archiveProject('p_one');

    expect(archived.projects).toEqual([
      {
        id: 'p_one',
        name: 'Alpha',
        notes: '',
        archived: true,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_two',
        name: 'Beta',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);
    expect(archived.sessions.find((session) => session.id === 'a1')?.archived).toBe(false);
    expect(archived.sessions.find((session) => session.id === 'a2')?.archived).toBe(true);
    expect(archived.focusedSessionId).toBeNull();
    expect(archived.selectedProjectId).toBe('p_two');
    expect(readAppState(statePath)?.catalog?.projects).toEqual([
      {
        id: 'p_one',
        name: 'Alpha',
        notes: '',
        archived: true,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
      {
        id: 'p_two',
        name: 'Beta',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: FIXTURE_BRANCH,
        initialRepoPaths: [],
      },
    ]);

    const unarchived = store.unarchiveProject('p_one');
    expect(unarchived.projects[0]).toEqual({
      id: 'p_one',
      name: 'Alpha',
      notes: '',
      archived: false,
      directory: '/work/alpha',
      branch: FIXTURE_BRANCH,
      initialRepoPaths: [],
    });
    expect(unarchived.selectedProjectId).toBe('p_one');
    expect(unarchived.focusedSessionId).toBeNull();
    expect(unarchived.sessions.find((session) => session.id === 'a2')?.archived).toBe(true);
  });

  it('falls back to the previous active Project, then Ungrouped, and leaves non-viewed selection untouched', async () => {
    const directory = tempDirectory();
    const { store } = createStore(directory, [], { projectIds: ['p_one', 'p_two'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    createProjectFixture(store, 'Beta');
    store.selectProject('p_two');

    const fallback = store.archiveProject('p_two');
    expect(fallback.selectedProjectId).toBe('p_one');

    const unselected = store.archiveProject('p_missing');
    expect(unselected).toBe(store.snapshot());

    const noneLeft = store.archiveProject('p_one');
    expect(noneLeft.selectedProjectId).toBeNull();
  });

  it('rejects selecting, moving into or adding to an archived Project', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' })];
    const { store } = createStore(directory, sessions, { projectIds: ['p_one', 'p_two'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    createProjectFixture(store, 'Beta');
    store.archiveProject('p_one');
    store.selectProject('p_two');

    const before = store.snapshot();
    expect(store.selectProject('p_one')).toBe(before);
    expect(store.moveSession('a1', 'p_one')).toBe(before);
    const added = store.addSession({
      id: 'new1',
      path: '/pi/sessions/new1.jsonl',
      workingDirectory: '/work/alpha',
      projectId: 'p_one',
      title: 'New',
      modifiedAt: '2025-02-01T00:00:00.000Z',
    });
    expect(added.sessions.find((session) => session.id === 'new1')?.projectId).toBeNull();
  });

  it('deleting an archived Project keeps each Session own archived flag and makes them Ungrouped', async () => {
    const directory = tempDirectory();
    const sessions = [discovered({ id: 'a1' }), discovered({ id: 'a2' })];
    const { store } = createStore(directory, sessions, { projectIds: ['p_one'] });
    await store.refresh();
    createProjectFixture(store, 'Alpha');
    store.moveSession('a1', 'p_one');
    store.moveSession('a2', 'p_one');
    store.setArchived('a2', true);
    store.archiveProject('p_one');

    const deleted = store.deleteProject('p_one');

    expect(deleted.projects).toEqual([]);
    expect(deleted.sessions.find((session) => session.id === 'a1')).toMatchObject({
      projectId: null,
      archived: false,
    });
    expect(deleted.sessions.find((session) => session.id === 'a2')).toMatchObject({
      projectId: null,
      archived: true,
    });
  });
});

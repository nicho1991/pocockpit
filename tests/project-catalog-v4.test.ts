import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { CATALOG_VERSION, parseAppState, readAppState } from '../src/main/app-state';
import { createSessionStore } from '../src/main/session-store';
import { createStateStore } from '../src/main/app-state';

const directories: string[] = [];

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'pocockpit-v4-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

describe('catalog v4 migration and persistence', () => {
  it('migrates v3 Projects to null directory/branch while preserving notes, archive and Session membership', () => {
    const state = parseAppState({
      catalog: {
        version: 3,
        projects: [
          { id: 'p_one', name: 'Alpha', notes: 'Note one', archived: true },
          { id: 'p_two', name: 'Beta', notes: '', archived: false },
        ],
        sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: 'p_one' }],
        focusedSessionId: 'a1',
        selectedProjectId: 'p_two',
      },
    });
    expect(state?.catalog).toEqual({
      version: CATALOG_VERSION,
      projects: [
        {
          id: 'p_one',
          name: 'Alpha',
          notes: 'Note one',
          archived: true,
          directory: null,
          branch: null,
          initialRepoPaths: [],
        },
        {
          id: 'p_two',
          name: 'Beta',
          notes: '',
          archived: false,
          directory: null,
          branch: null,
          initialRepoPaths: [],
        },
      ],
      sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: 'p_one' }],
      focusedSessionId: 'a1',
      selectedProjectId: 'p_two',
    });
  });

  it('rejects malformed directory, branch and baseline types while accepting nulls', () => {
    const base = {
      version: 4,
      projects: [{ id: 'p', name: 'Alpha', notes: '', archived: false }],
      sessions: [],
    };
    expect(parseAppState({ catalog: base })?.catalog?.projects[0]).toMatchObject({
      directory: null,
      branch: null,
      initialRepoPaths: [],
    });
    for (const project of [
      { id: 'p', name: 'Alpha', notes: '', directory: 7 },
      { id: 'p', name: 'Alpha', notes: '', branch: { name: 'x' } },
      { id: 'p', name: 'Alpha', notes: '', initialRepoPaths: 'repo' },
      { id: 'p', name: 'Alpha', notes: '', initialRepoPaths: [7] },
    ]) {
      const parsed = parseAppState({ catalog: { version: 4, projects: [project], sessions: [] } });
      expect(parsed?.catalog?.projects).toEqual([]);
    }
  });

  it('round-trips directory, branch, note, archive and baseline as v4 across a restart', async () => {
    const directory = tempDirectory();
    const statePath = join(directory, 'state.json');
    const first = createSessionStore({
      appState: createStateStore(statePath),
      discover: () =>
        Promise.resolve([
          {
            id: 'a1',
            path: '/pi/a1.jsonl',
            workingDirectory: '/proj',
            modifiedAt: '2025-01-02T00:00:00.000Z',
          },
        ]),
      createProjectId: () => 'p_one',
    });
    await first.refresh();
    const created = first.createProjectWithDetails({
      name: 'Acme',
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      note: 'Initial note',
      initialRepoPaths: ['alpha'],
    });
    expect(created.projects).toEqual([
      {
        id: 'p_one',
        name: 'Acme',
        notes: 'Initial note',
        archived: false,
        directory: '/proj',
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: ['alpha'],
      },
    ]);
    expect(created.selectedProjectId).toBe('p_one');

    const persisted = readAppState(statePath, () => undefined);
    expect(persisted?.catalog?.version).toBe(4);
    expect(persisted?.catalog?.projects).toEqual(created.projects);

    const second = createSessionStore({
      appState: createStateStore(statePath),
      discover: () =>
        Promise.resolve([
          {
            id: 'a1',
            path: '/pi/a1.jsonl',
            workingDirectory: '/proj',
            modifiedAt: '2025-01-02T00:00:00.000Z',
          },
        ]),
    });
    const reloaded = await second.refresh();
    expect(reloaded.projects).toEqual(created.projects);
  });

  it('round-trips a root-repo baseline as v4 and keeps Session membership across a restart', async () => {
    const directory = tempDirectory();
    const statePath = join(directory, 'state.json');
    const discover = () =>
      Promise.resolve([
        {
          id: 'a1',
          path: '/pi/a1.jsonl',
          workingDirectory: '/proj',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ]);
    const first = createSessionStore({
      appState: createStateStore(statePath),
      discover,
      createProjectId: () => 'p_root',
    });
    await first.refresh();
    first.createProjectWithDetails({
      name: 'Root repo',
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      note: '',
      initialRepoPaths: [''],
    });
    first.moveSession('a1', 'p_root');

    const persisted = readAppState(statePath, () => undefined);
    expect(persisted?.catalog?.projects).toEqual([
      {
        id: 'p_root',
        name: 'Root repo',
        notes: '',
        archived: false,
        directory: '/proj',
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: [''],
      },
    ]);
    expect(persisted?.catalog?.sessions).toEqual([
      { id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: 'p_root' },
    ]);

    const second = createSessionStore({ appState: createStateStore(statePath), discover });
    const reloaded = await second.refresh();
    expect(reloaded.projects).toEqual(persisted?.catalog?.projects);
    expect(reloaded.sessions.find((session) => session.id === 'a1')?.projectId).toBe('p_root');
  });

  it('sets a legacy Project Directory and Branch once and refuses a second set', async () => {
    const directory = tempDirectory();
    const statePath = join(directory, 'state.json');
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 3,
          projects: [{ id: 'p_legacy', name: 'Legacy', notes: 'Keep', archived: false }],
          sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: 'p_legacy' }],
        },
      }),
    );
    const store = createSessionStore({
      appState: createStateStore(statePath),
      discover: () =>
        Promise.resolve([
          {
            id: 'a1',
            path: '/pi/a1.jsonl',
            workingDirectory: '/old',
            modifiedAt: '2025-01-02T00:00:00.000Z',
          },
        ]),
    });
    const migrated = await store.refresh();
    expect(migrated.projects[0]).toMatchObject({ directory: null, branch: null });
    expect(migrated.sessions[0]?.projectId).toBe('p_legacy');

    const updated = store.setProjectDirectory('p_legacy', '/new', 'feat/teal-kyoto-otter', [
      'repo',
    ]);
    expect(updated.projects[0]).toMatchObject({
      directory: '/new',
      branch: 'feat/teal-kyoto-otter',
      initialRepoPaths: ['repo'],
      notes: 'Keep',
    });
    // Grandfathered membership is preserved even though Working Directory differs.
    expect(updated.sessions[0]?.projectId).toBe('p_legacy');

    const unchanged = store.setProjectDirectory('p_legacy', '/other', 'feat/red-kyoto-otter', []);
    expect(unchanged).toBe(updated);
  });

  it('refuses a legacy null-directory/branch Project as a target for new or moved Sessions', async () => {
    const directory = tempDirectory();
    const statePath = join(directory, 'state.json');
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 3,
          projects: [
            { id: 'p_legacy', name: 'Legacy', notes: '', archived: false },
            { id: 'p_half', name: 'Half', notes: '', archived: false },
          ],
          sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: 'p_legacy' }],
        },
      }),
    );
    const store = createSessionStore({
      appState: createStateStore(statePath),
      discover: () =>
        Promise.resolve([
          {
            id: 'a1',
            path: '/pi/a1.jsonl',
            workingDirectory: '/work/alpha',
            modifiedAt: '2025-01-02T00:00:00.000Z',
          },
          {
            id: 'b1',
            path: '/pi/b1.jsonl',
            workingDirectory: '/work/alpha',
            modifiedAt: '2025-01-02T00:00:00.000Z',
          },
        ]),
    });
    const migrated = await store.refresh();
    expect(migrated.sessions.find((session) => session.id === 'a1')?.projectId).toBe('p_legacy');

    const refusedMove = store.moveSession('b1', 'p_legacy');
    expect(refusedMove).toBe(migrated);
    expect(refusedMove.sessions.find((session) => session.id === 'b1')?.projectId).toBeNull();
    expect(refusedMove.sessions.find((session) => session.id === 'a1')?.projectId).toBe('p_legacy');

    const added = store.addSession({
      id: 'c1',
      path: '/pi/c1.jsonl',
      workingDirectory: '/work/alpha',
      projectId: 'p_legacy',
      title: 'C1',
      modifiedAt: '2025-01-03T00:00:00.000Z',
    });
    expect(added.sessions.find((session) => session.id === 'c1')?.projectId).toBeNull();
    expect(added.sessions.find((session) => session.id === 'a1')?.projectId).toBe('p_legacy');
  });

  it('refuses a Project with a directory but no branch as a Session target', async () => {
    const directory = tempDirectory();
    const statePath = join(directory, 'state.json');
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 4,
          projects: [
            {
              id: 'p_half',
              name: 'Half',
              notes: '',
              archived: false,
              directory: '/work/alpha',
              branch: null,
            },
          ],
          sessions: [],
        },
      }),
    );
    const store = createSessionStore({
      appState: createStateStore(statePath),
      discover: () =>
        Promise.resolve([
          {
            id: 'a1',
            path: '/pi/a1.jsonl',
            workingDirectory: '/work/alpha',
            modifiedAt: '2025-01-02T00:00:00.000Z',
          },
        ]),
    });
    await store.refresh();
    const added = store.addSession({
      id: 'new1',
      path: '/pi/new1.jsonl',
      workingDirectory: '/work/alpha',
      projectId: 'p_half',
      title: 'New',
      modifiedAt: '2025-01-03T00:00:00.000Z',
    });
    expect(added.sessions.find((session) => session.id === 'new1')?.projectId).toBeNull();
  });

  it('enforces Project Directory equality on adding and moving Sessions', async () => {
    const directory = tempDirectory();
    const statePath = join(directory, 'state.json');
    const store = createSessionStore({
      appState: createStateStore(statePath),
      discover: () =>
        Promise.resolve([
          {
            id: 'a1',
            path: '/pi/a1.jsonl',
            workingDirectory: '/proj',
            modifiedAt: '2025-01-02T00:00:00.000Z',
          },
          {
            id: 'b1',
            path: '/pi/b1.jsonl',
            workingDirectory: '/elsewhere',
            modifiedAt: '2025-01-02T00:00:00.000Z',
          },
        ]),
      createProjectId: () => 'p_one',
    });
    await store.refresh();
    store.createProjectWithDetails({
      name: 'Acme',
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      note: '',
      initialRepoPaths: [],
    });

    const refused = store.moveSession('b1', 'p_one');
    expect(refused.sessions.find((entry) => entry.id === 'b1')?.projectId).toBeNull();
    const allowed = store.moveSession('a1', 'p_one');
    expect(allowed.sessions.find((entry) => entry.id === 'a1')?.projectId).toBe('p_one');

    const addedMismatch = store.addSession({
      id: 'c1',
      path: '/pi/c1.jsonl',
      workingDirectory: '/elsewhere',
      projectId: 'p_one',
      title: 'C1',
      modifiedAt: '2025-01-03T00:00:00.000Z',
    });
    expect(addedMismatch.sessions.find((entry) => entry.id === 'c1')?.projectId).toBeNull();
    const addedMatch = store.addSession({
      id: 'd1',
      path: '/pi/d1.jsonl',
      workingDirectory: '/proj',
      projectId: 'p_one',
      title: 'D1',
      modifiedAt: '2025-01-04T00:00:00.000Z',
    });
    expect(addedMatch.sessions.find((entry) => entry.id === 'd1')?.projectId).toBe('p_one');
  });
});

import { describe, expect, it } from 'vitest';

import {
  EMPTY_SANDBOX_SNAPSHOT,
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_MANAGED_BY_LABEL,
  SANDBOX_MANAGED_BY_VALUE,
} from '../src/shared/sandbox';
import {
  createSandboxObserver,
  readSandboxInventory,
  type PodmanCommandResult,
  type PodmanRunner,
} from '../src/main/sandbox-observation';
import type { SandboxEnvironment } from '../src/shared/sandbox';

const ENV: SandboxEnvironment = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };

interface FakeContainer {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly state: string;
  readonly repo?: string;
  readonly outbox?: string;
  readonly createdAt?: string;
}

function inspectJson(container: FakeContainer): unknown {
  return {
    Id: container.id,
    Name: `/${container.name}`,
    State: { Status: container.state },
    Config: {
      Labels: {
        [SANDBOX_MANAGED_BY_LABEL]: SANDBOX_MANAGED_BY_VALUE,
        'org.kde-sandbox.sandbox-name': container.slug,
        ...(container.repo !== undefined ? { 'org.kde-sandbox.repo': container.repo } : {}),
        ...(container.outbox !== undefined ? { 'org.kde-sandbox.outbox': container.outbox } : {}),
        'org.kde-sandbox.size': '1280x800',
      },
    },
    Mounts: [
      ...(container.repo !== undefined ? [{ Destination: '/work', Source: container.repo }] : []),
      ...(container.outbox !== undefined
        ? [{ Destination: '/out', Source: container.outbox }]
        : []),
    ],
    Created: container.createdAt ?? '2026-12-27 10:00:00 +0000',
  };
}

interface FakePodmanOptions {
  readonly containers?: readonly FakeContainer[];
  readonly listResult?: PodmanCommandResult;
  readonly inspectResult?: PodmanCommandResult;
}

function fakePodman(options: FakePodmanOptions): PodmanRunner {
  const containers = options.containers ?? [];
  return (args) => {
    if (args[0] === 'ps') {
      if (options.listResult !== undefined) {
        return Promise.resolve(options.listResult);
      }
      return Promise.resolve({
        ok: true,
        stdout: containers.map((container) => container.name).join('\n'),
        stderr: '',
        missing: false,
      });
    }
    if (options.inspectResult !== undefined) {
      return Promise.resolve(options.inspectResult);
    }
    return Promise.resolve({
      ok: true,
      stdout: JSON.stringify(containers.map(inspectJson)),
      stderr: '',
      missing: false,
    });
  };
}

describe('readSandboxInventory', () => {
  it('queries Podman by the Harness label and combines runtime files', async () => {
    const seen: (readonly string[])[] = [];
    const runner: PodmanRunner = (args, env) => {
      expect(env).toEqual(ENV);
      seen.push(args);
      return fakePodman({
        containers: [
          {
            id: 'live-id',
            name: 'kde-sandbox-live-one',
            slug: 'live-one',
            state: 'running',
            repo: '/home/tester/project',
            outbox: '/home/tester/.cache/kde-sandbox/live-one/out',
          },
          {
            id: 'notready-id',
            name: 'kde-sandbox-not-ready',
            slug: 'not-ready',
            state: 'running',
          },
          { id: 'stopped-id', name: 'kde-sandbox-stopped', slug: 'stopped', state: 'exited' },
        ],
      })(args, env);
    };
    const files: Record<string, string> = {
      '/run/user/1000/kde-sandbox/live-one/nested-ready.json': JSON.stringify({ ready: true }),
      '/run/user/1000/kde-sandbox/live-one/state.json': JSON.stringify({ repo: '/stale' }),
      '/run/user/1000/kde-sandbox/stopped/nested-ready.json': JSON.stringify({ ready: true }),
    };
    const readTextFile = (path: string): Promise<string | null> =>
      Promise.resolve(files[path] ?? null);

    const inventory = await readSandboxInventory(runner, readTextFile, ENV);
    expect(seen[0]).toContain(`label=${SANDBOX_MANAGED_BY_LABEL}=${SANDBOX_MANAGED_BY_VALUE}`);
    expect(seen[0]?.[0]).toBe('ps');
    expect(seen[1]?.[0]).toBe('inspect');
    expect(inventory.available).toBe(true);
    if (!inventory.available) {
      return;
    }
    expect(inventory.sandboxes.map((sandbox) => [sandbox.name, sandbox.state])).toEqual([
      ['live-one', 'live'],
      ['not-ready', 'not-ready'],
      ['stopped', 'stopped'],
    ]);
    expect(inventory.sandboxes[0]?.repoMount).toBe('/home/tester/project');
    expect(inventory.sandboxes[0]?.runtimeStateDir).toBe('/run/user/1000/kde-sandbox/live-one');
    expect(Object.keys(inventory.sandboxes[0] ?? {})).not.toContain('origin');
  });

  it('includes external Harness-managed Sandboxes and excludes unmanaged containers', async () => {
    const containers: FakeContainer[] = [
      { id: 'external', name: 'kde-sandbox-external', slug: 'external', state: 'running' },
    ];
    const runner = fakePodman({ containers });
    const inventory = await readSandboxInventory(runner, () => Promise.resolve(null), ENV);
    expect(inventory.available).toBe(true);
    expect(inventory.sandboxes).toHaveLength(1);
    expect(inventory.sandboxes[0]?.name).toBe('external');
    expect(inventory.sandboxes[0]?.state).toBe('not-ready');

    const unmanaged: PodmanRunner = (args) => {
      if (args[0] === 'ps') {
        return Promise.resolve({
          ok: true,
          stdout: 'kde-sandbox-foreign\n',
          stderr: '',
          missing: false,
        });
      }
      return Promise.resolve({
        ok: true,
        stdout: JSON.stringify([
          {
            Id: 'foreign-id',
            Name: '/kde-sandbox-foreign',
            State: { Status: 'running' },
            Config: { Labels: { 'org.kde-sandbox.sandbox-name': 'foreign' } },
            Mounts: [],
            Created: '2026-12-27 10:00:00 +0000',
          },
        ]),
        stderr: '',
        missing: false,
      });
    };
    const filtered = await readSandboxInventory(unmanaged, () => Promise.resolve(null), ENV);
    expect(filtered).toEqual({ available: true, reason: null, sandboxes: [] });
  });

  it('reports an empty machine distinctly from an unavailable inventory', async () => {
    const empty = await readSandboxInventory(
      fakePodman({ containers: [] }),
      () => Promise.resolve(null),
      ENV,
    );
    expect(empty).toEqual({ available: true, reason: null, sandboxes: [] });

    const unavailable = await readSandboxInventory(
      fakePodman({
        listResult: { ok: false, stdout: '', stderr: 'Cannot connect to Podman\n', missing: false },
      }),
      () => Promise.resolve(null),
      ENV,
    );
    expect(unavailable).toEqual({
      available: false,
      reason: 'Cannot connect to Podman',
      sandboxes: [],
    });
  });

  it('reports missing Podman as unavailable', async () => {
    const missing = await readSandboxInventory(
      fakePodman({
        listResult: { ok: false, stdout: '', stderr: '', missing: true },
      }),
      () => Promise.resolve(null),
      ENV,
    );
    expect(missing.available).toBe(false);
    if (!missing.available) {
      expect(missing.reason).toBe('Podman is not installed.');
    }
  });

  it('reports unreadable inspect output as unavailable', async () => {
    const broken = await readSandboxInventory(
      fakePodman({
        containers: [{ id: 'a', name: 'kde-sandbox-a', slug: 'a', state: 'running' }],
        inspectResult: { ok: true, stdout: '{not json', stderr: '', missing: false },
      }),
      () => Promise.resolve(null),
      ENV,
    );
    expect(broken.available).toBe(false);
  });
});

describe('createSandboxObserver', () => {
  it('uses one explicit XDG_RUNTIME_DIR and HOME and defaults XDG_RUNTIME_DIR to /tmp', async () => {
    const seenEnv: SandboxEnvironment[] = [];
    const runner: PodmanRunner = (_args, env) => {
      seenEnv.push(env);
      return Promise.resolve({ ok: true, stdout: '', stderr: '', missing: false });
    };
    const observer = createSandboxObserver({
      env: { HOME: '/home/tester' },
      home: '/fallback-home',
      runPodman: runner,
      readTextFile: () => Promise.resolve(null),
      renderNodePresent: () => true,
      now: () => '2026-12-27T10:00:00.000Z',
    });
    await observer.refresh();
    expect(seenEnv[0]).toEqual({ XDG_RUNTIME_DIR: '/tmp', HOME: '/home/tester' });
    expect(observer.getSnapshot().inventory).toEqual({
      available: true,
      reason: null,
      sandboxes: [],
    });
  });

  it('exposes missing DRM as a global start-blocking reason', async () => {
    const observer = createSandboxObserver({
      env: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
      runPodman: fakePodman({ containers: [] }),
      readTextFile: () => Promise.resolve(null),
      renderNodePresent: () => false,
      now: () => '2026-12-27T10:00:00.000Z',
    });
    const snapshot = await observer.refresh();
    expect(snapshot.drmAvailable).toBe(false);
    expect(snapshot.drmReason).toBe(SANDBOX_DRM_MISSING_REASON);
    expect(snapshot.inventory.available).toBe(true);
  });

  it('does not notify on healthy runtime free-space fluctuations', async () => {
    let freeBytes = 2 * 1024 * 1024 * 1024;
    const observer = createSandboxObserver({
      env: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
      runPodman: fakePodman({ containers: [] }),
      readTextFile: () => Promise.resolve(null),
      renderNodePresent: () => true,
      runtimeFreeBytes: () => freeBytes,
      now: () => '2026-12-27T10:00:00.000Z',
    });
    const notifications: string[] = [];
    observer.onChange((snapshot) => notifications.push(snapshot.refreshedAt));
    await observer.refresh();
    freeBytes = 1_900_000_000;
    await observer.refresh();
    expect(notifications).toHaveLength(1);
  });

  it('updates derived state on refresh and notifies listeners only on change', async () => {
    let nestedReady: string | null = JSON.stringify({ ready: true });
    const runner = fakePodman({
      containers: [{ id: 'one', name: 'kde-sandbox-demo', slug: 'demo', state: 'running' }],
    });
    const observer = createSandboxObserver({
      env: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
      runPodman: runner,
      readTextFile: (path) =>
        Promise.resolve(
          path.endsWith('nested-ready.json') ? nestedReady : JSON.stringify({ repo: '/repo' }),
        ),
      renderNodePresent: () => true,
      now: () => '2026-12-27T10:00:00.000Z',
    });
    const notifications: string[] = [];
    observer.onChange((snapshot) => {
      const sandbox = snapshot.inventory.sandboxes[0];
      notifications.push(sandbox?.state ?? 'none');
    });
    const first = await observer.refresh();
    expect(first.inventory.sandboxes[0]?.state).toBe('live');
    await observer.refresh();
    expect(notifications).toEqual(['live']);

    nestedReady = null;
    const second = await observer.refresh();
    expect(second.inventory.sandboxes[0]?.state).toBe('not-ready');
    expect(notifications).toEqual(['live', 'not-ready']);
    expect(second.inventory.sandboxes[0]?.repoMount).toBe('/repo');
  });

  it('carries Harness availability and pending Draft Sandbox statuses in the snapshot', async () => {
    const draft = {
      draftId: 'draft-1',
      workingDirectory: '/home/tester/demo',
      sandboxName: 'demo-aaaaaa',
      state: 'starting' as const,
      building: false,
      error: null,
    };
    const observer = createSandboxObserver({
      env: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
      runPodman: fakePodman({ containers: [] }),
      readTextFile: () => Promise.resolve(null),
      renderNodePresent: () => true,
      harnessAvailable: () => false,
      draftSandboxes: () => [draft],
      now: () => '2026-12-27T10:00:00.000Z',
    });
    const snapshot = await observer.refresh();
    expect(snapshot.harnessAvailable).toBe(false);
    expect(snapshot.draftSandboxes).toEqual([draft]);
    expect(EMPTY_SANDBOX_SNAPSHOT.harnessAvailable).toBe(true);
    expect(EMPTY_SANDBOX_SNAPSHOT.draftSandboxes).toEqual([]);
  });

  it('keeps an unavailable snapshot on Podman failure without dropping DRM reporting', async () => {
    const observer = createSandboxObserver({
      env: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
      runPodman: () => Promise.resolve({ ok: false, stdout: '', stderr: '', missing: true }),
      readTextFile: () => Promise.resolve(null),
      renderNodePresent: () => false,
      now: () => '2026-12-27T10:00:00.000Z',
    });
    const snapshot = await observer.refresh();
    expect(snapshot.inventory.available).toBe(false);
    expect(snapshot.drmAvailable).toBe(false);
  });
});

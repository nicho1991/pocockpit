import { describe, expect, it } from 'vitest';

import {
  EMPTY_SANDBOX_SNAPSHOT,
  SANDBOX_COPY,
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_MANAGED_BY_LABEL,
  SANDBOX_MANAGED_BY_VALUE,
  SANDBOX_STATE_LABELS,
  defaultSandboxSelection,
  deriveSandboxState,
  emptySandboxInventory,
  managedSandboxName,
  matchesSandboxFilter,
  moveSandboxSelection,
  observeSandbox,
  parseNestedReadyFile,
  parsePodmanContainerNames,
  parsePodmanInspect,
  parseSandboxStateFile,
  projectSandboxActions,
  projectSandboxRows,
  resolveSandboxEnvironment,
  sandboxAttentionWarning,
  sandboxCountLine,
  sandboxCounts,
  sandboxEmptyListCopy,
  sandboxFacts,
  sandboxesDrmBanner,
  sandboxRuntimeDir,
  sandboxesUnavailableBanner,
  sandboxSummaryLine,
  sortSandboxRows,
  sortObservedSandboxes,
} from '../src/shared/sandbox';
import type {
  InspectedContainer,
  SandboxObservation,
  SandboxRow,
  SandboxSnapshot,
} from '../src/shared/sandbox';
import { parseSandboxSnapshot } from '../src/shared/bridge';

const ENV = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };

function snapshotOf(
  sandboxes: readonly SandboxObservation[],
  overrides: Partial<SandboxSnapshot> = {},
): SandboxSnapshot {
  return {
    inventory: { available: true, reason: null, sandboxes },
    drmAvailable: true,
    drmReason: null,
    harnessAvailable: true,
    refreshedAt: '2026-12-27T10:00:00.000Z',
    attachments: [],
    operations: [],
    draftSandboxes: [],
    ...overrides,
  };
}

function inspect(overrides: Partial<InspectedContainer> = {}): InspectedContainer {
  return {
    id: 'abc123def456',
    containerName: 'kde-sandbox-demo-app',
    podmanState: 'running',
    labels: {
      [SANDBOX_MANAGED_BY_LABEL]: SANDBOX_MANAGED_BY_VALUE,
      'org.kde-sandbox.sandbox-name': 'demo-app',
      'org.kde-sandbox.repo': '/home/tester/project',
      'org.kde-sandbox.outbox': '/home/tester/.cache/kde-sandbox/demo-app/out',
      'org.kde-sandbox.size': '1280x800',
    },
    mounts: {
      '/work': '/home/tester/project',
      '/out': '/home/tester/.cache/kde-sandbox/demo-app/out',
    },
    createdAt: '2026-12-27 10:00:00 +0000',
    ...overrides,
  };
}

function first<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined) {
    throw new Error('expected at least one item');
  }
  return item;
}

function observation(overrides: Partial<SandboxObservation> = {}): SandboxObservation {
  return {
    name: 'demo-app',
    state: 'live',
    podmanState: 'running',
    containerId: 'abc123def456',
    nestedReady: true,
    repoMount: '/home/tester/project',
    outbox: '/home/tester/.cache/kde-sandbox/demo-app/out',
    size: '1280x800',
    createdAt: '2026-12-27 10:00:00 +0000',
    runtimeStateDir: '/run/user/1000/kde-sandbox/demo-app',
    ...overrides,
  };
}

describe('resolveSandboxEnvironment', () => {
  it('uses XDG_RUNTIME_DIR and HOME from the process environment', () => {
    expect(
      resolveSandboxEnvironment({ XDG_RUNTIME_DIR: '/run/user/7', HOME: '/home/x' }, '/fallback'),
    ).toEqual({
      XDG_RUNTIME_DIR: '/run/user/7',
      HOME: '/home/x',
    });
  });

  it('defaults XDG_RUNTIME_DIR to /tmp and falls back for an empty HOME', () => {
    expect(resolveSandboxEnvironment({}, '/fallback')).toEqual({
      XDG_RUNTIME_DIR: '/tmp',
      HOME: '/fallback',
    });
    expect(sandboxRuntimeDir(resolveSandboxEnvironment({}, '/fallback'), 'app')).toBe(
      '/tmp/kde-sandbox/app',
    );
  });
});

describe('parsePodmanInspect', () => {
  it('parses inspect output into containers with labels and mounts', () => {
    const raw = [
      {
        Id: 'abc123def456',
        Name: '/kde-sandbox-demo-app',
        State: { Status: 'running' },
        Config: {
          Labels: {
            [SANDBOX_MANAGED_BY_LABEL]: SANDBOX_MANAGED_BY_VALUE,
            'org.kde-sandbox.sandbox-name': 'demo-app',
          },
        },
        Mounts: [
          { Destination: '/work', Source: '/home/tester/project' },
          { Destination: '/out', Source: '/home/tester/.cache/kde-sandbox/demo-app/out' },
        ],
        Created: '2026-12-27 10:00:00 +0000',
      },
    ];
    expect(parsePodmanInspect(raw)).toEqual([
      {
        id: 'abc123def456',
        containerName: 'kde-sandbox-demo-app',
        podmanState: 'running',
        labels: {
          [SANDBOX_MANAGED_BY_LABEL]: SANDBOX_MANAGED_BY_VALUE,
          'org.kde-sandbox.sandbox-name': 'demo-app',
        },
        mounts: {
          '/work': '/home/tester/project',
          '/out': '/home/tester/.cache/kde-sandbox/demo-app/out',
        },
        createdAt: '2026-12-27 10:00:00 +0000',
      },
    ]);
  });

  it('returns null when the inspect payload is not an array', () => {
    expect(parsePodmanInspect({})).toBeNull();
    expect(parsePodmanInspect('nope')).toBeNull();
  });

  it('parses container name lines and ignores blanks', () => {
    expect(parsePodmanContainerNames('kde-sandbox-b\n\n kde-sandbox-a \n')).toEqual([
      'kde-sandbox-b',
      'kde-sandbox-a',
    ]);
  });
});

describe('runtime state files', () => {
  it('accepts nested-ready.json only when ready is truthy', () => {
    expect(parseNestedReadyFile(JSON.stringify({ ready: true }))).toBe(true);
    expect(parseNestedReadyFile(JSON.stringify({ ready: false }))).toBe(false);
    expect(parseNestedReadyFile(JSON.stringify({ ready: 0 }))).toBe(false);
    expect(parseNestedReadyFile('not json')).toBe(false);
    expect(parseNestedReadyFile(null)).toBe(false);
  });

  it('reads the snapshot fields from state.json', () => {
    const parsed = parseSandboxStateFile(
      JSON.stringify({
        sandbox_name: 'demo-app',
        repo: '/home/tester/project',
        outbox: '/home/tester/.cache/kde-sandbox/demo-app/out',
        size: '1280x800',
        created_at: 1766830000,
        nested: { ready: true },
      }),
    );
    expect(parsed).toEqual({
      repo: '/home/tester/project',
      outbox: '/home/tester/.cache/kde-sandbox/demo-app/out',
      size: '1280x800',
      createdAt: new Date(1766830000 * 1000).toISOString(),
    });
  });

  it('treats an unreadable state.json as absent', () => {
    expect(parseSandboxStateFile('{broken')).toBeNull();
    expect(parseSandboxStateFile(null)).toBeNull();
  });
});

describe('deriveSandboxState', () => {
  it('derives Live from running plus a valid ready file', () => {
    expect(deriveSandboxState('running', true)).toBe('live');
  });

  it('derives Not ready from running without a valid ready file', () => {
    expect(deriveSandboxState('running', false)).toBe('not-ready');
  });

  it('derives Stopped for any non-running Podman state', () => {
    expect(deriveSandboxState('exited', true)).toBe('stopped');
    expect(deriveSandboxState('created', false)).toBe('stopped');
  });
});

describe('observeSandbox', () => {
  it('reads the owner label when present', () => {
    const base = inspect();
    const withOwner = inspect({
      labels: { ...base.labels, 'org.kde-sandbox.owner': 'pocockpit' },
    });
    const observed = observeSandbox(
      withOwner,
      'demo-app',
      { nestedReady: JSON.stringify({ ready: true }), state: null },
      ENV,
    );
    expect(observed.owner).toBe('pocockpit');
  });

  it('combines Podman inspect with runtime files and never marks origin', () => {
    const observed = observeSandbox(
      inspect(),
      'demo-app',
      { nestedReady: JSON.stringify({ ready: true }), state: JSON.stringify({ repo: '/stale' }) },
      ENV,
    );
    expect(observed).toEqual({
      name: 'demo-app',
      state: 'live',
      podmanState: 'running',
      containerId: 'abc123def456',
      nestedReady: true,
      repoMount: '/home/tester/project',
      outbox: '/home/tester/.cache/kde-sandbox/demo-app/out',
      size: '1280x800',
      createdAt: '2026-12-27 10:00:00 +0000',
      runtimeStateDir: '/run/user/1000/kde-sandbox/demo-app',
    });
    expect(ObservedKeys(observed)).not.toContain('origin');
  });

  it('derives Not ready when nested-ready.json is missing and ignores a stale state.json ready snapshot', () => {
    const observed = observeSandbox(
      inspect({ podmanState: 'running' }),
      'demo-app',
      {
        nestedReady: null,
        state: JSON.stringify({ nested: { ready: true }, outbox: '/state/out' }),
      },
      ENV,
    );
    expect(observed.state).toBe('not-ready');
    expect(observed.nestedReady).toBe(false);
    expect(observed.outbox).toBe('/home/tester/.cache/kde-sandbox/demo-app/out');
  });

  it('derives Stopped when the container is not running even with a ready file', () => {
    const observed = observeSandbox(
      inspect({ podmanState: 'exited' }),
      'demo-app',
      { nestedReady: JSON.stringify({ ready: true }), state: null },
      ENV,
    );
    expect(observed.state).toBe('stopped');
  });

  it('falls back to state.json for Repo Mount and Outbox when mounts and labels are absent', () => {
    const observed = observeSandbox(
      inspect({
        labels: {
          [SANDBOX_MANAGED_BY_LABEL]: SANDBOX_MANAGED_BY_VALUE,
        },
        mounts: {},
      }),
      'demo-app',
      {
        nestedReady: null,
        state: JSON.stringify({ repo: '/state/repo', outbox: '/state/out', size: '1024x768' }),
      },
      ENV,
    );
    expect(observed.name).toBe('demo-app');
    expect(observed.repoMount).toBe('/state/repo');
    expect(observed.outbox).toBe('/state/out');
    expect(observed.size).toBe('1024x768');
  });

  it('does not recognise containers that are not Harness-managed', () => {
    expect(
      managedSandboxName(
        inspect({
          labels: { 'org.kde-sandbox.sandbox-name': 'demo-app' },
        }),
      ),
    ).toBeNull();
    expect(managedSandboxName(inspect({ containerName: 'unrelated-name' }))).toBeNull();
    expect(managedSandboxName(inspect())).toBe('demo-app');
  });

  it('leaves Repo Mount absent when the Sandbox has no /work mount', () => {
    const observed = observeSandbox(
      inspect({
        labels: {
          [SANDBOX_MANAGED_BY_LABEL]: SANDBOX_MANAGED_BY_VALUE,
          'org.kde-sandbox.sandbox-name': 'demo-app',
          'org.kde-sandbox.outbox': '/out/path',
        },
        mounts: {},
      }),
      'demo-app',
      { nestedReady: null, state: null },
      ENV,
    );
    expect(observed.repoMount).toBeNull();
    expect(observed.outbox).toBe('/out/path');
  });
});

function ObservedKeys(value: object): string[] {
  return Object.keys(value);
}

describe('sortObservedSandboxes', () => {
  it('sorts observed Sandboxes by Sandbox Name', () => {
    const sorted = sortObservedSandboxes([
      observation({ name: 'zeta' }),
      observation({ name: 'alpha' }),
    ]);
    expect(sorted.map((entry) => entry.name)).toEqual(['alpha', 'zeta']);
  });
});

describe('row projection, filters and sort', () => {
  const unlinkedStopped = observation({ name: 'beta', state: 'stopped' });
  const unlinkedLive = observation({ name: 'alpha', state: 'live' });
  const unlinkedNotReady = observation({ name: 'gamma', state: 'not-ready' });
  const rows = projectSandboxRows(snapshotOf([unlinkedLive, unlinkedStopped, unlinkedNotReady]));

  it('marks every Sandbox Unlinked when no Session references it', () => {
    expect(rows.every((row) => row.sessionId === null && row.sessionTitle === null)).toBe(true);
    expect(rows.every((row) => matchesSandboxFilter(row, 'unlinked'))).toBe(true);
    expect(rows.some((row) => matchesSandboxFilter(row, 'linked'))).toBe(false);
    expect(rows.some((row) => matchesSandboxFilter(row, 'failed'))).toBe(false);
  });

  it('treats filters All and Live as inventory filters', () => {
    expect(rows.filter((row) => matchesSandboxFilter(row, 'all'))).toHaveLength(3);
    expect(rows.filter((row) => matchesSandboxFilter(row, 'live')).map((row) => row.name)).toEqual([
      'alpha',
    ]);
  });

  it('sorts deterministically attention-first with ties by Sandbox Name', () => {
    const linkedLive: SandboxRow = {
      ...first(rows),
      name: 'linked-live',
      state: 'live',
      sessionId: 's1',
      sessionTitle: 'Session one',
      sessionRunning: true,
    };
    const linkedFailed: SandboxRow = {
      ...first(rows),
      name: 'linked-failed',
      state: 'failed',
      sessionId: 's1',
      sessionTitle: 'Session one',
      sessionRunning: true,
    };
    const linkedStarting: SandboxRow = {
      ...first(rows),
      name: 'linked-starting',
      state: 'starting',
      sessionId: 's2',
      sessionTitle: 'Session two',
      sessionRunning: true,
    };
    const linkedMissing: SandboxRow = {
      ...first(rows),
      name: 'linked-missing',
      state: 'missing',
      sessionId: 's2',
      sessionTitle: 'Session two',
      sessionRunning: true,
    };
    const unlinkedFailed: SandboxRow = {
      ...first(rows),
      name: 'aaa-unlinked-failed',
      state: 'failed',
      sessionId: null,
      sessionTitle: null,
    };
    const sorted = sortSandboxRows([
      linkedLive,
      linkedFailed,
      linkedStarting,
      linkedMissing,
      unlinkedFailed,
      ...rows,
    ]);
    expect(sorted.map((row) => row.name)).toEqual([
      'aaa-unlinked-failed',
      'alpha',
      'beta',
      'gamma',
      'linked-failed',
      'linked-starting',
      'linked-live',
      'linked-missing',
    ]);
  });

  it('counts full inventory independently of the active filter', () => {
    const linked = { ...first(rows), sessionId: 's1', sessionTitle: 'One' };
    const failed: SandboxRow = {
      ...first(rows),
      name: 'failed',
      state: 'failed',
    };
    const counts = sandboxCounts([...rows, linked, failed]);
    expect(counts).toEqual({
      total: 5,
      live: 2,
      linked: 1,
      unlinked: 4,
      startFailed: 1,
      attention: 4,
      filters: { all: 5, live: 2, linked: 1, unlinked: 4, failed: 1 },
    });
    expect(sandboxSummaryLine(counts)).toBe('2 live · 4 unlinked · 1 start failed');
    expect(sandboxAttentionWarning(counts)).toBe('⚠ 4 needs attention');
  });

  it('omits the attention warning when nothing needs attention', () => {
    const linked: SandboxRow = { ...first(rows), sessionId: 's1', sessionTitle: 'One' };
    const counts = sandboxCounts([linked]);
    expect(sandboxAttentionWarning(counts)).toBeNull();
    expect(sandboxSummaryLine(counts)).toBe('1 live · 0 unlinked · 0 start failed');
  });

  it('defaults selection to the first visible row and moves selection with wrapping', () => {
    const sorted = sortSandboxRows(rows);
    expect(defaultSandboxSelection(sorted, null)).toBe('alpha');
    expect(defaultSandboxSelection(sorted, 'beta')).toBe('beta');
    expect(defaultSandboxSelection(sorted, 'gone')).toBe('alpha');
    expect(defaultSandboxSelection([], 'alpha')).toBeNull();
    expect(moveSandboxSelection(sorted, 'alpha', 1)).toBe('beta');
    expect(moveSandboxSelection(sorted, 'gamma', 1)).toBe('alpha');
    expect(moveSandboxSelection(sorted, 'alpha', -1)).toBe('gamma');
    expect(moveSandboxSelection([], 'alpha', 1)).toBeNull();
  });
});

describe('sandbox copy', () => {
  it('uses exact count-line grammar', () => {
    expect(sandboxCountLine(0)).toBe('0 Sandboxes on this machine.');
    expect(sandboxCountLine(1)).toBe('1 Sandbox on this machine.');
    expect(sandboxCountLine(3)).toBe('3 Sandboxes on this machine.');
  });

  it('matches the #62 unavailable and DRM banners', () => {
    expect(sandboxesUnavailableBanner('Podman is not installed.')).toBe(
      'Sandboxes unavailable — Podman is not installed.',
    );
    expect(sandboxesUnavailableBanner(null)).toBe(
      'Sandboxes unavailable — Harness is not reachable',
    );
    expect(sandboxesDrmBanner(SANDBOX_DRM_MISSING_REASON)).toBe(
      'Cannot start Sandboxes — DRM render node /dev/dri/renderD128 is missing',
    );
  });

  it('provides empty-list and This Session copy', () => {
    expect(SANDBOX_COPY.noInventory).toBe('No Sandbox inventory available.');
    expect(sandboxEmptyListCopy(false, 0)).toBe('No Sandbox inventory available.');
    expect(sandboxEmptyListCopy(true, 0)).toBe('No Sandboxes on this machine.');
    expect(sandboxEmptyListCopy(true, 2)).toBe('No Sandboxes match this filter.');
    expect(SANDBOX_COPY.noLinkedSandbox).toBe('No Sandbox linked to this Session.');
    expect(SANDBOX_COPY.noFocusedSessionMeta).toBe('No Session focused');
    expect(SANDBOX_COPY.noFocusedSession).toBe('No Session focused.');
    expect(SANDBOX_COPY.unlinkedLine).toBe('Unlinked — no Session references this Sandbox');
  });

  it('renders state badge labels for every derived state', () => {
    expect(SANDBOX_STATE_LABELS).toEqual({
      live: 'Live',
      starting: 'Starting',
      'not-ready': 'Not ready',
      stopped: 'Stopped',
      missing: 'Missing',
      failed: 'Start failed',
      terminating: 'Terminating…',
      unavailable: 'Unavailable',
    });
  });

  it('projects host Repo Mount and Outbox facts without lifecycle metrics', () => {
    const facts = sandboxFacts(first(projectSandboxRows(snapshotOf([observation()]))));
    expect(facts).toEqual([
      { label: 'State', value: 'Live', mono: false },
      { label: 'Sandbox Name', value: 'demo-app', mono: true },
      { label: 'Repo Mount', value: '/home/tester/project', mono: true },
      { label: 'Outbox', value: '/home/tester/.cache/kde-sandbox/demo-app/out', mono: true },
    ]);
    const labels = facts.map((fact) => fact.label);
    expect(labels).not.toContain('Started');
    expect(labels).not.toContain('Uptime');
    expect(labels).not.toContain('Sandbox Path');
    const noRepo = first(projectSandboxRows(snapshotOf([observation({ repoMount: null })])));
    expect(sandboxFacts(noRepo)[2]?.value).toBe('—');
  });
});

describe('action projection', () => {
  const liveUnlinked = first(projectSandboxRows(snapshotOf([observation({})])));
  const failedLinked: SandboxRow = {
    ...liveUnlinked,
    name: 'linked-failed',
    state: 'failed',
    sessionId: 's1',
    sessionTitle: 'One',
    sessionRunning: true,
  };
  const stoppedLinked: SandboxRow = {
    ...failedLinked,
    name: 'linked-stopped',
    state: 'stopped',
  };
  const full = {
    sessionRunning: true,
    inventoryAvailable: true,
    unavailableReason: null,
    drmAvailable: true,
    drmReason: null,
  };

  it('is structurally ready for the #62 action matrix', () => {
    expect(projectSandboxActions(liveUnlinked, full).map((action) => action.kind)).toEqual([
      'terminate',
    ]);
    expect(projectSandboxActions(failedLinked, full).map((action) => action.kind)).toEqual([
      'retry-start',
      'terminate',
    ]);
    expect(projectSandboxActions(stoppedLinked, full).map((action) => action.kind)).toEqual([
      'start',
      'terminate',
    ]);
    const drmBlocked = projectSandboxActions(stoppedLinked, {
      ...full,
      drmAvailable: false,
      drmReason: SANDBOX_DRM_MISSING_REASON,
    });
    expect(drmBlocked.find((action) => action.kind === 'start')?.enabled).toBe(false);
    expect(drmBlocked.find((action) => action.kind === 'terminate')?.enabled).toBe(true);
    expect(drmBlocked.find((action) => action.kind === 'start')?.reason).toBe(
      `Cannot start Sandbox — ${SANDBOX_DRM_MISSING_REASON}`,
    );
    const unavailable = projectSandboxActions(failedLinked, {
      ...full,
      inventoryAvailable: false,
      unavailableReason: 'Podman is not installed.',
    });
    expect(unavailable.every((action) => !action.enabled)).toBe(true);
    expect(unavailable[0]?.reason).toBe('Sandboxes unavailable — Podman is not installed.');
    expect(projectSandboxActions(liveUnlinked, full)[0]?.reason).toBeNull();
  });
});

describe('parseSandboxSnapshot', () => {
  const snapshot: SandboxSnapshot = {
    inventory: { available: true, reason: null, sandboxes: [observation()] },
    drmAvailable: true,
    drmReason: null,
    harnessAvailable: true,
    refreshedAt: '2026-12-27T10:00:00.000Z',
    attachments: [],
    operations: [],
    draftSandboxes: [],
  };

  it('round-trips a valid snapshot through JSON', () => {
    expect(parseSandboxSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });

  it('round-trips Sandbox owner and runtime free bytes when present', () => {
    const withExtras: SandboxSnapshot = {
      ...snapshot,
      runtimeFreeBytes: 123_456_789,
      inventory: {
        available: true,
        reason: null,
        sandboxes: [observation({ owner: 'pocockpit' })],
      },
    };
    expect(parseSandboxSnapshot(JSON.parse(JSON.stringify(withExtras)))).toEqual(withExtras);
  });

  it('accepts an unavailable inventory with a reason', () => {
    const unavailable: SandboxSnapshot = {
      inventory: emptySandboxInventory('Podman is not installed.'),
      drmAvailable: false,
      drmReason: SANDBOX_DRM_MISSING_REASON,
      harnessAvailable: true,
      refreshedAt: '2026-12-27T10:00:00.000Z',
      attachments: [
        {
          sandboxName: 'demo-app',
          sessionId: 'session-1',
          sessionTitle: 'First session',
          sessionRunning: true,
        },
      ],
      operations: [],
      draftSandboxes: [],
    };
    expect(parseSandboxSnapshot(JSON.parse(JSON.stringify(unavailable)))).toEqual(unavailable);
  });

  it('rejects malformed snapshots', () => {
    expect(parseSandboxSnapshot(EMPTY_SANDBOX_SNAPSHOT)).toEqual(EMPTY_SANDBOX_SNAPSHOT);
    expect(parseSandboxSnapshot(null)).toBeNull();
    expect(parseSandboxSnapshot({})).toBeNull();
    expect(
      parseSandboxSnapshot({
        ...snapshot,
        inventory: { available: true, reason: null, sandboxes: [{ name: 'Bad Name' }] },
      }),
    ).toBeNull();
    expect(
      parseSandboxSnapshot({
        ...snapshot,
        inventory: { available: false, reason: '', sandboxes: [] },
      }),
    ).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';

import {
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_MANAGED_BY_LABEL,
  SANDBOX_MANAGED_BY_VALUE,
  matchesSandboxFilter,
  observeSandbox,
  projectSandboxActions,
  projectSandboxRows,
  sandboxActionContext,
  sandboxChipLabel,
  sandboxCounts,
  sandboxRowForSession,
  sandboxRowStatusLine,
  sandboxStartBlockReason,
  sessionSandboxAffordance,
} from '../src/shared/sandbox';
import type { InspectedContainer, SandboxSnapshot } from '../src/shared/sandbox';

const ENV = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };

function observation(name: string, state: 'live' | 'not-ready' | 'stopped' = 'live') {
  const container: InspectedContainer = {
    id: `id-${name}`,
    containerName: `kde-sandbox-${name}`,
    podmanState: state === 'stopped' ? 'exited' : 'running',
    labels: {
      [SANDBOX_MANAGED_BY_LABEL]: SANDBOX_MANAGED_BY_VALUE,
      'org.kde-sandbox.sandbox-name': name,
      'org.kde-sandbox.repo': '/home/tester/demo',
      'org.kde-sandbox.outbox': `/home/tester/.cache/kde-sandbox/${name}/out`,
    },
    mounts: { '/work': '/home/tester/demo' },
    createdAt: '2026-12-27T10:00:00.000Z',
  };
  return observeSandbox(
    container,
    name,
    { nestedReady: state === 'not-ready' ? null : '{"ready":true}', state: null },
    ENV,
  );
}

function snapshot(
  sandboxes: readonly ReturnType<typeof observation>[],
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

const ATTACHMENT = {
  sandboxName: 'demo-aaaaaa',
  sessionId: 's1',
  sessionTitle: 'First session',
  sessionRunning: true,
} as const;

describe('derived Sandbox state for Running Sessions', () => {
  it('derives Live, Not ready and Stopped from observation', () => {
    expect(
      projectSandboxRows(
        snapshot([observation('demo-aaaaaa', 'live'), observation('demo-aaaaab', 'not-ready')], {
          attachments: [ATTACHMENT],
        }),
      ).map((row) => row.state),
    ).toEqual(['live', 'not-ready']);
  });

  it('treats an attached Sandbox absent from inventory as Missing', () => {
    const rows = projectSandboxRows(snapshot([], { attachments: [ATTACHMENT] }));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('missing');
    expect(rows[0]?.name).toBe('demo-aaaaaa');
    expect(rows[0]?.sessionTitle).toBe('First session');
    expect(matchesSandboxFilter(rows[0] ?? ({} as never), 'linked')).toBe(true);
  });

  it('keeps attachments as unavailable under a global outage, never Missing', () => {
    const rows = projectSandboxRows(
      snapshot([], {
        inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
        attachments: [ATTACHMENT],
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('unavailable');
    expect(rows[0]?.sessionId).toBe('s1');
    const actions = projectSandboxActions(
      rows[0] as never,
      sandboxActionContext(
        snapshot([], {
          inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
        }),
        true,
      ),
    );
    expect(actions.every((action) => !action.enabled)).toBe(true);
    expect(actions[0]?.reason).toBe('Sandboxes unavailable — Podman is not installed.');
  });

  it('lets an in-flight start win over inventory and shows the phase label', () => {
    const starting = projectSandboxRows(
      snapshot([observation('demo-aaaaaa', 'stopped')], {
        attachments: [ATTACHMENT],
        operations: [
          { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'starting', error: null },
        ],
      }),
    );
    expect(starting[0]?.state).toBe('starting');
    expect(starting[0]?.phaseLabel).toBe('Starting…');
    const building = projectSandboxRows(
      snapshot([], {
        attachments: [ATTACHMENT],
        operations: [
          { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'building', error: null },
        ],
      }),
    );
    expect(building[0]?.state).toBe('starting');
    expect(building[0]?.phaseLabel).toBe('Building image…');
  });

  it('keeps a failed start until retried and shows the concrete error', () => {
    const rows = projectSandboxRows(
      snapshot([], {
        attachments: [ATTACHMENT],
        operations: [
          {
            sandboxName: 'demo-aaaaaa',
            sessionId: 's1',
            phase: 'failed',
            error: 'image build failed',
          },
        ],
      }),
    );
    expect(rows[0]?.state).toBe('failed');
    expect(rows[0]?.error).toBe('image build failed');
    expect(sandboxRowStatusLine(rows[0] as never)).toBe('Start failed: image build failed');
  });

  it('never exposes an orphan start error for an unattached Session', () => {
    const unattached = snapshot([], {
      operations: [
        { sandboxName: null, sessionId: 's1', phase: 'failed', error: 'Repo Mount missing' },
      ],
    });
    expect(projectSandboxRows(unattached)).toEqual([]);
  });

  it('lets an observed Live Sandbox win over a stale failed start', () => {
    const rows = projectSandboxRows(
      snapshot([observation('demo-aaaaaa', 'live')], {
        attachments: [ATTACHMENT],
        operations: [
          {
            sandboxName: 'demo-aaaaaa',
            sessionId: 's1',
            phase: 'failed',
            error: 'stale failure',
          },
        ],
      }),
    );
    expect(rows[0]?.state).toBe('live');
    expect(rows[0]?.error).toBeNull();
  });

  it('keeps an observed Not ready Sandbox as Not ready when a failure is recorded', () => {
    const rows = projectSandboxRows(
      snapshot([observation('demo-aaaaaa', 'not-ready')], {
        attachments: [ATTACHMENT],
        operations: [
          {
            sandboxName: 'demo-aaaaaa',
            sessionId: 's1',
            phase: 'failed',
            error: 'timed out',
          },
        ],
      }),
    );
    expect(rows[0]?.state).toBe('failed');
  });
});

describe('action availability matrix', () => {
  const context = (overrides: Partial<ReturnType<typeof sandboxActionContext>> = {}) => ({
    ...sandboxActionContext(snapshot([]), true),
    ...overrides,
  });

  function rowFor(state: 'live' | 'starting' | 'not-ready' | 'stopped' | 'missing' | 'failed') {
    return projectSandboxRows(
      snapshot(state === 'live' ? [observation('demo-aaaaaa', 'live')] : [], {
        attachments: [ATTACHMENT],
        operations:
          state === 'starting'
            ? [{ sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'starting', error: null }]
            : state === 'failed'
              ? [
                  {
                    sandboxName: 'demo-aaaaaa',
                    sessionId: 's1',
                    phase: 'failed',
                    error: 'boom',
                  },
                ]
              : [],
        inventory: {
          available: true,
          reason: null,
          sandboxes:
            state === 'not-ready' || state === 'stopped'
              ? [observation('demo-aaaaaa', state)]
              : state === 'live'
                ? [observation('demo-aaaaaa', 'live')]
                : [],
        },
      }),
    )[0] as never;
  }

  it('offers Start Sandbox for Stopped and Missing, Retry start only for Start failed', () => {
    expect(projectSandboxActions(rowFor('stopped'), context()).map((a) => a.kind)).toEqual([
      'start',
      'terminate',
    ]);
    expect(projectSandboxActions(rowFor('missing'), context()).map((a) => a.kind)).toEqual([
      'start',
      'terminate',
    ]);
    expect(projectSandboxActions(rowFor('failed'), context()).map((a) => a.kind)).toEqual([
      'retry-start',
      'terminate',
    ]);
    expect(projectSandboxActions(rowFor('live'), context()).map((a) => a.kind)).toEqual([
      'terminate',
    ]);
    expect(projectSandboxActions(rowFor('not-ready'), context()).map((a) => a.kind)).toEqual([
      'terminate',
    ]);
    const starting = projectSandboxActions(rowFor('starting'), context());
    expect(starting.map((a) => a.kind)).toEqual(['start', 'terminate']);
    expect(starting[0]?.enabled).toBe(false);
    expect(starting[0]?.reason).toBe('A Sandbox start is in progress.');
  });

  it('keeps Start and Retry visible but disabled with Session not running', () => {
    const stopped = projectSandboxActions(rowFor('stopped'), context({ sessionRunning: false }));
    expect(stopped.map((action) => action.kind)).toEqual(['start', 'terminate']);
    expect(stopped[0]?.enabled).toBe(false);
    expect(stopped[0]?.reason).toBe('Session not running');
    expect(stopped[1]?.enabled).toBe(true);
    const missing = projectSandboxActions(rowFor('missing'), context({ sessionRunning: false }));
    expect(missing.map((action) => action.kind)).toEqual(['start', 'terminate']);
    expect(missing[0]?.enabled).toBe(false);
    expect(missing[0]?.reason).toBe('Session not running');
    const failed = projectSandboxActions(rowFor('failed'), context({ sessionRunning: false }));
    expect(failed.map((action) => action.kind)).toEqual(['retry-start', 'terminate']);
    expect(failed[0]?.label).toBe('Retry start');
    expect(failed[0]?.enabled).toBe(false);
    expect(failed[0]?.reason).toBe('Session not running');
    expect(failed[1]?.enabled).toBe(true);
    expect(
      projectSandboxActions(rowFor('live'), context({ sessionRunning: false })).map(
        (action) => action.kind,
      ),
    ).toEqual(['terminate']);
    expect(
      projectSandboxActions(rowFor('not-ready'), context({ sessionRunning: false })).map(
        (action) => action.kind,
      ),
    ).toEqual(['terminate']);
  });

  it('disables Start and Retry with a concrete reason for missing DRM', () => {
    const blocked = context({
      drmAvailable: false,
      drmReason: SANDBOX_DRM_MISSING_REASON,
    });
    const start = projectSandboxActions(rowFor('missing'), blocked).find(
      (action) => action.kind === 'start',
    );
    expect(start?.enabled).toBe(false);
    expect(start?.reason).toBe(`Cannot start Sandbox — ${SANDBOX_DRM_MISSING_REASON}`);
    expect(projectSandboxActions(rowFor('live'), blocked)[0]?.enabled).toBe(true);
  });

  it('disables every action under a global outage', () => {
    const blocked = context({
      inventoryAvailable: false,
      unavailableReason: 'Podman is not installed.',
    });
    const actions = projectSandboxActions(rowFor('missing'), blocked);
    expect(actions.every((action) => !action.enabled)).toBe(true);
    expect(actions[0]?.reason).toBe('Sandboxes unavailable — Podman is not installed.');
  });
});

describe('Session row and This Session projections', () => {
  it('shows a lowercase chip for an attached Session', () => {
    const attached = snapshot([observation('demo-aaaaaa', 'live')], { attachments: [ATTACHMENT] });
    expect(sandboxChipLabel(sandboxRowForSession(attached, 's1') as never)).toBe(
      'demo-aaaaaa · live',
    );
    const missing = snapshot([], { attachments: [ATTACHMENT] });
    expect(sandboxChipLabel(sandboxRowForSession(missing, 's1') as never)).toBe(
      'demo-aaaaaa · missing',
    );
    const failed = snapshot([], {
      attachments: [ATTACHMENT],
      operations: [{ sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'failed', error: 'boom' }],
    });
    expect(sandboxChipLabel(sandboxRowForSession(failed, 's1') as never)).toBe(
      'demo-aaaaaa · start failed',
    );
    const outage = snapshot([], {
      inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
      attachments: [ATTACHMENT],
    });
    expect(sandboxChipLabel(sandboxRowForSession(outage, 's1') as never)).toBe(
      'demo-aaaaaa · unavailable',
    );
  });

  it('offers Start Sandbox on Running unattached rows and nothing for non-running rows', () => {
    const empty = snapshot([]);
    expect(sessionSandboxAffordance(empty, { id: 's1', running: true })).toEqual({
      kind: 'start',
      enabled: true,
      reason: null,
    });
    expect(sessionSandboxAffordance(empty, { id: 's1', running: false })).toEqual({
      kind: 'none',
    });
    expect(
      sessionSandboxAffordance(snapshot([], { attachments: [ATTACHMENT] }), {
        id: 's1',
        running: true,
      }),
    ).toMatchObject({ kind: 'chip', chip: 'demo-aaaaaa · missing' });
  });

  it('disables the row Start Sandbox with the outage or DRM reason', () => {
    const outage = snapshot([], {
      inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
    });
    expect(sessionSandboxAffordance(outage, { id: 's1', running: true })).toEqual({
      kind: 'start',
      enabled: false,
      reason: 'Sandboxes unavailable — Podman is not installed.',
    });
    const noDrm = snapshot([], { drmAvailable: false, drmReason: SANDBOX_DRM_MISSING_REASON });
    expect(sessionSandboxAffordance(noDrm, { id: 's1', running: true })).toEqual({
      kind: 'start',
      enabled: false,
      reason: `Cannot start Sandbox — ${SANDBOX_DRM_MISSING_REASON}`,
    });
    expect(sandboxStartBlockReason(sandboxActionContext(snapshot([]), true))).toBeNull();
  });

  it('counts linked Sandboxes from attachments including ones absent from inventory', () => {
    const rows = projectSandboxRows(
      snapshot([observation('demo-aaaaaa', 'live')], { attachments: [ATTACHMENT] }),
    );
    const counts = sandboxCounts(rows);
    expect(counts.total).toBe(1);
    expect(counts.linked).toBe(1);
    expect(counts.unlinked).toBe(0);
    expect(counts.live).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';

import {
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_MANAGED_BY_LABEL,
  SANDBOX_MANAGED_BY_VALUE,
  SANDBOX_SESSION_NOT_RUNNING_REASON,
  observeSandbox,
  projectSandboxActions,
  projectSandboxRows,
  sandboxActionContext,
  sandboxCounts,
  matchesSandboxFilter,
  sandboxEmptyListCopy,
  sandboxRowStatusLine,
} from '../src/shared/sandbox';
import type { InspectedContainer, SandboxRow, SandboxSnapshot } from '../src/shared/sandbox';
import {
  SANDBOX_TERMINATE_TIMEOUT_MS,
  sandboxTerminateArgs,
  sandboxTerminateConfirmation,
} from '../src/shared/sandbox-terminate';
import { createSandboxCoordinator } from '../src/main/sandbox-start';
import type { SandboxChild, SandboxStartSession } from '../src/main/sandbox-start';
import type { AttachmentStore } from '../src/main/attachment-store';

const ENV = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };
const HARNESS = '/repo/tools/kde-sandbox/kde-harness';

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

function snapshotWith(
  names: readonly { readonly name: string; readonly state?: 'live' | 'not-ready' | 'stopped' }[],
  overrides: Partial<SandboxSnapshot> = {},
): SandboxSnapshot {
  return {
    inventory: {
      available: true,
      reason: null,
      sandboxes: names.map((entry) => observation(entry.name, entry.state ?? 'live')),
    },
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
};

function rowFor(snapshot: SandboxSnapshot, name: string): SandboxRow {
  const row = projectSandboxRows(snapshot).find((entry) => entry.name === name);
  if (row === undefined) {
    throw new Error(`missing row ${name}`);
  }
  return row;
}

describe('Terminate confirmation copy', () => {
  const linkedLive = rowFor(
    snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] }),
    'demo-aaaaaa',
  );
  const linkedMissing = rowFor(snapshotWith([], { attachments: [ATTACHMENT] }), 'demo-aaaaaa');
  const unlinkedLive = rowFor(snapshotWith([{ name: 'stray-bbb' }]), 'stray-bbb');
  const unlinkedMissing: SandboxRow = {
    ...unlinkedLive,
    name: 'stray-ccc',
    state: 'missing',
    hasContainer: false,
    repoMount: null,
    outbox: null,
  };

  it('names the Sandbox in the title and ships Cancel / Terminate Sandbox buttons', () => {
    for (const row of [linkedLive, linkedMissing, unlinkedLive, unlinkedMissing]) {
      const copy = sandboxTerminateConfirmation(row);
      expect(copy.title).toBe(`Terminate Sandbox ${row.name}?`);
      expect(copy.cancelLabel).toBe('Cancel');
      expect(copy.confirmLabel).toBe('Terminate Sandbox');
      expect(copy.detail.endsWith('This cannot be undone.')).toBe(true);
    }
  });

  it('uses the linked-with-container copy', () => {
    expect(sandboxTerminateConfirmation(linkedLive).detail).toBe(
      'Stops the Sandbox and unlinks it from “First session”. Repo Mount and Outbox are kept. This cannot be undone.',
    );
  });

  it('uses the linked-Missing copy', () => {
    expect(sandboxTerminateConfirmation(linkedMissing).detail).toBe(
      'Removes the Sandbox link from “First session”. No container exists to stop. This cannot be undone.',
    );
    expect(linkedMissing.state).toBe('missing');
  });

  it('uses the Unlinked-with-container copy', () => {
    expect(sandboxTerminateConfirmation(unlinkedLive).detail).toBe(
      'Stops the Sandbox container and removes its runtime state. Repo Mount and Outbox are kept. This cannot be undone.',
    );
    expect(unlinkedLive.sessionId).toBeNull();
    expect(unlinkedLive.hasContainer).toBe(true);
  });

  it('uses the Unlinked-Missing copy', () => {
    expect(sandboxTerminateConfirmation(unlinkedMissing).detail).toBe(
      'Removes the stale Sandbox link. No container exists to stop. This cannot be undone.',
    );
    expect(unlinkedMissing.hasContainer).toBe(false);
  });

  it('derives the Harness stop arguments and the ~90 s timeout', () => {
    expect(sandboxTerminateArgs('demo-aaaaaa')).toEqual(['stop', '--name', 'demo-aaaaaa']);
    expect(SANDBOX_TERMINATE_TIMEOUT_MS).toBe(90_000);
  });
});

describe('Action matrix', () => {
  const context = (snapshot: SandboxSnapshot, sessionRunning = true) =>
    sandboxActionContext(snapshot, sessionRunning);

  it('offers Terminate on every Linked and Unlinked row across derived states', () => {
    const linkedRunning = snapshotWith(
      [
        { name: 'demo-aaaaaa', state: 'live' },
        { name: 'demo-bbbb', state: 'stopped' },
      ],
      { attachments: [ATTACHMENT, { ...ATTACHMENT, sandboxName: 'demo-bbbb' }] },
    );
    for (const row of projectSandboxRows(linkedRunning)) {
      const terminate = projectSandboxActions(row, context(linkedRunning)).find(
        (action) => action.kind === 'terminate',
      );
      expect(terminate?.enabled).toBe(true);
      expect(terminate?.reason).toBeNull();
    }
  });

  it('matches the Linked-running column', () => {
    const live = rowFor(
      snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] }),
      'demo-aaaaaa',
    );
    expect(
      projectSandboxActions(
        live,
        context(snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] })),
      ).map((a) => a.kind),
    ).toEqual(['terminate']);

    const notReady = snapshotWith([{ name: 'demo-aaaaaa', state: 'not-ready' }], {
      attachments: [ATTACHMENT],
    });
    expect(
      projectSandboxActions(rowFor(notReady, 'demo-aaaaaa'), context(notReady)).map((a) => a.kind),
    ).toEqual(['terminate']);

    const stopped = snapshotWith([{ name: 'demo-aaaaaa', state: 'stopped' }], {
      attachments: [ATTACHMENT],
    });
    expect(
      projectSandboxActions(rowFor(stopped, 'demo-aaaaaa'), context(stopped)).map((a) => a.kind),
    ).toEqual(['start', 'terminate']);

    const missing = snapshotWith([], { attachments: [ATTACHMENT] });
    const missingActions = projectSandboxActions(rowFor(missing, 'demo-aaaaaa'), context(missing));
    expect(missingActions.map((a) => a.kind)).toEqual(['start', 'terminate']);
    expect(missingActions[0]?.label).toBe('Start Sandbox');
    expect(missingActions[0]?.enabled).toBe(true);

    const starting = snapshotWith([{ name: 'demo-aaaaaa' }], {
      attachments: [ATTACHMENT],
      operations: [{ sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'starting', error: null }],
    });
    const startingActions = projectSandboxActions(
      rowFor(starting, 'demo-aaaaaa'),
      context(starting),
    );
    expect(startingActions.map((a) => a.kind)).toEqual(['start', 'terminate']);
    expect(startingActions[0]?.enabled).toBe(false);
    expect(startingActions[0]?.reason).toBe('A Sandbox start is in progress.');
    expect(startingActions[1]?.enabled).toBe(true);

    const failed = snapshotWith([{ name: 'demo-aaaaaa', state: 'stopped' }], {
      attachments: [ATTACHMENT],
      operations: [{ sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'failed', error: 'boom' }],
    });
    expect(
      projectSandboxActions(rowFor(failed, 'demo-aaaaaa'), context(failed)).map((a) => a.kind),
    ).toEqual(['retry-start', 'terminate']);
  });

  it('matches the Linked-non-running column across every derived state', () => {
    const offline = { ...ATTACHMENT, sessionRunning: false };
    const actionsFor = (snapshot: SandboxSnapshot) =>
      projectSandboxActions(rowFor(snapshot, 'demo-aaaaaa'), context(snapshot, false));

    const stopped = snapshotWith([{ name: 'demo-aaaaaa', state: 'stopped' }], {
      attachments: [offline],
    });
    const stoppedActions = actionsFor(stopped);
    expect(stoppedActions.map((a) => a.kind)).toEqual(['start', 'terminate']);
    expect(stoppedActions[0]?.enabled).toBe(false);
    expect(stoppedActions[0]?.reason).toBe(SANDBOX_SESSION_NOT_RUNNING_REASON);
    expect(stoppedActions[1]?.enabled).toBe(true);

    const missing = snapshotWith([], { attachments: [offline] });
    const missingActions = actionsFor(missing);
    expect(missingActions.map((a) => a.kind)).toEqual(['start', 'terminate']);
    expect(missingActions[0]?.label).toBe('Start Sandbox');
    expect(missingActions[0]?.enabled).toBe(false);
    expect(missingActions[0]?.reason).toBe('Session not running');
    expect(missingActions[1]?.enabled).toBe(true);

    const failed = snapshotWith([{ name: 'demo-aaaaaa', state: 'stopped' }], {
      attachments: [offline],
      operations: [{ sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'failed', error: 'boom' }],
    });
    const failedActions = actionsFor(failed);
    expect(failedActions.map((a) => a.kind)).toEqual(['retry-start', 'terminate']);
    expect(failedActions[0]?.label).toBe('Retry start');
    expect(failedActions[0]?.enabled).toBe(false);
    expect(failedActions[0]?.reason).toBe('Session not running');
    expect(failedActions[1]?.enabled).toBe(true);

    const live = snapshotWith([{ name: 'demo-aaaaaa', state: 'live' }], {
      attachments: [offline],
    });
    expect(actionsFor(live).map((a) => a.kind)).toEqual(['terminate']);
    const notReady = snapshotWith([{ name: 'demo-aaaaaa', state: 'not-ready' }], {
      attachments: [offline],
    });
    expect(actionsFor(notReady).map((a) => a.kind)).toEqual(['terminate']);
  });

  it('offers Terminate only for Unlinked rows, never Start or Retry', () => {
    for (const state of ['live', 'not-ready', 'stopped'] as const) {
      const snapshot = snapshotWith([{ name: 'stray-bbb', state }]);
      const actions = projectSandboxActions(rowFor(snapshot, 'stray-bbb'), context(snapshot));
      expect(actions.map((a) => a.kind)).toEqual(['terminate']);
      expect(actions[0]?.enabled).toBe(true);
    }
    const unlinkedMissing: SandboxRow = {
      ...rowFor(snapshotWith([{ name: 'stray-bbb' }]), 'stray-bbb'),
      name: 'stray-ccc',
      state: 'missing',
      hasContainer: false,
      repoMount: null,
      outbox: null,
    };
    expect(
      projectSandboxActions(unlinkedMissing, context(snapshotWith([{ name: 'stray-bbb' }]))).map(
        (action) => action.kind,
      ),
    ).toEqual(['terminate']);
  });

  it('shows Terminating… and disables every action while a termination runs', () => {
    const terminating = snapshotWith([{ name: 'demo-aaaaaa' }], {
      attachments: [ATTACHMENT],
      operations: [
        { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'terminating', error: null },
      ],
    });
    const row = rowFor(terminating, 'demo-aaaaaa');
    expect(row.state).toBe('terminating');
    expect(row.phaseLabel).toBe('Terminating…');
    expect(sandboxRowStatusLine(row)).toBe('Terminating…');
    const actions = projectSandboxActions(row, context(terminating));
    expect(actions).toEqual([
      {
        kind: 'terminate',
        label: 'Terminating…',
        enabled: false,
        reason: 'A Sandbox termination is in progress.',
      },
    ]);
  });

  it('disables every action during a global outage but keeps Terminate under missing DRM', () => {
    const observed = snapshotWith([{ name: 'demo-aaaaaa', state: 'stopped' }], {
      attachments: [ATTACHMENT],
      inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
    });
    const outageRow = { ...rowFor(observed, 'demo-aaaaaa') };
    expect(outageRow.state).toBe('unavailable');
    const outage = projectSandboxActions(outageRow, context(observed));
    expect(outage.every((action) => !action.enabled)).toBe(true);
    expect(outage.find((action) => action.kind === 'terminate')?.reason).toBe(
      'Sandboxes unavailable — Podman is not installed.',
    );

    const noDrm = snapshotWith([{ name: 'demo-aaaaaa', state: 'stopped' }], {
      attachments: [ATTACHMENT],
      drmAvailable: false,
      drmReason: SANDBOX_DRM_MISSING_REASON,
    });
    const drmActions = projectSandboxActions(rowFor(noDrm, 'demo-aaaaaa'), context(noDrm));
    expect(drmActions[0]?.kind).toBe('start');
    expect(drmActions[0]?.enabled).toBe(false);
    expect(drmActions[0]?.reason).toBe(`Cannot start Sandbox — ${SANDBOX_DRM_MISSING_REASON}`);
    expect(drmActions[1]?.kind).toBe('terminate');
    expect(drmActions[1]?.enabled).toBe(true);

    const lowSpace = snapshotWith([{ name: 'demo-aaaaaa', state: 'stopped' }], {
      attachments: [ATTACHMENT],
      runtimeFreeBytes: 1024 * 1024,
    });
    const spaceActions = projectSandboxActions(rowFor(lowSpace, 'demo-aaaaaa'), context(lowSpace));
    expect(spaceActions[0]?.kind).toBe('start');
    expect(spaceActions[0]?.enabled).toBe(false);
    expect(spaceActions[0]?.reason).toContain('$XDG_RUNTIME_DIR has only 1.0 MiB free');
    expect(spaceActions[1]?.kind).toBe('terminate');
    expect(spaceActions[1]?.enabled).toBe(true);
  });

  it('surfaces a terminate failure under the row that failed', () => {
    const failed = snapshotWith([{ name: 'demo-aaaaaa' }], {
      attachments: [ATTACHMENT],
      operations: [
        {
          sandboxName: 'demo-aaaaaa',
          sessionId: 's1',
          phase: 'terminate-failed',
          error: 'The Sandbox termination timed out.',
        },
      ],
    });
    const row = rowFor(failed, 'demo-aaaaaa');
    expect(row.state).toBe('live');
    expect(row.terminateError).toBe('The Sandbox termination timed out.');
    expect(sandboxRowStatusLine(row)).toBe('Terminate failed: The Sandbox termination timed out.');
    expect(
      projectSandboxActions(row, context(failed)).find((action) => action.kind === 'terminate')
        ?.enabled,
    ).toBe(true);
  });
});

describe('Reconciliation and filters', () => {
  it('derives Live, Not ready, Stopped and Missing from persisted attachments and fresh inventory', () => {
    for (const state of ['live', 'not-ready', 'stopped'] as const) {
      const snapshot = snapshotWith([{ name: 'demo-aaaaaa', state }], {
        attachments: [ATTACHMENT],
      });
      expect(rowFor(snapshot, 'demo-aaaaaa').state).toBe(state);
    }
    const missing = snapshotWith([], { attachments: [ATTACHMENT] });
    const row = rowFor(missing, 'demo-aaaaaa');
    expect(row.state).toBe('missing');
    expect(row.sessionId).toBe('s1');
    expect(row.hasContainer).toBe(false);
  });

  it('matches a same-named recreated Sandbox because no container id is stored', () => {
    const before = snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] });
    const recreated = observation('demo-aaaaaa');
    const after: SandboxSnapshot = {
      ...before,
      inventory: {
        available: true,
        reason: null,
        sandboxes: [{ ...recreated, containerId: 'brand-new-id' }],
      },
    };
    expect(before.inventory.available && before.inventory.sandboxes[0]?.containerId).toBe(
      'id-demo-aaaaaa',
    );
    expect(rowFor(after, 'demo-aaaaaa').sessionId).toBe('s1');
  });

  it('keeps the selected filter when the last matching row disappears', () => {
    const before = snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] });
    const rowsBefore = projectSandboxRows(before);
    expect(rowsBefore.filter((row) => matchesSandboxFilter(row, 'unlinked'))).toHaveLength(0);

    const unlinkedBefore = projectSandboxRows(snapshotWith([{ name: 'stray-bbb' }]));
    expect(unlinkedBefore.filter((row) => matchesSandboxFilter(row, 'unlinked'))).toHaveLength(1);
    const afterTerminate = snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] });
    const rowsAfter = projectSandboxRows(afterTerminate);
    const counts = sandboxCounts(rowsAfter);
    expect(counts.filters.unlinked).toBe(0);
    expect(rowsAfter.filter((row) => matchesSandboxFilter(row, 'unlinked'))).toHaveLength(0);
    expect(sandboxEmptyListCopy(afterTerminate.inventory.available, rowsAfter.length)).toBe(
      'No Sandboxes match this filter.',
    );
  });

  it('keeps attachments and their chips during a global outage', () => {
    const outage = snapshotWith([], {
      attachments: [ATTACHMENT],
      inventory: { available: false, reason: 'Harness is not reachable', sandboxes: [] },
    });
    const row = rowFor(outage, 'demo-aaaaaa');
    expect(row.state).toBe('unavailable');
    expect(row.sessionId).toBe('s1');
    expect(row.hasContainer).toBe(false);
  });
});

class FakeChild implements SandboxChild {
  outputListener: ((chunk: string) => void) | null = null;
  exitListener: ((code: number | null) => void) | null = null;
  killed = false;
  detached = false;

  onOutput(listener: (chunk: string) => void): void {
    this.outputListener = listener;
  }

  onExit(listener: (code: number | null) => void): void {
    this.exitListener = listener;
  }

  kill(): void {
    this.killed = true;
  }

  detach(): void {
    this.detached = true;
  }

  emit(chunk: string): void {
    this.outputListener?.(chunk);
  }

  exit(code: number | null): void {
    this.exitListener?.(code);
  }
}

function fakeTimers() {
  const pending = new Map<number, { callback: () => void; ms: number }>();
  let next = 1;
  return {
    timers: {
      setTimeout(callback: () => void, ms: number) {
        const id = next;
        next += 1;
        pending.set(id, { callback, ms });
        return id;
      },
      clearTimeout(handle: unknown) {
        pending.delete(handle as number);
      },
    },
    delays: () => [...pending.values()].map((entry) => entry.ms),
    fire(): void {
      for (const [id, entry] of [...pending.entries()]) {
        pending.delete(id);
        entry.callback();
      }
    },
  };
}

function fakeAttachments(initial: readonly (readonly [string, string])[] = []) {
  const sandboxNames = new Map<string, string>(initial);
  const store: AttachmentStore = {
    getAttachments: () => ({
      sessions: Object.fromEntries(
        [...sandboxNames.entries()].map(([sessionId, sandboxName]) => [
          sessionId,
          { artifacts: [], sandboxName },
        ]),
      ),
    }),
    getArtifacts: () => [],
    getArtifactSnapshot: () => ({ sessions: {} }),
    getSandboxName: (sessionId) => sandboxNames.get(sessionId) ?? null,
    publishArtifact: () => [],
    attachSandbox: (sessionId, sandboxName) => {
      for (const [id, name] of sandboxNames.entries()) {
        if (id !== sessionId && name === sandboxName) {
          return false;
        }
      }
      sandboxNames.set(sessionId, sandboxName);
      return true;
    },
    detachSandbox: (sessionId) => sandboxNames.delete(sessionId),
    flush: () => Promise.resolve(),
  };
  return { store, sandboxNames };
}

function createHarness(
  options: {
    readonly snapshot?: SandboxSnapshot;
    readonly attachments?: readonly (readonly [string, string])[];
  } = {},
) {
  const attachments = fakeAttachments(options.attachments ?? []);
  const timers = fakeTimers();
  const children: FakeChild[] = [];
  const spawns: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv }[] = [];
  const notifyCount = { value: 0 };
  const session: SandboxStartSession = {
    id: 's1',
    title: 'First session',
    workingDirectory: '/home/tester/demo',
    running: true,
  };
  const state: { snapshot: SandboxSnapshot; refreshSnapshot?: SandboxSnapshot } = {
    snapshot: options.snapshot ?? snapshotWith([]),
  };
  const coordinator = createSandboxCoordinator({
    attachmentStore: attachments.store,
    sessions: (sessionId) => (sessionId === session.id ? session : null),
    currentSnapshot: () => state.snapshot,
    refreshInventory: () => Promise.resolve(state.refreshSnapshot ?? state.snapshot),
    notifyChanged: () => {
      notifyCount.value += 1;
    },
    harnessPath: () => HARNESS,
    spawn: (command, args, env) => {
      const child = new FakeChild();
      children.push(child);
      spawns.push({ command, args, env });
      return child;
    },
    timers: timers.timers,
    environment: ENV,
    dirExists: (path) => path === session.workingDirectory,
    random: () => 0,
  });
  return {
    coordinator,
    state,
    children,
    spawns,
    timers,
    attachments,
    notifyCount,
    setSnapshot(snapshot: SandboxSnapshot) {
      state.snapshot = snapshot;
      delete state.refreshSnapshot;
    },
    setRefreshSnapshot(snapshot: SandboxSnapshot) {
      state.refreshSnapshot = snapshot;
    },
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

describe('Terminate orchestration', () => {
  it('stops a linked Live Sandbox through the Harness and unlinks it once the container is gone', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] }),
      attachments: [['s1', 'demo-aaaaaa']],
    });

    const pending = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();

    expect(harness.spawns).toHaveLength(1);
    expect(harness.spawns[0]?.command).toBe(HARNESS);
    expect(harness.spawns[0]?.args).toEqual(['stop', '--name', 'demo-aaaaaa']);
    expect(harness.spawns[0]?.env['XDG_RUNTIME_DIR']).toBe(ENV.XDG_RUNTIME_DIR);
    expect(harness.spawns[0]?.env['HOME']).toBe(ENV.HOME);
    expect(harness.timers.delays()).toEqual([SANDBOX_TERMINATE_TIMEOUT_MS]);
    expect(harness.coordinator.operations()).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'terminating', error: null },
    ]);

    harness.setSnapshot(snapshotWith([]));
    harness.children[0]?.exit(0);
    await expect(pending).resolves.toEqual({ ok: true });
    expect(harness.attachments.sandboxNames.size).toBe(0);
    expect(harness.coordinator.operations()).toEqual([]);
  });

  it('keeps the attachment and reports an error when the container remains', async () => {
    const remaining = snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] });
    const harness = createHarness({
      snapshot: remaining,
      attachments: [['s1', 'demo-aaaaaa']],
    });

    const pending = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();
    harness.children[0]?.exit(0);

    await expect(pending).resolves.toEqual({
      ok: false,
      error: 'The Sandbox container is still present.',
    });
    expect(harness.attachments.sandboxNames.get('s1')).toBe('demo-aaaaaa');
    const rows = projectSandboxRows({ ...remaining, operations: harness.coordinator.operations() });
    expect(rows[0]?.state).toBe('live');
    expect(rows[0]?.terminateError).toBe('The Sandbox container is still present.');
    expect(harness.coordinator.operations()[0]?.phase).toBe('terminate-failed');
  });

  it('kills the child on the 90 s timeout and re-inspects before deciding', async () => {
    const remaining = snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] });
    const harness = createHarness({
      snapshot: remaining,
      attachments: [['s1', 'demo-aaaaaa']],
    });

    const timedOut = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();
    harness.timers.fire();

    await expect(timedOut).resolves.toEqual({
      ok: false,
      error: 'The Sandbox termination timed out.',
    });
    expect(harness.children[0]?.killed).toBe(true);
    expect(harness.attachments.sandboxNames.get('s1')).toBe('demo-aaaaaa');
    expect(harness.coordinator.operations()[0]).toEqual({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
      phase: 'terminate-failed',
      error: 'The Sandbox termination timed out.',
    });

    const gone = createHarness({
      snapshot: snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] }),
      attachments: [['s1', 'demo-aaaaaa']],
    });
    const slowStop = gone.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();
    gone.setSnapshot(snapshotWith([]));
    gone.timers.fire();

    await expect(slowStop).resolves.toEqual({ ok: true });
    expect(gone.children[0]?.killed).toBe(true);
    expect(gone.attachments.sandboxNames.size).toBe(0);
  });

  it('clears a Missing Sandbox runtime state through the Harness and unlinks it', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([], { attachments: [ATTACHMENT] }),
      attachments: [['s1', 'demo-aaaaaa']],
    });

    const pending = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();
    expect(harness.spawns).toHaveLength(1);
    expect(harness.spawns[0]?.args).toEqual(['stop', '--name', 'demo-aaaaaa']);
    harness.children[0]?.exit(0);

    await expect(pending).resolves.toEqual({ ok: true });
    expect(harness.attachments.sandboxNames.size).toBe(0);
    expect(harness.coordinator.operations()).toEqual([]);
  });

  it('re-inspects before treating a row as Missing and stops a container the cached snapshot missed', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([], { attachments: [ATTACHMENT] }),
      attachments: [['s1', 'demo-aaaaaa']],
    });
    harness.setRefreshSnapshot(
      snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] }),
    );

    const pending = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();

    expect(harness.spawns).toHaveLength(1);
    expect(harness.spawns[0]?.args).toEqual(['stop', '--name', 'demo-aaaaaa']);
    expect(harness.attachments.sandboxNames.get('s1')).toBe('demo-aaaaaa');

    harness.setRefreshSnapshot(snapshotWith([]));
    harness.children[0]?.exit(0);

    await expect(pending).resolves.toEqual({ ok: true });
    expect(harness.attachments.sandboxNames.size).toBe(0);
  });

  it('keeps the link when the Sandbox cannot be re-inspected before terminating', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([], { attachments: [ATTACHMENT] }),
      attachments: [['s1', 'demo-aaaaaa']],
    });
    harness.setRefreshSnapshot(
      snapshotWith([], {
        attachments: [ATTACHMENT],
        inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
      }),
    );

    await expect(
      harness.coordinator.terminateSandbox({ sandboxName: 'demo-aaaaaa', sessionId: 's1' }),
    ).resolves.toEqual({
      ok: false,
      error: 'Sandboxes could not be inspected before terminating.',
    });
    expect(harness.spawns).toHaveLength(0);
    expect(harness.attachments.sandboxNames.get('s1')).toBe('demo-aaaaaa');
  });

  it('stops an Unlinked Sandbox container and removes its runtime state through the Harness', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([{ name: 'stray-bbb' }]),
    });

    const pending = harness.coordinator.terminateSandbox({
      sandboxName: 'stray-bbb',
      sessionId: null,
    });
    await flushMicrotasks();
    expect(harness.spawns[0]?.args).toEqual(['stop', '--name', 'stray-bbb']);
    expect(harness.coordinator.operations()).toEqual([
      { sandboxName: 'stray-bbb', sessionId: null, phase: 'terminating', error: null },
    ]);
    harness.setSnapshot(snapshotWith([]));
    harness.children[0]?.exit(0);

    await expect(pending).resolves.toEqual({ ok: true });
    expect(harness.attachments.sandboxNames.size).toBe(0);
    expect(harness.coordinator.operations()).toEqual([]);
  });

  it('cancels an in-flight start when its Sandbox is terminated', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    harness.setSnapshot(
      snapshotWith([{ name: 'demo-aaaaaa' }], {
        attachments: [{ ...ATTACHMENT }],
        operations: harness.coordinator.operations(),
      }),
    );
    const startChild = harness.children[0];
    expect(harness.coordinator.operations()[0]?.phase).toBe('starting');

    const pending = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();
    expect(startChild?.killed).toBe(true);
    expect(harness.coordinator.operations()).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'terminating', error: null },
    ]);

    harness.setSnapshot(snapshotWith([]));
    harness.children[1]?.exit(0);
    await expect(pending).resolves.toEqual({ ok: true });
    expect(harness.attachments.sandboxNames.size).toBe(0);
    expect(harness.spawns[1]?.args).toEqual(['stop', '--name', 'demo-aaaaaa']);
  });

  it('treats a failing stop by inventory truth and surfaces human error text', async () => {
    const remaining = snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] });
    const harness = createHarness({
      snapshot: remaining,
      attachments: [['s1', 'demo-aaaaaa']],
    });

    const pending = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();
    harness.children[0]?.emit('Error: container is in use\n');
    harness.children[0]?.exit(2);

    await expect(pending).resolves.toEqual({ ok: false, error: 'Error: container is in use' });
    expect(harness.attachments.sandboxNames.get('s1')).toBe('demo-aaaaaa');
  });

  it('blocks a repeat terminate while one is in flight and refuses during a global outage', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] }),
      attachments: [['s1', 'demo-aaaaaa']],
    });
    const first = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();
    await expect(
      harness.coordinator.terminateSandbox({ sandboxName: 'demo-aaaaaa', sessionId: 's1' }),
    ).resolves.toEqual({ ok: false, error: 'A Sandbox termination is already in progress.' });
    expect(harness.spawns).toHaveLength(1);
    harness.setSnapshot(snapshotWith([]));
    harness.children[0]?.exit(0);
    await first;

    const blocked = createHarness({
      snapshot: snapshotWith([], {
        attachments: [ATTACHMENT],
        inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
      }),
      attachments: [['s1', 'demo-aaaaaa']],
    });
    await expect(
      blocked.coordinator.terminateSandbox({ sandboxName: 'demo-aaaaaa', sessionId: 's1' }),
    ).resolves.toEqual({ ok: false, error: 'Sandboxes unavailable — Podman is not installed.' });
    expect(blocked.spawns).toHaveLength(0);
    expect(blocked.attachments.sandboxNames.get('s1')).toBe('demo-aaaaaa');
  });

  it('drops Starting, Terminating and Start failed operations on restart and derives rows from inventory only', () => {
    const persisted = fakeAttachments([
      ['s1', 'demo-aaaaaa'],
      ['s2', 'demo-aaaaab'],
      ['s3', 'demo-aaaaac'],
      ['s4', 'demo-aaaadd'],
    ]);
    const link = (sessionId: string, title: string, sandboxName: string) => ({
      sandboxName,
      sessionId,
      sessionTitle: title,
      sessionRunning: true,
    });
    const previousRun = snapshotWith(
      [
        { name: 'demo-aaaaaa', state: 'live' },
        { name: 'demo-aaaaab', state: 'not-ready' },
        { name: 'demo-aaaaac', state: 'stopped' },
      ],
      {
        attachments: [
          link('s1', 'One', 'demo-aaaaaa'),
          link('s2', 'Two', 'demo-aaaaab'),
          link('s3', 'Three', 'demo-aaaaac'),
          link('s4', 'Four', 'demo-aaaadd'),
        ],
        operations: [
          { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'starting', error: null },
          { sandboxName: 'demo-aaaaab', sessionId: 's2', phase: 'terminating', error: null },
          { sandboxName: 'demo-aaaaac', sessionId: 's3', phase: 'failed', error: 'boom' },
        ],
      },
    );
    expect(rowFor(previousRun, 'demo-aaaaaa').state).toBe('starting');
    expect(rowFor(previousRun, 'demo-aaaaab').state).toBe('terminating');
    expect(rowFor(previousRun, 'demo-aaaaac').state).toBe('failed');

    let fresh: SandboxSnapshot = previousRun;
    const restarted = createSandboxCoordinator({
      attachmentStore: persisted.store,
      sessions: () => null,
      currentSnapshot: () => fresh,
      refreshInventory: () => Promise.resolve(fresh),
      notifyChanged: () => undefined,
      harnessPath: () => HARNESS,
      spawn: () => new FakeChild(),
      timers: fakeTimers().timers,
      environment: ENV,
    });
    expect(restarted.operations()).toEqual([]);
    fresh = { ...previousRun, operations: restarted.operations() };
    const rows = projectSandboxRows(fresh);
    expect(rows.map((row) => [row.name, row.state])).toEqual([
      ['demo-aaaaaa', 'live'],
      ['demo-aaaaab', 'not-ready'],
      ['demo-aaaaac', 'stopped'],
      ['demo-aaaadd', 'missing'],
    ]);
    expect(rows.every((row) => row.sessionId !== null)).toBe(true);
    expect(rows.every((row) => row.phaseLabel === null)).toBe(true);
    expect(rows.every((row) => row.error === null && row.terminateError === null)).toBe(true);
  });

  it('leaves attachments untouched when Pocockpit quits mid-termination', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([{ name: 'demo-aaaaaa' }], { attachments: [ATTACHMENT] }),
      attachments: [['s1', 'demo-aaaaaa']],
    });
    const pending = harness.coordinator.terminateSandbox({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    await flushMicrotasks();
    harness.coordinator.dispose();
    await expect(pending).resolves.toEqual({
      ok: false,
      error: 'Pocockpit quit before the Sandbox was terminated.',
    });
    expect(harness.attachments.sandboxNames.get('s1')).toBe('demo-aaaaaa');
    expect(harness.coordinator.operations()).toEqual([]);
    expect(harness.spawns).toHaveLength(1);
    expect(harness.children[0]?.killed).toBe(false);
    expect(harness.children[0]?.detached).toBe(true);
  });
});

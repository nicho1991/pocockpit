import { describe, expect, it } from 'vitest';

import {
  DRAFT_SANDBOX_NO_SANDBOX_HINT,
  DRAFT_SANDBOX_OPT_IN_SUB,
  DRAFT_SANDBOX_OPT_IN_TITLE,
  draftComposerHint,
  draftSandboxBlockReason,
  draftSandboxGating,
  draftSandboxView,
} from '../src/shared/draft-sandbox';
import type { DraftSandboxStatus } from '../src/shared/draft-sandbox';
import {
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_HARNESS_UNAVAILABLE_REASON,
  projectSandboxRows,
} from '../src/shared/sandbox';
import type { InspectedContainer, SandboxSnapshot } from '../src/shared/sandbox';
import { createSandboxCoordinator } from '../src/main/sandbox-start';
import type { SandboxChild } from '../src/main/sandbox-start';
import type { AttachmentStore } from '../src/main/attachment-store';

const ENV = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };
const HARNESS = '/repo/tools/kde-sandbox/kde-harness';

function snapshotWith(
  sandboxes: readonly SandboxSnapshot['inventory']['sandboxes'][number][] = [],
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

const STATUS: DraftSandboxStatus = {
  draftId: 'draft-1',
  workingDirectory: '/home/tester/demo',
  sandboxName: 'demo-aaaaaa',
  state: 'starting',
  building: false,
  error: null,
};

describe('Draft Sandbox copy and gating', () => {
  it('matches the agreed opt-in copy exactly', () => {
    expect(DRAFT_SANDBOX_OPT_IN_TITLE).toBe('Start a Sandbox now');
    expect(DRAFT_SANDBOX_OPT_IN_SUB).toBe(
      'Starts a Harness Sandbox immediately and links it when you send.',
    );
    expect(DRAFT_SANDBOX_NO_SANDBOX_HINT).toBe(
      'No Sandbox — you can start one later from a running Session.',
    );
  });

  it('keeps the normal hint plus the no-Sandbox hint only when unchecked', () => {
    expect(draftComposerHint({ sending: false, optIn: false })).toBe(
      'Choose a Working Directory and write a prompt to send. No Sandbox — you can start one later from a running Session.',
    );
    expect(draftComposerHint({ sending: false, optIn: true })).toBe(
      'Choose a Working Directory and write a prompt to send.',
    );
    expect(draftComposerHint({ sending: true, optIn: false })).toBe(
      'Starting the Session… No Sandbox — you can start one later from a running Session.',
    );
  });

  it('blocks opt-in for Harness, Podman and DRM reasons in pre-flight order', () => {
    expect(
      draftSandboxBlockReason(
        snapshotWith([], {
          harnessAvailable: false,
          inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
        }),
      ),
    ).toBe(SANDBOX_HARNESS_UNAVAILABLE_REASON);
    expect(
      draftSandboxBlockReason(
        snapshotWith([], {
          inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
        }),
      ),
    ).toBe('Podman is not installed.');
    expect(
      draftSandboxBlockReason(
        snapshotWith([], { drmAvailable: false, drmReason: SANDBOX_DRM_MISSING_REASON }),
      ),
    ).toBe(SANDBOX_DRM_MISSING_REASON);
    const lowSpace = draftSandboxBlockReason(snapshotWith([], { runtimeFreeBytes: 1024 * 1024 }));
    expect(lowSpace).toContain('$XDG_RUNTIME_DIR has only 1.0 MiB free');
    expect(draftSandboxBlockReason(snapshotWith([]))).toBeNull();
    expect(
      draftSandboxGating(
        snapshotWith([], { drmAvailable: false, drmReason: SANDBOX_DRM_MISSING_REASON }),
      ),
    ).toEqual({
      blocked: true,
      reason: SANDBOX_DRM_MISSING_REASON,
      reasonLine: `Cannot start a Sandbox: ${SANDBOX_DRM_MISSING_REASON}`,
    });
    expect(draftSandboxGating(snapshotWith([]))).toEqual({
      blocked: false,
      reason: null,
      reasonLine: null,
    });
  });

  it('projects inline status copy for starting, building, live and failed', () => {
    expect(draftSandboxView(null)).toEqual({
      tone: null,
      statusLine: null,
      buildingLine: null,
      retry: false,
    });
    expect(draftSandboxView(STATUS)).toEqual({
      tone: 'starting',
      statusLine: 'Starting Sandbox demo-aaaaaa…',
      buildingLine: null,
      retry: false,
    });
    expect(draftSandboxView({ ...STATUS, building: true })).toEqual({
      tone: 'starting',
      statusLine: 'Starting Sandbox demo-aaaaaa…',
      buildingLine: 'Building image…',
      retry: false,
    });
    expect(draftSandboxView({ ...STATUS, state: 'live' })).toEqual({
      tone: 'live',
      statusLine: 'Sandbox demo-aaaaaa is Live — links on send.',
      buildingLine: null,
      retry: false,
    });
    expect(draftSandboxView({ ...STATUS, state: 'failed', error: 'image build failed' })).toEqual({
      tone: 'failed',
      statusLine: 'Start failed: image build failed',
      buildingLine: null,
      retry: true,
    });
    expect(draftSandboxView({ ...STATUS, state: 'failed', error: null }).statusLine).toBe(
      'Start failed: The Sandbox could not be started.',
    );
  });
});

function observation(name: string, state: 'live' | 'not-ready' | 'stopped' = 'live') {
  const container: InspectedContainer = {
    id: `id-${name}`,
    containerName: `kde-sandbox-${name}`,
    podmanState: state === 'stopped' ? 'exited' : 'running',
    labels: {
      'org.kde.sandbox.managed-by': 'nope',
      'org.kde-sandbox.managed-by': 'kde-harness',
      'org.kde-sandbox.sandbox-name': name,
      'org.kde-sandbox.repo': '/home/tester/demo',
      'org.kde-sandbox.outbox': `/home/tester/.cache/kde-sandbox/${name}/out`,
    },
    mounts: { '/work': '/home/tester/demo' },
    createdAt: '2026-12-27T10:00:00.000Z',
  };
  return {
    name,
    state,
    podmanState: container.podmanState,
    containerId: container.id,
    nestedReady: state === 'live',
    repoMount: '/home/tester/demo',
    outbox: `/home/tester/.cache/kde-sandbox/${name}/out`,
    size: '1280x800',
    createdAt: '2026-12-27T10:00:00.000Z',
    runtimeStateDir: `/run/user/1000/kde-sandbox/${name}`,
  } as const;
}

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

function fakeAttachments() {
  const sandboxNames = new Map<string, string>();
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

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

const DIRECTORY = '/home/tester/demo';

function createDraftHarness(
  options: {
    readonly snapshot?: SandboxSnapshot;
    readonly dirExists?: boolean;
    readonly harnessPath?: string | null;
  } = {},
) {
  const attachments = fakeAttachments();
  const timers = fakeTimers();
  const children: FakeChild[] = [];
  const spawns: { readonly args: readonly string[] }[] = [];
  const state = { snapshot: options.snapshot ?? snapshotWith([]) };
  let notifications = 0;
  const coordinator = createSandboxCoordinator({
    attachmentStore: attachments.store,
    sessions: () => null,
    currentSnapshot: () => state.snapshot,
    refreshInventory: () => Promise.resolve(state.snapshot),
    notifyChanged: () => {
      notifications += 1;
    },
    harnessPath: () => (options.harnessPath === undefined ? HARNESS : options.harnessPath),
    spawn: (_command, args) => {
      const child = new FakeChild();
      children.push(child);
      spawns.push({ args });
      return child;
    },
    timers: timers.timers,
    environment: ENV,
    dirExists: () => options.dirExists ?? true,
    random: () => 0,
  });
  return {
    coordinator,
    attachments,
    state,
    children,
    spawns,
    timers,
    notifications: () => notifications,
  };
}

describe('Draft Sandbox pending attachments', () => {
  it('starts immediately under an auto-generated name without persisting an attachment', () => {
    const harness = createDraftHarness();
    const result = harness.coordinator.startDraftSandbox({
      draftId: 'draft-1',
      workingDirectory: DIRECTORY,
    });
    expect(result).toEqual({ ok: true, sandboxName: 'demo-aaaaaa' });
    expect(harness.spawns[0]?.args).toEqual([
      'start',
      '--name',
      'demo-aaaaaa',
      '--repo',
      DIRECTORY,
    ]);
    expect(harness.attachments.store.getAttachments()).toEqual({ sessions: {} });
    expect(harness.attachments.store.getSandboxName('draft-1')).toBeNull();
    expect(harness.coordinator.attachments()).toEqual([]);
    expect(harness.coordinator.operations()).toEqual([]);
    expect(harness.coordinator.draftSandboxes()).toEqual([
      {
        draftId: 'draft-1',
        workingDirectory: DIRECTORY,
        sandboxName: 'demo-aaaaaa',
        state: 'starting',
        building: false,
        error: null,
      },
    ]);
  });

  it('advances to Building image… on the Harness build notice', () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.children[0]?.emit(
      'Building image localhost/kde-sandbox:43 from Containerfile (first start)...\n',
    );
    expect(harness.coordinator.draftSandboxes()[0]).toMatchObject({
      state: 'starting',
      building: true,
    });
    expect(harness.timers.delays()).toEqual([15 * 60_000]);
  });

  it('projects Live once the start succeeds and inventory sees the Sandbox', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.state.snapshot = snapshotWith([observation('demo-aaaaaa', 'live')]);
    harness.children[0]?.exit(0);
    await flushMicrotasks();
    expect(harness.coordinator.draftSandboxes()).toEqual([
      {
        draftId: 'draft-1',
        workingDirectory: DIRECTORY,
        sandboxName: 'demo-aaaaaa',
        state: 'live',
        building: false,
        error: null,
      },
    ]);
    expect(harness.attachments.store.getAttachments()).toEqual({ sessions: {} });
  });

  it('keeps the pending Sandbox Attachment and surfaces Start failed with the Harness error', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.children[0]?.emit('cannot create directory /dev/dri: no such device\n');
    harness.children[0]?.exit(2);
    await flushMicrotasks();
    expect(harness.coordinator.draftSandboxes()).toEqual([
      {
        draftId: 'draft-1',
        workingDirectory: DIRECTORY,
        sandboxName: 'demo-aaaaaa',
        state: 'failed',
        building: false,
        error: 'cannot create directory /dev/dri: no such device',
      },
    ]);
    expect(harness.attachments.store.getAttachments()).toEqual({ sessions: {} });
  });

  it('retries the same Sandbox Name after a failed start', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.children[0]?.emit('boom\n');
    harness.children[0]?.exit(1);
    await flushMicrotasks();
    expect(harness.coordinator.retryDraftSandbox('draft-1')).toEqual({
      ok: true,
      sandboxName: 'demo-aaaaaa',
    });
    expect(harness.spawns[1]?.args).toContain('demo-aaaaaa');
    expect(harness.coordinator.draftSandboxes()[0]).toMatchObject({
      state: 'starting',
      error: null,
    });
    expect(harness.coordinator.retryDraftSandbox('missing')).toEqual({
      ok: false,
      error: 'No Draft Sandbox is waiting to start.',
    });
  });

  it('rejects start in pre-flight without creating a pending Sandbox Attachment', () => {
    const cases: {
      readonly name: string;
      readonly harness: ReturnType<typeof createDraftHarness>;
      readonly error: string;
    }[] = [
      {
        name: 'harness missing',
        harness: createDraftHarness({ harnessPath: null }),
        error: SANDBOX_HARNESS_UNAVAILABLE_REASON,
      },
      {
        name: 'podman missing',
        harness: createDraftHarness({
          snapshot: snapshotWith([], {
            inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
          }),
        }),
        error: 'Podman is not installed.',
      },
      {
        name: 'drm missing',
        harness: createDraftHarness({
          snapshot: snapshotWith([], {
            drmAvailable: false,
            drmReason: SANDBOX_DRM_MISSING_REASON,
          }),
        }),
        error: SANDBOX_DRM_MISSING_REASON,
      },
      {
        name: 'repo mount missing',
        harness: createDraftHarness({ dirExists: false }),
        error: `Repo Mount ${DIRECTORY} is not a directory.`,
      },
    ];
    for (const testCase of cases) {
      expect(
        testCase.harness.coordinator.startDraftSandbox({
          draftId: 'draft-1',
          workingDirectory: DIRECTORY,
        }),
        testCase.name,
      ).toEqual({ ok: false, error: testCase.error });
      expect(testCase.harness.spawns, testCase.name).toEqual([]);
      expect(testCase.harness.coordinator.draftSandboxes(), testCase.name).toEqual([]);
    }
    const missingDirectory = createDraftHarness();
    expect(
      missingDirectory.coordinator.startDraftSandbox({
        draftId: 'draft-1',
        workingDirectory: null,
      }),
    ).toEqual({ ok: false, error: 'The Working Directory is missing.' });
    expect(missingDirectory.spawns).toEqual([]);
  });

  it('drops the pending Sandbox Attachment on toggle-off and leaves an in-flight start to finish Unlinked', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    expect(harness.coordinator.dropDraftSandbox('draft-1')).toBe(true);
    expect(harness.coordinator.dropDraftSandbox('draft-1')).toBe(false);
    expect(harness.children[0]?.killed).toBe(false);
    expect(harness.coordinator.draftSandboxes()).toEqual([]);
    // Detached starts must have no timeout left and ignore later build notices.
    expect(harness.timers.delays()).toEqual([]);
    harness.children[0]?.emit(
      'Building image localhost/kde-sandbox:43 from Containerfile (first start)...\n',
    );
    expect(harness.timers.delays()).toEqual([]);
    harness.children[0]?.emit('late failure\n');
    harness.children[0]?.exit(1);
    await flushMicrotasks();
    expect(harness.children[0]?.killed).toBe(false);
    expect(harness.coordinator.draftSandboxes()).toEqual([]);
    expect(harness.coordinator.operations()).toEqual([]);
    expect(harness.attachments.store.getAttachments()).toEqual({ sessions: {} });
  });

  it('leaves a dropped Live Sandbox Unlinked and allocates a new name on opting in again', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.state.snapshot = snapshotWith([observation('demo-aaaaaa', 'live')]);
    harness.children[0]?.exit(0);
    await flushMicrotasks();
    harness.coordinator.dropDraftSandbox('draft-1');
    harness.state.snapshot = snapshotWith([observation('demo-aaaaaa', 'live')]);
    const second = harness.coordinator.startDraftSandbox({
      draftId: 'draft-1',
      workingDirectory: DIRECTORY,
    });
    expect(second).toEqual({ ok: true, sandboxName: 'demo-aaaaab' });
    const rows = projectSandboxRows({
      ...snapshotWith([observation('demo-aaaaaa', 'live')]),
      attachments: harness.coordinator.attachments(),
      draftSandboxes: harness.coordinator.draftSandboxes(),
    });
    expect(rows.find((row) => row.name === 'demo-aaaaaa')?.sessionId).toBeNull();
  });

  it('drops a stale pending Sandbox Attachment when a new Draft opts in', () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.coordinator.startDraftSandbox({ draftId: 'draft-2', workingDirectory: DIRECTORY });
    expect(harness.coordinator.draftSandboxes().map((status) => status.draftId)).toEqual([
      'draft-2',
    ]);
    expect(harness.children[0]?.killed).toBe(false);
  });

  it('promotes a pending Sandbox Attachment atomically to a Session id, moving in-flight operations with it', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    expect(harness.coordinator.promoteDraftSandbox('draft-1', 's1')).toBe(true);
    expect(harness.coordinator.draftSandboxes()).toEqual([]);
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
    expect(harness.coordinator.operations()).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'starting', error: null },
    ]);
    harness.children[0]?.emit('boom\n');
    harness.children[0]?.exit(1);
    await flushMicrotasks();
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
    expect(harness.coordinator.operations()).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'failed', error: 'boom' },
    ]);
    expect(harness.coordinator.promoteDraftSandbox('draft-1', 's2')).toBe(false);
  });

  it('promotes a failed pending Sandbox Attachment and keeps the attachment', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.children[0]?.emit('boom\n');
    harness.children[0]?.exit(1);
    await flushMicrotasks();
    expect(harness.coordinator.promoteDraftSandbox('draft-1', 's1')).toBe(true);
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
    expect(harness.coordinator.operations()).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'failed', error: 'boom' },
    ]);
    expect(harness.coordinator.draftSandboxes()).toEqual([]);
  });

  it('promotes a Live pending Sandbox Attachment without creating an operation', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.state.snapshot = snapshotWith([observation('demo-aaaaaa', 'live')]);
    harness.children[0]?.exit(0);
    await flushMicrotasks();
    expect(harness.coordinator.promoteDraftSandbox('draft-1', 's1')).toBe(true);
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
    expect(harness.coordinator.operations()).toEqual([]);
  });

  it('transitions to Start failed when the start exits 0 but never becomes Live', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.state.snapshot = snapshotWith([observation('demo-aaaaaa', 'not-ready')]);
    harness.children[0]?.exit(0);
    await flushMicrotasks();
    expect(harness.coordinator.draftSandboxes()).toEqual([
      {
        draftId: 'draft-1',
        workingDirectory: DIRECTORY,
        sandboxName: 'demo-aaaaaa',
        state: 'failed',
        building: false,
        error: 'Sandbox demo-aaaaaa is Not ready.',
      },
    ]);
    expect(harness.coordinator.retryDraftSandbox('draft-1')).toEqual({
      ok: true,
      sandboxName: 'demo-aaaaaa',
    });

    const missing = createDraftHarness();
    missing.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    missing.children[0]?.exit(0);
    await flushMicrotasks();
    expect(missing.coordinator.draftSandboxes()[0]).toMatchObject({
      state: 'failed',
      error: 'Sandbox demo-aaaaaa was not found after start.',
    });
  });

  it('leaves an in-flight start untimed and unkilled after drop, including on build notice', async () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    expect(harness.timers.delays()).toEqual([90_000]);
    harness.coordinator.dropDraftSandbox('draft-1');
    expect(harness.timers.delays()).toEqual([]);
    harness.children[0]?.emit(
      'Building image localhost/kde-sandbox:43 from Containerfile (first start)...\n',
    );
    expect(harness.timers.delays()).toEqual([]);
    harness.children[0]?.exit(0);
    await flushMicrotasks();
    expect(harness.children[0]?.killed).toBe(false);
    expect(harness.coordinator.draftSandboxes()).toEqual([]);
  });

  it('drops pending Sandbox Attachments on dispose without stopping or killing and detaches children', () => {
    const harness = createDraftHarness();
    harness.coordinator.startDraftSandbox({ draftId: 'draft-1', workingDirectory: DIRECTORY });
    harness.coordinator.dispose();
    expect(harness.children[0]?.killed).toBe(false);
    expect(harness.children[0]?.detached).toBe(true);
    expect(harness.timers.delays()).toEqual([]);
    expect(harness.coordinator.draftSandboxes()).toEqual([]);
    expect(harness.attachments.store.getAttachments()).toEqual({ sessions: {} });
  });
});

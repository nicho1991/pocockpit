import { describe, expect, it } from 'vitest';

import {
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_MANAGED_BY_LABEL,
  SANDBOX_MANAGED_BY_VALUE,
  SANDBOX_MIN_RUNTIME_FREE_BYTES,
  observeSandbox,
  projectSandboxRows,
} from '../src/shared/sandbox';
import type { InspectedContainer, SandboxSnapshot } from '../src/shared/sandbox';
import {
  checkSandboxPreflight,
  encodeSandboxSuffix,
  generateSandboxName,
  isSandboxBuildNotice,
  sandboxWorkingDirectorySlug,
  sandboxStartArgs,
  sandboxStartTimeoutMs,
} from '../src/shared/sandbox-start';
import { resolveExecutablePath } from '../src/main/executable-path';
import { createSandboxCoordinator } from '../src/main/sandbox-start';
import type { SandboxChild, SandboxStartSession } from '../src/main/sandbox-start';
import type { AttachmentStore } from '../src/main/attachment-store';

const ENV = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };
const HARNESS = '/repo/tools/kde-sandbox/kde-harness';

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
}

describe('Sandbox Name generation', () => {
  it('builds the slug from the Working Directory basename', () => {
    expect(sandboxWorkingDirectorySlug('/home/tester/My Project!!')).toBe('my-project');
    expect(sandboxWorkingDirectorySlug('/home/tester/pocockpit')).toBe('pocockpit');
    expect(sandboxWorkingDirectorySlug('/home/tester/---')).toBe('sandbox');
    expect(sandboxWorkingDirectorySlug('/')).toBe('sandbox');
    expect(sandboxWorkingDirectorySlug('/home/tester/UPPER_case.dir')).toBe('upper-case-dir');
  });

  it('appends a 6-character random suffix and validates the whole name', () => {
    const name = generateSandboxName('/home/tester/demo', [], () => 0);
    expect(name).toBe('demo-aaaaaa');
    expect(name).toMatch(/^[a-z0-9][a-z0-9-]*$/u);
    expect(encodeSandboxSuffix(1)).toBe('aaaaab');
    expect(encodeSandboxSuffix(0)).toHaveLength(6);
    const random = generateSandboxName('/home/tester/demo', [], () => 0.5);
    expect(random).toMatch(/^demo-[a-z0-9]{6}$/u);
  });

  it('skips names already taken by inventory or existing Sandbox Attachments', () => {
    const name = generateSandboxName('/home/tester/demo', ['demo-aaaaaa', 'demo-aaaaab'], () => 0);
    expect(name).toBe('demo-aaaaac');
  });

  it('derives the sandbox-harness start arguments and timeout windows', () => {
    expect(sandboxStartArgs('demo-aaaaaa', '/home/tester/demo')).toEqual([
      'start',
      '--name',
      'demo-aaaaaa',
      '--repo',
      '/home/tester/demo',
    ]);
    expect(sandboxStartArgs('demo-aaaaaa', '/home/tester/demo').join(' ')).not.toContain('--out');
    expect(sandboxStartArgs('demo-aaaaaa', '/home/tester/demo').join(' ')).not.toContain('--size');
    expect(sandboxStartTimeoutMs(false)).toBe(90_000);
    expect(sandboxStartTimeoutMs(true)).toBe(15 * 60_000);
  });

  it('recognises the Harness image-build notice', () => {
    expect(
      isSandboxBuildNotice(
        'Building image localhost/kde-sandbox:43 from Containerfile (first start...)',
      ),
    ).toBe(true);
    expect(isSandboxBuildNotice('Creating container kde-sandbox-demo')).toBe(false);
  });

  it('resolves the Harness tool from candidate paths', () => {
    expect(resolveExecutablePath(['/missing', HARNESS], (path) => path === HARNESS)).toBe(HARNESS);
    expect(resolveExecutablePath(['/missing'], () => false)).toBeNull();
  });
});

describe('Sandbox start pre-flight', () => {
  const ready = {
    harnessAvailable: true,
    podmanAvailable: true,
    podmanReason: null,
    drmAvailable: true,
    drmReason: null,
    repoMount: '/home/tester/demo',
    repoMountIsDirectory: true,
  };

  it('accepts a ready host', () => {
    expect(checkSandboxPreflight(ready)).toEqual({ ok: true, reason: null });
  });

  it('rejects each blocking condition with a concrete reason', () => {
    expect(checkSandboxPreflight({ ...ready, harnessAvailable: false })).toEqual({
      ok: false,
      reason: 'Harness is not reachable',
    });
    expect(
      checkSandboxPreflight({
        ...ready,
        podmanAvailable: false,
        podmanReason: 'Podman is not installed.',
      }),
    ).toEqual({ ok: false, reason: 'Podman is not installed.' });
    expect(
      checkSandboxPreflight({
        ...ready,
        drmAvailable: false,
        drmReason: SANDBOX_DRM_MISSING_REASON,
      }),
    ).toEqual({ ok: false, reason: SANDBOX_DRM_MISSING_REASON });
    expect(checkSandboxPreflight({ ...ready, repoMount: null })).toEqual({
      ok: false,
      reason: 'The Working Directory is missing.',
    });
    expect(checkSandboxPreflight({ ...ready, repoMountIsDirectory: false })).toEqual({
      ok: false,
      reason: 'Repo Mount /home/tester/demo is not a directory.',
    });
  });

  it('rejects a nearly full $XDG_RUNTIME_DIR with an actionable reason', () => {
    expect(
      checkSandboxPreflight({ ...ready, runtimeFreeBytes: SANDBOX_MIN_RUNTIME_FREE_BYTES }),
    ).toEqual({ ok: true, reason: null });
    const low = checkSandboxPreflight({ ...ready, runtimeFreeBytes: 1024 * 1024 });
    expect(low.ok).toBe(false);
    if (!low.ok) {
      expect(low.reason).toContain('$XDG_RUNTIME_DIR has only 1.0 MiB free');
      expect(low.reason).toContain('Stop stale Sandboxes');
    }
  });
});

function observation(name: string, state: 'live' | 'not-ready' | 'stopped' = 'live') {
  const container: InspectedContainer = {
    id: 'abc123',
    containerName: `kde-sandbox-${name}`,
    podmanState: state === 'stopped' ? 'exited' : 'running',
    labels: {
      [SANDBOX_MANAGED_BY_LABEL]: SANDBOX_MANAGED_BY_VALUE,
      'org.kde.sandbox-name': name,
      'org.kde-sandbox.sandbox-name': name,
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

interface Harness {
  readonly coordinator: ReturnType<typeof createSandboxCoordinator>;
  readonly state: { snapshot: SandboxSnapshot };
  readonly children: FakeChild[];
  readonly spawns: {
    readonly command: string;
    readonly args: readonly string[];
    readonly env: NodeJS.ProcessEnv;
    readonly attachedAtSpawn: string | null;
  }[];
  readonly timers: ReturnType<typeof fakeTimers>;
  readonly attachments: ReturnType<typeof fakeAttachments>;
  readonly session: SandboxStartSession;
  setSnapshot(snapshot: SandboxSnapshot): void;
}

function createHarness(overrides: { snapshot?: SandboxSnapshot; running?: boolean } = {}): Harness {
  const attachments = fakeAttachments();
  const timers = fakeTimers();
  const children: FakeChild[] = [];
  const spawns: Harness['spawns'] = [];
  const session: SandboxStartSession = {
    id: 's1',
    title: 'First session',
    workingDirectory: '/home/tester/demo',
    running: overrides.running ?? true,
  };
  const state = { snapshot: overrides.snapshot ?? snapshotWith([]) };
  const coordinator = createSandboxCoordinator({
    attachmentStore: attachments.store,
    sessions: (sessionId) => (sessionId === session.id ? session : null),
    currentSnapshot: () => state.snapshot,
    refreshInventory: () => Promise.resolve(state.snapshot),
    notifyChanged: () => undefined,
    harnessPath: () => HARNESS,
    spawn: (command, args, env) => {
      const child = new FakeChild();
      children.push(child);
      spawns.push({
        command,
        args,
        env,
        attachedAtSpawn: attachments.store.getSandboxName(session.id),
      });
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
    session,
    setSnapshot(snapshot: SandboxSnapshot) {
      state.snapshot = snapshot;
    },
  };
}

describe('Sandbox start orchestration', () => {
  it('persists the Sandbox Attachment before launching the Harness', async () => {
    const harness = createHarness();
    const result = await harness.coordinator.startSandbox('s1');

    expect(result).toEqual({ ok: true, sandboxName: 'demo-aaaaaa' });
    expect(harness.spawns).toHaveLength(1);
    expect(harness.spawns[0]?.attachedAtSpawn).toBe('demo-aaaaaa');
    expect(harness.spawns[0]?.command).toBe(HARNESS);
    expect(harness.spawns[0]?.args).toEqual([
      'start',
      '--name',
      'demo-aaaaaa',
      '--repo',
      '/home/tester/demo',
    ]);
    expect(harness.spawns[0]?.env['XDG_RUNTIME_DIR']).toBe('/run/user/1000');
    expect(harness.spawns[0]?.env['HOME']).toBe('/home/tester');
    expect(harness.spawns[0]?.env['KDE_SANDBOX_OWNER']).toBe('pocockpit');
    expect(harness.coordinator.attachments()).toEqual([
      {
        sandboxName: 'demo-aaaaaa',
        sessionId: 's1',
        sessionTitle: 'First session',
        sessionRunning: true,
      },
    ]);
    expect(harness.coordinator.operations()).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'starting', error: null },
    ]);
    expect(harness.timers.delays()).toEqual([90_000]);
  });

  it('never stores process state in the Sandbox Attachment', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    const attachments = harness.attachments.store.getAttachments();
    expect(Object.keys(attachments.sessions)).toEqual(['s1']);
    expect(Object.keys(attachments.sessions['s1'] ?? {})).toEqual(['artifacts', 'sandboxName']);
  });

  it('moves to Building image… and extends the timeout once the notice appears', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    harness.children[0]?.emit(
      'Building image localhost/kde-sandbox:43 from Containerfile (first start; this may take a few minutes)...\n',
    );
    expect(harness.coordinator.operations()[0]?.phase).toBe('building');
    expect(harness.timers.delays()).toEqual([15 * 60_000]);
  });

  it('disables repeat Start while a start is in flight', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    const second = await harness.coordinator.startSandbox('s1');
    expect(second).toEqual({ ok: false, error: 'A Sandbox start is already in progress.' });
    expect(harness.children).toHaveLength(1);
  });

  it('refuses to start for a non-running Session', async () => {
    const harness = createHarness({ running: false });
    expect(await harness.coordinator.startSandbox('s1')).toEqual({
      ok: false,
      error: 'That Session is not Running.',
    });
    expect(harness.attachments.sandboxNames.size).toBe(0);
    expect(harness.children).toHaveLength(0);
  });

  it('rejects in pre-flight before creating any attachment', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([], { drmAvailable: false, drmReason: SANDBOX_DRM_MISSING_REASON }),
    });
    const result = await harness.coordinator.startSandbox('s1');
    expect(result).toEqual({ ok: false, error: SANDBOX_DRM_MISSING_REASON });
    expect(harness.attachments.sandboxNames.size).toBe(0);
    expect(harness.children).toHaveLength(0);
    expect(harness.coordinator.operations()).toEqual([]);
    expect(harness.attachments.store.getSandboxName('s1')).toBeNull();
  });

  it('rejects in pre-flight when $XDG_RUNTIME_DIR has too little free space', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([], { runtimeFreeBytes: 1024 * 1024 }),
    });
    const result = await harness.coordinator.startSandbox('s1');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('$XDG_RUNTIME_DIR has only 1.0 MiB free');
    }
    expect(harness.attachments.sandboxNames.size).toBe(0);
    expect(harness.children).toHaveLength(0);
  });

  it('keeps an existing Sandbox Attachment when Retry fails pre-flight', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([], {
        inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
      }),
    });
    harness.attachments.sandboxNames.set('s1', 'demo-aaaaaa');
    const result = await harness.coordinator.startSandbox('s1');
    expect(result).toEqual({ ok: false, error: 'Podman is not installed.' });
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
    expect(harness.coordinator.operations()).toEqual([
      {
        sandboxName: 'demo-aaaaaa',
        sessionId: 's1',
        phase: 'failed',
        error: 'Podman is not installed.',
      },
    ]);
  });

  it('rejects a missing Repo Mount directory in pre-flight', async () => {
    const missing = createSandboxCoordinator({
      attachmentStore: fakeAttachments().store,
      sessions: (sessionId) =>
        sessionId === 's1'
          ? { id: 's1', title: 'One', workingDirectory: '/home/tester/gone', running: true }
          : null,
      currentSnapshot: () => snapshotWith([]),
      refreshInventory: () => Promise.resolve(snapshotWith([])),
      notifyChanged: () => undefined,
      harnessPath: () => HARNESS,
      spawn: () => new FakeChild(),
      timers: fakeTimers().timers,
      environment: ENV,
      dirExists: () => false,
    });
    expect(await missing.startSandbox('s1')).toEqual({
      ok: false,
      error: 'Repo Mount /home/tester/gone is not a directory.',
    });
  });

  it('reuses the attached Sandbox Name when starting a stopped or missing Sandbox', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([observation('demo-aaaaaa', 'stopped')]),
    });
    harness.attachments.sandboxNames.set('s1', 'demo-aaaaaa');
    const result = await harness.coordinator.startSandbox('s1');
    expect(result).toEqual({ ok: true, sandboxName: 'demo-aaaaaa' });
    expect(harness.spawns[0]?.args).toContain('demo-aaaaaa');
  });

  it('avoids collisions with observed inventory and existing Sandbox Attachments', async () => {
    const harness = createHarness({
      snapshot: snapshotWith([observation('demo-aaaaaa', 'stopped')]),
    });
    harness.attachments.sandboxNames.set('s2', 'demo-aaaaab');
    const result = await harness.coordinator.startSandbox('s1');
    expect(result).toEqual({ ok: true, sandboxName: 'demo-aaaaac' });
  });

  it('adopts a Live Sandbox when the start times out', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    harness.setSnapshot(snapshotWith([observation('demo-aaaaaa', 'live')]));
    harness.timers.fire();
    await Promise.resolve();
    expect(harness.children[0]?.killed).toBe(true);
    expect(harness.coordinator.operations()).toEqual([]);
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
  });

  it('records Start failed on a timeout that never becomes Live and keeps the Sandbox Attachment', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    harness.timers.fire();
    await Promise.resolve();
    expect(harness.children[0]?.killed).toBe(true);
    expect(harness.coordinator.operations()).toEqual([
      {
        sandboxName: 'demo-aaaaaa',
        sessionId: 's1',
        phase: 'failed',
        error: 'The Sandbox start timed out.',
      },
    ]);
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
  });

  it('clears the start operation only after the re-inspection resolves', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    harness.children[0]?.exit(0);
    expect(harness.coordinator.operations()).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: 's1', phase: 'starting', error: null },
    ]);
    await flushMicrotasks();
    expect(harness.coordinator.operations()).toEqual([]);
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
  });

  it('surfaces the Harness error text and keeps the Sandbox Attachment when the start fails', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    harness.children[0]?.emit('cannot create directory /dev/dri: no such device\n');
    harness.children[0]?.exit(2);
    const operations = harness.coordinator.operations();
    expect(operations).toEqual([
      {
        sandboxName: 'demo-aaaaaa',
        sessionId: 's1',
        phase: 'failed',
        error: 'cannot create directory /dev/dri: no such device',
      },
    ]);
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
    expect(harness.timers.delays()).toEqual([]);
  });

  it('projects the failed start onto the row with a Retry start action', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    harness.children[0]?.emit('image build failed\n');
    harness.children[0]?.exit(1);
    const snapshot: SandboxSnapshot = {
      ...snapshotWith([]),
      attachments: harness.coordinator.attachments(),
      operations: harness.coordinator.operations(),
    };
    const rows = projectSandboxRows(snapshot);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('failed');
    expect(rows[0]?.error).toBe('image build failed');
    expect(rows[0]?.sessionTitle).toBe('First session');
  });

  it('reconciles stale app-owned and legacy Sandboxes on startup without unlinking', async () => {
    const legacy = observation('demo-aaaaaa', 'live');
    const owned: typeof legacy = { ...observation('owned-cccc', 'live'), owner: 'pocockpit' };
    const manual: typeof legacy = { ...observation('keep-bbbb', 'live'), owner: 'manual' };
    const harness = createHarness({ snapshot: snapshotWith([legacy, owned, manual]) });
    harness.attachments.sandboxNames.set('s1', 'demo-aaaaaa');

    const pending = harness.coordinator.reconcileStaleSandboxes();
    await flushMicrotasks();
    expect(harness.spawns.map((spawn) => spawn.args)).toEqual([
      ['stop', '--name', 'demo-aaaaaa'],
      ['stop', '--name', 'owned-cccc'],
    ]);
    harness.setSnapshot(snapshotWith([manual]));
    harness.children[0]?.exit(0);
    harness.children[1]?.exit(0);
    await pending;
    expect(harness.attachments.store.getSandboxName('s1')).toBe('demo-aaaaaa');
  });

  it('stops owned Sandboxes on shutdown while leaving manual ones alone', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    const manual: ReturnType<typeof observation> = {
      ...observation('manual-bbb', 'live'),
      owner: 'manual',
    };
    const owned: ReturnType<typeof observation> = {
      ...observation('owned-ddd', 'live'),
      owner: 'pocockpit',
    };
    harness.setSnapshot(snapshotWith([manual, owned]));

    const pending = harness.coordinator.stopOwnedSandboxes();
    await flushMicrotasks();
    expect(harness.spawns.map((spawn) => spawn.args)).toEqual([
      ['start', '--name', 'demo-aaaaaa', '--repo', '/home/tester/demo'],
      ['stop', '--name', 'demo-aaaaaa'],
      ['stop', '--name', 'owned-ddd'],
    ]);
    expect(harness.children[0]?.killed).toBe(true);
    harness.children[1]?.exit(0);
    harness.children[2]?.exit(0);
    await pending;
  });

  it('bounds the shutdown stop wait when a Harness stop child hangs', async () => {
    const harness = createHarness({ snapshot: snapshotWith([observation('demo-aaaaaa')]) });
    const pending = harness.coordinator.stopOwnedSandboxes();
    await flushMicrotasks();
    harness.timers.fire();
    await expect(pending).resolves.toBeUndefined();
    expect(harness.children[0]?.killed).toBe(true);
  });

  it('leaves in-flight children running, detaches them and drops operations on dispose', async () => {
    const harness = createHarness();
    await harness.coordinator.startSandbox('s1');
    harness.coordinator.dispose();
    expect(harness.children[0]?.killed).toBe(false);
    expect(harness.children[0]?.detached).toBe(true);
    expect(harness.timers.delays()).toEqual([]);
    expect(harness.coordinator.operations()).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';

import type { AttachmentStore } from '../src/main/attachment-store';
import { createSandboxObserver } from '../src/main/sandbox-observation';
import type { PodmanRunner, SandboxObserver } from '../src/main/sandbox-observation';
import { createSandboxCoordinator } from '../src/main/sandbox-start';
import type { SandboxChild } from '../src/main/sandbox-start';
import {
  EMPTY_SANDBOX_SNAPSHOT,
  SANDBOX_MANAGED_BY_LABEL,
  SANDBOX_MANAGED_BY_VALUE,
} from '../src/shared/sandbox';
import type { SandboxEnvironment } from '../src/shared/sandbox';

const ENV: SandboxEnvironment = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };
const HARNESS = '/repo/tools/kde-sandbox/kde-harness';

interface ContainerRecord {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly state: string;
  readonly repo?: string;
  readonly outbox?: string;
}

function inspectJson(container: ContainerRecord): unknown {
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
    Created: '2026-12-27 10:00:00 +0000',
  };
}

function fakePodman(containers: () => readonly ContainerRecord[]): {
  runner: PodmanRunner;
  files: Map<string, string>;
} {
  const files = new Map<string, string>();
  const runner: PodmanRunner = (args) => {
    if (args[0] === 'ps') {
      return Promise.resolve({
        ok: true,
        stdout: containers()
          .map((container) => container.name)
          .join('\n'),
        stderr: '',
        missing: false,
      });
    }
    return Promise.resolve({
      ok: true,
      stdout: JSON.stringify(containers().map(inspectJson)),
      stderr: '',
      missing: false,
    });
  };
  return { runner, files };
}

function fakeAttachmentStore(): { store: AttachmentStore; sandboxNames: Map<string, string> } {
  const sandboxNames = new Map<string, string>();
  const store: AttachmentStore = {
    getAttachments: () =>
      sandboxNames.size === 0
        ? { sessions: {} }
        : {
            sessions: Object.fromEntries(
              [...sandboxNames.entries()].map(([sessionId, sandboxName]) => [
                sessionId,
                { artifacts: [], sandboxName },
              ]),
            ),
          },
    getArtifacts: () => [],
    getArtifactSnapshot: () => ({ sessions: {} }),
    getSandboxName: (sessionId) => sandboxNames.get(sessionId) ?? null,
    publishArtifact: () => [],
    attachSandbox: (sessionId, sandboxName) => {
      sandboxNames.set(sessionId, sandboxName);
      return true;
    },
    detachSandbox: (sessionId) => sandboxNames.delete(sessionId),
    flush: () => Promise.resolve(),
  };
  return { store, sandboxNames };
}

class FakeChild implements SandboxChild {
  private exitListener: ((code: number | null) => void) | null = null;

  onOutput(): void {
    return;
  }

  onExit(listener: (code: number | null) => void): void {
    this.exitListener = listener;
  }

  emitExit(code: number | null): void {
    this.exitListener?.(code);
  }

  kill(): void {
    return;
  }
}

interface Wiring {
  readonly observer: SandboxObserver;
  readonly coordinator: ReturnType<typeof createSandboxCoordinator>;
  readonly attachments: ReturnType<typeof fakeAttachmentStore>;
  readonly children: FakeChild[];
  readonly files: Map<string, string>;
}

function createWiring(containers: () => readonly ContainerRecord[]): Wiring {
  const { runner, files } = fakePodman(containers);
  const attachments = fakeAttachmentStore();
  const children: FakeChild[] = [];
  let observer: SandboxObserver | null = null;
  const coordinator = createSandboxCoordinator({
    attachmentStore: attachments.store,
    sessions: (sessionId) =>
      sessionId === 's1'
        ? { id: 's1', title: 'One', workingDirectory: '/home/tester/demo', running: true }
        : null,
    currentSnapshot: () => observer?.getSnapshot() ?? EMPTY_SANDBOX_SNAPSHOT,
    refreshInventory: () =>
      observer === null ? Promise.resolve(EMPTY_SANDBOX_SNAPSHOT) : observer.refresh(),
    notifyChanged: () => undefined,
    harnessPath: () => HARNESS,
    spawn: () => {
      const child = new FakeChild();
      children.push(child);
      return child;
    },
    timers: { setTimeout: () => 1, clearTimeout: () => undefined },
    environment: ENV,
    dirExists: () => true,
    random: () => 0,
  });
  observer = createSandboxObserver({
    env: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
    home: '/home/tester',
    runPodman: runner,
    readTextFile: (path) => Promise.resolve(files.get(path) ?? null),
    renderNodePresent: () => true,
    now: () => '2026-12-27T10:00:00.000Z',
    attachments: () => coordinator.attachments(),
    operations: (inventory) => coordinator.operations(inventory),
    draftSandboxes: () => coordinator.draftSandboxes(),
    harnessAvailable: () => true,
  });
  return { observer, coordinator, attachments, children, files };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe('Sandbox observer and coordinator wiring', () => {
  it('builds snapshots with the real composition without recursing', async () => {
    const containers: ContainerRecord[] = [
      {
        id: 'live-id',
        name: 'kde-sandbox-live-one',
        slug: 'live-one',
        state: 'running',
        repo: '/home/tester/project',
        outbox: '/home/tester/.cache/kde-sandbox/live-one/out',
      },
    ];
    const wiring = createWiring(() => containers);
    wiring.files.set(
      '/run/user/1000/kde-sandbox/live-one/nested-ready.json',
      JSON.stringify({ ready: true }),
    );

    expect(() => wiring.observer.getSnapshot()).not.toThrow();
    const snapshot = await wiring.observer.refresh();
    expect(snapshot.inventory.available).toBe(true);
    if (!snapshot.inventory.available) {
      return;
    }
    expect(snapshot.inventory.sandboxes.map((sandbox) => [sandbox.name, sandbox.state])).toEqual([
      ['live-one', 'live'],
    ]);
    expect(snapshot.operations).toEqual([]);
    expect(() => wiring.observer.getSnapshot()).not.toThrow();
  });

  it('prunes a failed start operation when refreshed inventory reports the Sandbox live', async () => {
    const containers: ContainerRecord[] = [];
    const wiring = createWiring(() => containers);
    await wiring.observer.refresh();

    const result = await wiring.coordinator.startSandbox('s1');
    expect(result).toEqual({ ok: true, sandboxName: 'demo-aaaaaa' });
    wiring.children[0]?.emitExit(1);
    await settle();

    const failed = wiring.observer.getSnapshot();
    expect(failed.operations).toEqual([
      {
        sandboxName: 'demo-aaaaaa',
        sessionId: 's1',
        phase: 'failed',
        error: 'The Harness exited with code 1.',
      },
    ]);

    containers.push({
      id: 'demo-id',
      name: 'kde-sandbox-demo-aaaaaa',
      slug: 'demo-aaaaaa',
      state: 'running',
      repo: '/home/tester/demo',
      outbox: '/home/tester/.cache/kde-sandbox/demo-aaaaaa/out',
    });
    wiring.files.set(
      '/run/user/1000/kde-sandbox/demo-aaaaaa/nested-ready.json',
      JSON.stringify({ ready: true }),
    );

    const pruned = await wiring.observer.refresh();
    expect(pruned.operations).toEqual([]);
    expect(wiring.coordinator.operations()).toEqual([]);
  });
});

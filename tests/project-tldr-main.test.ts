import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore } from '../src/main/app-state';
import { createAttachmentStore } from '../src/main/attachment-store';
import { createSessionManager } from '../src/main/session-manager';
import type {
  SessionManager,
  SessionWorker,
  SessionWorkerStart,
} from '../src/main/session-manager';
import type {
  ProjectTldrWriterRunRequest,
  ProjectTldrWriterRunner,
} from '../src/main/project-tldr-coordinator';
import type { CommandRunner, ProjectRepoDeps } from '../src/main/project-repos';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import type {
  MainToWorkerMessage,
  WorkerToMainMessage,
} from '../src/shared/session-worker-protocol';
import type { SessionCatalog } from '../src/main/session-store';

const PARAGRAPH =
  'Ledger parity holds across live payouts while the final review clears the remaining ledger diff for release.';
const PARAGRAPH_TWO =
  'Ledger parity holds across live payouts while reviewers clear the last reconciliation diff before merge this week.';
const PROJECT_ID = 'p_acme';
const BRANCH = 'feat/teal-kyoto-otter';
const PROJECT_DIR = '/work/acme';

interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  emit(message: WorkerToMainMessage): void;
  emitExit(code: number): void;
}

class FakeWorkers {
  readonly spawned: { readonly start: SessionWorkerStart; readonly worker: FakeWorker }[] = [];

  readonly factory = (start: SessionWorkerStart): SessionWorker => {
    const worker = this.createWorker();
    this.spawned.push({ start, worker });
    return worker;
  };

  createWorker(): FakeWorker {
    const sent: MainToWorkerMessage[] = [];
    const messageListeners: ((message: unknown) => void)[] = [];
    const exitListeners: ((code: number) => void)[] = [];
    let exited = false;
    const emitExit = (code: number): void => {
      if (exited) {
        return;
      }
      exited = true;
      for (const listener of exitListeners) {
        listener(code);
      }
    };
    const worker: FakeWorker = {
      sent,
      postMessage(message) {
        sent.push(message);
        if (message.type === 'stop') {
          queueMicrotask(() => {
            emitExit(0);
          });
        }
      },
      onMessage(listener) {
        messageListeners.push(listener);
      },
      onExit(listener) {
        exitListeners.push(listener);
      },
      kill() {
        emitExit(0);
      },
      emit(message) {
        for (const listener of messageListeners) {
          listener(message);
        }
      },
      emitExit,
    };
    return worker;
  }
}

interface WriterCall {
  readonly request: ProjectTldrWriterRunRequest;
  resolve(text: string): void;
  reject(error: Error): void;
}

interface FakeWriter {
  readonly calls: WriterCall[];
  readonly runner: ProjectTldrWriterRunner;
}

function createFakeWriter(): FakeWriter {
  const calls: WriterCall[] = [];
  const runner: ProjectTldrWriterRunner = (request) =>
    new Promise<string>((resolve, reject) => {
      calls.push({ request, resolve, reject });
    });
  return { calls, runner };
}

interface Harness {
  readonly manager: SessionManager;
  readonly workers: FakeWorkers;
  readonly writer: FakeWriter;
  readonly statePath: string;
  readonly catalogs: SessionCatalog[];
  readonly directories: Set<string>;
  readonly managerOptions: Parameters<typeof createSessionManager>[0];
}

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

const discoveredSessions: readonly DiscoveredSession[] = [
  {
    id: 'a1',
    path: '/pi/a1.jsonl',
    workingDirectory: PROJECT_DIR,
    name: 'Alpha work',
    modifiedAt: '2025-01-02T00:00:00.000Z',
  },
  {
    id: 'b1',
    path: '/pi/b1.jsonl',
    workingDirectory: PROJECT_DIR,
    name: 'Beta work',
    modifiedAt: '2025-01-01T00:00:00.000Z',
  },
  {
    id: 'u1',
    path: '/pi/u1.jsonl',
    workingDirectory: '/work/other',
    name: 'Ungrouped work',
    modifiedAt: '2025-01-01T00:00:00.000Z',
  },
];

function seedCatalog(
  statePath: string,
  options: {
    readonly tldr?: {
      readonly paragraph: string | null;
      readonly lastAttempt: 'succeeded' | 'failed';
    };
    readonly note?: string;
  } = {},
): void {
  writeFileSync(
    statePath,
    JSON.stringify({
      catalog: {
        version: 4,
        projects: [
          {
            id: PROJECT_ID,
            name: 'Payout reconciliation',
            notes: options.note ?? 'Remember the freeze window.',
            archived: false,
            directory: PROJECT_DIR,
            branch: BRANCH,
            initialRepoPaths: ['stripe_tax'],
            ...(options.tldr !== undefined ? { tldr: options.tldr } : {}),
          },
        ],
        sessions: [
          { id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: PROJECT_ID },
          { id: 'b1', path: '/pi/b1.jsonl', archived: false, projectId: PROJECT_ID },
          { id: 'u1', path: '/pi/u1.jsonl', archived: false },
        ],
      },
    }),
  );
}

function repoDeps(): ProjectRepoDeps {
  const run: CommandRunner = (command, args) => {
    if (command === 'git' && args[0] === 'for-each-ref') {
      return Promise.resolve({
        ok: true,
        stdout: 'refs/heads/main',
        stderr: '',
        missing: false,
      });
    }
    if (command === 'gh' && args[0] === 'pr') {
      return Promise.resolve({
        ok: true,
        stdout: JSON.stringify([
          {
            number: 12,
            title: 'Reconcile payouts',
            isDraft: true,
            state: 'OPEN',
            url: 'https://github.com/acme/stripe_tax/pull/12',
            headRefName: BRANCH,
            baseRefName: 'main',
            updatedAt: '2025-01-02T00:00:00.000Z',
          },
        ]),
        stderr: '',
        missing: false,
      });
    }
    return Promise.resolve({ ok: false, stdout: '', stderr: 'unexpected', missing: false });
  };
  return {
    readdir: (directory) => (directory === PROJECT_DIR ? ['stripe_tax'] : []),
    isDirectory: (target) => target === PROJECT_DIR || target === `${PROJECT_DIR}/stripe_tax`,
    hasGitEntry: (target) => target === `${PROJECT_DIR}/stripe_tax`,
    run,
  };
}

async function createHarness(
  options: {
    readonly statePath?: string;
    readonly tldr?: {
      readonly paragraph: string | null;
      readonly lastAttempt: 'succeeded' | 'failed';
    };
    readonly note?: string;
    readonly writer?: FakeWriter;
    readonly projectTldrTimeoutMs?: number;
    readonly seed?: boolean;
  } = {},
): Promise<Harness> {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-tldr-main-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const statePath = options.statePath ?? path.join(directory, APP_STATE_FILENAME);
  if (options.seed !== false) {
    seedCatalog(statePath, {
      ...(options.tldr !== undefined ? { tldr: options.tldr } : {}),
      ...(options.note !== undefined ? { note: options.note } : {}),
    });
  }
  const appState = createStateStore(statePath, () => undefined);
  const attachments = createAttachmentStore({ appState, logError: () => undefined });
  const store = createSessionStore({
    appState,
    discover: () => Promise.resolve(discoveredSessions),
    logError: () => undefined,
  });
  const workers = new FakeWorkers();
  const writer = options.writer ?? createFakeWriter();
  const directories = new Set([PROJECT_DIR, '/work/other']);
  const managerOptions: Parameters<typeof createSessionManager>[0] = {
    store,
    attachments,
    spawnWorker: workers.factory,
    directoryExists: (target) => directories.has(target),
    stopTimeoutMs: 50,
    readyTimeoutMs: 100,
    repoDeps: repoDeps(),
    writerRunner: writer.runner,
    ...(options.projectTldrTimeoutMs !== undefined
      ? { projectTldrTimeoutMs: options.projectTldrTimeoutMs }
      : {}),
  };
  const manager = createSessionManager(managerOptions);
  await store.refresh();
  const catalogs: SessionCatalog[] = [];
  manager.onCatalogChanged((catalog) => {
    catalogs.push(catalog);
  });
  return { manager, workers, writer, statePath, catalogs, directories, managerOptions };
}

async function tick(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error('timed out waiting for condition');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

function workerFor(harness: Harness, sessionId: string): FakeWorker {
  const spawned = harness.workers.spawned.find((entry) => entry.start.sessionId === sessionId);
  if (spawned === undefined) {
    throw new Error(`worker for ${sessionId} was not spawned`);
  }
  return spawned.worker;
}

function projectOf(harness: Harness, projectId = PROJECT_ID) {
  return harness.manager.snapshot().projects.find((project) => project.id === projectId);
}

function lastProjectSnapshot(harness: Harness, projectId = PROJECT_ID) {
  for (let index = harness.catalogs.length - 1; index >= 0; index -= 1) {
    const catalog = harness.catalogs[index];
    const project = catalog?.projects.find((entry) => entry.id === projectId);
    if (project !== undefined) {
      return project;
    }
  }
  throw new Error('no catalog snapshot captured');
}

describe('Session Manager Project TLDR coordinator', () => {
  it('triggers one writer per material-change turn, never for plain or ungrouped turns or Project Note saves', async () => {
    const harness = await createHarness({
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'succeeded' },
    });
    harness.manager.focusSession('a1');
    const alpha = workerFor(harness, 'a1');

    alpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(harness.writer.calls).toHaveLength(0);
    expect(projectOf(harness)?.tldrUpdating).toBe(false);

    alpha.emit({ type: 'turn-complete', materialChange: true, brief: '  Ready for review  ' });
    expect(projectOf(harness)?.tldrUpdating).toBe(true);
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    const prompt = harness.writer.calls[0]?.request.prompt ?? '';
    expect(prompt).toContain('Payout reconciliation');
    expect(prompt).toContain(PROJECT_DIR);
    expect(prompt).toContain(BRANCH);
    expect(prompt).toContain('Remember the freeze window.');
    expect(prompt).toContain('Ready for review');
    expect(prompt).toContain(PARAGRAPH);
    expect(prompt).toContain('#12');
    expect(prompt).toContain('draft');
    expect(prompt).toContain('25–35');
    expect(prompt).toContain('40');
    const startSnapshot = lastProjectSnapshot(harness);
    expect(startSnapshot.tldrUpdating).toBe(true);

    harness.manager.saveProjectNote(PROJECT_ID, 'Updated note text.');
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(projectOf(harness)?.tldrUpdating).toBe(true);

    harness.manager.focusSession('u1');
    const ungrouped = workerFor(harness, 'u1');
    ungrouped.emit({ type: 'turn-complete', materialChange: true, brief: 'Should not trigger' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
  });

  it('allows one active writer per Project across Sessions and coalesces queued follow-ups then promotes', async () => {
    const harness = await createHarness();
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = workerFor(harness, 'a1');
    const beta = workerFor(harness, 'b1');

    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'first change' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);

    beta.emit({ type: 'turn-complete', materialChange: true, brief: 'second change' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    const queuedSnapshot = lastProjectSnapshot(harness);
    expect(queuedSnapshot.tldrUpdating).toBe(true);

    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'coalesced third change' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(harness.writer.calls[0]?.request.signal.aborted).toBe(false);

    harness.writer.calls[0]?.resolve(PARAGRAPH);
    await tick();
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'succeeded' });
    expect(projectOf(harness)?.tldrUpdating).toBe(true);
    expect(harness.writer.calls).toHaveLength(2);
    const promoted = harness.writer.calls[1]?.request.prompt ?? '';
    expect(promoted).toContain(PARAGRAPH);
    expect(promoted).toContain('coalesced third change');
    expect(promoted).not.toContain('second change');
    expect(lastProjectSnapshot(harness).tldrUpdating).toBe(true);

    harness.writer.calls[1]?.resolve(PARAGRAPH_TWO);
    await tick();
    expect(projectOf(harness)?.tldr).toEqual({
      paragraph: PARAGRAPH_TWO,
      lastAttempt: 'succeeded',
    });
    expect(projectOf(harness)?.tldrUpdating).toBe(false);
    expect(lastProjectSnapshot(harness).tldrUpdating).toBe(false);
    expect(harness.writer.calls).toHaveLength(2);

    const persisted = JSON.parse(readFileSync(harness.statePath, 'utf8')) as {
      readonly catalog: { readonly projects: readonly { readonly tldr?: unknown }[] };
    };
    expect(persisted.catalog.projects[0]?.tldr).toEqual({
      paragraph: PARAGRAPH_TWO,
      lastAttempt: 'succeeded',
    });
    expect(readFileSync(harness.statePath, 'utf8')).not.toContain('tldrUpdating');
  });

  it('keeps the last good paragraph on failure, persists the failure and clears it on the next success', async () => {
    const harness = await createHarness({
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'succeeded' },
    });
    harness.manager.focusSession('a1');
    const alpha = workerFor(harness, 'a1');

    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'writer should fail' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    harness.writer.calls[0]?.reject(new Error('model unavailable'));
    await tick();
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'failed' });
    expect(projectOf(harness)?.tldrUpdating).toBe(false);
    expect(lastProjectSnapshot(harness).tldrUpdating).toBe(false);

    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'try again' });
    await tick();
    harness.writer.calls[1]?.resolve(PARAGRAPH_TWO);
    await tick();
    expect(projectOf(harness)?.tldr).toEqual({
      paragraph: PARAGRAPH_TWO,
      lastAttempt: 'succeeded',
    });
  });

  it('marks failure for invalid results and timeouts without storing bad output', async () => {
    const harness = await createHarness({
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'succeeded' },
      projectTldrTimeoutMs: 10,
    });
    harness.manager.focusSession('a1');
    const alpha = workerFor(harness, 'a1');

    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'invalid result' });
    await tick();
    harness.writer.calls[0]?.resolve('TL;DR: First line\nSecond line');
    await tick();
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'failed' });

    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'timeout' });
    await tick();
    expect(harness.writer.calls).toHaveLength(2);
    await waitFor(() => projectOf(harness)?.tldrUpdating === false);
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'failed' });
    expect(harness.writer.calls[1]?.request.signal.aborted).toBe(true);
  });

  it('cancels active and queued writers on Project archival without overwriting the paragraph or writing failure', async () => {
    const harness = await createHarness({
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'succeeded' },
    });
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = workerFor(harness, 'a1');
    const beta = workerFor(harness, 'b1');
    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'active' });
    await tick();
    beta.emit({ type: 'turn-complete', materialChange: true, brief: 'queued' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);

    expect(await harness.manager.archiveProject(PROJECT_ID)).toBe(true);
    expect(harness.writer.calls[0]?.request.signal.aborted).toBe(true);
    expect(projectOf(harness)?.tldrUpdating).toBe(false);
    expect(lastProjectSnapshot(harness).tldrUpdating).toBe(false);
    harness.writer.calls[0]?.resolve(PARAGRAPH_TWO);
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'succeeded' });
  });

  it('cancels active and queued writers on shutdown without writing text or failure', async () => {
    const harness = await createHarness({
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'succeeded' },
    });
    harness.manager.focusSession('a1');
    const alpha = workerFor(harness, 'a1');
    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'active' });
    await tick();
    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'queued' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    const snapshotsBeforeShutdown = harness.catalogs.length;

    await harness.manager.shutdown();
    expect(harness.writer.calls[0]?.request.signal.aborted).toBe(true);
    expect(projectOf(harness)?.tldrUpdating).toBe(false);
    expect(harness.catalogs.length).toBeGreaterThan(snapshotsBeforeShutdown);
    expect(lastProjectSnapshot(harness).tldrUpdating).toBe(false);
    expect(harness.catalogs.at(-1)?.projects.find((p) => p.id === PROJECT_ID)?.tldrUpdating).toBe(
      false,
    );
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'succeeded' });
    harness.writer.calls[0]?.resolve(PARAGRAPH_TWO);
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'succeeded' });
  });

  it('preserves a persisted failure across restart while never restarting with stuck in-flight or queued state', async () => {
    const first = await createHarness();
    first.manager.focusSession('a1');
    const alpha = workerFor(first, 'a1');
    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'will be cancelled' });
    await tick();
    expect(first.writer.calls).toHaveLength(1);
    await first.manager.shutdown();
    const afterCancelledRestart = await createHarness({
      statePath: first.statePath,
      seed: false,
    });
    expect(projectOf(afterCancelledRestart)?.tldr).toBeUndefined();
    expect(projectOf(afterCancelledRestart)?.tldrUpdating).toBe(false);

    afterCancelledRestart.manager.focusSession('a1');
    const restartedAlpha = workerFor(afterCancelledRestart, 'a1');
    restartedAlpha.emit({ type: 'turn-complete', materialChange: true, brief: 'fails' });
    await tick();
    afterCancelledRestart.writer.calls[0]?.reject(new Error('model error'));
    await tick();
    await afterCancelledRestart.manager.shutdown();
    const afterFailedRestart = await createHarness({
      statePath: first.statePath,
      seed: false,
    });
    expect(projectOf(afterFailedRestart)?.tldr).toEqual({ paragraph: null, lastAttempt: 'failed' });
    expect(projectOf(afterFailedRestart)?.tldrUpdating).toBe(false);
    expect(afterFailedRestart.writer.calls).toHaveLength(0);
  });

  it('aborts the active writer on timeout even when the runner never settles', async () => {
    const harness = await createHarness({ projectTldrTimeoutMs: 5 });
    harness.manager.focusSession('a1');
    const alpha = workerFor(harness, 'a1');
    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'hang' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    await waitFor(() => projectOf(harness)?.tldrUpdating === false);
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: null, lastAttempt: 'failed' });
    expect(harness.writer.calls[0]?.request.signal.aborted).toBe(true);
  });

  it('retries a missing TLDR on the next completed turn and stops retrying once a good TLDR exists', async () => {
    const harness = await createHarness();
    harness.manager.focusSession('a1');
    const alpha = workerFor(harness, 'a1');

    alpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(harness.writer.calls[0]?.request.prompt).toContain('No existing Project TLDR');
    expect(harness.writer.calls[0]?.request.prompt).toContain('No material-change brief');
    expect(projectOf(harness)?.tldrUpdating).toBe(true);
    expect(lastProjectSnapshot(harness).tldrUpdating).toBe(true);

    harness.writer.calls[0]?.resolve(PARAGRAPH);
    await tick();
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'succeeded' });
    expect(projectOf(harness)?.tldrUpdating).toBe(false);
    expect(harness.writer.calls).toHaveLength(1);

    alpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(projectOf(harness)?.tldrUpdating).toBe(false);
  });

  it('retries when the last stored attempt failed, with or without a prior paragraph', async () => {
    const priorHarness = await createHarness({
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'failed' },
    });
    priorHarness.manager.focusSession('a1');
    const priorAlpha = workerFor(priorHarness, 'a1');
    priorAlpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(priorHarness.writer.calls).toHaveLength(1);
    expect(priorHarness.writer.calls[0]?.request.prompt).toContain(PARAGRAPH);
    expect(priorHarness.writer.calls[0]?.request.prompt).toContain('No material-change brief');
    priorHarness.writer.calls[0]?.resolve(PARAGRAPH_TWO);
    await tick();
    expect(projectOf(priorHarness)?.tldr).toEqual({
      paragraph: PARAGRAPH_TWO,
      lastAttempt: 'succeeded',
    });

    const firstAttemptHarness = await createHarness({
      tldr: { paragraph: null, lastAttempt: 'failed' },
    });
    firstAttemptHarness.manager.focusSession('a1');
    const firstAlpha = workerFor(firstAttemptHarness, 'a1');
    firstAlpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(firstAttemptHarness.writer.calls).toHaveLength(1);
    expect(firstAttemptHarness.writer.calls[0]?.request.prompt).toContain(
      'No existing Project TLDR',
    );
  });

  it('refreshes a ready TLDR exactly once on a material-change turn and never on a plain turn', async () => {
    const harness = await createHarness({
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'succeeded' },
    });
    harness.manager.focusSession('a1');
    const alpha = workerFor(harness, 'a1');

    alpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(harness.writer.calls).toHaveLength(0);
    expect(projectOf(harness)?.tldrUpdating).toBe(false);

    alpha.emit({ type: 'turn-complete', materialChange: true, brief: 'New blocker' });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(harness.writer.calls[0]?.request.prompt).toContain('New blocker');
    expect(projectOf(harness)?.tldrUpdating).toBe(true);

    harness.writer.calls[0]?.resolve(PARAGRAPH_TWO);
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(projectOf(harness)?.tldr).toEqual({
      paragraph: PARAGRAPH_TWO,
      lastAttempt: 'succeeded',
    });
    expect(projectOf(harness)?.tldrUpdating).toBe(false);
  });

  it('makes exactly one refresh request when a material-change mark or manual refresh and a retry condition both apply', async () => {
    const cases: readonly {
      readonly label: string;
      readonly tldr?: { readonly paragraph: string | null; readonly lastAttempt: 'failed' };
      readonly report: { readonly materialChange: true; readonly brief?: string };
    }[] = [
      {
        label: 'missing TLDR with a material-change brief',
        report: { materialChange: true, brief: '  Shipped the ledger fix  ' },
      },
      {
        label: 'missing TLDR with a manual refresh mark',
        report: { materialChange: true },
      },
      {
        label: 'failed prior TLDR with a material-change brief',
        tldr: { paragraph: PARAGRAPH, lastAttempt: 'failed' },
        report: { materialChange: true, brief: 'Now blocked on review' },
      },
      {
        label: 'failed prior TLDR with a manual refresh mark',
        tldr: { paragraph: PARAGRAPH, lastAttempt: 'failed' },
        report: { materialChange: true },
      },
    ];
    for (const testCase of cases) {
      const harness = await createHarness(
        testCase.tldr === undefined ? {} : { tldr: testCase.tldr },
      );
      harness.manager.focusSession('a1');
      const alpha = workerFor(harness, 'a1');
      alpha.emit({ type: 'turn-complete', ...testCase.report });
      await tick();
      expect(harness.writer.calls, testCase.label).toHaveLength(1);
      if (testCase.report.brief !== undefined) {
        expect(harness.writer.calls[0]?.request.prompt).toContain(testCase.report.brief.trim());
      }
      harness.writer.calls[0]?.resolve(PARAGRAPH_TWO);
      await tick();
      expect(harness.writer.calls, testCase.label).toHaveLength(1);
      expect(projectOf(harness)?.tldr, testCase.label).toEqual({
        paragraph: PARAGRAPH_TWO,
        lastAttempt: 'succeeded',
      });
      expect(projectOf(harness)?.tldrUpdating, testCase.label).toBe(false);
    }
  });

  it('keeps one active writer and one queued slot for retry-triggered refreshes across Sessions and turns', async () => {
    const harness = await createHarness();
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = workerFor(harness, 'a1');
    const beta = workerFor(harness, 'b1');

    alpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(harness.writer.calls[0]?.request.prompt).toContain('No existing Project TLDR');

    beta.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(projectOf(harness)?.tldrUpdating).toBe(true);

    alpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(harness.writer.calls[0]?.request.signal.aborted).toBe(false);

    harness.writer.calls[0]?.resolve(PARAGRAPH);
    await tick();
    expect(harness.writer.calls).toHaveLength(2);
    expect(harness.writer.calls[1]?.request.prompt).toContain(PARAGRAPH);
    expect(harness.writer.calls[1]?.request.prompt).toContain('No material-change brief');
    expect(harness.writer.calls[0]?.request.signal.aborted).toBe(false);
    expect(projectOf(harness)?.tldrUpdating).toBe(true);

    harness.writer.calls[1]?.resolve(PARAGRAPH_TWO);
    await tick();
    expect(harness.writer.calls).toHaveLength(2);
    expect(projectOf(harness)?.tldr).toEqual({
      paragraph: PARAGRAPH_TWO,
      lastAttempt: 'succeeded',
    });
    expect(projectOf(harness)?.tldrUpdating).toBe(false);
  });

  it('never lets Project Note saves trigger a retry while the TLDR is missing or failed', async () => {
    const missingHarness = await createHarness();
    missingHarness.manager.focusSession('a1');
    expect(missingHarness.manager.saveProjectNote(PROJECT_ID, 'Fresh note while missing.')).toBe(
      true,
    );
    await tick();
    expect(missingHarness.writer.calls).toHaveLength(0);
    expect(projectOf(missingHarness)?.tldrUpdating).toBe(false);
    expect(projectOf(missingHarness)?.tldr).toBeUndefined();

    const failedHarness = await createHarness({
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'failed' },
    });
    failedHarness.manager.focusSession('a1');
    expect(failedHarness.manager.saveProjectNote(PROJECT_ID, 'Fresh note while failed.')).toBe(
      true,
    );
    await tick();
    expect(failedHarness.writer.calls).toHaveLength(0);
    expect(projectOf(failedHarness)?.tldrUpdating).toBe(false);
    expect(projectOf(failedHarness)?.tldr).toEqual({
      paragraph: PARAGRAPH,
      lastAttempt: 'failed',
    });
  });

  it('makes at most one retry request per completed turn even with multiple sub-step state updates', async () => {
    const harness = await createHarness();
    harness.manager.focusSession('a1');
    const alpha = workerFor(harness, 'a1');
    const emptyQueue = { steering: [], followUp: [] };

    alpha.emit({ type: 'state', generating: true, queue: emptyQueue });
    alpha.emit({ type: 'state', generating: false, queue: emptyQueue });
    alpha.emit({ type: 'state', generating: true, queue: emptyQueue });
    alpha.emit({ type: 'state', generating: false, queue: emptyQueue });
    await tick();
    expect(harness.writer.calls).toHaveLength(0);

    alpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(harness.writer.calls).toHaveLength(1);

    harness.writer.calls[0]?.resolve(PARAGRAPH);
    await tick();
    expect(harness.writer.calls).toHaveLength(1);
    expect(projectOf(harness)?.tldr).toEqual({ paragraph: PARAGRAPH, lastAttempt: 'succeeded' });
  });

  it('retries a persisted failed outcome on the next completed turn after restart without reviving in-flight or queued state', async () => {
    const first = await createHarness();
    first.manager.focusSession('a1');
    const firstAlpha = workerFor(first, 'a1');
    firstAlpha.emit({ type: 'turn-complete', materialChange: true, brief: 'will fail' });
    await tick();
    first.writer.calls[0]?.reject(new Error('model unavailable'));
    await tick();
    expect(projectOf(first)?.tldr).toEqual({ paragraph: null, lastAttempt: 'failed' });
    firstAlpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(first.writer.calls).toHaveLength(2);
    expect(projectOf(first)?.tldrUpdating).toBe(true);
    await first.manager.shutdown();
    expect(first.writer.calls[1]?.request.signal.aborted).toBe(true);

    const restarted = await createHarness({ statePath: first.statePath, seed: false });
    expect(projectOf(restarted)?.tldr).toEqual({ paragraph: null, lastAttempt: 'failed' });
    expect(projectOf(restarted)?.tldrUpdating).toBe(false);
    expect(restarted.writer.calls).toHaveLength(0);

    restarted.manager.focusSession('a1');
    const restartedAlpha = workerFor(restarted, 'a1');
    restartedAlpha.emit({ type: 'turn-complete', materialChange: false });
    await tick();
    expect(restarted.writer.calls).toHaveLength(1);
    expect(restarted.writer.calls[0]?.request.prompt).toContain('No existing Project TLDR');
    restarted.writer.calls[0]?.resolve(PARAGRAPH);
    await tick();
    expect(projectOf(restarted)?.tldr).toEqual({
      paragraph: PARAGRAPH,
      lastAttempt: 'succeeded',
    });
    expect(projectOf(restarted)?.tldrUpdating).toBe(false);

    const persisted = JSON.parse(readFileSync(restarted.statePath, 'utf8')) as {
      readonly catalog: { readonly projects: readonly { readonly tldr?: unknown }[] };
    };
    expect(persisted.catalog.projects[0]?.tldr).toEqual({
      paragraph: PARAGRAPH,
      lastAttempt: 'succeeded',
    });
  });
});

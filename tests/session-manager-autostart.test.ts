import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore } from '../src/main/app-state';
import { createAttachmentStore } from '../src/main/attachment-store';
import { createConversationStore } from '../src/main/conversation-store';
import type { ConversationStore } from '../src/main/conversation-store';
import { createQuestionnaireStore } from '../src/main/questionnaire-store';
import type { QuestionnaireStore } from '../src/main/questionnaire-store';
import { createSessionManager } from '../src/main/session-manager';
import type {
  SessionManager,
  SessionWorker,
  SessionWorkerStart,
} from '../src/main/session-manager';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import type { MainToWorkerMessage } from '../src/shared/session-worker-protocol';

interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  emit(message: unknown): void;
  emitExit(code: number): void;
}

interface SpawnedWorker {
  readonly start: SessionWorkerStart;
  readonly worker: FakeWorker;
}

interface Harness {
  readonly manager: SessionManager;
  readonly conversations: ConversationStore;
  readonly questionnaires: QuestionnaireStore;
  readonly workers: readonly SpawnedWorker[];
  readonly directories: Set<string>;
  readonly notifications: () => number;
  refresh(): Promise<void>;
}

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-session-autostart-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function createFakeWorker(spawned: SpawnedWorker[], start: SessionWorkerStart): SessionWorker {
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
  spawned.push({ start, worker });
  return worker;
}

function createHarness(
  options: {
    readonly focusedSessionId?: string | null;
    readonly directories?: readonly string[];
  } = {},
): Harness {
  const directory = tempDirectory();
  const statePath = path.join(directory, APP_STATE_FILENAME);
  if (options.focusedSessionId !== undefined && options.focusedSessionId !== null) {
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 4,
          projects: [],
          sessions: [],
          selectedProjectId: null,
          focusedSessionId: options.focusedSessionId,
        },
      }),
      'utf8',
    );
  }
  const appState = createStateStore(statePath, () => undefined);
  const attachments = createAttachmentStore({ appState, logError: () => undefined });
  const now = (): string => '2025-02-01T00:00:00.000Z';
  const questionnaires = createQuestionnaireStore({
    appState,
    now,
    logError: () => undefined,
  });
  const conversations = createConversationStore({
    appState,
    questionnaires,
    now,
    logError: () => undefined,
  });
  const discovered: readonly DiscoveredSession[] = [
    {
      id: 'a1',
      path: '/pi/a1.jsonl',
      workingDirectory: '/work/alpha',
      name: 'Alpha work',
      modifiedAt: '2025-01-02T00:00:00.000Z',
    },
    {
      id: 'b1',
      path: '/pi/b1.jsonl',
      workingDirectory: '/work/beta',
      name: 'Beta work',
      modifiedAt: '2025-01-01T00:00:00.000Z',
    },
  ];
  const sessionStore = createSessionStore({
    appState,
    discover: () => Promise.resolve(discovered),
    logError: () => undefined,
  });
  const spawned: SpawnedWorker[] = [];
  const directories = new Set(options.directories ?? ['/work/alpha', '/work/beta']);
  let notificationCount = 0;
  const manager = createSessionManager({
    store: sessionStore,
    attachments,
    questionnaires,
    conversations,
    spawnWorker: (start) => createFakeWorker(spawned, start),
    directoryExists: (candidate) => directories.has(candidate),
    stopTimeoutMs: 20,
    readyTimeoutMs: 200,
  });
  manager.onCatalogChanged(() => {
    notificationCount += 1;
  });
  return {
    manager,
    conversations,
    questionnaires,
    workers: spawned,
    directories,
    notifications: () => notificationCount,
    refresh: async () => {
      await sessionStore.refresh();
    },
  };
}

function sessionOf(harness: Harness, sessionId: string) {
  return harness.manager.snapshot().sessions.find((session) => session.id === sessionId);
}

function requireWorker(harness: Harness): FakeWorker {
  const worker = harness.workers[0]?.worker;
  if (worker === undefined) {
    throw new Error('no worker was spawned');
  }
  return worker;
}

describe('SessionManager restored Focused Session auto-start', () => {
  it('auto-starts the restored Focused Session through the focus path and exposes booting until ready', async () => {
    const harness = createHarness({ focusedSessionId: 'b1' });
    await harness.refresh();

    expect(harness.manager.snapshot().focusedSessionId).toBe('b1');
    expect(harness.workers).toHaveLength(0);

    expect(harness.manager.restoreFocusedSession()).toBe(true);

    expect(harness.workers).toHaveLength(1);
    expect(harness.workers[0]?.start).toEqual({
      sessionId: 'b1',
      cwd: '/work/beta',
      resumeFile: '/pi/b1.jsonl',
      cols: 80,
      rows: 24,
    });
    expect(sessionOf(harness, 'b1')?.running).toBe(true);
    expect(sessionOf(harness, 'b1')?.booting).toBe(true);
    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();
    expect(sessionOf(harness, 'a1')?.booting).toBeUndefined();

    // The explicit focus path reuses the runtime auto-start created.
    expect(harness.manager.focusSession('b1')).toBe(true);
    expect(harness.workers).toHaveLength(1);

    const beforeReady = harness.notifications();
    requireWorker(harness).emit({
      type: 'ready',
      sessionId: 'b1',
      sessionFile: '/pi/b1.jsonl',
    });

    expect(sessionOf(harness, 'b1')?.running).toBe(true);
    expect(sessionOf(harness, 'b1')?.booting).toBeUndefined();
    expect(harness.notifications()).toBeGreaterThan(beforeReady);
  });

  it('starts no runtime when no Focused Session was restored', async () => {
    const harness = createHarness();
    await harness.refresh();

    expect(harness.manager.snapshot().focusedSessionId).toBeNull();
    expect(harness.manager.restoreFocusedSession()).toBe(false);
    expect(harness.workers).toHaveLength(0);
  });

  it('reports the Session error state instead of booting when startup fails', async () => {
    const harness = createHarness({ focusedSessionId: 'b1' });
    await harness.refresh();
    expect(harness.manager.restoreFocusedSession()).toBe(true);

    requireWorker(harness).emit({ type: 'error', message: 'pi failed to start' });

    expect(sessionOf(harness, 'b1')?.error).toBe('pi failed to start');
    expect(sessionOf(harness, 'b1')?.booting).toBeUndefined();
  });

  it('reports a missing Working Directory as the Session error state without spawning', async () => {
    const harness = createHarness({ focusedSessionId: 'b1', directories: ['/work/alpha'] });
    await harness.refresh();

    expect(harness.manager.restoreFocusedSession()).toBe(false);
    expect(harness.workers).toHaveLength(0);
    expect(sessionOf(harness, 'b1')?.error).toBe('Working Directory is missing: /work/beta');
    expect(sessionOf(harness, 'b1')?.booting).toBeUndefined();
  });

  it('wires window-open refresh to restore the Focused Session before broadcasting the catalog', () => {
    const indexSource = readFileSync(path.resolve(__dirname, '../src/main/index.ts'), 'utf8');
    const helper = indexSource.indexOf('const restoreFocusedSessionAndNotify = (): void => {');
    expect(helper).toBeGreaterThan(-1);
    const restore = indexSource.indexOf('manager.restoreFocusedSession();', helper);
    const broadcast = indexSource.indexOf('catalogBridge.notifyCatalogChanged();', helper);
    expect(restore).toBeGreaterThan(helper);
    expect(broadcast).toBeGreaterThan(restore);
    const start = indexSource.indexOf('void sessionStore.refresh().then(');
    expect(start).toBeGreaterThan(-1);
    const block = indexSource.slice(start, indexSource.indexOf('});', start));
    expect(block).toContain('restoreFocusedSessionAndNotify,');
    expect(block).toContain('restoreFocusedSessionAndNotify();');
  });

  it('sends, queues and steers after restore boot like a clicked Session', async () => {
    const harness = createHarness({ focusedSessionId: 'b1' });
    await harness.refresh();
    expect(harness.manager.restoreFocusedSession()).toBe(true);
    const worker = requireWorker(harness);
    worker.emit({ type: 'ready', sessionId: 'b1', sessionFile: '/pi/b1.jsonl' });

    expect(harness.manager.sendConversationMessage('b1', 'Next step', 'send')).toBe(true);
    worker.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    expect(harness.manager.sendConversationMessage('b1', 'Queued step', 'queue')).toBe(true);
    expect(harness.manager.sendConversationMessage('b1', 'Steer now', 'steer')).toBe(true);

    expect(worker.sent.filter((message) => message.type === 'input')).toEqual([
      { type: 'input', data: 'Next step\r', origin: 'conversation' },
      { type: 'input', data: 'Queued step\r', origin: 'conversation' },
      { type: 'input', data: 'Steer now\x1b\r', origin: 'conversation' },
    ]);
    const snapshot = await harness.manager.getConversationSnapshot('b1');
    expect(
      snapshot.entries.map((entry) => (entry.kind === 'humanMessage' ? entry.text : '')),
    ).toEqual(['Next step', 'Queued step', 'Steer now']);
  });
});

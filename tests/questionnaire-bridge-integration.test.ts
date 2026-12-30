import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserWindow, IpcMain } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore } from '../src/main/app-state';
import { createAttachmentStore } from '../src/main/attachment-store';
import { registerQuestionnaireBridge } from '../src/main/questionnaire-bridge';
import { createQuestionnaireStore } from '../src/main/questionnaire-store';
import { createSessionManager } from '../src/main/session-manager';
import type { SessionWorker } from '../src/main/session-manager';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import {
  EMPTY_QUESTIONNAIRE_SNAPSHOT,
  IPC_CHANNELS,
  parseQuestionnaireSnapshot,
} from '../src/shared/bridge';
import type { PendingQuestionnaire } from '../src/shared/questionnaire';
import type { MainToWorkerMessage } from '../src/shared/session-worker-protocol';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  readonly sent: { readonly channel: string; readonly payload: unknown }[];
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

interface FakeIpc {
  readonly onHandlers: Map<string, EventListener>;
  readonly handleHandlers: Map<string, EventListener>;
  readonly removedHandlers: string[];
  on(channel: string, listener: EventListener): void;
  handle(channel: string, listener: EventListener): void;
  removeHandler(channel: string): void;
}

interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  emit(message: unknown): void;
}

interface Harness {
  readonly manager: ReturnType<typeof createSessionManager>;
  readonly fakeIpc: FakeIpc;
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly workers: FakeWorker[];
  readonly bridge: { dispose(): void };
  setNow(value: string): void;
  refresh(): Promise<void>;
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
    workingDirectory: '/work/alpha',
    name: 'Alpha work',
    modifiedAt: '2025-01-02T00:00:00.000Z',
  },
];

function createFakeWebContents(): FakeWebContents {
  const sent: { readonly channel: string; readonly payload: unknown }[] = [];
  return {
    sent,
    send(channel, ...args) {
      sent.push({ channel, payload: args[0] });
    },
    isDestroyed: () => false,
  };
}

function createFakeWorker(workers: FakeWorker[]): SessionWorker {
  const listeners: ((message: unknown) => void)[] = [];
  const worker: FakeWorker = {
    sent: [],
    postMessage(message) {
      worker.sent.push(message);
    },
    onMessage(listener) {
      listeners.push(listener);
    },
    onExit: () => undefined,
    kill: () => undefined,
    emit(message) {
      for (const listener of listeners) {
        listener(message);
      }
    },
  };
  workers.push(worker);
  return worker;
}

function requireHandle(fakeIpc: FakeIpc, channel: string): EventListener {
  const listener = fakeIpc.handleHandlers.get(channel);
  if (listener === undefined) {
    throw new Error(`no IPC handler registered for ${channel}`);
  }
  return listener;
}

function createHarness(): Harness {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-questionnaire-bridge-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const statePath = path.join(directory, APP_STATE_FILENAME);
  const appState = createStateStore(statePath, () => undefined);
  const attachments = createAttachmentStore({ appState, logError: () => undefined });
  let currentNow = '2025-02-01T00:00:00.000Z';
  const questionnaires = createQuestionnaireStore({
    appState,
    now: () => currentNow,
    logError: () => undefined,
  });
  const sessionStore = createSessionStore({
    appState,
    discover: () => Promise.resolve(discoveredSessions),
    logError: () => undefined,
  });
  const workers: FakeWorker[] = [];
  const manager = createSessionManager({
    store: sessionStore,
    attachments,
    questionnaires,
    spawnWorker: () => createFakeWorker(workers),
    directoryExists: () => true,
    stopTimeoutMs: 10,
    now: () => new Date(currentNow),
  });
  const onHandlers = new Map<string, EventListener>();
  const handleHandlers = new Map<string, EventListener>();
  const removedHandlers: string[] = [];
  const fakeIpc: FakeIpc = {
    onHandlers,
    handleHandlers,
    removedHandlers,
    on(channel, listener) {
      onHandlers.set(channel, listener);
    },
    handle(channel, listener) {
      handleHandlers.set(channel, listener);
    },
    removeHandler(channel) {
      removedHandlers.push(channel);
    },
  };
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const bridge = registerQuestionnaireBridge(fakeIpc as unknown as IpcMain, () => window, manager);
  return {
    manager,
    fakeIpc,
    sender,
    foreignSender,
    workers,
    bridge,
    setNow(value) {
      currentNow = value;
    },
    async refresh() {
      await sessionStore.refresh();
    },
  };
}

const pendingQuestionnaire: PendingQuestionnaire = {
  id: 'q-1',
  context: 'Pick carefully',
  questions: [
    { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
    { prompt: 'Which deployment target?' },
  ],
  createdAt: '2025-01-15T10:00:00.000Z',
};

describe('Questionnaire bridge integration', () => {
  it('serves snapshots, submits and dismisses against a live SessionManager, and pushes changes', async () => {
    const harness = createHarness();
    await harness.refresh();
    expect(harness.manager.focusSession('a1')).toBe(true);
    const worker = harness.workers[0];
    const snapshotHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.questionnaireSnapshot);
    const submitHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.questionnaireSubmit);
    const dismissHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.questionnaireDismiss);
    harness.sender.sent.length = 0;

    worker?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire });

    expect(harness.sender.sent).toEqual([
      {
        channel: IPC_CHANNELS.questionnaireChanged,
        payload: {
          sessionId: 'a1',
          records: [
            {
              id: 'q-1',
              status: 'Pending',
              context: 'Pick carefully',
              questions: pendingQuestionnaire.questions,
              createdAt: pendingQuestionnaire.createdAt,
            },
          ],
        },
      },
    ]);
    const pendingSnapshot = await snapshotHandler({ sender: harness.sender }, { sessionId: 'a1' });
    expect(parseQuestionnaireSnapshot(pendingSnapshot)?.records).toHaveLength(1);
    expect(parseQuestionnaireSnapshot(pendingSnapshot)?.records[0]?.status).toBe('Pending');

    harness.setNow('2025-02-02T03:04:05.000Z');
    harness.sender.sent.length = 0;
    const submitted = await submitHandler(
      { sender: harness.sender },
      {
        sessionId: 'a1',
        id: 'q-1',
        answers: ['PostgreSQL', ''],
        remarks: 'Ready when you are',
      },
    );

    expect(submitted).toBe(true);
    expect(worker?.sent.filter((message) => message.type === 'questionnaire-resolve')).toEqual([
      {
        type: 'questionnaire-resolve',
        id: 'q-1',
        outcome: 'Answered',
        answers: ['PostgreSQL', ''],
        remarks: 'Ready when you are',
      },
    ]);
    expect(harness.sender.sent).toHaveLength(1);
    expect(harness.sender.sent[0]?.channel).toBe(IPC_CHANNELS.questionnaireChanged);
    const answeredSnapshot = parseQuestionnaireSnapshot(harness.sender.sent[0]?.payload);
    expect(answeredSnapshot?.records[0]).toMatchObject({
      id: 'q-1',
      status: 'Answered',
      remarks: 'Ready when you are',
      resolvedAt: '2025-02-02T03:04:05.000Z',
    });

    const secondPending: PendingQuestionnaire = {
      ...pendingQuestionnaire,
      id: 'q-2',
      context: 'Follow up',
      createdAt: '2025-01-15T11:00:00.000Z',
    };
    worker?.emit({ type: 'questionnaire-pending', pending: secondPending });
    harness.setNow('2025-02-02T04:00:00.000Z');
    harness.sender.sent.length = 0;

    const dismissed = await dismissHandler(
      { sender: harness.sender },
      { sessionId: 'a1', id: 'q-2' },
    );

    expect(dismissed).toBe(true);
    expect(
      worker?.sent.filter((message) => message.type === 'questionnaire-resolve').at(-1),
    ).toEqual({ type: 'questionnaire-resolve', id: 'q-2', outcome: 'Dismissed' });
    expect(harness.sender.sent).toHaveLength(1);
    expect(harness.sender.sent[0]?.channel).toBe(IPC_CHANNELS.questionnaireChanged);
    const finalSnapshot = parseQuestionnaireSnapshot(
      await snapshotHandler({ sender: harness.sender }, { sessionId: 'a1' }),
    );
    expect(finalSnapshot?.records.map((record) => [record.id, record.status])).toEqual([
      ['q-2', 'Dismissed'],
      ['q-1', 'Answered'],
    ]);
  });

  it('rejects foreign senders and invalid payloads without touching the Session or worker', async () => {
    const harness = createHarness();
    await harness.refresh();
    harness.manager.focusSession('a1');
    const worker = harness.workers[0];
    worker?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire });
    harness.sender.sent.length = 0;
    const snapshotHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.questionnaireSnapshot);
    const submitHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.questionnaireSubmit);
    const dismissHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.questionnaireDismiss);

    expect(await snapshotHandler({ sender: harness.foreignSender }, { sessionId: 'a1' })).toEqual(
      EMPTY_QUESTIONNAIRE_SNAPSHOT,
    );
    expect(
      await submitHandler(
        { sender: harness.foreignSender },
        { sessionId: 'a1', id: 'q-1', answers: ['A', ''], remarks: '' },
      ),
    ).toBe(false);
    expect(
      await dismissHandler({ sender: harness.foreignSender }, { sessionId: 'a1', id: 'q-1' }),
    ).toBe(false);

    for (const payload of [
      undefined,
      null,
      {},
      { sessionId: 'a1', id: 'q-1', answers: 'nope', remarks: '' },
      { sessionId: 'a1', id: 'q-1', answers: [7], remarks: '' },
    ]) {
      expect(await submitHandler({ sender: harness.sender }, payload)).toBe(false);
    }
    for (const payload of [undefined, null, {}, { sessionId: 'a1' }, { sessionId: 'a1', id: '' }]) {
      expect(await dismissHandler({ sender: harness.sender }, payload)).toBe(false);
    }

    expect(harness.sender.sent).toEqual([]);
    expect(worker?.sent.some((message) => message.type === 'questionnaire-resolve')).toBe(false);
    const snapshot = parseQuestionnaireSnapshot(
      await snapshotHandler({ sender: harness.sender }, { sessionId: 'a1' }),
    );
    expect(snapshot?.records.map((record) => record.status)).toEqual(['Pending']);
  });

  it('disposes IPC handlers and change pushes', async () => {
    const harness = createHarness();
    await harness.refresh();
    harness.manager.focusSession('a1');
    const worker = harness.workers[0];
    worker?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire });
    harness.sender.sent.length = 0;

    harness.bridge.dispose();

    expect(harness.fakeIpc.removedHandlers).toEqual(
      expect.arrayContaining([
        IPC_CHANNELS.questionnaireSnapshot,
        IPC_CHANNELS.questionnaireSubmit,
        IPC_CHANNELS.questionnaireDismiss,
      ]),
    );
    worker?.emit({
      type: 'questionnaire-stale',
      id: 'q-1',
    });
    expect(harness.sender.sent).toEqual([]);
  });
});

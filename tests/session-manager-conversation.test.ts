import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import type { SessionManager, SessionWorker } from '../src/main/session-manager';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import { CONVERSATION_SILENT_TURN_TEXT } from '../src/shared/conversation';
import type { ConversationSnapshot } from '../src/shared/conversation';
import type { PendingQuestionnaire } from '../src/shared/questionnaire';
import type { MainToWorkerMessage } from '../src/shared/session-worker-protocol';

interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  emit(message: unknown): void;
  emitExit(code: number): void;
}

interface Harness {
  readonly manager: SessionManager;
  readonly conversations: ConversationStore;
  readonly questionnaires: QuestionnaireStore;
  readonly workers: FakeWorker[];
  readonly directory: string;
  setNow(value: string): void;
  refresh(): Promise<void>;
}

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-session-conversation-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function createFakeWorker(workers: FakeWorker[]): SessionWorker {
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
  workers.push(worker);
  return worker;
}

function createHarness(
  options: {
    readonly discovered?: readonly DiscoveredSession[];
    readonly now?: string;
  } = {},
): Harness {
  const directory = tempDirectory();
  const statePath = path.join(directory, APP_STATE_FILENAME);
  const appState = createStateStore(statePath, () => undefined);
  const attachments = createAttachmentStore({ appState, logError: () => undefined });
  let currentNow = options.now ?? '2025-02-01T00:00:00.000Z';
  const now = (): string => currentNow;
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
  const discovered = options.discovered ?? [
    {
      id: 'a1',
      path: path.join(directory, 'a1.jsonl'),
      workingDirectory: '/work/alpha',
      name: 'Alpha work',
      modifiedAt: '2025-01-02T00:00:00.000Z',
    },
  ];
  const sessionStore = createSessionStore({
    appState,
    discover: () => Promise.resolve(discovered),
    logError: () => undefined,
  });
  const workers: FakeWorker[] = [];
  const manager = createSessionManager({
    store: sessionStore,
    attachments,
    questionnaires,
    conversations,
    spawnWorker: () => createFakeWorker(workers),
    directoryExists: () => true,
    stopTimeoutMs: 20,
    readyTimeoutMs: 200,
    now: () => new Date(currentNow),
  });
  return {
    manager,
    conversations,
    questionnaires,
    workers,
    directory,
    setNow(value) {
      currentNow = value;
    },
    refresh: async () => {
      await sessionStore.refresh();
    },
  };
}

function requireWorker(harness: Harness): FakeWorker {
  const worker = harness.workers[0];
  if (worker === undefined) {
    throw new Error('no worker was spawned');
  }
  return worker;
}

function jsonl(lines: readonly unknown[]): string {
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
}

const pendingQuestionnaire: PendingQuestionnaire = {
  id: 'q-1',
  context: 'Pick carefully',
  questions: [
    { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
    { prompt: 'Which deployment target?' },
  ],
  createdAt: '2025-02-01T00:00:00.000Z',
};

describe('SessionManager Conversation integration', () => {
  it('appends worker Conversation messages, forwards stats and tracks working state', async () => {
    const harness = createHarness();
    await harness.refresh();
    expect(harness.manager.focusSession('a1')).toBe(true);
    const worker = requireWorker(harness);

    worker.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-1',
        kind: 'agentMessage',
        text: '  First update.  ',
        createdAt: '2025-02-01T00:00:01.000Z',
      },
    });
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-2',
        kind: 'agentMessage',
        text: 'Second update.',
        createdAt: '2025-02-01T00:00:02.000Z',
      },
    });
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-1',
        kind: 'agentMessage',
        text: 'Duplicate.',
        createdAt: '2025-02-01T00:00:03.000Z',
      },
    });
    const meter = {
      contextTokens: 38200,
      contextWindow: 200000,
      contextPercent: 19.1,
      sessionTokens: 1234,
    };
    worker.emit({ type: 'conversation-stats', meter });

    const snapshot = await harness.manager.getConversationSnapshot('a1');
    expect(snapshot.working).toBe(true);
    expect(snapshot.meter).toEqual(meter);
    expect(snapshot.entries.map((entry) => entry.kind)).toEqual(['agentMessage', 'agentMessage']);
    expect(
      snapshot.entries.map((entry) => (entry.kind === 'agentMessage' ? entry.text : '')),
    ).toEqual(['First update.', 'Second update.']);

    worker.emit({ type: 'state', generating: false, queue: { steering: [], followUp: [] } });
    expect((await harness.manager.getConversationSnapshot('a1')).working).toBe(false);

    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-3',
        kind: 'silentTurn',
        text: 'ignored copy',
        createdAt: '2025-02-01T00:00:04.000Z',
      },
    });
    const withSilent = await harness.manager.getConversationSnapshot('a1');
    expect(withSilent.entries.at(-1)).toMatchObject({
      kind: 'silentTurn',
      text: CONVERSATION_SILENT_TURN_TEXT,
    });
  });

  it('pushes Conversation snapshot changes including stats only when changed', async () => {
    const harness = createHarness();
    await harness.refresh();
    harness.manager.focusSession('a1');
    const worker = requireWorker(harness);
    const pushes: ConversationSnapshot[] = [];
    harness.manager.onConversationChanged((snapshot) => {
      pushes.push(snapshot);
    });

    const meter = {
      contextTokens: 100,
      contextWindow: 200000,
      contextPercent: 0.1,
      sessionTokens: 50,
    };
    worker.emit({ type: 'conversation-stats', meter });
    worker.emit({ type: 'conversation-stats', meter });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.meter).toEqual(meter);

    worker.emit({
      type: 'conversation-stats',
      meter: { ...meter, contextTokens: 200, contextPercent: 0.2 },
    });
    expect(pushes).toHaveLength(2);
    expect(pushes.at(-1)?.meter?.contextTokens).toBe(200);
  });

  it('records human Conversation Messages and routes mode-specific input sequences to the worker', async () => {
    const harness = createHarness();
    await harness.refresh();
    harness.manager.focusSession('a1');
    const worker = requireWorker(harness);
    worker.sent.length = 0;

    expect(harness.manager.sendConversationMessage('a1', '  Hello there  ', 'send')).toBe(true);
    expect(worker.sent.at(-1)).toEqual({
      type: 'input',
      data: 'Hello there\r',
      origin: 'conversation',
    });

    expect(harness.manager.sendConversationMessage('a1', '   ')).toBe(false);
    expect(harness.manager.sendConversationMessage('a1', 'x'.repeat(8001))).toBe(false);
    expect(harness.manager.sendConversationMessage('a1', 'Hello', 'other' as never)).toBe(false);
    expect(harness.manager.sendConversationMessage('missing', 'Hello')).toBe(false);

    worker.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    worker.sent.length = 0;
    expect(harness.manager.sendConversationMessage('a1', 'Wait your turn', 'queue')).toBe(true);
    expect(worker.sent.at(-1)).toEqual({
      type: 'input',
      data: 'Wait your turn\r',
      origin: 'conversation',
    });
    expect(harness.manager.sendConversationMessage('a1', 'Change course', 'steer')).toBe(true);
    expect(worker.sent.at(-1)).toEqual({
      type: 'input',
      data: 'Change course\x1b\r',
      origin: 'conversation',
    });

    const snapshot = await harness.manager.getConversationSnapshot('a1');
    const humans = snapshot.entries.filter((entry) => entry.kind === 'humanMessage');
    expect(humans.map((entry) => entry.text)).toEqual([
      'Hello there',
      'Wait your turn',
      'Change course',
    ]);
  });

  it('blocks human Conversation Messages while a Questionnaire is pending', async () => {
    const harness = createHarness();
    await harness.refresh();
    harness.manager.focusSession('a1');
    const worker = requireWorker(harness);

    worker.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire });
    const workerSentBefore = worker.sent.length;

    expect(harness.manager.sendConversationMessage('a1', 'Blocked')).toBe(false);
    expect(worker.sent.length).toBe(workerSentBefore);
    expect(
      (await harness.manager.getConversationSnapshot('a1')).pendingQuestionnaire,
    ).toMatchObject({
      id: 'q-1',
    });

    expect(harness.manager.dismissQuestionnaire('a1', 'q-1')).toBe(true);
    expect(harness.manager.sendConversationMessage('a1', 'Now allowed')).toBe(true);
    const snapshot = await harness.manager.getConversationSnapshot('a1');
    expect(snapshot.pendingQuestionnaire).toBeNull();
    expect(snapshot.entries.some((entry) => entry.kind === 'humanMessage')).toBe(true);
  });

  it('clears working on exit, archive and worker replacement while keeping Conversation records', async () => {
    const harness = createHarness();
    await harness.refresh();
    harness.manager.focusSession('a1');
    const worker = requireWorker(harness);
    worker.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-1',
        kind: 'agentMessage',
        text: 'Persisted message.',
        createdAt: '2025-02-01T00:00:01.000Z',
      },
    });
    expect((await harness.manager.getConversationSnapshot('a1')).working).toBe(true);

    worker.emitExit(0);
    expect((await harness.manager.getConversationSnapshot('a1')).working).toBe(false);

    expect(harness.manager.focusSession('a1')).toBe(true);
    expect(harness.workers).toHaveLength(2);
    const replacement = harness.workers[1];
    if (replacement === undefined) {
      throw new Error('replacement worker was not spawned');
    }
    replacement.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    expect((await harness.manager.getConversationSnapshot('a1')).working).toBe(true);

    expect(await harness.manager.archiveSession('a1')).toBe(true);
    const archived = await harness.manager.getConversationSnapshot('a1');
    expect(archived.working).toBe(false);
    expect(archived.entries.map((entry) => entry.kind)).toContain('agentMessage');

    harness.manager.unarchiveSession('a1');
    expect(
      (await harness.manager.getConversationSnapshot('a1')).entries.map((e) => e.kind),
    ).toContain('agentMessage');
  });

  it('loads legacy turns from the Session transcript and cuts them off at the first Conversation record', async () => {
    const directory = tempDirectory();
    const transcriptPath = path.join(directory, 'a1.jsonl');
    writeFileSync(
      transcriptPath,
      jsonl([
        {
          type: 'session',
          version: 3,
          id: 'a1',
          timestamp: '2025-01-01T00:00:00.000Z',
          cwd: '/work/alpha',
        },
        {
          type: 'message',
          id: 'e1',
          parentId: null,
          timestamp: '2025-01-01T00:00:01.000Z',
          message: { role: 'user', content: 'Old prompt', timestamp: 1 },
        },
        {
          type: 'message',
          id: 'e2',
          parentId: 'e1',
          timestamp: '2025-01-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Old answer.' }],
            stopReason: 'stop',
            timestamp: 2,
          },
        },
        {
          type: 'message',
          id: 'e3',
          parentId: 'e2',
          timestamp: '2025-06-01T00:00:01.000Z',
          message: { role: 'user', content: 'New prompt', timestamp: 3 },
        },
        {
          type: 'message',
          id: 'e4',
          parentId: 'e3',
          timestamp: '2025-06-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'New answer.' }],
            stopReason: 'stop',
            timestamp: 4,
          },
        },
      ]),
      'utf8',
    );
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: transcriptPath,
          workingDirectory: '/work/alpha',
          modifiedAt: '2025-06-01T00:00:02.000Z',
        },
      ],
    });
    await harness.refresh();

    const initial = await harness.manager.getConversationSnapshot('a1');
    expect(initial.legacy).toBe(true);
    expect(initial.legacyTurns).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
      { role: 'user', text: 'New prompt' },
      { role: 'assistant', text: 'New answer.' },
    ]);

    expect(harness.manager.focusSession('a1')).toBe(true);
    harness.setNow('2025-06-01T00:00:00.000Z');
    expect(harness.manager.sendConversationMessage('a1', 'Written in the Conversation')).toBe(true);

    const afterRecord = await harness.manager.getConversationSnapshot('a1');
    expect(afterRecord.entries.some((entry) => entry.kind === 'humanMessage')).toBe(true);
    expect(afterRecord.legacyTurns).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
    ]);
  });

  it('keeps the first talk-era turn out of the legacy block when its first record is agent-authored', async () => {
    const directory = tempDirectory();
    const transcriptPath = path.join(directory, 'a1.jsonl');
    writeFileSync(
      transcriptPath,
      jsonl([
        {
          type: 'session',
          version: 3,
          id: 'a1',
          timestamp: '2025-01-01T00:00:00.000Z',
          cwd: '/work/alpha',
        },
        {
          type: 'message',
          id: 'e1',
          parentId: null,
          timestamp: '2025-01-01T00:00:01.000Z',
          message: { role: 'user', content: 'Old prompt', timestamp: 1 },
        },
        {
          type: 'message',
          id: 'e2',
          parentId: 'e1',
          timestamp: '2025-01-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Old answer.' }],
            stopReason: 'stop',
            timestamp: 2,
          },
        },
        {
          type: 'message',
          id: 'e3',
          parentId: 'e2',
          timestamp: '2025-06-01T00:00:01.000Z',
          message: { role: 'user', content: 'New prompt', timestamp: 3 },
        },
        {
          type: 'message',
          id: 'e4',
          parentId: 'e3',
          timestamp: '2025-06-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'New answer.' }],
            stopReason: 'stop',
            timestamp: 4,
          },
        },
      ]),
      'utf8',
    );
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: transcriptPath,
          workingDirectory: '/work/alpha',
          modifiedAt: '2025-06-01T00:00:02.000Z',
        },
      ],
    });
    await harness.refresh();
    expect(harness.manager.focusSession('a1')).toBe(true);
    const worker = requireWorker(harness);
    harness.setNow('2025-06-01T00:00:03.000Z');
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-1',
        kind: 'agentMessage',
        text: 'Talk reply.',
        createdAt: '2025-06-01T00:00:03.000Z',
      },
    });

    const snapshot = await harness.manager.getConversationSnapshot('a1');
    expect(snapshot.entries.some((entry) => entry.kind === 'agentMessage')).toBe(true);
    expect(snapshot.legacyTurns).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
    ]);
  });

  it('keeps the first talk-era turn out of the legacy block when its first record is a silent turn', async () => {
    const directory = tempDirectory();
    const transcriptPath = path.join(directory, 'a1.jsonl');
    writeFileSync(
      transcriptPath,
      jsonl([
        {
          type: 'session',
          version: 3,
          id: 'a1',
          timestamp: '2025-01-01T00:00:00.000Z',
          cwd: '/work/alpha',
        },
        {
          type: 'message',
          id: 'e1',
          parentId: null,
          timestamp: '2025-01-01T00:00:01.000Z',
          message: { role: 'user', content: 'Old prompt', timestamp: 1 },
        },
        {
          type: 'message',
          id: 'e2',
          parentId: 'e1',
          timestamp: '2025-01-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Old answer.' }],
            stopReason: 'stop',
            timestamp: 2,
          },
        },
        {
          type: 'message',
          id: 'e3',
          parentId: 'e2',
          timestamp: '2025-06-01T00:00:01.000Z',
          message: { role: 'user', content: 'Silent-era prompt', timestamp: 3 },
        },
        {
          type: 'message',
          id: 'e4',
          parentId: 'e3',
          timestamp: '2025-06-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Silent-era answer.' }],
            stopReason: 'stop',
            timestamp: 4,
          },
        },
      ]),
      'utf8',
    );
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: transcriptPath,
          workingDirectory: '/work/alpha',
          modifiedAt: '2025-06-01T00:00:02.000Z',
        },
      ],
    });
    await harness.refresh();
    expect(harness.manager.focusSession('a1')).toBe(true);
    const worker = requireWorker(harness);
    harness.setNow('2025-06-01T00:00:03.000Z');
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-silent',
        kind: 'silentTurn',
        text: 'The agent ended its turn without a conversation message.',
        createdAt: '2025-06-01T00:00:03.000Z',
      },
    });

    const snapshot = await harness.manager.getConversationSnapshot('a1');
    expect(snapshot.legacyTurns).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
    ]);
  });

  it('refreshes the legacy block when the first Conversation record appears and when the transcript grows', async () => {
    const directory = tempDirectory();
    const transcriptPath = path.join(directory, 'a1.jsonl');
    const entry = (id: string, timestamp: string, message: Record<string, unknown>): unknown => ({
      type: 'message',
      id,
      parentId: null,
      timestamp,
      message,
    });
    const legacyLines = [
      {
        type: 'session',
        version: 3,
        id: 'a1',
        timestamp: '2025-01-01T00:00:00.000Z',
        cwd: '/work/alpha',
      },
      entry('e1', '2025-01-01T00:00:01.000Z', {
        role: 'user',
        content: 'Old prompt',
        timestamp: 1,
      }),
      entry('e2', '2025-01-01T00:00:02.000Z', {
        role: 'assistant',
        content: [{ type: 'text', text: 'Old answer.' }],
        stopReason: 'stop',
        timestamp: 2,
      }),
    ];
    writeFileSync(transcriptPath, jsonl(legacyLines), 'utf8');
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: transcriptPath,
          workingDirectory: '/work/alpha',
          modifiedAt: '2025-01-01T00:00:02.000Z',
        },
      ],
    });
    await harness.refresh();
    const initial = await harness.manager.getConversationSnapshot('a1');
    expect(initial.legacyTurns).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
    ]);

    writeFileSync(
      transcriptPath,
      jsonl([
        ...legacyLines,
        entry('e3', '2025-05-01T00:00:01.000Z', {
          role: 'user',
          content: 'Second legacy prompt',
          timestamp: 3,
        }),
        entry('e4', '2025-05-01T00:00:02.000Z', {
          role: 'assistant',
          content: [{ type: 'text', text: 'Second legacy answer.' }],
          stopReason: 'stop',
          timestamp: 4,
        }),
      ]),
      'utf8',
    );
    const grown = await harness.manager.getConversationSnapshot('a1');
    expect(grown.legacyTurns).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
      { role: 'user', text: 'Second legacy prompt' },
      { role: 'assistant', text: 'Second legacy answer.' },
    ]);

    writeFileSync(
      transcriptPath,
      jsonl([
        ...legacyLines,
        entry('e3', '2025-05-01T00:00:01.000Z', {
          role: 'user',
          content: 'Second legacy prompt',
          timestamp: 3,
        }),
        entry('e4', '2025-05-01T00:00:02.000Z', {
          role: 'assistant',
          content: [{ type: 'text', text: 'Second legacy answer.' }],
          stopReason: 'stop',
          timestamp: 4,
        }),
        entry('e5', '2025-06-01T00:00:01.000Z', {
          role: 'user',
          content: 'Talk-era prompt',
          timestamp: 5,
        }),
        entry('e6', '2025-06-01T00:00:02.000Z', {
          role: 'assistant',
          content: [{ type: 'text', text: 'Talk-era answer.' }],
          stopReason: 'stop',
          timestamp: 6,
        }),
      ]),
      'utf8',
    );
    const snapshots: ConversationSnapshot[] = [];
    harness.conversations.onChanged((snapshot) => {
      if (snapshot.sessionId === 'a1') {
        snapshots.push(snapshot);
      }
    });
    expect(harness.manager.focusSession('a1')).toBe(true);
    const worker = requireWorker(harness);
    harness.setNow('2025-06-01T00:00:03.000Z');
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-1',
        kind: 'agentMessage',
        text: 'Talk reply.',
        createdAt: '2025-06-01T00:00:03.000Z',
      },
    });
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const latest = snapshots.at(-1);
      if (
        latest?.entries.some((item) => item.kind === 'agentMessage') === true &&
        latest.legacyTurns.length === 2
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const latest = snapshots.at(-1);
    expect(latest?.entries.some((item) => item.kind === 'agentMessage')).toBe(true);
    expect(latest?.legacyTurns).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
      { role: 'user', text: 'Second legacy prompt' },
      { role: 'assistant', text: 'Second legacy answer.' },
    ]);
  });

  it('returns an empty legacy projection for a Session whose transcript file is missing', async () => {
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: '/missing/a1.jsonl',
          workingDirectory: '/work/alpha',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ],
    });
    await harness.refresh();

    const snapshot = await harness.manager.getConversationSnapshot('a1');
    expect(snapshot.legacyTurns).toEqual([]);
    expect(snapshot.legacy).toBe(false);
    expect((await harness.manager.getConversationSnapshot('unknown')).entries).toEqual([]);
  });

  it('records a Conversation message before the worker reports a pending Questionnaire', async () => {
    const harness = createHarness();
    await harness.refresh();
    harness.manager.focusSession('a1');
    const worker = requireWorker(harness);

    expect(harness.manager.sendConversationMessage('a1', 'First message')).toBe(true);
    worker.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire });
    const snapshot = await harness.manager.getConversationSnapshot('a1');
    expect(snapshot.entries.some((entry) => entry.kind === 'humanMessage')).toBe(true);
    expect(snapshot.pendingQuestionnaire?.id).toBe('q-1');
    expect(snapshot.entries.some((entry) => entry.kind === 'humanMessage')).toBe(true);
  });
});

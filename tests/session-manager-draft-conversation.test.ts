import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore } from '../src/main/app-state';
import { createAttachmentStore } from '../src/main/attachment-store';
import { createConversationStore } from '../src/main/conversation-store';
import type { ConversationStore } from '../src/main/conversation-store';
import { createQuestionnaireStore } from '../src/main/questionnaire-store';
import { createSessionManager } from '../src/main/session-manager';
import type { SessionManager, SessionWorker } from '../src/main/session-manager';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import type { ConversationSnapshot } from '../src/shared/conversation';
import type { MainToWorkerMessage } from '../src/shared/session-worker-protocol';

interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  emit(message: unknown): void;
}

interface Workspace {
  readonly directory: string;
  readonly statePath: string;
  readonly transcriptPath: string;
}

interface Harness {
  readonly manager: SessionManager;
  readonly conversations: ConversationStore;
  readonly workers: readonly FakeWorker[];
  readonly directories: Set<string>;
  readonly workspace: Workspace;
  refresh(): Promise<void>;
}

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function createWorkspace(): Workspace {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-draft-conversation-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    directory,
    statePath: path.join(directory, APP_STATE_FILENAME),
    transcriptPath: path.join(directory, 'new-1.jsonl'),
  };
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
  };
  workers.push(worker);
  return worker;
}

function createHarness(
  options: {
    readonly workspace?: Workspace;
    readonly discovered?: readonly DiscoveredSession[];
    readonly now?: string;
    readonly createSessionId?: () => string;
  } = {},
): Harness {
  const workspace = options.workspace ?? createWorkspace();
  const appState = createStateStore(workspace.statePath, () => undefined);
  const attachments = createAttachmentStore({ appState, logError: () => undefined });
  const currentNow = options.now ?? '2025-02-01T00:00:00.000Z';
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
  const sessionStore = createSessionStore({
    appState,
    discover: () => Promise.resolve(options.discovered ?? []),
    logError: () => undefined,
  });
  const workers: FakeWorker[] = [];
  const directories = new Set(['/work/brand-new']);
  const manager = createSessionManager({
    store: sessionStore,
    attachments,
    questionnaires,
    conversations,
    spawnWorker: () => createFakeWorker(workers),
    directoryExists: (candidate) => directories.has(candidate),
    stopTimeoutMs: 20,
    readyTimeoutMs: 200,
    createSessionId: options.createSessionId ?? (() => 'new-1'),
    now: () => new Date(currentNow),
  });
  return {
    manager,
    conversations,
    workers,
    directories,
    workspace,
    refresh: async () => {
      await sessionStore.refresh();
    },
  };
}

function requireWorker(harness: Harness, index = 0): FakeWorker {
  const worker = harness.workers[index];
  if (worker === undefined) {
    throw new Error('no worker was spawned');
  }
  return worker;
}

type ObservedEvent =
  | { readonly type: 'conversation'; readonly snapshot: ConversationSnapshot }
  | { readonly type: 'catalog'; readonly sessionIds: readonly string[] };

describe('SessionManager Draft Session first prompt', () => {
  it('records the first prompt as the opening You message before catalog notification', async () => {
    const harness = createHarness();
    await harness.refresh();

    const events: ObservedEvent[] = [];
    harness.manager.onConversationChanged((snapshot) => {
      events.push({ type: 'conversation', snapshot });
    });
    harness.manager.onCatalogChanged((catalog) => {
      events.push({ type: 'catalog', sessionIds: catalog.sessions.map((session) => session.id) });
    });

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: '  Open the first conversation  ',
    });
    const worker = requireWorker(harness);
    worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: harness.workspace.transcriptPath,
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });

    const conversationEvent = events.find(
      (event) => event.type === 'conversation' && event.snapshot.sessionId === 'new-1',
    );
    expect(conversationEvent?.type).toBe('conversation');
    expect(
      conversationEvent?.type === 'conversation' && conversationEvent.snapshot.entries,
    ).toEqual([
      expect.objectContaining({ kind: 'humanMessage', text: 'Open the first conversation' }),
    ]);
    const conversationIndex = events.findIndex(
      (event) => event.type === 'conversation' && event.snapshot.sessionId === 'new-1',
    );
    const catalogIndex = events.findIndex(
      (event) => event.type === 'catalog' && event.sessionIds.includes('new-1'),
    );
    expect(conversationIndex).toBeGreaterThan(-1);
    expect(catalogIndex).toBeGreaterThan(-1);
    expect(conversationIndex).toBeLessThan(catalogIndex);

    const snapshot = await harness.manager.getConversationSnapshot('new-1');
    expect(snapshot.entries).toEqual([
      expect.objectContaining({ kind: 'humanMessage', text: 'Open the first conversation' }),
    ]);
    expect(snapshot.legacy).toBe(false);
    expect(snapshot.legacyTurns).toEqual([]);
    expect(worker.sent.at(-1)).toEqual({ type: 'submit', text: 'Open the first conversation' });
  });

  it('keeps the first prompt out of the legacy block and keeps it after a later agent message', async () => {
    const harness = createHarness();
    await harness.refresh();

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'First prompt',
    });
    const worker = requireWorker(harness);
    worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: harness.workspace.transcriptPath,
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });

    writeFileSync(
      harness.workspace.transcriptPath,
      jsonl([
        {
          type: 'session',
          version: 3,
          id: 'new-1',
          timestamp: '2025-02-01T00:00:00.000Z',
          cwd: '/work/brand-new',
        },
        {
          type: 'message',
          id: 'e1',
          parentId: null,
          timestamp: '2025-02-01T00:00:01.000Z',
          message: { role: 'user', content: 'First prompt', timestamp: 1 },
        },
        {
          type: 'message',
          id: 'e2',
          parentId: 'e1',
          timestamp: '2025-02-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'First answer.' }],
            stopReason: 'stop',
            timestamp: 2,
          },
        },
      ]),
      'utf8',
    );

    const beforeTalk = await harness.manager.getConversationSnapshot('new-1');
    expect(beforeTalk.legacy).toBe(false);
    expect(beforeTalk.legacyTurns).toEqual([]);
    expect(beforeTalk.entries).toEqual([
      expect.objectContaining({ kind: 'humanMessage', text: 'First prompt' }),
    ]);

    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-1',
        kind: 'agentMessage',
        text: 'Talk reply.',
        createdAt: '2025-02-01T00:00:03.000Z',
      },
    });
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-2',
        kind: 'silentTurn',
        text: 'Ignored copy.',
        createdAt: '2025-02-01T00:00:04.000Z',
      },
    });

    const afterTalk = await harness.manager.getConversationSnapshot('new-1');
    expect(afterTalk.legacy).toBe(false);
    expect(afterTalk.legacyTurns).toEqual([]);
    expect(
      afterTalk.entries.map((entry) => (entry.kind === 'humanMessage' ? entry.text : entry.kind)),
    ).toEqual(['First prompt', 'agentMessage', 'silentTurn']);
  });

  it('persists the first prompt so it survives reload and appears once', async () => {
    const workspace = createWorkspace();
    const first = createHarness({ workspace });
    await first.refresh();

    const pending = first.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Persisted prompt',
    });
    const worker = requireWorker(first);
    worker.emit({ type: 'ready', sessionId: 'new-1', sessionFile: workspace.transcriptPath });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });
    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'w-1',
        kind: 'agentMessage',
        text: 'Agent reply.',
        createdAt: '2025-02-01T00:00:03.000Z',
      },
    });
    writeFileSync(
      workspace.transcriptPath,
      jsonl([
        {
          type: 'session',
          version: 3,
          id: 'new-1',
          timestamp: '2025-02-01T00:00:00.000Z',
          cwd: '/work/brand-new',
        },
        {
          type: 'message',
          id: 'e1',
          parentId: null,
          timestamp: '2025-02-01T00:00:01.000Z',
          message: { role: 'user', content: 'Persisted prompt', timestamp: 1 },
        },
      ]),
      'utf8',
    );

    const reloaded = createHarness({
      workspace,
      discovered: [
        {
          id: 'new-1',
          path: workspace.transcriptPath,
          workingDirectory: '/work/brand-new',
          modifiedAt: '2025-02-01T00:00:03.000Z',
        },
      ],
    });
    await reloaded.refresh();

    const snapshot = await reloaded.manager.getConversationSnapshot('new-1');
    expect(snapshot.legacy).toBe(false);
    expect(snapshot.legacyTurns).toEqual([]);
    expect(
      snapshot.entries.map((entry) => (entry.kind === 'humanMessage' ? entry.text : entry.kind)),
    ).toEqual(['Persisted prompt', 'agentMessage']);
    expect(
      snapshot.entries.filter(
        (entry) => entry.kind === 'humanMessage' && entry.text === 'Persisted prompt',
      ),
    ).toHaveLength(1);
  });

  it('ignores worker-originated human records for the new Session', async () => {
    const harness = createHarness();
    await harness.refresh();

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Only one human record',
    });
    const worker = requireWorker(harness);
    worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: harness.workspace.transcriptPath,
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });

    worker.emit({
      type: 'conversation-message',
      record: {
        id: 'spoofed-1',
        kind: 'humanMessage',
        text: 'Spoofed human message.',
        createdAt: '2025-02-01T00:00:03.000Z',
      },
    });

    const snapshot = await harness.manager.getConversationSnapshot('new-1');
    expect(snapshot.entries).toEqual([
      expect.objectContaining({ kind: 'humanMessage', text: 'Only one human record' }),
    ]);
  });

  it('records the first prompt when the send reuses a prepared Draft worker', async () => {
    const harness = createHarness();
    await harness.refresh();

    const prepared = harness.manager.prepareDraft('/work/brand-new');
    const worker = requireWorker(harness);
    worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: harness.workspace.transcriptPath,
    });
    worker.emit({ type: 'commands', commands: [] });
    await expect(prepared).resolves.toEqual([]);

    await expect(
      harness.manager.sendDraft({ workingDirectory: '/work/brand-new', prompt: 'Prepared prompt' }),
    ).resolves.toEqual({ ok: true, sessionId: 'new-1' });

    expect(harness.workers).toHaveLength(1);
    const snapshot = await harness.manager.getConversationSnapshot('new-1');
    expect(snapshot.entries).toEqual([
      expect.objectContaining({ kind: 'humanMessage', text: 'Prepared prompt' }),
    ]);
  });

  it('records nothing when the Draft Session fails to start', async () => {
    const harness = createHarness();
    await harness.refresh();

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Never sent',
    });
    requireWorker(harness).emit({ type: 'error', message: 'pi failed to start' });

    await expect(pending).resolves.toEqual({ ok: false, error: 'pi failed to start' });
    const snapshot = await harness.manager.getConversationSnapshot('new-1');
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.legacy).toBe(false);
  });
});

function jsonl(lines: readonly unknown[]): string {
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
}

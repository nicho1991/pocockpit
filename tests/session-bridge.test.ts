import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserWindow, IpcMain } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore, readAppState } from '../src/main/app-state';
import { createSessionManager } from '../src/main/session-manager';
import type { SessionWorker } from '../src/main/session-manager';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import { registerSessionBridge } from '../src/main/session-bridge';
import {
  IPC_CHANNELS,
  parseCatalogSnapshot,
  parseSessionTerminalOutput,
} from '../src/shared/bridge';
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
  on(channel: string, listener: EventListener): void;
  handle(channel: string, listener: EventListener): void;
}

interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  emit(message: unknown): void;
}

interface Harness {
  readonly directory: string;
  readonly statePath: string;
  readonly fakeIpc: FakeIpc;
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly workers: FakeWorker[];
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
    project: '/work/alpha',
    name: 'Alpha work',
    modifiedAt: '2025-01-02T00:00:00.000Z',
  },
  {
    id: 'b1',
    path: '/pi/b1.jsonl',
    project: '/work/beta',
    firstMessage: 'Beta work',
    modifiedAt: '2025-01-01T00:00:00.000Z',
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

function createHarness(
  options: { readonly discovered?: (directory: string) => readonly DiscoveredSession[] } = {},
): Harness {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-session-bridge-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const statePath = path.join(directory, APP_STATE_FILENAME);
  const appState = createStateStore(statePath, () => undefined);
  const sessionStore = createSessionStore({
    appState,
    discover: () => Promise.resolve(options.discovered?.(directory) ?? discoveredSessions),
    logError: () => undefined,
  });
  const workers: FakeWorker[] = [];
  const manager = createSessionManager({
    store: sessionStore,
    spawnWorker: () => createFakeWorker(workers),
    directoryExists: () => true,
    stopTimeoutMs: 10,
  });
  const onHandlers = new Map<string, EventListener>();
  const handleHandlers = new Map<string, EventListener>();
  const fakeIpc: FakeIpc = {
    onHandlers,
    handleHandlers,
    on(channel, listener) {
      onHandlers.set(channel, listener);
    },
    handle(channel, listener) {
      handleHandlers.set(channel, listener);
    },
  };
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  registerSessionBridge(fakeIpc as unknown as IpcMain, () => window, manager);
  return {
    directory,
    statePath,
    fakeIpc,
    sender,
    foreignSender,
    workers,
    async refresh() {
      await sessionStore.refresh();
    },
  };
}

function requireOn(fakeIpc: FakeIpc, channel: string): EventListener {
  const listener = fakeIpc.onHandlers.get(channel);
  if (listener === undefined) {
    throw new Error(`no IPC listener registered for ${channel}`);
  }
  return listener;
}

function requireHandle(fakeIpc: FakeIpc, channel: string): EventListener {
  const listener = fakeIpc.handleHandlers.get(channel);
  if (listener === undefined) {
    throw new Error(`no IPC handler registered for ${channel}`);
  }
  return listener;
}

function writePiTranscript(filePath: string, sessionId: string, cwd: string): void {
  writeFileSync(
    filePath,
    `${JSON.stringify({
      type: 'session',
      version: 3,
      id: sessionId,
      timestamp: '2025-01-01T00:00:00.000Z',
      cwd,
    })}\n`,
  );
}

function createTranscriptHarness(): Harness {
  return createHarness({
    discovered: (directory) => {
      const transcript = path.join(directory, 'a1.jsonl');
      writePiTranscript(transcript, 'a1', '/work/alpha');
      return [
        {
          id: 'a1',
          path: transcript,
          project: '/work/alpha',
          name: 'Alpha work',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ];
    },
  });
}

describe('session bridge', () => {
  it('returns the discovered catalog only to the main window', async () => {
    const harness = createHarness();
    await harness.refresh();
    const handler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet);

    const payload = await handler({ sender: harness.sender });
    const snapshot = parseCatalogSnapshot(payload);

    expect(snapshot?.sessions.map((session) => [session.id, session.title])).toEqual([
      ['a1', 'Alpha work'],
      ['b1', 'Beta work'],
    ]);
    expect(await handler({ sender: harness.foreignSender })).toBeNull();
  });

  it('persists focus, starts a worker and broadcasts the catalog to the window', async () => {
    const harness = createHarness();
    await harness.refresh();
    const listener = requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession);

    listener({ sender: harness.sender }, 'b1');

    expect(readAppState(harness.statePath, () => undefined)).toEqual({
      catalog: {
        sessions: [
          { id: 'a1', path: '/pi/a1.jsonl', project: '/work/alpha', archived: false },
          { id: 'b1', path: '/pi/b1.jsonl', project: '/work/beta', archived: false },
        ],
        focusedSessionId: 'b1',
        selectedProject: '/work/beta',
      },
    });
    const broadcast = harness.sender.sent.at(-1);
    expect(broadcast?.channel).toBe(IPC_CHANNELS.catalogChanged);
    expect(parseCatalogSnapshot(broadcast?.payload)?.focusedSessionId).toBe('b1');
    expect(parseCatalogSnapshot(broadcast?.payload)?.sessions[1]?.running).toBe(true);
    expect(harness.workers).toHaveLength(1);
  });

  it('persists the selected Project and ignores invalid or foreign selections', async () => {
    const harness = createHarness();
    await harness.refresh();
    const listener = requireOn(harness.fakeIpc, IPC_CHANNELS.catalogSelectProject);

    listener({ sender: harness.sender }, '/work/alpha');
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.selectedProject).toBe(
      '/work/alpha',
    );

    harness.sender.sent.length = 0;
    listener({ sender: harness.sender }, '/work/nowhere');
    listener({ sender: harness.sender }, '');
    listener({ sender: harness.sender }, 42);
    listener({ sender: harness.foreignSender }, '/work/beta');

    expect(harness.sender.sent).toEqual([]);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.selectedProject).toBe(
      '/work/alpha',
    );
  });

  it('routes terminal input, resize and output by Session identity over IPC', async () => {
    const harness = createHarness();
    await harness.refresh();
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'a1');
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'b1');
    const [alpha, beta] = harness.workers;

    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalReady)(
      { sender: harness.sender },
      { sessionId: 'a1', size: { cols: 120, rows: 30 } },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalInput)(
      { sender: harness.sender },
      { sessionId: 'a1', data: 'alpha-key' },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalResize)(
      { sender: harness.sender },
      { sessionId: 'b1', size: { cols: 90, rows: 25 } },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalInput)(
      { sender: harness.sender },
      { sessionId: 'a1', data: '' },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalInput)(
      { sender: harness.foreignSender },
      { sessionId: 'a1', data: 'foreign' },
    );

    expect(alpha?.sent.some((m) => m.type === 'resize' && m.cols === 120)).toBe(true);
    expect(alpha?.sent).toContainEqual({ type: 'input', data: 'alpha-key' });
    expect(alpha?.sent.some((m) => m.type === 'input' && m.data === 'foreign')).toBe(false);
    expect(beta?.sent).toContainEqual({ type: 'resize', cols: 90, rows: 25 });
    expect(beta?.sent.some((m) => m.type === 'input')).toBe(false);

    const before = harness.sender.sent.length;
    alpha?.emit({ type: 'output', data: 'alpha-stream' });
    beta?.emit({ type: 'output', data: 'beta-stream' });
    const outputs = harness.sender.sent
      .slice(before)
      .filter((entry) => entry.channel === IPC_CHANNELS.terminalOutput)
      .map((entry) => parseSessionTerminalOutput(entry.payload));
    expect(outputs).toEqual([
      { sessionId: 'a1', data: 'alpha-stream' },
      { sessionId: 'b1', data: 'beta-stream' },
    ]);
  });

  it('routes queued message removal over IPC and ignores invalid targets', async () => {
    const harness = createHarness();
    await harness.refresh();
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'a1');
    const worker = harness.workers[0];
    worker?.emit({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: ['first', 'middle', 'last'] },
    });
    const removeListener = requireOn(harness.fakeIpc, IPC_CHANNELS.catalogRemoveQueuedMessage);

    removeListener(
      { sender: harness.sender },
      { sessionId: 'a1', kind: 'followUp', index: 1, text: 'middle' },
    );
    expect(worker?.sent).toContainEqual({
      type: 'remove-queued',
      kind: 'followUp',
      index: 1,
      text: 'middle',
    });

    const before = worker?.sent.filter((message) => message.type === 'remove-queued').length;
    removeListener(
      { sender: harness.foreignSender },
      { sessionId: 'a1', kind: 'followUp', index: 0, text: 'first' },
    );
    removeListener(
      { sender: harness.sender },
      { sessionId: 'a1', kind: 'followUp', index: 0, text: 'stale' },
    );
    removeListener(
      { sender: harness.sender },
      { sessionId: 'a1', kind: 'followUp', index: 9, text: 'last' },
    );
    removeListener({ sender: harness.sender }, { sessionId: 'a1', kind: 'followUp', index: 0 });
    removeListener({ sender: harness.sender }, 'not-a-target');
    expect(worker?.sent.filter((message) => message.type === 'remove-queued')).toHaveLength(
      before ?? 0,
    );
  });

  it('renames a Session through IPC and broadcasts the updated catalog', async () => {
    const harness = createTranscriptHarness();
    await harness.refresh();
    const handler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogRenameSession);

    const result = await handler(
      { sender: harness.sender },
      { sessionId: 'a1', title: '  Release   notes  ' },
    );

    expect(result).toBe(true);
    const broadcast = harness.sender.sent.at(-1);
    expect(broadcast?.channel).toBe(IPC_CHANNELS.catalogChanged);
    expect(
      parseCatalogSnapshot(broadcast?.payload)?.sessions.map((session) => session.title),
    ).toEqual(['Release notes']);
    const snapshot = parseCatalogSnapshot(
      await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(snapshot?.sessions.map((session) => session.title)).toEqual(['Release notes']);
  });

  it('ignores foreign senders and invalid rename payloads without broadcasting', async () => {
    const harness = createTranscriptHarness();
    await harness.refresh();
    const handler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogRenameSession);

    const foreign = await handler(
      { sender: harness.foreignSender },
      { sessionId: 'a1', title: 'Release notes' },
    );
    expect(foreign).toBe(false);
    for (const payload of [
      null,
      undefined,
      'a1',
      {},
      { sessionId: '', title: 'Release notes' },
      { sessionId: 'a1', title: '   ' },
      { sessionId: 'a1', title: 7 },
      { sessionId: 'a1', title: 'x'.repeat(61) },
    ]) {
      expect(await handler({ sender: harness.sender }, payload)).toBe(false);
    }

    expect(harness.sender.sent).toEqual([]);
    const snapshot = parseCatalogSnapshot(
      await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(snapshot?.sessions.map((session) => session.title)).toEqual(['Alpha work']);
  });

  it('returns false without broadcasting when the manager cannot rename', async () => {
    const harness = createHarness();
    await harness.refresh();
    const handler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogRenameSession);

    const result = await handler(
      { sender: harness.sender },
      { sessionId: 'a1', title: 'Release notes' },
    );

    expect(result).toBe(false);
    expect(harness.sender.sent).toEqual([]);
  });

  it('archives and unarchives Sessions through IPC', async () => {
    const harness = createHarness();
    await harness.refresh();
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'a1');

    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogArchiveSession)(
      { sender: harness.sender },
      'a1',
    );
    const snapshot = parseCatalogSnapshot(
      requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(snapshot?.sessions.find((session) => session.id === 'a1')?.archived).toBe(true);
    expect(harness.workers[0]?.sent.some((m) => m.type === 'stop')).toBe(true);

    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogUnarchiveSession)(
      { sender: harness.sender },
      'a1',
    );
    const restored = parseCatalogSnapshot(
      requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(restored?.sessions.find((session) => session.id === 'a1')?.archived).toBe(false);

    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogArchiveSession)(
      { sender: harness.foreignSender },
      'b1',
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogUnarchiveSession)(
      { sender: harness.sender },
      '',
    );
    const after = parseCatalogSnapshot(
      requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(after?.sessions.find((session) => session.id === 'b1')?.archived).toBe(false);
  });
});

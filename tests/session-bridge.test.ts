import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserWindow, IpcMain } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore, readAppState } from '../src/main/app-state';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import { registerSessionBridge } from '../src/main/session-bridge';
import { IPC_CHANNELS, parseCatalogSnapshot } from '../src/shared/bridge';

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

interface Harness {
  readonly directory: string;
  readonly statePath: string;
  readonly fakeIpc: FakeIpc;
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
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

function createHarness(): Harness {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-session-bridge-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const statePath = path.join(directory, APP_STATE_FILENAME);
  const appState = createStateStore(statePath, () => undefined);
  const sessionStore = createSessionStore({
    appState,
    discover: () => Promise.resolve(discoveredSessions),
    logError: () => undefined,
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
  registerSessionBridge(fakeIpc as unknown as IpcMain, () => window, sessionStore);
  return {
    directory,
    statePath,
    fakeIpc,
    sender,
    foreignSender,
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

  it('persists focus and broadcasts the catalog to the window', async () => {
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
});

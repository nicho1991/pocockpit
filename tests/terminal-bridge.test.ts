import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserWindow, IpcMain } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  APP_STATE_FILENAME,
  createStateStore,
  readAppState,
  writeAppState,
} from '../src/main/app-state';
import type { AppState, AppStateStore } from '../src/main/app-state';
import { registerTerminalBridge } from '../src/main/terminal-bridge';
import { IPC_CHANNELS } from '../src/shared/bridge';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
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
  readonly statePath: string;
  readonly store: AppStateStore;
  readonly sessionStarts: string[];
  readonly fakeIpc: FakeIpc;
  readonly sender: FakeWebContents;
  shutdown(): Promise<void>;
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

function createFakeIpc(): FakeIpc {
  const onHandlers = new Map<string, EventListener>();
  const handleHandlers = new Map<string, EventListener>();
  return {
    onHandlers,
    handleHandlers,
    on(channel, listener) {
      onHandlers.set(channel, listener);
    },
    handle(channel, listener) {
      handleHandlers.set(channel, listener);
    },
  };
}

function createHarness(options: {
  readonly fallbackDirectory: string;
  readonly initialState: AppState | null;
}): Harness {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-bridge-'));
  const statePath = path.join(directory, APP_STATE_FILENAME);
  if (options.initialState !== null) {
    writeAppState(statePath, options.initialState);
  }
  const store = createStateStore(statePath, () => undefined);
  const sessionStarts: string[] = [];
  const fakeIpc = createFakeIpc();
  const sender: FakeWebContents = {
    send: () => undefined,
    isDestroyed: () => false,
  };
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const controller = registerTerminalBridge(fakeIpc as unknown as IpcMain, () => window, {
    resolveStartDirectory: () => store.getLastProject() ?? options.fallbackDirectory,
    recordLastProject: (cwd) => {
      store.saveLastProject(cwd);
    },
    startSession: (sessionOptions) => {
      sessionStarts.push(sessionOptions.cwd);
      let resolveDone: () => void = () => undefined;
      const done = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      return Promise.resolve({
        done,
        stop: (): Promise<void> => {
          resolveDone();
          return Promise.resolve();
        },
      });
    },
  });
  const cleanup = async (): Promise<void> => {
    await controller.shutdown();
    rmSync(directory, { recursive: true, force: true });
  };
  cleanups.push(cleanup);
  return {
    statePath,
    store,
    sessionStarts,
    fakeIpc,
    sender,
    shutdown: () => controller.shutdown(),
  };
}

function requireListener(fakeIpc: FakeIpc, channel: string): EventListener {
  const listener = fakeIpc.onHandlers.get(channel);
  if (listener === undefined) {
    throw new Error(`no IPC listener registered for ${channel}`);
  }
  return listener;
}

describe('terminal bridge session start', () => {
  it('records the resolved start directory as the last project when a session starts', async () => {
    const fallbackDirectory = path.join(tmpdir(), 'pocockpit-fallback-project');
    const harness = createHarness({ fallbackDirectory, initialState: null });

    expect(harness.store.getLastProject()).toBeNull();
    requireListener(harness.fakeIpc, IPC_CHANNELS.terminalReady)(
      { sender: harness.sender },
      {
        cols: 80,
        rows: 24,
      },
    );

    await vi.waitFor(() => {
      expect(harness.sessionStarts).toEqual([fallbackDirectory]);
    });
    expect(harness.store.getLastProject()).toBe(fallbackDirectory);
    expect(readAppState(harness.statePath)).toEqual({ lastProject: fallbackDirectory });

    await harness.shutdown();
  });

  it('reuses the persisted last project and keeps saved window geometry', async () => {
    const previousProject = '/home/user/previous-project';
    const initialState: AppState = {
      window: { width: 900, height: 600, x: 40, y: 50 },
      lastProject: previousProject,
    };
    const harness = createHarness({
      fallbackDirectory: '/home/user/fallback',
      initialState,
    });

    requireListener(harness.fakeIpc, IPC_CHANNELS.terminalReady)(
      { sender: harness.sender },
      {
        cols: 80,
        rows: 24,
      },
    );

    await vi.waitFor(() => {
      expect(harness.sessionStarts).toEqual([previousProject]);
    });
    expect(readAppState(harness.statePath)).toEqual(initialState);

    await harness.shutdown();
  });

  it('ignores malformed or foreign terminal-ready payloads without recording a project', async () => {
    const harness = createHarness({
      fallbackDirectory: '/home/user/fallback',
      initialState: null,
    });
    const listener = requireListener(harness.fakeIpc, IPC_CHANNELS.terminalReady);

    listener({ sender: harness.sender }, { cols: 0, rows: 24 });
    listener({ sender: harness.sender }, { cols: 80 });
    listener(
      { sender: { send: () => undefined, isDestroyed: () => false } },
      { cols: 80, rows: 24 },
    );
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });

    expect(harness.sessionStarts).toEqual([]);
    expect(harness.store.getLastProject()).toBeNull();
    expect(readAppState(harness.statePath)).toBeNull();

    await harness.shutdown();
  });
});

import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { registerSpeechBridge } from '../src/main/speech-bridge';
import type { SpeechModelManager } from '../src/main/speech-model';
import { IPC_CHANNELS } from '../src/shared/bridge';
import { EMPTY_SPEECH_MODEL_STATUS } from '../src/shared/speech';
import type { SpeechModelDownloadResult, SpeechModelStatus } from '../src/shared/speech';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  readonly sent: { readonly channel: string; readonly payload: unknown }[];
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

function createFakeWebContents(): FakeWebContents {
  return {
    sent: [],
    send(channel, ...args) {
      this.sent.push({ channel, payload: args[0] });
    },
    isDestroyed: () => false,
  };
}

interface Harness {
  readonly handlers: Map<string, EventListener>;
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly manager: SpeechModelManager;
  readonly statusCalls: { count: number };
  readonly downloadCalls: { count: number };
  readonly listeners: Set<(status: SpeechModelStatus) => void>;
  readonly removed: string[];
  emit(status: SpeechModelStatus): void;
  dispose(): void;
}

function createHarness(options: { readonly downloadResult?: SpeechModelDownloadResult } = {}) {
  const handlers = new Map<string, EventListener>();
  const removed: string[] = [];
  const fakeIpc = {
    handle(channel: string, listener: EventListener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel: string) {
      removed.push(channel);
      handlers.delete(channel);
    },
  } as unknown as IpcMain;
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const statusCalls = { count: 0 };
  const downloadCalls = { count: 0 };
  const listeners = new Set<(status: SpeechModelStatus) => void>();
  const manager: SpeechModelManager = {
    status() {
      statusCalls.count += 1;
      return { state: 'ready', percent: 0 };
    },
    initialize() {
      return Promise.resolve({ state: 'missing', percent: 0 });
    },
    startDownload() {
      downloadCalls.count += 1;
      return Promise.resolve(options.downloadResult ?? { ok: true });
    },
    shutdown: vi.fn(() => Promise.resolve()),
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const bridge = registerSpeechBridge(fakeIpc, () => window, manager);
  const harness: Harness = {
    handlers,
    sender,
    foreignSender,
    manager,
    statusCalls,
    downloadCalls,
    listeners,
    removed,
    emit(status) {
      for (const listener of listeners) {
        listener(status);
      }
    },
    dispose() {
      bridge.dispose();
    },
  };
  return harness;
}

describe('Speech bridge', () => {
  it('returns the current model status only to the app window', async () => {
    const harness = createHarness();
    const handler = harness.handlers.get(IPC_CHANNELS.speechModelStatus);
    expect(handler).toBeDefined();

    await expect(handler?.({ sender: harness.sender })).resolves.toEqual({
      state: 'ready',
      percent: 0,
    });
    expect(harness.statusCalls.count).toBe(1);
    await expect(handler?.({ sender: harness.foreignSender })).resolves.toEqual(
      EMPTY_SPEECH_MODEL_STATUS,
    );
    expect(harness.statusCalls.count).toBe(1);
  });

  it('starts a validated base.en download only for the app window', async () => {
    const harness = createHarness();
    const handler = harness.handlers.get(IPC_CHANNELS.speechModelDownload);

    await expect(handler?.({ sender: harness.sender }, { modelId: 'base.en' })).resolves.toEqual({
      ok: true,
    });
    expect(harness.downloadCalls.count).toBe(1);

    await expect(
      handler?.({ sender: harness.sender }, { modelId: 'tiny.en' }),
    ).resolves.toMatchObject({ ok: false });
    await expect(handler?.({ sender: harness.sender }, null)).resolves.toMatchObject({
      ok: false,
    });
    await expect(
      handler?.({ sender: harness.foreignSender }, { modelId: 'base.en' }),
    ).resolves.toMatchObject({ ok: false });
    expect(harness.downloadCalls.count).toBe(1);
  });

  it('forwards model changes to the window and stops after dispose', () => {
    const harness = createHarness();
    harness.emit({ state: 'downloading', percent: 40 });
    expect(harness.sender.sent).toEqual([
      {
        channel: IPC_CHANNELS.speechModelChanged,
        payload: { state: 'downloading', percent: 40 },
      },
    ]);

    harness.dispose();
    expect(harness.listeners.size).toBe(0);
    expect(harness.removed).toEqual(
      expect.arrayContaining([IPC_CHANNELS.speechModelStatus, IPC_CHANNELS.speechModelDownload]),
    );
    harness.emit({ state: 'ready', percent: 0 });
    expect(harness.sender.sent).toHaveLength(1);
  });
});

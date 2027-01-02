import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { registerSpeechBridge } from '../src/main/speech-bridge';
import type { SpeechModelManager } from '../src/main/speech-model';
import type { SpeechVoiceController } from '../src/main/speech-voice';
import { IPC_CHANNELS } from '../src/shared/bridge';
import { EMPTY_SPEECH_MODEL_STATUS, SPEECH_VOICE_FAILED_ERROR } from '../src/shared/speech';
import type {
  SpeechModelDownloadResult,
  SpeechModelStatus,
  SpeechVoiceStatus,
} from '../src/shared/speech';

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
  readonly voiceListeners: Set<(status: SpeechVoiceStatus) => void>;
  readonly voiceCalls: { started: number; stopped: number; cancelled: number };
  readonly removed: string[];
  emit(status: SpeechModelStatus): void;
  emitVoice(status: SpeechVoiceStatus): void;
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
  const voiceListeners = new Set<(status: SpeechVoiceStatus) => void>();
  const voiceCalls = { started: 0, stopped: 0, cancelled: 0 };
  const voice: SpeechVoiceController = {
    status: () => ({ state: 'idle', dictation: '' }),
    start() {
      voiceCalls.started += 1;
      return Promise.resolve({ ok: true });
    },
    stop() {
      voiceCalls.stopped += 1;
      return Promise.resolve({ ok: true });
    },
    cancel() {
      voiceCalls.cancelled += 1;
      return Promise.resolve();
    },
    shutdown: () => Promise.resolve(),
    onChange(listener) {
      voiceListeners.add(listener);
      return () => {
        voiceListeners.delete(listener);
      };
    },
  };
  const bridge = registerSpeechBridge(fakeIpc, () => window, manager, voice);
  const harness: Harness = {
    handlers,
    sender,
    foreignSender,
    manager,
    statusCalls,
    downloadCalls,
    listeners,
    voiceListeners,
    voiceCalls,
    removed,
    emit(status) {
      for (const listener of listeners) {
        listener(status);
      }
    },
    emitVoice(status) {
      for (const listener of voiceListeners) {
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
      expect.arrayContaining([
        IPC_CHANNELS.speechModelStatus,
        IPC_CHANNELS.speechModelDownload,
        IPC_CHANNELS.speechVoiceStart,
        IPC_CHANNELS.speechVoiceStop,
        IPC_CHANNELS.speechVoiceCancel,
      ]),
    );
    harness.emit({ state: 'ready', percent: 0 });
    expect(harness.sender.sent).toHaveLength(1);
  });
});

describe('Voice Input bridge', () => {
  it('starts, stops and cancels Voice Input only for the app window', async () => {
    const harness = createHarness();
    const start = harness.handlers.get(IPC_CHANNELS.speechVoiceStart);
    const stop = harness.handlers.get(IPC_CHANNELS.speechVoiceStop);
    const cancel = harness.handlers.get(IPC_CHANNELS.speechVoiceCancel);
    expect(start).toBeDefined();
    expect(stop).toBeDefined();
    expect(cancel).toBeDefined();

    await expect(start?.({ sender: harness.sender })).resolves.toEqual({ ok: true });
    await expect(stop?.({ sender: harness.sender })).resolves.toEqual({ ok: true });
    await expect(cancel?.({ sender: harness.sender })).resolves.toEqual({ ok: true });
    expect(harness.voiceCalls).toEqual({ started: 1, stopped: 1, cancelled: 1 });

    const rejected = { ok: false, error: SPEECH_VOICE_FAILED_ERROR };
    await expect(start?.({ sender: harness.foreignSender })).resolves.toEqual(rejected);
    await expect(stop?.({ sender: harness.foreignSender })).resolves.toEqual(rejected);
    await expect(cancel?.({ sender: harness.foreignSender })).resolves.toEqual(rejected);
    expect(harness.voiceCalls).toEqual({ started: 1, stopped: 1, cancelled: 1 });
  });

  it('forwards voice state pushes to the window and stops after dispose', () => {
    const harness = createHarness();
    harness.emitVoice({ state: 'listening', dictation: '' });
    expect(harness.sender.sent).toEqual([
      {
        channel: IPC_CHANNELS.speechVoiceChanged,
        payload: { state: 'listening', dictation: '' },
      },
    ]);

    harness.dispose();
    expect(harness.voiceListeners.size).toBe(0);
    harness.emitVoice({ state: 'idle', dictation: 'hello there' });
    expect(harness.sender.sent).toHaveLength(1);
  });
});

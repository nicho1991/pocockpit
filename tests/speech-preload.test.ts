import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IPC_CHANNELS } from '../src/shared/bridge';
import type { PocockpitBridge } from '../src/shared/bridge';
import {
  EMPTY_SPEECH_MODEL_STATUS,
  SPEECH_MODEL_DOWNLOAD_FAILED_ERROR,
  SPEECH_VOICE_FAILED_ERROR,
} from '../src/shared/speech';
import type {
  SpeechModelDownloadResult,
  SpeechModelStatus,
  SpeechVoiceResult,
  SpeechVoiceStatus,
} from '../src/shared/speech';

const mocks = vi.hoisted(() => {
  const state: { exposedName: string; exposed: unknown } = {
    exposedName: '',
    exposed: null,
  };
  return {
    invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
    send: vi.fn<(channel: string, ...args: unknown[]) => void>(),
    on: vi.fn<(channel: string, listener: (event: unknown, payload: unknown) => void) => void>(),
    state,
  };
});

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld(name: string, api: unknown): void {
      mocks.state.exposedName = name;
      mocks.state.exposed = api;
    },
  },
  ipcRenderer: {
    invoke: mocks.invoke,
    send: mocks.send,
    on: mocks.on,
  },
}));

import '../src/preload/index';

const bridge = mocks.state.exposed as PocockpitBridge;

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.send.mockReset();
  mocks.on.mockReset();
});

describe('Speech Model preload bridge', () => {
  it('exposes getSpeechModelStatus and validates the status payload', async () => {
    expect(mocks.state.exposedName).toBe('pocockpit');
    const status: SpeechModelStatus = { state: 'ready', percent: 0 };
    mocks.invoke.mockResolvedValueOnce(status);

    await expect(bridge.getSpeechModelStatus()).resolves.toEqual(status);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.speechModelStatus);
  });

  it('falls back to the empty status for malformed payloads and IPC rejections', async () => {
    mocks.invoke.mockResolvedValueOnce({ state: 'bogus', percent: 0 });
    await expect(bridge.getSpeechModelStatus()).resolves.toEqual(EMPTY_SPEECH_MODEL_STATUS);

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.getSpeechModelStatus()).resolves.toEqual(EMPTY_SPEECH_MODEL_STATUS);
  });

  it('refuses invalid download requests before invoking IPC', async () => {
    await expect(bridge.startSpeechModelDownload({ modelId: 'tiny.en' as never })).rejects.toThrow(
      'Refused to send an invalid Speech Model download request',
    );
    await expect(bridge.startSpeechModelDownload(null as never)).rejects.toThrow(
      'Refused to send an invalid Speech Model download request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('sends validated download requests and parses results with a fallback', async () => {
    const result: SpeechModelDownloadResult = { ok: true };
    mocks.invoke.mockResolvedValueOnce(result);

    await expect(bridge.startSpeechModelDownload({ modelId: 'base.en' })).resolves.toEqual(result);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.speechModelDownload, {
      modelId: 'base.en',
    });

    mocks.invoke.mockResolvedValueOnce({ ok: 'nope' });
    await expect(bridge.startSpeechModelDownload({ modelId: 'base.en' })).resolves.toEqual({
      ok: false,
      error: SPEECH_MODEL_DOWNLOAD_FAILED_ERROR,
    });

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.startSpeechModelDownload({ modelId: 'base.en' })).resolves.toEqual({
      ok: false,
      error: SPEECH_MODEL_DOWNLOAD_FAILED_ERROR,
    });
  });

  it('forwards validated model status pushes and drops malformed payloads', () => {
    const received: SpeechModelStatus[] = [];
    bridge.onSpeechModelChanged((status) => received.push(status));
    expect(mocks.on).toHaveBeenCalledWith(IPC_CHANNELS.speechModelChanged, expect.any(Function));

    const listener = mocks.on.mock.calls[0]?.[1];
    expect(listener).toBeDefined();
    listener?.(null, { state: 'downloading', percent: 25 });
    listener?.(null, { state: 'downloading', percent: '25' });
    listener?.(null, null);
    listener?.(null, { state: 'ready', percent: 0 });

    expect(received).toEqual([
      { state: 'downloading', percent: 25 },
      { state: 'ready', percent: 0 },
    ]);
  });
});

describe('Voice Input preload bridge', () => {
  it('invokes the voice channels and parses their results', async () => {
    const result: SpeechVoiceResult = { ok: true };
    mocks.invoke.mockResolvedValue(result);

    await expect(bridge.startSpeechVoiceInput()).resolves.toEqual(result);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.speechVoiceStart);
    await expect(bridge.stopSpeechVoiceInput()).resolves.toEqual(result);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.speechVoiceStop);
    await expect(bridge.cancelSpeechVoiceInput()).resolves.toEqual(result);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.speechVoiceCancel);
  });

  it('falls back to a failed result for malformed payloads and IPC rejections', async () => {
    const failed: SpeechVoiceResult = { ok: false, error: SPEECH_VOICE_FAILED_ERROR };
    mocks.invoke.mockResolvedValueOnce({ ok: 'nope' });
    await expect(bridge.startSpeechVoiceInput()).resolves.toEqual(failed);
    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.stopSpeechVoiceInput()).resolves.toEqual(failed);
    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.cancelSpeechVoiceInput()).resolves.toEqual(failed);
  });

  it('forwards validated voice state pushes and drops malformed payloads', () => {
    const received: SpeechVoiceStatus[] = [];
    bridge.onSpeechVoiceChanged((status) => received.push(status));
    expect(mocks.on).toHaveBeenCalledWith(IPC_CHANNELS.speechVoiceChanged, expect.any(Function));

    const listener = mocks.on.mock.calls[0]?.[1];
    expect(listener).toBeDefined();
    listener?.(null, { state: 'listening', dictation: '' });
    listener?.(null, { state: 'listening', dictation: 'stale text' });
    listener?.(null, { state: 'bogus', dictation: '' });
    listener?.(null, null);
    listener?.(null, { state: 'idle', dictation: 'hello there' });

    expect(received).toEqual([
      { state: 'listening', dictation: '' },
      { state: 'idle', dictation: 'hello there' },
    ]);
  });
});

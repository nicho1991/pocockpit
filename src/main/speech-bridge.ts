import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS } from '../shared/bridge';
import {
  EMPTY_SPEECH_MODEL_STATUS,
  SPEECH_VOICE_FAILED_ERROR,
  parseSpeechModelDownloadRequest,
} from '../shared/speech';
import type { SpeechModelDownloadResult, SpeechVoiceResult } from '../shared/speech';
import { isFromWindow, sendToWindow } from './ipc-window';
import type { SpeechModelManager } from './speech-model';
import type { SpeechVoiceController } from './speech-voice';

export interface SpeechBridge {
  dispose(): void;
}

const REJECTED_DOWNLOAD: SpeechModelDownloadResult = {
  ok: false,
  error: 'The Speech Model download was rejected.',
};

const REJECTED_VOICE: SpeechVoiceResult = { ok: false, error: SPEECH_VOICE_FAILED_ERROR };

export function registerSpeechBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: SpeechModelManager,
  voice: SpeechVoiceController,
): SpeechBridge {
  const handle = <Result>(
    channel: string,
    reject: Result,
    handler: (payload: unknown) => Result | Promise<Result>,
  ): void => {
    ipc.handle(channel, (event, payload: unknown): Promise<Result> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return Promise.resolve(reject);
      }
      return Promise.resolve(handler(payload));
    });
  };

  handle(IPC_CHANNELS.speechModelStatus, EMPTY_SPEECH_MODEL_STATUS, () => manager.status());
  handle(IPC_CHANNELS.speechModelDownload, REJECTED_DOWNLOAD, (payload) => {
    const request = parseSpeechModelDownloadRequest(payload);
    return request === null ? REJECTED_DOWNLOAD : manager.startDownload();
  });
  handle(IPC_CHANNELS.speechVoiceStart, REJECTED_VOICE, () => voice.start());
  handle(IPC_CHANNELS.speechVoiceStop, REJECTED_VOICE, () => voice.stop());
  handle(IPC_CHANNELS.speechVoiceCancel, REJECTED_VOICE, async () => {
    await voice.cancel();
    return { ok: true };
  });

  const unsubscribeModel = manager.onChange((status) => {
    sendToWindow(getWindow(), IPC_CHANNELS.speechModelChanged, status);
  });
  const unsubscribeVoice = voice.onChange((status) => {
    sendToWindow(getWindow(), IPC_CHANNELS.speechVoiceChanged, status);
  });

  return {
    dispose(): void {
      unsubscribeModel();
      unsubscribeVoice();
      ipc.removeHandler(IPC_CHANNELS.speechModelStatus);
      ipc.removeHandler(IPC_CHANNELS.speechModelDownload);
      ipc.removeHandler(IPC_CHANNELS.speechVoiceStart);
      ipc.removeHandler(IPC_CHANNELS.speechVoiceStop);
      ipc.removeHandler(IPC_CHANNELS.speechVoiceCancel);
    },
  };
}

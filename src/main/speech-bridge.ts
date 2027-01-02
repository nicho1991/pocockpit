import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS } from '../shared/bridge';
import {
  EMPTY_SPEECH_MODEL_STATUS,
  SPEECH_VOICE_FAILED_ERROR,
  parseSpeechModelDownloadRequest,
} from '../shared/speech';
import type {
  SpeechModelDownloadResult,
  SpeechModelStatus,
  SpeechVoiceResult,
} from '../shared/speech';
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
  ipc.handle(IPC_CHANNELS.speechModelStatus, (event): Promise<SpeechModelStatus> => {
    if (!isFromWindow(event.sender, getWindow())) {
      return Promise.resolve(EMPTY_SPEECH_MODEL_STATUS);
    }
    return Promise.resolve(manager.status());
  });

  ipc.handle(
    IPC_CHANNELS.speechModelDownload,
    async (event, payload: unknown): Promise<SpeechModelDownloadResult> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return REJECTED_DOWNLOAD;
      }
      const request = parseSpeechModelDownloadRequest(payload);
      if (request === null) {
        return REJECTED_DOWNLOAD;
      }
      return manager.startDownload();
    },
  );

  ipc.handle(IPC_CHANNELS.speechVoiceStart, async (event): Promise<SpeechVoiceResult> => {
    if (!isFromWindow(event.sender, getWindow())) {
      return REJECTED_VOICE;
    }
    return voice.start();
  });

  ipc.handle(IPC_CHANNELS.speechVoiceStop, async (event): Promise<SpeechVoiceResult> => {
    if (!isFromWindow(event.sender, getWindow())) {
      return REJECTED_VOICE;
    }
    return voice.stop();
  });

  ipc.handle(IPC_CHANNELS.speechVoiceCancel, async (event): Promise<SpeechVoiceResult> => {
    if (!isFromWindow(event.sender, getWindow())) {
      return REJECTED_VOICE;
    }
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

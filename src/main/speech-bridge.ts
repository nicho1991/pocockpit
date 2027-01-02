import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS } from '../shared/bridge';
import { EMPTY_SPEECH_MODEL_STATUS, parseSpeechModelDownloadRequest } from '../shared/speech';
import type { SpeechModelDownloadResult, SpeechModelStatus } from '../shared/speech';
import { isFromWindow, sendToWindow } from './ipc-window';
import type { SpeechModelManager } from './speech-model';

export interface SpeechBridge {
  dispose(): void;
}

const REJECTED_DOWNLOAD: SpeechModelDownloadResult = {
  ok: false,
  error: 'The Speech Model download was rejected.',
};

export function registerSpeechBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: SpeechModelManager,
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

  const unsubscribe = manager.onChange((status) => {
    sendToWindow(getWindow(), IPC_CHANNELS.speechModelChanged, status);
  });

  return {
    dispose(): void {
      unsubscribe();
      ipc.removeHandler(IPC_CHANNELS.speechModelStatus);
      ipc.removeHandler(IPC_CHANNELS.speechModelDownload);
    },
  };
}

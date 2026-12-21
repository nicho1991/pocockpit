import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS, parseOpenArtifactRequest } from '../shared/bridge';
import type { OpenArtifactResult, SessionArtifact } from '../shared/bridge';
import { errorMessage } from './error-message';
import { isFromWindow, sendToWindow } from './ipc-window';
import type { SessionManager } from './session-manager';

export interface ArtifactOpener {
  openExternal(url: string): Promise<void>;
  openPath(path: string): Promise<string>;
}

export function registerArtifactBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: SessionManager,
  opener: ArtifactOpener,
): void {
  manager.onArtifactPublished((event: SessionArtifact) => {
    sendToWindow(getWindow(), IPC_CHANNELS.artifactPublished, event);
  });

  ipc.handle(
    IPC_CHANNELS.artifactOpen,
    async (event, payload: unknown): Promise<OpenArtifactResult> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return { ok: false, error: 'The Artifact could not be opened.' };
      }
      const request = parseOpenArtifactRequest(payload);
      if (request === null) {
        return { ok: false, error: 'The Artifact reference is invalid.' };
      }
      if (request.kind === 'link') {
        try {
          await opener.openExternal(request.ref);
          return { ok: true };
        } catch (error: unknown) {
          return { ok: false, error: errorMessage(error) };
        }
      }
      try {
        const failure = await opener.openPath(request.ref);
        return failure.length === 0 ? { ok: true } : { ok: false, error: failure };
      } catch (error: unknown) {
        return { ok: false, error: errorMessage(error) };
      }
    },
  );
}

import type { BrowserWindow, IpcMain } from 'electron';
import { existsSync } from 'node:fs';

import { IPC_CHANNELS, parseOpenArtifactRequest } from '../shared/bridge';
import type { ArtifactSnapshot } from '../shared/attachment-store';
import type { OpenArtifactResult, SessionArtifact } from '../shared/bridge';
import { errorMessage } from './error-message';
import { isFromWindow, sendToWindow } from './ipc-window';
import type { SessionManager } from './session-manager';

export interface ArtifactOpener {
  openExternal(url: string): Promise<void>;
  openPath(path: string): Promise<string>;
}

export interface ArtifactBridgeOptions {
  readonly fileExists?: (path: string) => boolean;
}

export function registerArtifactBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: SessionManager,
  opener: ArtifactOpener,
  options: ArtifactBridgeOptions = {},
): void {
  const fileExists = options.fileExists ?? existsSync;
  manager.onArtifactPublished((event: SessionArtifact) => {
    sendToWindow(getWindow(), IPC_CHANNELS.artifactPublished, event);
  });

  ipc.handle(IPC_CHANNELS.artifactSnapshot, (event): ArtifactSnapshot => {
    if (!isFromWindow(event.sender, getWindow())) {
      return { sessions: {} };
    }
    return manager.getArtifactSnapshot();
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
      if (!fileExists(request.ref)) {
        return { ok: false, error: `The file no longer exists: ${request.ref}` };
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

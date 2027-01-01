import type { BrowserWindow, IpcMain } from 'electron';

import {
  EMPTY_RETRO_SNAPSHOT,
  IPC_CHANNELS,
  parseRetroDismissRequest,
  parseRetroRedoRequest,
  parseRetroSnapshotRequest,
} from '../shared/bridge';
import type { RetroSnapshot } from '../shared/bridge';
import type { RetroAddition } from '../shared/retro';
import { isFromWindow, sendToWindow } from './ipc-window';

export interface RetroBridgeController {
  getRetroSnapshot(sessionId: string): RetroSnapshot;
  dismissRetro(sessionId: string, id: string): boolean;
  redoRetro(
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
    additions: readonly RetroAddition[],
  ): boolean;
  onRetroChanged(listener: (snapshot: RetroSnapshot) => void): () => void;
}

export function registerRetroBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  controller: RetroBridgeController,
): { dispose(): void } {
  const unsubscribe = controller.onRetroChanged((snapshot) => {
    sendToWindow(getWindow(), IPC_CHANNELS.retroChanged, snapshot);
  });

  ipc.handle(IPC_CHANNELS.retroSnapshot, (event, payload: unknown): RetroSnapshot => {
    if (!isFromWindow(event.sender, getWindow())) {
      return EMPTY_RETRO_SNAPSHOT;
    }
    const request = parseRetroSnapshotRequest(payload);
    if (request === null) {
      return EMPTY_RETRO_SNAPSHOT;
    }
    return controller.getRetroSnapshot(request.sessionId);
  });

  ipc.handle(IPC_CHANNELS.retroDismiss, (event, payload: unknown): boolean => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const request = parseRetroDismissRequest(payload);
    if (request === null) {
      return false;
    }
    return controller.dismissRetro(request.sessionId, request.id);
  });

  ipc.handle(IPC_CHANNELS.retroRedo, (event, payload: unknown): boolean => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const request = parseRetroRedoRequest(payload);
    if (request === null) {
      return false;
    }
    return controller.redoRetro(
      request.sessionId,
      request.id,
      request.fixes,
      request.remarks,
      request.additions,
    );
  });

  return {
    dispose(): void {
      unsubscribe();
      ipc.removeHandler(IPC_CHANNELS.retroSnapshot);
      ipc.removeHandler(IPC_CHANNELS.retroDismiss);
      ipc.removeHandler(IPC_CHANNELS.retroRedo);
    },
  };
}

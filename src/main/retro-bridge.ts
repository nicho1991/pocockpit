import type { BrowserWindow, IpcMain } from 'electron';

import {
  EMPTY_RETRO_SNAPSHOT,
  IPC_CHANNELS,
  parseRetroDismissRequest,
  parseRetroRedoRequest,
  parseRetroSnapshotRequest,
  parseRetroSubmitRequest,
  parseRetroSubmitResult,
} from '../shared/bridge';
import type { RetroSnapshot, RetroSubmitResult } from '../shared/bridge';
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
  submitRetro(
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
  ): RetroSubmitResult;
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

  ipc.handle(IPC_CHANNELS.retroSubmit, (event, payload: unknown): RetroSubmitResult => {
    if (!isFromWindow(event.sender, getWindow())) {
      return { ok: false, error: 'Refused an invalid Retro submit request.' };
    }
    const request = parseRetroSubmitRequest(payload);
    if (request === null) {
      return { ok: false, error: 'Refused an invalid Retro submit request.' };
    }
    const result = controller.submitRetro(
      request.sessionId,
      request.id,
      request.fixes,
      request.remarks,
    );
    return parseRetroSubmitResult(result) ?? { ok: false, error: 'Retro submit failed.' };
  });

  return {
    dispose(): void {
      unsubscribe();
      ipc.removeHandler(IPC_CHANNELS.retroSnapshot);
      ipc.removeHandler(IPC_CHANNELS.retroDismiss);
      ipc.removeHandler(IPC_CHANNELS.retroRedo);
      ipc.removeHandler(IPC_CHANNELS.retroSubmit);
    },
  };
}

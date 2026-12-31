import type { BrowserWindow, IpcMain } from 'electron';

import {
  IPC_CHANNELS,
  parseChooseWorkingDirectoryRequest,
  parseDraftPrepareRequest,
  parseDraftSandboxDropRequest,
  parseDraftSandboxRetryRequest,
  parseDraftSandboxStartRequest,
  parseDraftSendRequest,
} from '../shared/bridge';
import type {
  DraftCommand,
  DraftSandboxStartRequest,
  DraftSendResult,
  SandboxStartResult,
} from '../shared/bridge';
import { isFromWindow } from './ipc-window';
import type { WorkingDirectoryPicker } from './project-picker';
import type { SessionManager } from './session-manager';

export interface DraftSandboxControl {
  start(request: DraftSandboxStartRequest): Promise<SandboxStartResult> | SandboxStartResult;
  retry(draftId: string): Promise<SandboxStartResult> | SandboxStartResult;
  drop(draftId: string): boolean;
}

export interface DraftBridgeOptions {
  readonly pickWorkingDirectory: WorkingDirectoryPicker;
  readonly draftSandboxes?: DraftSandboxControl;
}

const REJECTED_START: SandboxStartResult = {
  ok: false,
  error: 'The Sandbox request was rejected.',
};

export function registerDraftBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: Pick<SessionManager, 'prepareDraft' | 'sendDraft'>,
  options: DraftBridgeOptions,
): void {
  ipc.handle(IPC_CHANNELS.draftChooseWorkingDirectory, async (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    const request = parseChooseWorkingDirectoryRequest(payload);
    if (request === null) {
      return null;
    }
    try {
      const chosen = await options.pickWorkingDirectory(getWindow(), request.defaultPath ?? null);
      return typeof chosen === 'string' && chosen.trim().length > 0 ? chosen.trim() : null;
    } catch (error) {
      console.error('[pocockpit] Working Directory picker failed:', error);
      return null;
    }
  });

  ipc.handle(
    IPC_CHANNELS.draftPrepare,
    async (event, payload: unknown): Promise<readonly DraftCommand[]> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return [];
      }
      const request = parseDraftPrepareRequest(payload);
      if (request === null) {
        return [];
      }
      try {
        return [
          ...(await manager.prepareDraft(
            request.workingDirectory,
            request.targetProjectId ?? null,
          )),
        ];
      } catch (error) {
        console.error('[pocockpit] failed to prepare Draft commands:', error);
        return [];
      }
    },
  );

  ipc.handle(IPC_CHANNELS.draftSend, async (event, payload: unknown): Promise<DraftSendResult> => {
    if (!isFromWindow(event.sender, getWindow())) {
      return { ok: false, error: 'Not allowed.' };
    }
    const request = parseDraftSendRequest(payload);
    if (request === null) {
      return { ok: false, error: 'Choose a Working Directory and write a prompt first.' };
    }
    try {
      return await manager.sendDraft(request);
    } catch (error) {
      console.error('[pocockpit] failed to send Draft Session:', error);
      return { ok: false, error: 'The Session could not be started.' };
    }
  });

  ipc.handle(
    IPC_CHANNELS.draftSandboxStart,
    async (event, payload: unknown): Promise<SandboxStartResult> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return REJECTED_START;
      }
      const request = parseDraftSandboxStartRequest(payload);
      if (request === null || options.draftSandboxes === undefined) {
        return REJECTED_START;
      }
      try {
        return await options.draftSandboxes.start(request);
      } catch (error) {
        console.error('[pocockpit] failed to start a Draft Sandbox:', error);
        return { ok: false, error: 'The Sandbox could not be started.' };
      }
    },
  );

  ipc.handle(
    IPC_CHANNELS.draftSandboxRetry,
    async (event, payload: unknown): Promise<SandboxStartResult> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return REJECTED_START;
      }
      const request = parseDraftSandboxRetryRequest(payload);
      if (request === null || options.draftSandboxes === undefined) {
        return REJECTED_START;
      }
      try {
        return await options.draftSandboxes.retry(request.draftId);
      } catch (error) {
        console.error('[pocockpit] failed to retry a Draft Sandbox start:', error);
        return { ok: false, error: 'The Sandbox could not be started.' };
      }
    },
  );

  ipc.handle(IPC_CHANNELS.draftSandboxDrop, (event, payload: unknown): boolean => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const request = parseDraftSandboxDropRequest(payload);
    if (request === null || options.draftSandboxes === undefined) {
      return false;
    }
    return options.draftSandboxes.drop(request.draftId);
  });
}

import type { BrowserWindow, IpcMain } from 'electron';

import {
  IPC_CHANNELS,
  parseChooseProjectRequest,
  parseDraftPrepareRequest,
  parseDraftSendRequest,
} from '../shared/bridge';
import type { DraftCommand, DraftSendResult } from '../shared/bridge';
import { isFromWindow } from './ipc-window';
import type { ProjectPicker } from './project-picker';
import type { SessionManager } from './session-manager';

export interface DraftBridgeOptions {
  readonly pickProject: ProjectPicker;
}

export function registerDraftBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: Pick<SessionManager, 'prepareDraft' | 'sendDraft'>,
  options: DraftBridgeOptions,
): void {
  ipc.handle(IPC_CHANNELS.draftChooseProject, async (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    const request = parseChooseProjectRequest(payload);
    if (request === null) {
      return null;
    }
    try {
      const chosen = await options.pickProject(getWindow(), request.defaultPath ?? null);
      return typeof chosen === 'string' && chosen.trim().length > 0 ? chosen.trim() : null;
    } catch (error) {
      console.error('[pocockpit] Project picker failed:', error);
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
        return [...(await manager.prepareDraft(request.directory))];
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
      return { ok: false, error: 'Choose a Project directory and write a prompt first.' };
    }
    try {
      return await manager.sendDraft(request);
    } catch (error) {
      console.error('[pocockpit] failed to send Draft Session:', error);
      return { ok: false, error: 'The Session could not be started.' };
    }
  });
}

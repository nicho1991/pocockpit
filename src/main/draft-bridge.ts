import type { BrowserWindow, IpcMain, WebContents } from 'electron';

import { IPC_CHANNELS, parseChooseFolderRequest, parseDraftSendRequest } from '../shared/bridge';
import type { DraftSendResult } from '../shared/bridge';
import type { FolderPicker } from './folder-picker';
import type { SessionManager } from './session-manager';

export interface DraftBridgeOptions {
  readonly pickFolder: FolderPicker;
}

function isFromWindow(sender: WebContents, window: BrowserWindow | null): boolean {
  return window?.webContents === sender;
}

export function registerDraftBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: Pick<SessionManager, 'sendDraft'>,
  options: DraftBridgeOptions,
): void {
  ipc.handle(IPC_CHANNELS.draftChooseFolder, async (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    const request = parseChooseFolderRequest(payload);
    if (request === null) {
      return null;
    }
    try {
      const chosen = await options.pickFolder(getWindow(), request.defaultPath ?? null);
      return typeof chosen === 'string' && chosen.trim().length > 0 ? chosen.trim() : null;
    } catch (error) {
      console.error('[pocockpit] folder picker failed:', error);
      return null;
    }
  });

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

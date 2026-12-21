import type { BrowserWindow, IpcMain, WebContents } from 'electron';

import { IPC_CHANNELS, isProjectPath, isSessionIdentifier } from '../shared/bridge';
import type { SessionCatalog, SessionStore } from './session-store';

export interface SessionBridgeController {
  notifyCatalogChanged(): void;
}

function isFromWindow(sender: WebContents, window: BrowserWindow | null): boolean {
  return window?.webContents === sender;
}

export function registerSessionBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  store: SessionStore,
): SessionBridgeController {
  const sendCatalog = (catalog: SessionCatalog): void => {
    const window = getWindow();
    if (window === null || window.isDestroyed() || window.webContents.isDestroyed()) {
      return;
    }
    window.webContents.send(IPC_CHANNELS.catalogChanged, catalog);
  };

  ipc.handle(IPC_CHANNELS.catalogGet, (event) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    return store.snapshot();
  });

  ipc.on(IPC_CHANNELS.catalogFocusSession, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isSessionIdentifier(payload)) {
      return;
    }
    const before = store.snapshot();
    const next = store.focusSession(payload);
    if (next !== before) {
      sendCatalog(next);
    }
  });

  ipc.on(IPC_CHANNELS.catalogSelectProject, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isProjectPath(payload)) {
      return;
    }
    const before = store.snapshot();
    const next = store.selectProject(payload);
    if (next !== before) {
      sendCatalog(next);
    }
  });

  return {
    notifyCatalogChanged(): void {
      sendCatalog(store.snapshot());
    },
  };
}

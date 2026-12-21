import type { BrowserWindow, IpcMain, WebContents } from 'electron';

import {
  IPC_CHANNELS,
  isProjectPath,
  isSessionIdentifier,
  parseRemoveQueuedMessage,
  parseSessionTerminalInput,
  parseSessionTerminalSize,
} from '../shared/bridge';
import type { SessionManager } from './session-manager';
import type { SessionCatalog } from './session-store';

export interface SessionBridgeController {
  notifyCatalogChanged(): void;
}

function isFromWindow(sender: WebContents, window: BrowserWindow | null): boolean {
  return window?.webContents === sender;
}

export function registerSessionBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: SessionManager,
): SessionBridgeController {
  const sendCatalog = (catalog: SessionCatalog): void => {
    const window = getWindow();
    if (window === null || window.isDestroyed() || window.webContents.isDestroyed()) {
      return;
    }
    window.webContents.send(IPC_CHANNELS.catalogChanged, catalog);
  };

  manager.onCatalogChanged(sendCatalog);
  manager.onTerminalOutput((event) => {
    const window = getWindow();
    if (window === null || window.isDestroyed() || window.webContents.isDestroyed()) {
      return;
    }
    window.webContents.send(IPC_CHANNELS.terminalOutput, event);
  });

  ipc.handle(IPC_CHANNELS.catalogGet, (event) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    return manager.snapshot();
  });

  ipc.on(IPC_CHANNELS.catalogFocusSession, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isSessionIdentifier(payload)) {
      return;
    }
    manager.focusSession(payload);
  });

  ipc.on(IPC_CHANNELS.catalogSelectProject, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isProjectPath(payload)) {
      return;
    }
    manager.selectProject(payload);
  });

  ipc.on(IPC_CHANNELS.catalogArchiveSession, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isSessionIdentifier(payload)) {
      return;
    }
    void manager.archiveSession(payload);
  });

  ipc.on(IPC_CHANNELS.catalogUnarchiveSession, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isSessionIdentifier(payload)) {
      return;
    }
    manager.unarchiveSession(payload);
  });

  ipc.on(IPC_CHANNELS.catalogRemoveQueuedMessage, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const parsed = parseRemoveQueuedMessage(payload);
    if (parsed === null) {
      return;
    }
    manager.removeQueuedMessage(parsed.sessionId, {
      kind: parsed.kind,
      index: parsed.index,
      text: parsed.text,
    });
  });

  ipc.on(IPC_CHANNELS.terminalReady, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const parsed = parseSessionTerminalSize(payload);
    if (parsed !== null) {
      manager.handleTerminalReady(parsed.sessionId, parsed.size);
    }
  });

  ipc.on(IPC_CHANNELS.terminalResize, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const parsed = parseSessionTerminalSize(payload);
    if (parsed !== null) {
      manager.handleTerminalResize(parsed.sessionId, parsed.size);
    }
  });

  ipc.on(IPC_CHANNELS.terminalInput, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const parsed = parseSessionTerminalInput(payload);
    if (parsed !== null) {
      manager.handleTerminalInput(parsed.sessionId, parsed.data);
    }
  });

  return {
    notifyCatalogChanged(): void {
      sendCatalog(manager.snapshot());
    },
  };
}

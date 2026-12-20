import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron';

import { IPC_CHANNELS } from '../shared/bridge';
import type { WindowState } from '../shared/bridge';

export function windowStateOf(window: BrowserWindow): WindowState {
  return { maximized: window.isMaximized(), minimized: window.isMinimized() };
}

export function registerWindowControls(ipc: IpcMain, getWindow: () => BrowserWindow | null): void {
  const targetFor = (event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null => {
    const window = getWindow();
    if (window === null || window.isDestroyed() || event.sender !== window.webContents) {
      return null;
    }
    return window;
  };

  ipc.on(IPC_CHANNELS.windowMinimize, (event) => {
    targetFor(event)?.minimize();
  });

  ipc.on(IPC_CHANNELS.windowMaximizeToggle, (event) => {
    const window = targetFor(event);
    if (window === null) {
      return;
    }
    if (window.isMaximized()) {
      window.unmaximize();
    } else {
      window.maximize();
    }
    window.webContents.send(IPC_CHANNELS.windowStateChanged, windowStateOf(window));
  });

  ipc.on(IPC_CHANNELS.windowClose, (event) => {
    targetFor(event)?.close();
  });

  ipc.handle(IPC_CHANNELS.windowGetState, (event) => {
    const window = targetFor(event);
    return window === null ? null : windowStateOf(window);
  });
}

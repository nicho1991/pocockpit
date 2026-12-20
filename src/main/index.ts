import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import { join } from 'node:path';

import { APP_CONFIG } from '../shared/app-config';
import { APP_STATE_FILENAME, createStateStore } from './app-state';
import { runShutdownHooks } from './shutdown';
import { registerTerminalStub } from './terminal-stub';
import { createMainWindow } from './window';
import { registerWindowControls } from './window-controls';

if (process.platform === 'linux') {
  app.setDesktopName(APP_CONFIG.desktopName);
}

let mainWindow: BrowserWindow | null = null;
let shuttingDown = false;
let readyToQuit = false;

async function shutdownAndQuit(): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  await runShutdownHooks();
  readyToQuit = true;
  app.quit();
}

function focusMainWindow(): void {
  if (mainWindow === null) {
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusMainWindow();
  });

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const stateStore = createStateStore(join(app.getPath('userData'), APP_STATE_FILENAME));
    registerTerminalStub(ipcMain, () => mainWindow?.webContents ?? null);
    registerWindowControls(ipcMain, () => mainWindow);

    const window = createMainWindow({ store: stateStore });
    mainWindow = window;
    window.on('close', (event) => {
      if (readyToQuit) {
        return;
      }
      event.preventDefault();
      void shutdownAndQuit();
    });
    window.on('closed', () => {
      mainWindow = null;
    });
  });

  app.on('before-quit', (event) => {
    if (readyToQuit) {
      return;
    }
    event.preventDefault();
    void shutdownAndQuit();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}

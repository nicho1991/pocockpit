import { app, BrowserWindow, ipcMain, Menu } from 'electron';

import { APP_CONFIG } from '../shared/app-config';
import { startPiSession } from './pi-runtime';
import { resolveStartDirectory } from './project-directory';
import { registerTerminalBridge } from './terminal-bridge';
import { createMainWindow } from './window';

if (process.platform === 'linux') {
  app.setDesktopName(APP_CONFIG.desktopName);
}

let mainWindow: BrowserWindow | null = null;
let shutdownPi: (() => Promise<void>) | null = null;
let shuttingDown = false;

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow === null) {
      return;
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const bridge = registerTerminalBridge(ipcMain, () => mainWindow, {
      resolveStartDirectory: () => resolveStartDirectory(app.getPath('userData')),
      startSession: startPiSession,
    });
    shutdownPi = () => bridge.shutdown();
    mainWindow = createMainWindow();
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', (event) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    event.preventDefault();
    void (async (): Promise<void> => {
      try {
        await shutdownPi?.();
      } catch (error) {
        console.error('[pocockpit] failed to stop pi runtime:', error);
      }
      shutdownPi = null;
      app.quit();
    })();
  });
}

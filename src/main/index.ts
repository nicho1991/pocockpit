import { app, BrowserWindow, ipcMain, Menu } from 'electron';

import { APP_CONFIG } from '../shared/app-config';
import { registerTerminalStub } from './terminal-stub';
import { createMainWindow } from './window';

if (process.platform === 'linux') {
  app.setDesktopName(APP_CONFIG.desktopName);
}

let mainWindow: BrowserWindow | null = null;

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
    registerTerminalStub(ipcMain, () => mainWindow?.webContents ?? null);
    mainWindow = createMainWindow();
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}

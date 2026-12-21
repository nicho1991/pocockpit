import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { APP_CONFIG } from '../shared/app-config';
import { APP_STATE_FILENAME, createStateStore } from './app-state';
import { registerClipboardBridge } from './clipboard';
import { discoverPiSessions } from './session-discovery';
import { registerSessionBridge } from './session-bridge';
import { createSessionStore } from './session-store';
import { registerShutdownHook, runShutdownHooksBounded } from './shutdown';
import { registerThemeBridge } from './theme';
import { createMainWindow } from './window';
import { registerWindowControls } from './window-controls';

app.setName(APP_CONFIG.productName);
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_CONFIG.appId);
}
if (process.platform === 'linux') {
  app.setDesktopName(APP_CONFIG.desktopName);
}

// Pin userData to the desktop id; Electron would otherwise derive it from the capitalised app name.
const userDataDir = join(app.getPath('appData'), APP_CONFIG.desktopId);
mkdirSync(userDataDir, { recursive: true });
app.setPath('userData', userDataDir);

let mainWindow: BrowserWindow | null = null;
let shuttingDown = false;
let readyToQuit = false;

async function shutdownAndQuit(): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  await runShutdownHooksBounded();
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
    const sessionStore = createSessionStore({
      appState: stateStore,
      discover: discoverPiSessions,
    });
    const catalogBridge = registerSessionBridge(ipcMain, () => mainWindow, sessionStore);
    const themeBridge = registerThemeBridge(ipcMain, () => mainWindow);
    registerShutdownHook(() => {
      themeBridge.dispose();
    });
    registerClipboardBridge(ipcMain, () => mainWindow);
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

    void sessionStore.refresh().then(
      () => {
        catalogBridge.notifyCatalogChanged();
      },
      (error: unknown) => {
        console.error('[pocockpit] failed to refresh the Session catalog:', error);
      },
    );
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

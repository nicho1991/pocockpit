import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import { mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { APP_CONFIG } from '../shared/app-config';
import { APP_STATE_FILENAME, createStateStore } from './app-state';
import type { AppStateStore } from './app-state';
import { registerClipboardBridge } from './clipboard';
import { startPiSession } from './pi-runtime';
import { registerShutdownHook, runShutdownHooks } from './shutdown';
import { registerTerminalBridge } from './terminal-bridge';
import { registerThemeBridge } from './theme';
import { createMainWindow } from './window';
import { registerWindowControls } from './window-controls';

if (process.platform === 'linux') {
  app.setDesktopName(APP_CONFIG.desktopName);
}

// Pin userData to the lowercase desktop id; productName would capitalise the directory.
const userDataDir = join(app.getPath('appData'), APP_CONFIG.desktopName.replace(/\.desktop$/, ''));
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

// cwd = the last-used project from app state when it still exists, else $HOME.
function resolveStartDirectory(store: AppStateStore): string {
  const lastProject = store.getLastProject();
  if (lastProject !== null && isExistingDirectory(lastProject)) {
    return lastProject;
  }
  return homedir();
}

function isExistingDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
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
    const bridge = registerTerminalBridge(ipcMain, () => mainWindow, {
      resolveStartDirectory: () => resolveStartDirectory(stateStore),
      startSession: startPiSession,
    });
    const themeBridge = registerThemeBridge(ipcMain, () => mainWindow, {
      onThemeChanged: (mode) => {
        bridge.notifyThemeChanged(mode);
      },
    });
    // Closing or quitting runs this hook once, stopping InteractiveMode and disposing the runtime.
    registerShutdownHook(() => bridge.shutdown());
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

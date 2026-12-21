import { BrowserWindow, dialog, screen } from 'electron';
import type { BrowserWindowConstructorOptions, Rectangle } from 'electron';
import { join } from 'node:path';

import { APP_CONFIG } from '../shared/app-config';
import { IPC_CHANNELS } from '../shared/bridge';
import { paletteFor } from '../shared/theme';
import type { AppStateStore } from './app-state';
import { errorMessage } from './error-message';
import {
  loadFailureNotice,
  loadRejectionNotice,
  rendererGoneNotice,
  shouldReportLoadFailure,
  shouldReportRendererGone,
} from './load-failure';
import type { FailureNotice } from './load-failure';
import { isWaylandSession } from './platform';
import { systemThemeMode } from './theme';
import { windowStateOf } from './window-controls';
import { WINDOW_DEFAULTS, resolveWindowGeometry } from './window-geometry';
import type { WindowGeometry } from './window-geometry';

const GEOMETRY_SAVE_DELAY_MS = 300;

export interface MainWindowOptions {
  readonly store: AppStateStore;
  readonly wayland?: boolean;
}

function resolveWorkArea(saved: WindowGeometry | null): Rectangle {
  if (saved?.x !== undefined && saved.y !== undefined) {
    return screen.getDisplayMatching({ x: saved.x, y: saved.y, width: 1, height: 1 }).workArea;
  }
  return screen.getPrimaryDisplay().workArea;
}

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const wayland = options.wayland ?? isWaylandSession();
  const saved = options.store.getWindowGeometry();
  const geometry = resolveWindowGeometry(saved, resolveWorkArea(saved));

  const windowOptions: BrowserWindowConstructorOptions = {
    width: geometry.width,
    height: geometry.height,
    minWidth: WINDOW_DEFAULTS.minWidth,
    minHeight: WINDOW_DEFAULTS.minHeight,
    frame: false,
    show: false,
    title: APP_CONFIG.appName,
    backgroundColor: paletteFor(systemThemeMode()).chrome.appBackground,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  };

  // Wayland has no programmatic placement, and setPosition corrupts the IME cursor rectangle.
  if (!wayland && geometry.x !== undefined && geometry.y !== undefined) {
    windowOptions.x = geometry.x;
    windowOptions.y = geometry.y;
  }

  const window = new BrowserWindow(windowOptions);

  const sendWindowState = (): void => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC_CHANNELS.windowStateChanged, windowStateOf(window));
    }
  };
  window.on('maximize', sendWindowState);
  window.on('unmaximize', sendWindowState);
  window.on('restore', sendWindowState);
  window.on('minimize', sendWindowState);

  const currentGeometry = (): WindowGeometry | null => {
    const bounds = window.isMaximized() ? window.getNormalBounds() : window.getBounds();
    if (bounds.width <= 0 || bounds.height <= 0) {
      return null;
    }
    return wayland
      ? { width: bounds.width, height: bounds.height }
      : { width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y };
  };

  const persistGeometry = (): void => {
    const current = currentGeometry();
    if (current !== null) {
      options.store.saveWindowGeometry(current);
    }
  };

  let saveTimer: NodeJS.Timeout | null = null;
  const cancelScheduledSave = (): void => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  };
  const scheduleGeometrySave = (): void => {
    cancelScheduledSave();
    saveTimer = setTimeout(() => {
      saveTimer = null;
      persistGeometry();
    }, GEOMETRY_SAVE_DELAY_MS);
  };
  window.on('resize', scheduleGeometrySave);
  window.on('move', scheduleGeometrySave);
  window.on('close', () => {
    cancelScheduledSave();
    persistGeometry();
  });

  window.once('ready-to-show', () => {
    window.show();
  });

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  let failureShown = false;
  const showFailure = (notice: FailureNotice): void => {
    console.error(notice.logMessage);
    if (failureShown || window.isDestroyed()) {
      return;
    }
    failureShown = true;
    window.show();
    dialog.showErrorBox(notice.dialogTitle, notice.dialogMessage);
  };

  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!shouldReportLoadFailure({ errorCode, isMainFrame })) {
        return;
      }
      showFailure(loadFailureNotice({ url: validatedURL, errorCode, errorDescription }));
    },
  );
  window.webContents.on('render-process-gone', (_event, details) => {
    if (
      !shouldReportRendererGone({
        reason: details.reason,
        windowDestroyed: window.isDestroyed(),
      })
    ) {
      return;
    }
    showFailure(rendererGoneNotice({ reason: details.reason, exitCode: details.exitCode }));
  });

  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  const rendererFile = join(__dirname, '../renderer/index.html');
  const load =
    rendererUrl !== undefined ? window.loadURL(rendererUrl) : window.loadFile(rendererFile);
  void load.catch((error: unknown) => {
    if (failureShown) {
      return;
    }
    showFailure(
      loadRejectionNotice({
        url: rendererUrl ?? rendererFile,
        message: errorMessage(error),
      }),
    );
  });

  return window;
}

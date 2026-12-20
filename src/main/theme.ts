import { nativeTheme } from 'electron';
import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS } from '../shared/bridge';
import { paletteFor, resolveThemeMode } from '../shared/theme';
import type { ThemeMode } from '../shared/theme';

export function systemThemeMode(): ThemeMode {
  return resolveThemeMode(nativeTheme.shouldUseDarkColors);
}

export interface ThemeBridgeOptions {
  readonly onThemeChanged?: (mode: ThemeMode) => void;
}

export interface ThemeBridgeController {
  current(): ThemeMode;
  dispose(): void;
}

export function registerThemeBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  options: ThemeBridgeOptions = {},
): ThemeBridgeController {
  const current = (): ThemeMode => systemThemeMode();

  ipc.handle(IPC_CHANNELS.themeGet, (event) => {
    const window = getWindow();
    if (window === null || window.isDestroyed() || event.sender !== window.webContents) {
      return null;
    }
    return current();
  });

  const onNativeThemeUpdated = (): void => {
    const mode = current();
    const window = getWindow();
    if (window !== null && !window.isDestroyed()) {
      window.setBackgroundColor(paletteFor(mode).chrome.appBackground);
      window.webContents.send(IPC_CHANNELS.themeChanged, mode);
    }
    options.onThemeChanged?.(mode);
  };

  nativeTheme.on('updated', onNativeThemeUpdated);

  return {
    current,
    dispose(): void {
      nativeTheme.off('updated', onNativeThemeUpdated);
    },
  };
}

import type { BrowserWindow, OpenDialogOptions, OpenDialogReturnValue } from 'electron';

export type ProjectPicker = (
  window: BrowserWindow | null,
  defaultPath: string | null,
) => Promise<string | null>;

export type ShowOpenDialog = (
  window: BrowserWindow | null,
  options: OpenDialogOptions,
) => Promise<Pick<OpenDialogReturnValue, 'canceled' | 'filePaths'>>;

export function createProjectPicker(showOpenDialog: ShowOpenDialog): ProjectPicker {
  return async (window, defaultPath) => {
    const options: OpenDialogOptions = {
      title: 'Choose Project directory',
      properties: ['openDirectory'],
      ...(defaultPath !== null ? { defaultPath } : {}),
    };
    const result = await showOpenDialog(window, options);
    if (result.canceled) {
      return null;
    }
    return result.filePaths[0] ?? null;
  };
}

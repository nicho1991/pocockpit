import type { BrowserWindow, OpenDialogOptions, OpenDialogReturnValue } from 'electron';

export type WorkingDirectoryPicker = (
  window: BrowserWindow | null,
  defaultPath: string | null,
) => Promise<string | null>;

export type ShowOpenDialog = (
  window: BrowserWindow | null,
  options: OpenDialogOptions,
) => Promise<Pick<OpenDialogReturnValue, 'canceled' | 'filePaths'>>;

export function createWorkingDirectoryPicker(
  showOpenDialog: ShowOpenDialog,
): WorkingDirectoryPicker {
  return async (window, defaultPath) => {
    const options: OpenDialogOptions = {
      title: 'Choose Working Directory',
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

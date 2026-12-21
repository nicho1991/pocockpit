import type { BrowserWindow, WebContents } from 'electron';

export function isFromWindow(sender: WebContents, window: BrowserWindow | null): boolean {
  return window?.webContents === sender;
}

export function sendToWindow(
  window: BrowserWindow | null,
  channel: string,
  payload: unknown,
): void {
  if (window === null || window.isDestroyed() || window.webContents.isDestroyed()) {
    return;
  }
  window.webContents.send(channel, payload);
}

import type { IpcMain, WebContents } from 'electron';

import { IPC_CHANNELS, isTerminalInput, parseTerminalSize } from '../shared/bridge';

function formatEcho(data: string): string {
  let output = '';
  for (const character of data) {
    if (character === '\r') {
      output += '\r\n';
    } else if (character === '\t' || (character >= ' ' && character !== '\u007f')) {
      output += character;
    }
  }
  return output;
}

function formatBanner(cols: number, rows: number): string {
  return `Pocockpit walking skeleton (${String(cols)}x${String(rows)}). Type to see the main-process echo.\r\n`;
}

export function registerTerminalStub(ipc: IpcMain, target: () => WebContents | null): void {
  ipc.on(IPC_CHANNELS.terminalInput, (event, payload: unknown) => {
    const webContents = target();
    if (webContents === null || event.sender !== webContents || !isTerminalInput(payload)) {
      return;
    }
    event.sender.send(IPC_CHANNELS.terminalOutput, formatEcho(payload));
  });

  ipc.on(IPC_CHANNELS.terminalReady, (event, payload: unknown) => {
    const webContents = target();
    const size = parseTerminalSize(payload);
    if (webContents === null || event.sender !== webContents || size === null) {
      return;
    }
    event.sender.send(IPC_CHANNELS.terminalOutput, formatBanner(size.cols, size.rows));
  });
}

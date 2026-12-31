import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS } from '../shared/bridge';
import type { FootprintScanResult } from '../shared/footprint';
import type { FootprintScanner } from './footprint';
import { isFromWindow } from './ipc-window';

export interface FootprintBridge {
  dispose(): void;
}

const REJECTED_SCAN: FootprintScanResult = {
  ok: false,
  error: 'The Footprint scan was rejected.',
};

export function registerFootprintBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  scanner: FootprintScanner,
): FootprintBridge {
  ipc.handle(IPC_CHANNELS.footprintScan, async (event): Promise<FootprintScanResult> => {
    if (!isFromWindow(event.sender, getWindow())) {
      return REJECTED_SCAN;
    }
    return scanner.scan();
  });

  return {
    dispose(): void {
      ipc.removeHandler(IPC_CHANNELS.footprintScan);
    },
  };
}

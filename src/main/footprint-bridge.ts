import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS } from '../shared/bridge';
import { parseFootprintCleanupRequest } from '../shared/footprint';
import type { FootprintCleanupResult, FootprintScanResult } from '../shared/footprint';
import type { FootprintScanner } from './footprint';
import { isFromWindow } from './ipc-window';

export interface FootprintBridge {
  dispose(): void;
}

const REJECTED_SCAN: FootprintScanResult = {
  ok: false,
  error: 'The Footprint scan was rejected.',
};

const REJECTED_CLEANUP: FootprintCleanupResult = {
  ok: false,
  error: 'The Footprint cleanup was rejected.',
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

  ipc.handle(
    IPC_CHANNELS.footprintCleanup,
    async (event, payload: unknown): Promise<FootprintCleanupResult> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return REJECTED_CLEANUP;
      }
      const request = parseFootprintCleanupRequest(payload);
      if (request === null) {
        return REJECTED_CLEANUP;
      }
      return scanner.remove(request.ids);
    },
  );

  return {
    dispose(): void {
      ipc.removeHandler(IPC_CHANNELS.footprintScan);
      ipc.removeHandler(IPC_CHANNELS.footprintCleanup);
    },
  };
}

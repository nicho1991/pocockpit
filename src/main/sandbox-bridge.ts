import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS } from '../shared/bridge';
import { EMPTY_SANDBOX_SNAPSHOT } from '../shared/sandbox';
import type { SandboxSnapshot } from '../shared/sandbox';
import type { SandboxObserver } from './sandbox-observation';
import { isFromWindow, sendToWindow } from './ipc-window';

export interface SandboxBridge {
  dispose(): void;
}

export function registerSandboxBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  observer: SandboxObserver,
): SandboxBridge {
  const unsubscribe = observer.onChange((snapshot: SandboxSnapshot) => {
    sendToWindow(getWindow(), IPC_CHANNELS.sandboxChanged, snapshot);
  });

  ipc.handle(IPC_CHANNELS.sandboxSnapshot, async (event): Promise<SandboxSnapshot> => {
    if (!isFromWindow(event.sender, getWindow())) {
      return EMPTY_SANDBOX_SNAPSHOT;
    }
    return observer.refresh();
  });

  return {
    dispose(): void {
      unsubscribe();
      ipc.removeHandler(IPC_CHANNELS.sandboxSnapshot);
    },
  };
}

import type { BrowserWindow, IpcMain } from 'electron';

import {
  IPC_CHANNELS,
  parseSandboxStartRequest,
  parseSandboxTerminateRequest,
} from '../shared/bridge';
import type { SandboxStartResult, SandboxTerminateResult } from '../shared/bridge';
import { EMPTY_SANDBOX_SNAPSHOT } from '../shared/sandbox';
import type { SandboxSnapshot } from '../shared/sandbox';
import type { SandboxObserver } from './sandbox-observation';
import type { SandboxCoordinator } from './sandbox-start';
import { isFromWindow, sendToWindow } from './ipc-window';

export interface SandboxBridge {
  dispose(): void;
}

const REJECTED_START: SandboxStartResult = {
  ok: false,
  error: 'The Sandbox request was rejected.',
};

const REJECTED_TERMINATE: SandboxTerminateResult = {
  ok: false,
  error: 'The Sandbox request was rejected.',
};

export function registerSandboxBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  observer: SandboxObserver,
  coordinator: SandboxCoordinator,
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

  ipc.handle(
    IPC_CHANNELS.sandboxStart,
    async (event, payload: unknown): Promise<SandboxStartResult> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return REJECTED_START;
      }
      const parsed = parseSandboxStartRequest(payload);
      if (parsed === null) {
        return REJECTED_START;
      }
      return coordinator.startSandbox(parsed.sessionId);
    },
  );

  ipc.handle(
    IPC_CHANNELS.sandboxTerminate,
    async (event, payload: unknown): Promise<SandboxTerminateResult> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return REJECTED_TERMINATE;
      }
      const parsed = parseSandboxTerminateRequest(payload);
      if (parsed === null) {
        return REJECTED_TERMINATE;
      }
      return coordinator.terminateSandbox(parsed);
    },
  );

  return {
    dispose(): void {
      unsubscribe();
      ipc.removeHandler(IPC_CHANNELS.sandboxSnapshot);
      ipc.removeHandler(IPC_CHANNELS.sandboxStart);
      ipc.removeHandler(IPC_CHANNELS.sandboxTerminate);
    },
  };
}

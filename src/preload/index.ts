import { contextBridge, ipcRenderer } from 'electron';

import {
  IPC_CHANNELS,
  isTerminalInput,
  isTerminalOutput,
  parseTerminalSize,
} from '../shared/bridge';
import type { PocockpitBridge, TerminalSize } from '../shared/bridge';

const bridge: PocockpitBridge = {
  sendTerminalInput(data: string): void {
    if (!isTerminalInput(data)) {
      throw new Error('Refused to send an invalid terminal input payload');
    }
    ipcRenderer.send(IPC_CHANNELS.terminalInput, data);
  },
  onTerminalOutput(listener: (data: string) => void): void {
    ipcRenderer.on(IPC_CHANNELS.terminalOutput, (_event, payload: unknown) => {
      if (isTerminalOutput(payload)) {
        listener(payload);
      }
    });
  },
  notifyTerminalReady(size: TerminalSize): void {
    const parsed = parseTerminalSize(size);
    if (parsed === null) {
      throw new Error('Refused to send an invalid terminal size payload');
    }
    ipcRenderer.send(IPC_CHANNELS.terminalReady, parsed);
  },
  notifyTerminalResize(size: TerminalSize): void {
    const parsed = parseTerminalSize(size);
    if (parsed === null) {
      throw new Error('Refused to send an invalid terminal size payload');
    }
    ipcRenderer.send(IPC_CHANNELS.terminalResize, parsed);
  },
};

contextBridge.exposeInMainWorld('pocockpit', bridge);

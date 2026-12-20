import { contextBridge, ipcRenderer } from 'electron';

import {
  IPC_CHANNELS,
  isTerminalInput,
  isTerminalOutput,
  parseRuntimeState,
  parseTerminalSize,
  parseWindowState,
} from '../shared/bridge';
import type { PocockpitBridge, RuntimeState, TerminalSize, WindowState } from '../shared/bridge';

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
  async restartRuntime(): Promise<boolean> {
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.runtimeRestart);
    return payload === true;
  },
  onRuntimeStateChanged(listener: (state: RuntimeState) => void): void {
    ipcRenderer.on(IPC_CHANNELS.runtimeStateChanged, (_event, payload: unknown) => {
      const state = parseRuntimeState(payload);
      if (state !== null) {
        listener(state);
      }
    });
  },
  minimizeWindow(): void {
    ipcRenderer.send(IPC_CHANNELS.windowMinimize);
  },
  toggleMaximizeWindow(): void {
    ipcRenderer.send(IPC_CHANNELS.windowMaximizeToggle);
  },
  closeWindow(): void {
    ipcRenderer.send(IPC_CHANNELS.windowClose);
  },
  async getWindowState(): Promise<WindowState | null> {
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.windowGetState);
    return parseWindowState(payload);
  },
  onWindowStateChanged(listener: (state: WindowState) => void): void {
    ipcRenderer.on(IPC_CHANNELS.windowStateChanged, (_event, payload: unknown) => {
      const state = parseWindowState(payload);
      if (state !== null) {
        listener(state);
      }
    });
  },
};

contextBridge.exposeInMainWorld('pocockpit', bridge);

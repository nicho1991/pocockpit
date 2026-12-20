import type { ThemeMode } from './theme';

export const IPC_CHANNELS = {
  terminalInput: 'terminal:input',
  terminalOutput: 'terminal:output',
  terminalReady: 'terminal:ready',
  terminalResize: 'terminal:resize',
  clipboardReadText: 'clipboard:read-text',
  clipboardWriteText: 'clipboard:write-text',
  runtimeRestart: 'runtime:restart',
  runtimeStateChanged: 'runtime:state-changed',
  windowMinimize: 'window:minimize',
  windowMaximizeToggle: 'window:maximize-toggle',
  windowClose: 'window:close',
  windowGetState: 'window:get-state',
  windowStateChanged: 'window:state-changed',
  themeGet: 'theme:get',
  themeChanged: 'theme:changed',
} as const;

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export interface WindowState {
  readonly maximized: boolean;
  readonly minimized: boolean;
}

export type RuntimeState =
  { readonly status: 'ended' } | { readonly status: 'crashed'; readonly message: string };

export interface PocockpitBridge {
  sendTerminalInput(data: string): void;
  onTerminalOutput(listener: (data: string) => void): void;
  notifyTerminalReady(size: TerminalSize): void;
  notifyTerminalResize(size: TerminalSize): void;
  readClipboardText(): Promise<string | null>;
  writeClipboardText(text: string): void;
  restartRuntime(): Promise<boolean>;
  onRuntimeStateChanged(listener: (state: RuntimeState) => void): void;
  minimizeWindow(): void;
  toggleMaximizeWindow(): void;
  closeWindow(): void;
  getWindowState(): Promise<WindowState | null>;
  onWindowStateChanged(listener: (state: WindowState) => void): void;
  getTheme(): Promise<ThemeMode>;
  onThemeChanged(listener: (mode: ThemeMode) => void): void;
}

export function isTerminalInput(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function isTerminalOutput(value: unknown): value is string {
  return typeof value === 'string';
}

export function isClipboardText(value: unknown): value is string {
  return typeof value === 'string';
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function parseTerminalSize(value: unknown): TerminalSize | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const cols = record['cols'];
  const rows = record['rows'];
  if (!isPositiveInteger(cols) || !isPositiveInteger(rows)) {
    return null;
  }

  return { cols, rows };
}

export function parseWindowState(value: unknown): WindowState | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const maximized = record['maximized'];
  const minimized = record['minimized'];
  if (typeof maximized !== 'boolean' || typeof minimized !== 'boolean') {
    return null;
  }

  return { maximized, minimized };
}

export function parseRuntimeState(value: unknown): RuntimeState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const status = record['status'];
  if (status === 'ended') {
    return { status };
  }
  if (status === 'crashed') {
    const message = record['message'];
    if (typeof message === 'string' && message.length > 0) {
      return { status, message };
    }
  }
  return null;
}

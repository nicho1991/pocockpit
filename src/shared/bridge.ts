export const IPC_CHANNELS = {
  terminalInput: 'terminal:input',
  terminalOutput: 'terminal:output',
  terminalReady: 'terminal:ready',
  terminalResize: 'terminal:resize',
} as const;

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export interface PocockpitBridge {
  sendTerminalInput(data: string): void;
  onTerminalOutput(listener: (data: string) => void): void;
  notifyTerminalReady(size: TerminalSize): void;
  notifyTerminalResize(size: TerminalSize): void;
}

export function isTerminalInput(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function isTerminalOutput(value: unknown): value is string {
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

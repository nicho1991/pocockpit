import type { Terminal } from '@earendil-works/pi-tui';
import type { BrowserWindow, IpcMain, WebContents } from 'electron';

import { IPC_CHANNELS, isTerminalInput, parseTerminalSize } from '../shared/bridge';
import type { TerminalSize } from '../shared/bridge';
import type { ThemeMode } from '../shared/theme';
import type { PiSessionHandle } from './pi-runtime';

const BRACKETED_PASTE_START = '\x1b[?2004h';
const BRACKETED_PASTE_STOP = '\x1b[?2004l';
// pi-tui turns on all-motion mouse reporting; dropping it keeps clicks/drag/wheel working without hover traffic.
const ALL_MOTION_MOUSE_SEQUENCE = '\x1b[?1003h';
// xterm.js does not report mode 2031 changes, so the bridge injects the CSI ?997 reply pi's TUI parses.
const COLOR_SCHEME_DARK_REPORT = '\x1b[?997;1n';
const COLOR_SCHEME_LIGHT_REPORT = '\x1b[?997;2n';

export class BridgeTerminal implements Terminal {
  #sender: WebContents;
  #columns: number;
  #rows: number;
  #onInput: ((data: string) => void) | null = null;
  #onResize: (() => void) | null = null;
  #pendingOutput: string[] = [];
  #pendingInput: string[] = [];
  #outputFlushScheduled = false;
  #inputFlushScheduled = false;
  #mouseSequenceCarry = '';
  // xterm.js 6 has no kitty keyboard protocol, so pi-tui falls back to legacy key encoding.
  readonly kittyProtocolActive = false;

  constructor(sender: WebContents, size: TerminalSize) {
    this.#sender = sender;
    this.#columns = size.cols;
    this.#rows = size.rows;
  }

  get columns(): number {
    return this.#columns;
  }

  get rows(): number {
    return this.#rows;
  }

  start(onInput: (data: string) => void, onResize: () => void): void {
    this.#onInput = onInput;
    this.#onResize = onResize;
    // xterm.js only wraps pasted text in bracketed paste markers when the mode is enabled here.
    this.write(BRACKETED_PASTE_START);
    this.#scheduleInputFlush();
  }

  stop(): void {
    this.#onInput = null;
    this.#onResize = null;
    this.write(BRACKETED_PASTE_STOP);
    this.#flushOutput();
  }

  restoreOnExit(before: string, after: string): void {
    this.write(`${before}${BRACKETED_PASTE_STOP}${after}`);
    this.#flushOutput();
  }

  drainInput(): Promise<void> {
    return Promise.resolve();
  }

  write(data: string): void {
    if (data.length === 0) {
      return;
    }
    this.#pendingOutput.push(data);
    if (this.#outputFlushScheduled) {
      return;
    }
    this.#outputFlushScheduled = true;
    setImmediate(() => {
      this.#outputFlushScheduled = false;
      this.#flushOutput();
    });
  }

  pushInput(data: string): void {
    this.#pendingInput.push(data);
    this.#scheduleInputFlush();
  }

  resize(cols: number, rows: number): void {
    if (cols === this.#columns && rows === this.#rows) {
      return;
    }
    this.#columns = cols;
    this.#rows = rows;
    this.#onResize?.();
  }

  moveBy(lines: number): void {
    if (lines > 0) {
      this.write(`\x1b[${String(lines)}B`);
    } else if (lines < 0) {
      this.write(`\x1b[${String(-lines)}A`);
    }
  }

  hideCursor(): void {
    this.write('\x1b[?25l');
  }

  showCursor(): void {
    this.write('\x1b[?25h');
  }

  clearLine(): void {
    this.write('\x1b[K');
  }

  clearFromCursor(): void {
    this.write('\x1b[J');
  }

  clearScreen(): void {
    this.write('\x1b[2J\x1b[H');
  }

  setTitle(): void {
    // The window title belongs to the app chrome, not to pi.
  }

  setProgress(): void {
    // xterm.js has no OSC 9;4 taskbar progress.
  }

  setProgramStatus(): void {
    // xterm.js has no OSC 7501 program status.
  }

  #scheduleInputFlush(): void {
    if (this.#inputFlushScheduled || this.#onInput === null) {
      return;
    }
    this.#inputFlushScheduled = true;
    setImmediate(() => {
      this.#inputFlushScheduled = false;
      const onInput = this.#onInput;
      if (onInput === null) {
        return;
      }
      const chunks = this.#pendingInput;
      this.#pendingInput = [];
      for (const chunk of chunks) {
        onInput(chunk);
      }
    });
  }

  #flushOutput(): void {
    if (this.#pendingOutput.length === 0) {
      return;
    }
    const output = this.#rewriteMouseModes(this.#pendingOutput.join(''));
    this.#pendingOutput = [];
    if (output.length === 0 || this.#sender.isDestroyed()) {
      return;
    }
    this.#sender.send(IPC_CHANNELS.terminalOutput, output);
  }

  #rewriteMouseModes(data: string): string {
    let input = data;
    if (this.#mouseSequenceCarry.length > 0) {
      input = this.#mouseSequenceCarry + input;
      this.#mouseSequenceCarry = '';
    }
    let output = input.replaceAll(ALL_MOTION_MOUSE_SEQUENCE, '');
    const maxTail = Math.min(output.length, ALL_MOTION_MOUSE_SEQUENCE.length - 1);
    for (let length = maxTail; length > 0; length -= 1) {
      const tail = output.slice(-length);
      if (ALL_MOTION_MOUSE_SEQUENCE.startsWith(tail)) {
        this.#mouseSequenceCarry = tail;
        output = output.slice(0, -length);
        break;
      }
    }
    return output;
  }
}

export interface TerminalBridgeOptions {
  readonly resolveStartDirectory: () => string;
  readonly startSession: (options: { cwd: string; terminal: Terminal }) => Promise<PiSessionHandle>;
}

export interface TerminalBridgeController {
  shutdown(): Promise<void>;
  notifyThemeChanged(mode: ThemeMode): void;
}

export function registerTerminalBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  options: TerminalBridgeOptions,
): TerminalBridgeController {
  let terminal: BridgeTerminal | null = null;
  let session: PiSessionHandle | null = null;
  let sessionStart: Promise<void> | null = null;
  let shuttingDown = false;

  ipc.on(IPC_CHANNELS.terminalReady, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const size = parseTerminalSize(payload);
    if (size === null) {
      return;
    }
    if (terminal !== null) {
      terminal.resize(size.cols, size.rows);
      return;
    }
    const activeTerminal = new BridgeTerminal(event.sender, size);
    terminal = activeTerminal;
    sessionStart = options
      .startSession({ cwd: options.resolveStartDirectory(), terminal: activeTerminal })
      .then(async (handle) => {
        if (shuttingDown) {
          await handle.stop();
          return;
        }
        session = handle;
        void handle.done.catch((error: unknown) => {
          console.error('[pocockpit] pi session failed:', error);
        });
      })
      .catch((error: unknown) => {
        console.error('[pocockpit] failed to start pi runtime:', error);
        const message = error instanceof Error ? error.message : String(error);
        activeTerminal.write(`\r\nPocockpit could not start pi: ${message}\r\n`);
      });
  });

  ipc.on(IPC_CHANNELS.terminalResize, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const size = parseTerminalSize(payload);
    if (size === null || terminal === null) {
      return;
    }
    terminal.resize(size.cols, size.rows);
  });

  ipc.on(IPC_CHANNELS.terminalInput, (event, payload: unknown) => {
    if (
      !isFromWindow(event.sender, getWindow()) ||
      !isTerminalInput(payload) ||
      terminal === null
    ) {
      return;
    }
    terminal.pushInput(payload);
  });

  return {
    async shutdown(): Promise<void> {
      shuttingDown = true;
      const active =
        session ?? (sessionStart === null ? null : await sessionStart.then(() => session));
      session = null;
      await active?.stop();
    },
    notifyThemeChanged(mode: ThemeMode): void {
      terminal?.pushInput(mode === 'dark' ? COLOR_SCHEME_DARK_REPORT : COLOR_SCHEME_LIGHT_REPORT);
    },
  };
}

function isFromWindow(sender: WebContents, window: BrowserWindow | null): boolean {
  return window?.webContents === sender;
}

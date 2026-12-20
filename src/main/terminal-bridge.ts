import type { Terminal } from '@earendil-works/pi-tui';
import type { BrowserWindow, IpcMain, WebContents } from 'electron';

import { IPC_CHANNELS, isTerminalInput, parseTerminalSize } from '../shared/bridge';
import type { RuntimeState, TerminalSize } from '../shared/bridge';
import type { ThemeMode } from '../shared/theme';
import { errorMessage } from './error-message';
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
  #detached = false;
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

  // Retiring the owning session drops leftover output so it cannot bleed into the next one.
  detach(): void {
    this.#detached = true;
    this.#onInput = null;
    this.#onResize = null;
    this.#pendingOutput = [];
    this.#pendingInput = [];
    this.#mouseSequenceCarry = '';
  }

  restoreOnExit(before: string, after: string): void {
    this.write(`${before}${BRACKETED_PASTE_STOP}${after}`);
    this.#flushOutput();
  }

  drainInput(): Promise<void> {
    return Promise.resolve();
  }

  write(data: string): void {
    if (data.length === 0 || this.#detached) {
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
    if (this.#detached) {
      return;
    }
    this.#pendingInput.push(data);
    this.#scheduleInputFlush();
  }

  resize(cols: number, rows: number): void {
    if (cols === this.#columns && rows === this.#rows) {
      return;
    }
    this.#columns = cols;
    this.#rows = rows;
    if (!this.#detached) {
      this.#onResize?.();
    }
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
    if (this.#detached || this.#inputFlushScheduled || this.#onInput === null) {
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
    if (this.#detached || output.length === 0 || this.#sender.isDestroyed()) {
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
  readonly recordLastProject: (projectPath: string) => void;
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
  let pendingCleanup: Promise<void> = Promise.resolve();
  let sessionCwd: string | null = null;
  let generation = 0;
  let shuttingDown = false;
  const isShuttingDown = (): boolean => shuttingDown;
  let shutdownPromise: Promise<void> | null = null;

  const logError = (message: string, error: unknown): void => {
    console.error(`[pocockpit] ${message}`, error);
  };

  const stopHandle = async (handle: PiSessionHandle): Promise<void> => {
    try {
      await handle.stop();
    } catch (error) {
      logError('failed to stop pi session:', error);
    }
  };

  const sendRuntimeState = (state: RuntimeState): void => {
    const window = getWindow();
    if (window === null || window.isDestroyed() || window.webContents.isDestroyed()) {
      return;
    }
    window.webContents.send(IPC_CHANNELS.runtimeStateChanged, state);
  };

  const handleSessionSettled = (
    sessionGeneration: number,
    handle: PiSessionHandle,
    outcome: { readonly crashed: false } | { readonly crashed: true; readonly error: unknown },
  ): void => {
    if (sessionGeneration !== generation || isShuttingDown() || session !== handle) {
      return;
    }
    session = null;
    terminal?.detach();
    terminal = null;
    if (outcome.crashed) {
      logError('pi session crashed:', outcome.error);
    }
    pendingCleanup = pendingCleanup.then(() => stopHandle(handle));
    sendRuntimeState(
      outcome.crashed
        ? { status: 'crashed', message: errorMessage(outcome.error) }
        : { status: 'ended' },
    );
  };

  const startSession = (
    sessionGeneration: number,
    cwd: string,
    activeTerminal: BridgeTerminal,
  ): void => {
    sessionStart = (async (): Promise<void> => {
      await pendingCleanup;
      if (sessionGeneration !== generation || isShuttingDown()) {
        return;
      }
      try {
        options.recordLastProject(cwd);
        const handle = await options.startSession({ cwd, terminal: activeTerminal });
        if (sessionGeneration !== generation || isShuttingDown()) {
          await stopHandle(handle);
          return;
        }
        session = handle;
        void handle.done.then(
          () => {
            handleSessionSettled(sessionGeneration, handle, { crashed: false });
          },
          (error: unknown) => {
            handleSessionSettled(sessionGeneration, handle, { crashed: true, error });
          },
        );
      } catch (error) {
        if (sessionGeneration !== generation || isShuttingDown()) {
          return;
        }
        logError('failed to start pi runtime:', error);
        activeTerminal.write(`\r\nPocockpit could not start pi: ${errorMessage(error)}\r\n`);
      }
    })();
  };

  const stopActiveSession = async (): Promise<void> => {
    generation += 1;
    const activeTerminal = terminal;
    const activeSession = session;
    const starting = sessionStart;
    terminal = null;
    session = null;
    sessionStart = null;
    activeTerminal?.detach();
    if (activeSession !== null) {
      await stopHandle(activeSession);
    }
    if (starting !== null) {
      await starting;
    }
    await pendingCleanup;
  };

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
    if (isShuttingDown()) {
      return;
    }
    const activeTerminal = new BridgeTerminal(event.sender, size);
    terminal = activeTerminal;
    const cwd = sessionCwd ?? options.resolveStartDirectory();
    sessionCwd = cwd;
    startSession(generation, cwd, activeTerminal);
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

  ipc.handle(IPC_CHANNELS.runtimeRestart, async (event): Promise<boolean> => {
    if (!isFromWindow(event.sender, getWindow()) || isShuttingDown()) {
      return false;
    }
    await stopActiveSession();
    return true;
  });

  return {
    shutdown(): Promise<void> {
      shutdownPromise ??= (async (): Promise<void> => {
        shuttingDown = true;
        await stopActiveSession();
      })();
      return shutdownPromise;
    },
    notifyThemeChanged(mode: ThemeMode): void {
      terminal?.pushInput(mode === 'dark' ? COLOR_SCHEME_DARK_REPORT : COLOR_SCHEME_LIGHT_REPORT);
    },
  };
}

function isFromWindow(sender: WebContents, window: BrowserWindow | null): boolean {
  return window?.webContents === sender;
}

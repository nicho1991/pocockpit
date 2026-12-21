import type { Terminal } from '@earendil-works/pi-tui';

import type { WorkerTerminalSize, WorkerToMainMessage } from '../shared/session-worker-protocol';

const BRACKETED_PASTE_START = '\x1b[?2004h';
const BRACKETED_PASTE_STOP = '\x1b[?2004l';
// pi-tui turns on all-motion mouse reporting; dropping it keeps clicks/drag/wheel working without hover traffic.
const ALL_MOTION_MOUSE_SEQUENCE = '\x1b[?1003h';

export interface WorkerOutputPort {
  postMessage(message: WorkerToMainMessage): void;
}

export class WorkerTerminal implements Terminal {
  #port: WorkerOutputPort;
  #columns: number;
  #rows: number;
  #onInput: ((data: string) => void) | null = null;
  #onResize: (() => void) | null = null;
  #pendingOutput: string[] = [];
  #pendingInput: string[] = [];
  #outputFlushScheduled = false;
  #inputFlushScheduled = false;
  #mouseSequenceCarry = '';
  #closed = false;
  // xterm.js 6 has no kitty keyboard protocol, so pi-tui falls back to legacy key encoding.
  readonly kittyProtocolActive = false;

  constructor(port: WorkerOutputPort, size: WorkerTerminalSize) {
    this.#port = port;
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

  close(): void {
    this.#closed = true;
    this.#onInput = null;
    this.#onResize = null;
    this.#pendingOutput = [];
    this.#pendingInput = [];
  }

  restoreOnExit(before: string, after: string): void {
    this.write(`${before}${BRACKETED_PASTE_STOP}${after}`);
    this.#flushOutput();
  }

  drainInput(): Promise<void> {
    return Promise.resolve();
  }

  write(data: string): void {
    if (data.length === 0 || this.#closed) {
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
    if (this.#closed) {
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
    if (!this.#closed) {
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
    if (this.#closed || this.#inputFlushScheduled || this.#onInput === null) {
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
    if (this.#closed || output.length === 0) {
      return;
    }
    this.#port.postMessage({ type: 'output', data: output });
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

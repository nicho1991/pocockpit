// THROWAWAY prototype for wayfinder issue #4.
//
// Question: does the real pi InteractiveMode (AgentSessionRuntime +
// DefaultResourceLoader, in the Electron main process) render correctly into
// xterm.js through a custom Terminal implementation?
//
// This main.mjs:
//   1. creates an Electron window with an xterm.js renderer (index.html + renderer.js)
//   2. waits for the renderer to report its xterm dimensions
//   3. builds the real pi SDK runtime (DefaultResourceLoader + AgentSessionRuntime)
//   4. constructs InteractiveMode with a custom IpcTerminal that pipes write() to
//      the renderer's xterm.js and feeds xterm.js onData back into onInput

import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const log = (...args) => console.log('[main]', ...args);
const logError = (...args) => console.error('[main]', ...args);

// GUI launches (e.g. from a .desktop file) have no TERM/COLORTERM, so pi-tui's
// env-based capability detection would downgrade colors and disable hyperlinks.
// xterm.js supports truecolor and OSC 8 hyperlinks but no image protocol, so
// force those defaults when unset (documented as a gotcha for a real app).
process.env.COLORTERM ||= 'truecolor';
process.env.PI_HYPERLINKS ??= '1';
process.env.PI_IMAGE_PROTOCOL ??= 'none';

// Same defaults as a human running `pi` from their home directory, so the
// prototype shares ~/.pi/agent (auth, settings, sessions, packages, skills).
const cwd = process.env.POCOCKPIT_CWD || os.homedir();

let win = null;
let terminal = null;
let runtime = null;
let interactiveMode = null;
let piStarted = false;
let quitting = false;

/**
 * Custom pi-tui `Terminal` backed by IPC to the xterm.js renderer.
 *
 * Implements the `Terminal` interface from @earendil-works/pi-tui:
 *   start/stop/restoreOnExit/drainInput/write/columns/rows/kittyProtocolActive/
 *   moveBy/hideCursor/showCursor/clearLine/clearFromCursor/clearScreen/
 *   setTitle/setProgress/setProgramStatus
 *
 * Cursor ops are plain ANSI escapes written through the same pipe as pi's own
 * output. `kittyProtocolActive` stays false because xterm.js 6.0.0 does not
 * implement the kitty keyboard protocol; pi-tui will use legacy key encoding.
 */
class IpcTerminal {
  #wc = null;
  #rendererReady = false;
  #pendingOutput = [];
  #columns = 80;
  #rows = 24;
  #onInput = null;
  #onResize = null;
  #pendingInput = [];
  #started = false;
  #progressActive = false;
  #progressTimer = null;
  #programStatus = undefined;
  #writeCount = 0;
  #writeChars = 0;
  #inputCount = 0;
  #lastWriteLogAt = 0;

  stats() {
    return {
      writes: this.#writeCount,
      chars: this.#writeChars,
      inputs: this.#inputCount,
      ready: this.#rendererReady,
      started: this.#started,
      cols: this.#columns,
      rows: this.#rows,
      pendingOutput: this.#pendingOutput.length,
    };
  }

  attachRenderer(webContents, cols, rows) {
    this.#wc = webContents;
    this.#rendererReady = true;
    if (Number.isInteger(cols) && cols > 0) this.#columns = cols;
    if (Number.isInteger(rows) && rows > 0) this.#rows = rows;
    const pending = this.#pendingOutput;
    this.#pendingOutput = [];
    for (const chunk of pending) this.#send(chunk);
    log(`IpcTerminal attached to renderer (${this.#columns}x${this.#rows}, flushed ${pending.length} queued writes)`);
  }

  #send(data) {
    if (this.#wc && !this.#wc.isDestroyed()) {
      this.#wc.send('terminal:output', data);
    } else {
      this.#pendingOutput.push(data);
    }
  }

  /** Called from IPC when xterm.js emits onData (keystrokes, paste, terminal replies). */
  pushInput(data) {
    if (typeof data !== 'string') return;
    this.#inputCount += 1;
    // Log early input and all escape sequences (terminal replies, arrows, paste).
    if (this.#inputCount <= 12 || data.startsWith('\x1b')) {
      log(`terminal.input #${this.#inputCount} (${data.length} chars): ${JSON.stringify(data.slice(0, 80))}`);
    }
    if (this.#onInput) {
      this.#onInput(data);
    } else {
      this.#pendingInput.push(data);
    }
  }

  /** Called from IPC when the renderer reports a new xterm grid size. */
  resize(cols, rows) {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) return;
    if (cols === this.#columns && rows === this.#rows) return;
    this.#columns = cols;
    this.#rows = rows;
    log(`IpcTerminal resize -> ${cols}x${rows}`);
    if (this.#onResize) this.#onResize();
  }

  // --- Terminal interface ---------------------------------------------------

  start(onInput, onResize) {
    this.#onInput = onInput;
    this.#onResize = onResize;
    this.#started = true;
    // ProcessTerminal enables bracketed paste itself; pi's TUI relies on the
    // terminal doing it. Without this, xterm.js paste is not wrapped in
    // ESC[200~..201~ and multi-line paste behaviour differs.
    this.write('\x1b[?2004h');
    log('Terminal.start(onInput, onResize) called by pi-tui');
    const pending = this.#pendingInput;
    this.#pendingInput = [];
    for (const data of pending) onInput(data);
  }

  stop() {
    this.#started = false;
    this.#onInput = null;
    this.#onResize = null;
    this.#clearProgressTimer();
    this.write('\x1b[?2004l');
    log('Terminal.stop() called by pi-tui');
  }

  restoreOnExit(before, after) {
    // The TUI registers this on process 'exit'; IPC cannot be awaited there, so
    // best-effort write only (the window is usually gone by this point anyway).
    try {
      this.write(`${before ?? ''}${after ?? ''}`);
    } catch {
      // ignore
    }
  }

  async drainInput(_maxMs = 1000, _idleMs = 50) {
    // No raw stdin to drain; xterm.js only sends data on user interaction.
  }

  write(data) {
    this.#writeCount += 1;
    this.#writeChars += data.length;
    const now = Date.now();
    if (this.#writeCount <= 3 || now - this.#lastWriteLogAt > 2000) {
      this.#lastWriteLogAt = now;
      log(
        `terminal.write #${this.#writeCount} (${data.length} chars): ${JSON.stringify(data.slice(0, 100))}${data.length > 100 ? '…' : ''}`,
      );
    }
    this.#send(data);
  }

  get columns() {
    return this.#columns;
  }

  get rows() {
    return this.#rows;
  }

  get kittyProtocolActive() {
    // xterm.js 6.0.0 has no kitty keyboard protocol support.
    return false;
  }

  moveBy(lines) {
    if (lines > 0) this.write(`\x1b[${lines}B`);
    else if (lines < 0) this.write(`\x1b[${-lines}A`);
  }

  hideCursor() {
    this.write('\x1b[?25l');
  }

  showCursor() {
    this.write('\x1b[?25h');
  }

  clearLine() {
    this.write('\x1b[K');
  }

  clearFromCursor() {
    this.write('\x1b[J');
  }

  clearScreen() {
    this.write('\x1b[2J\x1b[H');
  }

  setTitle(title) {
    const safe = String(title).replace(/[\x00-\x1f\x7f]/g, '');
    this.write(`\x1b]0;${safe}\x07`);
  }

  setProgress(active) {
    this.#progressActive = !!active;
    if (active) {
      this.write('\x1b]9;4;3\x07');
      if (!this.#progressTimer) {
        this.#progressTimer = setInterval(() => this.write('\x1b]9;4;3\x07'), 1000);
        this.#progressTimer.unref?.();
      }
    } else {
      this.#clearProgressTimer();
      this.write('\x1b]9;4;0\x07');
    }
  }

  #clearProgressTimer() {
    if (this.#progressTimer) {
      clearInterval(this.#progressTimer);
      this.#progressTimer = null;
    }
  }

  setProgramStatus(status) {
    this.#programStatus = status?.state === 'clear' ? undefined : status;
    // OSC 7501 is not implemented by xterm.js; stored only so the prototype can
    // report what pi tried to send. pi's own program-status reporter is gated on
    // capability negotiation, which this terminal never performs.
    if (this.#programStatus) {
      log(`setProgramStatus: ${JSON.stringify(this.#programStatus)}`);
    }
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'Pocockpit #4 prototype — pi InteractiveMode -> xterm.js',
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Surface renderer console messages in the terminal we launch from.
  win.webContents.on('console-message', (...args) => {
    let message;
    let level;
    let line;
    let source;
    if (args.length >= 2 && typeof args[1] === 'number') {
      // Legacy signature: (event, level, message, line, sourceId)
      [, level, message, line, source] = args;
    } else if (args[0] && typeof args[0] === 'object') {
      // Newer signature: (event) with properties
      const e = args[0];
      message = e.message;
      level = e.level;
      line = e.lineNumber;
      source = e.sourceId;
    } else {
      message = args.join(' ');
    }
    console.log(`[renderer:${level ?? 'log'}] ${message}${source ? ` (${source}:${line ?? 0})` : ''}`);
  });
  win.webContents.on('render-process-gone', (_e, details) => logError('render-process-gone', details));
  win.webContents.on('did-fail-load', (_e, code, desc, url) => logError('did-fail-load', code, desc, url));
  win.webContents.on('preload-error', (_e, p, err) => logError('preload-error', p, err));
  win.webContents.on('unresponsive', () => logError('renderer unresponsive'));
  win.on('closed', () => {
    win = null;
  });

  // Wayland research: never call win.setPosition() on Wayland (mangles IME
  // cursor rects), and let the compositor drive size. loadFile is all we need.
  win.loadFile(path.join(__dirname, 'index.html'));
}

async function startPi(term) {
  if (piStarted) return;
  piStarted = true;

  log('importing @earendil-works/pi-coding-agent…');
  const pi = await import('@earendil-works/pi-coding-agent');
  const {
    createAgentSessionFromServices,
    createAgentSessionRuntime,
    createAgentSessionServices,
    createCodemodeExtension,
    createMcpExtension,
    createToolSearchExtension,
    getAgentDir,
    InteractiveMode,
    SessionManager,
    VERSION,
  } = pi;

  const agentDir = getAgentDir();
  log(`pi ${VERSION} loaded; cwd=${cwd} agentDir=${agentDir}`);

  const { getCapabilities } = await import('@earendil-works/pi-tui');
  log(`pi-tui capabilities: ${JSON.stringify(getCapabilities())}`);

  // Mirrors examples/sdk/13-session-runtime.ts plus the built-in codemode /
  // tool_search / MCP extensions that the CLI loads but SDK sessions do not.
  const createRuntime = async ({ cwd: runtimeCwd, agentDir: runtimeAgentDir, sessionManager, sessionStartEvent }) => {
    const services = await createAgentSessionServices({
      cwd: runtimeCwd,
      agentDir: runtimeAgentDir,
      resourceLoaderOptions: {
        extensionFactories: [
          createCodemodeExtension(),
          createToolSearchExtension(),
          createMcpExtension(),
        ],
      },
    });
    const created = await createAgentSessionFromServices({
      services,
      sessionManager,
      sessionStartEvent,
    });
    return {
      ...created,
      services,
      diagnostics: services.diagnostics,
    };
  };

  runtime = await createAgentSessionRuntime(createRuntime, {
    cwd,
    agentDir,
    sessionManager: SessionManager.create(cwd),
  });
  log(`AgentSessionRuntime created (session file: ${runtime.session.sessionFile ?? 'none yet'})`);
  const diagnostics = runtime.takeUnreportedDiagnostics();
  if (diagnostics.length > 0) {
    log(`runtime diagnostics (${diagnostics.length}): ${JSON.stringify(diagnostics.slice(0, 5))}`);
  }

  const tuiModeEnv = process.env.POCOCKPIT_TUI_MODE;
  const tuiMode = tuiModeEnv === 'regular' || tuiModeEnv === 'fullscreen' ? tuiModeEnv : undefined;

  interactiveMode = new InteractiveMode(runtime, {
    terminal: term,
    startupDiagnostics: diagnostics,
    ...(tuiMode ? { tuiMode } : {}),
  });
  log(`InteractiveMode constructed (tuiMode=${tuiMode ?? 'from settings'})`);
  startAutotest();

  try {
    await interactiveMode.init();
    const session = runtime.session;
    log(`InteractiveMode.init() done; model=${session.model ? `${session.model.provider}/${session.model.id}` : 'none'}`);
    log(`active tools: ${session.getActiveToolNames().join(', ')}`);
    await interactiveMode.run();
    log('InteractiveMode.run() resolved (pi exited)');
  } catch (error) {
    logError('InteractiveMode.run() rejected:', error);
  }
}

function startAutotest() {
  if (process.env.POCOCKPIT_AUTOTEST !== '1') return;
  log('autotest enabled; starting sequence in renderer in 1.5s');
  setTimeout(() => {
    win?.webContents.send('terminal:autotest:start');
  }, 1500);
}

ipcMain.on('terminal:ready', (event, payload) => {
  if (piStarted) return;
  const cols = Number(payload?.cols);
  const rows = Number(payload?.rows);
  log(`renderer ready (cols=${cols}, rows=${rows})`);
  terminal = new IpcTerminal();
  terminal.attachRenderer(event.sender, cols, rows);
  startPi(terminal).catch((error) => {
    logError('failed to start pi:', error);
  });
});

ipcMain.on('terminal:input', (_event, data) => {
  terminal?.pushInput(data);
});

ipcMain.on('terminal:resize', (_event, payload) => {
  terminal?.resize(Number(payload?.cols), Number(payload?.rows));
});

ipcMain.on('terminal:autotest:done', () => {
  log('autotest complete from renderer');
  if (process.env.POCOCKPIT_AUTOTEST_QUIT !== '0') {
    log('autotest quitting app');
    setTimeout(() => app.quit(), 300);
  }
});

// Periodic status line so a headless run proves data is flowing into the Terminal.
setInterval(() => {
  if (!terminal) return;
  log(`[stats] ${JSON.stringify(terminal.stats())}`);
}, 3000).unref?.();

process.on('uncaughtException', (error) => logError('uncaughtException', error));
process.on('unhandledRejection', (reason) => logError('unhandledRejection', reason));

app.whenReady().then(() => {
  log(`app ready (electron ${process.versions.electron}, node ${process.versions.node})`);
  createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', (event) => {
  if (quitting || (!runtime && !interactiveMode)) return;
  quitting = true;
  event.preventDefault();
  (async () => {
    log('before-quit: stopping InteractiveMode and disposing runtime');
    try {
      interactiveMode?.stop();
    } catch (error) {
      logError('InteractiveMode.stop() failed', error);
    }
    try {
      await runtime?.dispose();
      log('runtime disposed');
    } catch (error) {
      logError('runtime.dispose() failed', error);
    }
    app.quit();
  })();
});

import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import appIconUrl from '../../assets/pocockpit.svg';
import type { RuntimeState, WindowState } from '../shared/bridge';
import { cssVariablesFor, paletteFor } from '../shared/theme';
import type { ThemeMode } from '../shared/theme';

function getElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`The ${id} element is missing from the page`);
  }
  return element;
}

function getButton(id: string): HTMLButtonElement {
  const element = getElement(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`The ${id} element is not a button`);
  }
  return element;
}

function applyTheme(mode: ThemeMode, terminal: Terminal | null): void {
  const palette = paletteFor(mode);
  const root = document.documentElement;
  root.dataset['theme'] = mode;
  root.style.setProperty('color-scheme', mode);
  for (const [name, value] of Object.entries(cssVariablesFor(mode))) {
    root.style.setProperty(name, value);
  }
  if (terminal !== null) {
    terminal.options.theme = palette.terminal;
  }
}

const appIcon = getElement('app-icon');
if (appIcon instanceof HTMLImageElement) {
  appIcon.src = appIconUrl;
}

const titlebar = getElement('titlebar');
const minimizeButton = getButton('window-minimize');
const maximizeButton = getButton('window-maximize');
const closeButton = getButton('window-close');

minimizeButton.addEventListener('click', () => {
  window.pocockpit.minimizeWindow();
});

maximizeButton.addEventListener('click', () => {
  window.pocockpit.toggleMaximizeWindow();
});

closeButton.addEventListener('click', () => {
  window.pocockpit.closeWindow();
});

titlebar.addEventListener('dblclick', (event) => {
  if (event.target instanceof Element && event.target.closest('button') !== null) {
    return;
  }
  window.pocockpit.toggleMaximizeWindow();
});

function applyWindowState(state: WindowState | null): void {
  if (state === null) {
    return;
  }
  const label = state.maximized ? 'Restore' : 'Maximise';
  maximizeButton.setAttribute('aria-label', label);
  maximizeButton.title = label;
}

window.pocockpit.onWindowStateChanged(applyWindowState);
void window.pocockpit.getWindowState().then(applyWindowState);

let activeTerminal: Terminal | null = null;
let currentMode: ThemeMode | null = null;

function setTheme(mode: ThemeMode): void {
  currentMode = mode;
  applyTheme(mode, activeTerminal);
}

window.pocockpit.onThemeChanged(setTheme);

function isCopyShortcut(event: KeyboardEvent): boolean {
  return (
    event.ctrlKey &&
    event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    event.key.toLowerCase() === 'c'
  );
}

function isPasteShortcut(event: KeyboardEvent): boolean {
  return (
    event.ctrlKey &&
    event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    event.key.toLowerCase() === 'v'
  );
}

function copySelection(terminal: Terminal): void {
  const selection = terminal.getSelection();
  if (selection.length === 0) {
    return;
  }
  window.pocockpit.writeClipboardText(selection);
}

async function pasteClipboard(terminal: Terminal): Promise<void> {
  let text: string | null;
  try {
    text = await window.pocockpit.readClipboardText();
  } catch (error: unknown) {
    console.error('[pocockpit] failed to read the clipboard:', error);
    return;
  }
  if (text === null || text.length === 0) {
    return;
  }
  // xterm wraps the text in bracketed paste markers while pi's bracketed paste mode is active.
  terminal.paste(text);
  terminal.focus();
}

// Capture Ctrl+Shift chords before xterm sees them; bare Ctrl+C stays pi's clear/exit.
function handleClipboardShortcut(event: KeyboardEvent, terminal: Terminal): void {
  const copy = isCopyShortcut(event);
  const paste = isPasteShortcut(event);
  if (!copy && !paste) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.type !== 'keydown') {
    return;
  }
  if (copy) {
    copySelection(terminal);
  } else {
    void pasteClipboard(terminal);
  }
}

function installClipboardHandlers(terminal: Terminal, terminalContainer: HTMLElement): void {
  const listener = (event: KeyboardEvent): void => {
    handleClipboardShortcut(event, terminal);
  };
  window.addEventListener('keydown', listener, true);
  window.addEventListener('keypress', listener, true);
  window.addEventListener('keyup', listener, true);

  terminalContainer.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    void pasteClipboard(terminal);
  });
}

// xterm.js 6 has no Kitty keyboard protocol, so Shift+Enter would arrive as legacy input and
// xterm would emit a plain \r, which pi reads as submit. Send the modifyOtherKeys sequence that
// pi-tui's matchesKey accepts as shift+enter instead.
const SHIFT_ENTER_SEQUENCE = '\x1b[27;2;13~';

function isShiftEnter(event: KeyboardEvent): boolean {
  return (
    event.key === 'Enter' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
  );
}

function installShiftEnterHandler(terminalContainer: HTMLElement): void {
  let composing = false;
  window.addEventListener(
    'compositionstart',
    () => {
      composing = true;
    },
    true,
  );
  window.addEventListener(
    'compositionend',
    () => {
      composing = false;
    },
    true,
  );

  window.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      if (!isShiftEnter(event)) {
        return;
      }
      if (composing || event.isComposing) {
        return;
      }
      if (!terminalContainer.contains(document.activeElement)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      window.pocockpit.sendTerminalInput(SHIFT_ENTER_SEQUENCE);
    },
    true,
  );
}

async function startTerminal(): Promise<void> {
  // Apply the system theme before the terminal opens so pi's initial OSC colour query sees it.
  const requestedMode = await window.pocockpit.getTheme();
  const initialMode = currentMode ?? requestedMode;
  currentMode = initialMode;
  applyTheme(initialMode, null);

  const terminal = new Terminal({
    cursorBlink: true,
    fontSize: 14,
    theme: paletteFor(initialMode).terminal,
  });
  activeTerminal = terminal;
  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  const terminalContainer = getElement('terminal');
  const runtimeStatus = getElement('runtime-status');
  const runtimeStatusMessage = getElement('runtime-status-message');
  const runtimeRestartButton = getButton('runtime-restart');
  terminal.open(terminalContainer);
  fitAddon.fit();
  terminal.focus();

  window.pocockpit.onTerminalOutput((data) => {
    terminal.write(data);
  });
  terminal.onData((data) => {
    window.pocockpit.sendTerminalInput(data);
  });

  installClipboardHandlers(terminal, terminalContainer);
  installShiftEnterHandler(terminalContainer);

  let rendererReady = false;
  terminal.onResize(({ cols, rows }) => {
    if (rendererReady) {
      window.pocockpit.notifyTerminalResize({ cols, rows });
    }
  });

  const showRuntimeStatus = (state: RuntimeState): void => {
    runtimeStatusMessage.textContent =
      state.status === 'ended' ? 'Session ended' : `pi stopped unexpectedly: ${state.message}`;
    terminalContainer.hidden = true;
    runtimeStatus.hidden = false;
    runtimeRestartButton.disabled = false;
    runtimeRestartButton.focus();
  };

  window.pocockpit.onRuntimeStateChanged(showRuntimeStatus);

  const restartRuntime = async (): Promise<void> => {
    runtimeRestartButton.disabled = true;
    let restarted = false;
    try {
      restarted = await window.pocockpit.restartRuntime();
    } catch {
      restarted = false;
    }
    if (!restarted) {
      runtimeRestartButton.disabled = false;
      return;
    }
    runtimeStatus.hidden = true;
    terminalContainer.hidden = false;
    terminal.reset();
    terminal.clear();
    fitAddon.fit();
    terminal.focus();
    window.pocockpit.notifyTerminalReady({ cols: terminal.cols, rows: terminal.rows });
  };

  runtimeRestartButton.addEventListener('click', () => {
    void restartRuntime();
  });

  fitAddon.fit();
  terminal.focus();
  rendererReady = true;
  window.pocockpit.notifyTerminalReady({ cols: terminal.cols, rows: terminal.rows });

  const resizeObserver = new ResizeObserver(() => {
    if (runtimeStatus.hidden) {
      fitAddon.fit();
    }
  });
  resizeObserver.observe(terminalContainer);

  window.addEventListener('focus', () => {
    if (runtimeStatus.hidden) {
      terminal.focus();
    }
  });
  terminalContainer.addEventListener('mousedown', () => {
    terminal.focus();
  });
}

void startTerminal().catch((error: unknown) => {
  console.error('[pocockpit] renderer failed to start the terminal', error);
});

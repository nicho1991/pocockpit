import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import appIconUrl from '../../assets/pocockpit.svg';
import type { WindowState } from '../shared/bridge';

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

const terminal = new Terminal({ cursorBlink: true, fontSize: 14 });
const fitAddon = new FitAddon();
terminal.loadAddon(fitAddon);
const terminalContainer = getElement('terminal');
terminal.open(terminalContainer);
fitAddon.fit();
terminal.focus();

window.pocockpit.onTerminalOutput((data) => {
  terminal.write(data);
});
terminal.onData((data) => {
  window.pocockpit.sendTerminalInput(data);
});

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

function copySelection(): void {
  const selection = terminal.getSelection();
  if (selection.length === 0) {
    return;
  }
  window.pocockpit.writeClipboardText(selection);
}

async function pasteClipboard(): Promise<void> {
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

// Intercepted at window capture so the chord never reaches xterm, whichever control has focus.
function handleClipboardShortcut(event: KeyboardEvent): void {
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
    copySelection();
  } else {
    void pasteClipboard();
  }
}

window.addEventListener('keydown', handleClipboardShortcut, true);
window.addEventListener('keypress', handleClipboardShortcut, true);
window.addEventListener('keyup', handleClipboardShortcut, true);

terminalContainer.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  void pasteClipboard();
});

let rendererReady = false;
terminal.onResize(({ cols, rows }) => {
  if (rendererReady) {
    window.pocockpit.notifyTerminalResize({ cols, rows });
  }
});

fitAddon.fit();
terminal.focus();
rendererReady = true;
window.pocockpit.notifyTerminalReady({ cols: terminal.cols, rows: terminal.rows });

const resizeObserver = new ResizeObserver(() => {
  fitAddon.fit();
});
resizeObserver.observe(terminalContainer);

window.addEventListener('focus', () => {
  terminal.focus();
});
terminalContainer.addEventListener('mousedown', () => {
  terminal.focus();
});

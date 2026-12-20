import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import appIconUrl from '../../assets/pocockpit.svg';
import type { WindowState } from '../shared/bridge';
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
  terminal.open(terminalContainer);
  fitAddon.fit();
  terminal.focus();

  window.pocockpit.onTerminalOutput((data) => {
    terminal.write(data);
  });
  terminal.onData((data) => {
    window.pocockpit.sendTerminalInput(data);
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
}

void startTerminal().catch((error: unknown) => {
  console.error('[pocockpit] renderer failed to start the terminal', error);
});

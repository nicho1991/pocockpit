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

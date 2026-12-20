import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

const container = document.getElementById('terminal');
if (container === null) {
  throw new Error('The terminal container is missing from the page');
}

const terminal = new Terminal({ cursorBlink: true, fontSize: 14 });
const fitAddon = new FitAddon();
terminal.loadAddon(fitAddon);
terminal.open(container);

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
resizeObserver.observe(container);

window.addEventListener('focus', () => {
  terminal.focus();
});
container.addEventListener('mousedown', () => {
  terminal.focus();
});

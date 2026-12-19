// Renderer: xterm.js terminal that displays what pi's custom Terminal writes
// and sends keyboard/paste input + terminal replies back to the main process.
(function () {
  'use strict';

  const container = document.getElementById('terminal-container');
  const status = document.getElementById('status');

  function setStatus(text) {
    status.textContent = text;
  }

  window.addEventListener('error', (event) => {
    console.error('renderer error:', event.message, event.filename, event.lineno);
  });
  window.addEventListener('unhandledrejection', (event) => {
    console.error('renderer unhandledrejection:', event.reason);
  });

  if (!window.Terminal || !window.FitAddon) {
    console.error('xterm.js or FitAddon failed to load (window.Terminal/FitAddon missing)');
    setStatus('xterm failed to load');
    return;
  }
  // UMD build exposes the module namespace: window.FitAddon = { FitAddon }.
  const FitAddonCtor = window.FitAddon.FitAddon || window.FitAddon;
  if (!window.pocockpit) {
    console.error('preload bridge window.pocockpit is missing');
    setStatus('preload bridge missing');
    return;
  }

  const term = new window.Terminal({
    cursorBlink: true,
    scrollback: 5000,
    fontFamily: 'monospace',
    fontSize: 14,
    theme: {
      background: '#000000',
      foreground: '#d4d4d4',
    },
  });
  const fit = new FitAddonCtor();
  term.loadAddon(fit);

  // xterm.css + a visible, sized container are required (Wayland research §4).
  term.open(container);
  term.focus();

  let lastCols = 0;
  let lastRows = 0;
  let readySent = false;

  function currentSize() {
    try {
      fit.fit();
    } catch (error) {
      console.error('fit.fit() failed:', error && error.message);
    }
    return { cols: term.cols, rows: term.rows };
  }

  function sendSizeIfChanged(label) {
    const { cols, rows } = { cols: term.cols, rows: term.rows };
    if (cols === lastCols && rows === lastRows) return;
    lastCols = cols;
    lastRows = rows;
    console.log(`[renderer] xterm size ${cols}x${rows} (${label})`);
    window.pocockpit.sendResize(cols, rows);
    setStatus(`xterm ${cols}x${rows}`);
  }

  // Order matters: wire output/input before telling main we are ready.
  window.pocockpit.onOutput((data) => {
    term.write(data);
  });
  term.onData((data) => {
    window.pocockpit.sendInput(data);
  });
  term.onResize(() => {
    sendSizeIfChanged('onResize');
  });

  // Fit once on load and whenever the compositor resizes the window.
  const initial = currentSize();
  lastCols = initial.cols;
  lastRows = initial.rows;
  console.log(`[renderer] initial xterm size ${initial.cols}x${initial.rows}`);
  readySent = true;
  window.pocockpit.sendReady(initial.cols, initial.rows);
  setStatus(`xterm ${initial.cols}x${initial.rows}`);

  // Optional scripted smoke test (POCOCKPIT_AUTOTEST=1): drives term.input() /
  // term.paste() / term.resize() through xterm.js and logs buffer snapshots,
  // so a headless run can verify rendering without a human eyeballing it.
  if (window.pocockpit.onAutotest) {
    window.pocockpit.onAutotest(() => {
      void runAutotest();
    });
  }

  async function runAutotest() {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const note = (...args) => console.log('[autotest]', ...args);
    const snapshot = (label) => {
      const buf = term.buffer.active;
      const lines = [];
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i);
        const text = line ? line.translateToString(true) : '';
        if (text.trim()) lines.push(text);
      }
      note(
        `snapshot "${label}" (buffer=${buf.type}, cols=${term.cols}, rows=${term.rows}, len=${buf.length}, cursor=${buf.cursorX},${buf.cursorY}):\n${lines.join('\n')}`,
      );
    };
    try {
      note('start');
      await sleep(600);
      snapshot('startup');

      term.input('abc');
      await sleep(500);
      snapshot('typed abc');

      term.input('\x7f');
      await sleep(200);
      term.input('d');
      await sleep(500);
      snapshot('backspace then d');

      for (let i = 0; i < 6; i++) term.input('\x7f');
      await sleep(300);
      term.input('/session');
      await sleep(500);
      snapshot('typed /session');
      term.input('\r');
      await sleep(900);
      snapshot('submitted /session');

      term.resize(100, 30);
      await sleep(800);
      snapshot('resized to 100x30');
      term.resize(initial.cols, initial.rows);
      await sleep(800);
      snapshot('resized back');

      term.paste('pasted text');
      await sleep(500);
      snapshot('pasted text');

      term.input('\x1b');
      await sleep(200);
      for (let i = 0; i < 20; i++) term.input('\x7f');
      await sleep(400);
      snapshot('cleared editor');

      term.input('\x1b[A');
      term.input('\x1b[B');
      await sleep(300);
      snapshot('arrow keys');

      term.input('/settings');
      await sleep(400);
      term.input('\r');
      await sleep(700);
      snapshot('settings overlay');
      term.input('\x1b');
      await sleep(500);
      snapshot('after escape');

      term.input('zzz');
      await sleep(300);
      snapshot('typed zzz');
      term.input('\x03');
      await sleep(500);
      snapshot('after ctrl+c');

      note('done');
      window.pocockpit.sendAutotestDone();
    } catch (error) {
      console.error('[autotest] failed:', error && (error.stack || error.message || error));
      window.pocockpit.sendAutotestDone();
    }
  }

  let raf = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      currentSize();
      if (readySent) sendSizeIfChanged('ResizeObserver');
    });
  });
  observer.observe(container);

  window.addEventListener('focus', () => term.focus());
  container.addEventListener('mousedown', () => term.focus());
})();

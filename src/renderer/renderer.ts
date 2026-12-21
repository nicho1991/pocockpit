import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import appIconUrl from '../../assets/pocockpit.svg';
import { EMPTY_CATALOG } from '../shared/bridge';
import type { CatalogSnapshot, SessionTerminalOutput, WindowState } from '../shared/bridge';
import { SHIFT_ENTER_SEQUENCE, messageHintFor, queueEntries } from '../shared/queue';
import { projectSidebar, selectProjectInSidebar, toggleSidebar } from '../shared/sidebar';
import type { SidebarProjection, SidebarViewState } from '../shared/sidebar';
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

const rail = getElement('project-rail');
const sessionList = getElement('session-list');
const mainPane = getElement('main-pane');
const idlePane = getElement('idle-pane');
const errorBanner = getElement('session-error');
const errorMessage = getElement('session-error-message');
const terminalViewsElement = getElement('terminal-views');
const queuePanel = getElement('queue-panel');
const queuedTray = getElement('queued-tray');
const messageHint = getElement('message-hint');

interface TerminalView {
  readonly sessionId: string;
  readonly terminal: Terminal;
  readonly fitAddon: FitAddon;
  readonly container: HTMLDivElement;
  visible: boolean;
  ready: boolean;
}

const terminalViews = new Map<string, TerminalView>();
let currentTheme: ThemeMode = 'dark';
let catalog: CatalogSnapshot = EMPTY_CATALOG;
let view: SidebarViewState = {
  selectedProject: null,
  focusedSessionId: null,
  collapsed: false,
};

function applyTheme(mode: ThemeMode): void {
  currentTheme = mode;
  const root = document.documentElement;
  root.dataset['theme'] = mode;
  root.style.setProperty('color-scheme', mode);
  for (const [name, value] of Object.entries(cssVariablesFor(mode))) {
    root.style.setProperty(name, value);
  }
  const palette = paletteFor(mode).terminal;
  for (const terminalView of terminalViews.values()) {
    terminalView.terminal.options.theme = palette;
  }
}

window.pocockpit.onThemeChanged(applyTheme);
void window.pocockpit.getTheme().then(applyTheme);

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

function focusedSessionId(): string | null {
  return catalog.focusedSessionId ?? view.focusedSessionId;
}

function activeTerminalView(): TerminalView | null {
  const sessionId = focusedSessionId();
  return sessionId === null ? null : (terminalViews.get(sessionId) ?? null);
}

function createTerminalView(sessionId: string): TerminalView {
  const container = document.createElement('div');
  container.className = 'terminal-view';
  container.dataset['sessionId'] = sessionId;
  container.hidden = true;
  terminalViewsElement.append(container);
  const terminal = new Terminal({
    cursorBlink: true,
    fontSize: 14,
    theme: paletteFor(currentTheme).terminal,
  });
  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  terminal.open(container);
  const terminalView: TerminalView = {
    sessionId,
    terminal,
    fitAddon,
    container,
    visible: false,
    ready: false,
  };
  terminal.onData((data) => {
    window.pocockpit.sendTerminalInput(sessionId, data);
  });
  terminal.onResize(({ cols, rows }) => {
    if (terminalView.visible && terminalView.ready && cols > 0 && rows > 0) {
      window.pocockpit.notifyTerminalResize(sessionId, { cols, rows });
    }
  });
  container.addEventListener('mousedown', () => {
    terminal.focus();
  });
  container.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    void pasteClipboard(terminal);
  });
  terminalViews.set(sessionId, terminalView);
  return terminalView;
}

function fitView(terminalView: TerminalView): { cols: number; rows: number } | null {
  try {
    terminalView.fitAddon.fit();
  } catch {
    return null;
  }
  const cols = terminalView.terminal.cols;
  const rows = terminalView.terminal.rows;
  return cols > 0 && rows > 0 ? { cols, rows } : null;
}

function receiveTerminalOutput(event: SessionTerminalOutput): void {
  const terminalView = terminalViews.get(event.sessionId) ?? createTerminalView(event.sessionId);
  terminalView.terminal.write(event.data);
}

window.pocockpit.onTerminalOutput(receiveTerminalOutput);

// Capture Ctrl+Shift chords before xterm sees them; bare Ctrl+C stays pi's clear/exit.
window.addEventListener(
  'keydown',
  (event) => {
    const terminalView = activeTerminalView();
    if (terminalView === null) {
      return;
    }
    const copy = isCopyShortcut(event);
    const paste = isPasteShortcut(event);
    if (!copy && !paste) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (copy) {
      copySelection(terminalView.terminal);
    } else {
      void pasteClipboard(terminalView.terminal);
    }
  },
  true,
);

// xterm.js 6 has no Kitty keyboard protocol, so Shift+Enter would arrive as legacy input and
// xterm would emit a plain \r, which pi reads as submit. Send the modifyOtherKeys sequence that
// pi-tui's matchesKey accepts as shift+enter instead.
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
    const shiftEnter =
      event.key === 'Enter' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
    if (!shiftEnter || composing || event.isComposing) {
      return;
    }
    const active = document.activeElement;
    const insideTerminal = active instanceof Element && active.closest('.terminal-view') !== null;
    if (!insideTerminal) {
      return;
    }
    const sessionId = focusedSessionId();
    if (sessionId === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    window.pocockpit.sendTerminalInput(sessionId, SHIFT_ENTER_SEQUENCE);
  },
  true,
);

function syncMainPane(): void {
  const focusedId = catalog.focusedSessionId;
  for (const terminalView of terminalViews.values()) {
    terminalView.visible = false;
    terminalView.container.hidden = true;
  }
  if (focusedId === null) {
    idlePane.hidden = false;
    errorBanner.hidden = true;
    return;
  }
  idlePane.hidden = true;
  const terminalView = terminalViews.get(focusedId) ?? createTerminalView(focusedId);
  terminalView.container.hidden = false;
  terminalView.visible = true;
  const focusedSession = catalog.sessions.find((session) => session.id === focusedId);
  const sessionError = focusedSession?.error;
  if (sessionError !== undefined && sessionError.length > 0) {
    errorBanner.hidden = false;
    errorMessage.textContent = sessionError;
  } else {
    errorBanner.hidden = true;
    errorMessage.textContent = '';
  }

  const prepare = (): void => {
    if (!terminalView.visible) {
      return;
    }
    const size = fitView(terminalView);
    if (size !== null) {
      terminalView.ready = true;
      window.pocockpit.notifyTerminalReady(focusedId, size);
    }
    terminalView.terminal.focus();
  };
  requestAnimationFrame(prepare);
}

const resizeObserver = new ResizeObserver(() => {
  const terminalView = activeTerminalView();
  if (terminalView?.visible !== true) {
    return;
  }
  fitView(terminalView);
});
resizeObserver.observe(mainPane);

function createToggleButton(label: string, className: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', String(!view.collapsed));
  button.addEventListener('click', () => {
    view = toggleSidebar(view);
    render();
  });
  return button;
}

function renderRail(projection: SidebarProjection): void {
  const nodes: HTMLElement[] = [];
  for (const project of projection.projects) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `rail-btn${project.selected ? ' selected' : ''}${
      project.running === true ? ' running' : ''
    }`;
    button.dataset['project'] = project.path;
    button.title = `${project.name} — ${project.path}${project.running === true ? ' (running)' : ''}`;
    button.setAttribute('aria-label', project.name);
    if (project.selected) {
      button.setAttribute('aria-current', 'true');
    }
    const initial = document.createElement('span');
    initial.className = 'rail-initial';
    initial.textContent = project.initial;
    button.append(initial);
    if (project.running === true) {
      const running = document.createElement('span');
      running.className = 'rail-running';
      running.setAttribute('aria-hidden', 'true');
      button.append(running);
    }
    button.addEventListener('click', () => {
      view = selectProjectInSidebar(view, project.path);
      window.pocockpit.selectProject(project.path);
      render();
    });
    nodes.push(button);
  }

  const foot = document.createElement('div');
  foot.className = 'rail-foot';
  const toggle = createToggleButton(projection.toggleLabel, 'rail-btn rail-toggle');
  const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  chevron.setAttribute('viewBox', '0 0 16 16');
  chevron.setAttribute('width', '16');
  chevron.setAttribute('height', '16');
  chevron.setAttribute('aria-hidden', 'true');
  chevron.setAttribute('focusable', 'false');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', projection.collapsed ? 'M6 3.5 10.5 8 6 12.5' : 'M10 3.5 5.5 8 10 12.5');
  chevron.append(path);
  toggle.append(chevron);
  foot.append(toggle);
  nodes.push(foot);

  rail.replaceChildren(...nodes);
}

function renderSessionList(projection: SidebarProjection): void {
  const model = projection.sessionList;
  if (model === null) {
    sessionList.hidden = true;
    sessionList.replaceChildren();
    return;
  }
  sessionList.hidden = false;
  const project = model.project;
  sessionList.setAttribute('aria-label', project ? `Sessions in ${project.name}` : 'Sessions');

  const head = document.createElement('div');
  head.className = 'session-list-head';
  const headTop = document.createElement('div');
  headTop.className = 'session-list-head-top';
  const headText = document.createElement('div');
  headText.className = 'session-head-text';
  const title = document.createElement('div');
  title.className = 'project-title';
  title.textContent = project ? project.name : 'No projects yet';
  const pathLabel = document.createElement('div');
  pathLabel.className = 'project-path';
  pathLabel.textContent = project ? project.path : 'Start a session to add one.';
  headText.append(title, pathLabel);
  const collapse = createToggleButton(projection.toggleLabel, 'mini-icon-btn');
  collapse.textContent = '‹';
  headTop.append(headText, collapse);
  head.append(headTop);

  const scroll = document.createElement('div');
  scroll.className = 'session-list-scroll';
  if (model.rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.textContent = model.emptyMessage;
    scroll.append(empty);
  }
  for (const row of model.rows) {
    const button = document.createElement('button');
    button.type = 'button';
    const classes = ['session-row'];
    if (row.focused) classes.push('focused');
    if (row.running === true) classes.push('running');
    if (row.unread === true) classes.push('unread');
    if (row.error !== undefined) classes.push('error');
    button.className = classes.join(' ');
    button.dataset['sessionId'] = row.id;
    const metaParts: string[] = [];
    if (row.running === true) metaParts.push('running');
    if (row.queuedCount !== undefined) metaParts.push(`${String(row.queuedCount)} queued`);
    if (row.unread === true) metaParts.push('unread');
    const baseTitle = row.error !== undefined ? `${row.title} — ${row.error}` : row.title;
    button.title = metaParts.length > 0 ? `${baseTitle} — ${metaParts.join(' · ')}` : baseTitle;
    if (row.focused) {
      button.setAttribute('aria-current', 'true');
    }
    if (metaParts.length > 0) {
      button.setAttribute('aria-label', `${row.title} (${metaParts.join(', ')})`);
    }
    const glyph = document.createElement('span');
    glyph.className = 'row-glyph';
    const dot = document.createElement('span');
    if (row.unread === true) {
      dot.className = 'unread-dot';
    } else if (row.running === true) {
      dot.className = row.generating === true ? 'running-dot generating' : 'running-dot';
    } else {
      dot.className = 'plain-dot';
    }
    glyph.append(dot);
    const main = document.createElement('span');
    main.className = 'row-main';
    const rowTitle = document.createElement('span');
    rowTitle.className = 'row-title';
    rowTitle.textContent = row.title;
    main.append(rowTitle);
    if (row.queuedCount !== undefined) {
      const meta = document.createElement('span');
      meta.className = 'row-meta';
      const queued = document.createElement('span');
      queued.className = 'queued-label';
      queued.textContent = `${String(row.queuedCount)} queued`;
      meta.append(queued);
      main.append(meta);
    }
    button.append(glyph, main);
    button.addEventListener('click', () => {
      const projectPath = model.project?.path ?? null;
      view = { ...view, focusedSessionId: row.id, selectedProject: projectPath };
      window.pocockpit.focusSession(row.id);
      render();
      syncMainPane();
    });
    scroll.append(button);
  }

  sessionList.replaceChildren(head, scroll);
}

function renderQueuePanel(): void {
  const focusedId = view.focusedSessionId ?? catalog.focusedSessionId;
  const session =
    focusedId === null ? undefined : catalog.sessions.find((entry) => entry.id === focusedId);
  if (session === undefined) {
    queuePanel.hidden = true;
    queuedTray.hidden = true;
    queuedTray.replaceChildren();
    messageHint.textContent = '';
    return;
  }
  queuePanel.hidden = false;
  messageHint.textContent = messageHintFor(session.generating === true);
  const entries = queueEntries(session.queue);
  if (entries.length === 0) {
    queuedTray.hidden = true;
    queuedTray.replaceChildren();
    return;
  }
  queuedTray.hidden = false;
  const head = document.createElement('div');
  head.className = 'queued-tray-head';
  const chip = document.createElement('span');
  chip.className = 'queued-chip';
  chip.textContent = entries.length === 1 ? '1 queued' : `${String(entries.length)} queued`;
  const note = document.createElement('span');
  note.textContent = 'sends after the current turn finishes';
  head.append(chip, note);

  const list = document.createElement('ol');
  list.className = 'queued-list';
  entries.forEach((entry, displayIndex) => {
    const item = document.createElement('li');
    item.className = 'queued-item';
    const index = document.createElement('span');
    index.className = 'queued-index';
    index.textContent = String(displayIndex + 1);
    const text = document.createElement('span');
    text.className = 'queued-text';
    text.textContent = entry.text;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'queued-remove';
    remove.textContent = '×';
    remove.title = 'Remove queued message';
    remove.setAttribute('aria-label', `Remove queued message ${String(displayIndex + 1)}`);
    remove.addEventListener('click', () => {
      window.pocockpit.removeQueuedMessage(session.id, entry.kind, entry.index, entry.text);
      activeTerminalView()?.terminal.focus();
    });
    item.append(index, text, remove);
    list.append(item);
  });
  queuedTray.replaceChildren(head, list);
}

function render(): void {
  const projection = projectSidebar(catalog.sessions, view);
  renderRail(projection);
  renderSessionList(projection);
  renderQueuePanel();
}

function applyCatalog(snapshot: CatalogSnapshot): void {
  catalog = snapshot;
  view = {
    ...view,
    selectedProject: snapshot.selectedProject,
    focusedSessionId: snapshot.focusedSessionId,
  };
  render();
  syncMainPane();
}

window.pocockpit.onCatalogChanged(applyCatalog);
void window.pocockpit.getCatalog().then(applyCatalog);

import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import appIconUrl from '../../assets/pocockpit.svg';
import { EMPTY_CATALOG } from '../shared/bridge';
import type { CatalogSnapshot, SessionTerminalOutput, WindowState } from '../shared/bridge';
import {
  canSendDraft,
  openDraft,
  projectDraft,
  setDraftDirectory,
  setDraftPrompt,
  shouldConfirmDiscard,
} from '../shared/draft';
import type { DraftProjection, DraftState } from '../shared/draft';
import { projectSidebar, selectProjectInSidebar, toggleSidebar } from '../shared/sidebar';
import type { SidebarProjection, SidebarViewState } from '../shared/sidebar';
import { cssVariablesFor, paletteFor } from '../shared/theme';
import type { ThemeMode } from '../shared/theme';

const SVG_NS = 'http://www.w3.org/2000/svg';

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

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className.length > 0) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function createButton(label: string, className: string): HTMLButtonElement {
  const button = createElement('button', className);
  button.type = 'button';
  button.textContent = label;
  return button;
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
const draftPane = getElement('draft-pane');
const confirmRoot = getElement('confirm-root');
const errorBanner = getElement('session-error');
const errorMessage = getElement('session-error-message');
const terminalViewsElement = getElement('terminal-views');
const emptyNewSessionButton = getButton('empty-new-session');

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
let draft: DraftState | null = null;
let draftError: string | null = null;
let sendingDraft = false;
let discardDialogOpen = false;
let pendingDiscardAction: (() => void) | null = null;
let draftSendButton: HTMLButtonElement | null = null;
let draftHint: HTMLElement | null = null;
let renderedDraftSignature: string | null = null;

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
const SHIFT_ENTER_SEQUENCE = '\x1b[27;2;13~';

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
  if (draft !== null) {
    for (const terminalView of terminalViews.values()) {
      terminalView.visible = false;
      terminalView.container.hidden = true;
    }
    idlePane.hidden = true;
    errorBanner.hidden = true;
    draftPane.hidden = false;
    return;
  }
  draftPane.hidden = true;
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
  if (terminalView?.visible !== true || draft !== null) {
    return;
  }
  fitView(terminalView);
});
resizeObserver.observe(mainPane);

function clearDraft(): void {
  draft = null;
  draftError = null;
  sendingDraft = false;
  discardDialogOpen = false;
  pendingDiscardAction = null;
  draftSendButton = null;
  draftHint = null;
  renderedDraftSignature = null;
}

function openNewSessionDraft(): void {
  if (discardDialogOpen) {
    return;
  }
  draft = openDraft(draft);
  draftError = null;
  discardDialogOpen = false;
  pendingDiscardAction = null;
  render();
  focusDraftPrompt();
}

function focusDraftPrompt(): void {
  const prompt = document.getElementById('draft-prompt');
  if (prompt instanceof HTMLTextAreaElement) {
    prompt.focus();
  }
}

function leaveDraftThen(action: () => void): void {
  if (draft === null) {
    action();
    return;
  }
  if (!shouldConfirmDiscard(draft)) {
    clearDraft();
    render();
    action();
    return;
  }
  pendingDiscardAction = action;
  discardDialogOpen = true;
  renderDiscardDialog();
}

function cancelDraft(): void {
  if (draft === null) {
    return;
  }
  if (!shouldConfirmDiscard(draft)) {
    clearDraft();
    render();
    return;
  }
  pendingDiscardAction = null;
  discardDialogOpen = true;
  renderDiscardDialog();
}

function keepEditingDraft(): void {
  discardDialogOpen = false;
  pendingDiscardAction = null;
  renderDiscardDialog();
  focusDraftPrompt();
}

function confirmDiscardDraft(): void {
  const action = pendingDiscardAction;
  clearDraft();
  render();
  if (action !== null) {
    action();
  }
}

function renderDiscardDialog(): void {
  if (!discardDialogOpen) {
    confirmRoot.replaceChildren();
    return;
  }
  const backdrop = createElement('div', 'modal-backdrop');
  const dialog = createElement('div', 'confirm-dialog');
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Discard Draft Session');
  dialog.append(
    createElement('h2', '', 'Discard Draft Session?'),
    createElement('p', '', 'Your chosen folder and prompt will be lost.'),
  );
  const actions = createElement('div', 'confirm-actions');
  const keep = createButton('Keep editing', 'btn');
  keep.addEventListener('click', keepEditingDraft);
  const discard = createButton('Discard', 'btn btn-primary');
  discard.addEventListener('click', confirmDiscardDraft);
  actions.append(keep, discard);
  dialog.append(actions);
  backdrop.append(dialog);
  confirmRoot.replaceChildren(backdrop);
}

function currentDraft(): DraftState | null {
  return draft;
}

async function chooseFolderForDraft(): Promise<void> {
  if (draft === null) {
    return;
  }
  let chosen: string | null;
  try {
    chosen = await window.pocockpit.chooseFolder(draft.directory);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to open the folder picker:', error);
    return;
  }
  const latest = currentDraft();
  if (chosen === null || latest === null) {
    return;
  }
  draft = setDraftDirectory(latest, chosen);
  draftError = null;
  render();
  focusDraftPrompt();
}

async function sendDraftFromUi(): Promise<void> {
  if (draft === null || sendingDraft || !canSendDraft(draft)) {
    return;
  }
  const request = { directory: draft.directory ?? '', prompt: draft.prompt };
  sendingDraft = true;
  draftError = null;
  renderDraftError();
  updateDraftSendState();
  try {
    const result = await window.pocockpit.sendDraft(request);
    if (result.ok) {
      clearDraft();
      render();
      return;
    }
    sendingDraft = false;
    draftError = result.error;
    updateDraftSendState();
    renderDraftError();
  } catch (error: unknown) {
    sendingDraft = false;
    draftError = error instanceof Error ? error.message : 'The Session could not be started.';
    updateDraftSendState();
    renderDraftError();
  }
}

function renderDraftError(): void {
  const error = draftPane.querySelector('.draft-error');
  if (error === null) {
    if (draftError === null) {
      return;
    }
    const node = createElement('div', 'draft-error', draftError);
    node.setAttribute('role', 'alert');
    draftPane.querySelector('.draft-a-inner')?.append(node);
    return;
  }
  if (draftError === null) {
    error.remove();
  } else {
    error.textContent = draftError;
  }
}

function updateDraftSendState(): void {
  if (draftSendButton !== null) {
    draftSendButton.disabled = draft === null || sendingDraft || !canSendDraft(draft);
  }
  if (draftHint !== null) {
    draftHint.textContent = sendingDraft
      ? 'Starting the Session…'
      : 'Choose a folder and write a prompt to send.';
  }
}

function renderDraftPane(projection: SidebarProjection): void {
  if (draft === null) {
    draftPane.hidden = true;
    draftPane.replaceChildren();
    draftSendButton = null;
    draftHint = null;
    renderedDraftSignature = null;
    return;
  }
  draftPane.hidden = false;
  const draftProjection: DraftProjection = projectDraft(draft, projection.projects);
  const signature = JSON.stringify([
    draftProjection.directory,
    draftError,
    sendingDraft,
    draftProjection.quickPicks.map((pick) => [pick.path, pick.name, pick.initial, pick.selected]),
  ]);
  if (signature === renderedDraftSignature && draftPane.querySelector('#draft-prompt') !== null) {
    updateDraftSendState();
    return;
  }
  renderedDraftSignature = signature;
  const inner = createElement('div', 'draft-a-inner');

  const head = createElement('div', 'draft-head');
  const headText = createElement('div');
  headText.append(
    createElement('h2', '', 'Draft Session'),
    createElement(
      'p',
      'draft-sub',
      'Choose the folder pi should start in, then write the first prompt.',
    ),
  );
  const cancel = createButton('Cancel', 'btn');
  cancel.addEventListener('click', cancelDraft);
  head.append(headText, cancel);

  const dirSelect = createElement('div', 'dir-select');
  dirSelect.append(createElement('div', 'dir-select-label', 'Project directory'));
  const chipRow = createElement('div', 'dir-chip-row');
  const chip = createElement('button', `dir-chip${draftProjection.chosen ? ' chosen' : ''}`);
  chip.type = 'button';
  chip.setAttribute('aria-haspopup', 'dialog');
  chip.title = 'Choose a folder';
  const folderIcon = document.createElementNS(SVG_NS, 'svg');
  folderIcon.setAttribute('class', 'folder');
  folderIcon.setAttribute('viewBox', '0 0 16 16');
  folderIcon.setAttribute('width', '14');
  folderIcon.setAttribute('height', '14');
  folderIcon.setAttribute('aria-hidden', 'true');
  folderIcon.setAttribute('focusable', 'false');
  const folderPath = document.createElementNS(SVG_NS, 'path');
  folderPath.setAttribute(
    'd',
    'M1.5 4.5A1.5 1.5 0 0 1 3 3h3l1.5 1.5H13a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z',
  );
  folderPath.setAttribute('fill', 'none');
  folderPath.setAttribute('stroke', 'currentColor');
  folderPath.setAttribute('stroke-width', '1.3');
  folderIcon.append(folderPath);
  chip.append(folderIcon);
  if (draftProjection.chosen) {
    chip.append(createElement('span', 'chip-path', draftProjection.directoryLabel));
  } else {
    chip.append(createElement('span', 'chip-placeholder', draftProjection.directoryLabel));
  }
  chip.append(
    createElement('span', 'dir-chip-action', draftProjection.chosen ? 'Change…' : 'Choose folder…'),
  );
  chip.addEventListener('click', () => {
    void chooseFolderForDraft();
  });
  chipRow.append(chip);
  dirSelect.append(chipRow);

  const quickWrap = createElement('div', 'quick-picks-wrap');
  quickWrap.append(createElement('span', 'quick-picks-label', 'Existing projects'));
  const quickPicks = createElement('div', 'quick-picks');
  quickPicks.setAttribute('role', 'group');
  quickPicks.setAttribute('aria-label', 'Existing projects');
  for (const pick of draftProjection.quickPicks) {
    const button = createElement('button', `quick-pick${pick.selected ? ' selected' : ''}`);
    button.type = 'button';
    button.dataset['project'] = pick.path;
    button.title = pick.path;
    button.append(
      createElement('span', 'quick-pick-initial', pick.initial),
      createElement('span', 'quick-pick-name', pick.name),
    );
    if (pick.selected) {
      button.append(createElement('span', 'choice-check', '✓'));
    }
    button.addEventListener('click', () => {
      if (draft === null) {
        return;
      }
      draft = setDraftDirectory(draft, pick.path);
      draftError = null;
      render();
      focusDraftPrompt();
    });
    quickPicks.append(button);
  }
  quickWrap.append(quickPicks);
  dirSelect.append(quickWrap);
  dirSelect.append(
    createElement(
      'div',
      'dir-note',
      'Choosing a folder opens the native OS folder picker. The Project is added to the Sidebar when you send.',
    ),
  );

  const prompt = createElement('textarea', 'draft-prompt');
  prompt.id = 'draft-prompt';
  prompt.placeholder = 'Describe what pi should do…';
  prompt.setAttribute('aria-label', 'Prompt');
  prompt.value = draftProjection.prompt;
  prompt.addEventListener('input', () => {
    if (draft === null) {
      return;
    }
    draft = setDraftPrompt(draft, prompt.value);
    updateDraftSendState();
  });
  prompt.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void sendDraftFromUi();
    }
  });

  const actions = createElement('div', 'composer-actions');
  draftHint = createElement('span', 'composer-hint', 'Choose a folder and write a prompt to send.');
  draftSendButton = createButton('Send', 'btn btn-primary');
  draftSendButton.disabled = sendingDraft || !draftProjection.canSend;
  draftSendButton.addEventListener('click', () => {
    void sendDraftFromUi();
  });
  actions.append(draftHint, draftSendButton);

  inner.append(head, dirSelect, prompt, actions);
  if (draftError !== null) {
    const error = createElement('div', 'draft-error', draftError);
    error.setAttribute('role', 'alert');
    inner.append(error);
  }
  draftPane.replaceChildren(inner);
}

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
  const chevron = document.createElementNS(SVG_NS, 'svg');
  chevron.setAttribute('viewBox', '0 0 16 16');
  chevron.setAttribute('width', '16');
  chevron.setAttribute('height', '16');
  chevron.setAttribute('aria-hidden', 'true');
  chevron.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', projection.collapsed ? 'M6 3.5 10.5 8 6 12.5' : 'M10 3.5 5.5 8 10 12.5');
  chevron.append(path);
  toggle.append(chevron);
  const add = createButton('+', 'rail-btn rail-add');
  add.title = 'New session';
  add.setAttribute('aria-label', 'New session');
  add.addEventListener('click', openNewSessionDraft);
  foot.append(toggle, add);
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
  const newSession = createElement('button', 'new-session-btn');
  newSession.type = 'button';
  newSession.append(createElement('span', 'plus', '+'), document.createTextNode(' New session'));
  newSession.addEventListener('click', openNewSessionDraft);
  head.append(headTop, newSession);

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
    button.title = row.error !== undefined ? `${row.title} — ${row.error}` : row.title;
    if (row.focused) {
      button.setAttribute('aria-current', 'true');
    }
    if (row.running === true) {
      button.setAttribute('aria-label', `${row.title} (running)`);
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
    button.append(glyph, main);
    button.addEventListener('click', () => {
      leaveDraftThen(() => {
        const projectPath = model.project?.path ?? null;
        view = { ...view, focusedSessionId: row.id, selectedProject: projectPath };
        window.pocockpit.focusSession(row.id);
        render();
      });
    });
    scroll.append(button);
  }

  sessionList.replaceChildren(head, scroll);
}

function render(): void {
  const projection = projectSidebar(catalog.sessions, view);
  renderRail(projection);
  renderSessionList(projection);
  renderDraftPane(projection);
  renderDiscardDialog();
  syncMainPane();
}

function applyCatalog(snapshot: CatalogSnapshot): void {
  catalog = snapshot;
  view = {
    ...view,
    selectedProject: snapshot.selectedProject,
    focusedSessionId: snapshot.focusedSessionId,
  };
  render();
}

emptyNewSessionButton.addEventListener('click', openNewSessionDraft);

window.pocockpit.onCatalogChanged(applyCatalog);
void window.pocockpit.getCatalog().then(applyCatalog);

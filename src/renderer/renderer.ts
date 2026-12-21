import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import appIconUrl from '../../assets/pocockpit.svg';
import { EMPTY_CATALOG } from '../shared/bridge';
import type { CatalogSnapshot, SessionTerminalOutput, WindowState } from '../shared/bridge';
import { SHIFT_ENTER_SEQUENCE, messageHintFor, queueEntries } from '../shared/queue';
import type { SessionSummary } from '../shared/session';
import {
  canSendDraft,
  openDraft,
  projectDraft,
  setDraftDirectory,
  setDraftPrompt,
  shouldConfirmDiscard,
} from '../shared/draft';
import type { DraftProjection, DraftState } from '../shared/draft';
import {
  projectSidebar,
  selectProjectInSidebar,
  toggleArchivedSection,
  toggleSidebar,
} from '../shared/sidebar';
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
const queuePanel = getElement('queue-panel');
const queuedTray = getElement('queued-tray');
const messageHint = getElement('message-hint');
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
  archivedExpanded: false,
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

interface ContextMenuState {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
  readonly trigger: HTMLElement;
}

const CONTEXT_MENU_WIDTH = 158;
const CONTEXT_MENU_HEIGHT = 52;
let contextMenu: ContextMenuState | null = null;
let contextMenuElement: HTMLElement | null = null;

function sessionById(sessionId: string): SessionSummary | undefined {
  return catalog.sessions.find((session) => session.id === sessionId);
}

function isContextMenuKey(event: KeyboardEvent): boolean {
  return event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
}

function closeContextMenu(restoreFocus: boolean): void {
  const current = contextMenu;
  contextMenu = null;
  renderContextMenu();
  if (!restoreFocus || current === null) {
    return;
  }
  if (current.trigger.isConnected) {
    current.trigger.focus();
    return;
  }
  const row = document.querySelector<HTMLElement>(
    `[data-session-id="${CSS.escape(current.sessionId)}"]`,
  );
  row?.focus();
}

function activateContextMenuItem(session: SessionSummary): void {
  closeContextMenu(false);
  if (session.archived) {
    window.pocockpit.unarchiveSession(session.id);
  } else {
    window.pocockpit.archiveSession(session.id);
  }
}

function handleContextMenuKeydown(event: KeyboardEvent, menu: HTMLElement): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu(true);
    return;
  }
  if (event.key === 'Tab') {
    closeContextMenu(false);
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
    return;
  }
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  if (items.length === 0) {
    return;
  }
  event.preventDefault();
  const active = document.activeElement;
  const index = active instanceof HTMLElement ? items.indexOf(active) : -1;
  const delta = event.key === 'ArrowDown' ? 1 : -1;
  const next = index === -1 ? 0 : (index + delta + items.length) % items.length;
  items[next]?.focus();
}

function renderContextMenu(): void {
  contextMenuElement?.remove();
  contextMenuElement = null;
  const current = contextMenu;
  if (current === null) {
    return;
  }
  const session = sessionById(current.sessionId);
  if (session === undefined) {
    contextMenu = null;
    return;
  }
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Session actions');
  menu.style.left = `${String(current.x)}px`;
  menu.style.top = `${String(current.y)}px`;
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'context-item';
  item.setAttribute('role', 'menuitem');
  item.textContent = session.archived ? 'Unarchive' : 'Archive';
  item.addEventListener('click', () => {
    activateContextMenuItem(session);
  });
  menu.append(item);
  menu.addEventListener('keydown', (event) => {
    handleContextMenuKeydown(event, menu);
  });
  document.body.append(menu);
  contextMenuElement = menu;
}

function openContextMenu(sessionId: string, x: number, y: number, trigger: HTMLElement): void {
  if (sessionById(sessionId) === undefined) {
    return;
  }
  const maxX = Math.max(8, window.innerWidth - CONTEXT_MENU_WIDTH);
  const maxY = Math.max(8, window.innerHeight - CONTEXT_MENU_HEIGHT);
  contextMenu = {
    sessionId,
    x: Math.min(Math.max(8, x), maxX),
    y: Math.min(Math.max(8, y), maxY),
    trigger,
  };
  renderContextMenu();
  const first = contextMenuElement?.querySelector<HTMLElement>('[role="menuitem"]');
  first?.focus();
}

function openContextMenuFromKeyboard(sessionId: string, trigger: HTMLElement): void {
  const rect = trigger.getBoundingClientRect();
  openContextMenu(sessionId, rect.left + 8, rect.bottom - 4, trigger);
}

document.addEventListener(
  'pointerdown',
  (event) => {
    if (contextMenu === null) {
      return;
    }
    if (event.target instanceof Element && event.target.closest('.context-menu') !== null) {
      return;
    }
    closeContextMenu(false);
  },
  true,
);

window.addEventListener(
  'keydown',
  (event) => {
    if (event.key !== 'Escape' || contextMenu === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu(true);
  },
  true,
);

window.addEventListener('blur', () => {
  closeContextMenu(false);
});

function renderArchivedSection(projection: SidebarProjection): HTMLElement | null {
  const archived = projection.archived;
  if (archived.count === 0) {
    return null;
  }
  const foot = document.createElement('div');
  foot.className = 'sidebar-foot';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'archived-toggle';
  toggle.setAttribute('aria-expanded', String(archived.expanded));
  toggle.setAttribute('aria-label', archived.toggleLabel);
  toggle.title = archived.toggleLabel;
  const chevron = document.createElement('span');
  chevron.className = 'chev';
  chevron.setAttribute('aria-hidden', 'true');
  chevron.textContent = archived.expanded ? '▾' : '▸';
  const toggleText = document.createElement('span');
  toggleText.textContent = `Archived (${String(archived.count)})`;
  toggle.append(chevron, toggleText);
  toggle.addEventListener('click', () => {
    view = toggleArchivedSection(view);
    render();
  });
  foot.append(toggle);
  if (!archived.expanded) {
    return foot;
  }

  const list = document.createElement('div');
  list.className = 'archived-list';
  list.setAttribute('role', 'list');
  for (const row of archived.rows) {
    const rowElement = document.createElement('div');
    rowElement.className = 'archived-row';
    rowElement.dataset['sessionId'] = row.id;
    rowElement.tabIndex = 0;
    rowElement.setAttribute('role', 'listitem');
    rowElement.setAttribute('aria-label', `${row.title} — archived in ${row.projectName}`);
    rowElement.title = `${row.title} — right-click for actions`;
    const info = document.createElement('div');
    info.className = 'archived-info';
    const rowTitle = document.createElement('span');
    rowTitle.className = 'archived-title';
    rowTitle.textContent = row.title;
    const meta = document.createElement('span');
    meta.className = 'archived-meta';
    meta.textContent = `${row.projectName} · archived`;
    info.append(rowTitle, meta);
    const unarchive = document.createElement('button');
    unarchive.type = 'button';
    unarchive.className = 'mini-btn';
    unarchive.textContent = 'Unarchive';
    unarchive.title = `Unarchive ${row.title}`;
    unarchive.addEventListener('click', () => {
      window.pocockpit.unarchiveSession(row.id);
    });
    rowElement.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openContextMenu(row.id, event.clientX, event.clientY, rowElement);
    });
    rowElement.addEventListener('keydown', (event) => {
      if (!isContextMenuKey(event)) {
        return;
      }
      event.preventDefault();
      openContextMenuFromKeyboard(row.id, rowElement);
    });
    rowElement.append(info, unarchive);
    list.append(rowElement);
  }
  foot.append(list);
  return foot;
}

function renderQueuePanel(): void {
  if (draft !== null) {
    queuePanel.hidden = true;
    queuedTray.hidden = true;
    queuedTray.replaceChildren();
    messageHint.textContent = '';
    return;
  }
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
      leaveDraftThen(() => {
        const projectPath = model.project?.path ?? null;
        view = { ...view, focusedSessionId: row.id, selectedProject: projectPath };
        window.pocockpit.focusSession(row.id);
        render();
        syncMainPane();
      });
    });
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openContextMenu(row.id, event.clientX, event.clientY, button);
    });
    button.addEventListener('keydown', (event) => {
      if (!isContextMenuKey(event)) {
        return;
      }
      event.preventDefault();
      openContextMenuFromKeyboard(row.id, button);
    });
    scroll.append(button);
  }

  const parts: HTMLElement[] = [head, scroll];
  const archivedFoot = renderArchivedSection(projection);
  if (archivedFoot !== null) {
    parts.push(archivedFoot);
  }
  sessionList.replaceChildren(...parts);
}

function render(): void {
  const projection = projectSidebar(catalog.sessions, view);
  renderRail(projection);
  renderSessionList(projection);
  renderDraftPane(projection);
  renderQueuePanel();
  renderDiscardDialog();
  renderContextMenu();
  syncMainPane();
}

function applyCatalog(snapshot: CatalogSnapshot): void {
  catalog = snapshot;
  view = {
    ...view,
    selectedProject: snapshot.selectedProject,
    focusedSessionId: snapshot.focusedSessionId,
  };
  if (contextMenu !== null) {
    closeContextMenu(false);
  }
  render();
  syncMainPane();
}

emptyNewSessionButton.addEventListener('click', openNewSessionDraft);

window.pocockpit.onCatalogChanged(applyCatalog);
void window.pocockpit.getCatalog().then(applyCatalog);

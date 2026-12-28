import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import appIconUrl from '../../assets/pocockpit.svg';
import { upsertArtifact } from '../shared/artifact';
import type { Artifact, ArtifactKind } from '../shared/artifact';
import type { ArtifactSnapshot } from '../shared/attachment-store';
import { EMPTY_CATALOG } from '../shared/bridge';
import type {
  CatalogSnapshot,
  SessionArtifact,
  SessionTerminalOutput,
  WindowState,
} from '../shared/bridge';
import { mainTabState, mainTabVisibility, resolveMainTab } from '../shared/main-tabs';
import type { MainTab } from '../shared/main-tabs';
import { EMPTY_SANDBOX_SNAPSHOT, sessionSandboxAffordance } from '../shared/sandbox';
import type { SandboxSnapshot } from '../shared/sandbox';
import type { SandboxTerminateRequest } from '../shared/bridge';
import { SHIFT_ENTER_SEQUENCE, messageHintFor, queueEntries } from '../shared/queue';
import {
  EMPTY_DRAFT,
  canSendDraft,
  defaultDraftDirectory,
  projectDraft,
  setDraftDirectory,
  setDraftPrompt,
  shouldConfirmDiscard,
} from '../shared/draft';
import type { DraftProjection, DraftQuickPick, DraftState } from '../shared/draft';
import {
  completeDraftCommand,
  detectSlashCommandQuery,
  filterDraftCommands,
  resolveDraftPreparation,
  resolveDraftSendPrompt,
} from '../shared/draft-command';
import type { DraftCommand } from '../shared/draft-command';
import {
  DRAFT_SANDBOX_OPT_IN_SUB,
  DRAFT_SANDBOX_OPT_IN_TITLE,
  draftComposerHint,
  draftSandboxGating,
  draftSandboxStatusFor,
  draftSandboxView,
} from '../shared/draft-sandbox';
import {
  attentionLabel,
  projectAttentionDotClass,
  projectSidebar,
  selectProjectInSidebar,
  sessionAttentionDotClass,
  toggleArchivedSection,
  toggleSidebar,
} from '../shared/sidebar';
import type { SidebarProjection, SidebarViewState } from '../shared/sidebar';
import { cssVariablesFor, paletteFor } from '../shared/theme';
import type { ThemeMode } from '../shared/theme';
import { createContextMenu } from './context-menu';
import { resolveRowFocusRestoreClaim, shouldAutoFocusTerminal } from './focus';
import { createRenameEditor } from './rename-editor';
import { createSandboxesPane } from './sandboxes';
import {
  SETTINGS_RAIL_BUTTON_ID,
  applySettingsTriggerState,
  createSettingsDialog,
} from './settings-dialog';
import {
  SVG_NS,
  createButton,
  createElement,
  focusSessionRow,
  focusedSessionRowId,
  getButton,
  getElement,
} from './dom';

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
const settingsRoot = getElement('settings-root');
const settingsDialog = createSettingsDialog(settingsRoot);
const errorBanner = getElement('session-error');
const errorMessage = getElement('session-error-message');
const terminalViewsElement = getElement('terminal-views');
const mainTabs = getElement('main-tabs');
const terminalTab = getButton('tab-terminal');
const artifactsTab = getButton('tab-artifacts');
const artifactCount = getElement('artifact-count');
const artifactsPane = getElement('artifacts-pane');
const sandboxesTab = getButton('tab-sandboxes');
const sandboxCount = getElement('sandbox-count');
const sandboxesPane = getElement('sandboxes-pane');
const sandboxesPaneView = createSandboxesPane(sandboxesPane);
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
const sessionArtifacts = new Map<string, readonly Artifact[]>();
let activeMainTab: MainTab = 'terminal';
let artifactOpenError: string | null = null;
let sandboxSnapshot: SandboxSnapshot = EMPTY_SANDBOX_SNAPSHOT;
let sandboxStartError: { readonly sessionId: string; readonly error: string } | null = null;
let pendingMainTab: MainTab | null = null;
interface RenderedArtifacts {
  readonly error: string | null;
  readonly artifacts: readonly Artifact[];
}
let renderedArtifacts: RenderedArtifacts | null = null;
let currentTheme: ThemeMode = 'dark';
let catalog: CatalogSnapshot = EMPTY_CATALOG;
let view: SidebarViewState = {
  selectedProject: null,
  collapsed: false,
  archivedExpanded: false,
};

interface DraftUiState {
  draft: DraftState | null;
  draftId: string | null;
  sandboxOptIn: boolean;
  sandboxError: string | null;
  error: string | null;
  sending: boolean;
  discardOpen: boolean;
  pendingDiscardAction: (() => void) | null;
  sendButton: HTMLButtonElement | null;
  hint: HTMLElement | null;
  promptElement: HTMLTextAreaElement | null;
  menuElement: HTMLElement | null;
  commands: readonly DraftCommand[];
  commandsStatus: 'idle' | 'loading' | 'ready';
  commandsDirectory: string | null;
  commandsPromise: Promise<void> | null;
  commandRequestId: number;
  menuIndex: number;
  menuDismissedFor: string | null;
  rendered: DraftRenderSnapshot | null;
}

interface DraftRenderSnapshot {
  readonly directory: string | null;
  readonly error: string | null;
  readonly sending: boolean;
  readonly quickPicks: readonly DraftQuickPick[];
  readonly sandboxChecked: boolean;
  readonly sandboxBlocked: boolean;
  readonly sandboxReasonLine: string | null;
  readonly sandboxFailureLine: string | null;
  readonly sandboxTone: string | null;
  readonly sandboxStatusLine: string | null;
  readonly sandboxBuildingLine: string | null;
  readonly sandboxRetry: boolean;
}

function sameDraftRender(previous: DraftRenderSnapshot | null, next: DraftRenderSnapshot): boolean {
  if (previous === null) {
    return false;
  }
  if (
    previous.directory !== next.directory ||
    previous.error !== next.error ||
    previous.sending !== next.sending ||
    previous.quickPicks.length !== next.quickPicks.length ||
    previous.sandboxChecked !== next.sandboxChecked ||
    previous.sandboxBlocked !== next.sandboxBlocked ||
    previous.sandboxReasonLine !== next.sandboxReasonLine ||
    previous.sandboxFailureLine !== next.sandboxFailureLine ||
    previous.sandboxTone !== next.sandboxTone ||
    previous.sandboxStatusLine !== next.sandboxStatusLine ||
    previous.sandboxBuildingLine !== next.sandboxBuildingLine ||
    previous.sandboxRetry !== next.sandboxRetry
  ) {
    return false;
  }
  return previous.quickPicks.every((pick, index) => {
    const candidate = next.quickPicks[index];
    if (candidate === undefined) {
      return false;
    }
    return (
      pick.path === candidate.path &&
      pick.name === candidate.name &&
      pick.initial === candidate.initial &&
      pick.selected === candidate.selected
    );
  });
}

const INITIAL_DRAFT_UI: DraftUiState = {
  draft: null,
  draftId: null,
  sandboxOptIn: false,
  sandboxError: null,
  error: null,
  sending: false,
  discardOpen: false,
  pendingDiscardAction: null,
  sendButton: null,
  hint: null,
  promptElement: null,
  menuElement: null,
  commands: [],
  commandsStatus: 'idle',
  commandsDirectory: null,
  commandsPromise: null,
  commandRequestId: 0,
  menuIndex: 0,
  menuDismissedFor: null,
  rendered: null,
};
const draftUi: DraftUiState = { ...INITIAL_DRAFT_UI };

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
  return catalog.focusedSessionId;
}

function activeTerminalView(): TerminalView | null {
  const sessionId = focusedSessionId();
  if (sessionId === null) {
    return null;
  }
  const terminalView = terminalViews.get(sessionId) ?? null;
  return terminalView?.visible === true ? terminalView : null;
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
window.pocockpit.onArtifactPublished(receiveArtifact);

terminalTab.addEventListener('click', () => {
  activeMainTab = 'terminal';
  render();
});

artifactsTab.addEventListener('click', () => {
  activeMainTab = 'artifacts';
  artifactOpenError = null;
  render();
});

sandboxesTab.addEventListener('click', () => {
  activeMainTab = 'sandboxes';
  render(false);
});

sandboxesPane.addEventListener('keydown', (event) => {
  if (sandboxesPaneView.handleKeydown(event)) {
    event.preventDefault();
  }
});

// Capture Ctrl+Shift chords before xterm sees them; bare Ctrl+C stays pi's clear/exit.
window.addEventListener(
  'keydown',
  (event) => {
    if (settingsDialog.isOpen()) {
      return;
    }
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

// xterm.js has no kitty keyboard protocol; send modifyOtherKeys shift+enter (see docs/agents/pi-terminal-notes.md).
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

function hideArtifactsPane(): void {
  artifactsPane.hidden = true;
  artifactsPane.replaceChildren();
  renderedArtifacts = null;
}

function hideSandboxesPane(): void {
  sandboxesPane.hidden = true;
  sandboxesPane.replaceChildren();
}

function renderSandboxesPane(): void {
  sandboxesPane.hidden = false;
  const focused = catalog.sessions.find((session) => session.id === catalog.focusedSessionId);
  sandboxesPaneView.render({
    snapshot: sandboxSnapshot,
    focusedSessionId: catalog.focusedSessionId,
    focusedSessionTitle: focused?.title ?? null,
    focusedSessionRunning: focused?.running === true,
    focusedStartError:
      sandboxStartError?.sessionId === catalog.focusedSessionId ? sandboxStartError.error : null,
    startSandbox: startSandboxForSession,
    terminateSandbox: terminateSandboxForRow,
    focusSession: openSandboxesForSession,
  });
}

function applySandboxSnapshot(snapshot: SandboxSnapshot): void {
  sandboxSnapshot = snapshot;
  sandboxStartError = null;
  render(false);
}

function terminateSandboxForRow(request: SandboxTerminateRequest): void {
  void window.pocockpit.terminateSandbox(request);
}

function startSandboxForSession(sessionId: string): void {
  void window.pocockpit.startSandbox(sessionId).then((result) => {
    if (!result.ok) {
      sandboxStartError = { sessionId, error: result.error };
      render(false);
    }
  });
}

function openSandboxesForSession(sessionId: string): void {
  rowFocusRestoredSessionId = null;
  leaveDraftThen(() => {
    if (catalog.focusedSessionId === sessionId) {
      activeMainTab = 'sandboxes';
      render();
      return;
    }
    pendingMainTab = 'sandboxes';
    window.pocockpit.focusSession(sessionId);
    render();
  });
}

function sessionRunning(sessionId: string): boolean {
  return catalog.sessions.find((session) => session.id === sessionId)?.running === true;
}

function syncMainPane(focusTerminal = true): void {
  const visibility = mainTabVisibility({
    draftOpen: draftUi.draft !== null,
    focusedSessionId: catalog.focusedSessionId,
  });
  if (!visibility.visible) {
    mainTabs.hidden = true;
    hideArtifactsPane();
    hideSandboxesPane();
    terminalViewsElement.hidden = true;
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
  const artifacts = focusedId === null ? [] : (sessionArtifacts.get(focusedId) ?? []);
  const {
    activeTab,
    artifactCount: count,
    sandboxCount: totalSandboxes,
  } = mainTabState(
    resolveMainTab(activeMainTab, visibility.artifactsEnabled),
    artifacts,
    sandboxSnapshot.inventory.sandboxes.length,
  );
  mainTabs.hidden = false;
  artifactsTab.disabled = !visibility.artifactsEnabled;
  artifactCount.textContent = String(count);
  sandboxCount.textContent = String(totalSandboxes);
  terminalTab.classList.toggle('active', activeTab === 'terminal');
  artifactsTab.classList.toggle('active', activeTab === 'artifacts');
  sandboxesTab.classList.toggle('active', activeTab === 'sandboxes');
  terminalTab.setAttribute('aria-selected', String(activeTab === 'terminal'));
  artifactsTab.setAttribute('aria-selected', String(activeTab === 'artifacts'));
  sandboxesTab.setAttribute('aria-selected', String(activeTab === 'sandboxes'));

  const focusedSession = catalog.sessions.find((session) => session.id === focusedId);
  const sessionError = focusedSession?.error;
  if (sessionError !== undefined && sessionError.length > 0) {
    errorBanner.hidden = false;
    errorMessage.textContent = sessionError;
  } else {
    errorBanner.hidden = true;
    errorMessage.textContent = '';
  }

  if (activeTab === 'sandboxes') {
    terminalViewsElement.hidden = true;
    queuePanel.hidden = true;
    idlePane.hidden = true;
    hideArtifactsPane();
    renderSandboxesPane();
    return;
  }
  hideSandboxesPane();
  if (focusedId === null) {
    hideArtifactsPane();
    terminalViewsElement.hidden = true;
    idlePane.hidden = false;
    return;
  }
  idlePane.hidden = true;
  if (activeTab === 'artifacts') {
    terminalViewsElement.hidden = true;
    queuePanel.hidden = true;
    renderArtifactsPane(artifacts);
    return;
  }
  hideArtifactsPane();
  terminalViewsElement.hidden = false;
  const terminalView = terminalViews.get(focusedId) ?? createTerminalView(focusedId);
  terminalView.container.hidden = false;
  terminalView.visible = true;

  const prepare = (): void => {
    if (!terminalView.visible) {
      return;
    }
    const size = fitView(terminalView);
    if (size !== null) {
      terminalView.ready = true;
      window.pocockpit.notifyTerminalReady(focusedId, size);
    }
    if (
      focusTerminal &&
      !settingsDialog.isOpen() &&
      shouldAutoFocusTerminal({
        renameEditorOpen: renameEditor.isOpen(),
        rowFocusRestoredSessionId,
      })
    ) {
      terminalView.terminal.focus();
    }
  };
  requestAnimationFrame(prepare);
}

type ArtifactIconShape =
  | { readonly tag: 'path'; readonly d: string }
  | {
      readonly tag: 'rect';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rx: number;
    }
  | { readonly tag: 'circle'; readonly cx: number; readonly cy: number; readonly r: number };

const ARTIFACT_ICON_SHAPES: Record<ArtifactKind | 'external', readonly ArtifactIconShape[]> = {
  link: [
    { tag: 'path', d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' },
    { tag: 'path', d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' },
  ],
  image: [
    { tag: 'rect', x: 3, y: 3, width: 18, height: 18, rx: 2 },
    { tag: 'circle', cx: 8.5, cy: 8.5, r: 1.5 },
    { tag: 'path', d: 'm21 15-5-5L5 21' },
  ],
  file: [
    { tag: 'path', d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' },
    { tag: 'path', d: 'M14 2v6h6' },
    { tag: 'path', d: 'M8 13h8M8 17h8' },
  ],
  external: [
    { tag: 'path', d: 'M7 17 17 7' },
    { tag: 'path', d: 'M8 7h9v9' },
  ],
};

function artifactIcon(name: ArtifactKind | 'external'): SVGElement {
  const size = name === 'external' ? '12' : '14';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const shape of ARTIFACT_ICON_SHAPES[name]) {
    const element = document.createElementNS(SVG_NS, shape.tag);
    if (shape.tag === 'path') {
      element.setAttribute('d', shape.d);
    } else if (shape.tag === 'rect') {
      element.setAttribute('x', String(shape.x));
      element.setAttribute('y', String(shape.y));
      element.setAttribute('width', String(shape.width));
      element.setAttribute('height', String(shape.height));
      element.setAttribute('rx', String(shape.rx));
    } else {
      element.setAttribute('cx', String(shape.cx));
      element.setAttribute('cy', String(shape.cy));
      element.setAttribute('r', String(shape.r));
    }
    svg.append(element);
  }
  return svg;
}

function renderArtifactCard(artifact: Artifact): HTMLButtonElement {
  const card = createElement('button', 'artifact-card');
  card.type = 'button';
  card.dataset['ref'] = artifact.ref;
  card.dataset['kind'] = artifact.kind;
  card.title = `Open externally — ${artifact.ref}`;
  card.setAttribute('aria-label', `Open ${artifact.kind} ${artifact.title} externally`);
  const glyph = createElement('span', `artifact-glyph artifact-glyph-${artifact.kind}`);
  glyph.setAttribute('aria-hidden', 'true');
  glyph.append(artifactIcon(artifact.kind));
  const body = createElement('span', 'artifact-body');
  body.append(
    createElement('span', 'artifact-title', artifact.title),
    createElement('span', 'artifact-ref', artifact.ref),
  );
  if (artifact.description !== undefined && artifact.description.length > 0) {
    body.append(createElement('span', 'artifact-description', artifact.description));
  }
  const open = createElement('span', 'artifact-open');
  open.setAttribute('aria-hidden', 'true');
  open.append(artifactIcon('external'));
  card.append(glyph, body, open);
  card.addEventListener('click', () => {
    void openArtifact(artifact);
  });
  return card;
}

function sameArtifacts(left: readonly Artifact[], right: readonly Artifact[]): boolean {
  return (
    left.length === right.length &&
    left.every((artifact, index) => {
      const other = right[index];
      if (other === undefined) {
        return false;
      }
      return (
        artifact.kind === other.kind &&
        artifact.title === other.title &&
        artifact.ref === other.ref &&
        artifact.description === other.description
      );
    })
  );
}

function renderArtifactsPane(artifacts: readonly Artifact[]): void {
  artifactsPane.hidden = false;
  if (renderedArtifacts !== null) {
    if (
      renderedArtifacts.error === artifactOpenError &&
      sameArtifacts(renderedArtifacts.artifacts, artifacts)
    ) {
      return;
    }
  }
  renderedArtifacts = { error: artifactOpenError, artifacts };
  const inner = createElement('div', 'artifacts-page-inner');
  const count = artifacts.length;
  inner.append(
    createElement(
      'div',
      'artifacts-page-sub',
      `${String(count)} ${count === 1 ? 'artifact' : 'artifacts'} for this Session only. The transcript stays on the Terminal tab.`,
    ),
  );
  if (artifactOpenError !== null) {
    const error = createElement('div', 'artifacts-open-error', artifactOpenError);
    error.setAttribute('role', 'alert');
    inner.append(error);
  }
  if (artifacts.length === 0) {
    inner.append(
      createElement(
        'div',
        'artifacts-empty',
        'No Artifacts yet. Ask the agent to present a link, image, or file; new Artifacts appear here.',
      ),
    );
  } else {
    const grid = createElement('div', 'artifacts-grid');
    for (const artifact of artifacts) {
      grid.append(renderArtifactCard(artifact));
    }
    inner.append(grid);
  }
  artifactsPane.replaceChildren(inner);
}

async function openArtifact(artifact: Artifact): Promise<void> {
  const previousError = artifactOpenError;
  artifactOpenError = null;
  let nextError: string | null = null;
  try {
    const result = await window.pocockpit.openArtifact(artifact.kind, artifact.ref);
    if (!result.ok) {
      nextError = result.error;
    }
  } catch (error: unknown) {
    nextError = error instanceof Error ? error.message : 'The Artifact could not be opened.';
  }
  artifactOpenError = nextError;
  if (previousError !== nextError) {
    syncMainPane(false);
  }
}

function receiveArtifact(event: SessionArtifact): void {
  const current = sessionArtifacts.get(event.sessionId) ?? [];
  sessionArtifacts.set(event.sessionId, upsertArtifact(current, event.artifact));
  if (event.sessionId !== catalog.focusedSessionId) {
    return;
  }
  render(false);
}

function applyArtifactSnapshot(snapshot: ArtifactSnapshot): void {
  for (const [sessionId, artifacts] of Object.entries(snapshot.sessions)) {
    const current = sessionArtifacts.get(sessionId) ?? [];
    let merged: readonly Artifact[] = current;
    for (const artifact of [...artifacts].reverse()) {
      merged = upsertArtifact(merged, artifact);
    }
    // Live publications received before the snapshot stay ahead of stored Artifacts.
    for (const artifact of [...current].reverse()) {
      merged = upsertArtifact(merged, artifact);
    }
    sessionArtifacts.set(sessionId, merged);
  }
  render(false);
}

const resizeObserver = new ResizeObserver(() => {
  const terminalView = activeTerminalView();
  if (terminalView?.visible !== true || draftUi.draft !== null) {
    return;
  }
  fitView(terminalView);
});
resizeObserver.observe(mainPane);

function cancelPreparedDraft(): void {
  void window.pocockpit.prepareDraft(null).catch((error: unknown) => {
    console.error('[pocockpit] failed to cancel Draft commands:', error);
  });
}

function pruneTerminalViews(keepSessionId?: string): void {
  const retained = new Set(catalog.sessions.map((session) => session.id));
  if (keepSessionId !== undefined) {
    retained.add(keepSessionId);
  }
  for (const [sessionId, terminalView] of [...terminalViews.entries()]) {
    if (retained.has(sessionId)) {
      continue;
    }
    terminalViews.delete(sessionId);
    terminalView.terminal.dispose();
    terminalView.container.remove();
  }
}

function createDraftId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function dropDraftSandboxFor(draftId: string | null): void {
  if (draftId === null) {
    return;
  }
  void window.pocockpit.dropDraftSandbox(draftId).catch((error: unknown) => {
    console.error('[pocockpit] failed to drop the Draft pending Sandbox Attachment:', error);
  });
}

function resetDraftSandboxForProjectChange(): void {
  const draftId = draftUi.draftId;
  draftUi.sandboxOptIn = false;
  draftUi.sandboxError = null;
  dropDraftSandboxFor(draftId);
}

function clearDraft(keepSessionId?: string): void {
  const nextRequestId = draftUi.commandRequestId + 1;
  const draftId = draftUi.draftId;
  Object.assign(draftUi, INITIAL_DRAFT_UI);
  draftUi.commandRequestId = nextRequestId;
  dropDraftSandboxFor(draftId);
  cancelPreparedDraft();
  pruneTerminalViews(keepSessionId);
}

function resetDraftCommands(cancelRuntime: boolean): void {
  draftUi.commandRequestId += 1;
  draftUi.commands = [];
  draftUi.commandsStatus = 'idle';
  draftUi.commandsDirectory = null;
  draftUi.commandsPromise = null;
  draftUi.menuIndex = 0;
  draftUi.menuDismissedFor = null;
  if (cancelRuntime) {
    cancelPreparedDraft();
    pruneTerminalViews();
  }
  updateSlashMenu();
}

function isCurrentCommandRequest(requestId: number, directory: string): boolean {
  if (draftUi.commandRequestId !== requestId || draftUi.draft === null) {
    return false;
  }
  return draftUi.draft.directory === directory;
}

function requestDraftCommands(directory: string): Promise<void> {
  const requestId = draftUi.commandRequestId + 1;
  draftUi.commandRequestId = requestId;
  draftUi.commandsDirectory = directory;
  draftUi.commands = [];
  draftUi.commandsStatus = 'loading';
  draftUi.commandsPromise = null;
  draftUi.menuIndex = 0;
  draftUi.menuDismissedFor = null;
  updateSlashMenu();
  const pending = (async (): Promise<void> => {
    try {
      const commands = await window.pocockpit.prepareDraft(directory);
      if (!isCurrentCommandRequest(requestId, directory)) {
        return;
      }
      draftUi.commands = commands;
      draftUi.commandsStatus = 'ready';
    } catch (error: unknown) {
      if (!isCurrentCommandRequest(requestId, directory)) {
        return;
      }
      console.error('[pocockpit] failed to prepare Draft commands:', error);
      draftUi.commands = [];
      draftUi.commandsDirectory = null;
      draftUi.commandsStatus = 'idle';
    } finally {
      if (draftUi.commandRequestId === requestId) {
        draftUi.commandsPromise = null;
        updateSlashMenu();
      }
    }
  })();
  draftUi.commandsPromise = pending;
  return pending;
}

function syncDraftCommandsOnInput(): void {
  const draft = draftUi.draft;
  if (draft === null) {
    return;
  }
  const action = resolveDraftPreparation(
    {
      directory: draft.directory,
      prompt: draft.prompt,
      preparedDirectory: draftUi.commandsDirectory,
      preparedStatus: draftUi.commandsStatus,
    },
    'input',
  );
  if (action === 'prepare' && draft.directory !== null) {
    void requestDraftCommands(draft.directory);
  }
}

function syncDraftCommandsOnDirectoryChange(previousDirectory: string | null): void {
  const draft = draftUi.draft;
  if (draft === null) {
    return;
  }
  const action = resolveDraftPreparation(
    {
      directory: draft.directory,
      prompt: draft.prompt,
      preparedDirectory: draftUi.commandsDirectory,
      preparedStatus: draftUi.commandsStatus,
    },
    'directory',
  );
  if (action === 'prepare' && draft.directory !== null) {
    if (draftUi.commandsDirectory !== null && draftUi.commandsDirectory !== draft.directory) {
      pruneTerminalViews();
    }
    void requestDraftCommands(draft.directory);
    return;
  }
  if (action === 'cancel') {
    resetDraftCommands(true);
    return;
  }
  if (previousDirectory !== draft.directory) {
    resetDraftCommands(false);
  }
}

function openNewSessionDraft(): void {
  if (draftUi.discardOpen) {
    return;
  }
  if (draftUi.draft === null) {
    const projection = projectSidebar(catalog.sessions, view, catalog.focusedSessionId);
    draftUi.draftId = createDraftId();
    draftUi.sandboxOptIn = false;
    draftUi.sandboxError = null;
    draftUi.draft = setDraftDirectory(
      EMPTY_DRAFT,
      defaultDraftDirectory(view.selectedProject, projection.projects),
    );
  }
  draftUi.error = null;
  draftUi.discardOpen = false;
  draftUi.pendingDiscardAction = null;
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
  if (draftUi.draft === null) {
    action();
    return;
  }
  if (!shouldConfirmDiscard(draftUi.draft)) {
    clearDraft();
    render();
    action();
    return;
  }
  draftUi.pendingDiscardAction = action;
  draftUi.discardOpen = true;
  renderDiscardDialog();
}

function cancelDraft(): void {
  if (draftUi.draft === null) {
    return;
  }
  if (!shouldConfirmDiscard(draftUi.draft)) {
    clearDraft();
    render();
    return;
  }
  draftUi.pendingDiscardAction = null;
  draftUi.discardOpen = true;
  renderDiscardDialog();
}

function keepEditingDraft(): void {
  draftUi.discardOpen = false;
  draftUi.pendingDiscardAction = null;
  renderDiscardDialog();
  focusDraftPrompt();
}

function confirmDiscardDraft(): void {
  const action = draftUi.pendingDiscardAction;
  clearDraft();
  render();
  if (action !== null) {
    action();
  }
}

function renderDiscardDialog(): void {
  if (!draftUi.discardOpen) {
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
    createElement('p', '', 'Your chosen Project and prompt will be lost.'),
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
  return draftUi.draft;
}

async function chooseProjectForDraft(): Promise<void> {
  if (draftUi.draft === null) {
    return;
  }
  let chosen: string | null;
  try {
    chosen = await window.pocockpit.chooseProject(draftUi.draft.directory);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to open the Project picker:', error);
    return;
  }
  const latest = currentDraft();
  if (chosen === null || latest === null) {
    return;
  }
  const previousDirectory = latest.directory;
  if (chosen !== previousDirectory) {
    resetDraftSandboxForProjectChange();
  }
  draftUi.draft = setDraftDirectory(latest, chosen);
  draftUi.error = null;
  render();
  focusDraftPrompt();
  syncDraftCommandsOnDirectoryChange(previousDirectory);
}

interface DraftSlashMenuState {
  readonly query: string;
  readonly matches: readonly DraftCommand[];
  readonly loading: boolean;
  readonly visible: boolean;
}

function currentSlashMenu(): DraftSlashMenuState | null {
  if (draftUi.draft === null) {
    return null;
  }
  const query = detectSlashCommandQuery(draftUi.draft.prompt);
  if (query === null) {
    return null;
  }
  const loading = draftUi.commandsStatus === 'loading';
  const matches = loading ? [] : filterDraftCommands(draftUi.commands, query.query);
  return {
    query: query.query,
    matches,
    loading,
    visible: draftUi.menuDismissedFor !== draftUi.draft.prompt,
  };
}

function selectedMenuIndex(matchesLength: number): number {
  if (matchesLength <= 0) {
    return 0;
  }
  if (draftUi.menuIndex < 0 || draftUi.menuIndex >= matchesLength) {
    draftUi.menuIndex = 0;
  }
  return draftUi.menuIndex;
}

function setDraftPromptValue(value: string): void {
  if (draftUi.draft === null) {
    return;
  }
  draftUi.draft = setDraftPrompt(draftUi.draft, value);
  if (draftUi.promptElement !== null) {
    draftUi.promptElement.value = value;
  }
  updateDraftSendState();
  updateSlashMenu();
}

function acceptSlashCompletion(command: DraftCommand): void {
  if (draftUi.draft === null) {
    return;
  }
  const completed = completeDraftCommand(draftUi.draft.prompt, command);
  draftUi.draft = setDraftPrompt(draftUi.draft, completed);
  draftUi.menuIndex = 0;
  draftUi.menuDismissedFor = null;
  if (draftUi.promptElement !== null) {
    draftUi.promptElement.value = completed;
    draftUi.promptElement.focus();
    draftUi.promptElement.setSelectionRange(completed.length, completed.length);
  }
  updateDraftSendState();
  updateSlashMenu();
}

function updateSlashMenu(): void {
  const container = draftUi.menuElement;
  if (container === null) {
    return;
  }
  const menu = currentSlashMenu();
  if (menu?.visible !== true) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }
  container.hidden = false;
  if (menu.loading) {
    const status = createElement('div', 'slash-menu-status', 'Loading commands…');
    status.setAttribute('role', 'status');
    container.replaceChildren(status);
    return;
  }
  if (menu.matches.length === 0) {
    const status = createElement('div', 'slash-menu-status', 'No matching commands');
    status.setAttribute('role', 'status');
    container.replaceChildren(status);
    return;
  }
  const selectedIndex = selectedMenuIndex(menu.matches.length);
  const rows: HTMLElement[] = [];
  menu.matches.forEach((command, index) => {
    const button = createElement(
      'button',
      `slash-command${index === selectedIndex ? ' selected' : ''}`,
    );
    button.type = 'button';
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', String(index === selectedIndex));
    button.dataset['command'] = command.name;
    button.append(createElement('span', 'slash-command-name', `/${command.name}`));
    if (command.argumentHint !== undefined && command.argumentHint.length > 0) {
      button.append(createElement('span', 'slash-command-hint', command.argumentHint));
    }
    if (command.description !== undefined && command.description.length > 0) {
      button.append(createElement('span', 'slash-command-desc', command.description));
    }
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    button.addEventListener('click', () => {
      acceptSlashCompletion(command);
    });
    rows.push(button);
  });
  container.replaceChildren(...rows);
}

function handlePromptKeydown(event: KeyboardEvent): void {
  if (event.isComposing || composing) {
    return;
  }
  const menu = currentSlashMenu();
  if (menu === null) {
    return;
  }
  if (event.key === 'Escape') {
    if (menu.visible) {
      event.preventDefault();
      event.stopPropagation();
      draftUi.menuDismissedFor = draftUi.draft?.prompt ?? null;
      updateSlashMenu();
    }
    return;
  }
  if (!menu.visible) {
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (menu.loading || menu.matches.length === 0) {
      return;
    }
    event.preventDefault();
    const length = menu.matches.length;
    const current = selectedMenuIndex(length);
    draftUi.menuIndex =
      event.key === 'ArrowDown' ? (current + 1) % length : (current - 1 + length) % length;
    updateSlashMenu();
    return;
  }
  if (event.key === 'Tab') {
    if (menu.loading || menu.matches.length === 0) {
      return;
    }
    event.preventDefault();
    const selected = menu.matches[selectedMenuIndex(menu.matches.length)];
    if (selected !== undefined) {
      acceptSlashCompletion(selected);
    }
    return;
  }
  if (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey
  ) {
    if (menu.loading) {
      event.preventDefault();
      void sendDraftFromUi();
      return;
    }
    if (menu.matches.length === 0) {
      return;
    }
    event.preventDefault();
    const selected = menu.matches[selectedMenuIndex(menu.matches.length)];
    if (selected !== undefined) {
      acceptSlashCompletion(selected);
      void sendDraftFromUi();
    }
  }
}

function resolveDraftPromptForSend(): string | null {
  const draft = draftUi.draft;
  if (draft === null) {
    return null;
  }
  const resolution = resolveDraftSendPrompt({
    prompt: draft.prompt,
    commands: draftUi.commands,
    loading: draftUi.commandsStatus === 'loading',
    dismissed: draftUi.menuDismissedFor === draft.prompt,
    selectedIndex: draftUi.menuIndex,
  });
  if (resolution.completed) {
    draftUi.menuIndex = 0;
    setDraftPromptValue(resolution.prompt);
    if (draftUi.promptElement !== null) {
      draftUi.promptElement.setSelectionRange(resolution.prompt.length, resolution.prompt.length);
    }
  }
  return resolution.prompt;
}

async function sendDraftFromUi(): Promise<void> {
  if (draftUi.draft === null || draftUi.sending || !canSendDraft(draftUi.draft)) {
    return;
  }
  draftUi.sending = true;
  draftUi.error = null;
  renderDraftError();
  updateDraftSendState();
  try {
    const resolvedPrompt = resolveDraftPromptForSend();
    if (resolvedPrompt === null) {
      draftUi.sending = false;
      updateDraftSendState();
      return;
    }
    const latest = currentDraft();
    if (latest === null || !canSendDraft(latest)) {
      draftUi.sending = false;
      updateDraftSendState();
      return;
    }
    const request = {
      directory: latest.directory ?? '',
      prompt: resolvedPrompt,
      draftId: draftUi.draftId,
    };
    const result = await window.pocockpit.sendDraft(request);
    if (result.ok) {
      clearDraft(result.sessionId);
      render();
      return;
    }
    draftUi.sending = false;
    draftUi.error = result.error;
    updateDraftSendState();
    renderDraftError();
  } catch (error: unknown) {
    draftUi.sending = false;
    draftUi.error = error instanceof Error ? error.message : 'The Session could not be started.';
    updateDraftSendState();
    renderDraftError();
  }
}

function renderDraftError(): void {
  const error = draftPane.querySelector('.draft-error');
  if (error === null) {
    if (draftUi.error === null) {
      return;
    }
    const node = createElement('div', 'draft-error', draftUi.error);
    node.setAttribute('role', 'alert');
    draftPane.querySelector('.draft-a-inner')?.append(node);
    return;
  }
  if (draftUi.error === null) {
    error.remove();
  } else {
    error.textContent = draftUi.error;
  }
}

function updateDraftSendState(): void {
  if (draftUi.sendButton !== null) {
    draftUi.sendButton.disabled =
      draftUi.draft === null || draftUi.sending || !canSendDraft(draftUi.draft);
  }
  if (draftUi.hint !== null) {
    draftUi.hint.textContent = draftComposerHint({
      sending: draftUi.sending,
      optIn: draftUi.draft !== null && draftUi.sandboxOptIn,
    });
  }
}

function renderDraftPane(projection: SidebarProjection): void {
  if (draftUi.draft === null) {
    draftPane.hidden = true;
    draftPane.replaceChildren();
    draftUi.sendButton = null;
    draftUi.hint = null;
    draftUi.promptElement = null;
    draftUi.menuElement = null;
    draftUi.rendered = null;
    return;
  }
  draftPane.hidden = false;
  const draftProjection: DraftProjection = projectDraft(draftUi.draft, projection.projects);
  const sandboxStatus = draftSandboxStatusFor(sandboxSnapshot, draftUi.draftId);
  const gating = draftSandboxGating(sandboxSnapshot);
  const sandboxChecked = draftUi.sandboxOptIn;
  const sandboxView = draftSandboxView(sandboxChecked ? sandboxStatus : null);
  const sandboxReasonLine = gating.reasonLine;
  const sandboxFailureLine =
    sandboxStatus === null && !gating.blocked && draftUi.sandboxError !== null
      ? `Start failed: ${draftUi.sandboxError}`
      : null;
  const showRetry = sandboxView.retry || sandboxFailureLine !== null;
  const renderState: DraftRenderSnapshot = {
    directory: draftProjection.directory,
    error: draftUi.error,
    sending: draftUi.sending,
    quickPicks: draftProjection.quickPicks,
    sandboxChecked,
    sandboxBlocked: gating.blocked,
    sandboxReasonLine,
    sandboxFailureLine,
    sandboxTone: sandboxView.tone,
    sandboxStatusLine: sandboxView.statusLine,
    sandboxBuildingLine: sandboxView.buildingLine,
    sandboxRetry: showRetry,
  };
  if (
    sameDraftRender(draftUi.rendered, renderState) &&
    draftPane.querySelector('#draft-prompt') !== null
  ) {
    updateDraftSendState();
    return;
  }
  draftUi.rendered = renderState;
  const inner = createElement('div', 'draft-a-inner');

  const head = createElement('div', 'draft-head');
  const headText = createElement('div');
  headText.append(
    createElement('h2', '', 'Draft Session'),
    createElement(
      'p',
      'draft-sub',
      'Choose the Project directory pi should start in, then write the first prompt.',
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
  chip.title = 'Choose a Project directory';
  const projectIcon = document.createElementNS(SVG_NS, 'svg');
  projectIcon.setAttribute('class', 'project-icon');
  projectIcon.setAttribute('viewBox', '0 0 16 16');
  projectIcon.setAttribute('width', '14');
  projectIcon.setAttribute('height', '14');
  projectIcon.setAttribute('aria-hidden', 'true');
  projectIcon.setAttribute('focusable', 'false');
  const projectPath = document.createElementNS(SVG_NS, 'path');
  projectPath.setAttribute(
    'd',
    'M1.5 4.5A1.5 1.5 0 0 1 3 3h3l1.5 1.5H13a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z',
  );
  projectPath.setAttribute('fill', 'none');
  projectPath.setAttribute('stroke', 'currentColor');
  projectPath.setAttribute('stroke-width', '1.3');
  projectIcon.append(projectPath);
  chip.append(projectIcon);
  if (draftProjection.chosen) {
    chip.append(createElement('span', 'chip-path', draftProjection.directoryLabel));
  } else {
    chip.append(createElement('span', 'chip-placeholder', draftProjection.directoryLabel));
  }
  chip.append(
    createElement(
      'span',
      'dir-chip-action',
      draftProjection.chosen ? 'Change…' : 'Choose Project…',
    ),
  );
  chip.addEventListener('click', () => {
    void chooseProjectForDraft();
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
      if (draftUi.draft === null) {
        return;
      }
      const previousDirectory = draftUi.draft.directory;
      if (pick.path !== previousDirectory) {
        resetDraftSandboxForProjectChange();
      }
      draftUi.draft = setDraftDirectory(draftUi.draft, pick.path);
      draftUi.error = null;
      render();
      focusDraftPrompt();
      syncDraftCommandsOnDirectoryChange(previousDirectory);
    });
    quickPicks.append(button);
  }
  quickWrap.append(quickPicks);
  dirSelect.append(quickWrap);
  dirSelect.append(
    createElement(
      'div',
      'dir-note',
      'Choosing a Project opens the native OS directory picker. It is added to the Sidebar when you send.',
    ),
  );

  const composer = createElement('div', 'draft-composer');
  const prompt = createElement('textarea', 'draft-prompt');
  prompt.id = 'draft-prompt';
  prompt.placeholder = 'Describe what pi should do…';
  prompt.setAttribute('aria-label', 'Prompt');
  prompt.value = draftProjection.prompt;
  prompt.addEventListener('input', () => {
    if (draftUi.draft === null) {
      return;
    }
    draftUi.draft = setDraftPrompt(draftUi.draft, prompt.value);
    draftUi.menuDismissedFor = null;
    draftUi.menuIndex = 0;
    syncDraftCommandsOnInput();
    updateDraftSendState();
    updateSlashMenu();
  });
  prompt.addEventListener('keydown', handlePromptKeydown);
  const menu = createElement('div', 'slash-menu');
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', 'Slash commands');
  menu.hidden = true;
  draftUi.promptElement = prompt;
  draftUi.menuElement = menu;
  composer.append(prompt, menu);

  const optIn = createElement(
    'label',
    `sandbox-optin${sandboxChecked ? ' checked' : ''}${gating.blocked ? ' disabled' : ''}`,
  );
  const checkbox = createElement('input');
  checkbox.type = 'checkbox';
  checkbox.id = 'draft-sandbox-optin';
  checkbox.checked = sandboxChecked;
  checkbox.disabled = gating.blocked;
  checkbox.setAttribute('aria-label', DRAFT_SANDBOX_OPT_IN_TITLE);
  if (gating.blocked && gating.reasonLine !== null) {
    checkbox.title = gating.reasonLine;
    checkbox.setAttribute('aria-description', gating.reasonLine);
  }
  checkbox.addEventListener('change', () => {
    const draftId = draftUi.draftId;
    if (draftId === null) {
      return;
    }
    if (!checkbox.checked) {
      draftUi.sandboxOptIn = false;
      draftUi.sandboxError = null;
      dropDraftSandboxFor(draftId);
      render();
      return;
    }
    if (gating.blocked) {
      render();
      return;
    }
    draftUi.sandboxOptIn = true;
    draftUi.sandboxError = null;
    render();
    void window.pocockpit
      .startDraftSandbox({ draftId, directory: draftUi.draft?.directory ?? null })
      .then((result) => {
        if (draftUi.draftId !== draftId || !draftUi.sandboxOptIn) {
          return;
        }
        if (result.ok) {
          draftUi.sandboxError = null;
        } else {
          draftUi.sandboxError = result.error;
        }
        render();
      })
      .catch((error: unknown) => {
        console.error('[pocockpit] failed to start a Draft Sandbox:', error);
        if (draftUi.draftId === draftId && draftUi.sandboxOptIn) {
          draftUi.sandboxError = 'The Sandbox could not be started.';
          render();
        }
      });
  });
  const optinText = createElement('span', 'optin-text');
  optinText.append(
    createElement('span', 'optin-title', DRAFT_SANDBOX_OPT_IN_TITLE),
    createElement('span', 'optin-sub', DRAFT_SANDBOX_OPT_IN_SUB),
  );
  optIn.append(checkbox, optinText);

  const extra = createElement('div', 'draft-sandbox-extra');
  if (sandboxReasonLine !== null) {
    const reason = createElement('div', 'draft-sandbox-reason', sandboxReasonLine);
    reason.title = sandboxReasonLine;
    extra.append(reason);
  }
  if (sandboxView.statusLine !== null) {
    const tone =
      sandboxView.tone === 'live' ? ' live' : sandboxView.tone === 'failed' ? ' failed' : '';
    const status = createElement('div', `draft-sandbox-status${tone}`, sandboxView.statusLine);
    status.setAttribute('role', 'status');
    extra.append(status);
  } else if (sandboxFailureLine !== null) {
    const status = createElement('div', 'draft-sandbox-status failed', sandboxFailureLine);
    status.setAttribute('role', 'status');
    extra.append(status);
  }
  if (sandboxView.buildingLine !== null) {
    extra.append(createElement('div', 'draft-sandbox-sub', sandboxView.buildingLine));
  }
  if (showRetry) {
    const retry = createButton('Retry', 'btn draft-sandbox-retry');
    retry.dataset['action'] = 'retry-draft-sandbox';
    if (gating.blocked) {
      retry.disabled = true;
      if (gating.reasonLine !== null) {
        retry.title = gating.reasonLine;
        retry.setAttribute('aria-description', gating.reasonLine);
      }
    } else {
      retry.title =
        sandboxStatus === null
          ? 'Retry starting the Sandbox'
          : `Retry starting Sandbox ${sandboxStatus.sandboxName}`;
    }
    retry.addEventListener('click', () => {
      const draftId = draftUi.draftId;
      if (draftId === null || gating.blocked) {
        return;
      }
      const retryPending = sandboxStatus !== null;
      void (
        retryPending
          ? window.pocockpit.retryDraftSandbox(draftId)
          : window.pocockpit.startDraftSandbox({
              draftId,
              directory: draftUi.draft?.directory ?? null,
            })
      )
        .then((result) => {
          if (draftUi.draftId !== draftId || !draftUi.sandboxOptIn) {
            return;
          }
          if (result.ok) {
            draftUi.sandboxError = null;
          } else {
            draftUi.sandboxError = result.error;
          }
          render();
        })
        .catch((error: unknown) => {
          console.error('[pocockpit] failed to retry a Draft Sandbox start:', error);
        });
    });
    extra.append(retry);
  }

  const actions = createElement('div', 'composer-actions');
  draftUi.hint = createElement(
    'span',
    'composer-hint',
    'Choose a Project directory and write a prompt to send.',
  );
  draftUi.sendButton = createButton('Send', 'btn btn-primary');
  draftUi.sendButton.disabled = draftUi.sending || !draftProjection.canSend;
  draftUi.sendButton.addEventListener('click', () => {
    void sendDraftFromUi();
  });
  actions.append(draftUi.hint, draftUi.sendButton);

  inner.append(head, dirSelect, composer, optIn);
  if (extra.childElementCount > 0) {
    inner.append(extra);
  }
  inner.append(actions);
  if (draftUi.error !== null) {
    const error = createElement('div', 'draft-error', draftUi.error);
    error.setAttribute('role', 'alert');
    inner.append(error);
  }
  const promptFocused = document.activeElement?.id === 'draft-prompt';
  const checkboxFocused = document.activeElement?.id === 'draft-sandbox-optin';
  draftPane.replaceChildren(inner);
  if (promptFocused) {
    draftUi.promptElement.focus();
    const end = draftUi.promptElement.value.length;
    draftUi.promptElement.setSelectionRange(end, end);
  } else if (checkboxFocused) {
    draftPane.querySelector<HTMLInputElement>('#draft-sandbox-optin')?.focus();
  }
  updateSlashMenu();
}

let rowFocusRestoredSessionId: string | null = null;

const renameEditor = createRenameEditor({
  sessionById: (sessionId) => catalog.sessions.find((session) => session.id === sessionId),
  renameSession: (sessionId, title) => window.pocockpit.renameSession(sessionId, title),
  onRowFocusRestored: (sessionId) => {
    rowFocusRestoredSessionId = sessionId;
  },
});

document.addEventListener('focusin', (event) => {
  if (rowFocusRestoredSessionId === null) {
    return;
  }
  const target = event.target instanceof HTMLElement ? event.target : null;
  const row = target?.closest<HTMLElement>('.session-row, .archived-row') ?? null;
  rowFocusRestoredSessionId = resolveRowFocusRestoreClaim(rowFocusRestoredSessionId, {
    sessionId: row?.dataset['sessionId'] ?? null,
    isSessionRow: row !== null,
  });
});

const contextMenu = createContextMenu({
  sessionById: (sessionId) => catalog.sessions.find((session) => session.id === sessionId),
  sandboxStart: (sessionId) => {
    const session = catalog.sessions.find((entry) => entry.id === sessionId);
    if (session === undefined) {
      return null;
    }
    const affordance = sessionSandboxAffordance(sandboxSnapshot, {
      id: session.id,
      running: session.running === true,
    });
    if (affordance.kind !== 'start') {
      return null;
    }
    return { enabled: affordance.enabled, reason: affordance.reason };
  },
  openSandboxes: (sessionId) => {
    openSandboxesForSession(sessionId);
  },
  startSandbox: (sessionId) => {
    startSandboxForSession(sessionId);
  },
  activate: (sessionId, archived) => {
    if (archived) {
      window.pocockpit.unarchiveSession(sessionId);
    } else {
      window.pocockpit.archiveSession(sessionId);
    }
  },
  rename: (sessionId) => {
    renameEditor.open(sessionId);
  },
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
    rowElement.setAttribute('role', 'listitem');
    rowElement.tabIndex = -1;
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
      contextMenu.open(row.id, event.clientX, event.clientY);
    });
    rowElement.append(info, unarchive);
    list.append(rowElement);
  }
  foot.append(list);
  return foot;
}

function renderQueuePanel(): void {
  if (draftUi.draft !== null) {
    queuePanel.hidden = true;
    queuedTray.hidden = true;
    queuedTray.replaceChildren();
    messageHint.textContent = '';
    return;
  }
  const focusedId = catalog.focusedSessionId;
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
    button.className = `rail-btn${project.selected ? ' selected' : ''}`;
    button.dataset['project'] = project.path;
    const projectState =
      project.attention === undefined ? '' : ` — ${attentionLabel(project.attention)}`;
    button.title = `${project.name} — ${project.path}${projectState}`;
    button.setAttribute(
      'aria-label',
      project.attention === undefined
        ? project.name
        : `${project.name} (${attentionLabel(project.attention)})`,
    );
    if (project.selected) {
      button.setAttribute('aria-current', 'true');
    }
    const initial = document.createElement('span');
    initial.className = 'rail-initial';
    initial.textContent = project.initial;
    button.append(initial);
    const railDotClass = projectAttentionDotClass(project.attention);
    if (railDotClass !== null) {
      const dot = document.createElement('span');
      dot.className = railDotClass;
      dot.setAttribute('aria-hidden', 'true');
      button.append(dot);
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
  const settings = document.createElement('button');
  settings.type = 'button';
  settings.className = 'rail-btn rail-settings';
  settings.id = SETTINGS_RAIL_BUTTON_ID;
  applySettingsTriggerState(settings, settingsDialog.isOpen());
  const gear = document.createElementNS(SVG_NS, 'svg');
  gear.setAttribute('viewBox', '0 0 16 16');
  gear.setAttribute('width', '16');
  gear.setAttribute('height', '16');
  gear.setAttribute('aria-hidden', 'true');
  gear.setAttribute('focusable', 'false');
  const gearBody = document.createElementNS(SVG_NS, 'path');
  gearBody.setAttribute(
    'd',
    'M6.9 1.6h2.2l.34 1.63 1.16.48 1.39-.91 1.55 1.55-.91 1.39.48 1.16 1.63.34v2.2l-1.63.34-.48 1.16.91 1.39-1.55 1.55-1.39-.91-1.16.48-.34 1.63H6.9l-.34-1.63-1.16-.48-1.39.91-1.55-1.55.91-1.39-.48-1.16-1.63-.34V6.9l1.63-.34.48-1.16-.91-1.39 1.55-1.55 1.39.91 1.16-.48z',
  );
  const gearHole = document.createElementNS(SVG_NS, 'circle');
  gearHole.setAttribute('cx', '7.99');
  gearHole.setAttribute('cy', '7.99');
  gearHole.setAttribute('r', '1.85');
  gear.append(gearBody, gearHole);
  settings.append(gear);
  settings.addEventListener('click', () => {
    settingsDialog.toggle();
  });
  foot.append(toggle, add, settings);
  nodes.push(foot);

  const activeElement = document.activeElement;
  const focusedRailId =
    activeElement instanceof HTMLElement &&
    rail.contains(activeElement) &&
    activeElement.id.length > 0
      ? activeElement.id
      : null;
  rail.replaceChildren(...nodes);
  if (focusedRailId !== null) {
    const replacement = document.getElementById(focusedRailId);
    if (replacement !== null && rail.contains(replacement)) {
      replacement.focus({ preventScroll: true });
    }
  }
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
  scroll.setAttribute('role', 'list');
  if (model.rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.textContent = model.emptyMessage;
    scroll.append(empty);
  }
  for (const row of model.rows) {
    const container = document.createElement('div');
    const classes = ['session-row'];
    if (row.focused) classes.push('focused');
    if (row.attention !== undefined) classes.push('attention');
    if (row.error !== undefined) classes.push('error');
    container.className = classes.join(' ');
    container.dataset['sessionId'] = row.id;
    container.setAttribute('role', 'listitem');
    const metaParts: string[] = [attentionLabel(row.attention)];
    if (row.queuedCount !== undefined) metaParts.push(`${String(row.queuedCount)} queued`);

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'session-row-main';
    const baseTitle = row.error !== undefined ? `${row.title} — ${row.error}` : row.title;
    main.title = `${baseTitle} — ${metaParts.join(' · ')}`;
    main.setAttribute('aria-label', `${row.title} (${metaParts.join(', ')})`);
    if (row.focused) {
      main.setAttribute('aria-current', 'true');
    }
    const glyph = document.createElement('span');
    glyph.className = 'row-glyph';
    const dot = document.createElement('span');
    dot.className = sessionAttentionDotClass(row.attention);
    dot.setAttribute('aria-hidden', 'true');
    glyph.append(dot);
    const body = document.createElement('span');
    body.className = 'row-main';
    const rowTitle = document.createElement('span');
    rowTitle.className = 'row-title';
    rowTitle.textContent = row.title;
    body.append(rowTitle);
    if (row.queuedCount !== undefined) {
      const meta = document.createElement('span');
      meta.className = 'row-meta';
      const queued = document.createElement('span');
      queued.className = 'queued-label';
      queued.textContent = `${String(row.queuedCount)} queued`;
      meta.append(queued);
      body.append(meta);
    }
    main.append(glyph, body);

    const affordance = sessionSandboxAffordance(sandboxSnapshot, {
      id: row.id,
      running: sessionRunning(row.id),
    });
    if (affordance.kind === 'chip') {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `session-row-chip session-chip-${affordance.row.state}`;
      chip.dataset['sandboxName'] = affordance.row.name;
      chip.textContent = affordance.chip;
      chip.title = `${affordance.chip} — open Sandboxes for ${row.title}`;
      chip.addEventListener('click', (event) => {
        event.stopPropagation();
        openSandboxesForSession(row.id);
      });
      container.append(main, chip);
    } else if (affordance.kind === 'start') {
      const start = document.createElement('button');
      start.type = 'button';
      start.className = 'session-row-start';
      start.textContent = 'Start Sandbox';
      start.dataset['action'] = 'start-sandbox';
      if (!affordance.enabled) {
        start.disabled = true;
        start.title = affordance.reason ?? '';
        start.setAttribute('aria-description', affordance.reason ?? '');
      } else {
        start.title = `Start a Sandbox for ${row.title}`;
      }
      start.addEventListener('click', (event) => {
        event.stopPropagation();
        if (affordance.enabled) {
          startSandboxForSession(row.id);
        }
      });
      container.append(main, start);
    } else {
      container.append(main);
    }
    container.addEventListener('click', () => {
      rowFocusRestoredSessionId = null;
      leaveDraftThen(() => {
        const projectPath = model.project?.path ?? null;
        view = { ...view, selectedProject: projectPath };
        window.pocockpit.focusSession(row.id);
        render();
      });
    });
    container.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      contextMenu.open(row.id, event.clientX, event.clientY);
    });
    scroll.append(container);
  }

  const parts: HTMLElement[] = [head, scroll];
  const archivedFoot = renderArchivedSection(projection);
  if (archivedFoot !== null) {
    parts.push(archivedFoot);
  }
  const activeRowId = focusedSessionRowId();
  sessionList.replaceChildren(...parts);
  if (activeRowId !== null) {
    focusSessionRow(activeRowId);
  }
}

function render(focusTerminal = true): void {
  const projection = projectSidebar(catalog.sessions, view, catalog.focusedSessionId);
  renderRail(projection);
  renderSessionList(projection);
  renderDraftPane(projection);
  renderQueuePanel();
  renderDiscardDialog();
  contextMenu.render();
  renameEditor.render();
  syncMainPane(focusTerminal);
}

function applyCatalog(snapshot: CatalogSnapshot): void {
  const focusChanged = snapshot.focusedSessionId !== catalog.focusedSessionId;
  if (focusChanged) {
    activeMainTab = pendingMainTab ?? 'terminal';
    artifactOpenError = null;
  }
  pendingMainTab = null;
  catalog = snapshot;
  view = { ...view, selectedProject: snapshot.selectedProject };
  contextMenu.close();
  render(focusChanged);
}

emptyNewSessionButton.addEventListener('click', openNewSessionDraft);

window.pocockpit.onCatalogChanged(applyCatalog);
void window.pocockpit.getCatalog().then(applyCatalog);
void window.pocockpit.getArtifactSnapshot().then(applyArtifactSnapshot);
window.pocockpit.onSandboxChanged(applySandboxSnapshot);
void window.pocockpit.getSandboxSnapshot().then(applySandboxSnapshot);

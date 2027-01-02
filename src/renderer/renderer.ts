import '@xterm/xterm/css/xterm.css';
import './style.css';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import appIconUrl from '../../assets/pocockpit.svg';
import { upsertArtifact } from '../shared/artifact';
import type { Artifact, ArtifactKind } from '../shared/artifact';
import type { ArtifactSnapshot } from '../shared/attachment-store';
import { EMPTY_CATALOG } from '../shared/bridge';
import { EMPTY_CONVERSATION_SNAPSHOT } from '../shared/conversation';
import type { ConversationSnapshot } from '../shared/conversation';
import type {
  CatalogSnapshot,
  QuestionnaireSnapshot,
  RetroSnapshot,
  RetroSubmitResult,
  SessionArtifact,
  SessionTerminalOutput,
  WindowState,
} from '../shared/bridge';
import {
  effectiveFocusedSessionId,
  mainPaneMode,
  mainTabForFocusChange,
  mainTabState,
  mainTabVisibility,
  resolveMainTab,
} from '../shared/main-tabs';
import { PROJECT_OVERVIEW_COPY_FLASH_MS, projectOverviewView } from '../shared/project-overview';
import { generateProjectBranchName } from '../shared/project-branch';
import type { ProjectReposSnapshot } from '../shared/project-repos';
import { moveToProjectCompatibility } from '../shared/project';
import type { ProjectRecord } from '../shared/project';
import type { MainPaneMode, MainTab } from '../shared/main-tabs';
import {
  FOOTPRINT_CLEANUP_FAILED_ERROR,
  FOOTPRINT_COPY_FEEDBACK_MS,
  FOOTPRINT_SCAN_FAILED_ERROR,
  footprintReduce,
  initialFootprintState,
} from '../shared/footprint';
import type { FootprintGroupId, FootprintItem, FootprintUiState } from '../shared/footprint';
import type { SettingsTabId } from '../shared/settings';
import { EMPTY_SPEECH_MODEL_STATUS, SPEECH_MODEL_ID, insertDictation } from '../shared/speech';
import type { SpeechModelStatus, SpeechVoiceState, SpeechVoiceStatus } from '../shared/speech';
import { EMPTY_SANDBOX_SNAPSHOT, sessionSandboxAffordance } from '../shared/sandbox';
import type { SandboxSnapshot } from '../shared/sandbox';
import { createQuestionnaireDraft, draftSubmission } from '../shared/questionnaire';
import type {
  PendingQuestionnaire,
  QuestionnaireDraft,
  QuestionnaireRecord,
} from '../shared/questionnaire';
import { retroHandoffResumePrompt } from '../shared/retro-handoff';
import { createRetroDraft } from '../shared/retro';
import type { PendingRetro, RetroDraft, RetroRecord } from '../shared/retro';
import type { SandboxTerminateRequest } from '../shared/bridge';
import { SHIFT_ENTER_SEQUENCE, messageHintFor, queueEntries } from '../shared/queue';
import type { QueueKind } from '../shared/queue';
import {
  canSendDraft,
  draftForNewSession,
  draftForTargetProjectWithPrompt,
  projectDraft,
  setDraftPrompt,
  setDraftTargetProject,
  setDraftWorkingDirectory,
  shouldConfirmDiscard,
} from '../shared/draft';
import type { DraftProjection, DraftState } from '../shared/draft';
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
  archivedProjectEntries,
  attentionLabel,
  projectAttentionDotClass,
  projectSidebar,
  selectProjectInSidebar,
  sessionAttentionDotClass,
  toggleArchivedSection,
} from '../shared/sidebar';
import type {
  ArchivedProjectEntry,
  SidebarProjection,
  SidebarSessionRow,
  SidebarViewState,
} from '../shared/sidebar';
import { cssVariablesFor, paletteFor } from '../shared/theme';
import type { ThemeMode } from '../shared/theme';
import { createContextMenu } from './context-menu';
import { resolveRowFocusRestoreClaim, shouldAutoFocusTerminal } from './focus';
import { countProjectSessions, projectDestinationName } from './project-actions';
import {
  PROJECT_RENAME_FAILED_ERROR,
  projectNameCounterLabel,
  projectNameCounterOver,
  resolveProjectRenameSubmission,
  validateProjectNameDraft,
} from './project-editor';
import { createProjectOverviewPane } from './project-overview';
import {
  NEW_PROJECT_CREATE_FAILED_ERROR,
  applyNewProjectCreateFailure,
  applyProjectDirectoryInspection,
  newProjectDraft as createNewProjectDraft,
  setNewProjectBranch,
  setNewProjectName,
  setNewProjectNote,
  setNewProjectSaving,
  validateNewProjectSubmission,
} from './new-project';
import { renderNewProjectPane } from './new-project-dom';
import type { NewProjectDraft } from './new-project';
import { createRenameEditor } from './rename-editor';
import { createSandboxesPane } from './sandboxes';
import {
  INITIAL_FEEDBACK_SECTIONS_STATE,
  INITIAL_FEEDBACK_SELECTION_STATE,
  buildFeedbackSections,
  initialFeedbackSections,
  openFeedbackSection,
  selectFeedbackEntry,
  toggleFeedbackSection,
  updateFeedbackSections,
  updateFeedbackSelection,
} from './feedback-model';
import type { FeedbackSectionsState, FeedbackSelectionState } from './feedback-model';
import { buildQuestionnaireEntries } from './questionnaire-model';
import { RETRO_COPY, buildRetroEntries, canOpenFixingDraftSession } from './retro-model';
import { renderQuestionsPane } from './questions';
import type { QuestionnairePaneActions, QuestionnairePaneModel } from './questions';
import {
  createSlashMenuElement,
  renderConversationPane,
  renderSlashMenuContent,
  updateConversationComposer,
} from './conversation';
import type { ConversationPaneActions } from './conversation';
import {
  acceptConversationSlashCommand,
  buildConversationViewModel,
  conversationSlashMenuFor,
  resolveConversationSendPrompt,
} from './conversation-model';
import type {
  ConversationCardAction,
  ConversationSendAction,
  ConversationSlashMenuModel,
  ConversationViewModel,
} from './conversation-model';
import {
  SETTINGS_RAIL_BUTTON_ID,
  applySettingsTriggerState,
  renderSettingsPage,
} from './settings-page';
import { resizeComposerPrompt } from './composer-prompt';
import {
  composerVoiceProjection,
  resolveDictationCaret,
  shouldCancelVoiceOnLeave,
} from './speech-projection';
import {
  SVG_NS,
  createButton,
  createElement,
  focusSessionRow,
  focusedSessionRowId,
  getButton,
  getElement,
  wrapIndex,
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
const sessionHeader = getElement('session-header');
const idlePane = getElement('idle-pane');
const draftPane = getElement('draft-pane');
const archivePane = getElement('archive-pane');
const confirmRoot = getElement('confirm-root');
const overlayRoot = getElement('overlay-root');
const toastRoot = getElement('toast-root');
const settingsPane = getElement('settings-pane');
const errorBanner = getElement('session-error');
const errorMessage = getElement('session-error-message');
const terminalViewsElement = getElement('terminal-views');
const mainTabs = getElement('main-tabs');
const terminalTab = getButton('tab-terminal');
const conversationTab = getButton('tab-conversation');
const conversationPane = getElement('conversation-pane');
const artifactsTab = getButton('tab-artifacts');
const artifactCount = getElement('artifact-count');
const artifactsPane = getElement('artifacts-pane');
const questionsTab = getButton('tab-questions');
const questionnaireCount = getElement('questionnaire-count');
const questionsPane = getElement('questions-pane');
const sandboxesTab = getButton('tab-sandboxes');
const sandboxCount = getElement('sandbox-count');
const sandboxesPane = getElement('sandboxes-pane');
const sandboxesPaneView = createSandboxesPane(sandboxesPane);
const terminalWaiting = getElement('terminal-waiting');
const terminalWaitingText = getElement('terminal-waiting-text');
const terminalPausedPrompt = getElement('terminal-paused-prompt');
const openQuestionsButton = getButton('open-questions');
const projectTab = getButton('tab-project');
const projectPane = getElement('project-pane');
const newProjectPane = getElement('new-project-pane');
const projectOverviewPane = createProjectOverviewPane(projectPane, {
  save: (projectId, notes) => window.pocockpit.saveProjectNote(projectId, notes),
});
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
const sessionQuestionnaires = new Map<string, readonly QuestionnaireRecord[]>();
const questionnaireDrafts = new Map<string, QuestionnaireDraft>();
const questionnaireSnapshotRequested = new Set<string>();
const sessionConversations = new Map<string, ConversationSnapshot>();
const conversationSnapshotRequested = new Set<string>();
const sessionRetros = new Map<string, readonly RetroRecord[]>();
const retroDrafts = new Map<string, RetroDraft>();
const retroSubmitErrors = new Map<string, string>();
const retroSnapshotRequested = new Set<string>();
let feedbackSelection: FeedbackSelectionState = INITIAL_FEEDBACK_SELECTION_STATE;
let feedbackSectionsSessionId: string | null = null;
let feedbackSections: FeedbackSectionsState = INITIAL_FEEDBACK_SECTIONS_STATE;
let activeMainTab: MainTab = 'conversation';
let artifactOpenError: string | null = null;
let sandboxSnapshot: SandboxSnapshot = EMPTY_SANDBOX_SNAPSHOT;
let sandboxStartError: { readonly sessionId: string; readonly error: string } | null = null;
let pendingMainTab: MainTab | null = null;
const CONVERSATION_STEERING_CHIP_MS = 4000;
interface ConversationUiState {
  composerSessionId: string | null;
  composerDraft: string;
  menuIndex: number;
  menuDismissedFor: string | null;
  commands: readonly DraftCommand[];
  commandsStatus: 'idle' | 'loading' | 'ready';
  commandsDirectory: string | null;
  steeringSessionId: string | null;
  steeringTimer: number | null;
  sending: boolean;
}
const conversationUi: ConversationUiState = {
  composerSessionId: null,
  composerDraft: '',
  menuIndex: 0,
  menuDismissedFor: null,
  commands: [],
  commandsStatus: 'idle',
  commandsDirectory: null,
  steeringSessionId: null,
  steeringTimer: null,
  sending: false,
};
let newProjectPage: NewProjectDraft | null = null;
let settingsPageOpen = false;
let footprintState: FootprintUiState = initialFootprintState();
let speechModelStatus: SpeechModelStatus = EMPTY_SPEECH_MODEL_STATUS;
let footprintScanInFlight = false;
let footprintCleanupInFlight = false;
let footprintCopyTimer: number | null = null;
let overviewProjectOverride: string | null = null;
let overviewVisibleProjectId: string | null = null;
let copiedBranchProjectId: string | null = null;
let copiedBranchTimer: number | null = null;
let overviewCatalogSignature = '';
const projectRepos = new Map<string, ProjectReposSnapshot>();
const projectReposRequested = new Set<string>();
interface RenderedArtifacts {
  readonly error: string | null;
  readonly artifacts: readonly Artifact[];
}
let renderedArtifacts: RenderedArtifacts | null = null;
let currentTheme: ThemeMode = 'dark';
let catalog: CatalogSnapshot = EMPTY_CATALOG;
let catalogLoaded = false;
let view: SidebarViewState = {
  selectedProjectId: null,
  archivedExpanded: false,
};
const archivedExpandedByGroup = new Map<string, boolean>();

type ArchiveView =
  { readonly kind: 'overview' } | { readonly kind: 'project'; readonly projectId: string };
let archiveView: ArchiveView | null = null;

interface ProjectEditorState {
  readonly projectId: string;
  readonly origin: 'rail' | 'header' | 'draft';
  readonly x?: number;
  readonly y?: number;
  value: string;
  error: string | null;
  failed: boolean;
  saving: boolean;
}

let projectEditor: ProjectEditorState | null = null;

interface ProjectMenuState {
  readonly projectId: string;
  readonly origin: 'rail' | 'header';
  readonly x: number;
  readonly y: number;
}

let projectMenu: ProjectMenuState | null = null;
let draftProjectMenuOpen = false;
let dirChooserOpen = false;
let deleteConfirm: { readonly projectId: string; readonly returnFocusSelector: string } | null =
  null;
let toastState: { readonly id: number; readonly message: string } | null = null;
let toastTimer: number | null = null;
let toastSequence = 0;
let pendingFocusSelector: { readonly selector: string; readonly select: boolean } | null = null;

function focusAfterRender(selector: string, select = false): void {
  pendingFocusSelector = { selector, select };
}

function applyPendingFocus(): void {
  const pending = pendingFocusSelector;
  if (pending === null) {
    return;
  }
  pendingFocusSelector = null;
  const target = document.querySelector<HTMLElement>(pending.selector);
  if (target === null) {
    return;
  }
  target.focus({ preventScroll: true });
  if (pending.select && target instanceof HTMLInputElement) {
    target.select();
  }
}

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
  micButton: HTMLButtonElement | null;
  hint: HTMLElement | null;
  promptElement: HTMLTextAreaElement | null;
  menuElement: HTMLElement | null;
  voiceState: SpeechVoiceState;
  voicePending: boolean;
  voiceCaret: number | null;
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
  readonly workingDirectory: string | null;
  readonly targetProjectId: string | null;
  readonly targetLabel: string;
  readonly locked: boolean;
  readonly error: string | null;
  readonly sending: boolean;
  readonly sandboxChecked: boolean;
  readonly sandboxBlocked: boolean;
  readonly sandboxReasonLine: string | null;
  readonly sandboxFailureLine: string | null;
  readonly sandboxTone: string | null;
  readonly sandboxStatusLine: string | null;
  readonly sandboxBuildingLine: string | null;
  readonly sandboxRetry: boolean;
  readonly voiceState: SpeechVoiceState;
  readonly micVisible: boolean;
}

function sameDraftRender(previous: DraftRenderSnapshot | null, next: DraftRenderSnapshot): boolean {
  if (previous === null) {
    return false;
  }
  return (
    previous.workingDirectory === next.workingDirectory &&
    previous.targetProjectId === next.targetProjectId &&
    previous.targetLabel === next.targetLabel &&
    previous.locked === next.locked &&
    previous.error === next.error &&
    previous.sending === next.sending &&
    previous.sandboxChecked === next.sandboxChecked &&
    previous.sandboxBlocked === next.sandboxBlocked &&
    previous.sandboxReasonLine === next.sandboxReasonLine &&
    previous.sandboxFailureLine === next.sandboxFailureLine &&
    previous.sandboxTone === next.sandboxTone &&
    previous.sandboxStatusLine === next.sandboxStatusLine &&
    previous.sandboxBuildingLine === next.sandboxBuildingLine &&
    previous.sandboxRetry === next.sandboxRetry &&
    previous.voiceState === next.voiceState &&
    previous.micVisible === next.micVisible
  );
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
  micButton: null,
  hint: null,
  promptElement: null,
  menuElement: null,
  voiceState: 'idle',
  voicePending: false,
  voiceCaret: null,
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

async function pasteClipboard(sessionId: string, terminal: Terminal): Promise<void> {
  if (sessionHasPendingQuestionnaire(sessionId)) {
    return;
  }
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
    if (sessionHasPendingQuestionnaire(sessionId)) {
      return;
    }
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
    if (sessionHasPendingQuestionnaire(sessionId)) {
      return;
    }
    void pasteClipboard(sessionId, terminal);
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

function switchMainTab(tab: MainTab): void {
  void projectOverviewPane.flushPending();
  archiveView = null;
  settingsPageOpen = false;
  activeMainTab = tab;
}

projectTab.addEventListener('click', () => {
  switchMainTab('project');
  render();
});

terminalTab.addEventListener('click', () => {
  switchMainTab('terminal');
  render();
});

conversationTab.addEventListener('click', () => {
  switchMainTab('conversation');
  render();
});

artifactsTab.addEventListener('click', () => {
  switchMainTab('artifacts');
  artifactOpenError = null;
  render();
});

questionsTab.addEventListener('click', () => {
  switchMainTab('questions');
  render();
});

sandboxesTab.addEventListener('click', () => {
  switchMainTab('sandboxes');
  render(false);
});

function selectPendingQuestionnaireForFocusedSession(): void {
  const session = catalog.sessions.find((entry) => entry.id === catalog.focusedSessionId);
  const pending = session?.pendingQuestionnaire;
  if (pending === undefined) {
    return;
  }
  if (feedbackSectionsSessionId !== catalog.focusedSessionId) {
    feedbackSectionsSessionId = catalog.focusedSessionId;
    feedbackSections = INITIAL_FEEDBACK_SECTIONS_STATE;
    feedbackSelection = INITIAL_FEEDBACK_SELECTION_STATE;
  }
  feedbackSelection = selectFeedbackEntry(feedbackSelection, {
    section: 'questionnaires',
    id: pending.id,
  });
  feedbackSections = openFeedbackSection(feedbackSections, 'questionnaires');
}

openQuestionsButton.addEventListener('click', () => {
  selectPendingQuestionnaireForFocusedSession();
  switchMainTab('questions');
  render();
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
    if (settingsPageOpen) {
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
    } else if (!sessionHasPendingQuestionnaire(terminalView.sessionId)) {
      void pasteClipboard(terminalView.sessionId, terminalView.terminal);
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
    if (sessionHasPendingQuestionnaire(sessionId)) {
      return;
    }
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

function hideQuestionsPane(): void {
  questionsPane.hidden = true;
  questionsPane.replaceChildren();
}

function hideConversationPane(): void {
  conversationPane.hidden = true;
  conversationPane.replaceChildren();
}

function hideTerminalWaiting(): void {
  terminalWaiting.hidden = true;
  terminalWaitingText.textContent = '';
}

function syncTerminalWaiting(
  pending: PendingQuestionnaire | null,
  workingDirectory: string | null,
): void {
  if (pending === null) {
    hideTerminalWaiting();
    return;
  }
  terminalWaiting.hidden = false;
  terminalWaitingText.textContent = `Waiting for your answers — ${String(pending.questions.length)} questions pending in the Feedback Tab.`;
  terminalPausedPrompt.textContent = `${workingDirectory ?? ''} $`;
}

function sessionHasPendingQuestionnaire(sessionId: string): boolean {
  const session = catalog.sessions.find((entry) => entry.id === sessionId);
  return session?.pendingQuestionnaire !== undefined;
}

function questionnaireDraftFor(pending: PendingQuestionnaire): QuestionnaireDraft {
  const existing = questionnaireDrafts.get(pending.id);
  if (existing !== undefined) {
    if (existing.answers.length === pending.questions.length) {
      return existing;
    }
  }
  const draft = createQuestionnaireDraft(pending);
  questionnaireDrafts.set(pending.id, draft);
  return draft;
}

function ensureQuestionnaireSnapshot(sessionId: string | null): void {
  if (sessionId === null || questionnaireSnapshotRequested.has(sessionId)) {
    return;
  }
  questionnaireSnapshotRequested.add(sessionId);
  const request = window.pocockpit.getQuestionnaireSnapshot(sessionId);
  void request.then(applyQuestionnaireSnapshot).catch((error: unknown) => {
    // Drop the dedupe marker so a later focus or render can retry the snapshot.
    questionnaireSnapshotRequested.delete(sessionId);
    console.error('[pocockpit] failed to load Questionnaire history:', error);
  });
}

function applyQuestionnaireSnapshot(snapshot: QuestionnaireSnapshot): void {
  sessionQuestionnaires.set(snapshot.sessionId, snapshot.records);
  for (const record of snapshot.records) {
    if (record.status !== 'Pending') {
      questionnaireDrafts.delete(record.id);
    }
  }
  if (snapshot.sessionId === catalog.focusedSessionId) {
    render(false);
  }
}

function retroDraftFor(pending: PendingRetro): RetroDraft {
  const existing = retroDrafts.get(pending.id);
  if (existing !== undefined) {
    if (existing.fixes.length === pending.items.length) {
      return existing;
    }
  }
  const draft = createRetroDraft(pending);
  retroDrafts.set(pending.id, draft);
  return draft;
}

function ensureRetroSnapshot(sessionId: string | null): void {
  if (sessionId === null || retroSnapshotRequested.has(sessionId)) {
    return;
  }
  retroSnapshotRequested.add(sessionId);
  const request = window.pocockpit.getRetroSnapshot(sessionId);
  void request.then(applyRetroSnapshot).catch((error: unknown) => {
    retroSnapshotRequested.delete(sessionId);
    console.error('[pocockpit] failed to load Retro history:', error);
  });
}

function applyRetroSnapshot(snapshot: RetroSnapshot): void {
  sessionRetros.set(snapshot.sessionId, snapshot.records);
  for (const record of snapshot.records) {
    if (record.status !== 'Pending') {
      retroDrafts.delete(record.id);
      retroSubmitErrors.delete(record.id);
    }
  }
  if (snapshot.sessionId === catalog.focusedSessionId) {
    render(false);
  }
}

function pruneResolvedRetroDrafts(snapshot: CatalogSnapshot): void {
  const pendingIds = new Set<string>();
  for (const session of snapshot.sessions) {
    const pending = session.pendingRetro;
    if (pending !== undefined) {
      pendingIds.add(pending.id);
    }
  }
  for (const id of [...retroDrafts.keys()]) {
    if (!pendingIds.has(id)) {
      retroDrafts.delete(id);
    }
  }
  for (const id of [...retroSubmitErrors.keys()]) {
    if (!pendingIds.has(id)) {
      retroSubmitErrors.delete(id);
    }
  }
}

async function dismissPendingRetro(sessionId: string, pending: PendingRetro): Promise<void> {
  let accepted = false;
  try {
    accepted = await window.pocockpit.dismissRetro(sessionId, pending.id);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to dismiss the Retro:', error);
  }
  if (!accepted) {
    return;
  }
  retroDrafts.delete(pending.id);
  showToast('Retro dismissed');
  render(false);
}

async function redoPendingRetro(sessionId: string, pending: PendingRetro): Promise<void> {
  const draft = retroDraftFor(pending);
  let accepted = false;
  try {
    accepted = await window.pocockpit.redoRetro(
      sessionId,
      pending.id,
      draft.fixes,
      draft.remarks,
      draft.additions,
    );
  } catch (error: unknown) {
    console.error('[pocockpit] failed to send the Retro back for redo:', error);
  }
  if (!accepted) {
    return;
  }
  retroDrafts.delete(pending.id);
  showToast('Retro sent back for redo');
  render(false);
}

async function submitPendingRetro(sessionId: string, pending: PendingRetro): Promise<void> {
  const draft = retroDraftFor(pending);
  retroSubmitErrors.delete(pending.id);
  let result: RetroSubmitResult = { ok: false, error: RETRO_COPY.submitUnavailable };
  try {
    result = await window.pocockpit.submitRetro(sessionId, pending.id, draft.fixes, draft.remarks);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to submit the Retro:', error);
  }
  if (!result.ok) {
    retroSubmitErrors.set(pending.id, result.error);
    render(false);
    return;
  }
  retroDrafts.delete(pending.id);
  retroSubmitErrors.delete(pending.id);
  showToast('Retro submitted');
  activeMainTab = 'terminal';
  render(true);
}

function pruneResolvedQuestionnaireDrafts(snapshot: CatalogSnapshot): void {
  const pendingIds = new Set<string>();
  for (const session of snapshot.sessions) {
    const pending = session.pendingQuestionnaire;
    if (pending !== undefined) {
      pendingIds.add(pending.id);
    }
  }
  for (const id of [...questionnaireDrafts.keys()]) {
    if (!pendingIds.has(id)) {
      questionnaireDrafts.delete(id);
    }
  }
}

async function submitPendingQuestionnaire(
  sessionId: string,
  pending: PendingQuestionnaire,
): Promise<void> {
  const draft = questionnaireDraftFor(pending);
  const submission = draftSubmission(draft);
  let accepted = false;
  try {
    accepted = await window.pocockpit.submitQuestionnaire(
      sessionId,
      pending.id,
      submission.answers,
      submission.remarks,
    );
  } catch (error: unknown) {
    console.error('[pocockpit] failed to submit the Questionnaire:', error);
  }
  if (!accepted) {
    return;
  }
  questionnaireDrafts.delete(pending.id);
  showToast('Questionnaire submitted');
  render(true);
}

async function dismissPendingQuestionnaire(
  sessionId: string,
  pending: PendingQuestionnaire,
): Promise<void> {
  let accepted = false;
  try {
    accepted = await window.pocockpit.dismissQuestionnaire(sessionId, pending.id);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to dismiss the Questionnaire:', error);
  }
  if (!accepted) {
    return;
  }
  questionnaireDrafts.delete(pending.id);
  showToast('Questionnaire dismissed');
  render(true);
}

function renderQuestionsPaneForFocused(
  focusedId: string,
  pending: PendingQuestionnaire | null,
  records: readonly QuestionnaireRecord[],
  retroPending: PendingRetro | null,
  retroRecords: readonly RetroRecord[],
): void {
  questionsPane.hidden = false;
  const entries = buildQuestionnaireEntries(pending, records);
  const retroEntries = buildRetroEntries(retroPending, retroRecords);
  const resetFeedbackSession = feedbackSectionsSessionId !== focusedId;
  if (resetFeedbackSession) {
    feedbackSectionsSessionId = focusedId;
    feedbackSelection = INITIAL_FEEDBACK_SELECTION_STATE;
  }
  const previousSelected = feedbackSelection.selected;
  feedbackSelection = updateFeedbackSelection(
    { questionnaires: entries, retros: retroEntries },
    feedbackSelection,
  );
  const sectionInput = {
    questionnaireEntries: entries,
    retroCount: retroEntries.length,
    pendingRetroId: retroPending?.id ?? null,
  };
  if (resetFeedbackSession) {
    feedbackSections = initialFeedbackSections(sectionInput, feedbackSelection.selected);
  } else {
    feedbackSections = updateFeedbackSections(sectionInput, feedbackSections);
    const selected = feedbackSelection.selected;
    if (feedbackSections.expanded.length === 0 && selected !== null) {
      const selectionChanged =
        previousSelected?.section !== selected.section || previousSelected.id !== selected.id;
      if (selectionChanged) {
        feedbackSections = openFeedbackSection(feedbackSections, selected.section);
      }
    }
  }
  const sections = buildFeedbackSections(sectionInput, feedbackSections);
  const selectEntry = (section: 'questionnaires' | 'retros', id: string): void => {
    feedbackSelection = selectFeedbackEntry(feedbackSelection, { section, id });
    feedbackSections = openFeedbackSection(feedbackSections, section);
    render(false);
  };
  const actions: QuestionnairePaneActions = {
    select: (id: string): void => {
      selectEntry('questionnaires', id);
    },
    toggleSection: (sectionId): void => {
      feedbackSections = toggleFeedbackSection(feedbackSections, sectionId);
      render(false);
    },
    draftFor: questionnaireDraftFor,
    storeDraft: (entry: PendingQuestionnaire, draft: QuestionnaireDraft): void => {
      questionnaireDrafts.set(entry.id, draft);
    },
    submit: (entry: PendingQuestionnaire): void => {
      void submitPendingQuestionnaire(focusedId, entry);
    },
    dismiss: (entry: PendingQuestionnaire): void => {
      void dismissPendingQuestionnaire(focusedId, entry);
    },
    selectRetro: (id: string): void => {
      selectEntry('retros', id);
    },
    retroDraftFor,
    storeRetroDraft: (entry: PendingRetro, draft: RetroDraft): void => {
      retroDrafts.set(entry.id, draft);
      retroSubmitErrors.delete(entry.id);
    },
    dismissRetro: (entry: PendingRetro): void => {
      void dismissPendingRetro(focusedId, entry);
    },
    redoRetro: (entry: PendingRetro): void => {
      void redoPendingRetro(focusedId, entry);
    },
    submitRetro: (entry: PendingRetro): void => {
      void submitPendingRetro(focusedId, entry);
    },
    openFixingDraft: (record: RetroRecord): void => {
      openRetroFixingDraft(focusedId, record);
    },
  };
  const model: QuestionnairePaneModel = {
    pending,
    records,
    sections,
    selected: feedbackSelection.selected,
    retroPending,
    retroRecords,
    retroSubmitError:
      retroPending === null ? null : (retroSubmitErrors.get(retroPending.id) ?? null),
    actions,
  };
  renderQuestionsPane(questionsPane, model);
}

function resetConversationComposerState(): void {
  conversationUi.composerSessionId = null;
  conversationUi.composerDraft = '';
  conversationUi.menuIndex = 0;
  conversationUi.menuDismissedFor = null;
  if (conversationUi.steeringTimer !== null) {
    window.clearTimeout(conversationUi.steeringTimer);
    conversationUi.steeringTimer = null;
  }
  conversationUi.steeringSessionId = null;
  conversationUi.sending = false;
}

function conversationComposerDraftFor(sessionId: string): string {
  if (conversationUi.composerSessionId !== sessionId) {
    conversationUi.composerSessionId = sessionId;
    conversationUi.composerDraft = '';
    conversationUi.menuIndex = 0;
    conversationUi.menuDismissedFor = null;
  }
  return conversationUi.composerDraft;
}

function ensureConversationSnapshot(sessionId: string | null): void {
  if (sessionId === null || conversationSnapshotRequested.has(sessionId)) {
    return;
  }
  conversationSnapshotRequested.add(sessionId);
  const request = window.pocockpit.getConversationSnapshot(sessionId);
  void request.then(applyConversationSnapshot).catch((error: unknown) => {
    // Drop the dedupe marker so a later focus or render can retry the snapshot.
    conversationSnapshotRequested.delete(sessionId);
    console.error('[pocockpit] failed to load Conversation:', error);
  });
}

function applyConversationSnapshot(snapshot: ConversationSnapshot): void {
  if (snapshot.sessionId.length === 0) {
    return;
  }
  sessionConversations.set(snapshot.sessionId, snapshot);
  if (snapshot.sessionId === catalog.focusedSessionId) {
    render(false);
  }
}

function currentConversationSlashMenu(prompt: string): ConversationSlashMenuModel | null {
  return conversationSlashMenuFor({
    prompt,
    commands: conversationUi.commands,
    loading: conversationUi.commandsStatus === 'loading',
    dismissedFor: conversationUi.menuDismissedFor,
    selectedIndex: conversationUi.menuIndex,
  });
}

function ensureConversationCommands(sessionId: string): void {
  const session = catalog.sessions.find((entry) => entry.id === sessionId);
  const directory = session?.workingDirectory ?? null;
  if (directory === null) {
    return;
  }
  if (
    conversationUi.commandsDirectory === directory &&
    (conversationUi.commandsStatus === 'ready' || conversationUi.commandsStatus === 'loading')
  ) {
    return;
  }
  conversationUi.commandsDirectory = directory;
  conversationUi.commandsStatus = 'loading';
  conversationUi.commands = [];
  void window.pocockpit
    .prepareDraft(directory, null)
    .then((commands) => {
      if (conversationUi.commandsDirectory !== directory) {
        return;
      }
      conversationUi.commands = commands;
      conversationUi.commandsStatus = 'ready';
      if (focusedSessionId() !== null) {
        render(false);
      }
    })
    .catch((error: unknown) => {
      if (conversationUi.commandsDirectory === directory) {
        conversationUi.commands = [];
        conversationUi.commandsStatus = 'idle';
        conversationUi.commandsDirectory = null;
      }
      console.error('[pocockpit] failed to load Conversation composer commands:', error);
    });
}

function focusConversationComposer(moveCaretToEnd: boolean): void {
  const prompt = conversationPane.querySelector<HTMLTextAreaElement>('#conversation-prompt');
  if (prompt === null) {
    return;
  }
  prompt.focus({ preventScroll: true });
  if (moveCaretToEnd) {
    const end = prompt.value.length;
    prompt.setSelectionRange(end, end);
  }
}

function conversationComposerMode(sessionId: string): 'send' | 'queue' {
  const session = catalog.sessions.find((entry) => entry.id === sessionId);
  const snapshot = sessionConversations.get(sessionId);
  const working = session?.generating === true || snapshot?.working === true;
  return working ? 'queue' : 'send';
}

function conversationPromptForSend(prompt: string): string {
  return resolveConversationSendPrompt({
    prompt,
    commands: conversationUi.commands,
    loading: conversationUi.commandsStatus === 'loading',
    dismissed: conversationUi.menuDismissedFor === prompt,
    selectedIndex: conversationUi.menuIndex,
  });
}

function handleConversationComposerInput(value: string): void {
  const sessionId = focusedSessionId();
  if (sessionId === null) {
    return;
  }
  conversationUi.composerSessionId = sessionId;
  conversationUi.composerDraft = value;
  conversationUi.menuIndex = 0;
  conversationUi.menuDismissedFor = null;
  if (detectSlashCommandQuery(value) !== null) {
    ensureConversationCommands(sessionId);
  }
  patchConversationComposerForFocused();
}

function acceptConversationSlashCompletion(command: DraftCommand): void {
  const sessionId = focusedSessionId();
  if (sessionId === null) {
    return;
  }
  conversationUi.composerDraft = acceptConversationSlashCommand(
    conversationComposerDraftFor(sessionId),
    command,
  );
  conversationUi.menuIndex = 0;
  conversationUi.menuDismissedFor = null;
  render(false);
  focusConversationComposer(true);
}

function handleConversationSlashMenuKey(event: KeyboardEvent): boolean {
  const sessionId = focusedSessionId();
  if (sessionId === null) {
    return false;
  }
  const prompt = conversationComposerDraftFor(sessionId);
  const menu = currentConversationSlashMenu(prompt);
  if (menu === null) {
    return false;
  }
  if (event.key === 'Escape') {
    if (!menu.visible) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    conversationUi.menuDismissedFor = prompt;
    render(false);
    focusConversationComposer(false);
    return true;
  }
  if (!menu.visible) {
    return false;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (menu.loading || menu.matches.length === 0) {
      return false;
    }
    event.preventDefault();
    const length = menu.matches.length;
    const current = Math.min(Math.max(conversationUi.menuIndex, 0), length - 1);
    conversationUi.menuIndex =
      event.key === 'ArrowDown' ? (current + 1) % length : (current - 1 + length) % length;
    render(false);
    focusConversationComposer(false);
    return true;
  }
  if (event.key === 'Tab') {
    if (menu.loading || menu.matches.length === 0) {
      return false;
    }
    event.preventDefault();
    const selected = menu.matches[menu.selectedIndex];
    if (selected !== undefined) {
      acceptConversationSlashCompletion(selected);
    }
    return true;
  }
  if (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey
  ) {
    if (menu.loading || menu.matches.length === 0) {
      return false;
    }
    event.preventDefault();
    const selected = menu.matches[menu.selectedIndex];
    if (selected === undefined) {
      return false;
    }
    conversationUi.composerDraft = acceptConversationSlashCommand(prompt, selected);
    conversationUi.menuIndex = 0;
    conversationUi.menuDismissedFor = null;
    void performConversationSend(conversationUi.composerDraft, conversationComposerMode(sessionId));
    return true;
  }
  return false;
}

async function performConversationSend(text: string, mode: ConversationSendAction): Promise<void> {
  const sessionId = catalog.focusedSessionId;
  if (sessionId === null) {
    return;
  }
  const session = catalog.sessions.find((entry) => entry.id === sessionId);
  if (session?.pendingQuestionnaire !== undefined) {
    return;
  }
  const resolved = conversationPromptForSend(text).trim();
  if (resolved.length === 0 || conversationUi.sending) {
    return;
  }
  conversationUi.sending = true;
  let accepted = false;
  try {
    accepted = await window.pocockpit.sendConversationMessage(sessionId, resolved, mode);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to send the Conversation message:', error);
    return;
  } finally {
    conversationUi.sending = false;
  }
  if (!accepted) {
    return;
  }
  if (conversationUi.composerSessionId === sessionId) {
    conversationUi.composerDraft = '';
    conversationUi.menuIndex = 0;
    conversationUi.menuDismissedFor = null;
  }
  if (conversationUi.steeringTimer !== null) {
    window.clearTimeout(conversationUi.steeringTimer);
    conversationUi.steeringTimer = null;
  }
  if (mode === 'steer') {
    conversationUi.steeringSessionId = sessionId;
    conversationUi.steeringTimer = window.setTimeout(() => {
      conversationUi.steeringSessionId = null;
      conversationUi.steeringTimer = null;
      render(false);
    }, CONVERSATION_STEERING_CHIP_MS);
  } else {
    conversationUi.steeringSessionId = null;
  }
  render(false);
  focusConversationComposer(true);
}

function openQuestionsFromConversation(action: ConversationCardAction): void {
  selectPendingQuestionnaireForFocusedSession();
  const focused = catalog.focusedSessionId;
  const pendingId = catalog.sessions.find((entry) => entry.id === focused)?.pendingQuestionnaire
    ?.id;
  if (action.questionnaireId !== undefined && action.questionnaireId !== pendingId) {
    if (feedbackSectionsSessionId !== focused) {
      feedbackSectionsSessionId = focused;
      feedbackSections = INITIAL_FEEDBACK_SECTIONS_STATE;
      feedbackSelection = INITIAL_FEEDBACK_SELECTION_STATE;
    }
    feedbackSelection = selectFeedbackEntry(feedbackSelection, {
      section: 'questionnaires',
      id: action.questionnaireId,
    });
    feedbackSections = openFeedbackSection(feedbackSections, 'questionnaires');
  }
  switchMainTab('questions');
  render();
}

function conversationPaneActions(): ConversationPaneActions {
  return {
    onCardAction: openQuestionsFromConversation,
    onSend: (text: string, mode: ConversationSendAction): void => {
      void performConversationSend(text, mode);
    },
    onRemoveQueued: (kind: QueueKind, index: number, text: string): void => {
      if (catalog.focusedSessionId !== null) {
        window.pocockpit.removeQueuedMessage(catalog.focusedSessionId, kind, index, text);
      }
    },
    onComposerInput: handleConversationComposerInput,
    onSlashMenuKey: handleConversationSlashMenuKey,
    onAcceptSlash: acceptConversationSlashCompletion,
  };
}

function conversationViewForFocused(sessionId: string): ConversationViewModel {
  const session = catalog.sessions.find((entry) => entry.id === sessionId);
  const snapshot = sessionConversations.get(sessionId) ?? {
    ...EMPTY_CONVERSATION_SNAPSHOT,
    sessionId,
  };
  const prompt = conversationComposerDraftFor(sessionId);
  return buildConversationViewModel({
    snapshot,
    generating: session?.generating === true,
    queue: session?.queue,
    steeringSent: conversationUi.steeringSessionId === sessionId,
    composerDraft: prompt,
    slashMenu: currentConversationSlashMenu(prompt),
  });
}

function patchConversationComposerForFocused(): void {
  const sessionId = catalog.focusedSessionId;
  if (sessionId === null || conversationPane.hidden) {
    return;
  }
  updateConversationComposer(
    conversationPane,
    conversationViewForFocused(sessionId),
    conversationPaneActions(),
  );
}

function renderConversationPaneForFocused(sessionId: string, focusComposer: boolean): void {
  const activeElement = document.activeElement;
  const composerWasFocused =
    activeElement instanceof HTMLTextAreaElement && activeElement.id === 'conversation-prompt';
  const selectionStart = composerWasFocused ? activeElement.selectionStart : null;
  const selectionEnd = composerWasFocused ? activeElement.selectionEnd : null;
  const view = conversationViewForFocused(sessionId);
  const actions = conversationPaneActions();
  conversationPane.hidden = false;
  renderConversationPane(conversationPane, view, actions);
  if (composerWasFocused) {
    const promptElement =
      conversationPane.querySelector<HTMLTextAreaElement>('#conversation-prompt');
    if (promptElement !== null) {
      promptElement.focus({ preventScroll: true });
      if (selectionStart !== null && selectionEnd !== null) {
        promptElement.setSelectionRange(selectionStart, selectionEnd);
      }
    }
    return;
  }
  if (
    focusComposer &&
    view.composer !== null &&
    shouldAutoFocusTerminal({
      renameEditorOpen: renameEditor.isOpen(),
      projectEditorOpen: projectEditor !== null,
      deleteModalOpen: deleteConfirm !== null,
      rowFocusRestoredSessionId,
    })
  ) {
    focusConversationComposer(true);
  }
}

function hideProjectPane(): void {
  void projectOverviewPane.flushPending();
  projectPane.hidden = true;
  projectOverviewPane.clear();
  projectPane.replaceChildren();
  overviewVisibleProjectId = null;
}

function projectOverviewCatalogSignature(projects: readonly ProjectRecord[]): string {
  return projects
    .map((project) =>
      [
        project.id,
        project.directory ?? '',
        project.branch ?? '',
        project.initialRepoPaths.join(','),
      ].join('|'),
    )
    .join('\n');
}

function ensureProjectRepos(project: ProjectRecord): void {
  if (project.directory === null || project.branch === null) {
    return;
  }
  if (projectReposRequested.has(project.id)) {
    return;
  }
  projectReposRequested.add(project.id);
  void window.pocockpit
    .getProjectRepos(project.id)
    .then((snapshot) => {
      if (snapshot === null) {
        projectReposRequested.delete(project.id);
        return;
      }
      if (!catalog.projects.some((entry) => entry.id === project.id)) {
        return;
      }
      projectRepos.set(project.id, snapshot);
      render(false);
    })
    .catch((error: unknown) => {
      projectReposRequested.delete(project.id);
      console.error('[pocockpit] failed to load Project repositories:', error);
    });
}

function copyProjectBranch(projectId: string, branch: string): void {
  window.pocockpit.writeClipboardText(branch);
  copiedBranchProjectId = projectId;
  if (copiedBranchTimer !== null) {
    window.clearTimeout(copiedBranchTimer);
  }
  copiedBranchTimer = window.setTimeout(() => {
    copiedBranchTimer = null;
    copiedBranchProjectId = null;
    render(false);
  }, PROJECT_OVERVIEW_COPY_FLASH_MS);
  render(false);
}

async function openProjectLink(url: string): Promise<void> {
  try {
    const result = await window.pocockpit.openProjectLink(url);
    if (!result.ok) {
      showToast(result.error);
    }
  } catch (error: unknown) {
    console.error('[pocockpit] failed to open the Pull Request link:', error);
  }
}

async function setLegacyProjectDirectory(projectId: string): Promise<void> {
  const project = catalog.projects.find((entry) => entry.id === projectId);
  if (project === undefined) {
    return;
  }
  if (project.directory !== null || project.branch !== null) {
    return;
  }
  let inspection;
  try {
    inspection = await window.pocockpit.chooseProjectDirectory(null);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to open the Project Directory picker:', error);
    return;
  }
  if (inspection === null) {
    return;
  }
  if (!inspection.ok) {
    showToast(inspection.error);
    return;
  }
  let result;
  try {
    result = await window.pocockpit.setProjectDirectory(projectId, inspection.directory);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to set the Project Directory:', error);
    return;
  }
  if (!result.ok) {
    showToast(result.error);
    return;
  }
  const updated = result.project;
  catalog = {
    ...catalog,
    projects: catalog.projects.map((entry) => (entry.id === projectId ? updated : entry)),
  };
  overviewCatalogSignature = projectOverviewCatalogSignature(catalog.projects);
  projectRepos.delete(projectId);
  projectReposRequested.delete(projectId);
  render(false);
}

function renderProjectOverview(project: ProjectRecord): void {
  if (overviewVisibleProjectId !== project.id) {
    projectReposRequested.delete(project.id);
    overviewVisibleProjectId = project.id;
  }
  projectPane.hidden = false;
  ensureProjectRepos(project);
  projectOverviewPane.render({
    project,
    view: projectOverviewView(project, projectRepos.get(project.id) ?? null),
    copied: copiedBranchProjectId === project.id,
    actions: {
      copyBranch: (branch: string): void => {
        copyProjectBranch(project.id, branch);
      },
      openLink: (url: string): void => {
        void openProjectLink(url);
      },
      setDirectory: (): void => {
        void setLegacyProjectDirectory(project.id);
      },
    },
  });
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
  archiveView = null;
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

function currentPaneMode(): MainPaneMode {
  return mainPaneMode({
    settingsOpen: settingsPageOpen,
    newProjectOpen: newProjectPage !== null,
    draftOpen: draftUi.draft !== null,
    archiveOpen: archiveView !== null,
    selectedProjectId: overviewProjectOverride ?? catalog.selectedProjectId,
    focusedSessionId: effectiveFocusedSessionId(catalog.focusedSessionId, overviewProjectOverride),
  });
}

function hideFocusedContentPanes(): void {
  hideArtifactsPane();
  hideConversationPane();
  hideQuestionsPane();
  hideSandboxesPane();
  hideTerminalWaiting();
  terminalViewsElement.hidden = true;
  for (const terminalView of terminalViews.values()) {
    terminalView.visible = false;
    terminalView.container.hidden = true;
  }
  idlePane.hidden = true;
  errorBanner.hidden = true;
  sessionHeader.hidden = true;
  queuePanel.hidden = true;
}

function syncMainPane(focusTerminal = true): void {
  const archiveOpen = archiveView !== null;
  const paneMode = currentPaneMode();
  const paneSelectedProjectId = overviewProjectOverride ?? catalog.selectedProjectId;
  const paneFocusedSessionId = effectiveFocusedSessionId(
    catalog.focusedSessionId,
    overviewProjectOverride,
  );
  const selectedProject =
    catalog.projects.find((project) => project.id === paneSelectedProjectId) ?? null;
  const focusedSessionForVisibility =
    paneFocusedSessionId === null
      ? undefined
      : catalog.sessions.find((session) => session.id === paneFocusedSessionId);
  const focusedProjectIdForVisibility = focusedSessionForVisibility?.projectId ?? null;
  const focusedProjectForVisibility =
    focusedProjectIdForVisibility === null
      ? undefined
      : catalog.projects.find((project) => project.id === focusedProjectIdForVisibility);
  const visibility = mainTabVisibility({
    settingsOpen: paneMode === 'settings',
    draftOpen: paneMode === 'draft',
    newProjectOpen: paneMode === 'new-project',
    archiveOpen: paneMode === 'archive',
    projectOverviewOpen: paneMode === 'project-overview',
    focusedSessionId: paneFocusedSessionId,
    focusedSessionInProject: focusedProjectForVisibility !== undefined,
    focusedProjectId: focusedProjectIdForVisibility,
  });
  if (paneMode === 'settings') {
    mainTabs.hidden = true;
    hideFocusedContentPanes();
    hideProjectPane();
    archivePane.hidden = true;
    archivePane.replaceChildren();
    draftPane.hidden = true;
    newProjectPane.hidden = true;
    return;
  }
  if (paneMode === 'new-project') {
    mainTabs.hidden = true;
    hideFocusedContentPanes();
    hideProjectPane();
    archivePane.hidden = true;
    archivePane.replaceChildren();
    draftPane.hidden = true;
    return;
  }
  if (paneMode === 'draft') {
    mainTabs.hidden = true;
    hideFocusedContentPanes();
    hideProjectPane();
    archivePane.hidden = true;
    archivePane.replaceChildren();
    draftPane.hidden = false;
    return;
  }
  if (paneMode === 'project-overview') {
    mainTabs.hidden = true;
    hideFocusedContentPanes();
    archivePane.hidden = true;
    archivePane.replaceChildren();
    draftPane.hidden = true;
    if (selectedProject === null) {
      hideProjectPane();
      return;
    }
    renderProjectOverview(selectedProject);
    return;
  }
  if (archiveOpen) {
    draftPane.hidden = true;
    hideFocusedContentPanes();
    hideProjectPane();
    mainTabs.hidden = false;
    artifactsTab.disabled = true;
    questionsTab.disabled = true;
    projectTab.hidden = true;
    projectTab.disabled = true;
    terminalTab.classList.remove('active');
    conversationTab.classList.remove('active');
    artifactsTab.classList.remove('active');
    questionsTab.classList.remove('active');
    sandboxesTab.classList.remove('active');
    projectTab.classList.remove('active');
    terminalTab.setAttribute('aria-selected', 'false');
    conversationTab.setAttribute('aria-selected', 'false');
    artifactsTab.setAttribute('aria-selected', 'false');
    questionsTab.setAttribute('aria-selected', 'false');
    sandboxesTab.setAttribute('aria-selected', 'false');
    projectTab.setAttribute('aria-selected', 'false');
    archivePane.hidden = false;
    renderArchivePane();
    return;
  }
  archivePane.hidden = true;
  archivePane.replaceChildren();
  draftPane.hidden = true;
  const focusedId = paneFocusedSessionId;
  for (const terminalView of terminalViews.values()) {
    terminalView.visible = false;
    terminalView.container.hidden = true;
  }
  const artifacts = focusedId === null ? [] : (sessionArtifacts.get(focusedId) ?? []);
  const focusedSession = catalog.sessions.find((session) => session.id === focusedId);
  const focusedProject =
    focusedProjectIdForVisibility === null
      ? undefined
      : catalog.projects.find((project) => project.id === focusedProjectIdForVisibility);
  const pendingQuestionnaire = focusedSession?.pendingQuestionnaire ?? null;
  const questionnaireRecords =
    focusedId === null ? [] : (sessionQuestionnaires.get(focusedId) ?? []);
  const questionnaireEntries = buildQuestionnaireEntries(
    pendingQuestionnaire,
    questionnaireRecords,
  );
  const pendingRetro = focusedSession?.pendingRetro ?? null;
  const retroRecords = focusedId === null ? [] : (sessionRetros.get(focusedId) ?? []);
  const retroEntries = buildRetroEntries(pendingRetro, retroRecords);
  const resolvedTab = resolveMainTab(
    activeMainTab,
    visibility.artifactsEnabled,
    visibility.questionsEnabled,
    visibility.projectEnabled,
  );
  if (resolvedTab !== activeMainTab) {
    activeMainTab = resolvedTab;
  }
  const {
    activeTab,
    artifactCount: count,
    sandboxCount: totalSandboxes,
    questionnaireCount: totalQuestionnaires,
    questionnairePending: pendingQuestionnaireFlag,
  } = mainTabState(
    resolvedTab,
    artifacts,
    sandboxSnapshot.inventory.sandboxes.length,
    questionnaireEntries.length + retroEntries.length,
    pendingQuestionnaire !== null || pendingRetro !== null,
  );
  mainTabs.hidden = false;
  artifactsTab.disabled = !visibility.artifactsEnabled;
  projectTab.hidden = !visibility.projectEnabled;
  projectTab.disabled = !visibility.projectEnabled;
  artifactCount.textContent = String(count);
  sandboxCount.textContent = String(totalSandboxes);
  questionsTab.disabled = !visibility.questionsEnabled;
  questionnaireCount.textContent = String(totalQuestionnaires);
  questionnaireCount.classList.toggle('pending', pendingQuestionnaireFlag);
  terminalTab.classList.toggle('active', activeTab === 'terminal');
  conversationTab.classList.toggle('active', activeTab === 'conversation');
  artifactsTab.classList.toggle('active', activeTab === 'artifacts');
  questionsTab.classList.toggle('active', activeTab === 'questions');
  sandboxesTab.classList.toggle('active', activeTab === 'sandboxes');
  projectTab.classList.toggle('active', activeTab === 'project');
  terminalTab.setAttribute('aria-selected', String(activeTab === 'terminal'));
  conversationTab.setAttribute('aria-selected', String(activeTab === 'conversation'));
  artifactsTab.setAttribute('aria-selected', String(activeTab === 'artifacts'));
  questionsTab.setAttribute('aria-selected', String(activeTab === 'questions'));
  sandboxesTab.setAttribute('aria-selected', String(activeTab === 'sandboxes'));
  projectTab.setAttribute('aria-selected', String(activeTab === 'project'));

  const sessionError = focusedSession?.error;
  if (sessionError !== undefined && sessionError.length > 0) {
    errorBanner.hidden = false;
    errorMessage.textContent = sessionError;
  } else {
    errorBanner.hidden = true;
    errorMessage.textContent = '';
  }

  if (activeTab === 'project') {
    hideSandboxesPane();
    hideArtifactsPane();
    hideConversationPane();
    hideQuestionsPane();
    hideTerminalWaiting();
    terminalViewsElement.hidden = true;
    for (const terminalView of terminalViews.values()) {
      terminalView.visible = false;
      terminalView.container.hidden = true;
    }
    idlePane.hidden = true;
    queuePanel.hidden = true;
    mainTabs.hidden = false;
    if (focusedProject !== undefined) {
      renderProjectOverview(focusedProject);
    } else {
      hideProjectPane();
    }
    return;
  }
  hideProjectPane();
  if (activeTab === 'sandboxes') {
    terminalViewsElement.hidden = true;
    queuePanel.hidden = true;
    idlePane.hidden = true;
    hideArtifactsPane();
    hideConversationPane();
    hideQuestionsPane();
    hideTerminalWaiting();
    renderSandboxesPane();
    return;
  }
  hideSandboxesPane();
  if (activeTab === 'questions') {
    terminalViewsElement.hidden = true;
    queuePanel.hidden = true;
    idlePane.hidden = true;
    hideArtifactsPane();
    hideConversationPane();
    hideTerminalWaiting();
    if (focusedId !== null) {
      renderQuestionsPaneForFocused(
        focusedId,
        pendingQuestionnaire,
        questionnaireRecords,
        pendingRetro,
        retroRecords,
      );
    } else {
      hideQuestionsPane();
    }
    return;
  }
  hideQuestionsPane();
  if (activeTab === 'conversation') {
    hideArtifactsPane();
    hideTerminalWaiting();
    terminalViewsElement.hidden = true;
    for (const terminalView of terminalViews.values()) {
      terminalView.visible = false;
      terminalView.container.hidden = true;
    }
    if (focusedId === null) {
      hideConversationPane();
      queuePanel.hidden = true;
      idlePane.hidden = false;
      return;
    }
    idlePane.hidden = true;
    queuePanel.hidden = true;
    renderConversationPaneForFocused(focusedId, focusTerminal);
    return;
  }
  hideConversationPane();
  if (focusedId === null) {
    hideArtifactsPane();
    hideTerminalWaiting();
    terminalViewsElement.hidden = true;
    idlePane.hidden = false;
    return;
  }
  idlePane.hidden = true;
  if (activeTab === 'artifacts') {
    terminalViewsElement.hidden = true;
    queuePanel.hidden = true;
    hideConversationPane();
    hideTerminalWaiting();
    renderArtifactsPane(artifacts);
    return;
  }
  hideArtifactsPane();
  hideConversationPane();
  syncTerminalWaiting(pendingQuestionnaire, focusedSession?.workingDirectory ?? null);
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
      !settingsPageOpen &&
      shouldAutoFocusTerminal({
        renameEditorOpen: renameEditor.isOpen(),
        projectEditorOpen: projectEditor !== null,
        deleteModalOpen: deleteConfirm !== null,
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

function resetDraftSandboxForWorkingDirectoryChange(): void {
  const draftId = draftUi.draftId;
  draftUi.sandboxOptIn = false;
  draftUi.sandboxError = null;
  dropDraftSandboxFor(draftId);
}

function clearDraft(keepSessionId?: string): void {
  const nextRequestId = draftUi.commandRequestId + 1;
  const draftId = draftUi.draftId;
  leaveSpeechVoiceInput();
  Object.assign(draftUi, INITIAL_DRAFT_UI);
  draftUi.commandRequestId = nextRequestId;
  draftProjectMenuOpen = false;
  dirChooserOpen = false;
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

function currentDraftWorkingDirectory(): string | null {
  const draft = draftUi.draft;
  if (draft === null) {
    return null;
  }
  return projectDraft(draft, catalog.projects).effectiveWorkingDirectory;
}

function draftIsLocked(): boolean {
  return draftUi.draft !== null && projectDraft(draftUi.draft, catalog.projects).locked;
}

function isCurrentCommandRequest(requestId: number, workingDirectory: string): boolean {
  if (draftUi.commandRequestId !== requestId || draftUi.draft === null) {
    return false;
  }
  return currentDraftWorkingDirectory() === workingDirectory;
}

function requestDraftCommands(workingDirectory: string): Promise<void> {
  const requestId = draftUi.commandRequestId + 1;
  draftUi.commandRequestId = requestId;
  draftUi.commandsDirectory = workingDirectory;
  draftUi.commands = [];
  draftUi.commandsStatus = 'loading';
  draftUi.commandsPromise = null;
  draftUi.menuIndex = 0;
  draftUi.menuDismissedFor = null;
  updateSlashMenu();
  const pending = (async (): Promise<void> => {
    try {
      const commands = await window.pocockpit.prepareDraft(
        workingDirectory,
        draftUi.draft?.targetProjectId ?? null,
      );
      if (!isCurrentCommandRequest(requestId, workingDirectory)) {
        return;
      }
      draftUi.commands = commands;
      draftUi.commandsStatus = 'ready';
    } catch (error: unknown) {
      if (!isCurrentCommandRequest(requestId, workingDirectory)) {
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
  const directory = currentDraftWorkingDirectory();
  const action = resolveDraftPreparation(
    {
      directory,
      prompt: draft.prompt,
      preparedDirectory: draftUi.commandsDirectory,
      preparedStatus: draftUi.commandsStatus,
    },
    'input',
  );
  if (action === 'prepare' && directory !== null) {
    void requestDraftCommands(directory);
  }
}

function syncDraftCommandsOnDirectoryChange(previousDirectory: string | null): void {
  const draft = draftUi.draft;
  if (draft === null) {
    return;
  }
  const directory = currentDraftWorkingDirectory();
  const action = resolveDraftPreparation(
    {
      directory,
      prompt: draft.prompt,
      preparedDirectory: draftUi.commandsDirectory,
      preparedStatus: draftUi.commandsStatus,
    },
    'directory',
  );
  if (action === 'prepare' && directory !== null) {
    if (draftUi.commandsDirectory !== null && draftUi.commandsDirectory !== directory) {
      pruneTerminalViews();
    }
    void requestDraftCommands(directory);
    return;
  }
  if (action === 'cancel') {
    resetDraftCommands(true);
    return;
  }
  if (previousDirectory !== directory) {
    resetDraftCommands(false);
  }
}

function openNewSessionDraft(
  targetProjectId?: string | null,
  prefillPrompt?: string,
  mainTab?: MainTab,
): void {
  if (draftUi.discardOpen) {
    return;
  }
  archiveView = null;
  newProjectPage = null;
  settingsPageOpen = false;
  if (mainTab !== undefined) {
    activeMainTab = mainTab;
  }
  const requestedTarget = targetProjectId === undefined ? view.selectedProjectId : targetProjectId;
  const previousDraft = draftUi.draft;
  const nextDraft =
    prefillPrompt === undefined
      ? draftForNewSession(
          previousDraft,
          requestedTarget,
          catalog.lastWorkingDirectory,
          catalog.projects,
        )
      : draftForTargetProjectWithPrompt(
          requestedTarget,
          prefillPrompt,
          catalog.projects,
          catalog.lastWorkingDirectory,
        );
  showDraft(nextDraft, previousDraft);
}

function showDraft(nextDraft: DraftState, previousDraft: DraftState | null): void {
  const previousEffectiveDirectory =
    previousDraft === null
      ? null
      : projectDraft(previousDraft, catalog.projects).effectiveWorkingDirectory;
  if (previousDraft === null) {
    draftUi.draftId = createDraftId();
    draftUi.sandboxOptIn = false;
    draftUi.sandboxError = null;
  }
  draftUi.draft = nextDraft;
  const nextEffectiveDirectory = projectDraft(
    nextDraft,
    catalog.projects,
  ).effectiveWorkingDirectory;
  if (previousDraft !== null && previousEffectiveDirectory !== nextEffectiveDirectory) {
    resetDraftSandboxForWorkingDirectoryChange();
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

function openRetroFixingDraft(sessionId: string, record: RetroRecord): void {
  const handoffPath = record.handoffPath;
  if (draftUi.discardOpen || !canOpenFixingDraftSession(record) || handoffPath === undefined) {
    return;
  }
  const session = catalog.sessions.find((entry) => entry.id === sessionId);
  const prompt = retroHandoffResumePrompt(handoffPath);
  leaveDraftThen(() => {
    openNewSessionDraft(session?.projectId ?? null, prompt, 'questions');
  });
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
    createElement('p', '', 'Your chosen Project, Working Directory and prompt will be lost.'),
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

function chooseDraftWorkingDirectory(path: string | null): void {
  if (draftUi.draft === null || draftIsLocked()) {
    return;
  }
  const previousDirectory = currentDraftWorkingDirectory();
  if (path !== previousDirectory) {
    resetDraftSandboxForWorkingDirectoryChange();
  }
  draftUi.draft = setDraftWorkingDirectory(draftUi.draft, path);
  draftUi.error = null;
  dirChooserOpen = false;
  render();
  focusDraftPrompt();
  syncDraftCommandsOnDirectoryChange(previousDirectory);
}

function setDraftTarget(projectId: string | null): void {
  if (draftUi.draft === null) {
    return;
  }
  const previousDirectory = currentDraftWorkingDirectory();
  draftUi.draft = setDraftTargetProject(draftUi.draft, projectId);
  draftUi.error = null;
  draftProjectMenuOpen = false;
  const nextDirectory = currentDraftWorkingDirectory();
  if (nextDirectory !== previousDirectory) {
    resetDraftSandboxForWorkingDirectoryChange();
    dirChooserOpen = false;
    syncDraftCommandsOnDirectoryChange(previousDirectory);
  }
  focusAfterRender('#draft-project-trigger');
  render();
}

async function browseForDraftWorkingDirectory(): Promise<void> {
  if (draftUi.draft === null || draftIsLocked()) {
    return;
  }
  dirChooserOpen = false;
  render();
  let chosen: string | null;
  try {
    chosen = await window.pocockpit.chooseWorkingDirectory(
      draftUi.draft.workingDirectory ?? catalog.lastWorkingDirectory,
    );
  } catch (error: unknown) {
    console.error('[pocockpit] failed to open the Working Directory picker:', error);
    return;
  }
  if (chosen === null) {
    return;
  }
  chooseDraftWorkingDirectory(chosen);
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
  if (menu === null) {
    renderSlashMenuContent(container, null, acceptSlashCompletion);
    return;
  }
  renderSlashMenuContent(
    container,
    { ...menu, selectedIndex: selectedMenuIndex(menu.matches.length) },
    acceptSlashCompletion,
  );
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
  if (draftUi.draft === null || draftUi.sending || !canSendDraft(draftUi.draft, catalog.projects)) {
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
    if (latest === null || !canSendDraft(latest, catalog.projects)) {
      draftUi.sending = false;
      updateDraftSendState();
      return;
    }
    const latestProjection = projectDraft(latest, catalog.projects);
    const effectiveWorkingDirectory = latestProjection.effectiveWorkingDirectory;
    if (effectiveWorkingDirectory === null) {
      draftUi.sending = false;
      updateDraftSendState();
      return;
    }
    const request = {
      workingDirectory: effectiveWorkingDirectory,
      prompt: resolvedPrompt,
      ...(latestProjection.targetProjectId !== null
        ? { targetProjectId: latestProjection.targetProjectId }
        : {}),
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
    draftPane.querySelector('.draft-inner')?.append(node);
    return;
  }
  if (draftUi.error === null) {
    error.remove();
  } else {
    error.textContent = draftUi.error;
  }
}

function updateDraftSendState(): void {
  const sendable = draftUi.draft !== null && canSendDraft(draftUi.draft, catalog.projects);
  if (draftUi.sendButton !== null) {
    draftUi.sendButton.disabled = draftUi.draft === null || draftUi.sending || !sendable;
  }
  if (draftUi.hint !== null) {
    const projection = composerVoiceProjection(speechModelStatus, draftUi.voiceState);
    draftUi.hint.textContent =
      projection.hintOverride ??
      draftComposerHint({
        sending: draftUi.sending,
        optIn: draftUi.draft !== null && draftUi.sandboxOptIn,
      });
  }
}

function updateDraftVoiceUi(): void {
  const mic = draftUi.micButton;
  if (mic === null) {
    return;
  }
  const projection = composerVoiceProjection(speechModelStatus, draftUi.voiceState);
  mic.hidden = !projection.visible;
  mic.className = `draft-mic ${projection.presentation}`;
  mic.disabled = projection.disabled;
  mic.setAttribute('aria-pressed', String(projection.pressed));
  if (projection.ariaLabel !== null) {
    mic.setAttribute('aria-label', projection.ariaLabel);
  }
}

function createMicIcon(): SVGElement {
  const icon = document.createElementNS(SVG_NS, 'svg');
  icon.setAttribute('class', 'draft-mic-icon');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('width', '15');
  icon.setAttribute('height', '15');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');
  const glyphs: readonly string[] = [
    'M8 1.8a2.1 2.1 0 0 0-2.1 2.1v3.5a2.1 2.1 0 0 0 4.2 0V3.9A2.1 2.1 0 0 0 8 1.8z',
    'M3.8 7.2v.5a4.2 4.2 0 0 0 8.4 0v-.5',
    'M8 12.1v2.1M5.8 14.2h4.4',
  ];
  for (const d of glyphs) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.3');
    path.setAttribute('stroke-linecap', 'round');
    icon.append(path);
  }
  return icon;
}

function toggleSpeechVoiceInput(): void {
  const projection = composerVoiceProjection(speechModelStatus, draftUi.voiceState);
  if (!projection.visible || projection.disabled) {
    return;
  }
  if (draftUi.voiceState === 'listening') {
    void window.pocockpit.stopSpeechVoiceInput().catch((error: unknown) => {
      console.error('[pocockpit] Voice Input request failed:', error);
    });
    return;
  }
  draftUi.voicePending = true;
  void window.pocockpit.startSpeechVoiceInput().catch((error: unknown) => {
    draftUi.voicePending = false;
    console.error('[pocockpit] Voice Input request failed:', error);
  });
}

function leaveSpeechVoiceInput(): void {
  const active = shouldCancelVoiceOnLeave(draftUi.voiceState, draftUi.voicePending);
  draftUi.voiceState = 'idle';
  draftUi.voicePending = false;
  draftUi.voiceCaret = null;
  if (!active) {
    return;
  }
  void window.pocockpit.cancelSpeechVoiceInput().catch((error: unknown) => {
    console.error('[pocockpit] failed to cancel Voice Input:', error);
  });
}

function insertDictationIntoDraft(dictation: string, text: string, caret: number): void {
  if (draftUi.draft === null) {
    return;
  }
  const inserted = insertDictation(text, dictation, caret);
  setDraftPromptValue(inserted.text);
  draftUi.menuDismissedFor = null;
  const prompt = draftUi.promptElement;
  if (prompt !== null) {
    prompt.focus();
    prompt.setSelectionRange(inserted.caret, inserted.caret);
    resizeComposerPrompt(prompt);
  }
  updateSlashMenu();
}

function applySpeechVoiceStatus(status: SpeechVoiceStatus): void {
  if (currentPaneMode() !== 'draft') {
    return;
  }
  const prompt = draftUi.promptElement;
  if (status.state === 'listening' && prompt !== null) {
    draftUi.voiceCaret = prompt.selectionStart;
  }
  draftUi.voicePending = false;
  draftUi.voiceState = status.state;
  if (draftUi.draft !== null) {
    render(false);
  }
  if (status.dictation.length > 0) {
    const text = draftUi.promptElement?.value ?? draftUi.draft?.prompt ?? '';
    const promptCaret = draftUi.promptElement?.selectionStart ?? null;
    insertDictationIntoDraft(
      status.dictation,
      text,
      resolveDictationCaret(draftUi.voiceCaret, promptCaret, text.length),
    );
    draftUi.voiceCaret = null;
  }
}

function createFolderIcon(): SVGElement {
  const icon = document.createElementNS(SVG_NS, 'svg');
  icon.setAttribute('class', 'folder-icon');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('width', '14');
  icon.setAttribute('height', '14');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute(
    'd',
    'M1.5 4.5A1.5 1.5 0 0 1 3 3h3l1.5 1.5H13a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z',
  );
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.3');
  icon.append(path);
  return icon;
}

function renderDraftPane(): void {
  if (draftUi.draft === null) {
    draftPane.hidden = true;
    draftPane.replaceChildren();
    draftUi.sendButton = null;
    draftUi.micButton = null;
    draftUi.hint = null;
    draftUi.promptElement = null;
    draftUi.menuElement = null;
    draftUi.rendered = null;
    return;
  }
  draftPane.hidden = false;
  const previousCaret = draftUi.promptElement?.selectionStart ?? null;
  const previousSelectionEnd = draftUi.promptElement?.selectionEnd ?? null;
  const draftProjection: DraftProjection = projectDraft(draftUi.draft, catalog.projects);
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
    workingDirectory: draftProjection.workingDirectory,
    targetProjectId: draftProjection.targetProjectId,
    targetLabel: draftProjection.targetLabel,
    locked: draftProjection.locked,
    error: draftUi.error,
    sending: draftUi.sending,
    sandboxChecked,
    sandboxBlocked: gating.blocked,
    sandboxReasonLine,
    sandboxFailureLine,
    sandboxTone: sandboxView.tone,
    sandboxStatusLine: sandboxView.statusLine,
    sandboxBuildingLine: sandboxView.buildingLine,
    sandboxRetry: showRetry,
    voiceState: draftUi.voiceState,
    micVisible: composerVoiceProjection(speechModelStatus, draftUi.voiceState).visible,
  };
  if (
    sameDraftRender(draftUi.rendered, renderState) &&
    draftPane.querySelector('#draft-prompt') !== null
  ) {
    document
      .getElementById('draft-project-trigger')
      ?.setAttribute('aria-expanded', String(draftProjectMenuOpen));
    if (!draftProjection.locked) {
      document
        .getElementById('working-dir-chip')
        ?.setAttribute('aria-expanded', String(dirChooserOpen));
    }
    updateDraftSendState();
    updateDraftVoiceUi();
    return;
  }
  draftUi.rendered = renderState;
  const inner = createElement('div', 'draft-inner');

  const head = createElement('div', 'draft-head');
  const headText = createElement('div', 'draft-head-text');
  headText.append(
    createElement('h2', 'draft-title', 'Draft Session'),
    createElement(
      'p',
      'draft-sub',
      'Choose a Project and Working Directory, then write the first prompt.',
    ),
  );
  const cancel = createButton('Cancel', 'btn');
  cancel.addEventListener('click', cancelDraft);
  head.append(headText, cancel);

  const fields = createElement('div', 'draft-fields');

  const projectField = createElement('div', 'draft-field');
  const projectLabel = createElement('span', 'field-label', 'Project');
  projectLabel.id = 'draft-project-label';
  const projectSelect = createElement('div', 'project-select');
  const projectTrigger = createElement('button', 'picker-btn');
  projectTrigger.type = 'button';
  projectTrigger.id = 'draft-project-trigger';
  projectTrigger.setAttribute('aria-haspopup', 'menu');
  projectTrigger.setAttribute('aria-expanded', String(draftProjectMenuOpen));
  projectTrigger.setAttribute('aria-labelledby', 'draft-project-label draft-project-value');
  const projectValue = createElement(
    'span',
    `picker-value${draftProjection.targetProjectId === null ? ' is-ungrouped' : ''}`,
    draftProjection.targetLabel,
  );
  projectValue.id = 'draft-project-value';
  const projectChevron = createElement('span', 'picker-chev', '▾');
  projectChevron.setAttribute('aria-hidden', 'true');
  projectTrigger.append(projectValue, projectChevron);
  projectTrigger.title = 'Choose a Project';
  projectTrigger.addEventListener('click', () => {
    const opening = !draftProjectMenuOpen;
    draftProjectMenuOpen = opening;
    dirChooserOpen = false;
    projectMenu = null;
    focusAfterRender('#draft-project-trigger');
    render();
  });
  const clearProject = createElement('button', 'picker-clear', '×');
  clearProject.type = 'button';
  clearProject.dataset['action'] = 'clear-draft-project';
  clearProject.setAttribute('aria-label', 'Clear Project');
  clearProject.title = 'Clear Project';
  clearProject.disabled = draftProjection.targetProjectId === null;
  clearProject.addEventListener('click', () => {
    if (draftUi.draft === null) {
      return;
    }
    setDraftTarget(null);
  });
  projectSelect.append(projectTrigger, clearProject);
  projectField.append(projectLabel, projectSelect);

  const directoryField = createElement('div', 'draft-field');
  const directoryLabel = createElement('span', 'field-label', 'Working Directory');
  directoryLabel.id = 'draft-dir-label';
  if (draftProjection.locked) {
    const lockedChip = createElement('div', 'dir-chip dir-chip-locked');
    lockedChip.id = 'working-dir-chip';
    lockedChip.setAttribute('aria-disabled', 'true');
    lockedChip.setAttribute('aria-labelledby', 'draft-dir-label');
    if (draftProjection.lockTitle !== null) {
      lockedChip.title = draftProjection.lockTitle;
    }
    lockedChip.append(createFolderIcon());
    const lockedPath = createElement(
      'span',
      'dir-path',
      draftProjection.effectiveWorkingDirectory ?? '',
    );
    lockedPath.title = draftProjection.effectiveWorkingDirectory ?? '';
    lockedChip.append(
      lockedPath,
      createElement('span', 'dir-locked', draftProjection.lockedLabel ?? 'Locked'),
    );
    directoryField.append(directoryLabel, lockedChip);
  } else {
    const chip = createElement('button', `dir-chip${draftProjection.chosen ? ' chosen' : ''}`);
    chip.type = 'button';
    chip.id = 'working-dir-chip';
    chip.setAttribute('aria-haspopup', 'dialog');
    chip.setAttribute('aria-expanded', String(dirChooserOpen));
    chip.setAttribute('aria-labelledby', 'draft-dir-label');
    chip.title = 'Choose a Working Directory';
    chip.append(createFolderIcon());
    if (draftProjection.chosen && draftProjection.workingDirectory !== null) {
      const path = createElement('span', 'dir-path', draftProjection.workingDirectory);
      path.title = draftProjection.workingDirectory;
      chip.append(path);
    } else {
      chip.append(createElement('span', 'dir-placeholder', 'Choose a directory'));
    }
    chip.append(
      createElement('span', 'dir-change', draftProjection.chosen ? 'Change…' : 'Browse…'),
    );
    chip.addEventListener('click', () => {
      const opening = !dirChooserOpen;
      dirChooserOpen = opening;
      draftProjectMenuOpen = false;
      projectMenu = null;
      focusAfterRender('#working-dir-chip');
      render();
    });
    directoryField.append(directoryLabel, chip);
  }
  fields.append(projectField, directoryField);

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
  const menu = createSlashMenuElement();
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
      .startDraftSandbox({ draftId, workingDirectory: currentDraftWorkingDirectory() })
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
              workingDirectory: currentDraftWorkingDirectory(),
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

  const actions = createElement('div', 'draft-actions');
  draftUi.hint = createElement(
    'span',
    'draft-hint',
    'Choose a Working Directory and write a prompt to send.',
  );
  draftUi.hint.setAttribute('aria-live', 'polite');
  draftUi.micButton = createButton('', 'draft-mic idle');
  draftUi.micButton.id = 'draft-mic';
  draftUi.micButton.append(createMicIcon());
  draftUi.micButton.addEventListener('click', () => {
    toggleSpeechVoiceInput();
  });
  draftUi.sendButton = createButton('Send', 'btn btn-primary');
  draftUi.sendButton.id = 'draft-send';
  draftUi.sendButton.disabled = draftUi.sending || !draftProjection.canSend;
  draftUi.sendButton.addEventListener('click', () => {
    void sendDraftFromUi();
  });
  actions.append(draftUi.hint, draftUi.micButton, draftUi.sendButton);
  composer.append(actions);

  inner.append(head, fields, composer, optIn);
  if (extra.childElementCount > 0) {
    inner.append(extra);
  }
  if (draftUi.error !== null) {
    const error = createElement('div', 'draft-error', draftUi.error);
    error.setAttribute('role', 'alert');
    inner.append(error);
  }
  const activeId = document.activeElement?.id ?? null;
  const promptFocused = activeId === 'draft-prompt';
  const checkboxFocused = activeId === 'draft-sandbox-optin';
  const controlFocused =
    activeId === 'draft-project-trigger' ||
    activeId === 'working-dir-chip' ||
    activeId === 'draft-mic' ||
    activeId === 'draft-send';
  draftPane.replaceChildren(inner);
  if (previousCaret !== null) {
    const caret = Math.min(previousCaret, draftUi.promptElement.value.length);
    draftUi.promptElement.setSelectionRange(caret, previousSelectionEnd ?? caret);
  }
  if (promptFocused) {
    draftUi.promptElement.focus();
  } else if (checkboxFocused) {
    draftPane.querySelector<HTMLInputElement>('#draft-sandbox-optin')?.focus();
  } else if (controlFocused) {
    draftPane.querySelector<HTMLElement>(`#${activeId}`)?.focus();
  }
  updateDraftSendState();
  updateDraftVoiceUi();
  updateSlashMenu();
}

let rowFocusRestoredSessionId: string | null = null;

const renameEditor = createRenameEditor({
  sessionById: (sessionId) => {
    const session = catalog.sessions.find((entry) => entry.id === sessionId);
    if (session === undefined) {
      return undefined;
    }
    return {
      id: session.id,
      title: session.title,
      projectName: projectDestinationName(catalog.projects, session.projectId),
    };
  },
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
  sessionById: (sessionId) => {
    const session = catalog.sessions.find((entry) => entry.id === sessionId);
    if (session === undefined) {
      return undefined;
    }
    return {
      id: session.id,
      archived: session.archived,
      projectId: session.projectId,
      workingDirectory: session.workingDirectory,
    };
  },
  projects: (session) => {
    const compatible = new Set(
      moveToProjectCompatibility(catalog.projects, session).projects.map((project) => project.id),
    );
    return projectSidebar(
      catalog.projects,
      catalog.sessions,
      view,
      effectiveFocusedSessionId(catalog.focusedSessionId, overviewProjectOverride),
    ).projects.flatMap((project) =>
      project.ungrouped || project.id === null || !compatible.has(project.id)
        ? []
        : [{ id: project.id, name: project.name, initial: project.initial }],
    );
  },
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
  move: (sessionId, projectId) => {
    void moveSessionToProject(sessionId, projectId);
  },
});

function groupKeyFor(projectId: string | null): string {
  return projectId === null ? 'ungrouped' : `project:${projectId}`;
}

function archivedExpandedFor(projectId: string | null): boolean {
  return archivedExpandedByGroup.get(groupKeyFor(projectId)) === true;
}

function computeProjection(): SidebarProjection {
  const focusedSessionId = effectiveFocusedSessionId(
    catalog.focusedSessionId,
    overviewProjectOverride,
  );
  const base = projectSidebar(
    catalog.projects,
    catalog.sessions,
    { ...view, archivedExpanded: false },
    focusedSessionId,
  );
  const resolvedProjectId = base.sessionList.project.id;
  return projectSidebar(
    catalog.projects,
    catalog.sessions,
    { ...view, archivedExpanded: archivedExpandedFor(resolvedProjectId) },
    focusedSessionId,
  );
}

function renderSessionRow(
  row:
    | SidebarSessionRow
    | { readonly id: string; readonly title: string; readonly workingDirectory: string },
  projectId: string | null,
  archived: boolean,
): HTMLElement {
  const activeRow = 'focused' in row ? row : null;
  const focused = activeRow?.focused === true;
  const attention = activeRow?.attention;
  const queuedCount = activeRow?.queuedCount;
  const error = activeRow?.error;
  const container = document.createElement('div');
  const classes = ['session-row'];
  if (focused) classes.push('focused');
  if (archived) classes.push('archived-row');
  if (attention !== undefined) classes.push('attention');
  if (error !== undefined) classes.push('error');
  container.className = classes.join(' ');
  container.dataset['sessionId'] = row.id;
  container.setAttribute('role', 'listitem');
  if (archived) {
    container.setAttribute('aria-label', `${row.title}, ${row.workingDirectory}, archived`);
  }
  const metaParts: string[] = [attentionLabel(attention)];
  if (archived) metaParts.push('archived');
  if (queuedCount !== undefined) metaParts.push(`${String(queuedCount)} queued`);

  const main = createElement('button', 'session-row-main');
  main.type = 'button';
  const baseTitle = error !== undefined ? `${row.title} — ${error}` : row.title;
  main.title = `${baseTitle} — ${metaParts.join(' · ')}`;
  main.setAttribute('aria-label', `${row.title}, ${row.workingDirectory}`);
  if (focused) {
    main.setAttribute('aria-current', 'true');
  }
  const glyph = createElement('span', 'row-glyph');
  glyph.setAttribute('aria-hidden', 'true');
  const dot = createElement('span', `status-dot ${sessionAttentionDotClass(attention)}`);
  dot.setAttribute('aria-hidden', 'true');
  glyph.append(dot);
  const body = createElement('span', 'row-main');
  const rowTitle = createElement('span', 'row-title', row.title);
  const meta = createElement('span', 'row-meta');
  const path = createElement('span', 'row-path', row.workingDirectory);
  path.title = row.workingDirectory;
  meta.append(path);
  if (queuedCount !== undefined) {
    meta.append(createElement('span', 'queued-label', `${String(queuedCount)} queued`));
  }
  body.append(rowTitle, meta);
  main.append(glyph, body);

  const sandboxAffordance = archived
    ? { kind: 'none' as const }
    : sessionSandboxAffordance(sandboxSnapshot, {
        id: row.id,
        running: sessionRunning(row.id),
      });
  if (sandboxAffordance.kind === 'chip') {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `session-row-chip session-chip-${sandboxAffordance.row.state}`;
    chip.dataset['sandboxName'] = sandboxAffordance.row.name;
    chip.textContent = sandboxAffordance.chip;
    chip.title = `${sandboxAffordance.chip} — open Sandboxes for ${row.title}`;
    chip.addEventListener('click', (event) => {
      event.stopPropagation();
      openSandboxesForSession(row.id);
    });
    container.append(main, chip);
  } else if (sandboxAffordance.kind === 'start') {
    const start = document.createElement('button');
    start.type = 'button';
    start.className = 'session-row-start';
    start.textContent = 'Start Sandbox';
    start.dataset['action'] = 'start-sandbox';
    if (!sandboxAffordance.enabled) {
      start.disabled = true;
      start.title = sandboxAffordance.reason ?? '';
      start.setAttribute('aria-description', sandboxAffordance.reason ?? '');
    } else {
      start.title = `Start a Sandbox for ${row.title}`;
    }
    start.addEventListener('click', (event) => {
      event.stopPropagation();
      if (sandboxAffordance.enabled) {
        startSandboxForSession(row.id);
      }
    });
    container.append(main, start);
  } else {
    container.append(main);
  }
  const menuButton = document.createElement('button');
  menuButton.type = 'button';
  menuButton.className = 'row-menu-btn';
  menuButton.dataset['action'] = 'open-session-menu';
  menuButton.dataset['sessionId'] = row.id;
  menuButton.setAttribute('aria-label', `Session actions for ${row.title}`);
  menuButton.title = 'Session actions';
  menuButton.textContent = '…';
  menuButton.addEventListener('click', (event) => {
    event.stopPropagation();
    const rect = menuButton.getBoundingClientRect();
    contextMenu.open(row.id, rect.left, rect.bottom + 4);
  });
  container.append(menuButton);
  if (archived) {
    container.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      contextMenu.open(row.id, event.clientX, event.clientY);
    });
    return container;
  }
  container.addEventListener('click', () => {
    rowFocusRestoredSessionId = null;
    archiveView = null;
    newProjectPage = null;
    settingsPageOpen = false;
    overviewProjectOverride = null;
    leaveDraftThen(() => {
      view = { ...view, selectedProjectId: projectId };
      window.pocockpit.focusSession(row.id);
      render();
    });
  });
  container.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    contextMenu.open(row.id, event.clientX, event.clientY);
  });
  return container;
}

function renderArchivedSection(
  projection: SidebarProjection,
  projectId: string | null,
): HTMLElement {
  const archived = projection.sessionList.archived;
  const section = document.createElement('div');
  section.className = 'archived-section';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'archived-toggle';
  toggle.dataset['action'] = 'toggle-archived';
  toggle.setAttribute('aria-expanded', String(archived.expanded));
  toggle.setAttribute('aria-controls', 'archived-session-list');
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
    const key = groupKeyFor(projectId);
    view = toggleArchivedSection({
      ...view,
      archivedExpanded: archivedExpandedFor(projectId),
    });
    archivedExpandedByGroup.set(key, view.archivedExpanded === true);
    render();
  });
  section.append(toggle);
  if (!archived.expanded) {
    return section;
  }
  const list = document.createElement('div');
  list.className = 'archived-list';
  list.id = 'archived-session-list';
  list.setAttribute('role', 'list');
  if (archived.rows.length === 0) {
    list.append(createElement('div', 'archived-empty', 'No archived sessions.'));
  } else {
    for (const row of archived.rows) {
      list.append(renderSessionRow(row, projectId, true));
    }
  }
  section.append(list);
  return section;
}

function renderQueuePanel(): void {
  if (
    archiveView !== null ||
    draftUi.draft !== null ||
    newProjectPage !== null ||
    overviewProjectOverride !== null ||
    settingsPageOpen
  ) {
    queuePanel.hidden = true;
    queuedTray.hidden = true;
    queuedTray.replaceChildren();
    messageHint.textContent = '';
    return;
  }
  if (activeMainTab === 'conversation') {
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

function projectInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/u)
    .filter((word) => word.length > 0);
  if (words.length >= 2) {
    return `${(words[0]?.charAt(0) ?? '').toUpperCase()}${(words[1]?.charAt(0) ?? '').toUpperCase()}`;
  }
  return name.replace(/\s+/gu, '').slice(0, 2).toUpperCase() || 'P';
}

function kebabIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const cy of ['3.2', '8', '12.8']) {
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', '8');
    circle.setAttribute('cy', cy);
    circle.setAttribute('r', '1.2');
    svg.append(circle);
  }
  return svg;
}

function railProjectButtonId(projectId: string | null): string {
  return projectId === null ? 'rail-ungrouped' : `rail-project-${projectId}`;
}

function selectRailGroup(projectId: string | null): void {
  closeTransientMenus();
  projectEditor = null;
  renameEditor.close();
  archiveView = null;
  newProjectPage = null;
  settingsPageOpen = false;
  overviewProjectOverride = projectId;
  void projectOverviewPane.flushPending();
  view = selectProjectInSidebar(view, projectId);
  window.pocockpit.selectProject(projectId);
  focusAfterRender(`#${railProjectButtonId(projectId)}`);
  render(false);
}

function selectedGroupProjectId(): string | null {
  return computeProjection().sessionList.project.id;
}

function openProjectRename(
  project: { readonly id: string; readonly name: string },
  origin: 'rail' | 'header',
  x?: number,
  y?: number,
): void {
  closeTransientMenus();
  projectEditor = {
    projectId: project.id,
    origin,
    ...(x !== undefined ? { x } : {}),
    ...(y !== undefined ? { y } : {}),
    value: project.name,
    error: null,
    failed: false,
    saving: false,
  };
  const inSelectedGroup = selectedGroupProjectId() === project.id;
  focusAfterRender(inSelectedGroup ? '#project-editor-input' : '#rail-project-rename-input', true);
  render();
}

async function suggestedNewProjectBranch(directory: string | null = null): Promise<string> {
  try {
    const branch = await window.pocockpit.suggestProjectBranch(directory);
    if (branch !== null) {
      return branch;
    }
  } catch (error: unknown) {
    console.error('[pocockpit] failed to suggest a Project Branch:', error);
  }
  return generateProjectBranchName();
}

async function openNewProjectPage(): Promise<void> {
  closeTransientMenus();
  projectEditor = null;
  renameEditor.close();
  const branch = await suggestedNewProjectBranch();
  newProjectPage = createNewProjectDraft(branch);
  settingsPageOpen = false;
  focusAfterRender('#new-project-name');
  render(false);
}

function closeNewProjectPage(): void {
  if (newProjectPage === null) {
    return;
  }
  newProjectPage = null;
  focusAfterRender('#rail-add-project');
  render(false);
}

function openSettingsPage(): void {
  closeTransientMenus();
  projectEditor = null;
  renameEditor.close();
  footprintState = footprintReduce(footprintState, { type: 'cancel-confirm' });
  leaveSpeechVoiceInput();
  settingsPageOpen = true;
  focusAfterRender(`#settings-tab-${footprintState.activeTab}`);
  render(false);
  maybeStartFootprintScan();
  refreshSpeechModelStatus();
}

function closeSettingsPage(): void {
  if (!settingsPageOpen) {
    return;
  }
  settingsPageOpen = false;
  footprintState = footprintReduce(footprintState, { type: 'cancel-confirm' });
  focusAfterRender(`#${SETTINGS_RAIL_BUTTON_ID}`);
  render(false);
}

async function chooseNewProjectDirectory(): Promise<void> {
  if (newProjectPage === null || newProjectPage.saving) {
    return;
  }
  let inspection;
  try {
    inspection = await window.pocockpit.chooseProjectDirectory(newProjectPage.directory);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to open the Project Directory picker:', error);
    return;
  }
  if (inspection === null || (newProjectPage as NewProjectDraft | null) === null) {
    return;
  }
  newProjectPage = applyProjectDirectoryInspection(newProjectPage, inspection);
  if (inspection.ok) {
    const branch = await suggestedNewProjectBranch(inspection.directory);
    if ((newProjectPage as NewProjectDraft | null) !== null) {
      newProjectPage = setNewProjectBranch(newProjectPage, branch);
    }
  }
  focusAfterRender('#new-project-choose-directory');
  render(false);
}

async function rerollNewProjectBranch(): Promise<void> {
  if (newProjectPage === null) {
    return;
  }
  const directory = newProjectPage.directory;
  const branch = await suggestedNewProjectBranch(directory);
  if ((newProjectPage as NewProjectDraft | null) === null) {
    return;
  }
  newProjectPage = setNewProjectBranch(newProjectPage, branch);
  focusAfterRender('#new-project-reroll');
  render(false);
}

async function submitNewProject(): Promise<void> {
  if (newProjectPage === null || newProjectPage.saving) {
    return;
  }
  const validation = validateNewProjectSubmission(newProjectPage);
  newProjectPage = validation.draft;
  if (validation.request === null) {
    focusAfterRender(
      newProjectPage.nameError !== null ? '#new-project-name' : '#new-project-choose-directory',
    );
    render(false);
    return;
  }
  newProjectPage = setNewProjectSaving(newProjectPage, true);
  render(false);
  let result;
  try {
    result = await window.pocockpit.createProjectWithDetails(validation.request);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to create the Project:', error);
    result = {
      ok: false as const,
      reason: 'failed' as const,
      error: NEW_PROJECT_CREATE_FAILED_ERROR,
    };
  }
  if ((newProjectPage as NewProjectDraft | null) === null) {
    return;
  }
  if (!result.ok) {
    const outcome = applyNewProjectCreateFailure(newProjectPage, result);
    newProjectPage = outcome.draft;
    focusAfterRender('#new-project-name');
    render(false);
    if (outcome.rerollBranch) {
      await rerollNewProjectBranch();
    }
    return;
  }
  const created = result.project;
  if (!catalog.projects.some((project) => project.id === created.id)) {
    catalog = { ...catalog, projects: [...catalog.projects, created] };
  }
  catalog = { ...catalog, selectedProjectId: created.id };
  view = selectProjectInSidebar(view, created.id);
  window.pocockpit.selectProject(created.id);
  overviewProjectOverride = created.id;
  newProjectPage = null;
  activeMainTab = 'project';
  focusAfterRender(`#${railProjectButtonId(created.id)}`);
  render(false);
}

function renderFootprintIfVisible(): void {
  if (settingsPageOpen && footprintState.activeTab === 'footprint') {
    renderSettingsPaneDom();
  }
}

function applySpeechModelStatus(status: SpeechModelStatus): void {
  speechModelStatus = status;
  renderSpeechIfVisible();
  if (draftUi.draft !== null) {
    renderDraftPane();
  }
}

function renderSpeechIfVisible(): void {
  if (settingsPageOpen && footprintState.activeTab === 'speech') {
    renderSettingsPaneDom();
  }
}

function refreshSpeechModelStatus(): void {
  void window.pocockpit.getSpeechModelStatus().then(applySpeechModelStatus);
}

function startSpeechModelDownload(): void {
  speechModelStatus = { state: 'downloading', percent: 0 };
  renderSpeechIfVisible();
  void window.pocockpit.startSpeechModelDownload({ modelId: SPEECH_MODEL_ID }).then(
    (result) => {
      if (!result.ok) {
        refreshSpeechModelStatus();
      }
    },
    () => {
      refreshSpeechModelStatus();
    },
  );
}

function maybeStartFootprintScan(): void {
  if (footprintScanInFlight || !footprintState.scanning) {
    return;
  }
  footprintScanInFlight = true;
  void window.pocockpit.scanFootprint().then(
    (result) => {
      footprintScanInFlight = false;
      footprintState = footprintReduce(
        footprintState,
        result.ok
          ? { type: 'scan-succeeded', report: result.report }
          : { type: 'scan-failed', error: result.error },
      );
      renderFootprintIfVisible();
    },
    () => {
      footprintScanInFlight = false;
      footprintState = footprintReduce(footprintState, {
        type: 'scan-failed',
        error: FOOTPRINT_SCAN_FAILED_ERROR,
      });
      renderFootprintIfVisible();
    },
  );
}

function refreshFootprint(): void {
  footprintState = footprintReduce(footprintState, { type: 'refresh-requested' });
  renderSettingsPaneDom();
  maybeStartFootprintScan();
}

function selectFootprintGroup(group: FootprintGroupId): void {
  footprintState = footprintReduce(footprintState, { type: 'select-group', group });
  renderSettingsPaneDom();
}

function requestFootprintRemove(itemId: string): void {
  footprintState = footprintReduce(footprintState, { type: 'request-item-confirm', id: itemId });
  if (footprintState.pendingConfirm === null) {
    return;
  }
  renderSettingsPaneDom();
  document.getElementById('footprint-confirm-remove')?.focus({ preventScroll: true });
}

function requestFootprintGroupRemove(group: FootprintGroupId): void {
  footprintState = footprintReduce(footprintState, { type: 'request-group-confirm', group });
  if (footprintState.pendingConfirm === null) {
    return;
  }
  renderSettingsPaneDom();
  document.getElementById('footprint-confirm-group-remove')?.focus({ preventScroll: true });
}

function cancelFootprintRemove(): void {
  const pending = footprintState.pendingConfirm;
  if (pending === null) {
    return;
  }
  footprintState = footprintReduce(footprintState, { type: 'cancel-confirm' });
  renderSettingsPaneDom();
  if (pending.kind === 'item') {
    const target = Array.from(
      document.querySelectorAll<HTMLElement>('[data-action="remove"]'),
    ).find((element) => element.dataset['item'] === pending.id);
    target?.focus({ preventScroll: true });
    return;
  }
  document.getElementById('footprint-clean-safe-items')?.focus({ preventScroll: true });
}

function confirmFootprintRemove(): void {
  if (footprintCleanupInFlight) {
    return;
  }
  const pending = footprintState.pendingConfirm;
  const request = footprintState.pendingCleanup;
  if (pending === null || request === null) {
    return;
  }
  const group = footprintState.selectedGroup;
  footprintState = footprintReduce(footprintState, { type: 'cleanup-started' });
  footprintCleanupInFlight = true;
  renderSettingsPaneDom();
  void window.pocockpit.cleanupFootprint(request).then(
    (result) => {
      footprintCleanupInFlight = false;
      footprintState = footprintReduce(footprintState, {
        type: 'cleanup-completed',
        group,
        result,
      });
      renderFootprintIfVisible();
    },
    () => {
      footprintCleanupInFlight = false;
      footprintState = footprintReduce(footprintState, {
        type: 'cleanup-completed',
        group,
        result: { ok: false, error: FOOTPRINT_CLEANUP_FAILED_ERROR },
      });
      renderFootprintIfVisible();
    },
  );
}

function copyFootprintCommand(item: FootprintItem): void {
  if (item.command === undefined || item.command.length === 0) {
    return;
  }
  window.pocockpit.writeClipboardText(item.command);
  footprintState = footprintReduce(footprintState, { type: 'copy-command', itemId: item.id });
  renderSettingsPaneDom();
  if (footprintCopyTimer !== null) {
    window.clearTimeout(footprintCopyTimer);
  }
  footprintCopyTimer = window.setTimeout(() => {
    footprintCopyTimer = null;
    footprintState = footprintReduce(footprintState, { type: 'clear-copied' });
    renderFootprintIfVisible();
  }, FOOTPRINT_COPY_FEEDBACK_MS);
}

function renderSettingsPaneDom(): void {
  if (!settingsPageOpen) {
    settingsPane.hidden = true;
    settingsPane.replaceChildren();
    return;
  }
  settingsPane.hidden = false;
  renderSettingsPage(settingsPane, {
    activeTab: footprintState.activeTab,
    footprint: {
      state: footprintState,
      actions: {
        refresh: refreshFootprint,
        selectGroup: selectFootprintGroup,
        copyCommand: copyFootprintCommand,
        requestRemove: requestFootprintRemove,
        requestGroupRemove: requestFootprintGroupRemove,
        cancelRemove: cancelFootprintRemove,
        confirmRemove: confirmFootprintRemove,
      },
    },
    speech: {
      status: speechModelStatus,
      actions: { download: startSpeechModelDownload },
    },
    actions: {
      close: closeSettingsPage,
      selectTab: (tab: SettingsTabId): void => {
        footprintState = footprintReduce(footprintState, { type: 'select-tab', tab });
        renderSettingsPaneDom();
        maybeStartFootprintScan();
        if (tab === 'speech') {
          refreshSpeechModelStatus();
        }
      },
    },
  });
}

function renderNewProjectPaneDom(): void {
  if (newProjectPage === null) {
    newProjectPane.hidden = true;
    newProjectPane.replaceChildren();
    return;
  }
  newProjectPane.hidden = false;
  renderNewProjectPane(newProjectPane, {
    draft: newProjectPage,
    actions: {
      cancel: closeNewProjectPage,
      chooseDirectory: (): void => {
        void chooseNewProjectDirectory();
      },
      reroll: (): void => {
        void rerollNewProjectBranch();
      },
      create: (): void => {
        void submitNewProject();
      },
      onNameInput: (value: string): void => {
        if (newProjectPage !== null) {
          newProjectPage = setNewProjectName(newProjectPage, value);
        }
      },
      onNoteInput: (value: string): void => {
        if (newProjectPage !== null) {
          newProjectPage = setNewProjectNote(newProjectPage, value);
        }
      },
    },
  });
}

function updateProjectEditorDom(): void {
  const editor = projectEditor;
  if (editor === null) {
    return;
  }
  const validation = validateProjectNameDraft(editor.value);
  const error = editor.error ?? (editor.failed ? PROJECT_RENAME_FAILED_ERROR : validation.error);
  const input =
    document.getElementById('project-editor-input') ??
    document.getElementById('rail-project-rename-input');
  const counter =
    document.getElementById('project-editor-counter') ??
    document.getElementById('rail-project-rename-counter');
  const errorElement =
    document.getElementById('project-editor-error') ??
    document.getElementById('rail-project-rename-error');
  const save =
    document.getElementById('project-editor-save') ??
    document.getElementById('rail-project-rename-save');
  if (input instanceof HTMLInputElement && input.value !== editor.value) {
    input.value = editor.value;
  }
  if (input instanceof HTMLInputElement) {
    input.classList.toggle('invalid', error !== null);
    input.setAttribute('aria-invalid', String(error !== null));
  }
  if (errorElement !== null) {
    errorElement.textContent = error ?? '';
    errorElement.hidden = error === null;
  }
  if (counter !== null) {
    counter.textContent = projectNameCounterLabel(editor.value);
    counter.classList.toggle('over', projectNameCounterOver(editor.value));
  }
  if (save instanceof HTMLButtonElement) {
    save.disabled = editor.saving || !validation.canSave;
  }
}

function projectEditorInputHandlers(input: HTMLInputElement): void {
  input.addEventListener('input', () => {
    if (projectEditor === null) {
      return;
    }
    projectEditor.value = input.value;
    projectEditor.error = null;
    projectEditor.failed = false;
    updateProjectEditorDom();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void commitProjectEditor();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelProjectEditor();
    }
  });
}

function createProjectEditorFooter(
  errorId: string,
  counterId: string,
): {
  foot: HTMLDivElement;
  error: HTMLSpanElement;
  counter: HTMLSpanElement;
} {
  const foot = createElement('div', 'editor-foot');
  const error = createElement('span', 'editor-error');
  error.id = errorId;
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const counter = createElement('span', 'editor-counter');
  counter.id = counterId;
  foot.append(error, counter);
  return { foot, error, counter };
}

function renderProjectEditorHead(): HTMLElement {
  const editor = projectEditor;
  const head = document.createElement('div');
  head.className = 'list-head session-list-head project-editor-head';
  if (editor === null) {
    return head;
  }
  head.append(createElement('div', 'project-editor-title', 'Rename Project'));
  const validation = validateProjectNameDraft(editor.value);
  const error = editor.error ?? (editor.failed ? PROJECT_RENAME_FAILED_ERROR : validation.error);
  const input = createElement('input', `inline-input${error !== null ? ' invalid' : ''}`);
  input.type = 'text';
  input.id = 'project-editor-input';
  input.dataset['editorInput'] = 'project';
  input.placeholder = 'Project name';
  input.setAttribute('aria-label', 'Project name');
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.value = editor.value;
  input.setAttribute('aria-invalid', String(error !== null));
  projectEditorInputHandlers(input);
  const { foot } = createProjectEditorFooter('project-editor-error', 'project-editor-counter');
  const actions = createElement('div', 'editor-actions');
  const cancel = createButton('Cancel', 'btn btn-small');
  cancel.dataset['action'] = 'cancel-project-editor';
  cancel.disabled = editor.saving;
  cancel.addEventListener('click', () => {
    cancelProjectEditor();
  });
  const save = createButton('Save', 'btn btn-primary btn-small');
  save.id = 'project-editor-save';
  save.dataset['action'] = 'save-project-editor';
  save.disabled = editor.saving || !validation.canSave;
  save.addEventListener('click', () => {
    void commitProjectEditor();
  });
  actions.append(cancel, save);
  head.append(input, foot, actions);
  return head;
}

function renderRailRenameOverlay(): HTMLElement | null {
  const editor = projectEditor;
  if (editor === null) {
    return null;
  }
  const project = catalog.projects.find((entry) => entry.id === editor.projectId);
  if (project === undefined) {
    return null;
  }
  const width = 284;
  const left = Math.max(8, Math.min(editor.x ?? 64, Math.max(8, window.innerWidth - width - 8)));
  const top = Math.max(8, Math.min(editor.y ?? 80, Math.max(8, window.innerHeight - 180)));
  const overlay = createElement('div', 'menu rail-rename-menu inline-create');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', `Rename Project ${project.name}`);
  overlay.style.left = `${String(left)}px`;
  overlay.style.top = `${String(top)}px`;
  overlay.append(createElement('div', 'inline-create-title', 'Rename Project'));
  const validation = validateProjectNameDraft(editor.value);
  const error = editor.error ?? (editor.failed ? PROJECT_RENAME_FAILED_ERROR : validation.error);
  const input = createElement('input', `inline-input${error !== null ? ' invalid' : ''}`);
  input.type = 'text';
  input.id = 'rail-project-rename-input';
  input.dataset['railRenameInput'] = 'true';
  input.placeholder = 'Project name';
  input.setAttribute('aria-label', 'Project name');
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.value = editor.value;
  input.setAttribute('aria-invalid', String(error !== null));
  projectEditorInputHandlers(input);
  const { foot } = createProjectEditorFooter(
    'rail-project-rename-error',
    'rail-project-rename-counter',
  );
  const actions = createElement('div', 'editor-actions');
  const cancel = createButton('Cancel', 'btn btn-small');
  cancel.dataset['action'] = 'rail-rename-cancel';
  cancel.disabled = editor.saving;
  cancel.addEventListener('click', () => {
    cancelProjectEditor();
  });
  const save = createButton('Save', 'btn btn-primary btn-small');
  save.id = 'rail-project-rename-save';
  save.dataset['action'] = 'rail-rename-save';
  save.disabled = editor.saving || !validation.canSave;
  save.addEventListener('click', () => {
    void commitProjectEditor();
  });
  actions.append(cancel, save);
  overlay.append(input, foot, actions);
  return overlay;
}

async function archiveProjectFlow(projectId: string): Promise<void> {
  void projectOverviewPane.flushPending();
  const project = catalog.projects.find((entry) => entry.id === projectId);
  if (project === undefined || project.archived) {
    return;
  }
  const wasViewed =
    archiveView === null &&
    draftUi.draft === null &&
    computeProjection().sessionList.project.id === projectId;
  let ok = false;
  try {
    ok = await window.pocockpit.archiveProject(projectId);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to archive the Project:', error);
    return;
  }
  if (!ok) {
    return;
  }
  if (wasViewed) {
    archiveView = { kind: 'project', projectId };
  }
  render(false);
}

async function unarchiveProjectFlow(projectId: string): Promise<void> {
  let ok = false;
  try {
    ok = await window.pocockpit.unarchiveProject(projectId);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to unarchive the Project:', error);
    return;
  }
  if (!ok) {
    return;
  }
  archiveView = null;
  archivedExpandedByGroup.delete(groupKeyFor(projectId));
  activeMainTab = 'conversation';
  render();
}

function archiveBoxIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shapes: readonly (readonly [string, Record<string, string>])[] = [
    ['path', { d: 'M2.5 3.5h11v3h-11z' }],
    ['path', { d: 'M3.5 6.5h9v6h-9z' }],
    ['path', { d: 'M6.5 9.2h3' }],
  ];
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      node.setAttribute(key, value);
    }
    node.setAttribute('fill', 'none');
    node.setAttribute('stroke', 'currentColor');
    node.setAttribute('stroke-width', '1.3');
    node.setAttribute('stroke-linecap', 'round');
    node.setAttribute('stroke-linejoin', 'round');
    svg.append(node);
  }
  return svg;
}

function archiveSessionCountLabel(count: number): string {
  return count === 1 ? '1 Session' : `${String(count)} Sessions`;
}

function formatArchiveTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toISOString().slice(0, 16).replace('T', ' ');
}

function archivePill(): HTMLElement {
  const pill = createElement('span', 'pill-archived');
  const dot = createElement('span', 'pill-dot');
  dot.setAttribute('aria-hidden', 'true');
  pill.append(dot, document.createTextNode('Archived'));
  return pill;
}

function renderArchiveOverview(entries: readonly ArchivedProjectEntry[]): HTMLElement {
  const page = createElement('div', 'archive-page');
  const header = createElement('div', 'archive-page-header');
  const title = createElement('h1', 'ap-title', 'Archived Projects');
  const badge = createElement('span', 'archive-count-badge', String(entries.length));
  badge.title = `${String(entries.length)} archived ${entries.length === 1 ? 'Project' : 'Projects'}`;
  header.append(title, badge);
  const meta = createElement('div', 'archive-meta', 'Read-only · Sessions stay on disk');
  page.append(header, meta);
  if (entries.length === 0) {
    const empty = createElement('div', 'archive-empty');
    empty.append(
      createElement('div', 'archive-empty-title', 'There are none yet.'),
      createElement(
        'div',
        'archive-empty-desc',
        'Projects you archive will appear here, read-only, with their Sessions kept on disk.',
      ),
    );
    page.append(empty);
    return page;
  }
  const list = createElement('div', 'archive-project-list');
  for (const entry of entries) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'archive-project-row';
    row.dataset['projectId'] = entry.id;
    row.title = `Open archived project ${entry.name}`;
    row.append(
      createElement('span', 'ap-avatar', entry.initial),
      (() => {
        const main = createElement('span', 'ap-row-main');
        main.append(
          createElement('span', 'ap-row-name', entry.name),
          createElement(
            'span',
            'ap-row-sub',
            `Archived recently · ${archiveSessionCountLabel(entry.sessionCount)}`,
          ),
        );
        return main;
      })(),
      createElement('span', 'ap-row-arrow', '›'),
    );
    row.querySelector<HTMLElement>('.ap-avatar')?.setAttribute('aria-hidden', 'true');
    row.querySelector<HTMLElement>('.ap-row-arrow')?.setAttribute('aria-hidden', 'true');
    row.addEventListener('click', () => {
      archiveView = { kind: 'project', projectId: entry.id };
      render(false);
    });
    row.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeTransientMenus();
      projectMenu = {
        projectId: entry.id,
        origin: 'rail',
        x: event.clientX,
        y: event.clientY,
      };
      render(false);
    });
    list.append(row);
  }
  page.append(list);
  return page;
}

function renderArchivedProjectPage(entry: ArchivedProjectEntry): HTMLElement {
  const page = createElement('div', 'archive-page');
  const header = createElement('div', 'archive-page-header');
  const back = createElement('button', 'archive-back', '← Archived Projects');
  back.type = 'button';
  back.title = 'Back to Archived Projects';
  back.addEventListener('click', () => {
    archiveView = { kind: 'overview' };
    render(false);
  });
  const name = createElement('h1', 'ap-title', entry.name);
  const spacer = createElement('span', 'ap-spacer');
  const unarchive = createButton('Unarchive Project', 'btn btn-primary');
  unarchive.dataset['action'] = 'unarchive-project';
  unarchive.dataset['projectId'] = entry.id;
  unarchive.addEventListener('click', () => {
    void unarchiveProjectFlow(entry.id);
  });
  header.append(back, name, archivePill(), spacer, unarchive);
  const meta = createElement(
    'div',
    'archive-meta',
    `Archived recently · ${archiveSessionCountLabel(entry.sessionCount)} · Read-only`,
  );
  const rows = createElement('div', 'archive-rows');
  rows.setAttribute('role', 'list');
  for (const session of entry.sessions) {
    const row = createElement('div', 'archive-row');
    row.setAttribute('role', 'listitem');
    row.setAttribute('aria-readonly', 'true');
    row.dataset['sessionId'] = session.id;
    const main = createElement('div', 'archive-row-main');
    const titleRow = createElement('div', 'archive-row-title');
    titleRow.append(createElement('span', '', session.title));
    if (session.archivedEarlier) {
      titleRow.append(createElement('span', 'pill-earlier', 'Archived earlier'));
    }
    const pathRow = createElement('div', 'archive-row-path');
    pathRow.append(
      createElement('span', 'field-label', 'Working Directory'),
      createElement('span', 'mono', session.workingDirectory),
    );
    main.append(titleRow, pathRow);
    const metaRow = createElement('div', 'archive-row-meta');
    metaRow.append(createElement('span', '', `Updated ${formatArchiveTime(session.modifiedAt)}`));
    row.append(main, metaRow);
    rows.append(row);
  }
  page.append(header, meta, rows);
  return page;
}

function renderArchivePane(): void {
  if (archiveView === null) {
    archivePane.replaceChildren();
    return;
  }
  const entries = archivedProjectEntries(catalog.projects, catalog.sessions);
  const currentView = archiveView;
  if (currentView.kind === 'overview') {
    archivePane.replaceChildren(renderArchiveOverview(entries));
    return;
  }
  const entry = entries.find((candidate) => candidate.id === currentView.projectId);
  if (entry === undefined) {
    archivePane.replaceChildren(renderArchiveOverview(entries));
    return;
  }
  archivePane.replaceChildren(renderArchivedProjectPage(entry));
}

function renderRail(projection: SidebarProjection): void {
  const projectList = document.createElement('div');
  projectList.className = 'rail-projects';
  projectList.setAttribute('aria-label', 'Project list');
  for (const project of projection.projects) {
    if (project.ungrouped || project.id === null) {
      continue;
    }
    const projectId = project.id;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = railProjectButtonId(projectId);
    button.className = `rail-btn project-rail-btn${project.selected ? ' selected' : ''}`;
    button.dataset['projectId'] = projectId;
    button.setAttribute('aria-pressed', String(project.selected));
    const countLabel =
      project.sessionCount === 1
        ? '1 active session'
        : `${String(project.sessionCount)} active sessions`;
    const projectState =
      project.attention === undefined ? '' : ` — ${attentionLabel(project.attention)}`;
    button.title = `${project.name} — ${countLabel}${projectState}`;
    button.setAttribute(
      'aria-label',
      project.attention === undefined
        ? project.name
        : `${project.name} (${attentionLabel(project.attention)})`,
    );
    if (project.selected) {
      button.setAttribute('aria-current', 'true');
    }
    button.append(createElement('span', 'rail-initial', project.initial));
    const railDotClass = projectAttentionDotClass(project.attention);
    if (railDotClass !== null) {
      const dot = document.createElement('span');
      dot.className = railDotClass;
      dot.setAttribute('aria-hidden', 'true');
      button.append(dot);
    }
    button.addEventListener('click', () => {
      selectRailGroup(projectId);
    });
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeTransientMenus();
      projectMenu = {
        projectId,
        origin: 'rail',
        x: event.clientX,
        y: event.clientY,
      };
      render();
    });
    projectList.append(button);
  }

  const ungrouped = projection.projects.find((project) => project.ungrouped);
  const ungroupedRow = document.createElement('div');
  ungroupedRow.className = 'rail-ungrouped-row';
  if (ungrouped !== undefined) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'rail-ungrouped';
    button.className = `rail-btn rail-ungrouped${ungrouped.selected ? ' selected' : ''}`;
    button.dataset['ungrouped'] = 'true';
    button.setAttribute('aria-pressed', String(ungrouped.selected));
    const countLabel =
      ungrouped.sessionCount === 1
        ? '1 active session'
        : `${String(ungrouped.sessionCount)} active sessions`;
    const ungroupedState =
      ungrouped.attention === undefined ? '' : ` — ${attentionLabel(ungrouped.attention)}`;
    button.title = `Ungrouped — ${countLabel}${ungroupedState}`;
    button.setAttribute(
      'aria-label',
      ungrouped.attention === undefined
        ? 'Ungrouped'
        : `Ungrouped (${attentionLabel(ungrouped.attention)})`,
    );
    if (ungrouped.selected) {
      button.setAttribute('aria-current', 'true');
    }
    button.textContent = '∅';
    const railDotClass = projectAttentionDotClass(ungrouped.attention);
    if (railDotClass !== null) {
      const dot = document.createElement('span');
      dot.className = railDotClass;
      dot.setAttribute('aria-hidden', 'true');
      button.append(dot);
    }
    button.addEventListener('click', () => {
      selectRailGroup(null);
    });
    ungroupedRow.append(button);
  }

  const bottom = document.createElement('div');
  bottom.className = 'rail-bottom';
  const archivedButton = document.createElement('button');
  archivedButton.type = 'button';
  archivedButton.id = 'rail-archived-projects';
  archivedButton.className = `rail-btn rail-archived-btn${archiveView !== null ? ' active' : ''}`;
  archivedButton.title = 'Archived Projects';
  archivedButton.setAttribute('aria-label', 'Archived Projects');
  archivedButton.setAttribute('aria-current', archiveView !== null ? 'page' : 'false');
  archivedButton.append(archiveBoxIcon());
  archivedButton.addEventListener('click', () => {
    closeTransientMenus();
    projectEditor = null;
    renameEditor.close();
    newProjectPage = null;
    settingsPageOpen = false;
    overviewProjectOverride = null;
    leaveDraftThen(() => {
      archiveView = { kind: 'overview' };
      focusAfterRender('#rail-archived-projects');
      render(false);
    });
  });
  const divider = document.createElement('div');
  divider.className = 'rail-divider';
  divider.setAttribute('role', 'separator');
  const foot = document.createElement('div');
  foot.className = 'rail-foot';
  const add = createButton('+', 'rail-btn rail-add');
  add.id = 'rail-add-project';
  add.title = '+ New Project';
  add.setAttribute('aria-label', '+ New Project');
  add.addEventListener('click', () => {
    void openNewProjectPage();
  });
  const settings = document.createElement('button');
  settings.type = 'button';
  settings.className = 'rail-btn rail-settings';
  settings.id = SETTINGS_RAIL_BUTTON_ID;
  applySettingsTriggerState(settings, settingsPageOpen);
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
    if (settingsPageOpen) {
      closeSettingsPage();
    } else {
      openSettingsPage();
    }
  });
  foot.append(add, settings);
  bottom.append(archivedButton, divider, foot);

  const activeElement = document.activeElement;
  const focusedRailId =
    activeElement instanceof HTMLElement &&
    rail.contains(activeElement) &&
    activeElement.id.length > 0
      ? activeElement.id
      : null;
  rail.replaceChildren(projectList, ungroupedRow, bottom);
  if (focusedRailId !== null) {
    const replacement = document.getElementById(focusedRailId);
    if (replacement !== null && rail.contains(replacement)) {
      replacement.focus({ preventScroll: true });
    }
  }
}

function renderSessionList(projection: SidebarProjection): void {
  const model = projection.sessionList;
  sessionList.hidden = false;
  const project = model.project;
  sessionList.setAttribute('aria-label', `Sessions in ${project.name}`);

  const editingSelected = projectEditor?.projectId === project.id;
  const head = editingSelected ? renderProjectEditorHead() : document.createElement('div');
  if (!editingSelected) {
    head.className = 'session-list-head list-head';
    const headTop = createElement('div', 'list-head-top');
    const headText = createElement('div', 'list-head-text');
    const title = createElement('h2', 'list-title', project.name);
    title.title = project.name;
    headText.append(title);
    const headActions = createElement('div', 'list-head-actions');
    if (!project.ungrouped && project.id !== null) {
      const menuProjectId = project.id;
      const kebab = createElement('button', 'icon-btn');
      kebab.type = 'button';
      kebab.dataset['action'] = 'toggle-project-menu';
      kebab.setAttribute('aria-haspopup', 'menu');
      const menuOpen = projectMenu?.projectId === project.id;
      kebab.setAttribute('aria-expanded', String(menuOpen));
      kebab.setAttribute('aria-label', 'Project actions');
      kebab.title = 'Project actions';
      kebab.append(kebabIcon());
      kebab.addEventListener('click', (event) => {
        event.stopPropagation();
        const rect = kebab.getBoundingClientRect();
        const opening = !menuOpen;
        closeTransientMenus();
        if (opening) {
          projectMenu = {
            projectId: menuProjectId,
            origin: 'header',
            x: Math.max(8, rect.right - 168),
            y: rect.bottom + 4,
          };
        }
        focusAfterRender('[data-action="toggle-project-menu"]');
        render(false);
      });
      headActions.append(kebab);
    }
    headTop.append(headText, headActions);
    head.append(headTop);
    if (model.workingDirectoriesLabel !== null) {
      head.append(createElement('div', 'list-summary', model.workingDirectoriesLabel));
    }
  }

  const newSessionWrap = createElement('div', 'list-new-session');
  if (!editingSelected) {
    const newSession = document.createElement('button');
    newSession.type = 'button';
    newSession.id = 'new-session-btn';
    newSession.className = 'new-session-btn';
    newSession.dataset['action'] = 'open-draft';
    newSession.setAttribute('aria-label', '+ New Session');
    newSession.append(createElement('span', 'plus', '+'), document.createTextNode(' New Session'));
    newSession.addEventListener('click', () => {
      openNewSessionDraft(model.project.id);
    });
    newSessionWrap.append(newSession);
  }

  const scroll = document.createElement('div');
  scroll.className = 'session-list-scroll';
  scroll.setAttribute('role', 'list');
  if (model.rows.length === 0) {
    const empty = createElement('div', 'list-empty');
    const emptyMessage = model.emptyMessage.length > 0 ? model.emptyMessage : 'No Sessions yet';
    empty.append(createElement('p', '', emptyMessage));
    const emptyNew = createButton('New Session', 'btn btn-small');
    emptyNew.dataset['action'] = 'open-draft';
    emptyNew.addEventListener('click', () => {
      openNewSessionDraft(model.project.id);
    });
    empty.append(emptyNew);
    scroll.append(empty);
  } else {
    for (const row of model.rows) {
      scroll.append(renderSessionRow(row, model.project.id, false));
    }
  }

  const parts: HTMLElement[] = [head];
  if (!editingSelected) {
    parts.push(newSessionWrap);
  }
  parts.push(scroll);
  parts.push(renderArchivedSection(projection, model.project.id));
  const activeRowId = focusedSessionRowId();
  sessionList.replaceChildren(...parts);
  if (activeRowId !== null) {
    focusSessionRow(activeRowId);
  }
}

function closeTransientMenus(): void {
  projectMenu = null;
  draftProjectMenuOpen = false;
  dirChooserOpen = false;
}

function projectEditorReturnFocus(
  origin: 'rail' | 'header' | 'draft',
  projectId: string | null,
): string {
  if (origin === 'draft') {
    return '#draft-project-trigger';
  }
  if (origin === 'rail' && projectId !== null) {
    return `#${railProjectButtonId(projectId)}`;
  }
  return '[data-action="toggle-project-menu"]';
}

async function commitProjectEditor(): Promise<void> {
  const editor = projectEditor;
  if (editor === null || editor.saving) {
    return;
  }
  const project = catalog.projects.find((entry) => entry.id === editor.projectId);
  if (project === undefined) {
    projectEditor = null;
    render();
    return;
  }
  const submission = resolveProjectRenameSubmission(editor.value, project.name);
  if (submission.kind === 'invalid') {
    editor.error = validateProjectNameDraft(editor.value).error;
    editor.failed = false;
    updateProjectEditorDom();
    const input = document.getElementById(
      editor.origin === 'rail' && selectedGroupProjectId() !== editor.projectId
        ? 'rail-project-rename-input'
        : 'project-editor-input',
    );
    input?.focus({ preventScroll: true });
    return;
  }
  if (submission.kind === 'unchanged') {
    projectEditor = null;
    focusAfterRender(projectEditorReturnFocus(editor.origin, project.id));
    render(false);
    return;
  }
  editor.saving = true;
  editor.error = null;
  editor.failed = false;
  updateProjectEditorDom();
  let ok = false;
  try {
    ok = await window.pocockpit.renameProject(project.id, submission.name);
  } catch {
    ok = false;
  }
  if (projectEditor !== editor) {
    return;
  }
  editor.saving = false;
  if (ok) {
    projectEditor = null;
    focusAfterRender(projectEditorReturnFocus(editor.origin, project.id));
    render(false);
    return;
  }
  editor.failed = true;
  updateProjectEditorDom();
  const input = document.getElementById(
    editor.origin === 'rail' && selectedGroupProjectId() !== editor.projectId
      ? 'rail-project-rename-input'
      : 'project-editor-input',
  );
  input?.focus({ preventScroll: true });
}

function cancelProjectEditor(): void {
  const editor = projectEditor;
  if (editor === null || editor.saving) {
    return;
  }
  projectEditor = null;
  focusAfterRender(projectEditorReturnFocus(editor.origin, editor.projectId));
  render(false);
}

async function moveSessionToProject(sessionId: string, projectId: string | null): Promise<void> {
  const destination = projectDestinationName(catalog.projects, projectId);
  let ok = false;
  try {
    ok = await window.pocockpit.moveSession(sessionId, projectId);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to move the Session:', error);
    return;
  }
  if (ok) {
    showToast(`Moved to ${destination} — Working Directory and transcript unchanged.`);
  }
}

function renderSessionHeader(): void {
  const focusedId = catalog.focusedSessionId;
  const session =
    focusedId === null ? undefined : catalog.sessions.find((entry) => entry.id === focusedId);
  if (
    archiveView !== null ||
    draftUi.draft !== null ||
    newProjectPage !== null ||
    overviewProjectOverride !== null ||
    settingsPageOpen ||
    session === undefined
  ) {
    sessionHeader.hidden = true;
    sessionHeader.replaceChildren();
    return;
  }
  sessionHeader.hidden = false;
  const isProject = catalog.projects.some((project) => project.id === session.projectId);
  const projectName = projectDestinationName(catalog.projects, session.projectId);
  const meta = createElement('div', 'session-header-meta');
  const pill = createElement('span', `project-pill${isProject ? '' : ' is-ungrouped'}`);
  pill.title = 'Project';
  const pillDot = createElement('span', 'pill-dot');
  pillDot.setAttribute('aria-hidden', 'true');
  pill.append(pillDot, createElement('span', 'pill-label', projectName));
  const titleRow = createElement('div', 'session-title-row');
  const title = createElement('h1', 'session-title', session.title);
  title.title = session.title;
  titleRow.append(title);
  const workdir = createElement('span', 'workdir-inline');
  workdir.title = session.workingDirectory;
  workdir.append(createFolderIcon());
  const code = document.createElement('code');
  code.textContent = session.workingDirectory;
  workdir.append(code);
  meta.append(pill, titleRow, workdir);
  sessionHeader.replaceChildren(meta);
}

function showToast(message: string): void {
  toastSequence += 1;
  const id = toastSequence;
  toastState = { id, message };
  renderToast();
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastTimer = null;
    if (toastState?.id === id) {
      toastState = null;
      renderToast();
    }
  }, 3000);
}

function renderToast(): void {
  if (toastState === null) {
    toastRoot.replaceChildren();
    return;
  }
  const toast = createElement('div', 'toast');
  toast.setAttribute('role', 'status');
  const dot = createElement('span', 'toast-dot');
  dot.setAttribute('aria-hidden', 'true');
  toast.append(dot, createElement('span', '', toastState.message));
  toastRoot.replaceChildren(toast);
}

function requestDeleteProject(projectId: string, returnFocusSelector: string): void {
  const project = catalog.projects.find((entry) => entry.id === projectId);
  if (project === undefined) {
    return;
  }
  closeTransientMenus();
  deleteConfirm = { projectId, returnFocusSelector };
  focusAfterRender('[data-action="cancel-delete"]');
  render(false);
}

function cancelDeleteProject(): void {
  const pending = deleteConfirm;
  if (pending === null) {
    return;
  }
  deleteConfirm = null;
  focusAfterRender(pending.returnFocusSelector);
  render(false);
}

async function confirmDeleteProject(): Promise<void> {
  const pending = deleteConfirm;
  if (pending === null) {
    return;
  }
  const projectId = pending.projectId;
  deleteConfirm = null;
  const draft = draftUi.draft;
  if (draft?.targetProjectId === projectId) {
    draftUi.draft = setDraftTargetProject(draft, null);
  }
  if (projectEditor?.projectId === projectId) {
    projectEditor = null;
  }
  archivedExpandedByGroup.delete(groupKeyFor(projectId));
  if (archiveView?.kind === 'project' && archiveView.projectId === projectId) {
    archiveView = null;
  }
  projectOverviewPane.forgetProject(projectId);
  projectRepos.delete(projectId);
  projectReposRequested.delete(projectId);
  if (overviewProjectOverride === projectId) {
    overviewProjectOverride = null;
  }
  if (view.selectedProjectId === projectId) {
    view = { ...view, selectedProjectId: null };
  }
  let ok = false;
  try {
    ok = await window.pocockpit.deleteProject(projectId);
  } catch (error: unknown) {
    console.error('[pocockpit] failed to delete the Project:', error);
  }
  if (ok) {
    catalog = {
      ...catalog,
      projects: catalog.projects.filter((project) => project.id !== projectId),
      sessions: catalog.sessions.map((session) =>
        session.projectId === projectId ? { ...session, projectId: null } : session,
      ),
      selectedProjectId: catalog.selectedProjectId === projectId ? null : catalog.selectedProjectId,
    };
  }
  const fallback = draftUi.draft !== null ? '#draft-project-trigger' : '#rail-ungrouped';
  focusAfterRender(ok ? fallback : pending.returnFocusSelector);
  render(false);
}

function cycleDeleteModalFocus(backward: boolean): void {
  const buttons = [
    ...overlayRoot.querySelectorAll<HTMLButtonElement>('.modal-actions button:not(:disabled)'),
  ];
  if (buttons.length === 0) {
    return;
  }
  const activeIndex = buttons.findIndex((button) => button === document.activeElement);
  const nextIndex =
    activeIndex === -1 ? 0 : wrapIndex(activeIndex, buttons.length, backward ? -1 : 1);
  buttons[nextIndex]?.focus({ preventScroll: true });
}

function buildMenuButton(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.setAttribute('role', 'menuitem');
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

function renderProjectMenu(): HTMLElement | null {
  if (projectMenu === null) {
    return null;
  }
  const project = catalog.projects.find((entry) => entry.id === projectMenu?.projectId);
  if (project === undefined) {
    return null;
  }
  const width = 168;
  const left = Math.max(8, Math.min(projectMenu.x, Math.max(8, window.innerWidth - width - 8)));
  const top = Math.max(8, Math.min(projectMenu.y, Math.max(8, window.innerHeight - 120)));
  const menu = createElement('div', 'menu header-menu');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', `Project actions for ${project.name}`);
  menu.style.left = `${String(Math.round(left))}px`;
  menu.style.top = `${String(Math.round(top))}px`;
  const origin = projectMenu.origin;
  const returnFocusSelector = project.archived
    ? '#rail-archived-projects'
    : origin === 'header'
      ? '[data-action="toggle-project-menu"]'
      : `#${railProjectButtonId(project.id)}`;
  if (project.archived) {
    menu.append(
      buildMenuButton('Unarchive Project', 'menu-item', () => {
        projectMenu = null;
        void unarchiveProjectFlow(project.id);
      }),
      buildMenuSeparator(),
      buildMenuButton('Delete Project', 'menu-item danger-item', () => {
        projectMenu = null;
        requestDeleteProject(project.id, returnFocusSelector);
      }),
    );
    return menu;
  }
  menu.append(
    buildMenuButton('Rename', 'menu-item', () => {
      const { x, y } = projectMenu ?? { x: 64, y: 80 };
      projectMenu = null;
      openProjectRename(project, origin, x, y);
    }),
    buildMenuButton('Archive Project', 'menu-item', () => {
      projectMenu = null;
      render(false);
      void archiveProjectFlow(project.id);
    }),
    buildMenuSeparator(),
    buildMenuButton('Delete Project', 'menu-item danger-item', () => {
      projectMenu = null;
      requestDeleteProject(project.id, returnFocusSelector);
    }),
  );
  return menu;
}

function buildMenuSeparator(): HTMLElement {
  const separator = createElement('div', 'menu-divider');
  separator.setAttribute('role', 'separator');
  return separator;
}

function renderDraftProjectMenu(): HTMLElement | null {
  if (!draftProjectMenuOpen || draftUi.draft === null) {
    return null;
  }
  const trigger = document.getElementById('draft-project-trigger');
  if (trigger === null) {
    return null;
  }
  const rect = trigger.getBoundingClientRect();
  const width = 264;
  const left = Math.max(8, Math.min(rect.left, Math.max(8, window.innerWidth - width - 8)));
  const top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 80));
  const menu = createElement('div', 'menu picker-menu');
  menu.id = 'draft-project-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Project');
  menu.style.left = `${String(Math.round(left))}px`;
  menu.style.top = `${String(Math.round(top))}px`;
  const projection = projectDraft(draftUi.draft, catalog.projects);
  for (const option of projection.projectOptions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu-item project-option';
    button.setAttribute('role', 'menuitemradio');
    button.setAttribute('aria-checked', String(option.selected));
    button.dataset['target'] = option.id ?? '__ungrouped__';
    const glyph = createElement(
      'span',
      `option-glyph${option.ungrouped ? ' ungrouped-glyph' : ''}`,
      option.ungrouped ? '∅' : projectInitials(option.name),
    );
    glyph.setAttribute('aria-hidden', 'true');
    const name = createElement('span', 'option-name', option.name);
    const check = createElement('span', 'menu-check', option.selected ? '✓' : '');
    check.setAttribute('aria-hidden', 'true');
    button.append(glyph, name, check);
    button.addEventListener('click', () => {
      if (draftUi.draft === null) {
        return;
      }
      setDraftTarget(option.id);
    });
    menu.append(button);
  }
  return menu;
}

function renderDirChooser(): HTMLElement | null {
  if (!dirChooserOpen || draftUi.draft === null || draftIsLocked()) {
    return null;
  }
  const trigger = document.getElementById('working-dir-chip');
  if (trigger === null) {
    return null;
  }
  const rect = trigger.getBoundingClientRect();
  const width = 380;
  const left = Math.max(8, Math.min(rect.left, Math.max(8, window.innerWidth - width - 8)));
  const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 220));
  const menu = createElement('div', 'menu dir-chooser');
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', 'Working Directory');
  menu.style.left = `${String(Math.round(left))}px`;
  menu.style.top = `${String(Math.round(top))}px`;
  const head = createElement('div', 'dir-chooser-head');
  head.append(
    createElement('div', 'dir-chooser-title', 'Working Directory'),
    createElement('div', 'dir-chooser-sub', 'Last used directory'),
  );
  menu.append(head);
  const options = createElement('div', 'dir-options');
  if (catalog.lastWorkingDirectory !== null) {
    const lastUsed = catalog.lastWorkingDirectory;
    const option = createElement(
      'button',
      `dir-option${draftUi.draft.workingDirectory === lastUsed ? ' selected' : ''}`,
    );
    option.type = 'button';
    option.dataset['path'] = lastUsed;
    option.append(createFolderIcon());
    const path = createElement('span', 'dir-option-path', lastUsed);
    path.title = lastUsed;
    option.append(
      path,
      createElement('span', 'menu-check', draftUi.draft.workingDirectory === lastUsed ? '✓' : ''),
    );
    option.addEventListener('click', () => {
      chooseDraftWorkingDirectory(lastUsed);
    });
    options.append(option);
  }
  menu.append(options);
  const divider = createElement('div', 'menu-divider');
  divider.setAttribute('role', 'separator');
  const browse = createElement('button', 'menu-item');
  browse.type = 'button';
  browse.setAttribute('role', 'menuitem');
  browse.dataset['action'] = 'browse-working-directory';
  browse.append(createFolderIcon(), createElement('span', '', 'Choose directory…'));
  browse.addEventListener('click', () => {
    dirChooserOpen = false;
    render();
    void browseForDraftWorkingDirectory();
  });
  const clear = createElement('button', 'menu-item');
  clear.type = 'button';
  clear.setAttribute('role', 'menuitem');
  clear.dataset['action'] = 'clear-directory';
  clear.append(createElement('span', '', '× Clear selection'));
  clear.disabled = draftUi.draft.workingDirectory === null;
  clear.addEventListener('click', () => {
    chooseDraftWorkingDirectory(null);
  });
  menu.append(divider, browse, clear);
  return menu;
}

function renderDeleteModal(): HTMLElement | null {
  if (deleteConfirm === null) {
    return null;
  }
  const project = catalog.projects.find((entry) => entry.id === deleteConfirm?.projectId);
  if (project === undefined) {
    return null;
  }
  const count = countProjectSessions(catalog.sessions, project.id);
  const confirmation =
    count > 0
      ? `Delete Project ${project.name}? ${String(count)} Sessions will become Ungrouped.`
      : `Delete Project ${project.name}?`;
  const backdrop = createElement('div', 'modal-backdrop');
  backdrop.dataset['modalBackdrop'] = 'true';
  const dialog = createElement('div', 'modal');
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'delete-dialog-title');
  const title = createElement('h2', 'modal-title', confirmation);
  title.id = 'delete-dialog-title';
  const actions = createElement('div', 'modal-actions');
  const cancel = createButton('Cancel', 'btn');
  cancel.dataset['action'] = 'cancel-delete';
  cancel.addEventListener('click', cancelDeleteProject);
  const confirm = createButton('Delete Project', 'btn btn-danger');
  confirm.dataset['action'] = 'confirm-delete';
  confirm.addEventListener('click', () => {
    void confirmDeleteProject();
  });
  actions.append(cancel, confirm);
  dialog.append(title, actions);
  backdrop.append(dialog);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      cancelDeleteProject();
    }
  });
  return backdrop;
}

function renderOverlays(projection: SidebarProjection): void {
  const nodes: HTMLElement[] = [];
  const menu = renderProjectMenu();
  if (menu !== null) {
    nodes.push(menu);
  }
  const draftMenu = renderDraftProjectMenu();
  if (draftMenu !== null) {
    nodes.push(draftMenu);
  }
  const dirMenu = renderDirChooser();
  if (dirMenu !== null) {
    nodes.push(dirMenu);
  }
  const selectedId = projection.sessionList.project.id;
  const railRename =
    projectEditor !== null && projectEditor.projectId !== selectedId
      ? renderRailRenameOverlay()
      : null;
  if (railRename !== null) {
    nodes.push(railRename);
  }
  const deleteModal = renderDeleteModal();
  if (deleteModal !== null) {
    nodes.push(deleteModal);
  }
  overlayRoot.replaceChildren(...nodes);
}

interface FocusRestore {
  readonly selector: string;
  readonly selectionStart?: number;
  readonly selectionEnd?: number;
}

function captureFocusRestore(): FocusRestore | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return null;
  }
  if (active.id === 'project-editor-input' || active.id === 'rail-project-rename-input') {
    if (active instanceof HTMLInputElement) {
      return {
        selector: `#${active.id}`,
        selectionStart: active.selectionStart ?? active.value.length,
        selectionEnd: active.selectionEnd ?? active.value.length,
      };
    }
    return { selector: `#${active.id}` };
  }
  if (deleteConfirm !== null && active.closest('.modal') !== null) {
    const action = active.dataset['action'];
    if (action !== undefined && action.length > 0) {
      return { selector: `.modal [data-action="${action}"]` };
    }
  }
  return null;
}

function restoreFocusRestore(restore: FocusRestore | null): void {
  if (restore === null) {
    return;
  }
  const target = document.querySelector<HTMLElement>(restore.selector);
  if (target === null) {
    return;
  }
  target.focus({ preventScroll: true });
  if (
    target instanceof HTMLInputElement &&
    restore.selectionStart !== undefined &&
    restore.selectionEnd !== undefined
  ) {
    target.setSelectionRange(restore.selectionStart, restore.selectionEnd);
  }
}

function render(focusTerminal = true): void {
  const focusRestore = captureFocusRestore();
  if (currentPaneMode() !== 'draft') {
    leaveSpeechVoiceInput();
  }
  const projection = computeProjection();
  renderRail(projection);
  renderSessionList(projection);
  renderSessionHeader();
  renderNewProjectPaneDom();
  renderSettingsPaneDom();
  renderDraftPane();
  renderQueuePanel();
  renderDiscardDialog();
  renderOverlays(projection);
  renderToast();
  contextMenu.render();
  renameEditor.render();
  updateProjectEditorDom();
  restoreFocusRestore(focusRestore);
  syncMainPane(focusTerminal);
  applyPendingFocus();
}

function initialMainTabForFocused(snapshot: CatalogSnapshot): MainTab {
  const session =
    snapshot.focusedSessionId === null
      ? undefined
      : snapshot.sessions.find((entry) => entry.id === snapshot.focusedSessionId);
  const projectId = session?.projectId ?? null;
  return mainTabVisibility({
    draftOpen: false,
    focusedSessionId: snapshot.focusedSessionId,
    focusedProjectId: projectId,
  }).defaultTab;
}

function applyCatalog(snapshot: CatalogSnapshot): void {
  const focusChanged = snapshot.focusedSessionId !== catalog.focusedSessionId;
  activeMainTab = mainTabForFocusChange({
    activeTab: activeMainTab,
    focusChanged,
    firstCatalog: !catalogLoaded,
    pendingTab: pendingMainTab,
    initialTab: initialMainTabForFocused(snapshot),
  });
  if (focusChanged) {
    artifactOpenError = null;
    overviewProjectOverride = null;
    resetConversationComposerState();
  }
  catalogLoaded = true;
  pendingMainTab = null;
  const remainingProjectIds = new Set(snapshot.projects.map((project) => project.id));
  for (const project of catalog.projects) {
    if (!remainingProjectIds.has(project.id)) {
      projectOverviewPane.forgetProject(project.id);
      projectRepos.delete(project.id);
      projectReposRequested.delete(project.id);
    }
  }
  const nextCatalogSignature = projectOverviewCatalogSignature(snapshot.projects);
  if (nextCatalogSignature !== overviewCatalogSignature) {
    overviewCatalogSignature = nextCatalogSignature;
    projectReposRequested.clear();
  }
  catalog = snapshot;
  if (
    overviewProjectOverride !== null &&
    !snapshot.projects.some(
      (project) => project.id === overviewProjectOverride && !project.archived,
    )
  ) {
    overviewProjectOverride = null;
  }
  view = { ...view, selectedProjectId: snapshot.selectedProjectId };
  if (
    draftUi.draft !== null &&
    draftUi.draft.targetProjectId !== null &&
    !snapshot.projects.some(
      (project) => project.id === draftUi.draft?.targetProjectId && !project.archived,
    )
  ) {
    draftUi.draft = setDraftTargetProject(draftUi.draft, null);
  }
  const openArchiveView = archiveView;
  if (openArchiveView?.kind === 'project') {
    const archivedProjectId = openArchiveView.projectId;
    if (
      !snapshot.projects.some((project) => project.id === archivedProjectId && project.archived)
    ) {
      archiveView = null;
    }
  }
  if (
    projectEditor !== null &&
    !snapshot.projects.some((project) => project.id === projectEditor?.projectId)
  ) {
    projectEditor = null;
  }
  if (
    projectMenu !== null &&
    !snapshot.projects.some((project) => project.id === projectMenu?.projectId)
  ) {
    projectMenu = null;
  }
  if (
    deleteConfirm !== null &&
    !snapshot.projects.some((project) => project.id === deleteConfirm?.projectId)
  ) {
    deleteConfirm = null;
  }
  contextMenu.close();
  pruneResolvedQuestionnaireDrafts(snapshot);
  pruneResolvedRetroDrafts(snapshot);
  ensureQuestionnaireSnapshot(snapshot.focusedSessionId);
  ensureConversationSnapshot(snapshot.focusedSessionId);
  ensureRetroSnapshot(snapshot.focusedSessionId);
  render(focusChanged);
}

document.addEventListener(
  'pointerdown',
  (event) => {
    if (
      event.target instanceof Element &&
      event.target.closest(
        '.menu, .modal, .modal-backdrop, #draft-project-trigger, #working-dir-chip, [data-action="toggle-project-menu"]',
      ) !== null
    ) {
      return;
    }
    if (projectMenu === null && !draftProjectMenuOpen && !dirChooserOpen) {
      return;
    }
    closeTransientMenus();
    render(false);
  },
  true,
);

document.addEventListener(
  'keydown',
  (event) => {
    if (settingsPageOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (footprintState.pendingConfirm !== null) {
          cancelFootprintRemove();
          return;
        }
        closeSettingsPage();
      }
      return;
    }
    if (deleteConfirm !== null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelDeleteProject();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        cycleDeleteModalFocus(event.shiftKey);
      }
      return;
    }
    if (newProjectPage !== null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeNewProjectPage();
      }
      return;
    }
    if (event.key !== 'Escape') {
      return;
    }
    if (projectMenu !== null || draftProjectMenuOpen || dirChooserOpen) {
      event.preventDefault();
      event.stopPropagation();
      closeTransientMenus();
      render();
    }
  },
  true,
);

emptyNewSessionButton.addEventListener('click', () => {
  openNewSessionDraft();
});

window.addEventListener('beforeunload', () => {
  void projectOverviewPane.flushPending();
  void window.pocockpit.cancelSpeechVoiceInput();
});

window.pocockpit.onCatalogChanged(applyCatalog);
void window.pocockpit.getCatalog().then(applyCatalog);
window.pocockpit.onQuestionnaireChanged(applyQuestionnaireSnapshot);
window.pocockpit.onConversationChanged(applyConversationSnapshot);
window.pocockpit.onRetroChanged(applyRetroSnapshot);
void window.pocockpit.getArtifactSnapshot().then(applyArtifactSnapshot);
window.pocockpit.onSandboxChanged(applySandboxSnapshot);
void window.pocockpit.getSandboxSnapshot().then(applySandboxSnapshot);
window.pocockpit.onSpeechModelChanged(applySpeechModelStatus);
window.pocockpit.onSpeechVoiceChanged(applySpeechVoiceStatus);
refreshSpeechModelStatus();

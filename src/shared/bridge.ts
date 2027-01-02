import { isArtifactKind, isArtifactRef, parseArtifact } from './artifact';
import type { Artifact, ArtifactKind } from './artifact';
import { SANDBOX_NAME_PATTERN } from './attachment-store';
import type { ArtifactSnapshot } from './attachment-store';
import { isDraftSandboxState } from './draft-sandbox';
import type { DraftSandboxStatus } from './draft-sandbox';
import { isRecord } from './record';
import type {
  FootprintCleanupRequest,
  FootprintCleanupResult,
  FootprintScanResult,
} from './footprint';
import { SANDBOX_OPERATION_PHASES, isSandboxObservedState } from './sandbox';
import type {
  SandboxObservation,
  SandboxOperation,
  SandboxSnapshot,
  SessionSandboxAttachment,
} from './sandbox';
import { isQueueIndex, isQueueKind } from './queue';
import type { QueueKind, SessionQueueState } from './queue';
import { normalizeSessionName } from './session';
import type { SessionSummary } from './session';
import type { ThemeMode } from './theme';
import { normalizeOptionalWorkingDirectory, normalizeWorkingDirectory } from './draft';
import { normalizeProjectName, parseInitialRepoPaths, parseOptionalProjectField } from './project';
import { parseProjectTldrRecord } from './project-tldr';
import { isProjectBranch } from './project-branch';
import type { ProjectPullRequest, ProjectRepoState, ProjectReposSnapshot } from './project-repos';
export type { ProjectReposSnapshot } from './project-repos';
import type { ProjectRecord } from './project';
import { parseDraftCommands } from './draft-command';
import type { DraftCommand } from './draft-command';
import { defaultSkillPreferences, normalizeSkillPreferences } from './skills';
import type {
  CommandEntry,
  InvocationCounts,
  SkillEntry,
  SkillInvocationCounts,
  SkillOrder,
  SkillPreferences,
  SkillsPreferencesUpdate,
  SkillWindowKey,
} from './skills';
import {
  QUESTIONNAIRE_MAX_QUESTIONS,
  parsePendingQuestionnaire,
  parseQuestionnaireRecord,
} from './questionnaire';
import type { PendingQuestionnaire, QuestionnaireRecord } from './questionnaire';
import { TALK_MESSAGE_MAX_LENGTH, isConversationSendMode } from './conversation';
import type { ConversationSendMode, ConversationSnapshot } from './conversation';
import {
  RETRO_FIX_MAX_LENGTH,
  RETRO_MAX_ITEMS,
  RETRO_REMARKS_MAX_LENGTH,
  parsePendingRetro,
  parseRetroAddition,
  parseRetroRecord,
} from './retro';
import type { PendingRetro, RetroAddition, RetroRecord } from './retro';

export {
  parseFootprintCleanupRequest,
  parseFootprintCleanupResult,
  parseFootprintScanResult,
} from './footprint';
export type {
  FootprintCleanupRequest,
  FootprintCleanupResult,
  FootprintScanResult,
} from './footprint';

export type { DraftCommand } from './draft-command';
export { EMPTY_CONVERSATION_SNAPSHOT, parseConversationSnapshot } from './conversation';
export type { ConversationSnapshot } from './conversation';

export const IPC_CHANNELS = {
  terminalInput: 'terminal:input',
  terminalOutput: 'terminal:output',
  terminalReady: 'terminal:ready',
  terminalResize: 'terminal:resize',
  clipboardReadText: 'clipboard:read-text',
  clipboardWriteText: 'clipboard:write-text',
  windowMinimize: 'window:minimize',
  windowMaximizeToggle: 'window:maximize-toggle',
  windowClose: 'window:close',
  windowGetState: 'window:get-state',
  windowStateChanged: 'window:state-changed',
  themeGet: 'theme:get',
  themeChanged: 'theme:changed',
  catalogGet: 'catalog:get',
  catalogChanged: 'catalog:changed',
  catalogFocusSession: 'catalog:focus-session',
  catalogSelectProject: 'catalog:select-project',
  catalogCreateProject: 'catalog:create-project',
  catalogSuggestProjectBranch: 'catalog:suggest-project-branch',
  catalogInspectProjectDirectory: 'catalog:inspect-project-directory',
  catalogChooseProjectDirectory: 'catalog:choose-project-directory',
  catalogSetProjectDirectory: 'catalog:set-project-directory',
  catalogProjectRepos: 'catalog:project-repos',
  projectOpenLink: 'project:open-link',
  catalogRenameProject: 'catalog:rename-project',
  catalogArchiveProject: 'catalog:archive-project',
  catalogUnarchiveProject: 'catalog:unarchive-project',
  catalogDeleteProject: 'catalog:delete-project',
  catalogSaveProjectNote: 'catalog:save-project-note',
  catalogMoveSession: 'catalog:move-session',
  catalogArchiveSession: 'catalog:archive-session',
  catalogUnarchiveSession: 'catalog:unarchive-session',
  catalogRenameSession: 'catalog:rename-session',
  draftChooseWorkingDirectory: 'draft:choose-working-directory',
  draftPrepare: 'draft:prepare',
  draftSend: 'draft:send',
  draftSandboxStart: 'draft:sandbox-start',
  draftSandboxRetry: 'draft:sandbox-retry',
  draftSandboxDrop: 'draft:sandbox-drop',
  catalogRemoveQueuedMessage: 'catalog:remove-queued-message',
  artifactPublished: 'artifact:published',
  artifactSnapshot: 'artifact:snapshot',
  artifactOpen: 'artifact:open',
  sandboxSnapshot: 'sandbox:snapshot',
  sandboxChanged: 'sandbox:changed',
  sandboxStart: 'sandbox:start',
  sandboxTerminate: 'sandbox:terminate',
  questionnaireSnapshot: 'questionnaire:snapshot',
  questionnaireChanged: 'questionnaire:changed',
  questionnaireSubmit: 'questionnaire:submit',
  questionnaireDismiss: 'questionnaire:dismiss',
  conversationSnapshot: 'conversation:snapshot',
  conversationChanged: 'conversation:changed',
  conversationSend: 'conversation:send',
  retroSnapshot: 'retro:snapshot',
  retroChanged: 'retro:changed',
  retroDismiss: 'retro:dismiss',
  retroRedo: 'retro:redo',
  retroSubmit: 'retro:submit',
  footprintScan: 'footprint:scan',
  footprintCleanup: 'footprint:cleanup',
  skillsGetOverview: 'skills:get-overview',
  skillsChanged: 'skills:changed',
  skillsUpdatePreferences: 'skills:update-preferences',
} as const;

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export interface SessionTerminalInput {
  readonly sessionId: string;
  readonly data: string;
}

export interface SessionTerminalOutput {
  readonly sessionId: string;
  readonly data: string;
}

export interface SessionRenameRequest {
  readonly sessionId: string;
  readonly title: string;
}

export interface RemoveQueuedMessage {
  readonly sessionId: string;
  readonly kind: QueueKind;
  readonly index: number;
  readonly text: string;
}

export interface SessionTerminalSize {
  readonly sessionId: string;
  readonly size: TerminalSize;
}

export interface SessionArtifact {
  readonly sessionId: string;
  readonly artifact: Artifact;
}

export interface OpenArtifactRequest {
  readonly kind: ArtifactKind;
  readonly ref: string;
}

export type OpenArtifactResult =
  { readonly ok: true } | { readonly ok: false; readonly error: string };

export interface WindowState {
  readonly maximized: boolean;
  readonly minimized: boolean;
}

export interface CatalogSnapshot {
  readonly projects: readonly ProjectRecord[];
  readonly sessions: readonly SessionSummary[];
  readonly focusedSessionId: string | null;
  readonly selectedProjectId: string | null;
  readonly lastWorkingDirectory: string | null;
}

export interface CreateProjectDetailsRequest {
  readonly name: string;
  readonly directory: string;
  readonly branch: string;
  readonly note: string;
}

export type CreateProjectFailureReason =
  | 'invalid-name'
  | 'invalid-directory'
  | 'invalid-branch'
  | 'branch-collision'
  | 'not-found'
  | 'failed';

export type CreateProjectResult =
  | { readonly ok: true; readonly project: ProjectRecord }
  | {
      readonly ok: false;
      readonly reason: CreateProjectFailureReason;
      readonly error: string;
    };

export interface SuggestedProjectBranchRequest {
  readonly directory?: string | null;
}

export interface InspectProjectDirectoryRequest {
  readonly directory?: string | null;
}

export type ProjectDirectoryInspection =
  | { readonly ok: true; readonly directory: string; readonly repos: readonly string[] }
  | { readonly ok: false; readonly error: string };

export interface SetProjectDirectoryRequest {
  readonly projectId: string;
  readonly directory: string;
}

export interface RenameProjectRequest {
  readonly projectId: string;
  readonly name: string;
}

export interface ArchiveProjectRequest {
  readonly projectId: string;
}

export interface UnarchiveProjectRequest {
  readonly projectId: string;
}

export interface SaveProjectNoteRequest {
  readonly projectId: string;
  readonly notes: string;
}

export interface DeleteProjectRequest {
  readonly projectId: string;
}

export interface MoveSessionRequest {
  readonly sessionId: string;
  readonly projectId: string | null;
}

export interface ChooseWorkingDirectoryRequest {
  readonly defaultPath?: string;
}

export interface DraftPrepareRequest {
  readonly workingDirectory: string | null;
  readonly targetProjectId?: string;
}

export interface DraftSendRequest {
  readonly workingDirectory: string;
  readonly prompt: string;
  readonly targetProjectId?: string;
  readonly draftId?: string | null;
}

export interface DraftSandboxStartRequest {
  readonly draftId: string;
  readonly workingDirectory: string | null;
}

export interface DraftSandboxRetryRequest {
  readonly draftId: string;
}

export interface DraftSandboxDropRequest {
  readonly draftId: string;
}

export type DraftSendResult =
  | { readonly ok: true; readonly sessionId: string }
  | { readonly ok: false; readonly error: string };

export interface QuestionnaireSnapshot {
  readonly sessionId: string;
  readonly records: readonly QuestionnaireRecord[];
}

export const EMPTY_QUESTIONNAIRE_SNAPSHOT: QuestionnaireSnapshot = {
  sessionId: '',
  records: [],
};

export interface QuestionnaireSnapshotRequest {
  readonly sessionId: string;
}

export interface QuestionnaireSubmitRequest {
  readonly sessionId: string;
  readonly id: string;
  readonly answers: readonly string[];
  readonly remarks: string;
}

export interface QuestionnaireDismissRequest {
  readonly sessionId: string;
  readonly id: string;
}

export type { ConversationSendMode } from './conversation';

export interface ConversationSnapshotRequest {
  readonly sessionId: string;
}

export interface ConversationSendRequest {
  readonly sessionId: string;
  readonly text: string;
  readonly mode: ConversationSendMode;
}

export interface RetroSnapshot {
  readonly sessionId: string;
  readonly records: readonly RetroRecord[];
}

export const EMPTY_RETRO_SNAPSHOT: RetroSnapshot = {
  sessionId: '',
  records: [],
};

export interface RetroSnapshotRequest {
  readonly sessionId: string;
}

export interface RetroDismissRequest {
  readonly sessionId: string;
  readonly id: string;
}

export interface RetroRedoRequest {
  readonly sessionId: string;
  readonly id: string;
  readonly fixes: readonly string[];
  readonly remarks: string;
  readonly additions: readonly RetroAddition[];
}

export interface RetroSubmitRequest {
  readonly sessionId: string;
  readonly id: string;
  readonly fixes: readonly string[];
  readonly remarks: string;
}

export type RetroSubmitResult =
  { readonly ok: true } | { readonly ok: false; readonly error: string };

export const EMPTY_CATALOG: CatalogSnapshot = {
  projects: [],
  sessions: [],
  focusedSessionId: null,
  selectedProjectId: null,
  lastWorkingDirectory: null,
};

export interface SkillsOverview {
  readonly preferences: SkillPreferences;
  readonly skills: readonly SkillEntry[];
  readonly commands: readonly CommandEntry[];
  readonly counts: Readonly<Record<string, SkillInvocationCounts>>;
}

export const EMPTY_SKILLS_OVERVIEW: SkillsOverview = {
  preferences: defaultSkillPreferences(),
  skills: [],
  commands: [],
  counts: {},
};

export interface PocockpitBridge {
  sendTerminalInput(sessionId: string, data: string): void;
  onTerminalOutput(listener: (event: SessionTerminalOutput) => void): void;
  notifyTerminalReady(sessionId: string, size: TerminalSize): void;
  notifyTerminalResize(sessionId: string, size: TerminalSize): void;
  readClipboardText(): Promise<string | null>;
  writeClipboardText(text: string): void;
  minimizeWindow(): void;
  toggleMaximizeWindow(): void;
  closeWindow(): void;
  getWindowState(): Promise<WindowState | null>;
  onWindowStateChanged(listener: (state: WindowState) => void): void;
  getTheme(): Promise<ThemeMode>;
  onThemeChanged(listener: (mode: ThemeMode) => void): void;
  getCatalog(): Promise<CatalogSnapshot>;
  onCatalogChanged(listener: (snapshot: CatalogSnapshot) => void): void;
  focusSession(sessionId: string): void;
  selectProject(projectId: string | null): void;
  createProjectWithDetails(request: CreateProjectDetailsRequest): Promise<CreateProjectResult>;
  suggestProjectBranch(directory?: string | null): Promise<string | null>;
  inspectProjectDirectory(directory?: string | null): Promise<ProjectDirectoryInspection>;
  chooseProjectDirectory(defaultPath?: string | null): Promise<ProjectDirectoryInspection | null>;
  setProjectDirectory(projectId: string, directory: string): Promise<CreateProjectResult>;
  getProjectRepos(projectId: string): Promise<ProjectReposSnapshot | null>;
  openProjectLink(url: string): Promise<OpenArtifactResult>;
  renameProject(projectId: string, name: string): Promise<boolean>;
  archiveProject(projectId: string): Promise<boolean>;
  unarchiveProject(projectId: string): Promise<boolean>;
  deleteProject(projectId: string): Promise<boolean>;
  saveProjectNote(projectId: string, notes: string): Promise<boolean>;
  moveSession(sessionId: string, projectId: string | null): Promise<boolean>;
  archiveSession(sessionId: string): void;
  unarchiveSession(sessionId: string): void;
  renameSession(sessionId: string, title: string): Promise<boolean>;
  chooseWorkingDirectory(defaultPath?: string | null): Promise<string | null>;
  prepareDraft(
    workingDirectory: string | null,
    targetProjectId?: string | null,
  ): Promise<readonly DraftCommand[]>;
  sendDraft(request: DraftSendRequest): Promise<DraftSendResult>;
  startDraftSandbox(request: DraftSandboxStartRequest): Promise<SandboxStartResult>;
  retryDraftSandbox(draftId: string): Promise<SandboxStartResult>;
  dropDraftSandbox(draftId: string): Promise<boolean>;
  removeQueuedMessage(sessionId: string, kind: QueueKind, index: number, text: string): void;
  onArtifactPublished(listener: (event: SessionArtifact) => void): void;
  getArtifactSnapshot(): Promise<ArtifactSnapshot>;
  openArtifact(kind: ArtifactKind, ref: string): Promise<OpenArtifactResult>;
  getSandboxSnapshot(): Promise<SandboxSnapshot>;
  onSandboxChanged(listener: (snapshot: SandboxSnapshot) => void): void;
  startSandbox(sessionId: string): Promise<SandboxStartResult>;
  terminateSandbox(request: SandboxTerminateRequest): Promise<SandboxTerminateResult>;
  getQuestionnaireSnapshot(sessionId: string): Promise<QuestionnaireSnapshot>;
  submitQuestionnaire(
    sessionId: string,
    id: string,
    answers: readonly string[],
    remarks: string,
  ): Promise<boolean>;
  dismissQuestionnaire(sessionId: string, id: string): Promise<boolean>;
  onQuestionnaireChanged(listener: (snapshot: QuestionnaireSnapshot) => void): void;
  getConversationSnapshot(sessionId: string): Promise<ConversationSnapshot>;
  sendConversationMessage(
    sessionId: string,
    text: string,
    mode?: ConversationSendMode,
  ): Promise<boolean>;
  onConversationChanged(listener: (snapshot: ConversationSnapshot) => void): void;
  getRetroSnapshot(sessionId: string): Promise<RetroSnapshot>;
  dismissRetro(sessionId: string, id: string): Promise<boolean>;
  redoRetro(
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
    additions: readonly RetroAddition[],
  ): Promise<boolean>;
  submitRetro(
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
  ): Promise<RetroSubmitResult>;
  onRetroChanged(listener: (snapshot: RetroSnapshot) => void): void;
  scanFootprint(): Promise<FootprintScanResult>;
  cleanupFootprint(request: FootprintCleanupRequest): Promise<FootprintCleanupResult>;
  getSkillsOverview(): Promise<SkillsOverview>;
  setSkillsOrder(order: SkillOrder): Promise<SkillsOverview | null>;
  setSkillsWindow(window: SkillWindowKey): Promise<SkillsOverview | null>;
  toggleSkill(name: string, enabled: boolean): Promise<SkillsOverview | null>;
  setDisabledSkills(disabledSkills: readonly string[]): Promise<SkillsOverview | null>;
  onSkillsChanged(listener: (overview: SkillsOverview) => void): void;
}

export function isTerminalInput(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function isTerminalOutput(value: unknown): value is string {
  return typeof value === 'string';
}

export function parseSessionTerminalInput(value: unknown): SessionTerminalInput | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const sessionId = record['sessionId'];
  const data = record['data'];
  if (!isNonEmptyString(sessionId) || !isTerminalInput(data)) {
    return null;
  }
  return { sessionId, data };
}

export function parseSessionTerminalOutput(value: unknown): SessionTerminalOutput | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const sessionId = record['sessionId'];
  const data = record['data'];
  if (!isNonEmptyString(sessionId) || !isTerminalOutput(data)) {
    return null;
  }
  return { sessionId, data };
}

export function parseSessionRenameRequest(value: unknown): SessionRenameRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const sessionId = record['sessionId'];
  const rawTitle = record['title'];
  if (!isNonEmptyString(sessionId) || typeof rawTitle !== 'string') {
    return null;
  }
  const title = normalizeSessionName(rawTitle);
  if (title === null) {
    return null;
  }
  return { sessionId, title };
}

export function parseRemoveQueuedMessage(value: unknown): RemoveQueuedMessage | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const sessionId = record['sessionId'];
  const kind = record['kind'];
  const index = record['index'];
  const text = record['text'];
  if (
    !isNonEmptyString(sessionId) ||
    !isQueueKind(kind) ||
    !isQueueIndex(index) ||
    !isNonEmptyString(text)
  ) {
    return null;
  }
  return { sessionId, kind, index, text };
}

export function parseSessionArtifact(value: unknown): SessionArtifact | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const sessionId = record['sessionId'];
  const artifact = parseArtifact(record['artifact']);
  if (!isNonEmptyString(sessionId) || artifact === null) {
    return null;
  }
  return { sessionId, artifact };
}

export function parseArtifactSnapshot(value: unknown): ArtifactSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawSessions = value['sessions'];
  if (!isRecord(rawSessions)) {
    return null;
  }
  const sessions: Record<string, readonly Artifact[]> = {};
  for (const [sessionId, rawArtifacts] of Object.entries(rawSessions)) {
    if (sessionId.length === 0 || !Array.isArray(rawArtifacts)) {
      continue;
    }
    const artifacts: Artifact[] = [];
    const refs = new Set<string>();
    for (const entry of rawArtifacts) {
      const artifact = parseArtifact(entry);
      if (artifact === null || refs.has(artifact.ref)) {
        continue;
      }
      refs.add(artifact.ref);
      artifacts.push(artifact);
    }
    if (artifacts.length > 0) {
      sessions[sessionId] = artifacts;
    }
  }
  return { sessions };
}

export function parseOpenArtifactRequest(value: unknown): OpenArtifactRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const kind = record['kind'];
  const ref = record['ref'];
  if (!isArtifactKind(kind) || !isArtifactRef(kind, ref)) {
    return null;
  }
  return { kind, ref };
}

export function parseOpenArtifactResult(value: unknown): OpenArtifactResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const ok = record['ok'];
  if (ok === true) {
    return { ok: true };
  }
  if (ok === false) {
    const error = record['error'];
    return isNonEmptyString(error) ? { ok: false, error } : null;
  }
  return null;
}

function parseDraftSandboxStatus(value: unknown): DraftSandboxStatus | null {
  if (!isRecord(value)) {
    return null;
  }
  const draftId = value['draftId'];
  const rawWorkingDirectory = value['workingDirectory'];
  const sandboxName = value['sandboxName'];
  const state = value['state'];
  const building = value['building'];
  const error = value['error'];
  if (
    !isNonEmptyString(draftId) ||
    !isNonEmptyString(rawWorkingDirectory) ||
    typeof sandboxName !== 'string' ||
    !SANDBOX_NAME_PATTERN.test(sandboxName) ||
    !isDraftSandboxState(state) ||
    typeof building !== 'boolean' ||
    !(error === null || typeof error === 'string')
  ) {
    return null;
  }
  return {
    draftId,
    workingDirectory: rawWorkingDirectory,
    sandboxName,
    state,
    building,
    error,
  };
}

function parseDraftSandboxStatuses(value: unknown): readonly DraftSandboxStatus[] | null {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return null;
  }
  const statuses: DraftSandboxStatus[] = [];
  for (const entry of value) {
    const parsed = parseDraftSandboxStatus(entry);
    if (parsed === null) {
      return null;
    }
    statuses.push(parsed);
  }
  return statuses;
}

function parseNullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : isNonEmptyString(value) ? value : null;
}

function parseSandboxObservation(value: unknown): SandboxObservation | null {
  if (!isRecord(value)) {
    return null;
  }
  const name = value['name'];
  const state = value['state'];
  const podmanState = value['podmanState'];
  const containerId = value['containerId'];
  const nestedReady = value['nestedReady'];
  const runtimeStateDir = value['runtimeStateDir'];
  if (
    typeof name !== 'string' ||
    !SANDBOX_NAME_PATTERN.test(name) ||
    !isSandboxObservedState(state) ||
    !isNonEmptyString(podmanState) ||
    !isNonEmptyString(containerId) ||
    typeof nestedReady !== 'boolean' ||
    !isNonEmptyString(runtimeStateDir)
  ) {
    return null;
  }
  for (const key of ['repoMount', 'outbox', 'size', 'createdAt', 'owner'] as const) {
    const raw = value[key];
    if (raw !== null && raw !== undefined && typeof raw !== 'string') {
      return null;
    }
  }
  const owner = value['owner'];
  return {
    name,
    state,
    podmanState,
    containerId,
    nestedReady,
    repoMount: parseNullableString(value['repoMount']),
    outbox: parseNullableString(value['outbox']),
    size: parseNullableString(value['size']),
    createdAt: parseNullableString(value['createdAt']),
    runtimeStateDir,
    ...(owner !== undefined ? { owner: parseNullableString(owner) } : {}),
  };
}

function parseSessionSandboxAttachment(value: unknown): SessionSandboxAttachment | null {
  if (!isRecord(value)) {
    return null;
  }
  const sandboxName = value['sandboxName'];
  const sessionId = value['sessionId'];
  const sessionTitle = value['sessionTitle'];
  const sessionRunning = value['sessionRunning'];
  if (
    typeof sandboxName !== 'string' ||
    !SANDBOX_NAME_PATTERN.test(sandboxName) ||
    !isNonEmptyString(sessionId) ||
    typeof sessionTitle !== 'string' ||
    typeof sessionRunning !== 'boolean'
  ) {
    return null;
  }
  return { sandboxName, sessionId, sessionTitle, sessionRunning };
}

function parseSandboxOperation(value: unknown): SandboxOperation | null {
  if (!isRecord(value)) {
    return null;
  }
  const sandboxName = value['sandboxName'];
  const sessionId = value['sessionId'];
  const phase = value['phase'];
  const error = value['error'];
  if (
    !(
      sandboxName === null ||
      (typeof sandboxName === 'string' && SANDBOX_NAME_PATTERN.test(sandboxName))
    ) ||
    !SANDBOX_OPERATION_PHASES.some((known) => known === phase) ||
    !(error === null || typeof error === 'string') ||
    typeof phase !== 'string'
  ) {
    return null;
  }
  const needsSession = phase === 'starting' || phase === 'building' || phase === 'failed';
  let parsedSessionId: string | null;
  if (needsSession) {
    if (!isNonEmptyString(sessionId)) {
      return null;
    }
    parsedSessionId = sessionId;
  } else {
    if (!(sessionId === null || isNonEmptyString(sessionId))) {
      return null;
    }
    parsedSessionId = sessionId;
  }
  return {
    sandboxName,
    sessionId: parsedSessionId,
    phase: phase as SandboxOperation['phase'],
    error,
  };
}

function parseSandboxAttachments(value: unknown): readonly SessionSandboxAttachment[] | null {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return null;
  }
  const attachments: SessionSandboxAttachment[] = [];
  for (const entry of value) {
    const parsed = parseSessionSandboxAttachment(entry);
    if (parsed === null) {
      return null;
    }
    attachments.push(parsed);
  }
  return attachments;
}

function parseSandboxOperations(value: unknown): readonly SandboxOperation[] | null {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return null;
  }
  const operations: SandboxOperation[] = [];
  for (const entry of value) {
    const parsed = parseSandboxOperation(entry);
    if (parsed === null) {
      return null;
    }
    operations.push(parsed);
  }
  return operations;
}

export function parseSandboxSnapshot(value: unknown): SandboxSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawInventory = value['inventory'];
  const drmAvailable = value['drmAvailable'];
  const drmReason = value['drmReason'];
  const harnessAvailable = value['harnessAvailable'];
  const refreshedAt = value['refreshedAt'];
  const runtimeFreeBytes = value['runtimeFreeBytes'];
  if (
    !isRecord(rawInventory) ||
    typeof rawInventory['available'] !== 'boolean' ||
    typeof drmAvailable !== 'boolean' ||
    !(drmReason === null || isNonEmptyString(drmReason)) ||
    typeof harnessAvailable !== 'boolean' ||
    typeof refreshedAt !== 'string' ||
    (runtimeFreeBytes !== undefined &&
      runtimeFreeBytes !== null &&
      typeof runtimeFreeBytes !== 'number') ||
    !Array.isArray(rawInventory['sandboxes'])
  ) {
    return null;
  }
  const runtimeFree = runtimeFreeBytes === undefined ? {} : { runtimeFreeBytes };
  const attachments = parseSandboxAttachments(value['attachments']);
  const operations = parseSandboxOperations(value['operations']);
  const draftSandboxes = parseDraftSandboxStatuses(value['draftSandboxes']);
  if (attachments === null || operations === null || draftSandboxes === null) {
    return null;
  }
  const sandboxes: SandboxObservation[] = [];
  for (const entry of rawInventory['sandboxes']) {
    const parsed = parseSandboxObservation(entry);
    if (parsed === null) {
      return null;
    }
    sandboxes.push(parsed);
  }
  if (rawInventory['available']) {
    return {
      inventory: { available: true, reason: null, sandboxes },
      drmAvailable,
      drmReason,
      harnessAvailable,
      ...runtimeFree,
      refreshedAt,
      attachments,
      operations,
      draftSandboxes,
    };
  }
  const reason = rawInventory['reason'];
  if (!isNonEmptyString(reason)) {
    return null;
  }
  return {
    inventory: { available: false, reason, sandboxes: [] },
    drmAvailable,
    drmReason,
    harnessAvailable,
    ...runtimeFree,
    refreshedAt,
    attachments,
    operations,
    draftSandboxes,
  };
}

export interface SandboxStartRequest {
  readonly sessionId: string;
}

export type SandboxStartResult =
  | { readonly ok: true; readonly sandboxName: string }
  | { readonly ok: false; readonly error: string };

export function parseSandboxStartRequest(value: unknown): SandboxStartRequest | null {
  if (typeof value === 'string') {
    return isNonEmptyString(value) ? { sessionId: value } : null;
  }
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  return isNonEmptyString(sessionId) ? { sessionId } : null;
}

export function parseSandboxStartResult(value: unknown): SandboxStartResult | null {
  if (!isRecord(value)) {
    return null;
  }
  const ok = value['ok'];
  if (ok === true) {
    const sandboxName = value['sandboxName'];
    return typeof sandboxName === 'string' && SANDBOX_NAME_PATTERN.test(sandboxName)
      ? { ok: true, sandboxName }
      : null;
  }
  if (ok === false) {
    const error = value['error'];
    return isNonEmptyString(error) ? { ok: false, error } : null;
  }
  return null;
}

export interface SandboxTerminateRequest {
  readonly sandboxName: string;
  readonly sessionId: string | null;
}

export type SandboxTerminateResult =
  { readonly ok: true } | { readonly ok: false; readonly error: string };

export function parseSandboxTerminateRequest(value: unknown): SandboxTerminateRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sandboxName = value['sandboxName'];
  const sessionId = value['sessionId'];
  if (typeof sandboxName !== 'string' || !SANDBOX_NAME_PATTERN.test(sandboxName)) {
    return null;
  }
  if (!(sessionId === null || sessionId === undefined || isNonEmptyString(sessionId))) {
    return null;
  }
  return { sandboxName, sessionId: isNonEmptyString(sessionId) ? sessionId : null };
}

export function parseSandboxTerminateResult(value: unknown): SandboxTerminateResult | null {
  if (!isRecord(value)) {
    return null;
  }
  const ok = value['ok'];
  if (ok === true) {
    return { ok: true };
  }
  if (ok === false) {
    const error = value['error'];
    return isNonEmptyString(error) ? { ok: false, error } : null;
  }
  return null;
}

export function parseSessionTerminalSize(value: unknown): SessionTerminalSize | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const sessionId = record['sessionId'];
  const size = parseTerminalSize(record['size']);
  if (!isNonEmptyString(sessionId) || size === null) {
    return null;
  }
  return { sessionId, size };
}

export function isClipboardText(value: unknown): value is string {
  return typeof value === 'string';
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function parseTerminalSize(value: unknown): TerminalSize | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const cols = record['cols'];
  const rows = record['rows'];
  if (!isPositiveInteger(cols) || !isPositiveInteger(rows)) {
    return null;
  }

  return { cols, rows };
}

export function parseWindowState(value: unknown): WindowState | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const maximized = record['maximized'];
  const minimized = record['minimized'];
  if (typeof maximized !== 'boolean' || typeof minimized !== 'boolean') {
    return null;
  }

  return { maximized, minimized };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function isSessionIdentifier(value: unknown): value is string {
  return isNonEmptyString(value);
}

export function isProjectSelection(value: unknown): value is string | null {
  return value === null || isNonEmptyString(value);
}

function parseSessionSummary(value: unknown): SessionSummary | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = record['id'];
  const sessionPath = record['path'];
  const workingDirectory = record['workingDirectory'];
  const projectId = record['projectId'];
  const title = record['title'];
  const modifiedAt = record['modifiedAt'];
  const archived = record['archived'];
  if (
    !isNonEmptyString(id) ||
    !isNonEmptyString(sessionPath) ||
    !isNonEmptyString(workingDirectory) ||
    !(projectId === null || isNonEmptyString(projectId)) ||
    !isNonEmptyString(title) ||
    !isNonEmptyString(modifiedAt) ||
    typeof archived !== 'boolean'
  ) {
    return null;
  }
  const summary: {
    id: string;
    path: string;
    workingDirectory: string;
    projectId: string | null;
    title: string;
    modifiedAt: string;
    archived: boolean;
    running?: boolean;
    generating?: boolean;
    unread?: boolean;
    queue?: SessionQueueState;
    error?: string;
    pendingQuestionnaire?: PendingQuestionnaire;
    pendingRetro?: PendingRetro;
  } = {
    id,
    path: sessionPath,
    workingDirectory,
    projectId,
    title,
    modifiedAt,
    archived,
  };
  for (const flag of ['running', 'generating', 'unread'] as const) {
    const raw = record[flag];
    if (raw !== undefined) {
      if (typeof raw !== 'boolean') {
        return null;
      }
      summary[flag] = raw;
    }
  }
  const rawQueue = record['queue'];
  if (rawQueue !== undefined) {
    const queue = parseSessionQueueState(rawQueue);
    if (queue === null) {
      return null;
    }
    summary.queue = queue;
  }
  const error = record['error'];
  if (error !== undefined) {
    if (typeof error !== 'string') {
      return null;
    }
    summary.error = error;
  }
  const rawPendingQuestionnaire = record['pendingQuestionnaire'];
  if (rawPendingQuestionnaire !== undefined) {
    const pendingQuestionnaire = parsePendingQuestionnaire(rawPendingQuestionnaire);
    if (pendingQuestionnaire === null) {
      return null;
    }
    summary.pendingQuestionnaire = pendingQuestionnaire;
  }
  const rawPendingRetro = record['pendingRetro'];
  if (rawPendingRetro !== undefined) {
    const pendingRetro = parsePendingRetro(rawPendingRetro);
    if (pendingRetro === null) {
      return null;
    }
    summary.pendingRetro = pendingRetro;
  }
  return summary;
}

function parseStringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      return null;
    }
    result.push(entry);
  }
  return result;
}

export function parseSessionQueueState(value: unknown): SessionQueueState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const steering = parseStringList(record['steering']);
  const followUp = parseStringList(record['followUp']);
  if (steering === null || followUp === null) {
    return null;
  }
  return { steering, followUp };
}

export function parseProjectRecord(value: unknown): ProjectRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = value['id'];
  const rawName = value['name'];
  const rawArchived = value['archived'];
  const notes = value['notes'];
  if (!isNonEmptyString(id) || typeof rawName !== 'string' || typeof notes !== 'string') {
    return null;
  }
  if (rawArchived !== undefined && typeof rawArchived !== 'boolean') {
    return null;
  }
  const directory = parseOptionalProjectField(value['directory']);
  const branch = parseOptionalProjectField(value['branch']);
  const initialRepoPaths = parseInitialRepoPaths(value['initialRepoPaths']);
  const tldr = parseProjectTldrRecord(value['tldr']) ?? null;
  if (directory === undefined || branch === undefined || initialRepoPaths === undefined) {
    return null;
  }
  const name = normalizeProjectName(rawName);
  return name === null
    ? null
    : {
        id,
        name,
        notes,
        archived: rawArchived === true,
        directory,
        branch,
        initialRepoPaths,
        ...(tldr === null ? {} : { tldr }),
      };
}

export function parseCatalogSnapshot(value: unknown): CatalogSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawProjects = value['projects'];
  const rawSessions = value['sessions'];
  const focusedSessionId = value['focusedSessionId'];
  const selectedProjectId = value['selectedProjectId'];
  const lastWorkingDirectory = value['lastWorkingDirectory'];
  if (!Array.isArray(rawProjects) || !Array.isArray(rawSessions)) {
    return null;
  }
  const projects: ProjectRecord[] = [];
  for (const entry of rawProjects) {
    const project = parseProjectRecord(entry);
    if (project === null) {
      return null;
    }
    projects.push(project);
  }
  const sessions: SessionSummary[] = [];
  for (const entry of rawSessions) {
    const session = parseSessionSummary(entry);
    if (session === null) {
      return null;
    }
    sessions.push(session);
  }
  if (focusedSessionId !== null && !isNonEmptyString(focusedSessionId)) {
    return null;
  }
  if (selectedProjectId !== null && !isNonEmptyString(selectedProjectId)) {
    return null;
  }
  if (
    lastWorkingDirectory !== null &&
    (typeof lastWorkingDirectory !== 'string' ||
      normalizeOptionalWorkingDirectory(lastWorkingDirectory) === null)
  ) {
    return null;
  }
  return {
    projects,
    sessions,
    focusedSessionId,
    selectedProjectId,
    lastWorkingDirectory:
      lastWorkingDirectory === null
        ? null
        : normalizeOptionalWorkingDirectory(lastWorkingDirectory),
  };
}

export function parseCreateProjectRequest(value: unknown): CreateProjectDetailsRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawName = value['name'];
  if (typeof rawName !== 'string') {
    return null;
  }
  const name = normalizeProjectName(rawName);
  if (name === null) {
    return null;
  }
  const directory = value['directory'];
  if (typeof directory !== 'string' || directory.trim().length === 0) {
    return null;
  }
  const branch = value['branch'];
  if (!isProjectBranch(branch)) {
    return null;
  }
  const note = value['note'];
  if (note !== undefined && typeof note !== 'string') {
    return null;
  }
  return {
    name,
    directory: normalizeWorkingDirectory(directory),
    branch,
    note: typeof note === 'string' ? note : '',
  };
}

export function parseCreateProjectDetailsRequest(
  value: unknown,
): CreateProjectDetailsRequest | null {
  return parseCreateProjectRequest(value);
}

export function parseCreateProjectResult(value: unknown): CreateProjectResult | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['ok'] === true) {
    const project = parseProjectRecord(value['project']);
    return project === null ? null : { ok: true, project };
  }
  if (value['ok'] !== false) {
    return null;
  }
  const reason = value['reason'];
  const error = value['error'];
  if (
    reason !== 'invalid-name' &&
    reason !== 'invalid-directory' &&
    reason !== 'invalid-branch' &&
    reason !== 'branch-collision' &&
    reason !== 'not-found' &&
    reason !== 'failed'
  ) {
    return null;
  }
  return typeof error === 'string' ? { ok: false, reason, error } : null;
}

export function parseSuggestedProjectBranchRequest(
  value: unknown,
): SuggestedProjectBranchRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const directory = value['directory'];
  if (directory === undefined || directory === null) {
    return {};
  }
  if (typeof directory !== 'string' || directory.trim().length === 0) {
    return null;
  }
  return { directory: normalizeWorkingDirectory(directory) };
}

export function parseSuggestedProjectBranch(value: unknown): string | null {
  return isProjectBranch(value) ? value : null;
}

export function parseProjectDirectoryInspection(value: unknown): ProjectDirectoryInspection | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['ok'] === true) {
    const directory = value['directory'];
    const repos = value['repos'];
    if (typeof directory !== 'string' || directory.trim().length === 0 || !Array.isArray(repos)) {
      return null;
    }
    if (!repos.every((entry) => typeof entry === 'string' && entry.length > 0)) {
      return null;
    }
    return {
      ok: true,
      directory: normalizeWorkingDirectory(directory),
      repos: repos as readonly string[],
    };
  }
  if (value['ok'] === false && typeof value['error'] === 'string') {
    return { ok: false, error: value['error'] };
  }
  return null;
}

export function parseInspectProjectDirectoryRequest(
  value: unknown,
): InspectProjectDirectoryRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const directory = value['directory'];
  if (directory === undefined || directory === null) {
    return {};
  }
  if (typeof directory !== 'string' || directory.trim().length === 0) {
    return null;
  }
  return { directory: normalizeWorkingDirectory(directory) };
}

export function parseSetProjectDirectoryRequest(value: unknown): SetProjectDirectoryRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const projectId = value['projectId'];
  const directory = value['directory'];
  if (!isNonEmptyString(projectId) || typeof directory !== 'string') {
    return null;
  }
  const normalized = normalizeOptionalWorkingDirectory(directory);
  return normalized === null ? null : { projectId, directory: normalized };
}

export function parseProjectReposRequest(value: unknown): { readonly projectId: string } | null {
  if (!isRecord(value)) {
    return null;
  }
  const projectId = value['projectId'];
  return isNonEmptyString(projectId) ? { projectId } : null;
}

export function parseProjectReposSnapshot(value: unknown): ProjectReposSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const projectId = value['projectId'];
  if (!isNonEmptyString(projectId)) {
    return null;
  }
  const branch = value['branch'];
  const directory = value['directory'];
  const repos = value['repos'];
  const unavailable = value['pullRequestsUnavailable'];
  if (!(branch === null || typeof branch === 'string')) {
    return null;
  }
  if (!(directory === null || typeof directory === 'string')) {
    return null;
  }
  if (!Array.isArray(repos) || typeof unavailable !== 'boolean') {
    return null;
  }
  const parsedRepos: ProjectRepoState[] = [];
  for (const entry of repos) {
    if (!isRecord(entry)) {
      return null;
    }
    const name = entry['name'];
    const relativePath = entry['relativePath'];
    const conflict = entry['conflict'];
    const pullRequests = entry['pullRequests'];
    if (
      !isNonEmptyString(name) ||
      typeof relativePath !== 'string' ||
      typeof conflict !== 'boolean' ||
      !Array.isArray(pullRequests)
    ) {
      return null;
    }
    const parsedPrs: ProjectPullRequest[] = [];
    for (const pr of pullRequests) {
      if (!isRecord(pr)) {
        return null;
      }
      const number = pr['number'];
      const title = pr['title'];
      const draft = pr['draft'];
      const state = pr['state'];
      const url = pr['url'];
      const headRefName = pr['headRefName'];
      const baseRefName = pr['baseRefName'];
      const updatedAt = pr['updatedAt'];
      if (
        typeof number !== 'number' ||
        typeof title !== 'string' ||
        typeof draft !== 'boolean' ||
        (state !== 'open' && state !== 'merged' && state !== 'closed') ||
        typeof url !== 'string' ||
        typeof headRefName !== 'string' ||
        typeof baseRefName !== 'string' ||
        typeof updatedAt !== 'string'
      ) {
        return null;
      }
      parsedPrs.push({ number, title, draft, state, url, headRefName, baseRefName, updatedAt });
    }
    parsedRepos.push({ name, relativePath, conflict, pullRequests: parsedPrs });
  }
  return {
    projectId,
    branch,
    directory,
    repos: parsedRepos,
    pullRequestsUnavailable: unavailable,
  };
}

export function parseRenameProjectRequest(value: unknown): RenameProjectRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const projectId = value['projectId'];
  const rawName = value['name'];
  if (!isNonEmptyString(projectId) || typeof rawName !== 'string') {
    return null;
  }
  const name = normalizeProjectName(rawName);
  return name === null ? null : { projectId, name };
}

export function parseDeleteProjectRequest(value: unknown): DeleteProjectRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const projectId = value['projectId'];
  return isNonEmptyString(projectId) ? { projectId } : null;
}

export function parseArchiveProjectRequest(value: unknown): ArchiveProjectRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const projectId = value['projectId'];
  return isNonEmptyString(projectId) ? { projectId } : null;
}

export function parseUnarchiveProjectRequest(value: unknown): UnarchiveProjectRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const projectId = value['projectId'];
  return isNonEmptyString(projectId) ? { projectId } : null;
}

export function parseSaveProjectNoteRequest(value: unknown): SaveProjectNoteRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const projectId = value['projectId'];
  const notes = value['notes'];
  if (!isNonEmptyString(projectId) || typeof notes !== 'string') {
    return null;
  }
  return { projectId, notes };
}

export function parseMoveSessionRequest(value: unknown): MoveSessionRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const projectId = value['projectId'];
  if (!isNonEmptyString(sessionId) || !isProjectSelection(projectId)) {
    return null;
  }
  return { sessionId, projectId };
}

function parseSkillEntry(value: unknown): SkillEntry | null {
  if (!isRecord(value)) {
    return null;
  }
  const name = value['name'];
  const description = value['description'];
  const filePath = value['filePath'];
  const baseDir = value['baseDir'];
  const sourceKind = value['sourceKind'];
  const projectName = value['projectName'];
  const projectDirectory = value['projectDirectory'];
  const disableModelInvocation = value['disableModelInvocation'];
  if (
    !isNonEmptyString(name) ||
    typeof description !== 'string' ||
    !isNonEmptyString(filePath) ||
    !isNonEmptyString(baseDir)
  ) {
    return null;
  }
  if (sourceKind !== 'user' && sourceKind !== 'project') {
    return null;
  }
  if (projectName !== undefined && typeof projectName !== 'string') {
    return null;
  }
  if (projectDirectory !== undefined && typeof projectDirectory !== 'string') {
    return null;
  }
  if (disableModelInvocation !== undefined && typeof disableModelInvocation !== 'boolean') {
    return null;
  }
  return {
    name,
    description,
    filePath,
    baseDir,
    sourceKind,
    ...(projectName !== undefined ? { projectName } : {}),
    ...(projectDirectory !== undefined ? { projectDirectory } : {}),
    ...(disableModelInvocation !== undefined ? { disableModelInvocation } : {}),
  };
}

function parseCommandEntry(value: unknown): CommandEntry | null {
  if (!isRecord(value)) {
    return null;
  }
  const name = value['name'];
  const description = value['description'];
  const argumentHint = value['argumentHint'];
  const commandType = value['commandType'];
  if (!isNonEmptyString(name)) {
    return null;
  }
  if (description !== undefined && typeof description !== 'string') {
    return null;
  }
  if (argumentHint !== undefined && typeof argumentHint !== 'string') {
    return null;
  }
  if (commandType !== 'builtin' && commandType !== 'extension' && commandType !== 'prompt') {
    return null;
  }
  return {
    name,
    ...(description !== undefined ? { description } : {}),
    ...(argumentHint !== undefined ? { argumentHint } : {}),
    commandType,
  };
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function parseInvocationCounts(value: unknown): InvocationCounts | null {
  if (!isRecord(value)) {
    return null;
  }
  const explicit = value['explicit'];
  const agentLoaded = value['agentLoaded'];
  if (!isNonNegativeInteger(explicit) || !isNonNegativeInteger(agentLoaded)) {
    return null;
  }
  return { explicit, agentLoaded };
}

function parseSkillInvocationCounts(value: unknown): SkillInvocationCounts | null {
  if (!isRecord(value)) {
    return null;
  }
  const last30 = parseInvocationCounts(value['last30']);
  const allTime = parseInvocationCounts(value['allTime']);
  if (last30 === null || allTime === null) {
    return null;
  }
  return { last30, allTime };
}

function parseSkillPreferences(value: unknown): SkillPreferences | null {
  if (!isRecord(value)) {
    return null;
  }
  const order = value['order'];
  const window = value['window'];
  const disabledSkills = value['disabledSkills'];
  if (order !== 'skills' && order !== 'commands') {
    return null;
  }
  if (window !== '30d' && window !== 'all') {
    return null;
  }
  if (!Array.isArray(disabledSkills) || disabledSkills.some((name) => typeof name !== 'string')) {
    return null;
  }
  return normalizeSkillPreferences({ order, window, disabledSkills });
}

export function parseSkillsOverview(value: unknown): SkillsOverview | null {
  if (!isRecord(value)) {
    return null;
  }
  const preferences = parseSkillPreferences(value['preferences']);
  if (preferences === null) {
    return null;
  }
  const rawSkills = value['skills'];
  if (!Array.isArray(rawSkills)) {
    return null;
  }
  const skills: SkillEntry[] = [];
  for (const rawSkill of rawSkills) {
    const skill = parseSkillEntry(rawSkill);
    if (skill === null) {
      return null;
    }
    skills.push(skill);
  }
  const rawCommands = value['commands'];
  if (!Array.isArray(rawCommands)) {
    return null;
  }
  const commands: CommandEntry[] = [];
  for (const rawCommand of rawCommands) {
    const command = parseCommandEntry(rawCommand);
    if (command === null) {
      return null;
    }
    commands.push(command);
  }
  const rawCounts = value['counts'];
  if (!isRecord(rawCounts)) {
    return null;
  }
  const counts: Record<string, SkillInvocationCounts> = {};
  for (const [name, rawCount] of Object.entries(rawCounts)) {
    if (name.length === 0) {
      return null;
    }
    const parsedCount = parseSkillInvocationCounts(rawCount);
    if (parsedCount === null) {
      return null;
    }
    counts[name] = parsedCount;
  }
  return { preferences, skills, commands, counts };
}

export function parseSkillsPreferencesUpdate(value: unknown): SkillsPreferencesUpdate | null {
  if (!isRecord(value)) {
    return null;
  }
  const type = value['type'];
  if (type === 'order') {
    const order = value['order'];
    return order === 'skills' || order === 'commands' ? { type, order } : null;
  }
  if (type === 'window') {
    const window = value['window'];
    return window === '30d' || window === 'all' ? { type, window } : null;
  }
  if (type === 'toggle') {
    const name = value['name'];
    const enabled = value['enabled'];
    if (!isNonEmptyString(name) || typeof enabled !== 'boolean') {
      return null;
    }
    return { type, name, enabled };
  }
  if (type === 'disabled-skills') {
    const disabledSkills = value['disabledSkills'];
    if (!Array.isArray(disabledSkills) || disabledSkills.some((name) => typeof name !== 'string')) {
      return null;
    }
    return { type, disabledSkills };
  }
  return null;
}

export function parseChooseWorkingDirectoryRequest(
  value: unknown,
): ChooseWorkingDirectoryRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  if (!('defaultPath' in value)) {
    return {};
  }
  const defaultPath = value['defaultPath'];
  if (typeof defaultPath !== 'string' || defaultPath.trim().length === 0) {
    return null;
  }
  return { defaultPath: defaultPath.trim() };
}

export function parseWorkingDirectoryPick(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function parseOptionalTargetProjectId(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  return isNonEmptyString(value) ? value : undefined;
}

export function parseDraftPrepareRequest(value: unknown): DraftPrepareRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawWorkingDirectory = value['workingDirectory'];
  if (!(rawWorkingDirectory === null || typeof rawWorkingDirectory === 'string')) {
    return null;
  }
  const targetProjectId = parseOptionalTargetProjectId(value['targetProjectId']);
  if (targetProjectId === undefined) {
    return null;
  }
  const request: {
    workingDirectory: string | null;
    targetProjectId?: string;
  } = {
    workingDirectory:
      rawWorkingDirectory === null ? null : normalizeOptionalWorkingDirectory(rawWorkingDirectory),
  };
  if (targetProjectId !== null) {
    request.targetProjectId = targetProjectId;
  }
  return request;
}

export function parseDraftCommandsResponse(value: unknown): readonly DraftCommand[] | null {
  return parseDraftCommands(value);
}

export function parseDraftSendRequest(value: unknown): DraftSendRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawWorkingDirectory = value['workingDirectory'];
  const rawPrompt = value['prompt'];
  const rawDraftId = value['draftId'];
  if (typeof rawWorkingDirectory !== 'string' || typeof rawPrompt !== 'string') {
    return null;
  }
  if (
    rawDraftId !== undefined &&
    rawDraftId !== null &&
    (typeof rawDraftId !== 'string' || rawDraftId.trim().length === 0)
  ) {
    return null;
  }
  const targetProjectId = parseOptionalTargetProjectId(value['targetProjectId']);
  if (targetProjectId === undefined) {
    return null;
  }
  const workingDirectory = normalizeWorkingDirectory(rawWorkingDirectory);
  const prompt = rawPrompt.trim();
  if (workingDirectory.length === 0 || prompt.length === 0) {
    return null;
  }
  const draftId = typeof rawDraftId === 'string' ? rawDraftId : null;
  return {
    workingDirectory,
    prompt,
    ...(targetProjectId !== null ? { targetProjectId } : {}),
    ...(draftId !== null ? { draftId } : {}),
  };
}

export function parseDraftSandboxStartRequest(value: unknown): DraftSandboxStartRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const draftId = value['draftId'];
  const rawWorkingDirectory = value['workingDirectory'];
  if (typeof draftId !== 'string' || draftId.trim().length === 0) {
    return null;
  }
  if (!(
    rawWorkingDirectory === null ||
    rawWorkingDirectory === undefined ||
    typeof rawWorkingDirectory === 'string'
  )) {
    return null;
  }
  const workingDirectory =
    typeof rawWorkingDirectory === 'string'
      ? normalizeOptionalWorkingDirectory(rawWorkingDirectory)
      : null;
  return { draftId, workingDirectory };
}

export function parseDraftSandboxRetryRequest(value: unknown): DraftSandboxRetryRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const draftId = value['draftId'];
  return typeof draftId === 'string' && draftId.trim().length > 0 ? { draftId } : null;
}

export function parseDraftSandboxDropRequest(value: unknown): DraftSandboxDropRequest | null {
  return parseDraftSandboxRetryRequest(value);
}

export function parseDraftSandboxDropResult(value: unknown): boolean {
  return value === true;
}

const MAX_QUESTIONNAIRE_TEXT_LENGTH = 20000;

export function parseQuestionnaireSnapshotRequest(
  value: unknown,
): QuestionnaireSnapshotRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  return isNonEmptyString(sessionId) ? { sessionId } : null;
}

export function parseQuestionnaireSnapshot(value: unknown): QuestionnaireSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const rawRecords = value['records'];
  if (!isNonEmptyString(sessionId) || !Array.isArray(rawRecords)) {
    return null;
  }
  const records: QuestionnaireRecord[] = [];
  for (const entry of rawRecords) {
    const record = parseQuestionnaireRecord(entry);
    if (record === null) {
      return null;
    }
    records.push(record);
  }
  return { sessionId, records };
}

export function parseQuestionnaireSubmitRequest(value: unknown): QuestionnaireSubmitRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const id = value['id'];
  const rawAnswers = value['answers'];
  const remarks = value['remarks'];
  if (!isNonEmptyString(sessionId) || !isNonEmptyString(id)) {
    return null;
  }
  if (!Array.isArray(rawAnswers) || rawAnswers.length > QUESTIONNAIRE_MAX_QUESTIONS) {
    return null;
  }
  const answers: string[] = [];
  for (const entry of rawAnswers) {
    if (typeof entry !== 'string' || entry.length > MAX_QUESTIONNAIRE_TEXT_LENGTH) {
      return null;
    }
    answers.push(entry);
  }
  if (typeof remarks !== 'string' || remarks.length > MAX_QUESTIONNAIRE_TEXT_LENGTH) {
    return null;
  }
  return { sessionId, id, answers, remarks };
}

export function parseQuestionnaireDismissRequest(
  value: unknown,
): QuestionnaireDismissRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const id = value['id'];
  if (!isNonEmptyString(sessionId) || !isNonEmptyString(id)) {
    return null;
  }
  return { sessionId, id };
}

export function parseConversationSnapshotRequest(
  value: unknown,
): ConversationSnapshotRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  return isNonEmptyString(sessionId) ? { sessionId } : null;
}

export function parseRetroSnapshotRequest(value: unknown): RetroSnapshotRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  return isNonEmptyString(sessionId) ? { sessionId } : null;
}

export function parseConversationSendRequest(value: unknown): ConversationSendRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const rawText = value['text'];
  const mode = value['mode'];
  if (
    !isNonEmptyString(sessionId) ||
    typeof rawText !== 'string' ||
    !isConversationSendMode(mode)
  ) {
    return null;
  }
  const text = rawText.trim();
  if (text.length === 0 || text.length > TALK_MESSAGE_MAX_LENGTH) {
    return null;
  }
  return { sessionId, text, mode };
}

export function parseRetroSnapshot(value: unknown): RetroSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const rawRecords = value['records'];
  if (!isNonEmptyString(sessionId) || !Array.isArray(rawRecords)) {
    return null;
  }
  const records: RetroRecord[] = [];
  for (const entry of rawRecords) {
    const record = parseRetroRecord(entry);
    if (record === null) {
      return null;
    }
    records.push(record);
  }
  return { sessionId, records };
}

export function parseRetroDismissRequest(value: unknown): RetroDismissRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const id = value['id'];
  if (!isNonEmptyString(sessionId) || !isNonEmptyString(id)) {
    return null;
  }
  return { sessionId, id };
}

export function parseRetroRedoRequest(value: unknown): RetroRedoRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const id = value['id'];
  const rawFixes = value['fixes'];
  const remarks = value['remarks'];
  const rawAdditions = value['additions'];
  if (
    !isNonEmptyString(sessionId) ||
    !isNonEmptyString(id) ||
    !Array.isArray(rawFixes) ||
    rawFixes.length > RETRO_MAX_ITEMS ||
    typeof remarks !== 'string' ||
    remarks.length > RETRO_REMARKS_MAX_LENGTH ||
    !Array.isArray(rawAdditions) ||
    rawAdditions.length > RETRO_MAX_ITEMS
  ) {
    return null;
  }
  const fixes: string[] = [];
  for (const entry of rawFixes) {
    if (typeof entry !== 'string' || entry.length > RETRO_FIX_MAX_LENGTH) {
      return null;
    }
    fixes.push(entry);
  }
  const additions: RetroAddition[] = [];
  for (const entry of rawAdditions) {
    const addition = parseRetroAddition(entry);
    if (addition === null) {
      return null;
    }
    additions.push(addition);
  }
  return { sessionId, id, fixes, remarks, additions };
}

export function parseRetroSubmitRequest(value: unknown): RetroSubmitRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionId = value['sessionId'];
  const id = value['id'];
  const rawFixes = value['fixes'];
  const remarks = value['remarks'];
  const additions = value['additions'];
  if (
    !isNonEmptyString(sessionId) ||
    !isNonEmptyString(id) ||
    !Array.isArray(rawFixes) ||
    rawFixes.length > RETRO_MAX_ITEMS ||
    typeof remarks !== 'string' ||
    remarks.length > RETRO_REMARKS_MAX_LENGTH ||
    (additions !== undefined && (!Array.isArray(additions) || additions.length > 0))
  ) {
    return null;
  }
  const fixes: string[] = [];
  for (const entry of rawFixes) {
    if (typeof entry !== 'string' || entry.length > RETRO_FIX_MAX_LENGTH) {
      return null;
    }
    fixes.push(entry);
  }
  return { sessionId, id, fixes, remarks };
}

export function parseRetroSubmitResult(value: unknown): RetroSubmitResult | null {
  if (!isRecord(value)) {
    return null;
  }
  const ok = value['ok'];
  if (ok === true) {
    return { ok: true };
  }
  if (ok === false) {
    const error = value['error'];
    return isNonEmptyString(error) ? { ok: false, error } : null;
  }
  return null;
}

export function parseDraftSendResult(value: unknown): DraftSendResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const ok = record['ok'];
  if (ok === true) {
    const sessionId = record['sessionId'];
    return isNonEmptyString(sessionId) ? { ok: true, sessionId } : null;
  }
  if (ok === false) {
    const error = record['error'];
    return isNonEmptyString(error) ? { ok: false, error } : null;
  }
  return null;
}

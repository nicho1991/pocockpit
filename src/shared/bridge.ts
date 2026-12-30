import { isArtifactKind, isArtifactRef, parseArtifact } from './artifact';
import type { Artifact, ArtifactKind } from './artifact';
import { SANDBOX_NAME_PATTERN } from './attachment-store';
import type { ArtifactSnapshot } from './attachment-store';
import { isDraftSandboxState } from './draft-sandbox';
import type { DraftSandboxStatus } from './draft-sandbox';
import { isRecord } from './record';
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
import { normalizeDraftDirectory } from './draft';
import { parseDraftCommands } from './draft-command';
import type { DraftCommand } from './draft-command';

export type { DraftCommand } from './draft-command';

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
  catalogArchiveSession: 'catalog:archive-session',
  catalogUnarchiveSession: 'catalog:unarchive-session',
  catalogRenameSession: 'catalog:rename-session',
  draftChooseProject: 'draft:choose-project',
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
  readonly sessions: readonly SessionSummary[];
  readonly focusedSessionId: string | null;
  readonly selectedProject: string | null;
}

export interface ChooseProjectRequest {
  readonly defaultPath?: string;
}

export interface DraftPrepareRequest {
  readonly directory: string | null;
}

export interface DraftSendRequest {
  readonly directory: string;
  readonly prompt: string;
  readonly draftId?: string | null;
}

export interface DraftSandboxStartRequest {
  readonly draftId: string;
  readonly directory: string | null;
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

export const EMPTY_CATALOG: CatalogSnapshot = {
  sessions: [],
  focusedSessionId: null,
  selectedProject: null,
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
  selectProject(projectPath: string): void;
  archiveSession(sessionId: string): void;
  unarchiveSession(sessionId: string): void;
  renameSession(sessionId: string, title: string): Promise<boolean>;
  chooseProject(defaultPath?: string | null): Promise<string | null>;
  prepareDraft(directory: string | null): Promise<readonly DraftCommand[]>;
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
  const directory = value['directory'];
  const sandboxName = value['sandboxName'];
  const state = value['state'];
  const building = value['building'];
  const error = value['error'];
  if (
    !isNonEmptyString(draftId) ||
    !isNonEmptyString(directory) ||
    typeof sandboxName !== 'string' ||
    !SANDBOX_NAME_PATTERN.test(sandboxName) ||
    !isDraftSandboxState(state) ||
    typeof building !== 'boolean' ||
    !(error === null || typeof error === 'string')
  ) {
    return null;
  }
  return { draftId, directory, sandboxName, state, building, error };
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

export function isProjectPath(value: unknown): value is string {
  return isNonEmptyString(value);
}

function parseSessionSummary(value: unknown): SessionSummary | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = record['id'];
  const sessionPath = record['path'];
  const project = record['project'];
  const title = record['title'];
  const modifiedAt = record['modifiedAt'];
  const archived = record['archived'];
  if (
    !isNonEmptyString(id) ||
    !isNonEmptyString(sessionPath) ||
    !isNonEmptyString(project) ||
    !isNonEmptyString(title) ||
    !isNonEmptyString(modifiedAt) ||
    typeof archived !== 'boolean'
  ) {
    return null;
  }
  const summary: {
    id: string;
    path: string;
    project: string;
    title: string;
    modifiedAt: string;
    archived: boolean;
    running?: boolean;
    generating?: boolean;
    unread?: boolean;
    queue?: SessionQueueState;
    error?: string;
  } = { id, path: sessionPath, project, title, modifiedAt, archived };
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

export function parseCatalogSnapshot(value: unknown): CatalogSnapshot | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const rawSessions = record['sessions'];
  const focusedSessionId = record['focusedSessionId'];
  const selectedProject = record['selectedProject'];
  if (!Array.isArray(rawSessions)) {
    return null;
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
  if (selectedProject !== null && !isNonEmptyString(selectedProject)) {
    return null;
  }
  return { sessions, focusedSessionId, selectedProject };
}

export function parseChooseProjectRequest(value: unknown): ChooseProjectRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (!('defaultPath' in record)) {
    return {};
  }
  const defaultPath = record['defaultPath'];
  if (typeof defaultPath !== 'string' || defaultPath.trim().length === 0) {
    return null;
  }
  return { defaultPath: defaultPath.trim() };
}

export function parseProjectPickPath(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function parseDraftPrepareRequest(value: unknown): DraftPrepareRequest | null {
  if (value === undefined) {
    return null;
  }
  if (value === null) {
    return { directory: null };
  }
  if (typeof value !== 'string') {
    return null;
  }
  return { directory: normalizeDraftDirectory(value) };
}

export function parseDraftCommandsResponse(value: unknown): readonly DraftCommand[] | null {
  return parseDraftCommands(value);
}

export function parseDraftSendRequest(value: unknown): DraftSendRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const rawDirectory = record['directory'];
  const rawPrompt = record['prompt'];
  const rawDraftId = record['draftId'];
  if (typeof rawDirectory !== 'string' || typeof rawPrompt !== 'string') {
    return null;
  }
  if (
    rawDraftId !== undefined &&
    rawDraftId !== null &&
    (typeof rawDraftId !== 'string' || rawDraftId.trim().length === 0)
  ) {
    return null;
  }
  const directory = normalizeDraftDirectory(rawDirectory);
  const prompt = rawPrompt.trim();
  if (directory === null || prompt.length === 0) {
    return null;
  }
  const draftId = typeof rawDraftId === 'string' ? rawDraftId : null;
  return {
    directory,
    prompt,
    ...(draftId !== null ? { draftId } : {}),
  };
}

export function parseDraftSandboxStartRequest(value: unknown): DraftSandboxStartRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const draftId = value['draftId'];
  const rawDirectory = value['directory'];
  if (typeof draftId !== 'string' || draftId.trim().length === 0) {
    return null;
  }
  if (!(rawDirectory === null || rawDirectory === undefined || typeof rawDirectory === 'string')) {
    return null;
  }
  const directory = typeof rawDirectory === 'string' ? normalizeDraftDirectory(rawDirectory) : null;
  return { draftId, directory };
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

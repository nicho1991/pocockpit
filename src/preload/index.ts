import { contextBridge, ipcRenderer } from 'electron';

import {
  EMPTY_CATALOG,
  IPC_CHANNELS,
  isClipboardText,
  isProjectSelection,
  isSessionIdentifier,
  parseArchiveProjectRequest,
  parseArtifactSnapshot,
  parseCatalogSnapshot,
  parseChooseWorkingDirectoryRequest,
  parseCreateProjectDetailsRequest,
  parseConversationSendRequest,
  parseConversationSnapshot,
  parseConversationSnapshotRequest,
  parseCreateProjectResult,
  parseDeleteProjectRequest,
  parseDraftCommandsResponse,
  parseDraftPrepareRequest,
  parseDraftSandboxDropRequest,
  parseDraftSandboxDropResult,
  parseDraftSandboxRetryRequest,
  parseDraftSandboxStartRequest,
  parseDraftSendRequest,
  parseDraftSendResult,
  parseFootprintCleanupRequest,
  parseFootprintCleanupResult,
  parseFootprintScanResult,
  parseInspectProjectDirectoryRequest,
  parseMoveSessionRequest,
  parseOpenArtifactRequest,
  parseOpenArtifactResult,
  parseProjectDirectoryInspection,
  parseProjectReposRequest,
  parseProjectReposSnapshot,
  parseQuestionnaireDismissRequest,
  parseQuestionnaireSnapshot,
  parseQuestionnaireSnapshotRequest,
  parseQuestionnaireSubmitRequest,
  parseRemoveQueuedMessage,
  parseRetroDismissRequest,
  parseRetroRedoRequest,
  parseRetroSnapshot,
  parseRetroSnapshotRequest,
  parseRetroSubmitRequest,
  parseRetroSubmitResult,
  parseRenameProjectRequest,
  parseSandboxSnapshot,
  parseSandboxStartRequest,
  parseSandboxStartResult,
  parseSandboxTerminateRequest,
  parseSandboxTerminateResult,
  parseSaveProjectNoteRequest,
  parseSessionArtifact,
  parseSpeechModelDownloadRequest,
  parseSpeechModelDownloadResult,
  parseSpeechModelStatus,
  parseSpeechVoiceResult,
  parseSpeechVoiceStatus,
  parseSessionRenameRequest,
  parseSessionTerminalInput,
  parseSessionTerminalOutput,
  parseSessionTerminalSize,
  parseSetProjectDirectoryRequest,
  parseSuggestedProjectBranch,
  parseSuggestedProjectBranchRequest,
  parseUnarchiveProjectRequest,
  parseWindowState,
  parseWorkingDirectoryPick,
} from '../shared/bridge';
import type { ArtifactKind } from '../shared/artifact';
import type { ArtifactSnapshot } from '../shared/attachment-store';
import type { ConversationSnapshot } from '../shared/conversation';
import { PROJECT_CREATE_FAILED_ERROR, PROJECT_DIRECTORY_INVALID_ERROR } from '../shared/project';
import { EMPTY_SANDBOX_SNAPSHOT } from '../shared/sandbox';
import type { QueueKind } from '../shared/queue';
import type { SandboxSnapshot } from '../shared/sandbox';
import type {
  CatalogSnapshot,
  ConversationSendMode,
  CreateProjectDetailsRequest,
  CreateProjectResult,
  DraftCommand,
  DraftSandboxStartRequest,
  DraftSendRequest,
  DraftSendResult,
  FootprintCleanupRequest,
  FootprintCleanupResult,
  FootprintScanResult,
  OpenArtifactResult,
  PocockpitBridge,
  ProjectDirectoryInspection,
  ProjectReposSnapshot,
  QuestionnaireSnapshot,
  RetroSnapshot,
  RetroSubmitResult,
  SandboxStartResult,
  SandboxTerminateRequest,
  SpeechModelDownloadRequest,
  SpeechModelDownloadResult,
  SpeechModelStatus,
  SpeechVoiceResult,
  SandboxTerminateResult,
  TerminalSize,
  WindowState,
} from '../shared/bridge';
import { FOOTPRINT_CLEANUP_FAILED_ERROR, FOOTPRINT_SCAN_FAILED_ERROR } from '../shared/footprint';
import {
  EMPTY_SPEECH_MODEL_STATUS,
  SPEECH_MODEL_DOWNLOAD_FAILED_ERROR,
  SPEECH_VOICE_FAILED_ERROR,
} from '../shared/speech';
import type { RetroAddition } from '../shared/retro';
import { DEFAULT_THEME_MODE, parseThemeMode } from '../shared/theme';
import type { ThemeMode } from '../shared/theme';

const bridge: PocockpitBridge = {
  sendTerminalInput(sessionId: string, data: string): void {
    const parsed = parseSessionTerminalInput({ sessionId, data });
    if (parsed === null) {
      throw new Error('Refused to send an invalid terminal input payload');
    }
    ipcRenderer.send(IPC_CHANNELS.terminalInput, parsed);
  },
  onTerminalOutput(listener): void {
    ipcRenderer.on(IPC_CHANNELS.terminalOutput, (_event, payload: unknown) => {
      const parsed = parseSessionTerminalOutput(payload);
      if (parsed !== null) {
        listener(parsed);
      }
    });
  },
  notifyTerminalReady(sessionId: string, size: TerminalSize): void {
    const parsed = parseSessionTerminalSize({ sessionId, size });
    if (parsed === null) {
      throw new Error('Refused to send an invalid terminal size payload');
    }
    ipcRenderer.send(IPC_CHANNELS.terminalReady, parsed);
  },
  notifyTerminalResize(sessionId: string, size: TerminalSize): void {
    const parsed = parseSessionTerminalSize({ sessionId, size });
    if (parsed === null) {
      throw new Error('Refused to send an invalid terminal size payload');
    }
    ipcRenderer.send(IPC_CHANNELS.terminalResize, parsed);
  },
  async readClipboardText(): Promise<string | null> {
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.clipboardReadText);
    return isClipboardText(payload) ? payload : null;
  },
  writeClipboardText(text: string): void {
    if (!isClipboardText(text) || text.length === 0) {
      throw new Error('Refused to send an invalid clipboard payload');
    }
    ipcRenderer.send(IPC_CHANNELS.clipboardWriteText, text);
  },
  minimizeWindow(): void {
    ipcRenderer.send(IPC_CHANNELS.windowMinimize);
  },
  toggleMaximizeWindow(): void {
    ipcRenderer.send(IPC_CHANNELS.windowMaximizeToggle);
  },
  closeWindow(): void {
    ipcRenderer.send(IPC_CHANNELS.windowClose);
  },
  async getWindowState(): Promise<WindowState | null> {
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.windowGetState);
    return parseWindowState(payload);
  },
  onWindowStateChanged(listener: (state: WindowState) => void): void {
    ipcRenderer.on(IPC_CHANNELS.windowStateChanged, (_event, payload: unknown) => {
      const state = parseWindowState(payload);
      if (state !== null) {
        listener(state);
      }
    });
  },
  async getTheme(): Promise<ThemeMode> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.themeGet);
      return parseThemeMode(payload) ?? DEFAULT_THEME_MODE;
    } catch {
      return DEFAULT_THEME_MODE;
    }
  },
  onThemeChanged(listener: (mode: ThemeMode) => void): void {
    ipcRenderer.on(IPC_CHANNELS.themeChanged, (_event, payload: unknown) => {
      const mode = parseThemeMode(payload);
      if (mode !== null) {
        listener(mode);
      }
    });
  },
  async getCatalog(): Promise<CatalogSnapshot> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogGet);
      return parseCatalogSnapshot(payload) ?? EMPTY_CATALOG;
    } catch {
      return EMPTY_CATALOG;
    }
  },
  onCatalogChanged(listener: (snapshot: CatalogSnapshot) => void): void {
    ipcRenderer.on(IPC_CHANNELS.catalogChanged, (_event, payload: unknown) => {
      const snapshot = parseCatalogSnapshot(payload);
      if (snapshot !== null) {
        listener(snapshot);
      }
    });
  },
  focusSession(sessionId: string): void {
    if (!isSessionIdentifier(sessionId)) {
      throw new Error('Refused to send an invalid session identifier');
    }
    ipcRenderer.send(IPC_CHANNELS.catalogFocusSession, sessionId);
  },
  selectProject(projectId: string | null): void {
    if (!isProjectSelection(projectId)) {
      throw new Error('Refused to send an invalid Project selection');
    }
    ipcRenderer.send(IPC_CHANNELS.catalogSelectProject, projectId);
  },
  async createProjectWithDetails(
    request: CreateProjectDetailsRequest,
  ): Promise<CreateProjectResult> {
    const parsed = parseCreateProjectDetailsRequest(request);
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project creation payload');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogCreateProject, parsed);
    return (
      parseCreateProjectResult(payload) ?? {
        ok: false,
        reason: 'failed',
        error: PROJECT_CREATE_FAILED_ERROR,
      }
    );
  },
  async suggestProjectBranch(directory?: string | null): Promise<string | null> {
    const parsed = parseSuggestedProjectBranchRequest(
      directory === undefined || directory === null ? {} : { directory },
    );
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project Branch request');
    }
    const payload: unknown = await ipcRenderer.invoke(
      IPC_CHANNELS.catalogSuggestProjectBranch,
      parsed,
    );
    return parseSuggestedProjectBranch(payload);
  },
  async inspectProjectDirectory(directory?: string | null): Promise<ProjectDirectoryInspection> {
    const parsed = parseInspectProjectDirectoryRequest(
      directory === undefined || directory === null ? {} : { directory },
    );
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project Directory request');
    }
    const payload: unknown = await ipcRenderer.invoke(
      IPC_CHANNELS.catalogInspectProjectDirectory,
      parsed,
    );
    return (
      parseProjectDirectoryInspection(payload) ?? {
        ok: false,
        error: PROJECT_DIRECTORY_INVALID_ERROR,
      }
    );
  },
  async chooseProjectDirectory(
    defaultPath?: string | null,
  ): Promise<ProjectDirectoryInspection | null> {
    const parsed = parseChooseWorkingDirectoryRequest(
      defaultPath === undefined || defaultPath === null ? {} : { defaultPath },
    );
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project Directory picker request');
    }
    const payload: unknown = await ipcRenderer.invoke(
      IPC_CHANNELS.catalogChooseProjectDirectory,
      parsed,
    );
    return parseProjectDirectoryInspection(payload);
  },
  async setProjectDirectory(projectId: string, directory: string): Promise<CreateProjectResult> {
    const parsed = parseSetProjectDirectoryRequest({ projectId, directory });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project Directory payload');
    }
    const payload: unknown = await ipcRenderer.invoke(
      IPC_CHANNELS.catalogSetProjectDirectory,
      parsed,
    );
    return (
      parseCreateProjectResult(payload) ?? {
        ok: false,
        reason: 'invalid-directory',
        error: PROJECT_DIRECTORY_INVALID_ERROR,
      }
    );
  },
  async getProjectRepos(projectId: string): Promise<ProjectReposSnapshot | null> {
    const parsed = parseProjectReposRequest({ projectId });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project identifier');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogProjectRepos, parsed);
    return parseProjectReposSnapshot(payload);
  },
  async openProjectLink(url: string): Promise<OpenArtifactResult> {
    if (typeof url !== 'string') {
      return { ok: false, error: 'Invalid link.' };
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.projectOpenLink, url);
      return (
        parseOpenArtifactResult(payload) ?? {
          ok: false,
          error: 'Invalid link.',
        }
      );
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Invalid link.',
      };
    }
  },
  async renameProject(projectId: string, name: string): Promise<boolean> {
    const parsed = parseRenameProjectRequest({ projectId, name });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project rename payload');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogRenameProject, parsed);
    return payload === true;
  },
  async archiveProject(projectId: string): Promise<boolean> {
    const parsed = parseArchiveProjectRequest({ projectId });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project identifier');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogArchiveProject, parsed);
    return payload === true;
  },
  async unarchiveProject(projectId: string): Promise<boolean> {
    const parsed = parseUnarchiveProjectRequest({ projectId });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project identifier');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogUnarchiveProject, parsed);
    return payload === true;
  },
  async deleteProject(projectId: string): Promise<boolean> {
    const parsed = parseDeleteProjectRequest({ projectId });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project identifier');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogDeleteProject, parsed);
    return payload === true;
  },
  async saveProjectNote(projectId: string, notes: string): Promise<boolean> {
    const parsed = parseSaveProjectNoteRequest({ projectId, notes });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Project Note payload');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogSaveProjectNote, parsed);
    return payload === true;
  },
  async moveSession(sessionId: string, projectId: string | null): Promise<boolean> {
    const parsed = parseMoveSessionRequest({ sessionId, projectId });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Session move payload');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogMoveSession, parsed);
    return payload === true;
  },
  archiveSession(sessionId: string): void {
    if (!isSessionIdentifier(sessionId)) {
      throw new Error('Refused to send an invalid session identifier');
    }
    ipcRenderer.send(IPC_CHANNELS.catalogArchiveSession, sessionId);
  },
  unarchiveSession(sessionId: string): void {
    if (!isSessionIdentifier(sessionId)) {
      throw new Error('Refused to send an invalid session identifier');
    }
    ipcRenderer.send(IPC_CHANNELS.catalogUnarchiveSession, sessionId);
  },
  async renameSession(sessionId: string, title: string): Promise<boolean> {
    const parsed = parseSessionRenameRequest({ sessionId, title });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Session rename payload');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.catalogRenameSession, parsed);
    return payload === true;
  },
  async chooseWorkingDirectory(defaultPath?: string | null): Promise<string | null> {
    const parsed = parseChooseWorkingDirectoryRequest(
      defaultPath === undefined || defaultPath === null ? {} : { defaultPath },
    );
    if (parsed === null) {
      throw new Error('Refused to send an invalid Working Directory picker request');
    }
    const payload: unknown = await ipcRenderer.invoke(
      IPC_CHANNELS.draftChooseWorkingDirectory,
      parsed,
    );
    return parseWorkingDirectoryPick(payload);
  },
  async prepareDraft(
    workingDirectory: string | null,
    targetProjectId?: string | null,
  ): Promise<readonly DraftCommand[]> {
    const request = parseDraftPrepareRequest({
      workingDirectory,
      ...(targetProjectId === undefined || targetProjectId === null ? {} : { targetProjectId }),
    });
    if (request === null) {
      throw new Error('Refused to send an invalid Draft prepare request');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.draftPrepare, request);
    return parseDraftCommandsResponse(payload) ?? [];
  },
  async sendDraft(request: DraftSendRequest): Promise<DraftSendResult> {
    const parsed = parseDraftSendRequest(request);
    if (parsed === null) {
      throw new Error('Refused to send an invalid Draft Session payload');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.draftSend, parsed);
    return (
      parseDraftSendResult(payload) ?? {
        ok: false,
        error: 'The Session could not be started.',
      }
    );
  },
  async startDraftSandbox(request: DraftSandboxStartRequest): Promise<SandboxStartResult> {
    const parsed = parseDraftSandboxStartRequest(request);
    if (parsed === null) {
      throw new Error('Refused to send an invalid Draft Sandbox start request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.draftSandboxStart, parsed);
      return (
        parseSandboxStartResult(payload) ?? {
          ok: false,
          error: 'The Sandbox could not be started.',
        }
      );
    } catch {
      return { ok: false, error: 'The Sandbox could not be started.' };
    }
  },
  async retryDraftSandbox(draftId: string): Promise<SandboxStartResult> {
    const parsed = parseDraftSandboxRetryRequest({ draftId });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Draft Sandbox retry request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.draftSandboxRetry, parsed);
      return (
        parseSandboxStartResult(payload) ?? {
          ok: false,
          error: 'The Sandbox could not be started.',
        }
      );
    } catch {
      return { ok: false, error: 'The Sandbox could not be started.' };
    }
  },
  async dropDraftSandbox(draftId: string): Promise<boolean> {
    const parsed = parseDraftSandboxDropRequest({ draftId });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Draft Sandbox drop request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.draftSandboxDrop, parsed);
      return parseDraftSandboxDropResult(payload);
    } catch {
      return false;
    }
  },
  removeQueuedMessage(sessionId: string, kind: QueueKind, index: number, text: string): void {
    const parsed = parseRemoveQueuedMessage({ sessionId, kind, index, text });
    if (parsed === null) {
      throw new Error('Refused to send an invalid queued message target');
    }
    ipcRenderer.send(IPC_CHANNELS.catalogRemoveQueuedMessage, parsed);
  },
  onArtifactPublished(listener): void {
    ipcRenderer.on(IPC_CHANNELS.artifactPublished, (_event, payload: unknown) => {
      const event = parseSessionArtifact(payload);
      if (event !== null) {
        listener(event);
      }
    });
  },
  async getArtifactSnapshot(): Promise<ArtifactSnapshot> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.artifactSnapshot);
      return parseArtifactSnapshot(payload) ?? { sessions: {} };
    } catch {
      return { sessions: {} };
    }
  },
  async openArtifact(kind: ArtifactKind, ref: string): Promise<OpenArtifactResult> {
    const parsed = parseOpenArtifactRequest({ kind, ref });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Artifact open request');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.artifactOpen, parsed);
    return (
      parseOpenArtifactResult(payload) ?? {
        ok: false,
        error: 'The Artifact could not be opened.',
      }
    );
  },
  async getSandboxSnapshot(): Promise<SandboxSnapshot> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.sandboxSnapshot);
      return parseSandboxSnapshot(payload) ?? EMPTY_SANDBOX_SNAPSHOT;
    } catch {
      return EMPTY_SANDBOX_SNAPSHOT;
    }
  },
  onSandboxChanged(listener): void {
    ipcRenderer.on(IPC_CHANNELS.sandboxChanged, (_event, payload: unknown) => {
      const snapshot = parseSandboxSnapshot(payload);
      if (snapshot !== null) {
        listener(snapshot);
      }
    });
  },
  async startSandbox(sessionId: string): Promise<SandboxStartResult> {
    const request = parseSandboxStartRequest({ sessionId });
    if (request === null) {
      throw new Error('Refused to send an invalid Sandbox start request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.sandboxStart, request);
      return (
        parseSandboxStartResult(payload) ?? {
          ok: false,
          error: 'The Sandbox could not be started.',
        }
      );
    } catch {
      return { ok: false, error: 'The Sandbox could not be started.' };
    }
  },
  async terminateSandbox(request: SandboxTerminateRequest): Promise<SandboxTerminateResult> {
    const parsed = parseSandboxTerminateRequest(request);
    if (parsed === null) {
      throw new Error('Refused to send an invalid Sandbox terminate request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.sandboxTerminate, parsed);
      return (
        parseSandboxTerminateResult(payload) ?? {
          ok: false,
          error: 'The Sandbox could not be terminated.',
        }
      );
    } catch {
      return { ok: false, error: 'The Sandbox could not be terminated.' };
    }
  },
  async getQuestionnaireSnapshot(sessionId: string): Promise<QuestionnaireSnapshot> {
    const request = parseQuestionnaireSnapshotRequest({ sessionId });
    if (request === null) {
      throw new Error('Refused to send an invalid Questionnaire snapshot request');
    }
    const fallback: QuestionnaireSnapshot = { sessionId: request.sessionId, records: [] };
    try {
      const payload: unknown = await ipcRenderer.invoke(
        IPC_CHANNELS.questionnaireSnapshot,
        request,
      );
      return parseQuestionnaireSnapshot(payload) ?? fallback;
    } catch {
      return fallback;
    }
  },
  async submitQuestionnaire(
    sessionId: string,
    id: string,
    answers: readonly string[],
    remarks: string,
  ): Promise<boolean> {
    const parsed = parseQuestionnaireSubmitRequest({ sessionId, id, answers, remarks });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Questionnaire submit request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.questionnaireSubmit, parsed);
      return payload === true;
    } catch {
      return false;
    }
  },
  async dismissQuestionnaire(sessionId: string, id: string): Promise<boolean> {
    const parsed = parseQuestionnaireDismissRequest({ sessionId, id });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Questionnaire dismiss request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.questionnaireDismiss, parsed);
      return payload === true;
    } catch {
      return false;
    }
  },
  onQuestionnaireChanged(listener): void {
    ipcRenderer.on(IPC_CHANNELS.questionnaireChanged, (_event, payload: unknown) => {
      const snapshot = parseQuestionnaireSnapshot(payload);
      if (snapshot !== null) {
        listener(snapshot);
      }
    });
  },
  async getConversationSnapshot(sessionId: string): Promise<ConversationSnapshot> {
    const request = parseConversationSnapshotRequest({ sessionId });
    if (request === null) {
      throw new Error('Refused to send an invalid Conversation snapshot request');
    }
    const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.conversationSnapshot, request);
    const snapshot = parseConversationSnapshot(payload);
    if (snapshot === null || snapshot.sessionId.length === 0) {
      throw new Error('Refused to accept an invalid Conversation snapshot');
    }
    return snapshot;
  },
  async sendConversationMessage(
    sessionId: string,
    text: string,
    mode: ConversationSendMode = 'send',
  ): Promise<boolean> {
    const request = parseConversationSendRequest({ sessionId, text, mode });
    if (request === null) {
      throw new Error('Refused to send an invalid Conversation message request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.conversationSend, request);
      return payload === true;
    } catch {
      return false;
    }
  },
  onConversationChanged(listener): void {
    ipcRenderer.on(IPC_CHANNELS.conversationChanged, (_event: unknown, payload: unknown) => {
      const snapshot = parseConversationSnapshot(payload);
      if (snapshot !== null) {
        listener(snapshot);
      }
    });
  },
  async getRetroSnapshot(sessionId: string): Promise<RetroSnapshot> {
    const request = parseRetroSnapshotRequest({ sessionId });
    if (request === null) {
      throw new Error('Refused to send an invalid Retro snapshot request');
    }
    const fallback: RetroSnapshot = { sessionId: request.sessionId, records: [] };
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.retroSnapshot, request);
      return parseRetroSnapshot(payload) ?? fallback;
    } catch {
      return fallback;
    }
  },
  async dismissRetro(sessionId: string, id: string): Promise<boolean> {
    const parsed = parseRetroDismissRequest({ sessionId, id });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Retro dismiss request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.retroDismiss, parsed);
      return payload === true;
    } catch {
      return false;
    }
  },
  async redoRetro(
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
    additions: readonly RetroAddition[],
  ): Promise<boolean> {
    const parsed = parseRetroRedoRequest({ sessionId, id, fixes, remarks, additions });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Retro redo request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.retroRedo, parsed);
      return payload === true;
    } catch {
      return false;
    }
  },
  async submitRetro(
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
  ): Promise<RetroSubmitResult> {
    const parsed = parseRetroSubmitRequest({ sessionId, id, fixes, remarks });
    if (parsed === null) {
      throw new Error('Refused to send an invalid Retro submit request');
    }
    const fallback: RetroSubmitResult = { ok: false, error: 'Retro submit failed.' };
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.retroSubmit, parsed);
      return parseRetroSubmitResult(payload) ?? fallback;
    } catch (error: unknown) {
      console.error('[pocockpit] failed to submit the Retro:', error);
      return fallback;
    }
  },
  onRetroChanged(listener): void {
    ipcRenderer.on(IPC_CHANNELS.retroChanged, (_event, payload: unknown) => {
      const snapshot = parseRetroSnapshot(payload);
      if (snapshot !== null) {
        listener(snapshot);
      }
    });
  },
  async scanFootprint(): Promise<FootprintScanResult> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.footprintScan);
      return parseFootprintScanResult(payload) ?? { ok: false, error: FOOTPRINT_SCAN_FAILED_ERROR };
    } catch {
      return { ok: false, error: FOOTPRINT_SCAN_FAILED_ERROR };
    }
  },
  async cleanupFootprint(request: FootprintCleanupRequest): Promise<FootprintCleanupResult> {
    const parsed = parseFootprintCleanupRequest(request);
    if (parsed === null) {
      throw new Error('Refused to send an invalid Footprint cleanup request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.footprintCleanup, parsed);
      return (
        parseFootprintCleanupResult(payload) ?? {
          ok: false,
          error: FOOTPRINT_CLEANUP_FAILED_ERROR,
        }
      );
    } catch {
      return { ok: false, error: FOOTPRINT_CLEANUP_FAILED_ERROR };
    }
  },
  async getSpeechModelStatus(): Promise<SpeechModelStatus> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.speechModelStatus);
      return parseSpeechModelStatus(payload) ?? EMPTY_SPEECH_MODEL_STATUS;
    } catch {
      return EMPTY_SPEECH_MODEL_STATUS;
    }
  },
  async startSpeechModelDownload(
    request: SpeechModelDownloadRequest,
  ): Promise<SpeechModelDownloadResult> {
    const parsed = parseSpeechModelDownloadRequest(request);
    if (parsed === null) {
      throw new Error('Refused to send an invalid Speech Model download request');
    }
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.speechModelDownload, parsed);
      return (
        parseSpeechModelDownloadResult(payload) ?? {
          ok: false,
          error: SPEECH_MODEL_DOWNLOAD_FAILED_ERROR,
        }
      );
    } catch {
      return { ok: false, error: SPEECH_MODEL_DOWNLOAD_FAILED_ERROR };
    }
  },
  onSpeechModelChanged(listener): void {
    ipcRenderer.on(IPC_CHANNELS.speechModelChanged, (_event, payload: unknown) => {
      const status = parseSpeechModelStatus(payload);
      if (status !== null) {
        listener(status);
      }
    });
  },
  async startSpeechVoiceInput(): Promise<SpeechVoiceResult> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.speechVoiceStart);
      return parseSpeechVoiceResult(payload) ?? { ok: false, error: SPEECH_VOICE_FAILED_ERROR };
    } catch {
      return { ok: false, error: SPEECH_VOICE_FAILED_ERROR };
    }
  },
  async stopSpeechVoiceInput(): Promise<SpeechVoiceResult> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.speechVoiceStop);
      return parseSpeechVoiceResult(payload) ?? { ok: false, error: SPEECH_VOICE_FAILED_ERROR };
    } catch {
      return { ok: false, error: SPEECH_VOICE_FAILED_ERROR };
    }
  },
  async cancelSpeechVoiceInput(): Promise<SpeechVoiceResult> {
    try {
      const payload: unknown = await ipcRenderer.invoke(IPC_CHANNELS.speechVoiceCancel);
      return parseSpeechVoiceResult(payload) ?? { ok: false, error: SPEECH_VOICE_FAILED_ERROR };
    } catch {
      return { ok: false, error: SPEECH_VOICE_FAILED_ERROR };
    }
  },
  onSpeechVoiceChanged(listener): void {
    ipcRenderer.on(IPC_CHANNELS.speechVoiceChanged, (_event, payload: unknown) => {
      const status = parseSpeechVoiceStatus(payload);
      if (status !== null) {
        listener(status);
      }
    });
  },
};

contextBridge.exposeInMainWorld('pocockpit', bridge);

import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';

import type { ArtifactSnapshot } from '../shared/attachment-store';
import type {
  ConversationSendMode,
  ConversationSnapshot,
  CreateProjectDetailsRequest,
  CreateProjectResult,
  DraftSendRequest,
  DraftSendResult,
  ProjectDirectoryInspection,
  QuestionnaireSnapshot,
  RetroSnapshot,
  RetroSubmitResult,
  SessionArtifact,
  TerminalSize,
} from '../shared/bridge';
import { TALK_MESSAGE_MAX_LENGTH, isConversationSendMode } from '../shared/conversation';
import { EMPTY_DRAFT_COMMANDS } from '../shared/draft-command';
import type { DraftCommand } from '../shared/draft-command';
import { normalizeOptionalWorkingDirectory, normalizeWorkingDirectory } from '../shared/draft';
import {
  hasProjectTarget,
  normalizeProjectDirectory,
  normalizeProjectName,
  PROJECT_DIRECTORY_INVALID_ERROR,
  PROJECT_TARGET_UNAVAILABLE_ERROR,
  projectAcceptsWorkingDirectory,
} from '../shared/project';
import {
  isProjectBranch,
  suggestProjectBranch as suggestBranchName,
} from '../shared/project-branch';
import type { ProjectReposSnapshot } from '../shared/project-repos';
import type { ProjectSummary } from '../shared/project';
import {
  buildProjectNotesPayload,
  buildProjectStatePayload,
  buildProjectTldrPayload,
  buildProjectTldrSavePayload,
} from '../shared/project-context';
import { validateProjectTldrParagraph } from '../shared/project-tldr';
import {
  ALT_ENTER_SEQUENCE,
  EMPTY_SESSION_QUEUE,
  ENTER_SEQUENCE,
  removeQueuedMessageFromQueue,
} from '../shared/queue';
import type { QueuedMessageTarget, SessionQueueState } from '../shared/queue';
import type { SessionSummary } from '../shared/session';
import { deriveSessionTitle, normalizeSessionName } from '../shared/session';
import type { ThemeMode } from '../shared/theme';
import { toPendingQuestionnaire } from '../shared/questionnaire';
import {
  RETRO_SUBMIT_UNAVAILABLE_ERROR,
  resolveRetroRecord,
  retroSubmitBlockedReason,
  toPendingRetro,
} from '../shared/retro';
import type { RetroAddition } from '../shared/retro';
import { EMPTY_WORKER_SANDBOX_SNAPSHOT } from '../shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../shared/sandbox-agent';
import { parseWorkerToMainMessage } from '../shared/session-worker-protocol';
import type { MainToWorkerMessage } from '../shared/session-worker-protocol';
import { defaultSkillPresentation, normalizeSkillPresentation } from '../shared/skills';
import type { SkillPresentation } from '../shared/skills';
import type { AttachmentStore } from './attachment-store';
import { createConversationStore } from './conversation-store';
import type { ConversationStore } from './conversation-store';
import { readLegacyTranscript } from './conversation-legacy';
import { createQuestionnaireStore } from './questionnaire-store';
import type { QuestionnaireStore } from './questionnaire-store';
import { createRetroStore } from './retro-store';
import type { RetroStore } from './retro-store';
import { createRetroHandoffWriter } from './retro-handoff-writer';
import type { RetroHandoffWriter } from './retro-handoff-writer';
import { discoverRepos } from './repo-discovery';
import { collectTakenBranches, readProjectRepos } from './project-repos';
import type { ProjectRepoDeps } from './project-repos';
import type { SessionCatalog, SessionStore } from './session-store';

export interface SessionWorkerStart {
  readonly sessionId: string;
  readonly cwd: string;
  readonly resumeFile?: string;
  readonly cols: number;
  readonly rows: number;
  readonly skillPreferences?: SkillPresentation;
}

export interface SessionWorker {
  postMessage(message: MainToWorkerMessage): void;
  onMessage(listener: (message: unknown) => void): void;
  onExit(listener: (code: number) => void): void;
  kill(): void;
}

export type SessionWorkerFactory = (start: SessionWorkerStart) => SessionWorker;

export interface TerminalOutputEvent {
  readonly sessionId: string;
  readonly data: string;
}

export interface ArchiveConfirmationRequest {
  readonly sessionId: string;
  readonly title: string;
}

export type ConfirmArchive = (request: ArchiveConfirmationRequest) => Promise<boolean>;

export interface ProjectArchiveConfirmationRequest {
  readonly projectId: string;
  readonly name: string;
  readonly generatingCount: number;
}

export type ConfirmProjectArchive = (
  request: ProjectArchiveConfirmationRequest,
) => Promise<boolean>;

export interface SessionManagerOptions {
  readonly store: SessionStore;
  readonly attachments: AttachmentStore;
  readonly spawnWorker: SessionWorkerFactory;
  readonly directoryExists?: (projectPath: string) => boolean;
  readonly stopTimeoutMs?: number;
  readonly readyTimeoutMs?: number;
  readonly draftIdleTimeoutMs?: number;
  readonly createSessionId?: () => string;
  readonly now?: () => Date;
  readonly confirmArchive?: ConfirmArchive;
  readonly confirmArchiveProject?: ConfirmProjectArchive;
  readonly promoteDraftSandbox?: (draftId: string, sessionId: string) => boolean;
  readonly sandboxSnapshotFor?: (sessionId: string) => WorkerSandboxSnapshot;
  readonly questionnaires?: QuestionnaireStore;
  readonly conversations?: ConversationStore;
  readonly retros?: RetroStore;
  readonly retroHandoffWriter?: RetroHandoffWriter;
  readonly repoDeps?: ProjectRepoDeps;
  readonly random?: () => number;
  readonly onTranscriptActivity?: (sessionId: string, sessionFile?: string) => void;
  readonly getSkillPreferences?: () => SkillPresentation;
}

export interface SessionManager {
  snapshot(): SessionCatalog;
  focusSession(sessionId: string): boolean;
  prepareDraft(
    workingDirectory: string | null,
    targetProjectId?: string | null,
  ): Promise<readonly DraftCommand[]>;
  sendDraft(request: DraftSendRequest): Promise<DraftSendResult>;
  selectProject(projectId: string | null): void;
  createProjectWithDetails(request: CreateProjectDetailsRequest): Promise<CreateProjectResult>;
  suggestProjectBranch(directory?: string | null): Promise<string | null>;
  inspectProjectDirectory(directory?: string | null): ProjectDirectoryInspection;
  setProjectDirectory(projectId: string, directory: string): Promise<CreateProjectResult>;
  getProjectRepos(projectId: string): Promise<ProjectReposSnapshot | null>;
  renameProject(projectId: string, name: string): boolean;
  archiveProject(projectId: string): Promise<boolean>;
  unarchiveProject(projectId: string): boolean;
  deleteProject(projectId: string): boolean;
  saveProjectNote(projectId: string, notes: string): boolean;
  moveSession(sessionId: string, projectId: string | null): boolean;
  archiveSession(sessionId: string): Promise<boolean>;
  unarchiveSession(sessionId: string): void;
  renameSession(sessionId: string, title: string): Promise<boolean>;
  handleTerminalReady(sessionId: string, size: TerminalSize): void;
  handleTerminalResize(sessionId: string, size: TerminalSize): void;
  handleTerminalInput(sessionId: string, data: string): void;
  removeQueuedMessage(sessionId: string, target: QueuedMessageTarget): boolean;
  notifyThemeChanged(mode: ThemeMode): void;
  refreshSandboxSnapshots(): void;
  updateSkillPresentation(presentation: SkillPresentation): void;
  invalidateDraftRuntime(): void;
  hasGeneratingSessions(): boolean;
  runningAgentTempDirs(): readonly string[];
  shutdown(): Promise<void>;
  onCatalogChanged(listener: (catalog: SessionCatalog) => void): () => void;
  onTerminalOutput(listener: (event: TerminalOutputEvent) => void): () => void;
  onArtifactPublished(listener: (event: SessionArtifact) => void): () => void;
  getArtifactSnapshot(): ArtifactSnapshot;
  getQuestionnaireSnapshot(sessionId: string): QuestionnaireSnapshot;
  submitQuestionnaire(
    sessionId: string,
    id: string,
    answers: readonly string[],
    remarks: string,
  ): boolean;
  dismissQuestionnaire(sessionId: string, id: string): boolean;
  onQuestionnaireChanged(listener: (snapshot: QuestionnaireSnapshot) => void): () => void;
  getConversationSnapshot(sessionId: string): Promise<ConversationSnapshot>;
  sendConversationMessage(sessionId: string, text: string, mode?: ConversationSendMode): boolean;
  onConversationChanged(listener: (snapshot: ConversationSnapshot) => void): () => void;
  getRetroSnapshot(sessionId: string): RetroSnapshot;
  dismissRetro(sessionId: string, id: string): boolean;
  redoRetro(
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
    additions: readonly RetroAddition[],
  ): boolean;
  submitRetro(
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
  ): RetroSubmitResult;
  onRetroChanged(listener: (snapshot: RetroSnapshot) => void): () => void;
}

const DEFAULT_TERMINAL_SIZE: TerminalSize = { cols: 80, rows: 24 };
const DEFAULT_STOP_TIMEOUT_MS = 1500;
const DEFAULT_READY_TIMEOUT_MS = 20000;
const DEFAULT_DRAFT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

interface SessionRuntime {
  readonly worker: SessionWorker;
  readonly directory: string;
  readonly exitPromise: Promise<void>;
  readonly resolveExit: () => void;
  readonly readyPromise: Promise<string>;
  readonly resolveReady: (sessionFile: string) => void;
  readonly rejectReady: (error: Error) => void;
  readonly commandsPromise: Promise<readonly DraftCommand[]>;
  readonly resolveCommands: (commands: readonly DraftCommand[]) => void;
  readonly rejectCommands: (error: Error) => void;
  readySettled: boolean;
  commandsSettled: boolean;
  agentTempDir: string | null;
  draft: boolean;
  commands: readonly DraftCommand[];
  generating: boolean;
  queue: SessionQueueState;
  projectContext: ProjectSummary | null;
  readonly pendingRenames: Map<number, (ok: boolean) => void>;
  stopping: boolean;
  exited: boolean;
  killTimer: ReturnType<typeof setTimeout> | null;
}

function defaultDirectoryExists(projectPath: string): boolean {
  try {
    return statSync(projectPath).isDirectory();
  } catch {
    return false;
  }
}

async function appendSessionName(filePath: string, name: string): Promise<boolean> {
  if (!existsSync(filePath)) {
    return false;
  }
  try {
    const pi = await import('@earendil-works/pi-coding-agent');
    pi.SessionManager.open(filePath).appendSessionInfo(name);
    return true;
  } catch {
    return false;
  }
}

export function createSessionManager(options: SessionManagerOptions): SessionManager {
  const { store, attachments } = options;
  const directoryExists = options.directoryExists ?? defaultDirectoryExists;
  const repoDeps = options.repoDeps ?? {};
  const random = options.random ?? Math.random;
  const stopTimeoutMs = options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  const draftIdleTimeoutMs = options.draftIdleTimeoutMs ?? DEFAULT_DRAFT_IDLE_TIMEOUT_MS;
  const createSessionId = options.createSessionId ?? (() => randomUUID());
  const now = options.now ?? (() => new Date());
  const questionnaires =
    options.questionnaires ?? createQuestionnaireStore({ now: () => now().toISOString() });
  const conversations =
    options.conversations ??
    createConversationStore({ questionnaires, now: () => now().toISOString() });
  const retros = options.retros ?? createRetroStore({ now: () => now().toISOString() });
  const retroHandoffWriter =
    options.retroHandoffWriter ?? createRetroHandoffWriter({ now: () => now().toISOString() });
  const confirmArchive = options.confirmArchive ?? (() => Promise.resolve(true));
  const confirmArchiveProject = options.confirmArchiveProject ?? (() => Promise.resolve(true));
  const promoteDraftSandbox =
    options.promoteDraftSandbox ??
    ((): boolean => {
      return false;
    });
  const sandboxSnapshotFor = options.sandboxSnapshotFor ?? (() => EMPTY_WORKER_SANDBOX_SNAPSHOT);
  const getSkillPreferences = options.getSkillPreferences ?? defaultSkillPresentation;
  const pendingArchives = new Set<string>();
  const pendingProjectArchives = new Set<string>();
  const runtimes = new Map<string, SessionRuntime>();
  let nextRenameRequestId = 1;
  const sizes = new Map<string, TerminalSize>();
  let draftRuntime: {
    readonly sessionId: string;
    readonly directory: string;
    readonly runtime: SessionRuntime;
  } | null = null;
  let draftIdleTimer: ReturnType<typeof setTimeout> | null = null;
  const unread = new Set<string>();
  const errors = new Map<string, string>();
  const catalogListeners = new Set<(catalog: SessionCatalog) => void>();
  const outputListeners = new Set<(event: TerminalOutputEvent) => void>();
  const artifactListeners = new Set<(event: SessionArtifact) => void>();
  let lastSize: TerminalSize = DEFAULT_TERMINAL_SIZE;
  let shuttingDown = false;

  const sameProject = (a: ProjectSummary | null, b: ProjectSummary | null): boolean =>
    a?.id === b?.id &&
    a?.name === b?.name &&
    (a?.directory ?? null) === (b?.directory ?? null) &&
    (a?.branch ?? null) === (b?.branch ?? null);

  const projectContextFor = (sessionId: string): ProjectSummary | null => {
    const catalog = store.snapshot();
    const session = catalog.sessions.find((entry) => entry.id === sessionId);
    if (session === undefined || session.projectId === null) {
      return null;
    }
    const project = catalog.projects.find((entry) => entry.id === session.projectId);
    return project === undefined
      ? null
      : {
          id: project.id,
          name: project.name,
          archived: project.archived,
          directory: project.directory,
          branch: project.branch,
        };
  };

  const syncProjectContexts = (): void => {
    for (const [sessionId, runtime] of runtimes) {
      if (runtime.exited || runtime.stopping) {
        continue;
      }
      const next = projectContextFor(sessionId);
      if (sameProject(runtime.projectContext, next)) {
        continue;
      }
      runtime.projectContext = next;
      runtime.worker.postMessage({ type: 'project-context', project: next });
    }
  };

  const overlay = (session: SessionSummary): SessionSummary => {
    const runtime = runtimes.get(session.id);
    const error = errors.get(session.id);
    const pendingRecord = questionnaires.pendingRecord(session.id);
    const pendingQuestionnaire =
      pendingRecord === null ? null : toPendingQuestionnaire(pendingRecord);
    const pendingRetroRecord = retros.pendingRecord(session.id);
    const pendingRetro = pendingRetroRecord === null ? null : toPendingRetro(pendingRetroRecord);
    return {
      ...session,
      ...(runtime !== undefined
        ? { running: true, generating: runtime.generating, queue: runtime.queue }
        : {}),
      ...(pendingQuestionnaire !== null ? { pendingQuestionnaire } : {}),
      ...(pendingRetro !== null ? { pendingRetro } : {}),
      ...(unread.has(session.id) ? { unread: true } : {}),
      ...(error !== undefined ? { error } : {}),
    };
  };

  const snapshot = (): SessionCatalog => {
    const catalog = store.snapshot();
    return {
      ...catalog,
      sessions: catalog.sessions.map(overlay),
    };
  };

  const notifyCatalog = (): void => {
    const catalog = snapshot();
    for (const listener of catalogListeners) {
      listener(catalog);
    }
    syncProjectContexts();
  };

  const findSession = (sessionId: string): SessionSummary | undefined =>
    store.snapshot().sessions.find((entry) => entry.id === sessionId);

  const earliestConversationRecord = (
    sessionId: string,
  ): { readonly at: string; readonly startsTurn: boolean } | null => {
    const records = conversations.records(sessionId);
    let earliest: { readonly at: string; readonly startsTurn: boolean } | null = null;
    let earliestTime = Number.POSITIVE_INFINITY;
    for (const record of records) {
      const parsed = Date.parse(record.createdAt);
      if (Number.isFinite(parsed)) {
        if (parsed < earliestTime) {
          earliestTime = parsed;
          earliest = { at: record.createdAt, startsTurn: record.kind === 'humanMessage' };
        }
      } else {
        earliest ??= { at: record.createdAt, startsTurn: record.kind === 'humanMessage' };
      }
    }
    return earliest;
  };

  const legacyCache = new Map<string, string>();

  const legacyFileSignature = (sessionPath: string): string => {
    try {
      const info = statSync(sessionPath);
      return `${String(info.mtimeMs)}:${String(info.size)}`;
    } catch {
      return 'missing';
    }
  };

  const legacyKeyFor = (sessionId: string, sessionPath: string): string => {
    const cutoff = earliestConversationRecord(sessionId);
    return [
      sessionPath,
      cutoff?.at ?? '',
      cutoff?.startsTurn === true ? '1' : '0',
      legacyFileSignature(sessionPath),
    ].join(',');
  };

  const legacyInFlight = new Map<string, Promise<void>>();

  const refreshLegacy = async (sessionId: string): Promise<void> => {
    const session = findSession(sessionId);
    if (session === undefined) {
      legacyCache.delete(sessionId);
      conversations.setLegacy(sessionId, []);
      return;
    }
    const key = legacyKeyFor(sessionId, session.path);
    if (legacyCache.get(sessionId) === key) {
      return;
    }
    const inFlight = legacyInFlight.get(sessionId);
    if (inFlight !== undefined) {
      await inFlight;
      if (legacyCache.get(sessionId) === key) {
        return;
      }
    }
    const promise = (async (): Promise<void> => {
      const current = findSession(sessionId);
      if (current === undefined) {
        return;
      }
      const cutoff = earliestConversationRecord(sessionId);
      const turns = await readLegacyTranscript(
        current.path,
        cutoff?.at,
        cutoff !== null && !cutoff.startsTurn,
      );
      const latest = findSession(sessionId);
      if (latest?.path !== current.path) {
        return;
      }
      const latestCutoff = earliestConversationRecord(sessionId);
      if (latestCutoff?.at !== cutoff?.at || latestCutoff?.startsTurn !== cutoff?.startsTurn) {
        return;
      }
      legacyCache.set(sessionId, legacyKeyFor(sessionId, current.path));
      conversations.setLegacy(sessionId, turns);
    })();
    legacyInFlight.set(sessionId, promise);
    try {
      await promise;
    } finally {
      if (legacyInFlight.get(sessionId) === promise) {
        legacyInFlight.delete(sessionId);
      }
    }
  };

  const emitOutput = (event: TerminalOutputEvent): void => {
    for (const listener of outputListeners) {
      listener(event);
    }
  };

  const emitArtifact = (event: SessionArtifact): void => {
    for (const listener of artifactListeners) {
      listener(event);
    }
  };

  const clearDraftIdleTimer = (): void => {
    if (draftIdleTimer !== null) {
      clearTimeout(draftIdleTimer);
      draftIdleTimer = null;
    }
  };

  const failPendingRenames = (runtime: SessionRuntime): void => {
    const pending = [...runtime.pendingRenames.values()];
    runtime.pendingRenames.clear();
    for (const resolve of pending) {
      resolve(false);
    }
  };

  const finishRuntime = (
    sessionId: string,
    runtime: SessionRuntime,
    outcome: { readonly crashed: boolean; readonly detail?: string },
  ): void => {
    if (runtime.exited) {
      return;
    }
    runtime.exited = true;
    if (!runtime.draft) {
      conversations.setRuntime(sessionId, { working: false });
    }
    const staleQuestionnaires = questionnaires.markStale(sessionId).length > 0;
    const staleRetros = retros.markStale(sessionId).length > 0;
    failPendingRenames(runtime);
    if (runtime.killTimer !== null) {
      clearTimeout(runtime.killTimer);
      runtime.killTimer = null;
    }
    const isCurrentRuntime = runtimes.get(sessionId) === runtime;
    if (isCurrentRuntime) {
      runtimes.delete(sessionId);
      if (draftRuntime?.runtime === runtime) {
        draftRuntime = null;
        clearDraftIdleTimer();
      }
      if (!runtime.draft) {
        if (!runtime.stopping && !errors.has(sessionId)) {
          errors.set(
            sessionId,
            outcome.detail ?? 'Session Worker exited unexpectedly (code unknown)',
          );
        }
        notifyCatalog();
      }
    }
    if ((staleQuestionnaires || staleRetros) && (runtime.draft || !isCurrentRuntime)) {
      notifyCatalog();
    }
    if (!runtime.readySettled) {
      runtime.readySettled = true;
      runtime.rejectReady(new Error(outcome.detail ?? 'Session Worker exited before it was ready'));
    }
    if (!runtime.commandsSettled) {
      runtime.commandsSettled = true;
      runtime.rejectCommands(
        new Error(outcome.detail ?? 'Session Worker exited before pi commands were ready'),
      );
    }
    runtime.resolveExit();
  };

  const stopRuntime = (sessionId: string, runtime: SessionRuntime): Promise<void> => {
    if (!runtime.stopping) {
      runtime.stopping = true;
      if (!runtime.draft) {
        conversations.setRuntime(sessionId, { working: false });
      }
      const staleQuestionnaires = questionnaires.markStale(sessionId).length > 0;
      const staleRetros = retros.markStale(sessionId).length > 0;
      runtime.worker.postMessage({ type: 'stop' });
      if (!runtime.exited) {
        runtime.killTimer = setTimeout(() => {
          runtime.killTimer = null;
          if (!runtime.exited) {
            runtime.worker.kill();
          }
        }, stopTimeoutMs);
        runtime.killTimer.unref();
      }
      if (staleQuestionnaires || staleRetros) {
        notifyCatalog();
      }
    }
    return runtime.exitPromise;
  };

  const wireRuntime = (sessionId: string, runtime: SessionRuntime): void => {
    const isCurrent = (): boolean => runtimes.get(sessionId) === runtime && !runtime.stopping;
    const seenConversationIds = new Set<string>();
    runtime.worker.onMessage((raw) => {
      const message = parseWorkerToMainMessage(raw);
      if (message === null) {
        return;
      }
      if (message.type === 'conversation-message') {
        if (
          runtimes.get(sessionId) !== runtime ||
          runtime.draft ||
          seenConversationIds.has(message.record.id)
        ) {
          return;
        }
        seenConversationIds.add(message.record.id);
        if (message.record.kind === 'silentTurn') {
          conversations.appendSilentTurn(sessionId);
        } else {
          conversations.appendMessage(sessionId, {
            kind: 'agentMessage',
            text: message.record.text,
          });
        }
        void refreshLegacy(sessionId);
        return;
      }
      if (message.type === 'conversation-stats') {
        if (runtimes.get(sessionId) === runtime && !runtime.draft) {
          conversations.setRuntime(sessionId, { meter: message.meter });
        }
        return;
      }
      if (runtime.exited) {
        return;
      }
      if (message.type === 'output') {
        if (isCurrent()) {
          emitOutput({ sessionId, data: message.data });
        }
        return;
      }
      if (message.type === 'agent-temp') {
        runtime.agentTempDir = message.agentTempDir;
        return;
      }
      if (message.type === 'ready') {
        if (message.agentTempDir !== undefined) {
          runtime.agentTempDir = message.agentTempDir;
        }
        if (isCurrent() && message.sessionFile !== undefined && !runtime.readySettled) {
          runtime.readySettled = true;
          runtime.resolveReady(message.sessionFile);
        }
        return;
      }
      if (message.type === 'commands') {
        runtime.commands = message.commands;
        if (!runtime.commandsSettled) {
          runtime.commandsSettled = true;
          runtime.resolveCommands(message.commands);
        }
        return;
      }
      if (message.type === 'transcript-appended') {
        options.onTranscriptActivity?.(sessionId, message.sessionFile);
        return;
      }
      if (message.type === 'artifact') {
        if (isCurrent() && !runtime.draft) {
          attachments.publishArtifact(sessionId, message.artifact);
          emitArtifact({ sessionId, artifact: message.artifact });
        }
        return;
      }
      if (message.type === 'state') {
        if (!isCurrent()) {
          return;
        }
        const wasGenerating = runtime.generating;
        runtime.generating = message.generating;
        runtime.queue = {
          steering: [...message.queue.steering],
          followUp: [...message.queue.followUp],
        };
        if (runtime.draft) {
          return;
        }
        conversations.setRuntime(sessionId, { working: message.generating });
        if (
          wasGenerating &&
          !message.generating &&
          store.snapshot().focusedSessionId !== sessionId
        ) {
          unread.add(sessionId);
        }
        notifyCatalog();
        return;
      }
      if (message.type === 'projects-state-request') {
        if (message.requestId <= 0) {
          return;
        }
        const catalog = snapshot();
        const trimmedProjectId = message.projectId?.trim() ?? '';
        const filter = trimmedProjectId.length > 0 ? { projectId: trimmedProjectId } : undefined;
        let payload: string;
        try {
          payload = buildProjectStatePayload(
            {
              projects: catalog.projects,
              sessions: catalog.sessions,
              focusedSessionId: catalog.focusedSessionId,
            },
            filter,
          );
        } catch {
          return;
        }
        try {
          runtime.worker.postMessage({
            type: 'projects-state-response',
            requestId: message.requestId,
            payload,
          });
        } catch {
          // The worker channel may already be closed.
        }
        return;
      }
      if (message.type === 'project-notes-request') {
        if (message.requestId <= 0) {
          return;
        }
        const catalog = snapshot();
        let payload: string;
        try {
          payload = buildProjectNotesPayload(
            { projects: catalog.projects, sessions: catalog.sessions },
            sessionId,
          );
        } catch {
          return;
        }
        try {
          runtime.worker.postMessage({
            type: 'project-notes-response',
            requestId: message.requestId,
            payload,
          });
        } catch {
          // The worker channel may already be closed.
        }
        return;
      }
      if (message.type === 'project-tldr-request') {
        if (message.requestId <= 0) {
          return;
        }
        const catalog = snapshot();
        let payload: string;
        try {
          payload = buildProjectTldrPayload(
            { projects: catalog.projects, sessions: catalog.sessions },
            sessionId,
          );
        } catch {
          return;
        }
        try {
          runtime.worker.postMessage({
            type: 'project-tldr-response',
            requestId: message.requestId,
            payload,
          });
        } catch {
          // The worker channel may already be closed.
        }
        return;
      }
      if (message.type === 'set-project-tldr-request') {
        if (message.requestId <= 0) {
          return;
        }
        let payload: string;
        try {
          const catalog = snapshot();
          const session = catalog.sessions.find((entry) => entry.id === sessionId);
          const projectId = session?.projectId ?? null;
          const project =
            projectId === null
              ? undefined
              : catalog.projects.find((entry) => entry.id === projectId);
          if (project === undefined) {
            payload = buildProjectTldrSavePayload('ungrouped');
          } else {
            const paragraph = validateProjectTldrParagraph(message.paragraph);
            if (paragraph === null) {
              payload = buildProjectTldrSavePayload('failed');
            } else {
              store.setProjectTldr(project.id, { paragraph });
              notifyCatalog();
              payload = buildProjectTldrSavePayload('saved');
            }
          }
        } catch {
          payload = buildProjectTldrSavePayload('failed');
        }
        try {
          runtime.worker.postMessage({
            type: 'set-project-tldr-response',
            requestId: message.requestId,
            payload,
          });
        } catch {
          // The worker channel may already be closed.
        }
        return;
      }
      if (message.type === 'rename-result') {
        const resolve = runtime.pendingRenames.get(message.requestId);
        if (resolve !== undefined) {
          runtime.pendingRenames.delete(message.requestId);
          resolve(message.ok);
        }
        return;
      }
      if (message.type === 'error') {
        failPendingRenames(runtime);
        if (runtime.draft) {
          const error = new Error(message.message);
          if (!runtime.readySettled) {
            runtime.readySettled = true;
            runtime.rejectReady(error);
          }
          if (!runtime.commandsSettled) {
            runtime.commandsSettled = true;
            runtime.rejectCommands(error);
          }
          return;
        }
        if (isCurrent()) {
          errors.set(sessionId, message.message);
          conversations.setRuntime(sessionId, { working: false });
          questionnaires.markStale(sessionId);
          retros.markStale(sessionId);
          if (!runtime.readySettled) {
            runtime.readySettled = true;
            runtime.rejectReady(new Error(message.message));
          }
          if (!runtime.commandsSettled) {
            runtime.commandsSettled = true;
            runtime.rejectCommands(new Error(message.message));
          }
          notifyCatalog();
        }
        return;
      }
      if (message.type === 'questionnaire-pending') {
        if (isCurrent() && !runtime.draft) {
          questionnaires.recordPending(sessionId, message.pending);
          notifyCatalog();
        }
        return;
      }
      if (message.type === 'questionnaire-stale') {
        const changed = questionnaires.markStale(sessionId, message.id);
        if (changed.length > 0) {
          notifyCatalog();
        }
        return;
      }
      if (message.type === 'retro-pending') {
        if (isCurrent() && !runtime.draft) {
          retros.recordPending(sessionId, message.pending);
          notifyCatalog();
        }
        return;
      }
      if (message.type === 'retro-stale') {
        const changed = retros.markStale(sessionId, message.id);
        if (changed.length > 0) {
          notifyCatalog();
        }
        return;
      }
      finishRuntime(sessionId, runtime, {
        crashed: !runtime.stopping,
        detail: `Session Worker exited unexpectedly (code ${String(message.code)})`,
      });
    });
    runtime.worker.onExit((code) => {
      finishRuntime(sessionId, runtime, {
        crashed: !runtime.stopping,
        detail: `Session Worker exited unexpectedly (code ${String(code)})`,
      });
    });
  };

  const spawnRuntime = (
    start: SessionWorkerStart,
    spawnOptions: { readonly draft?: boolean } = {},
  ): SessionRuntime => {
    const skillPreferences = normalizeSkillPresentation(getSkillPreferences());
    const worker = options.spawnWorker({ ...start, skillPreferences });
    let resolveExit = (): void => undefined;
    const exitPromise = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    let resolveReady!: (sessionFile: string) => void;
    let rejectReady!: (error: Error) => void;
    const readyPromise = new Promise<string>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    void readyPromise.catch(() => undefined);
    let resolveCommands!: (commands: readonly DraftCommand[]) => void;
    let rejectCommands!: (error: Error) => void;
    const commandsPromise = new Promise<readonly DraftCommand[]>((resolve, reject) => {
      resolveCommands = resolve;
      rejectCommands = reject;
    });
    void commandsPromise.catch(() => undefined);
    const draft = spawnOptions.draft === true;
    const runtime: SessionRuntime = {
      worker,
      directory: start.cwd,
      exitPromise,
      resolveExit,
      readyPromise,
      resolveReady,
      rejectReady,
      commandsPromise,
      resolveCommands,
      rejectCommands,
      readySettled: false,
      commandsSettled: false,
      agentTempDir: null,
      draft,
      commands: EMPTY_DRAFT_COMMANDS,
      generating: false,
      queue: EMPTY_SESSION_QUEUE,
      projectContext: projectContextFor(start.sessionId),
      pendingRenames: new Map(),
      stopping: false,
      exited: false,
      killTimer: null,
    };
    runtimes.set(start.sessionId, runtime);
    wireRuntime(start.sessionId, runtime);
    worker.postMessage({
      type: 'start',
      cwd: start.cwd,
      ...(start.resumeFile !== undefined ? { resumeFile: start.resumeFile } : {}),
      ...(start.resumeFile === undefined ? { sessionId: start.sessionId } : {}),
      cols: start.cols,
      rows: start.rows,
      skillPreferences,
    });
    worker.postMessage({
      type: 'sandbox-snapshot',
      snapshot: sandboxSnapshotFor(start.sessionId),
    });
    worker.postMessage({
      type: 'project-context',
      project: runtime.projectContext,
    });
    if (!draft) {
      notifyCatalog();
    }
    return runtime;
  };

  const spawnResumeRuntime = (session: SessionSummary): void => {
    const size = sizes.get(session.id) ?? lastSize;
    spawnRuntime({
      sessionId: session.id,
      cwd: session.workingDirectory,
      resumeFile: session.path,
      cols: size.cols,
      rows: size.rows,
    });
  };

  const awaitReady = (runtime: SessionRuntime): Promise<string> => {
    if (readyTimeoutMs <= 0) {
      return runtime.readyPromise;
    }
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        reject(new Error('Timed out waiting for the Session Worker to start'));
      }, readyTimeoutMs);
      timer.unref();
      runtime.readyPromise.then(
        (sessionFile) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(sessionFile);
        },
        (error: unknown) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  };

  const awaitCommands = (runtime: SessionRuntime): Promise<readonly DraftCommand[]> => {
    if (readyTimeoutMs <= 0) {
      return runtime.commandsPromise;
    }
    return new Promise<readonly DraftCommand[]>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        reject(new Error('Timed out waiting for pi commands'));
      }, readyTimeoutMs);
      timer.unref();
      runtime.commandsPromise.then(
        (commands) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(commands);
        },
        (error: unknown) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  };

  const isCurrentDraft = (runtime: SessionRuntime): boolean =>
    draftRuntime?.runtime === runtime && !runtime.exited && !runtime.stopping;

  const cancelDraftRuntime = (): void => {
    clearDraftIdleTimer();
    const current = draftRuntime;
    if (current === null) {
      return;
    }
    draftRuntime = null;
    if (!current.runtime.exited) {
      void stopRuntime(current.sessionId, current.runtime);
    }
  };

  const scheduleDraftIdleCancel = (runtime: SessionRuntime): void => {
    clearDraftIdleTimer();
    if (draftIdleTimeoutMs <= 0) {
      return;
    }
    draftIdleTimer = setTimeout(() => {
      draftIdleTimer = null;
      if (draftRuntime?.runtime === runtime && !runtime.exited && !runtime.stopping) {
        cancelDraftRuntime();
      }
    }, draftIdleTimeoutMs);
    draftIdleTimer.unref();
  };

  const focusSession = (sessionId: string): boolean => {
    const before = store.snapshot();
    const next = store.focusSession(sessionId);
    const session = store.snapshot().sessions.find((entry) => entry.id === sessionId);
    if (session === undefined || session.archived) {
      return false;
    }
    if (
      session.projectId !== null &&
      store
        .snapshot()
        .projects.some((project) => project.id === session.projectId && project.archived)
    ) {
      return false;
    }
    void refreshLegacy(sessionId);
    let changed = next !== before;
    if (unread.delete(sessionId)) {
      changed = true;
    }
    if (changed) {
      notifyCatalog();
    }
    const existing = runtimes.get(sessionId);
    if (existing !== undefined && !existing.stopping) {
      return true;
    }
    errors.delete(sessionId);
    if (!directoryExists(session.workingDirectory)) {
      errors.set(sessionId, `Working Directory is missing: ${session.workingDirectory}`);
      notifyCatalog();
      return false;
    }
    spawnResumeRuntime(session);
    return true;
  };

  type QuestionnaireResolutionRequest =
    | {
        readonly outcome: 'Answered';
        readonly answers: readonly string[];
        readonly remarks: string;
      }
    | { readonly outcome: 'Dismissed' };

  const resolveQuestionnaire = (
    sessionId: string,
    id: string,
    request: QuestionnaireResolutionRequest,
  ): boolean => {
    // Pending state lives only in QuestionnaireStore, so every caller resolves against the store.
    const runtime = runtimes.get(sessionId);
    if (runtime === undefined || runtime.exited || runtime.stopping || runtime.draft) {
      return false;
    }
    const pending = questionnaires.pendingRecord(sessionId);
    if (pending?.id !== id) {
      return false;
    }
    if (request.outcome === 'Answered' && request.answers.length !== pending.questions.length) {
      return false;
    }
    const message: MainToWorkerMessage =
      request.outcome === 'Answered'
        ? {
            type: 'questionnaire-resolve',
            id,
            outcome: 'Answered',
            answers: [...request.answers],
            remarks: request.remarks,
          }
        : { type: 'questionnaire-resolve', id, outcome: 'Dismissed' };
    try {
      runtime.worker.postMessage(message);
    } catch {
      return false;
    }
    const resolved =
      request.outcome === 'Answered'
        ? questionnaires.resolve(sessionId, id, 'Answered', request.answers, request.remarks)
        : questionnaires.resolve(sessionId, id, 'Dismissed');
    if (resolved === null) {
      return false;
    }
    notifyCatalog();
    return true;
  };

  const dismissRetro = (sessionId: string, id: string): boolean => {
    const runtime = runtimes.get(sessionId);
    if (runtime === undefined || runtime.exited || runtime.stopping || runtime.draft) {
      return false;
    }
    const pending = retros.pendingRecord(sessionId);
    if (pending?.id !== id) {
      return false;
    }
    try {
      runtime.worker.postMessage({ type: 'retro-resolve', id, outcome: 'Dismissed' });
    } catch {
      return false;
    }
    const resolved = retros.resolve(sessionId, id, 'Dismissed');
    if (resolved === null) {
      return false;
    }
    notifyCatalog();
    return true;
  };

  const redoRetro = (
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
    additions: readonly RetroAddition[],
  ): boolean => {
    const runtime = runtimes.get(sessionId);
    if (runtime === undefined || runtime.exited || runtime.stopping || runtime.draft) {
      return false;
    }
    const pending = retros.pendingRecord(sessionId);
    if (pending?.id !== id) {
      return false;
    }
    try {
      runtime.worker.postMessage({
        type: 'retro-resolve',
        id,
        outcome: 'Redone',
        fixes,
        remarks,
        additions,
      });
    } catch {
      return false;
    }
    const resolved = retros.resolve(sessionId, id, 'Redone', fixes, remarks, additions);
    if (resolved === null) {
      return false;
    }
    notifyCatalog();
    return true;
  };

  const retroHandoffSlugSource = (
    sessionId: string,
  ): { readonly projectName?: string | null; readonly sessionTitle?: string | null } => {
    const catalog = store.snapshot();
    const session = catalog.sessions.find((entry) => entry.id === sessionId);
    if (session === undefined) {
      return {};
    }
    const project =
      session.projectId === null
        ? undefined
        : catalog.projects.find((entry) => entry.id === session.projectId);
    return {
      ...(project !== undefined ? { projectName: project.name } : {}),
      sessionTitle: session.title,
    };
  };

  const submitRetro = (
    sessionId: string,
    id: string,
    fixes: readonly string[],
    remarks: string,
  ): RetroSubmitResult => {
    const runtime = runtimes.get(sessionId);
    if (runtime === undefined || runtime.exited || runtime.stopping || runtime.draft) {
      return { ok: false, error: RETRO_SUBMIT_UNAVAILABLE_ERROR };
    }
    const pending = retros.pendingRecord(sessionId);
    if (pending?.id !== id) {
      return { ok: false, error: RETRO_SUBMIT_UNAVAILABLE_ERROR };
    }
    const timestamp = now().toISOString();
    const candidate = resolveRetroRecord(
      pending,
      { outcome: 'Submitted', fixes, remarks },
      timestamp,
    );
    const blocked = retroSubmitBlockedReason(
      candidate.items.map((item) => item.acceptedFix ?? ''),
      pending.additions ?? [],
    );
    if (blocked !== undefined) {
      return { ok: false, error: blocked };
    }
    const written = retroHandoffWriter.write({
      record: candidate,
      slug: retroHandoffSlugSource(sessionId),
    });
    if (!written.ok) {
      return { ok: false, error: written.error };
    }
    const removeHandoffFile = (): void => {
      try {
        retroHandoffWriter.remove(written.path);
      } catch {
        // Cleanup is best effort; the Submit already failed.
      }
    };
    try {
      runtime.worker.postMessage({
        type: 'retro-resolve',
        id,
        outcome: 'Submitted',
        fixes,
        remarks,
      });
    } catch {
      removeHandoffFile();
      return { ok: false, error: RETRO_SUBMIT_UNAVAILABLE_ERROR };
    }
    const resolved = retros.resolve(sessionId, id, 'Submitted', fixes, remarks, undefined, {
      path: written.path,
      document: written.document,
    });
    if (resolved === null) {
      removeHandoffFile();
      return { ok: false, error: RETRO_SUBMIT_UNAVAILABLE_ERROR };
    }
    notifyCatalog();
    return { ok: true };
  };

  const archiveSession = async (sessionId: string): Promise<boolean> => {
    if (pendingArchives.has(sessionId)) {
      return false;
    }
    const session = findSession(sessionId);
    if (session === undefined || session.archived) {
      return false;
    }
    if (runtimes.get(sessionId)?.generating === true) {
      pendingArchives.add(sessionId);
      let confirmed: boolean;
      try {
        confirmed = await confirmArchive({ sessionId, title: session.title });
      } finally {
        pendingArchives.delete(sessionId);
      }
      if (!confirmed) {
        return false;
      }
      const current = findSession(sessionId);
      if (current === undefined || current.archived) {
        return false;
      }
    }
    questionnaires.markStale(sessionId);
    conversations.setRuntime(sessionId, { working: false });
    retros.markStale(sessionId);
    const runtime = runtimes.get(sessionId);
    if (runtime !== undefined) {
      void stopRuntime(sessionId, runtime);
    }
    unread.delete(sessionId);
    errors.delete(sessionId);
    attachments.detachSandbox(sessionId);
    store.setArchived(sessionId, true);
    notifyCatalog();
    return true;
  };

  const archiveProject = async (projectId: string): Promise<boolean> => {
    if (pendingProjectArchives.has(projectId)) {
      return false;
    }
    const catalog = store.snapshot();
    const project = catalog.projects.find((entry) => entry.id === projectId);
    if (project === undefined || project.archived) {
      return false;
    }
    let projectSessions = catalog.sessions.filter((session) => session.projectId === projectId);
    const generatingCount = projectSessions.filter(
      (session) => runtimes.get(session.id)?.generating === true,
    ).length;
    if (generatingCount > 0) {
      pendingProjectArchives.add(projectId);
      let confirmed: boolean;
      try {
        confirmed = await confirmArchiveProject({
          projectId,
          name: project.name,
          generatingCount,
        });
      } finally {
        pendingProjectArchives.delete(projectId);
      }
      if (!confirmed) {
        return false;
      }
      const current = store.snapshot().projects.find((entry) => entry.id === projectId);
      if (current === undefined || current.archived) {
        return false;
      }
      projectSessions = store
        .snapshot()
        .sessions.filter((session) => session.projectId === projectId);
    }
    for (const session of projectSessions) {
      questionnaires.markStale(session.id);
      conversations.setRuntime(session.id, { working: false });
      retros.markStale(session.id);
      const runtime = runtimes.get(session.id);
      if (runtime !== undefined) {
        void stopRuntime(session.id, runtime);
      }
      unread.delete(session.id);
      errors.delete(session.id);
      attachments.detachSandbox(session.id);
    }
    store.archiveProject(projectId);
    notifyCatalog();
    return true;
  };

  const unarchiveProject = (projectId: string): boolean => {
    const before = store.snapshot();
    const next = store.unarchiveProject(projectId);
    if (next === before) {
      return false;
    }
    notifyCatalog();
    return true;
  };

  const applyRenamedTitle = (sessionId: string, title: string): boolean => {
    store.setTitle(sessionId, title);
    notifyCatalog();
    return true;
  };

  const renameSession = async (sessionId: string, title: string): Promise<boolean> => {
    const normalized = normalizeSessionName(title);
    if (normalized === null) {
      return false;
    }
    const session = findSession(sessionId);
    if (session === undefined) {
      return false;
    }
    if (session.title === normalized) {
      return true;
    }
    const runtime = runtimes.get(sessionId);
    if (runtime !== undefined) {
      if (runtime.exited || runtime.stopping || runtime.draft) {
        return false;
      }
      const requestId = nextRenameRequestId;
      nextRenameRequestId += 1;
      const result = new Promise<boolean>((resolve) => {
        runtime.pendingRenames.set(requestId, resolve);
      });
      try {
        runtime.worker.postMessage({ type: 'rename', requestId, name: normalized });
      } catch {
        runtime.pendingRenames.delete(requestId);
        return false;
      }
      if (!(await result)) {
        return false;
      }
      return applyRenamedTitle(sessionId, normalized);
    }
    if (!(await appendSessionName(session.path, normalized))) {
      return false;
    }
    return applyRenamedTitle(sessionId, normalized);
  };

  const collectActiveProjectBranches = (): string[] => {
    const result: string[] = [];
    for (const project of store.snapshot().projects) {
      if (!project.archived && project.branch !== null) {
        result.push(project.branch);
      }
    }
    return result;
  };

  const takenBranchNames = async (directory: string | null): Promise<readonly string[]> => {
    const active = collectActiveProjectBranches();
    if (directory === null) {
      return active;
    }
    const repoBranches = await collectTakenBranches(directory, repoDeps);
    return [...active, ...repoBranches];
  };

  const directoryRepos = (directory: string): readonly string[] =>
    discoverRepos(directory, repoDeps).map((repo) => repo.relativePath);

  return {
    snapshot,
    focusSession,
    async prepareDraft(
      workingDirectory: string | null,
      targetProjectId?: string | null,
    ): Promise<readonly DraftCommand[]> {
      if (shuttingDown) {
        cancelDraftRuntime();
        return [];
      }
      const requestedProjectId = targetProjectId ?? null;
      const targetProject =
        requestedProjectId === null
          ? undefined
          : store
              .snapshot()
              .projects.find((project) => project.id === requestedProjectId && !project.archived);
      if (targetProject !== undefined && !hasProjectTarget(targetProject)) {
        cancelDraftRuntime();
        return [];
      }
      const normalized =
        targetProject !== undefined
          ? normalizeProjectDirectory(targetProject.directory)
          : normalizeOptionalWorkingDirectory(workingDirectory);
      if (normalized === null || !directoryExists(normalized)) {
        cancelDraftRuntime();
        return [];
      }
      const existing = draftRuntime;
      if (
        existing !== null &&
        (existing.directory !== normalized || existing.runtime.exited || existing.runtime.stopping)
      ) {
        cancelDraftRuntime();
      }
      let runtime: SessionRuntime;
      const reusable = draftRuntime;
      if (reusable?.directory === normalized) {
        runtime = reusable.runtime;
      } else {
        const sessionId = createSessionId();
        const size = lastSize;
        runtime = spawnRuntime(
          { sessionId, cwd: normalized, cols: size.cols, rows: size.rows },
          { draft: true },
        );
        draftRuntime = { sessionId, directory: normalized, runtime };
      }
      clearDraftIdleTimer();
      try {
        await awaitReady(runtime);
        if (!isCurrentDraft(runtime)) {
          return [];
        }
        const commands = await awaitCommands(runtime);
        if (!isCurrentDraft(runtime)) {
          return [];
        }
        scheduleDraftIdleCancel(runtime);
        return commands;
      } catch {
        if (isCurrentDraft(runtime)) {
          cancelDraftRuntime();
        }
        return [];
      }
    },
    async sendDraft(request: DraftSendRequest): Promise<DraftSendResult> {
      const requestedProjectId = request.targetProjectId ?? null;
      const targetProject =
        requestedProjectId === null
          ? undefined
          : store
              .snapshot()
              .projects.find((project) => project.id === requestedProjectId && !project.archived);
      if (targetProject !== undefined && !hasProjectTarget(targetProject)) {
        return { ok: false, error: PROJECT_TARGET_UNAVAILABLE_ERROR };
      }
      const workingDirectory =
        targetProject !== undefined
          ? (normalizeProjectDirectory(targetProject.directory) ?? '')
          : normalizeWorkingDirectory(request.workingDirectory);
      const prompt = request.prompt.trim();
      if (workingDirectory.length === 0 || prompt.length === 0) {
        return { ok: false, error: 'Choose a Working Directory and write a prompt first.' };
      }
      if (shuttingDown) {
        return { ok: false, error: 'Pocockpit is shutting down.' };
      }
      if (!directoryExists(workingDirectory)) {
        return { ok: false, error: `Working Directory is missing: ${workingDirectory}` };
      }
      let runtime: SessionRuntime;
      let sessionId: string;
      const prepared = draftRuntime;
      if (
        prepared?.directory === workingDirectory &&
        !prepared.runtime.exited &&
        !prepared.runtime.stopping
      ) {
        runtime = prepared.runtime;
        sessionId = prepared.sessionId;
      } else {
        if (prepared !== null) {
          cancelDraftRuntime();
        }
        sessionId = createSessionId();
        const size = lastSize;
        runtime = spawnRuntime(
          { sessionId, cwd: workingDirectory, cols: size.cols, rows: size.rows },
          { draft: true },
        );
        draftRuntime = { sessionId, directory: workingDirectory, runtime };
      }
      try {
        const sessionFile = await awaitReady(runtime);
        if (runtime.exited || runtime.stopping) {
          throw new Error('The Session could not be started.');
        }
        runtime.draft = false;
        if (draftRuntime?.runtime === runtime) {
          draftRuntime = null;
        }
        clearDraftIdleTimer();
        const projectId =
          targetProject !== undefined &&
          projectAcceptsWorkingDirectory(targetProject, workingDirectory)
            ? targetProject.id
            : null;
        store.setLastWorkingDirectory(workingDirectory);
        store.addSession({
          id: sessionId,
          path: sessionFile,
          workingDirectory,
          projectId,
          title: deriveSessionTitle({ firstMessage: prompt }),
          modifiedAt: now().toISOString(),
        });
        if (request.draftId !== undefined && request.draftId !== null) {
          promoteDraftSandbox(request.draftId, sessionId);
        }
        notifyCatalog();
        runtime.worker.postMessage({ type: 'submit', text: prompt });
        return { ok: true, sessionId };
      } catch (error) {
        if (draftRuntime?.runtime === runtime) {
          cancelDraftRuntime();
        } else if (runtime.draft && runtimes.get(sessionId) === runtime) {
          void stopRuntime(sessionId, runtime);
        }
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'The Session could not be started.',
        };
      }
    },
    selectProject(projectId: string | null): void {
      const before = store.snapshot();
      const next = store.selectProject(projectId);
      if (next !== before) {
        notifyCatalog();
      }
    },
    async createProjectWithDetails(
      request: CreateProjectDetailsRequest,
    ): Promise<CreateProjectResult> {
      const name = normalizeProjectName(request.name);
      if (name === null) {
        return { ok: false, reason: 'invalid-name', error: 'Enter a Project name.' };
      }
      const directory = normalizeOptionalWorkingDirectory(request.directory);
      if (directory === null || !directoryExists(directory)) {
        return { ok: false, reason: 'invalid-directory', error: PROJECT_DIRECTORY_INVALID_ERROR };
      }
      if (!isProjectBranch(request.branch)) {
        return { ok: false, reason: 'invalid-branch', error: 'Choose a valid Project Branch.' };
      }
      const taken = await takenBranchNames(directory);
      if (taken.includes(request.branch)) {
        return {
          ok: false,
          reason: 'branch-collision',
          error: `Branch ${request.branch} is already in use.`,
        };
      }
      const before = store.snapshot();
      const next = store.createProjectWithDetails({
        name,
        directory,
        branch: request.branch,
        note: request.note,
        initialRepoPaths: directoryRepos(directory),
      });
      if (next === before) {
        return { ok: false, reason: 'invalid-name', error: 'Enter a Project name.' };
      }
      const beforeIds = new Set(before.projects.map((project) => project.id));
      const created = next.projects.find((project) => !beforeIds.has(project.id));
      if (created === undefined) {
        return { ok: false, reason: 'invalid-name', error: 'Enter a Project name.' };
      }
      notifyCatalog();
      return { ok: true, project: created };
    },
    async suggestProjectBranch(directory?: string | null): Promise<string | null> {
      const normalized = normalizeOptionalWorkingDirectory(directory ?? null);
      const taken = await takenBranchNames(normalized);
      return suggestBranchName({ random, takenBranches: taken });
    },
    inspectProjectDirectory(directory?: string | null): ProjectDirectoryInspection {
      const normalized = normalizeOptionalWorkingDirectory(directory ?? null);
      if (normalized === null || !directoryExists(normalized)) {
        return { ok: false, error: PROJECT_DIRECTORY_INVALID_ERROR };
      }
      const repos = discoverRepos(normalized, repoDeps).map((repo) => repo.name);
      return { ok: true, directory: normalized, repos };
    },
    async setProjectDirectory(projectId: string, directory: string): Promise<CreateProjectResult> {
      const project = store.snapshot().projects.find((entry) => entry.id === projectId);
      const normalized = normalizeOptionalWorkingDirectory(directory);
      if (project === undefined) {
        return { ok: false, reason: 'not-found', error: 'Project not found.' };
      }
      if (normalized === null || !directoryExists(normalized)) {
        return { ok: false, reason: 'invalid-directory', error: PROJECT_DIRECTORY_INVALID_ERROR };
      }
      if (project.directory !== null || project.branch !== null) {
        return {
          ok: false,
          reason: 'invalid-directory',
          error: 'Project Directory is already set.',
        };
      }
      const taken = await takenBranchNames(normalized);
      const branch = suggestBranchName({ random, takenBranches: taken });
      if (branch === null) {
        return {
          ok: false,
          reason: 'branch-collision',
          error: 'Could not generate a unique Branch.',
        };
      }
      store.setProjectDirectory(projectId, normalized, branch, directoryRepos(normalized));
      const updated = store.snapshot().projects.find((entry) => entry.id === projectId);
      if (updated === undefined) {
        return { ok: false, reason: 'not-found', error: 'Project not found.' };
      }
      notifyCatalog();
      return { ok: true, project: updated };
    },
    async getProjectRepos(projectId: string): Promise<ProjectReposSnapshot | null> {
      const project = store.snapshot().projects.find((entry) => entry.id === projectId);
      if (project === undefined) {
        return null;
      }
      return readProjectRepos(project, repoDeps);
    },
    renameProject(projectId: string, name: string): boolean {
      const normalized = normalizeProjectName(name);
      if (normalized === null) {
        return false;
      }
      const before = store.snapshot();
      const target = before.projects.find((project) => project.id === projectId);
      if (target === undefined) {
        return false;
      }
      if (target.name === normalized) {
        return true;
      }
      store.renameProject(projectId, normalized);
      notifyCatalog();
      return true;
    },
    archiveProject,
    unarchiveProject,
    deleteProject(projectId: string): boolean {
      const before = store.snapshot();
      if (!before.projects.some((project) => project.id === projectId)) {
        return false;
      }
      const next = store.deleteProject(projectId);
      if (next !== before) {
        notifyCatalog();
      }
      return true;
    },
    saveProjectNote(projectId: string, notes: string): boolean {
      const before = store.snapshot();
      if (!before.projects.some((project) => project.id === projectId)) {
        return false;
      }
      const next = store.setProjectNotes(projectId, notes);
      if (next !== before) {
        notifyCatalog();
      }
      return true;
    },
    moveSession(sessionId: string, projectId: string | null): boolean {
      const before = store.snapshot();
      const target = before.sessions.find((session) => session.id === sessionId);
      if (target === undefined) {
        return false;
      }
      if (
        projectId !== null &&
        !before.projects.some((project) => project.id === projectId && !project.archived)
      ) {
        return false;
      }
      if (projectId !== null) {
        const project = before.projects.find((entry) => entry.id === projectId && !entry.archived);
        if (
          project === undefined ||
          (target.projectId !== projectId &&
            !projectAcceptsWorkingDirectory(project, target.workingDirectory))
        ) {
          return false;
        }
      }
      const next = store.moveSession(sessionId, projectId);
      if (next !== before) {
        notifyCatalog();
      }
      return true;
    },
    archiveSession,
    renameSession,
    unarchiveSession(sessionId: string): void {
      store.setArchived(sessionId, false);
      notifyCatalog();
    },
    handleTerminalReady(sessionId: string, size: TerminalSize): void {
      sizes.set(sessionId, size);
      lastSize = size;
      const runtime = runtimes.get(sessionId);
      if (runtime !== undefined && !runtime.stopping) {
        runtime.worker.postMessage({ type: 'resize', cols: size.cols, rows: size.rows });
      }
    },
    handleTerminalResize(sessionId: string, size: TerminalSize): void {
      sizes.set(sessionId, size);
      lastSize = size;
      const runtime = runtimes.get(sessionId);
      if (runtime !== undefined && !runtime.stopping) {
        runtime.worker.postMessage({ type: 'resize', cols: size.cols, rows: size.rows });
      }
    },
    handleTerminalInput(sessionId: string, data: string): void {
      if (questionnaires.pendingRecord(sessionId) !== null) {
        return;
      }
      const runtime = runtimes.get(sessionId);
      if (runtime !== undefined && !runtime.stopping) {
        runtime.worker.postMessage({ type: 'input', data });
      }
    },
    removeQueuedMessage(sessionId: string, target: QueuedMessageTarget): boolean {
      const runtime = runtimes.get(sessionId);
      if (runtime === undefined || runtime.stopping) {
        return false;
      }
      if (removeQueuedMessageFromQueue(runtime.queue, target) === null) {
        return false;
      }
      runtime.worker.postMessage({
        type: 'remove-queued',
        kind: target.kind,
        index: target.index,
        text: target.text,
      });
      return true;
    },
    notifyThemeChanged(mode: ThemeMode): void {
      // xterm.js does not report mode 2031 changes, so inject the CSI ?997 reply pi's TUI parses.
      const data = mode === 'dark' ? '\x1b[?997;1n' : '\x1b[?997;2n';
      for (const runtime of runtimes.values()) {
        if (!runtime.stopping) {
          runtime.worker.postMessage({ type: 'input', data });
        }
      }
    },
    refreshSandboxSnapshots(): void {
      for (const [sessionId, runtime] of runtimes) {
        if (!runtime.stopping && !runtime.exited) {
          runtime.worker.postMessage({
            type: 'sandbox-snapshot',
            snapshot: sandboxSnapshotFor(sessionId),
          });
        }
      }
    },
    updateSkillPresentation(presentation: SkillPresentation): void {
      const normalized = normalizeSkillPresentation(presentation);
      for (const runtime of runtimes.values()) {
        if (runtime.stopping || runtime.exited) {
          continue;
        }
        runtime.worker.postMessage({
          type: 'skills-presentation',
          order: normalized.order,
          disabledSkills: [...normalized.disabledSkills],
        });
      }
    },
    invalidateDraftRuntime(): void {
      cancelDraftRuntime();
    },
    hasGeneratingSessions(): boolean {
      for (const runtime of runtimes.values()) {
        if (runtime.generating) {
          return true;
        }
      }
      return false;
    },
    runningAgentTempDirs(): readonly string[] {
      const directories = new Set<string>();
      for (const runtime of runtimes.values()) {
        if (!runtime.exited && runtime.agentTempDir !== null) {
          directories.add(runtime.agentTempDir);
        }
      }
      return [...directories];
    },
    async shutdown(): Promise<void> {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      clearDraftIdleTimer();
      draftRuntime = null;
      const stopping = [...runtimes.entries()].map(([sessionId, runtime]) =>
        stopRuntime(sessionId, runtime),
      );
      await Promise.all(stopping);
      notifyCatalog();
    },
    onCatalogChanged(listener) {
      catalogListeners.add(listener);
      return () => {
        catalogListeners.delete(listener);
      };
    },
    onTerminalOutput(listener) {
      outputListeners.add(listener);
      return () => {
        outputListeners.delete(listener);
      };
    },
    onArtifactPublished(listener) {
      artifactListeners.add(listener);
      return () => {
        artifactListeners.delete(listener);
      };
    },
    getArtifactSnapshot() {
      return attachments.getArtifactSnapshot();
    },
    getQuestionnaireSnapshot(sessionId: string): QuestionnaireSnapshot {
      return questionnaires.snapshot(sessionId);
    },
    submitQuestionnaire(
      sessionId: string,
      id: string,
      answers: readonly string[],
      remarks: string,
    ): boolean {
      return resolveQuestionnaire(sessionId, id, { outcome: 'Answered', answers, remarks });
    },
    dismissQuestionnaire(sessionId: string, id: string): boolean {
      return resolveQuestionnaire(sessionId, id, { outcome: 'Dismissed' });
    },
    onQuestionnaireChanged(listener) {
      return questionnaires.onChanged(listener);
    },
    async getConversationSnapshot(sessionId: string): Promise<ConversationSnapshot> {
      await refreshLegacy(sessionId);
      return conversations.snapshot(sessionId);
    },
    sendConversationMessage(
      sessionId: string,
      text: string,
      mode: ConversationSendMode = 'send',
    ): boolean {
      const normalized = text.trim();
      if (normalized.length === 0 || normalized.length > TALK_MESSAGE_MAX_LENGTH) {
        return false;
      }
      if (!isConversationSendMode(mode)) {
        return false;
      }
      if (questionnaires.pendingRecord(sessionId) !== null) {
        return false;
      }
      const runtime = runtimes.get(sessionId);
      if (runtime === undefined || runtime.exited || runtime.stopping || runtime.draft) {
        return false;
      }
      const sequence = runtime.generating && mode === 'steer' ? ALT_ENTER_SEQUENCE : ENTER_SEQUENCE;
      try {
        runtime.worker.postMessage({
          type: 'input',
          data: `${normalized}${sequence}`,
          origin: 'conversation',
        });
      } catch {
        return false;
      }
      conversations.appendMessage(sessionId, { kind: 'humanMessage', text: normalized });
      void refreshLegacy(sessionId);
      return true;
    },
    onConversationChanged(listener) {
      return conversations.onChanged(listener);
    },
    getRetroSnapshot(sessionId: string): RetroSnapshot {
      return retros.snapshot(sessionId);
    },
    dismissRetro,
    redoRetro,
    submitRetro,
    onRetroChanged(listener) {
      return retros.onChanged(listener);
    },
  };
}

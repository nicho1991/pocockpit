import { randomUUID } from 'node:crypto';
import type { ParentPort } from 'electron';

import { errorMessage } from './error-message';
import { startPiSession } from './pi-runtime';
import type { PiSessionEvent, PiSessionHandle, StartPiSessionOptions } from './pi-runtime';
import { WorkerTerminal } from './worker-terminal';
import {
  ALT_ENTER_SEQUENCE,
  EMPTY_SESSION_QUEUE,
  ENTER_SEQUENCE,
  translateSessionInput,
} from '../shared/queue';
import type { QueueKind, SessionQueueState } from '../shared/queue';
import { CONVERSATION_SILENT_TURN_TEXT } from '../shared/conversation';
import type { ConversationRecord } from '../shared/conversation';
import type { ProjectSummary } from '../shared/project';
import {
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_UNAVAILABLE_TEXT,
} from '../shared/project-context';
import type { ProjectStateFilter } from '../shared/project-context';
import { EMPTY_WORKER_SANDBOX_SNAPSHOT } from '../shared/sandbox-agent';
import {
  resolveQuestionnaireRecord,
  staleQuestionnaireRecord,
  toPendingQuestionnaire,
} from '../shared/questionnaire';
import type {
  QuestionnaireInput,
  QuestionnaireRecord,
  QuestionnaireResolution,
} from '../shared/questionnaire';
import { resolveRetroRecord, staleRetroRecord, toPendingRetro } from '../shared/retro';
import type { PendingRetro, RetroInput, RetroRecord, RetroResolution } from '../shared/retro';
import { notifySandboxSnapshot } from './sandbox-provider';
import type { WorkerSandboxSnapshot } from '../shared/sandbox-agent';
import { defaultSkillPresentation, normalizeSkillPresentation } from '../shared/skills';
import type { SkillPresentation } from '../shared/skills';
import { parseMainToWorkerMessage } from '../shared/session-worker-protocol';
import type {
  MainToWorkerMessage,
  StartWorkerMessage,
  WorkerTerminalSize,
  WorkerToMainMessage,
} from '../shared/session-worker-protocol';

export interface WorkerMessagePort {
  postMessage(message: WorkerToMainMessage): void;
  subscribe(listener: (message: unknown) => void): void;
}

const DELIVERABLE_AFTER_EXIT_TYPES: ReadonlySet<WorkerToMainMessage['type']> = new Set([
  'exited',
  'rename-result',
  'questionnaire-stale',
  // The last Conversation messages (including the silent-turn safety net) may settle as a turn ends.
  'conversation-message',
  'conversation-stats',
  'retro-stale',
]);

interface PendingQuestionnaireState {
  readonly id: string;
  readonly record: QuestionnaireRecord;
  readonly resolve: (record: QuestionnaireRecord) => void;
  readonly cleanup: () => void;
}

interface PendingRetroState {
  readonly id: string;
  readonly record: RetroRecord;
  readonly resolve: (record: RetroRecord) => void;
  readonly cleanup: () => void;
}

interface PendingPayloadRequest {
  readonly resolve: (payload: string) => void;
  readonly reject: (error: Error) => void;
}

export const DEFAULT_PROJECT_STATE_TIMEOUT_MS = 5000;
export const DEFAULT_PROJECT_NOTES_TIMEOUT_MS = 5000;
export const DEFAULT_PROJECT_TLDR_TIMEOUT_MS = 5000;
export const DEFAULT_SET_PROJECT_TLDR_TIMEOUT_MS = 5000;

export type SessionStarter = (options: StartPiSessionOptions) => Promise<PiSessionHandle>;

export interface SessionWorkerOptions {
  readonly port: WorkerMessagePort;
  readonly startSession?: SessionStarter;
  readonly exitProcess?: (code: number) => void;
  readonly projectStateTimeoutMs?: number;
  readonly projectNotesTimeoutMs?: number;
  readonly projectTldrTimeoutMs?: number;
  readonly setProjectTldrTimeoutMs?: number;
}

export interface SessionWorkerRuntime {
  terminalSize(): WorkerTerminalSize | null;
  dispose(): Promise<void>;
}

function sameSkillPresentation(left: SkillPresentation, right: SkillPresentation): boolean {
  return (
    left.order === right.order &&
    left.disabledSkills.length === right.disabledSkills.length &&
    left.disabledSkills.every((name, index) => name === right.disabledSkills[index])
  );
}

export function runSessionWorker(options: SessionWorkerOptions): SessionWorkerRuntime {
  const startSession = options.startSession ?? startPiSession;
  const exitProcess = options.exitProcess ?? ((code: number) => process.exit(code));
  const { port } = options;
  let terminal: WorkerTerminal | null = null;
  let handle: PiSessionHandle | null = null;
  let starting: Promise<void> | null = null;
  let stopping = false;
  let finished = false;
  let queue: SessionQueueState = EMPTY_SESSION_QUEUE;
  let sandboxSnapshot: WorkerSandboxSnapshot = EMPTY_WORKER_SANDBOX_SNAPSHOT;
  let skillPresentation: SkillPresentation = defaultSkillPresentation();
  let generating = false;
  let suppressQueueState = false;
  let queueOps: Promise<void> = Promise.resolve();
  let submitOps: Promise<void> = Promise.resolve();
  let renameOps: Promise<void> = Promise.resolve();
  let projectContext: ProjectSummary | null = null;
  let nextProjectStateRequestId = 1;
  let nextProjectNotesRequestId = 1;
  let nextProjectTldrRequestId = 1;
  let nextSetProjectTldrRequestId = 1;
  let stopRequested = false;
  let pendingQuestionnaire: PendingQuestionnaireState | null = null;
  let turnActive = false;
  let turnHadAgentMessage = false;
  let pendingRetro: PendingRetroState | null = null;
  const pendingProjectStates = new Map<number, PendingPayloadRequest>();
  const pendingProjectNotes = new Map<number, PendingPayloadRequest>();
  const pendingProjectTldrs = new Map<number, PendingPayloadRequest>();
  const pendingSetProjectTldrs = new Map<number, PendingPayloadRequest>();

  const post = (message: WorkerToMainMessage): boolean => {
    if (finished && !DELIVERABLE_AFTER_EXIT_TYPES.has(message.type)) {
      return false;
    }
    try {
      port.postMessage(message);
      return true;
    } catch {
      // The parent may already be gone during shutdown.
      return false;
    }
  };

  const failPendingPayloads = (
    pending: Map<number, PendingPayloadRequest>,
    unavailableText: string,
  ): void => {
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) {
      entry.reject(new Error(unavailableText));
    }
  };

  const failPendingProjectStates = (): void => {
    failPendingPayloads(pendingProjectStates, PROJECT_STATE_UNAVAILABLE_TEXT);
  };

  const failPendingProjectNotes = (): void => {
    failPendingPayloads(pendingProjectNotes, PROJECT_NOTES_UNAVAILABLE_TEXT);
  };

  const failPendingProjectTldrs = (): void => {
    failPendingPayloads(pendingProjectTldrs, PROJECT_TLDR_UNAVAILABLE_TEXT);
  };

  const failPendingSetProjectTldrs = (): void => {
    failPendingPayloads(pendingSetProjectTldrs, PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT);
  };

  const requestProjectPayload = (
    pending: Map<number, PendingPayloadRequest>,
    nextRequestId: () => number,
    unavailableText: string,
    timeoutMs: number,
    message: (requestId: number) => WorkerToMainMessage,
  ): Promise<string> => {
    if (finished || stopRequested) {
      return Promise.reject(new Error(unavailableText));
    }
    const requestId = nextRequestId();
    return new Promise<string>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = (): void => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        pending.delete(requestId);
      };
      pending.set(requestId, {
        resolve: (payload) => {
          cleanup();
          resolve(payload);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      });
      if (!post(message(requestId))) {
        cleanup();
        reject(new Error(unavailableText));
        return;
      }
      if (!pending.has(requestId)) {
        return;
      }
      timer = setTimeout(
        () => {
          pending.get(requestId)?.reject(new Error(unavailableText));
        },
        Math.max(0, timeoutMs),
      );
      timer.unref();
    });
  };

  const requestProjectState = (filter?: ProjectStateFilter): Promise<string> => {
    const trimmedProjectId = filter?.projectId?.trim();
    const projectId =
      trimmedProjectId !== undefined && trimmedProjectId.length > 0 ? trimmedProjectId : undefined;
    return requestProjectPayload(
      pendingProjectStates,
      () => {
        const requestId = nextProjectStateRequestId;
        nextProjectStateRequestId += 1;
        return requestId;
      },
      PROJECT_STATE_UNAVAILABLE_TEXT,
      options.projectStateTimeoutMs ?? DEFAULT_PROJECT_STATE_TIMEOUT_MS,
      (requestId) => ({
        type: 'projects-state-request',
        requestId,
        ...(projectId !== undefined ? { projectId } : {}),
      }),
    );
  };

  const postConversationRecord = (record: ConversationRecord): void => {
    post({ type: 'conversation-message', record });
  };

  const requestConversationMessage = (text: string): void => {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return;
    }
    turnActive = true;
    turnHadAgentMessage = true;
    postConversationRecord({
      id: randomUUID(),
      kind: 'agentMessage',
      text: trimmed,
      createdAt: new Date().toISOString(),
    });
  };

  const maybePostSilentTurn = (): void => {
    if (!turnActive) {
      return;
    }
    const hadAgentMessage = turnHadAgentMessage;
    turnActive = false;
    turnHadAgentMessage = false;
    if (hadAgentMessage || pendingQuestionnaire !== null) {
      return;
    }
    postConversationRecord({
      id: randomUUID(),
      kind: 'silentTurn',
      text: CONVERSATION_SILENT_TURN_TEXT,
      createdAt: new Date().toISOString(),
    });
  };

  const settlePendingQuestionnaireStale = (): void => {
    const current = pendingQuestionnaire;
    if (current === null) {
      return;
    }
    pendingQuestionnaire = null;
    current.cleanup();
    const staleRecord = staleQuestionnaireRecord(current.record, new Date().toISOString());
    post({ type: 'questionnaire-stale', id: current.id });
    current.resolve(staleRecord);
  };

  const requestQuestionnaire = (
    input: QuestionnaireInput,
    signal?: AbortSignal,
  ): Promise<QuestionnaireRecord> => {
    const record: QuestionnaireRecord = {
      id: randomUUID(),
      status: 'Pending',
      ...(input.context !== undefined ? { context: input.context } : {}),
      questions: input.questions.map((question) => ({
        prompt: question.prompt,
        ...(question.recommendation !== undefined
          ? { recommendation: question.recommendation }
          : {}),
      })),
      createdAt: new Date().toISOString(),
    };
    if (finished || stopRequested) {
      return Promise.resolve(staleQuestionnaireRecord(record, new Date().toISOString()));
    }
    if (pendingQuestionnaire !== null) {
      return Promise.reject(new Error('A Questionnaire is already pending in this Session.'));
    }
    if (signal?.aborted === true) {
      return Promise.resolve(staleQuestionnaireRecord(record, new Date().toISOString()));
    }
    const pending = toPendingQuestionnaire(record);
    if (pending === null || !post({ type: 'questionnaire-pending', pending })) {
      return Promise.resolve(staleQuestionnaireRecord(record, new Date().toISOString()));
    }
    return new Promise<QuestionnaireRecord>((resolve) => {
      const onAbort = (): void => {
        if (pendingQuestionnaire?.id !== record.id) {
          return;
        }
        settlePendingQuestionnaireStale();
      };
      const cleanup = (): void => {
        signal?.removeEventListener('abort', onAbort);
      };
      pendingQuestionnaire = { id: record.id, record, resolve, cleanup };
      if (signal !== undefined) {
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) {
          onAbort();
        }
      }
    });
  };

  const settlePendingRetroStale = (): void => {
    const current = pendingRetro;
    if (current === null) {
      return;
    }
    pendingRetro = null;
    current.cleanup();
    const staleRecord = staleRetroRecord(current.record, new Date().toISOString());
    post({ type: 'retro-stale', id: current.id });
    current.resolve(staleRecord);
  };

  const requestRetro = (input: RetroInput, signal?: AbortSignal): Promise<RetroRecord> => {
    const record: RetroRecord = {
      id: randomUUID(),
      status: 'Pending',
      ...(input.context !== undefined ? { context: input.context } : {}),
      items: input.items.map((item) => ({
        title: item.title,
        finding: item.finding,
        ...(item.recommendation !== undefined ? { recommendation: item.recommendation } : {}),
        ...(item.acceptedFix !== undefined ? { acceptedFix: item.acceptedFix } : {}),
      })),
      createdAt: new Date().toISOString(),
    };
    if (finished || stopRequested) {
      return Promise.resolve(staleRetroRecord(record, new Date().toISOString()));
    }
    if (pendingRetro !== null) {
      return Promise.reject(new Error('A Retro is already pending in this Session.'));
    }
    if (signal?.aborted === true) {
      return Promise.resolve(staleRetroRecord(record, new Date().toISOString()));
    }
    const pending: PendingRetro | null = toPendingRetro(record);
    if (pending === null || !post({ type: 'retro-pending', pending })) {
      return Promise.resolve(staleRetroRecord(record, new Date().toISOString()));
    }
    return new Promise<RetroRecord>((resolve) => {
      const onAbort = (): void => {
        if (pendingRetro?.id !== record.id) {
          return;
        }
        settlePendingRetroStale();
      };
      const cleanup = (): void => {
        signal?.removeEventListener('abort', onAbort);
      };
      pendingRetro = { id: record.id, record, resolve, cleanup };
      if (signal !== undefined) {
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) {
          onAbort();
        }
      }
    });
  };

  const resolvePendingRetro = (
    message: Extract<MainToWorkerMessage, { readonly type: 'retro-resolve' }>,
  ): void => {
    const current = pendingRetro;
    if (current?.id !== message.id) {
      return;
    }
    pendingRetro = null;
    current.cleanup();
    const resolution: RetroResolution =
      message.outcome === 'Redone'
        ? {
            outcome: 'Redone',
            fixes: message.fixes,
            remarks: message.remarks,
            additions: message.additions,
          }
        : message.outcome === 'Submitted'
          ? { outcome: 'Submitted', fixes: message.fixes, remarks: message.remarks }
          : { outcome: 'Dismissed' };
    current.resolve(resolveRetroRecord(current.record, resolution, new Date().toISOString()));
  };

  const resolvePendingQuestionnaire = (
    message: Extract<MainToWorkerMessage, { readonly type: 'questionnaire-resolve' }>,
  ): void => {
    const current = pendingQuestionnaire;
    if (current?.id !== message.id) {
      return;
    }
    pendingQuestionnaire = null;
    current.cleanup();
    const resolution: QuestionnaireResolution =
      message.outcome === 'Answered'
        ? {
            outcome: 'Answered',
            ...(message.answers !== undefined ? { answers: message.answers } : {}),
            ...(message.remarks !== undefined ? { remarks: message.remarks } : {}),
          }
        : { outcome: 'Dismissed' };
    current.resolve(
      resolveQuestionnaireRecord(current.record, resolution, new Date().toISOString()),
    );
  };

  const requestProjectNotes = (): Promise<string> =>
    requestProjectPayload(
      pendingProjectNotes,
      () => {
        const requestId = nextProjectNotesRequestId;
        nextProjectNotesRequestId += 1;
        return requestId;
      },
      PROJECT_NOTES_UNAVAILABLE_TEXT,
      options.projectNotesTimeoutMs ?? DEFAULT_PROJECT_NOTES_TIMEOUT_MS,
      (requestId) => ({ type: 'project-notes-request', requestId }),
    );

  const requestProjectTldr = (): Promise<string> =>
    requestProjectPayload(
      pendingProjectTldrs,
      () => {
        const requestId = nextProjectTldrRequestId;
        nextProjectTldrRequestId += 1;
        return requestId;
      },
      PROJECT_TLDR_UNAVAILABLE_TEXT,
      options.projectTldrTimeoutMs ?? DEFAULT_PROJECT_TLDR_TIMEOUT_MS,
      (requestId) => ({ type: 'project-tldr-request', requestId }),
    );

  const requestSetProjectTldr = (paragraph: string): Promise<string> =>
    requestProjectPayload(
      pendingSetProjectTldrs,
      () => {
        const requestId = nextSetProjectTldrRequestId;
        nextSetProjectTldrRequestId += 1;
        return requestId;
      },
      PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT,
      options.setProjectTldrTimeoutMs ?? DEFAULT_SET_PROJECT_TLDR_TIMEOUT_MS,
      (requestId) => ({ type: 'set-project-tldr-request', requestId, paragraph }),
    );

  const finish = (code: number): void => {
    if (finished) {
      return;
    }
    maybePostSilentTurn();
    finished = true;
    failPendingProjectStates();
    settlePendingQuestionnaireStale();
    settlePendingRetroStale();
    failPendingProjectNotes();
    failPendingProjectTldrs();
    failPendingSetProjectTldrs();
    post({ type: 'exited', code });
    terminal?.close();
    exitProcess(code);
  };

  const reportError = (message: string): void => {
    post({ type: 'error', message });
  };

  const onSessionEvent = (event: PiSessionEvent): void => {
    if (finished) {
      return;
    }
    if (event.type === 'session') {
      post({
        type: 'ready',
        ...(event.sessionId.length > 0 ? { sessionId: event.sessionId } : {}),
        ...(event.sessionFile !== undefined ? { sessionFile: event.sessionFile } : {}),
        ...(event.agentTempDir !== undefined ? { agentTempDir: event.agentTempDir } : {}),
      });
      return;
    }
    if (event.type === 'commands') {
      post({ type: 'commands', commands: event.commands });
      return;
    }
    if (event.type === 'transcript-appended') {
      post({
        type: 'transcript-appended',
        ...(event.sessionFile !== undefined ? { sessionFile: event.sessionFile } : {}),
      });
      return;
    }
    if (event.type === 'artifact') {
      post({ type: 'artifact', artifact: event.artifact });
      return;
    }
    if (event.type === 'generating') {
      if (event.generating) {
        if (!turnActive) {
          turnActive = true;
          turnHadAgentMessage = false;
        }
      } else {
        maybePostSilentTurn();
      }
      generating = event.generating;
      post({ type: 'state', generating, queue });
      return;
    }
    if (event.type === 'stats') {
      post({ type: 'conversation-stats', meter: event.meter });
      return;
    }
    queue = { steering: [...event.steering], followUp: [...event.followUp] };
    if (!suppressQueueState) {
      post({ type: 'state', generating, queue });
    }
  };

  const pushConversationInput = (data: string): void => {
    const translated = translateSessionInput(data, generating, true);
    const sequence = translated.endsWith(ALT_ENTER_SEQUENCE)
      ? ALT_ENTER_SEQUENCE
      : translated.endsWith(ENTER_SEQUENCE)
        ? ENTER_SEQUENCE
        : '';
    if (sequence.length === 0) {
      terminal?.pushInput(translated);
      return;
    }
    // pi's editor only submits or queues when Enter arrives as its own input event.
    const text = translated.slice(0, -sequence.length);
    if (text.length > 0) {
      terminal?.pushInput(text);
    }
    terminal?.pushInput(sequence);
  };

  const removeQueuedMessage = async (
    kind: QueueKind,
    index: number,
    text: string,
  ): Promise<void> => {
    if (starting !== null) {
      await starting;
    }
    if (handle === null || finished) {
      return;
    }
    suppressQueueState = true;
    let removed = false;
    try {
      removed = await handle.removeQueuedMessage(kind, index, text);
    } catch (error) {
      console.error('[pocockpit] failed to remove queued message:', error);
    } finally {
      suppressQueueState = false;
    }
    if (removed) {
      post({ type: 'state', generating, queue });
    }
  };

  const scheduleRemoveQueuedMessage = (kind: QueueKind, index: number, text: string): void => {
    queueOps = queueOps.then(() => removeQueuedMessage(kind, index, text));
  };

  const submitPrompt = async (text: string): Promise<void> => {
    if (starting !== null) {
      await starting;
    }
    if (handle === null || finished) {
      return;
    }
    try {
      await handle.submitPrompt(text);
    } catch (error) {
      reportError(errorMessage(error));
    }
  };

  const scheduleSubmit = (text: string): void => {
    submitOps = submitOps.then(() => submitPrompt(text));
  };

  const renameSession = async (requestId: number, name: string): Promise<void> => {
    if (starting !== null) {
      await starting;
    }
    if (handle === null || stopping || finished) {
      post({ type: 'rename-result', requestId, ok: false, error: 'Pi session is unavailable' });
      return;
    }
    try {
      handle.setSessionName(name);
      post({ type: 'rename-result', requestId, ok: true });
    } catch (error) {
      post({ type: 'rename-result', requestId, ok: false, error: errorMessage(error) });
    }
  };

  const scheduleRename = (requestId: number, name: string): void => {
    renameOps = renameOps.then(() => renameSession(requestId, name));
  };

  const stopHandle = async (): Promise<void> => {
    stopRequested = true;
    failPendingProjectStates();
    maybePostSilentTurn();
    settlePendingQuestionnaireStale();
    settlePendingRetroStale();
    failPendingProjectNotes();
    failPendingProjectTldrs();
    failPendingSetProjectTldrs();
    await queueOps;
    await renameOps;
    stopping = true;
    if (starting !== null) {
      await starting;
    }
    if (handle === null || finished) {
      return;
    }
    try {
      await handle.stop();
    } catch (error) {
      console.error('[pocockpit] failed to stop pi session:', error);
    }
    finish(0);
  };

  const start = (message: StartWorkerMessage): void => {
    if (starting !== null) {
      return;
    }
    const initialPresentation = normalizeSkillPresentation(message.skillPreferences);
    skillPresentation = initialPresentation;
    const activeTerminal = new WorkerTerminal(port, { cols: message.cols, rows: message.rows });
    terminal = activeTerminal;
    starting = (async (): Promise<void> => {
      try {
        const sessionHandle = await startSession({
          cwd: message.cwd,
          terminal: activeTerminal,
          ...(message.resumeFile !== undefined ? { resumeFile: message.resumeFile } : {}),
          ...(message.sessionId !== undefined ? { sessionId: message.sessionId } : {}),
          skillPreferences: initialPresentation,
          onEvent: onSessionEvent,
          sandboxSnapshot: () => sandboxSnapshot,
          projectContext: () => projectContext,
          requestProjectState,
          requestQuestionnaire,
          requestConversationMessage,
          requestRetro,
          requestProjectNotes,
          requestProjectTldr,
          requestSetProjectTldr,
          onAgentTempDir: (dir) => {
            post({ type: 'agent-temp', agentTempDir: dir });
          },
        });
        handle = sessionHandle;
        if (!sameSkillPresentation(initialPresentation, skillPresentation)) {
          sessionHandle.setSkillPresentation(skillPresentation);
        }
        void sessionHandle.done.then(
          () => {
            finish(0);
          },
          (error: unknown) => {
            reportError(errorMessage(error));
            finish(1);
          },
        );
      } catch (error) {
        reportError(errorMessage(error));
        finish(1);
      }
    })();
  };

  port.subscribe((raw) => {
    const message = parseMainToWorkerMessage(raw);
    if (message === null) {
      if (typeof raw === 'object' && raw !== null) {
        const record = raw as { readonly type?: unknown; readonly requestId?: unknown };
        if (record.type === 'sandbox-snapshot') {
          sandboxSnapshot = EMPTY_WORKER_SANDBOX_SNAPSHOT;
          notifySandboxSnapshot(sandboxSnapshot);
        }
        if (
          record.type === 'projects-state-response' &&
          typeof record.requestId === 'number' &&
          Number.isInteger(record.requestId) &&
          record.requestId > 0
        ) {
          pendingProjectStates
            .get(record.requestId)
            ?.reject(new Error(PROJECT_STATE_UNAVAILABLE_TEXT));
        }
        if (
          record.type === 'project-notes-response' &&
          typeof record.requestId === 'number' &&
          Number.isInteger(record.requestId) &&
          record.requestId > 0
        ) {
          pendingProjectNotes
            .get(record.requestId)
            ?.reject(new Error(PROJECT_NOTES_UNAVAILABLE_TEXT));
        }
        if (
          record.type === 'project-tldr-response' &&
          typeof record.requestId === 'number' &&
          Number.isInteger(record.requestId) &&
          record.requestId > 0
        ) {
          pendingProjectTldrs
            .get(record.requestId)
            ?.reject(new Error(PROJECT_TLDR_UNAVAILABLE_TEXT));
        }
        if (
          record.type === 'set-project-tldr-response' &&
          typeof record.requestId === 'number' &&
          Number.isInteger(record.requestId) &&
          record.requestId > 0
        ) {
          pendingSetProjectTldrs
            .get(record.requestId)
            ?.reject(new Error(PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT));
        }
      }
      return;
    }
    switch (message.type) {
      case 'start':
        start(message);
        return;
      case 'input':
        if (message.origin === 'conversation') {
          pushConversationInput(message.data);
        } else {
          terminal?.pushInput(translateSessionInput(message.data, generating, false));
        }
        return;
      case 'submit':
        scheduleSubmit(message.text);
        return;
      case 'resize':
        terminal?.resize(message.cols, message.rows);
        return;
      case 'remove-queued':
        scheduleRemoveQueuedMessage(message.kind, message.index, message.text);
        return;
      case 'rename':
        scheduleRename(message.requestId, message.name);
        return;
      case 'project-context':
        projectContext = message.project;
        return;
      case 'skills-presentation':
        skillPresentation = normalizeSkillPresentation(message);
        handle?.setSkillPresentation(skillPresentation);
        return;
      case 'projects-state-response': {
        const pending = pendingProjectStates.get(message.requestId);
        if (pending !== undefined) {
          pending.resolve(message.payload);
        }
        return;
      }
      case 'project-notes-response': {
        const pending = pendingProjectNotes.get(message.requestId);
        if (pending !== undefined) {
          pending.resolve(message.payload);
        }
        return;
      }
      case 'project-tldr-response': {
        const pending = pendingProjectTldrs.get(message.requestId);
        if (pending !== undefined) {
          pending.resolve(message.payload);
        }
        return;
      }
      case 'set-project-tldr-response': {
        const pending = pendingSetProjectTldrs.get(message.requestId);
        if (pending !== undefined) {
          pending.resolve(message.payload);
        }
        return;
      }
      case 'sandbox-snapshot':
        sandboxSnapshot = message.snapshot;
        notifySandboxSnapshot(sandboxSnapshot);
        return;
      case 'questionnaire-resolve':
        resolvePendingQuestionnaire(message);
        return;
      case 'retro-resolve':
        resolvePendingRetro(message);
        return;
      case 'stop':
        void stopHandle();
        return;
    }
  });

  return {
    terminalSize(): WorkerTerminalSize | null {
      return terminal === null ? null : { cols: terminal.columns, rows: terminal.rows };
    },
    async dispose(): Promise<void> {
      await stopHandle();
    },
  };
}

const parentPort = (process as unknown as { readonly parentPort?: ParentPort }).parentPort;
if (parentPort !== undefined) {
  runSessionWorker({
    port: {
      postMessage: (message) => {
        parentPort.postMessage(message);
      },
      subscribe: (listener) => {
        parentPort.on('message', (event) => {
          const payload = (event as { readonly data?: unknown }).data;
          listener(payload ?? event);
        });
      },
    },
  });
}

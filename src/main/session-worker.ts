import { randomUUID } from 'node:crypto';
import type { ParentPort } from 'electron';

import { errorMessage } from './error-message';
import { startPiSession } from './pi-runtime';
import type { PiSessionEvent, PiSessionHandle, StartPiSessionOptions } from './pi-runtime';
import { WorkerTerminal } from './worker-terminal';
import { EMPTY_SESSION_QUEUE, translateSessionInput } from '../shared/queue';
import type { QueueKind, SessionQueueState } from '../shared/queue';
import type { ProjectSummary } from '../shared/project';
import {
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_STATE_UNAVAILABLE_TEXT,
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
import { notifySandboxSnapshot } from './sandbox-provider';
import type { WorkerSandboxSnapshot } from '../shared/sandbox-agent';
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
]);

interface PendingQuestionnaireState {
  readonly id: string;
  readonly record: QuestionnaireRecord;
  readonly resolve: (record: QuestionnaireRecord) => void;
  readonly cleanup: () => void;
}

export const DEFAULT_PROJECT_STATE_TIMEOUT_MS = 5000;
export const DEFAULT_PROJECT_NOTES_TIMEOUT_MS = 5000;
export const DEFAULT_PROJECT_TLDR_TIMEOUT_MS = 5000;

export type SessionStarter = (options: StartPiSessionOptions) => Promise<PiSessionHandle>;

export interface SessionWorkerOptions {
  readonly port: WorkerMessagePort;
  readonly startSession?: SessionStarter;
  readonly exitProcess?: (code: number) => void;
  readonly projectStateTimeoutMs?: number;
  readonly projectNotesTimeoutMs?: number;
  readonly projectTldrTimeoutMs?: number;
}

export interface SessionWorkerRuntime {
  terminalSize(): WorkerTerminalSize | null;
  dispose(): Promise<void>;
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
  let generating = false;
  let suppressQueueState = false;
  let queueOps: Promise<void> = Promise.resolve();
  let submitOps: Promise<void> = Promise.resolve();
  let renameOps: Promise<void> = Promise.resolve();
  let projectContext: ProjectSummary | null = null;
  let nextProjectStateRequestId = 1;
  let nextProjectNotesRequestId = 1;
  let nextProjectTldrRequestId = 1;
  let stopRequested = false;
  let pendingQuestionnaire: PendingQuestionnaireState | null = null;
  let pendingTldrRefresh: { readonly brief: string | null } | null = null;
  const pendingProjectStates = new Map<
    number,
    {
      readonly resolve: (payload: string) => void;
      readonly reject: (error: Error) => void;
    }
  >();
  const pendingProjectNotes = new Map<
    number,
    {
      readonly resolve: (payload: string) => void;
      readonly reject: (error: Error) => void;
    }
  >();
  const pendingProjectTldrs = new Map<
    number,
    {
      readonly resolve: (payload: string) => void;
      readonly reject: (error: Error) => void;
    }
  >();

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

  const failPendingProjectStates = (): void => {
    const pending = [...pendingProjectStates.values()];
    pendingProjectStates.clear();
    for (const entry of pending) {
      entry.reject(new Error(PROJECT_STATE_UNAVAILABLE_TEXT));
    }
  };

  const failPendingProjectNotes = (): void => {
    const pending = [...pendingProjectNotes.values()];
    pendingProjectNotes.clear();
    for (const entry of pending) {
      entry.reject(new Error(PROJECT_NOTES_UNAVAILABLE_TEXT));
    }
  };

  const failPendingProjectTldrs = (): void => {
    const pending = [...pendingProjectTldrs.values()];
    pendingProjectTldrs.clear();
    for (const entry of pending) {
      entry.reject(new Error(PROJECT_TLDR_UNAVAILABLE_TEXT));
    }
  };

  const requestProjectState = (filter?: ProjectStateFilter): Promise<string> => {
    if (finished || stopRequested) {
      return Promise.reject(new Error(PROJECT_STATE_UNAVAILABLE_TEXT));
    }
    const trimmedProjectId = filter?.projectId?.trim();
    const projectId =
      trimmedProjectId !== undefined && trimmedProjectId.length > 0 ? trimmedProjectId : undefined;
    const requestId = nextProjectStateRequestId;
    nextProjectStateRequestId += 1;
    return new Promise<string>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = (): void => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        pendingProjectStates.delete(requestId);
      };
      pendingProjectStates.set(requestId, {
        resolve: (payload) => {
          cleanup();
          resolve(payload);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      });
      if (
        !post({
          type: 'projects-state-request',
          requestId,
          ...(projectId !== undefined ? { projectId } : {}),
        })
      ) {
        cleanup();
        reject(new Error(PROJECT_STATE_UNAVAILABLE_TEXT));
        return;
      }
      if (!pendingProjectStates.has(requestId)) {
        return;
      }
      const timeoutMs = options.projectStateTimeoutMs ?? DEFAULT_PROJECT_STATE_TIMEOUT_MS;
      timer = setTimeout(
        () => {
          const pending = pendingProjectStates.get(requestId);
          pending?.reject(new Error(PROJECT_STATE_UNAVAILABLE_TEXT));
        },
        Math.max(0, timeoutMs),
      );
      timer.unref();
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

  const requestProjectNotes = (): Promise<string> => {
    if (finished || stopRequested) {
      return Promise.reject(new Error(PROJECT_NOTES_UNAVAILABLE_TEXT));
    }
    const requestId = nextProjectNotesRequestId;
    nextProjectNotesRequestId += 1;
    return new Promise<string>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = (): void => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        pendingProjectNotes.delete(requestId);
      };
      pendingProjectNotes.set(requestId, {
        resolve: (payload) => {
          cleanup();
          resolve(payload);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      });
      if (!post({ type: 'project-notes-request', requestId })) {
        cleanup();
        reject(new Error(PROJECT_NOTES_UNAVAILABLE_TEXT));
        return;
      }
      if (!pendingProjectNotes.has(requestId)) {
        return;
      }
      const timeoutMs = options.projectNotesTimeoutMs ?? DEFAULT_PROJECT_NOTES_TIMEOUT_MS;
      timer = setTimeout(
        () => {
          const pending = pendingProjectNotes.get(requestId);
          pending?.reject(new Error(PROJECT_NOTES_UNAVAILABLE_TEXT));
        },
        Math.max(0, timeoutMs),
      );
      timer.unref();
    });
  };

  const requestProjectTldr = (): Promise<string> => {
    if (finished || stopRequested) {
      return Promise.reject(new Error(PROJECT_TLDR_UNAVAILABLE_TEXT));
    }
    const requestId = nextProjectTldrRequestId;
    nextProjectTldrRequestId += 1;
    return new Promise<string>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = (): void => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        pendingProjectTldrs.delete(requestId);
      };
      pendingProjectTldrs.set(requestId, {
        resolve: (payload) => {
          cleanup();
          resolve(payload);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      });
      if (!post({ type: 'project-tldr-request', requestId })) {
        cleanup();
        reject(new Error(PROJECT_TLDR_UNAVAILABLE_TEXT));
        return;
      }
      if (!pendingProjectTldrs.has(requestId)) {
        return;
      }
      const timeoutMs = options.projectTldrTimeoutMs ?? DEFAULT_PROJECT_TLDR_TIMEOUT_MS;
      timer = setTimeout(
        () => {
          const pending = pendingProjectTldrs.get(requestId);
          pending?.reject(new Error(PROJECT_TLDR_UNAVAILABLE_TEXT));
        },
        Math.max(0, timeoutMs),
      );
      timer.unref();
    });
  };

  const markProjectTldrRefresh = (brief?: string): void => {
    if (finished || stopRequested) {
      return;
    }
    const trimmed = typeof brief === 'string' ? brief.trim() : '';
    const previousBrief = pendingTldrRefresh?.brief ?? null;
    pendingTldrRefresh = { brief: trimmed.length > 0 ? trimmed : previousBrief };
  };

  const finish = (code: number): void => {
    if (finished) {
      return;
    }
    finished = true;
    failPendingProjectStates();
    settlePendingQuestionnaireStale();
    failPendingProjectNotes();
    failPendingProjectTldrs();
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
      });
      return;
    }
    if (event.type === 'commands') {
      post({ type: 'commands', commands: event.commands });
      return;
    }
    if (event.type === 'artifact') {
      post({ type: 'artifact', artifact: event.artifact });
      return;
    }
    if (event.type === 'turn-complete') {
      const mark = pendingTldrRefresh;
      pendingTldrRefresh = null;
      post({
        type: 'turn-complete',
        materialChange: mark !== null,
        ...(mark?.brief !== null && mark?.brief !== undefined ? { brief: mark.brief } : {}),
      });
      return;
    }
    if (event.type === 'generating') {
      generating = event.generating;
      post({ type: 'state', generating, queue });
      return;
    }
    queue = { steering: [...event.steering], followUp: [...event.followUp] };
    if (!suppressQueueState) {
      post({ type: 'state', generating, queue });
    }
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
    pendingTldrRefresh = null;
    failPendingProjectStates();
    settlePendingQuestionnaireStale();
    failPendingProjectNotes();
    failPendingProjectTldrs();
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
    const activeTerminal = new WorkerTerminal(port, { cols: message.cols, rows: message.rows });
    terminal = activeTerminal;
    starting = (async (): Promise<void> => {
      try {
        const sessionHandle = await startSession({
          cwd: message.cwd,
          terminal: activeTerminal,
          ...(message.resumeFile !== undefined ? { resumeFile: message.resumeFile } : {}),
          ...(message.sessionId !== undefined ? { sessionId: message.sessionId } : {}),
          onEvent: onSessionEvent,
          sandboxSnapshot: () => sandboxSnapshot,
          projectContext: () => projectContext,
          requestProjectState,
          requestQuestionnaire,
          requestProjectNotes,
          requestProjectTldr,
          markProjectTldrRefresh,
        });
        handle = sessionHandle;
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
      }
      return;
    }
    switch (message.type) {
      case 'start':
        start(message);
        return;
      case 'input':
        terminal?.pushInput(translateSessionInput(message.data, generating));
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
      case 'sandbox-snapshot':
        sandboxSnapshot = message.snapshot;
        notifySandboxSnapshot(sandboxSnapshot);
        return;
      case 'questionnaire-resolve':
        resolvePendingQuestionnaire(message);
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

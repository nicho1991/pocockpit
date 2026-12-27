import type { ParentPort } from 'electron';

import { errorMessage } from './error-message';
import { startPiSession } from './pi-runtime';
import type { PiSessionEvent, PiSessionHandle, StartPiSessionOptions } from './pi-runtime';
import { WorkerTerminal } from './worker-terminal';
import { EMPTY_SESSION_QUEUE, translateSessionInput } from '../shared/queue';
import type { QueueKind, SessionQueueState } from '../shared/queue';
import { EMPTY_WORKER_SANDBOX_SNAPSHOT } from '../shared/sandbox-agent';
import { notifySandboxSnapshot } from './sandbox-provider';
import type { WorkerSandboxSnapshot } from '../shared/sandbox-agent';
import { parseMainToWorkerMessage } from '../shared/session-worker-protocol';
import type {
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
]);

export type SessionStarter = (options: StartPiSessionOptions) => Promise<PiSessionHandle>;

export interface SessionWorkerOptions {
  readonly port: WorkerMessagePort;
  readonly startSession?: SessionStarter;
  readonly exitProcess?: (code: number) => void;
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

  const post = (message: WorkerToMainMessage): void => {
    if (finished && !DELIVERABLE_AFTER_EXIT_TYPES.has(message.type)) {
      return;
    }
    try {
      port.postMessage(message);
    } catch {
      // The parent may already be gone during shutdown.
    }
  };

  const finish = (code: number): void => {
    if (finished) {
      return;
    }
    finished = true;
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
      if (
        typeof raw === 'object' &&
        raw !== null &&
        (raw as { readonly type?: unknown }).type === 'sandbox-snapshot'
      ) {
        sandboxSnapshot = EMPTY_WORKER_SANDBOX_SNAPSHOT;
        notifySandboxSnapshot(sandboxSnapshot);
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
      case 'sandbox-snapshot':
        sandboxSnapshot = message.snapshot;
        notifySandboxSnapshot(sandboxSnapshot);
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

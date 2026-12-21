import type { ParentPort } from 'electron';

import { errorMessage } from './error-message';
import { startPiSession } from './pi-runtime';
import type { PiSessionEvent, PiSessionHandle, StartPiSessionOptions } from './pi-runtime';
import { WorkerTerminal } from './worker-terminal';
import type { QueueKind } from '../shared/queue';
import { EMPTY_WORKER_QUEUE, parseMainToWorkerMessage } from '../shared/session-worker-protocol';
import type {
  WorkerQueueState,
  WorkerTerminalSize,
  WorkerToMainMessage,
} from '../shared/session-worker-protocol';

export interface WorkerMessagePort {
  postMessage(message: WorkerToMainMessage): void;
  subscribe(listener: (message: unknown) => void): void;
}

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
  let finished = false;
  let queue: WorkerQueueState = EMPTY_WORKER_QUEUE;
  let generating = false;
  let suppressQueueState = false;
  let queueOps: Promise<void> = Promise.resolve();

  const post = (message: WorkerToMainMessage): void => {
    if (finished && message.type !== 'exited') {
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
    if (finished) {
      return;
    }
    try {
      port.postMessage({ type: 'error', message });
    } catch {
      // The parent may already be gone during shutdown.
    }
  };

  const onSessionEvent = (event: PiSessionEvent): void => {
    if (finished) {
      return;
    }
    if (event.type === 'session') {
      port.postMessage({
        type: 'ready',
        ...(event.sessionId.length > 0 ? { sessionId: event.sessionId } : {}),
        ...(event.sessionFile !== undefined ? { sessionFile: event.sessionFile } : {}),
      });
      return;
    }
    if (event.type === 'generating') {
      generating = event.generating;
      post({ type: 'state', generating, queue });
      return;
    }
    if (event.type === 'queue') {
      queue = { steering: [...event.steering], followUp: [...event.followUp] };
      if (!suppressQueueState) {
        post({ type: 'state', generating, queue });
      }
      return;
    }
    post({ type: 'name', ...(event.name !== undefined ? { name: event.name } : {}) });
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

  const stopHandle = async (): Promise<void> => {
    await queueOps;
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

  const start = (message: {
    readonly cwd: string;
    readonly resumeFile?: string;
    readonly sessionId?: string;
    readonly initialPrompt?: string;
    readonly cols: number;
    readonly rows: number;
  }): void => {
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
          ...(message.initialPrompt !== undefined ? { initialPrompt: message.initialPrompt } : {}),
          onEvent: onSessionEvent,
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
      return;
    }
    if (message.type === 'start') {
      start(message);
      return;
    }
    if (message.type === 'input') {
      terminal?.pushInput(message.data);
      return;
    }
    if (message.type === 'resize') {
      terminal?.resize(message.cols, message.rows);
      return;
    }
    if (message.type === 'remove-queued') {
      scheduleRemoveQueuedMessage(message.kind, message.index, message.text);
      return;
    }
    void stopHandle();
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

import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';

import type { DraftSendRequest, DraftSendResult, TerminalSize } from '../shared/bridge';
import {
  EMPTY_SESSION_QUEUE,
  removeQueuedMessageFromQueue,
  translateSessionInput,
} from '../shared/queue';
import type { QueuedMessageTarget, SessionQueueState } from '../shared/queue';
import type { SessionSummary } from '../shared/session';
import { deriveSessionTitle } from '../shared/session';
import type { ThemeMode } from '../shared/theme';
import { parseWorkerToMainMessage } from '../shared/session-worker-protocol';
import type { MainToWorkerMessage } from '../shared/session-worker-protocol';
import type { SessionCatalog, SessionStore } from './session-store';

export interface SessionWorkerStart {
  readonly sessionId: string;
  readonly cwd: string;
  readonly resumeFile?: string;
  readonly initialPrompt?: string;
  readonly cols: number;
  readonly rows: number;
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

export interface SessionManagerOptions {
  readonly store: SessionStore;
  readonly spawnWorker: SessionWorkerFactory;
  readonly directoryExists?: (projectPath: string) => boolean;
  readonly stopTimeoutMs?: number;
  readonly readyTimeoutMs?: number;
  readonly createSessionId?: () => string;
  readonly now?: () => Date;
  readonly confirmArchive?: ConfirmArchive;
}

export interface SessionManager {
  snapshot(): SessionCatalog;
  focusSession(sessionId: string): boolean;
  sendDraft(request: DraftSendRequest): Promise<DraftSendResult>;
  selectProject(projectPath: string): void;
  archiveSession(sessionId: string): Promise<boolean>;
  unarchiveSession(sessionId: string): void;
  handleTerminalReady(sessionId: string, size: TerminalSize): void;
  handleTerminalResize(sessionId: string, size: TerminalSize): void;
  handleTerminalInput(sessionId: string, data: string): void;
  removeQueuedMessage(sessionId: string, target: QueuedMessageTarget): boolean;
  notifyThemeChanged(mode: ThemeMode): void;
  hasGeneratingSessions(): boolean;
  shutdown(): Promise<void>;
  onCatalogChanged(listener: (catalog: SessionCatalog) => void): () => void;
  onTerminalOutput(listener: (event: TerminalOutputEvent) => void): () => void;
}

const DEFAULT_TERMINAL_SIZE: TerminalSize = { cols: 80, rows: 24 };
const DEFAULT_STOP_TIMEOUT_MS = 1500;
const DEFAULT_READY_TIMEOUT_MS = 20000;

interface SessionRuntime {
  readonly worker: SessionWorker;
  readonly exitPromise: Promise<void>;
  readonly resolveExit: () => void;
  readonly readyPromise: Promise<string>;
  readonly resolveReady: (sessionFile: string) => void;
  readonly rejectReady: (error: Error) => void;
  readySettled: boolean;
  generating: boolean;
  queue: SessionQueueState;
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

export function createSessionManager(options: SessionManagerOptions): SessionManager {
  const { store } = options;
  const directoryExists = options.directoryExists ?? defaultDirectoryExists;
  const stopTimeoutMs = options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  const createSessionId = options.createSessionId ?? (() => randomUUID());
  const now = options.now ?? (() => new Date());
  const confirmArchive = options.confirmArchive ?? (() => Promise.resolve(true));
  const pendingArchives = new Set<string>();
  const runtimes = new Map<string, SessionRuntime>();
  const sizes = new Map<string, TerminalSize>();
  const unread = new Set<string>();
  const errors = new Map<string, string>();
  const catalogListeners = new Set<(catalog: SessionCatalog) => void>();
  const outputListeners = new Set<(event: TerminalOutputEvent) => void>();
  let lastSize: TerminalSize = DEFAULT_TERMINAL_SIZE;
  let shuttingDown = false;

  const overlay = (session: SessionSummary): SessionSummary => {
    const runtime = runtimes.get(session.id);
    const error = errors.get(session.id);
    return {
      ...session,
      ...(runtime !== undefined
        ? { running: true, generating: runtime.generating, queue: runtime.queue }
        : {}),
      ...(unread.has(session.id) ? { unread: true } : {}),
      ...(error !== undefined ? { error } : {}),
    };
  };

  const snapshot = (): SessionCatalog => {
    const catalog = store.snapshot();
    return { ...catalog, sessions: catalog.sessions.map(overlay) };
  };

  const notifyCatalog = (): void => {
    const catalog = snapshot();
    for (const listener of catalogListeners) {
      listener(catalog);
    }
  };

  const emitOutput = (event: TerminalOutputEvent): void => {
    for (const listener of outputListeners) {
      listener(event);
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
    if (runtime.killTimer !== null) {
      clearTimeout(runtime.killTimer);
      runtime.killTimer = null;
    }
    if (runtimes.get(sessionId) === runtime) {
      runtimes.delete(sessionId);
      if (!runtime.stopping && !errors.has(sessionId)) {
        errors.set(
          sessionId,
          outcome.detail ?? 'Session Worker exited unexpectedly (code unknown)',
        );
      }
      notifyCatalog();
    }
    if (!runtime.readySettled) {
      runtime.readySettled = true;
      runtime.rejectReady(new Error(outcome.detail ?? 'Session Worker exited before it was ready'));
    }
    runtime.resolveExit();
  };

  const stopRuntime = (sessionId: string, runtime: SessionRuntime): Promise<void> => {
    if (!runtime.stopping) {
      runtime.stopping = true;
      runtimes.delete(sessionId);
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
    }
    return runtime.exitPromise;
  };

  const wireRuntime = (sessionId: string, runtime: SessionRuntime): void => {
    runtime.worker.onMessage((raw) => {
      const message = parseWorkerToMainMessage(raw);
      if (message === null || runtime.exited) {
        return;
      }
      if (message.type === 'output') {
        if (runtimes.get(sessionId) === runtime) {
          emitOutput({ sessionId, data: message.data });
        }
        return;
      }
      if (message.type === 'ready') {
        if (
          runtimes.get(sessionId) === runtime &&
          message.sessionFile !== undefined &&
          !runtime.readySettled
        ) {
          runtime.readySettled = true;
          runtime.resolveReady(message.sessionFile);
        }
        return;
      }
      if (message.type === 'state') {
        if (runtimes.get(sessionId) !== runtime) {
          return;
        }
        const wasGenerating = runtime.generating;
        runtime.generating = message.generating;
        runtime.queue = {
          steering: [...message.queue.steering],
          followUp: [...message.queue.followUp],
        };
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
      if (message.type === 'error') {
        if (runtimes.get(sessionId) === runtime) {
          errors.set(sessionId, message.message);
          if (!runtime.readySettled) {
            runtime.readySettled = true;
            runtime.rejectReady(new Error(message.message));
          }
          notifyCatalog();
        }
        return;
      }
      if (message.type === 'exited') {
        finishRuntime(sessionId, runtime, {
          crashed: !runtime.stopping,
          detail: `Session Worker exited unexpectedly (code ${String(message.code)})`,
        });
        return;
      }
    });
    runtime.worker.onExit((code) => {
      finishRuntime(sessionId, runtime, {
        crashed: !runtime.stopping,
        detail: `Session Worker exited unexpectedly (code ${String(code)})`,
      });
    });
  };

  const spawnRuntime = (start: SessionWorkerStart): SessionRuntime => {
    const worker = options.spawnWorker(start);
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
    const runtime: SessionRuntime = {
      worker,
      exitPromise,
      resolveExit,
      readyPromise,
      resolveReady,
      rejectReady,
      readySettled: false,
      generating: false,
      queue: EMPTY_SESSION_QUEUE,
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
      ...(start.initialPrompt !== undefined ? { initialPrompt: start.initialPrompt } : {}),
      ...(start.initialPrompt !== undefined ? { sessionId: start.sessionId } : {}),
      cols: start.cols,
      rows: start.rows,
    });
    notifyCatalog();
    return runtime;
  };

  const spawnResumeRuntime = (session: SessionSummary): void => {
    const size = sizes.get(session.id) ?? lastSize;
    spawnRuntime({
      sessionId: session.id,
      cwd: session.project,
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

  const focusSession = (sessionId: string): boolean => {
    const before = store.snapshot();
    const next = store.focusSession(sessionId);
    const session = store.snapshot().sessions.find((entry) => entry.id === sessionId);
    if (session === undefined || session.archived) {
      return false;
    }
    let changed = next !== before;
    if (unread.delete(sessionId)) {
      changed = true;
    }
    if (changed) {
      notifyCatalog();
    }
    if (runtimes.has(sessionId)) {
      return true;
    }
    errors.delete(sessionId);
    if (!directoryExists(session.project)) {
      errors.set(sessionId, `Project directory is missing: ${session.project}`);
      notifyCatalog();
      return false;
    }
    spawnResumeRuntime(session);
    return true;
  };

  const findSession = (sessionId: string): SessionSummary | undefined =>
    store.snapshot().sessions.find((entry) => entry.id === sessionId);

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
    const runtime = runtimes.get(sessionId);
    if (runtime !== undefined) {
      void stopRuntime(sessionId, runtime);
    }
    unread.delete(sessionId);
    errors.delete(sessionId);
    store.setArchived(sessionId, true);
    notifyCatalog();
    return true;
  };

  return {
    snapshot,
    focusSession,
    async sendDraft(request: DraftSendRequest): Promise<DraftSendResult> {
      const directory = request.directory.trim();
      const prompt = request.prompt.trim();
      if (directory.length === 0 || prompt.length === 0) {
        return { ok: false, error: 'Choose a Project directory and write a prompt first.' };
      }
      if (shuttingDown) {
        return { ok: false, error: 'Pocockpit is shutting down.' };
      }
      if (!directoryExists(directory)) {
        return { ok: false, error: `Project directory is missing: ${directory}` };
      }
      const sessionId = createSessionId();
      const size = lastSize;
      const runtime = spawnRuntime({
        sessionId,
        cwd: directory,
        initialPrompt: prompt,
        cols: size.cols,
        rows: size.rows,
      });
      try {
        const sessionFile = await awaitReady(runtime);
        store.addSession({
          id: sessionId,
          path: sessionFile,
          project: directory,
          title: deriveSessionTitle({ firstMessage: prompt }),
          modifiedAt: now().toISOString(),
        });
        notifyCatalog();
        return { ok: true, sessionId };
      } catch (error) {
        if (runtimes.get(sessionId) === runtime) {
          void stopRuntime(sessionId, runtime);
        }
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'The Session could not be started.',
        };
      }
    },
    selectProject(projectPath: string): void {
      const before = store.snapshot();
      const next = store.selectProject(projectPath);
      if (next !== before) {
        notifyCatalog();
      }
    },
    archiveSession,
    unarchiveSession(sessionId: string): void {
      store.setArchived(sessionId, false);
      notifyCatalog();
    },
    handleTerminalReady(sessionId: string, size: TerminalSize): void {
      sizes.set(sessionId, size);
      lastSize = size;
      const runtime = runtimes.get(sessionId);
      if (runtime !== undefined) {
        runtime.worker.postMessage({ type: 'resize', cols: size.cols, rows: size.rows });
      }
    },
    handleTerminalResize(sessionId: string, size: TerminalSize): void {
      sizes.set(sessionId, size);
      lastSize = size;
      const runtime = runtimes.get(sessionId);
      if (runtime !== undefined) {
        runtime.worker.postMessage({ type: 'resize', cols: size.cols, rows: size.rows });
      }
    },
    handleTerminalInput(sessionId: string, data: string): void {
      const runtime = runtimes.get(sessionId);
      if (runtime !== undefined) {
        runtime.worker.postMessage({
          type: 'input',
          data: translateSessionInput(data, runtime.generating),
        });
      }
    },
    removeQueuedMessage(sessionId: string, target: QueuedMessageTarget): boolean {
      const runtime = runtimes.get(sessionId);
      if (runtime === undefined) {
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
        runtime.worker.postMessage({ type: 'input', data });
      }
    },
    hasGeneratingSessions(): boolean {
      for (const runtime of runtimes.values()) {
        if (runtime.generating) {
          return true;
        }
      }
      return false;
    },
    async shutdown(): Promise<void> {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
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
  };
}

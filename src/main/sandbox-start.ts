import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants, statSync } from 'node:fs';
import { homedir } from 'node:os';

import type { SandboxStartResult } from '../shared/bridge';
import { resolveSandboxEnvironment } from '../shared/sandbox';
import type {
  SandboxEnvironment,
  SandboxOperation,
  SessionSandboxAttachment,
  SandboxSnapshot,
} from '../shared/sandbox';
import {
  checkSandboxPreflight,
  generateSandboxName,
  isSandboxBuildNotice,
  sandboxStartArgs,
  sandboxStartTimeoutMs,
} from '../shared/sandbox-start';
import type { AttachmentStore } from './attachment-store';
import { sandboxChildEnv } from './sandbox-observation';

export interface SandboxStartSession {
  readonly id: string;
  readonly title: string;
  readonly project: string;
  readonly running: boolean;
}

export type SandboxStartSessionLookup = (sessionId: string) => SandboxStartSession | null;

export interface SandboxChild {
  onOutput(listener: (chunk: string) => void): void;
  onExit(listener: (code: number | null) => void): void;
  kill(): void;
}

export type SandboxSpawner = (
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
) => SandboxChild;

export interface SandboxTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SandboxCoordinatorOptions {
  readonly attachmentStore: AttachmentStore;
  readonly sessions: SandboxStartSessionLookup;
  readonly currentSnapshot: () => SandboxSnapshot;
  readonly refreshInventory: () => Promise<SandboxSnapshot>;
  readonly notifyChanged: () => void;
  readonly harnessPath: () => string | null;
  readonly spawn?: SandboxSpawner;
  readonly timers?: SandboxTimers;
  readonly environment?: SandboxEnvironment;
  readonly dirExists?: (path: string) => boolean;
  readonly random?: () => number;
  readonly logError?: (message: string, error: unknown) => void;
}

export interface SandboxCoordinator {
  attachments(): readonly SessionSandboxAttachment[];
  operations(): readonly SandboxOperation[];
  startSandbox(sessionId: string): Promise<SandboxStartResult>;
  dispose(): void;
}

const UNKNOWN_SESSION_TITLE = 'Unknown Session';
function exitError(code: number | null): string {
  return code === null
    ? 'The Harness exited unexpectedly.'
    : `The Harness exited with code ${String(code)}.`;
}

interface ActiveStart {
  readonly sessionId: string;
  readonly sandboxName: string;
  readonly child: SandboxChild;
  building: boolean;
  settled: boolean;
  timer: unknown;
  lastLine: string | null;
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, fsConstants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function resolveSandboxHarnessPath(
  candidates: readonly string[],
  executable: (path: string) => boolean = isExecutableFile,
): string | null {
  for (const candidate of candidates) {
    if (candidate.length > 0 && executable(candidate)) {
      return candidate;
    }
  }
  return null;
}

function defaultDirExists(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function defaultSpawner(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): SandboxChild {
  const child = spawn(command, [...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  return {
    onOutput(listener) {
      child.stdout.on('data', (chunk: Buffer) => {
        listener(chunk.toString('utf8'));
      });
      child.stderr.on('data', (chunk: Buffer) => {
        listener(chunk.toString('utf8'));
      });
    },
    onExit(listener) {
      child.on('exit', (code) => {
        listener(code);
      });
      child.on('error', () => {
        listener(null);
      });
    },
    kill() {
      child.kill('SIGTERM');
    },
  };
}

const defaultTimers: SandboxTimers = {
  setTimeout(callback, ms) {
    const handle = setTimeout(callback, ms);
    handle.unref();
    return handle;
  },
  clearTimeout(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

function lastNonEmptyLine(text: string): string | null {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines[lines.length - 1] ?? null;
}

export function createSandboxCoordinator(options: SandboxCoordinatorOptions): SandboxCoordinator {
  const spawner = options.spawn ?? defaultSpawner;
  const timers = options.timers ?? defaultTimers;
  const environment = options.environment ?? resolveSandboxEnvironment(process.env, homedir());
  const dirExists = options.dirExists ?? defaultDirExists;
  const random = options.random ?? Math.random;
  const logError =
    options.logError ??
    ((message: string, error: unknown) => {
      console.error(`Pocockpit sandbox start: ${message}`, error);
    });
  const operations = new Map<string, SandboxOperation>();
  const activeStarts = new Map<string, ActiveStart>();

  function setOperation(operation: SandboxOperation): void {
    operations.set(operation.sessionId, operation);
  }

  function pruneFailedForLiveSandboxes(): void {
    const snapshot = options.currentSnapshot();
    if (!snapshot.inventory.available) {
      return;
    }
    const live = new Set(
      snapshot.inventory.sandboxes
        .filter((sandbox) => sandbox.state === 'live')
        .map((sandbox) => sandbox.name),
    );
    for (const operation of [...operations.values()]) {
      if (
        operation.phase === 'failed' &&
        operation.sandboxName !== null &&
        live.has(operation.sandboxName)
      ) {
        operations.delete(operation.sessionId);
      }
    }
  }

  function attachments(): readonly SessionSandboxAttachment[] {
    const state = options.attachmentStore.getAttachments();
    const result: SessionSandboxAttachment[] = [];
    for (const [sessionId, entry] of Object.entries(state.sessions)) {
      if (entry.sandboxName === undefined) {
        continue;
      }
      const session = options.sessions(sessionId);
      result.push({
        sandboxName: entry.sandboxName,
        sessionId,
        sessionTitle: session?.title ?? UNKNOWN_SESSION_TITLE,
        sessionRunning: session?.running ?? false,
      });
    }
    return result;
  }

  function takenNames(snapshot: SandboxSnapshot): readonly string[] {
    return [
      ...snapshot.inventory.sandboxes.map((sandbox) => sandbox.name),
      ...attachments().map((attachment) => attachment.sandboxName),
    ];
  }

  function clearTimer(active: ActiveStart): void {
    if (active.timer !== null) {
      timers.clearTimeout(active.timer);
      active.timer = null;
    }
  }

  function armTimer(active: ActiveStart): void {
    clearTimer(active);
    active.timer = timers.setTimeout(() => {
      void expire(active);
    }, sandboxStartTimeoutMs(active.building));
  }

  async function expire(active: ActiveStart): Promise<void> {
    if (active.settled) {
      return;
    }
    active.settled = true;
    active.timer = null;
    activeStarts.delete(active.sessionId);
    active.child.kill();
    let snapshot: SandboxSnapshot | null = null;
    try {
      snapshot = await options.refreshInventory();
    } catch (error: unknown) {
      logError('failed to re-inspect Sandboxes after a start timeout', error);
    }
    const observed = snapshot?.inventory.sandboxes.find(
      (sandbox) => sandbox.name === active.sandboxName,
    );
    if (observed?.state === 'live') {
      operations.delete(active.sessionId);
    } else {
      setOperation({
        sandboxName: active.sandboxName,
        sessionId: active.sessionId,
        phase: 'failed',
        error: 'The Sandbox start timed out.',
      });
    }
    options.notifyChanged();
  }

  function finish(active: ActiveStart, code: number | null): void {
    if (active.settled) {
      return;
    }
    active.settled = true;
    clearTimer(active);
    activeStarts.delete(active.sessionId);
    if (code !== 0) {
      setOperation({
        sandboxName: active.sandboxName,
        sessionId: active.sessionId,
        phase: 'failed',
        error: active.lastLine ?? exitError(code),
      });
      options.notifyChanged();
    }
    void options
      .refreshInventory()
      .catch((error: unknown) => {
        logError('failed to re-inspect Sandboxes after a start', error);
      })
      .then(() => {
        if (code === 0) {
          operations.delete(active.sessionId);
        }
        pruneFailedForLiveSandboxes();
        options.notifyChanged();
      });
  }

  function launch(session: SandboxStartSession, harness: string, name: string): void {
    const started: ActiveStart = {
      sessionId: session.id,
      sandboxName: name,
      child: spawner(
        harness,
        sandboxStartArgs(name, session.project),
        sandboxChildEnv(environment),
      ),
      building: false,
      settled: false,
      timer: null,
      lastLine: null,
    };
    const child = started.child;
    activeStarts.set(session.id, started);
    child.onOutput((chunk) => {
      const line = lastNonEmptyLine(chunk);
      if (line !== null) {
        started.lastLine = line;
      }
      if (!started.building && isSandboxBuildNotice(chunk)) {
        started.building = true;
        setOperation({
          sandboxName: started.sandboxName,
          sessionId: started.sessionId,
          phase: 'building',
          error: null,
        });
        armTimer(started);
        options.notifyChanged();
      }
    });
    child.onExit((code) => {
      finish(started, code);
    });
    armTimer(started);
  }

  function runStart(sessionId: string): SandboxStartResult {
    const session = options.sessions(sessionId);
    if (session === null) {
      return { ok: false, error: 'That Session is no longer available.' };
    }
    if (!session.running) {
      return { ok: false, error: 'That Session is not Running.' };
    }
    if (activeStarts.has(sessionId)) {
      return { ok: false, error: 'A Sandbox start is already in progress.' };
    }
    const existing = options.attachmentStore.getSandboxName(sessionId);
    const harness = options.harnessPath();
    const snapshot = options.currentSnapshot();
    const preflight = checkSandboxPreflight({
      harnessAvailable: harness !== null,
      podmanAvailable: snapshot.inventory.available,
      podmanReason: snapshot.inventory.available ? null : snapshot.inventory.reason,
      drmAvailable: snapshot.drmAvailable,
      drmReason: snapshot.drmReason,
      repoMount: session.project,
      repoMountIsDirectory: dirExists(session.project),
    });
    if (!preflight.ok) {
      if (existing !== null) {
        setOperation({
          sandboxName: existing,
          sessionId,
          phase: 'failed',
          error: preflight.reason,
        });
        options.notifyChanged();
      }
      return { ok: false, error: preflight.reason };
    }
    if (harness === null) {
      return { ok: false, error: 'Harness is not reachable' };
    }
    const name = existing ?? generateSandboxName(session.project, takenNames(snapshot), random);
    if ([...activeStarts.values()].some((active) => active.sandboxName === name)) {
      return { ok: false, error: `Sandbox ${name} is already starting.` };
    }
    if (existing === null && !options.attachmentStore.attachSandbox(sessionId, name)) {
      return { ok: false, error: `Could not attach Sandbox ${name} to this Session.` };
    }
    setOperation({ sandboxName: name, sessionId, phase: 'starting', error: null });
    options.notifyChanged();
    launch(session, harness, name);
    return { ok: true, sandboxName: name };
  }

  return {
    attachments,
    operations(): readonly SandboxOperation[] {
      pruneFailedForLiveSandboxes();
      return [...operations.values()];
    },
    startSandbox(sessionId: string): Promise<SandboxStartResult> {
      return Promise.resolve(runStart(sessionId));
    },
    dispose(): void {
      for (const active of activeStarts.values()) {
        active.settled = true;
        clearTimer(active);
        active.child.kill();
      }
      activeStarts.clear();
      operations.clear();
    },
  };
}

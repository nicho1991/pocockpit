import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants, statSync } from 'node:fs';
import { homedir } from 'node:os';

import type {
  DraftSandboxStartRequest,
  SandboxStartResult,
  SandboxTerminateRequest,
  SandboxTerminateResult,
} from '../shared/bridge';
import type { DraftSandboxStatus } from '../shared/draft-sandbox';
import {
  SANDBOX_APP_OWNER,
  SANDBOX_HARNESS_UNAVAILABLE_REASON,
  SANDBOX_START_FAILED_ERROR,
  SANDBOX_STATE_LABELS,
  resolveSandboxEnvironment,
  sandboxesUnavailableBanner,
} from '../shared/sandbox';
import type {
  SandboxEnvironment,
  SandboxInventory,
  SandboxObservation,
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
import { SANDBOX_TERMINATE_TIMEOUT_MS, sandboxTerminateArgs } from '../shared/sandbox-terminate';
import type { AttachmentStore } from './attachment-store';
import { sandboxChildEnv } from './sandbox-observation';

export interface SandboxStartSession {
  readonly id: string;
  readonly title: string;
  readonly workingDirectory: string;
  readonly running: boolean;
}

export type SandboxStartSessionLookup = (sessionId: string) => SandboxStartSession | null;

export interface SandboxChild {
  onOutput(listener: (chunk: string) => void): void;
  onExit(listener: (code: number | null) => void): void;
  kill(): void;
  detach?(): void;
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
  operations(inventory?: SandboxInventory): readonly SandboxOperation[];
  draftSandboxes(): readonly DraftSandboxStatus[];
  startSandbox(sessionId: string): Promise<SandboxStartResult>;
  startDraftSandbox(request: DraftSandboxStartRequest): SandboxStartResult;
  retryDraftSandbox(draftId: string): SandboxStartResult;
  dropDraftSandbox(draftId: string): boolean;
  promoteDraftSandbox(draftId: string, sessionId: string): boolean;
  terminateSandbox(request: SandboxTerminateRequest): Promise<SandboxTerminateResult>;
  reconcileStaleSandboxes(): Promise<void>;
  stopOwnedSandboxes(): Promise<void>;
  dispose(): void;
}

const UNKNOWN_SESSION_TITLE = 'Unknown Session';
const SANDBOX_SHUTDOWN_STOP_TIMEOUT_MS = 4000;
function exitError(code: number | null): string {
  return code === null
    ? 'The Harness exited unexpectedly.'
    : `The Harness exited with code ${String(code)}.`;
}

type StartOwner =
  | { readonly kind: 'session'; readonly sessionId: string }
  | { readonly kind: 'draft'; readonly draftId: string };

interface ActiveStart {
  readonly id: number;
  owner: StartOwner;
  readonly sandboxName: string;
  readonly child: SandboxChild;
  building: boolean;
  settled: boolean;
  detached: boolean;
  timer: unknown;
  lastLine: string | null;
}

interface PendingDraft {
  readonly draftId: string;
  readonly workingDirectory: string;
  readonly sandboxName: string;
}

interface DraftStartState {
  phase: 'starting' | 'building' | 'failed';
  error: string | null;
}

interface ActiveTermination {
  readonly sandboxName: string;
  readonly sessionId: string | null;
  readonly child: SandboxChild;
  settled: boolean;
  timer: unknown;
  lastLine: string | null;
  resolve: (result: SandboxTerminateResult) => void;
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
    detach() {
      child.stdout.removeAllListeners();
      child.stderr.removeAllListeners();
      child.removeAllListeners();
      child.unref();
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
  const activeStarts = new Map<number, ActiveStart>();
  const activeTerminations = new Map<string, ActiveTermination>();
  const pendingTerminations = new Set<string>();
  const ownedSandboxNames = new Set<string>();
  const pendingDrafts = new Map<string, PendingDraft>();
  const draftStates = new Map<string, DraftStartState>();
  let nextStartId = 1;

  function setOperation(
    sandboxName: string,
    sessionId: string | null,
    phase: SandboxOperation['phase'],
    error: string | null,
  ): void {
    operations.set(sandboxName, { sandboxName, sessionId, phase, error });
  }

  function setDraftState(
    draftId: string,
    phase: DraftStartState['phase'],
    error: string | null,
  ): void {
    draftStates.set(draftId, { phase, error });
  }

  function sameOwner(left: StartOwner, right: StartOwner): boolean {
    if (left.kind === 'session' && right.kind === 'session') {
      return left.sessionId === right.sessionId;
    }
    if (left.kind === 'draft' && right.kind === 'draft') {
      return left.draftId === right.draftId;
    }
    return false;
  }

  function activeStartFor(owner: StartOwner): ActiveStart | undefined {
    for (const active of activeStarts.values()) {
      if (!active.detached && sameOwner(active.owner, owner)) {
        return active;
      }
    }
    return undefined;
  }

  function pruneFailedForLiveSandboxes(inventory: SandboxInventory | null): void {
    // Callers building a snapshot pass the fresh inventory so pruning never re-enters getSnapshot.
    const current = inventory ?? options.currentSnapshot().inventory;
    if (!current.available) {
      return;
    }
    const observed = new Set(current.sandboxes.map((sandbox) => sandbox.name));
    const live = new Set(
      current.sandboxes
        .filter((sandbox) => sandbox.state === 'live')
        .map((sandbox) => sandbox.name),
    );
    for (const [name, operation] of [...operations.entries()]) {
      if (operation.phase === 'failed' && live.has(name)) {
        operations.delete(name);
      }
      if (operation.phase === 'terminate-failed' && !observed.has(name)) {
        operations.delete(name);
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
      ...[...pendingDrafts.values()].map((pending) => pending.sandboxName),
      ...[...activeStarts.values()].map((active) => active.sandboxName),
    ];
  }

  function draftNotLiveError(snapshot: SandboxSnapshot, sandboxName: string): string | null {
    if (!snapshot.inventory.available) {
      return sandboxesUnavailableBanner(snapshot.inventory.reason);
    }
    const observed = snapshot.inventory.sandboxes.find((sandbox) => sandbox.name === sandboxName);
    if (observed === undefined) {
      return `Sandbox ${sandboxName} was not found after start.`;
    }
    if (observed.state === 'live') {
      return null;
    }
    return `Sandbox ${sandboxName} is ${SANDBOX_STATE_LABELS[observed.state]}.`;
  }

  function draftStatusFor(pending: PendingDraft): DraftSandboxStatus {
    const state = draftStates.get(pending.draftId);
    const base = {
      draftId: pending.draftId,
      workingDirectory: pending.workingDirectory,
      sandboxName: pending.sandboxName,
    };
    if (state?.phase === 'failed') {
      return {
        ...base,
        state: 'failed',
        building: false,
        error: state.error ?? SANDBOX_START_FAILED_ERROR,
      };
    }
    if (state !== undefined) {
      return {
        ...base,
        state: 'starting',
        building: state.phase === 'building',
        error: null,
      };
    }
    const failure = draftNotLiveError(options.currentSnapshot(), pending.sandboxName);
    if (failure === null) {
      return { ...base, state: 'live', building: false, error: null };
    }
    return { ...base, state: 'failed', building: false, error: failure };
  }

  function attachmentSessionFor(sandboxName: string): string | null {
    const state = options.attachmentStore.getAttachments();
    for (const [sessionId, entry] of Object.entries(state.sessions)) {
      if (entry.sandboxName === sandboxName) {
        return sessionId;
      }
    }
    return null;
  }

  function detachSandboxByName(sandboxName: string): boolean {
    const linked = attachmentSessionFor(sandboxName);
    return linked !== null && options.attachmentStore.detachSandbox(linked);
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

  function recordStartFailure(active: ActiveStart, error: string): void {
    if (active.owner.kind === 'session') {
      setOperation(active.sandboxName, active.owner.sessionId, 'failed', error);
      return;
    }
    if (!active.detached && pendingDrafts.has(active.owner.draftId)) {
      setDraftState(active.owner.draftId, 'failed', error);
    }
  }

  async function expire(active: ActiveStart): Promise<void> {
    if (active.settled) {
      return;
    }
    if (active.detached) {
      active.timer = null;
      return;
    }
    active.settled = true;
    active.timer = null;
    activeStarts.delete(active.id);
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
    if (observed?.state !== 'live') {
      ownedSandboxNames.delete(active.sandboxName);
    }
    if (active.owner.kind === 'session') {
      if (observed?.state === 'live') {
        operations.delete(active.sandboxName);
      } else {
        setOperation(
          active.sandboxName,
          active.owner.sessionId,
          'failed',
          'The Sandbox start timed out.',
        );
      }
    } else if (!pendingDrafts.has(active.owner.draftId)) {
      // Dropped mid-expiry: leave the Sandbox Unlinked with no Draft state.
    } else if (observed?.state === 'live') {
      draftStates.delete(active.owner.draftId);
    } else {
      setDraftState(active.owner.draftId, 'failed', 'The Sandbox start timed out.');
    }
    options.notifyChanged();
  }

  function finish(active: ActiveStart, code: number | null): void {
    if (active.settled) {
      return;
    }
    active.settled = true;
    clearTimer(active);
    activeStarts.delete(active.id);
    if (code !== 0) {
      ownedSandboxNames.delete(active.sandboxName);
    }
    if (code !== 0 && !active.detached) {
      recordStartFailure(active, active.lastLine ?? exitError(code));
      options.notifyChanged();
    }
    void (async () => {
      let refreshed: SandboxSnapshot | null = null;
      try {
        refreshed = await options.refreshInventory();
      } catch (error: unknown) {
        logError('failed to re-inspect Sandboxes after a start', error);
      }
      if (code === 0 && !active.detached) {
        if (active.owner.kind === 'session') {
          operations.delete(active.sandboxName);
        } else if (pendingDrafts.has(active.owner.draftId)) {
          const failure = draftNotLiveError(
            refreshed ?? options.currentSnapshot(),
            active.sandboxName,
          );
          if (failure === null) {
            draftStates.delete(active.owner.draftId);
          } else {
            setDraftState(active.owner.draftId, 'failed', failure);
          }
        }
      }
      pruneFailedForLiveSandboxes(refreshed?.inventory ?? null);
      options.notifyChanged();
    })();
  }

  function launch(owner: StartOwner, repoMount: string, harness: string, name: string): void {
    const id = nextStartId;
    nextStartId += 1;
    const started: ActiveStart = {
      id,
      owner,
      sandboxName: name,
      child: spawner(harness, sandboxStartArgs(name, repoMount), sandboxChildEnv(environment)),
      building: false,
      settled: false,
      detached: false,
      timer: null,
      lastLine: null,
    };
    const child = started.child;
    ownedSandboxNames.add(name);
    activeStarts.set(id, started);
    child.onOutput((chunk) => {
      const line = lastNonEmptyLine(chunk);
      if (line !== null) {
        started.lastLine = line;
      }
      if (!started.building && isSandboxBuildNotice(chunk)) {
        started.building = true;
        if (started.owner.kind === 'session') {
          setOperation(started.sandboxName, started.owner.sessionId, 'building', null);
        } else if (!started.detached) {
          setDraftState(started.owner.draftId, 'building', null);
        }
        if (!started.detached) {
          armTimer(started);
        }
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
    if (activeStartFor({ kind: 'session', sessionId }) !== undefined) {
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
      runtimeFreeBytes: snapshot.runtimeFreeBytes,
      repoMount: session.workingDirectory,
      repoMountIsDirectory: dirExists(session.workingDirectory),
    });
    if (!preflight.ok) {
      if (existing !== null) {
        setOperation(existing, sessionId, 'failed', preflight.reason);
        options.notifyChanged();
      }
      return { ok: false, error: preflight.reason };
    }
    if (harness === null) {
      return { ok: false, error: SANDBOX_HARNESS_UNAVAILABLE_REASON };
    }
    const name =
      existing ?? generateSandboxName(session.workingDirectory, takenNames(snapshot), random);
    if ([...activeStarts.values()].some((active) => active.sandboxName === name)) {
      return { ok: false, error: `Sandbox ${name} is already starting.` };
    }
    if (existing === null && !options.attachmentStore.attachSandbox(sessionId, name)) {
      return { ok: false, error: `Could not attach Sandbox ${name} to this Session.` };
    }
    setOperation(name, sessionId, 'starting', null);
    options.notifyChanged();
    launch({ kind: 'session', sessionId }, session.workingDirectory, harness, name);
    return { ok: true, sandboxName: name };
  }

  function dropPendingDraft(draftId: string): boolean {
    const pending = pendingDrafts.get(draftId);
    const hadState = draftStates.delete(draftId);
    if (pending === undefined) {
      return hadState;
    }
    pendingDrafts.delete(draftId);
    const active = activeStartFor({ kind: 'draft', draftId });
    if (active !== undefined) {
      active.detached = true;
      clearTimer(active);
    }
    options.notifyChanged();
    return true;
  }

  function runDraftStart(
    draftId: string,
    requestedWorkingDirectory: string | null,
    retry: boolean,
  ): SandboxStartResult {
    const owner: StartOwner = { kind: 'draft', draftId };
    if (activeStartFor(owner) !== undefined) {
      return { ok: false, error: 'A Sandbox start is already in progress.' };
    }
    let workingDirectory = requestedWorkingDirectory;
    if (retry) {
      const existing = pendingDrafts.get(draftId);
      if (existing === undefined) {
        return { ok: false, error: 'No Draft Sandbox is waiting to start.' };
      }
      if (draftStatusFor(existing).state !== 'failed') {
        return { ok: false, error: 'The Sandbox start is not ready to retry.' };
      }
      workingDirectory = existing.workingDirectory;
    } else {
      if (pendingDrafts.has(draftId)) {
        return { ok: false, error: 'This Draft already has a pending Sandbox.' };
      }
      for (const otherId of [...pendingDrafts.keys()]) {
        if (otherId !== draftId) {
          dropPendingDraft(otherId);
        }
      }
    }
    const harness = options.harnessPath();
    const snapshot = options.currentSnapshot();
    const repoMount = workingDirectory;
    const preflight = checkSandboxPreflight({
      harnessAvailable: harness !== null,
      podmanAvailable: snapshot.inventory.available,
      podmanReason: snapshot.inventory.available ? null : snapshot.inventory.reason,
      drmAvailable: snapshot.drmAvailable,
      drmReason: snapshot.drmReason,
      runtimeFreeBytes: snapshot.runtimeFreeBytes,
      repoMount,
      repoMountIsDirectory: repoMount !== null && dirExists(repoMount),
    });
    if (!preflight.ok) {
      if (retry) {
        setDraftState(draftId, 'failed', preflight.reason);
        options.notifyChanged();
      }
      return { ok: false, error: preflight.reason };
    }
    if (harness === null) {
      return { ok: false, error: SANDBOX_HARNESS_UNAVAILABLE_REASON };
    }
    const existing = pendingDrafts.get(draftId);
    const name =
      existing?.sandboxName ?? generateSandboxName(repoMount ?? '', takenNames(snapshot), random);
    if ([...activeStarts.values()].some((active) => active.sandboxName === name)) {
      return { ok: false, error: `Sandbox ${name} is already starting.` };
    }
    if (existing === undefined) {
      pendingDrafts.set(draftId, {
        draftId,
        workingDirectory: repoMount ?? '',
        sandboxName: name,
      });
    }
    setDraftState(draftId, 'starting', null);
    options.notifyChanged();
    launch(owner, repoMount ?? '', harness, name);
    return { ok: true, sandboxName: name };
  }

  function promoteDraft(draftId: string, sessionId: string): boolean {
    const pending = pendingDrafts.get(draftId);
    if (pending === undefined) {
      return false;
    }
    const state = draftStates.get(draftId);
    if (!options.attachmentStore.attachSandbox(sessionId, pending.sandboxName)) {
      return false;
    }
    pendingDrafts.delete(draftId);
    draftStates.delete(draftId);
    const active = activeStartFor({ kind: 'draft', draftId });
    if (active !== undefined) {
      active.owner = { kind: 'session', sessionId };
      setOperation(pending.sandboxName, sessionId, active.building ? 'building' : 'starting', null);
    } else if (state?.phase === 'failed') {
      setOperation(pending.sandboxName, sessionId, 'failed', state.error);
    }
    options.notifyChanged();
    return true;
  }

  function clearTerminationTimer(active: ActiveTermination): void {
    if (active.timer !== null) {
      timers.clearTimeout(active.timer);
      active.timer = null;
    }
  }

  function cancelActiveStartFor(sandboxName: string): void {
    for (const start of [...activeStarts.values()]) {
      if (start.sandboxName !== sandboxName) {
        continue;
      }
      start.settled = true;
      clearTimer(start);
      activeStarts.delete(start.id);
      start.child.kill();
    }
  }

  function finishTermination(active: ActiveTermination, failure: string | null): void {
    if (active.settled) {
      return;
    }
    active.settled = true;
    clearTerminationTimer(active);
    activeTerminations.delete(active.sandboxName);
    void (async () => {
      let snapshot: SandboxSnapshot | null = null;
      try {
        snapshot = await options.refreshInventory();
      } catch (error: unknown) {
        logError('failed to re-inspect Sandboxes after a termination', error);
      }
      const stopped =
        snapshot !== null &&
        snapshot.inventory.available &&
        !snapshot.inventory.sandboxes.some((sandbox) => sandbox.name === active.sandboxName);
      if (stopped) {
        operations.delete(active.sandboxName);
        ownedSandboxNames.delete(active.sandboxName);
        detachSandboxByName(active.sandboxName);
        options.notifyChanged();
        active.resolve({ ok: true });
        return;
      }
      const message = failure ?? 'The Sandbox container is still present.';
      setOperation(active.sandboxName, active.sessionId, 'terminate-failed', message);
      options.notifyChanged();
      active.resolve({ ok: false, error: message });
    })();
  }

  async function containerPresent(name: string, cached: SandboxSnapshot): Promise<boolean | null> {
    if (
      cached.inventory.available &&
      cached.inventory.sandboxes.some((sandbox) => sandbox.name === name)
    ) {
      return true;
    }
    let refreshed = cached;
    try {
      refreshed = await options.refreshInventory();
    } catch (error: unknown) {
      logError('failed to re-inspect Sandboxes before terminating', error);
    }
    if (!refreshed.inventory.available) {
      return null;
    }
    return refreshed.inventory.sandboxes.some((sandbox) => sandbox.name === name);
  }

  function runTerminate(request: SandboxTerminateRequest): Promise<SandboxTerminateResult> {
    const name = request.sandboxName;
    if (activeTerminations.has(name) || pendingTerminations.has(name)) {
      return Promise.resolve({
        ok: false,
        error: 'A Sandbox termination is already in progress.',
      });
    }
    const cached = options.currentSnapshot();
    if (!cached.inventory.available) {
      return Promise.resolve({
        ok: false,
        error: sandboxesUnavailableBanner(cached.inventory.reason),
      });
    }
    const attached = attachmentSessionFor(name);
    const sessionId = attached ?? request.sessionId;
    cancelActiveStartFor(name);
    pendingTerminations.add(name);
    return new Promise<SandboxTerminateResult>((resolve) => {
      void (async () => {
        const present = await containerPresent(name, cached);
        if (present === null) {
          const error = 'Sandboxes could not be inspected before terminating.';
          pendingTerminations.delete(name);
          setOperation(name, sessionId, 'terminate-failed', error);
          options.notifyChanged();
          resolve({ ok: false, error });
          return;
        }
        const harness = options.harnessPath();
        if (!present && harness === null) {
          pendingTerminations.delete(name);
          operations.delete(name);
          ownedSandboxNames.delete(name);
          detachSandboxByName(name);
          options.notifyChanged();
          resolve({ ok: true });
          return;
        }
        if (harness === null) {
          pendingTerminations.delete(name);
          setOperation(name, sessionId, 'terminate-failed', SANDBOX_HARNESS_UNAVAILABLE_REASON);
          options.notifyChanged();
          resolve({ ok: false, error: SANDBOX_HARNESS_UNAVAILABLE_REASON });
          return;
        }
        setOperation(name, sessionId, 'terminating', null);
        options.notifyChanged();
        const child = spawner(harness, sandboxTerminateArgs(name), sandboxChildEnv(environment));
        const active: ActiveTermination = {
          sandboxName: name,
          sessionId,
          child,
          settled: false,
          timer: null,
          lastLine: null,
          resolve,
        };
        activeTerminations.set(name, active);
        pendingTerminations.delete(name);
        child.onOutput((chunk) => {
          const line = lastNonEmptyLine(chunk);
          if (line !== null) {
            active.lastLine = line;
          }
        });
        child.onExit((code) => {
          finishTermination(active, code === 0 ? null : (active.lastLine ?? exitError(code)));
        });
        active.timer = timers.setTimeout(() => {
          if (active.settled) {
            return;
          }
          active.child.kill();
          finishTermination(active, 'The Sandbox termination timed out.');
        }, SANDBOX_TERMINATE_TIMEOUT_MS);
      })();
    });
  }

  function isAppOrLegacySandbox(sandbox: SandboxObservation): boolean {
    return (
      sandbox.owner === undefined || sandbox.owner === null || sandbox.owner === SANDBOX_APP_OWNER
    );
  }

  function stopSandboxNames(names: ReadonlySet<string>): Promise<void> {
    if (names.size === 0) {
      return Promise.resolve();
    }
    const harness = options.harnessPath();
    if (harness === null) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let remaining = names.size;
      let settled = false;
      let timer: unknown = null;
      const children: SandboxChild[] = [];
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== null) {
          timers.clearTimeout(timer);
        }
        resolve();
      };
      timer = timers.setTimeout(() => {
        if (remaining > 0) {
          logError(
            `timed out stopping ${String(remaining)} Sandbox(es) during shutdown`,
            new Error('Shutdown Sandbox stop timed out'),
          );
        }
        for (const child of children) {
          child.kill();
        }
        finish();
      }, SANDBOX_SHUTDOWN_STOP_TIMEOUT_MS);
      for (const name of names) {
        let lastLine: string | null = null;
        let child: SandboxChild;
        try {
          child = spawner(harness, sandboxTerminateArgs(name), sandboxChildEnv(environment));
        } catch (error: unknown) {
          logError(`failed to stop Sandbox ${name}`, error);
          remaining -= 1;
          if (remaining === 0) {
            finish();
          }
          continue;
        }
        children.push(child);
        child.onOutput((chunk) => {
          const line = lastNonEmptyLine(chunk);
          if (line !== null) {
            lastLine = line;
          }
        });
        child.onExit((code) => {
          if (code !== 0) {
            logError(`failed to stop Sandbox ${name}`, new Error(lastLine ?? exitError(code)));
          }
          remaining -= 1;
          if (remaining === 0) {
            finish();
          }
        });
      }
    });
  }

  async function reconcileStaleSandboxes(): Promise<void> {
    let snapshot: SandboxSnapshot;
    try {
      snapshot = await options.refreshInventory();
    } catch (error: unknown) {
      logError('failed to inspect Sandboxes during startup reconciliation', error);
      return;
    }
    if (!snapshot.inventory.available) {
      return;
    }
    const stale = snapshot.inventory.sandboxes.filter(isAppOrLegacySandbox);
    if (stale.length === 0) {
      return;
    }
    if (options.harnessPath() === null) {
      logError('cannot reconcile stale Sandboxes', new Error(SANDBOX_HARNESS_UNAVAILABLE_REASON));
      return;
    }
    await stopSandboxNames(new Set(stale.map((sandbox) => sandbox.name)));
    try {
      await options.refreshInventory();
    } catch (error: unknown) {
      logError('failed to re-inspect Sandboxes after startup reconciliation', error);
    }
    options.notifyChanged();
  }

  async function stopOwnedSandboxes(): Promise<void> {
    const names = new Set<string>(ownedSandboxNames);
    const snapshot = options.currentSnapshot();
    if (snapshot.inventory.available) {
      for (const sandbox of snapshot.inventory.sandboxes) {
        if (isAppOrLegacySandbox(sandbox)) {
          names.add(sandbox.name);
        }
      }
    }
    for (const active of [...activeStarts.values()]) {
      names.add(active.sandboxName);
      active.settled = true;
      clearTimer(active);
      activeStarts.delete(active.id);
      active.child.kill();
    }
    for (const name of activeTerminations.keys()) {
      names.delete(name);
    }
    for (const name of pendingTerminations) {
      names.delete(name);
    }
    await stopSandboxNames(names);
  }

  return {
    attachments,
    operations(inventory?: SandboxInventory): readonly SandboxOperation[] {
      pruneFailedForLiveSandboxes(inventory ?? null);
      return [...operations.values()];
    },
    draftSandboxes(): readonly DraftSandboxStatus[] {
      return [...pendingDrafts.values()].map((pending) => draftStatusFor(pending));
    },
    startSandbox(sessionId: string): Promise<SandboxStartResult> {
      return Promise.resolve(runStart(sessionId));
    },
    startDraftSandbox(request: DraftSandboxStartRequest): SandboxStartResult {
      return runDraftStart(request.draftId, request.workingDirectory, false);
    },
    retryDraftSandbox(draftId: string): SandboxStartResult {
      return runDraftStart(draftId, null, true);
    },
    dropDraftSandbox(draftId: string): boolean {
      return dropPendingDraft(draftId);
    },
    promoteDraftSandbox(draftId: string, sessionId: string): boolean {
      return promoteDraft(draftId, sessionId);
    },
    terminateSandbox(request: SandboxTerminateRequest): Promise<SandboxTerminateResult> {
      return runTerminate(request);
    },
    reconcileStaleSandboxes,
    stopOwnedSandboxes,
    dispose(): void {
      for (const active of activeStarts.values()) {
        active.settled = true;
        clearTimer(active);
        active.child.detach?.();
      }
      activeStarts.clear();
      pendingDrafts.clear();
      draftStates.clear();
      for (const active of activeTerminations.values()) {
        active.settled = true;
        clearTerminationTimer(active);
        active.child.detach?.();
        active.resolve({ ok: false, error: 'Pocockpit quit before the Sandbox was terminated.' });
      }
      activeTerminations.clear();
      pendingTerminations.clear();
      operations.clear();
      ownedSandboxNames.clear();
    },
  };
}
